'use strict';

const https = require('https');
const fs = require('fs');
const axios = require('axios');
const axiosRetry = require('axios-retry').default;
const { decrypt, encrypt } = require('../utils/helpers');
const logger = require('../utils/logger');

// Cache for authenticated sessions per panel
const sessionCache = new Map();

/**
 * Helper to build full URL without URL/path resolution conflicts
 */
function getPanelUrl(panel, path) {
  const base = (panel.base_url || '').replace(/\/$/, '');
  const cleanPath = path.startsWith('/') ? path : '/' + path;
  return base + cleanPath;
}

/**
 * Create an axios instance for a given panel
 */
function createPanelClient(panel) {
  if (process.env.NODE_ENV === 'production' && new URL(panel.base_url).protocol !== 'https:') {
    throw new Error('X-UI panel URL must use HTTPS in production');
  }

  const httpsAgent = new https.Agent({
    rejectUnauthorized: true,
    ...(process.env.XUI_CA_CERT ? { ca: fs.readFileSync(process.env.XUI_CA_CERT) } : {}),
  });

  let originHeader = '';
  let refererHeader = '';
  try {
    const parsedUrl = new URL(panel.base_url);
    originHeader = parsedUrl.origin;
    refererHeader = `${panel.base_url.replace(/\/+$/, '')}/`;
  } catch {
    originHeader = '';
    refererHeader = '';
  }

  const client = axios.create({
    timeout: parseInt(process.env.XUI_API_TIMEOUT || '10000'),
    withCredentials: true,
    httpsAgent: httpsAgent,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept': 'application/json, text/plain, */*',
      ...(originHeader ? { 'Origin': originHeader, 'Referer': refererHeader } : {}),
    },
  });

  // Configure retry
  axiosRetry(client, {
    retries: parseInt(process.env.XUI_API_RETRY || '3'),
    retryDelay: axiosRetry.exponentialDelay,
    retryCondition: (error) => {
      return axiosRetry.isNetworkOrIdempotentRequestError(error) ||
        (error.response && error.response.status >= 500);
    },
    onRetry: (retryCount, error) => {
      logger.warn(`Retrying X-UI API request (attempt ${retryCount}): ${error.message}`);
    },
  });

  // Cookie jar & CSRF token state for this panel client
  let cookies = {};
  let csrfToken = '';

  client.interceptors.response.use(
    (response) => {
      const setCookie = response.headers['set-cookie'];
      if (setCookie) {
        setCookie.forEach((cookieStr) => {
          const firstPart = cookieStr.split(';')[0];
          const eqIndex = firstPart.indexOf('=');
          if (eqIndex > 0) {
            const name = firstPart.slice(0, eqIndex).trim();
            const value = firstPart.slice(eqIndex + 1).trim();
            if (name) {
              cookies[name] = value;
            }
          }
        });
      }

      const headerToken = response.headers['x-csrf-token'] || response.headers['csrf-token'];
      if (headerToken) {
        csrfToken = String(headerToken).trim();
      }
      return response;
    },
    (error) => Promise.reject(error)
  );

  client.interceptors.request.use((config) => {
    const cookieStr = Object.entries(cookies)
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
    if (cookieStr) {
      config.headers['Cookie'] = cookieStr;
    }

    const method = (config.method || 'get').toLowerCase();
    if (csrfToken && ['post', 'put', 'delete', 'patch'].includes(method)) {
      config.headers['X-CSRF-Token'] = csrfToken;
    }
    return config;
  });

  return {
    client,
    getCookies: () => cookies,
    setCookies: (c) => { cookies = c; },
    getCsrfToken: () => csrfToken,
    setCsrfToken: (t) => { csrfToken = t || ''; },
  };
}

/**
 * Extract CSRF token from HTML response
 */
function extractCsrfFromHtml(html) {
  if (typeof html !== 'string') return '';
  const patterns = [
    /<meta\s+[^>]*name=["']csrf-token["'][^>]*content=["']([^"']+)["']/i,
    /<meta\s+[^>]*content=["']([^"']+)["'][^>]*name=["']csrf-token["']/i,
    /csrf[_-]?token["']?\s*[:=]\s*["']([^"']+)["']/i,
  ];
  for (const re of patterns) {
    const match = html.match(re);
    if (match && match[1]) return match[1].trim();
  }
  return '';
}

/**
 * Perform pre-login CSRF handshake for 3x-ui v3.x panels
 * Safe no-op on older panels without CSRF protection
 */
async function fetchCsrfToken(client, panel, setCsrfToken) {
  // 1. Try GET / (login page HTML often contains <meta name="csrf-token"> and sets session cookie)
  try {
    const pageRes = await client.get(getPanelUrl(panel, '/'), {
      headers: { 'Accept': 'text/html,application/xhtml+xml,application/json,*/*' },
      validateStatus: (s) => s < 500,
      'axios-retry': { retries: 0 },
    });
    const headerToken = pageRes.headers?.['x-csrf-token'] || pageRes.headers?.['csrf-token'];
    const htmlToken = extractCsrfFromHtml(pageRes.data);
    const found = headerToken || htmlToken;
    if (found) {
      setCsrfToken(found);
      logger.debug(`Fetched CSRF token from panel root for ${panel.name}`);
      return found;
    }
  } catch (err) {
    logger.debug(`Pre-login GET / skipped for ${panel.name}: ${err.message}`);
  }

  // 2. Try dedicated GET /csrf-token endpoint (used by some 3x-ui v3+ builds)
  try {
    const csrfRes = await client.get(getPanelUrl(panel, '/csrf-token'), {
      validateStatus: (s) => s < 500,
      'axios-retry': { retries: 0 },
    });
    const data = csrfRes.data;
    const token =
      csrfRes.headers?.['x-csrf-token'] ||
      (typeof data === 'string' && data.length < 256 && !data.includes('<') ? data.trim() : '') ||
      data?.token ||
      data?.csrfToken ||
      data?.csrf_token ||
      data?.obj?.token ||
      (typeof data?.obj === 'string' ? data.obj : '') ||
      extractCsrfFromHtml(data);

    if (token) {
      setCsrfToken(String(token).trim());
      logger.debug(`Fetched CSRF token from /csrf-token for ${panel.name}`);
      return String(token).trim();
    }
  } catch (err) {
    logger.debug(`Pre-login GET /csrf-token skipped for ${panel.name}: ${err.message}`);
  }

  return '';
}

/**
 * Login to X-UI panel and return authenticated client
 */
async function loginToPanel(panel) {
  const password = decrypt(panel.encrypted_password);
  const { client, getCookies, setCookies, getCsrfToken, setCsrfToken } = createPanelClient(panel);

  // Clear cached session for this panel
  sessionCache.delete(panel.id);

  const loginUrl = getPanelUrl(panel, '/login');

  try {
    // Step 0: Fetch CSRF token & initial cookie for 3x-ui v3.x panels
    await fetchCsrfToken(client, panel, setCsrfToken);

    let response;
    
    // Attempt 1: Try form-urlencoded format (used by standard Sanaei 3x-ui and many X-UI panels)
    try {
      const params = new URLSearchParams();
      params.append('username', panel.username);
      params.append('password', password);

      response = await client.post(loginUrl, params, {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      });
    } catch (formErr) {
      // If form-urlencoded returns 400/404/405/415, try JSON body format
      if (formErr.response && [400, 404, 405, 415].includes(formErr.response.status)) {
        response = await client.post(loginUrl, {
          username: panel.username,
          password: password,
        }, {
          headers: { 'Content-Type': 'application/json' },
        });
      } else {
        throw formErr;
      }
    }

    if (response.data && response.data.success === true) {
      // Refresh CSRF token after login in case panel rotates it on auth
      await fetchCsrfToken(client, panel, setCsrfToken).catch(() => {});

      const sessionData = {
        client,
        getCookies,
        setCookies,
        getCsrfToken,
        setCsrfToken,
        panelId: panel.id,
        loginTime: Date.now(),
      };
      sessionCache.set(panel.id, sessionData);
      logger.info(`Successfully logged in to panel: ${panel.name}`);
      return sessionData;
    } else {
      const msg = response.data?.msg || 'نام کاربری یا رمز عبور نادرست است';
      throw new Error(`X-UI Login failed: ${msg}`);
    }
  } catch (err) {
    if (err.response) {
      logger.error(`X-UI Login HTTP error for panel ${panel.name}:`, {
        status: err.response.status,
        data: err.response.data,
      });

      if (err.response.status === 403) {
        throw new Error('کد 403: دسترسی توسط پنل رد شد (نام کاربری/رمز، محدودیت IP/دامنه یا احراز هویت دومرحله‌ای 2FA را بررسی کنید)');
      }
      if (err.response.status === 404) {
        throw new Error('کد 404: آدرس پنل یا پورت/مسیر آن یافت نشد');
      }
      throw new Error(`X-UI Login failed (HTTP ${err.response.status})`);
    }
    logger.error(`X-UI Login network error for panel ${panel.name}:`, err.message);
    throw err;
  }
}

/**
 * Get or create authenticated session for a panel
 * Session is valid for 2 hours
 */
async function getSession(panel) {
  const cached = sessionCache.get(panel.id);
  const SESSION_TTL = 2 * 60 * 60 * 1000; // 2 hours

  if (cached && Date.now() - cached.loginTime < SESSION_TTL) {
    return cached;
  }

  return loginToPanel(panel);
}

/**
 * Test connection to an X-UI panel
 * Returns { success, message, panelInfo }
 */
async function testConnection(panel) {
  try {
    const session = await loginToPanel(panel);
    // Try to fetch inbounds as a further connectivity test
    const listUrl = getPanelUrl(panel, '/panel/api/inbounds/list');
    const response = await session.client.get(listUrl);
    const success = response.data && response.data.success === true;
    return {
      success,
      message: success ? 'اتصال موفق بود ✅' : `خطا: ${response.data?.msg || 'پاسخ نامعتبر'}`,
      inboundCount: success ? (response.data.obj || []).length : 0,
    };
  } catch (err) {
    logger.error(`Connection test failed for panel ${panel.name}:`, err.message);
    return {
      success: false,
      message: `اتصال ناموفق: ${err.message}`,
    };
  }
}

/**
 * Get all inbounds from a panel
 */
async function getInbounds(panel) {
  const session = await getSession(panel);
  const response = await session.client.get(getPanelUrl(panel, '/panel/api/inbounds/list'));

  if (!response.data || !response.data.success) {
    throw new Error(response.data?.msg || 'Failed to fetch inbounds');
  }

  return response.data.obj || [];
}

/**
 * Get a specific inbound by ID
 */
async function getInbound(panel, inboundId) {
  const session = await getSession(panel);
  const response = await session.client.get(getPanelUrl(panel, `/panel/api/inbounds/get/${inboundId}`));

  if (!response.data || !response.data.success) {
    throw new Error(response.data?.msg || `Failed to fetch inbound ${inboundId}`);
  }

  return response.data.obj;
}

/**
 * Get all clients of an inbound
 */
async function getClients(panel, inboundId) {
  const inbound = await getInbound(panel, inboundId);
  if (!inbound) return [];

  let settings = {};
  try {
    settings = typeof inbound.settings === 'string'
      ? JSON.parse(inbound.settings)
      : inbound.settings || {};
  } catch {
    settings = {};
  }

  return settings.clients || [];
}

/**
 * Create ONE unified client attached to multiple inbounds (3x-ui v3.4+ /panel/api/clients/add)
 * Returns { supported: false } if the panel doesn't expose /panel/api/clients/add (HTTP 404)
 */
async function createUnifiedClient(panel, inboundIds, clientData) {
  const session = await getSession(panel);

  const expiryTime = clientData.expiryDays
    ? Date.now() + clientData.expiryDays * 24 * 60 * 60 * 1000
    : 0;

  const trafficBytes = clientData.trafficGB
    ? clientData.trafficGB * 1024 * 1024 * 1024
    : 0;

  const subId = clientData.subId || clientData.uuid.replace(/-/g, '').substring(0, 16);

  const payload = {
    client: {
      uuid: clientData.uuid,
      id: clientData.uuid,
      email: clientData.email,
      totalGB: trafficBytes,
      expiryTime: expiryTime,
      enable: true,
      tgId: parseInt(clientData.tgId, 10) || 0,
      subId,
      limitIp: 0,
    },
    inboundIds: inboundIds.map((id) => parseInt(id, 10)),
  };

  logger.debug(`Creating unified client in inbounds [${inboundIds.join(', ')}] on panel ${panel.name}`, {
    email: clientData.email,
    uuid: clientData.uuid,
  });

  try {
    const response = await session.client.post(getPanelUrl(panel, '/panel/api/clients/add'), payload);
    if (!response?.data || !response.data.success) {
      const msg = response?.data?.msg || 'Failed to create unified client';
      throw new Error(`X-UI createUnifiedClient failed: ${msg}`);
    }

    const obj = response.data.obj || {};
    logger.info(`Unified client created successfully: ${clientData.email} on panel ${panel.name} (${inboundIds.length} inbounds)`);
    return {
      supported: true,
      success: true,
      uuid: obj.uuid || obj.id || clientData.uuid,
      email: obj.email || clientData.email,
      subId: obj.subId || subId,
    };
  } catch (err) {
    if (err.response && err.response.status === 404) {
      logger.debug(`Unified endpoint /panel/api/clients/add returned 404 on panel ${panel.name}, falling back to per-inbound creation`);
      return { supported: false };
    }
    throw err;
  }
}

/**
 * Create a client in a specific inbound
 * @param {Object} panel - Panel object
 * @param {number} inboundId - X-UI Inbound ID
 * @param {Object} clientData - { uuid, email, trafficGB, expiryDays, subId }
 */
async function createClient(panel, inboundId, clientData) {
  const session = await getSession(panel);

  const expiryTime = clientData.expiryDays
    ? Date.now() + clientData.expiryDays * 24 * 60 * 60 * 1000
    : 0;

  const trafficBytes = clientData.trafficGB
    ? clientData.trafficGB * 1024 * 1024 * 1024
    : 0;

  const subId = clientData.subId || clientData.uuid.replace(/-/g, '').substring(0, 16);

  const legacyClientConfig = {
    id: clientData.uuid,
    email: clientData.email,
    totalGB: trafficBytes,
    expiryTime: expiryTime,
    enable: true,
    tgId: clientData.tgId || '',
    subId,
    limitIp: 0,
  };

  const legacyPayload = {
    id: inboundId,
    settings: JSON.stringify({ clients: [legacyClientConfig] }),
  };

  const v3Payload = {
    client: {
      uuid: clientData.uuid,
      id: clientData.uuid,
      email: clientData.email,
      totalGB: trafficBytes,
      expiryTime: expiryTime,
      enable: true,
      tgId: parseInt(clientData.tgId, 10) || 0,
      subId,
      limitIp: 0,
    },
    inboundIds: [inboundId],
  };

  logger.debug(`Creating client in inbound ${inboundId} on panel ${panel.name}`, {
    email: clientData.email,
    uuid: clientData.uuid,
  });

  const attempts = [
    { path: '/panel/api/inbounds/addClient', payload: legacyPayload },
    { path: '/panel/api/clients/add', payload: v3Payload },
    { path: '/panel/inbound/addClient', payload: legacyPayload },
  ];

  let response = null;
  let lastError = null;

  for (const attempt of attempts) {
    try {
      const res = await session.client.post(getPanelUrl(panel, attempt.path), attempt.payload);
      response = res;
      lastError = null;
      break;
    } catch (err) {
      lastError = err;
      if (err.response && err.response.status === 404) {
        logger.debug(`Endpoint ${attempt.path} returned 404 on panel ${panel.name}, trying fallback...`);
        continue;
      }
      throw err;
    }
  }

  if (lastError) {
    throw lastError;
  }

  if (!response?.data || !response.data.success) {
    const msg = response?.data?.msg || 'Failed to create client';
    throw new Error(`X-UI createClient failed: ${msg}`);
  }

  logger.info(`Client created successfully: ${clientData.email} on panel ${panel.name}`);
  return {
    success: true,
    uuid: clientData.uuid,
    email: clientData.email,
    subId,
  };
}

/**
 * Update client traffic limit and expiry
 */
async function updateClient(panel, inboundId, clientId, updateData) {
  const session = await getSession(panel);

  const updatePayload = {};
  if (updateData.trafficGB !== undefined) {
    updatePayload.totalGB = updateData.trafficGB * 1024 * 1024 * 1024;
  }
  if (updateData.expiryDays !== undefined) {
    updatePayload.expiryTime = Date.now() + updateData.expiryDays * 24 * 60 * 60 * 1000;
  }
  if (updateData.expiryTimestamp !== undefined) {
    updatePayload.expiryTime = updateData.expiryTimestamp;
  }
  if (updateData.enable !== undefined) {
    updatePayload.enable = updateData.enable;
  }

  // First get current client data
  const clients = await getClients(panel, inboundId);
  const currentClient = clients.find(
    (c) => c.id === clientId || c.uuid === clientId || c.email === clientId
  );

  if (!currentClient) {
    throw new Error(`Client ${clientId} not found in inbound ${inboundId}`);
  }

  const updatedClient = { ...currentClient, ...updatePayload };
  const targetEmail = currentClient.email || updateData.email || clientId;

  const payload = {
    id: inboundId,
    settings: JSON.stringify({ clients: [updatedClient] }),
  };

  const updateAttempts = [
    { path: `/panel/api/clients/update/${encodeURIComponent(targetEmail)}`, payload: { client: updatedClient } },
    { path: `/panel/api/inbounds/updateClient/${clientId}`, payload },
    { path: `/panel/inbound/updateClient/${clientId}`, payload },
  ];

  let response = null;
  let lastError = null;
  for (const attempt of updateAttempts) {
    try {
      response = await session.client.post(getPanelUrl(panel, attempt.path), attempt.payload);
      lastError = null;
      break;
    } catch (err) {
      lastError = err;
      if (err.response && err.response.status === 404) continue;
      throw err;
    }
  }
  if (lastError) throw lastError;

  if (!response?.data || !response.data.success) {
    throw new Error(response?.data?.msg || 'Failed to update client');
  }

  return true;
}

/**
 * Delete a client from an inbound (or unified client by email on 3x-ui v3.4+)
 */
async function deleteClient(panel, inboundId, clientId, email) {
  const session = await getSession(panel);
  const delPaths = [];
  if (email) {
    delPaths.push(`/panel/api/clients/del/${encodeURIComponent(email)}`);
  }
  delPaths.push(
    `/panel/api/inbounds/${inboundId}/delClient/${clientId}`,
    `/panel/api/clients/del/${encodeURIComponent(clientId)}`,
    `/panel/inbound/${inboundId}/delClient/${clientId}`
  );

  let response = null;
  let lastError = null;
  for (const p of delPaths) {
    try {
      response = await session.client.post(getPanelUrl(panel, p));
      if (response?.data?.success) {
        return { scope: p.includes('/inbounds/') || p.startsWith('/panel/inbound/') ? 'inbound' : 'panel' };
      }
      lastError = new Error(response?.data?.msg || 'Failed to delete client');
    } catch (err) {
      lastError = err;
      if (err.response && err.response.status === 404) continue;
      throw err;
    }
  }
  if (lastError) throw lastError;
  return true;
}

/**
 * Reset traffic for a specific client by email
 */
async function resetClientTraffic(panel, inboundId, email) {
  const session = await getSession(panel);
  const resetPaths = [
    `/panel/api/clients/resetTraffic/${encodeURIComponent(email)}`,
    `/panel/api/inbounds/${inboundId}/resetClientTraffic/${encodeURIComponent(email)}`,
    `/panel/inbound/${inboundId}/resetClientTraffic/${encodeURIComponent(email)}`,
  ];

  let response = null;
  let lastError = null;
  for (const p of resetPaths) {
    try {
      response = await session.client.post(getPanelUrl(panel, p));
      lastError = null;
      break;
    } catch (err) {
      lastError = err;
      if (err.response && err.response.status === 404) continue;
      throw err;
    }
  }
  if (lastError) throw lastError;

  if (!response?.data || !response.data.success) {
    throw new Error(response?.data?.msg || 'Failed to reset client traffic');
  }

  return true;
}

/**
 * Get client traffic stats by email
 */
async function getClientStats(panel, email) {
  const session = await getSession(panel);
  try {
    const response = await session.client.get(
      getPanelUrl(panel, `/panel/api/inbounds/getClientTraffics/${email}`)
    );

    if (!response.data || !response.data.success) {
      return null;
    }

    return response.data.obj;
  } catch (err) {
    logger.warn(`Could not fetch stats for ${email}: ${err.message}`);
    return null;
  }
}

/**
 * Fetch panel settings and extract the panel's native subscription base URL
 * e.g. https://msi.mozarella.ir:8443/sub
 */
async function getPanelSubBaseUrl(panel) {
  try {
    const session = await getSession(panel);
    const candidates = [
      { method: 'post', path: '/panel/api/setting/all' },
      { method: 'get', path: '/panel/api/setting/all' },
      { method: 'post', path: '/panel/setting/all' },
      { method: 'get', path: '/panel/setting/all' },
    ];

    let response = null;
    for (const c of candidates) {
      try {
        response = c.method === 'post'
          ? await session.client.post(getPanelUrl(panel, c.path), {}, { 'axios-retry': { retries: 0 } })
          : await session.client.get(getPanelUrl(panel, c.path), { 'axios-retry': { retries: 0 } });
        if (response?.data?.success && response?.data?.obj) break;
      } catch (err) {
        if (err.response && [404, 405].includes(err.response.status)) continue;
        throw err;
      }
    }

    const obj = response?.data?.obj;
    if (!obj) return null;

    if (obj.subURI && String(obj.subURI).trim()) {
      return String(obj.subURI).trim().replace(/\/+$/, '');
    }

    if (obj.subEnable === false || obj.subEnable === 'false' || obj.subEnable === 0) {
      return null;
    }

    let fallbackHost = '';
    let fallbackProto = 'https';
    try {
      const parsed = new URL(panel.base_url);
      fallbackHost = parsed.hostname;
      fallbackProto = parsed.protocol.replace(':', '');
    } catch {}

    const host = (obj.subDomain && String(obj.subDomain).trim()) || fallbackHost;
    if (!host) return null;

    const hasCert = Boolean((obj.subCertFile && obj.subKeyFile) || (obj.webCertFile && obj.webKeyFile));
    const proto = hasCert ? 'https' : fallbackProto;
    const port = obj.subPort ? String(obj.subPort).trim() : '';
    let subPath = (obj.subPath && String(obj.subPath).trim()) || '/sub';
    if (!subPath.startsWith('/')) subPath = '/' + subPath;
    subPath = subPath.replace(/\/+$/, '');

    return `${proto}://${host}${port ? ':' + port : ''}${subPath}`;
  } catch (err) {
    logger.warn(`Could not fetch subscription settings for panel ${panel.name}: ${err.message}`);
    return null;
  }
}

/**
 * Get panel server info/status
 */
async function getPanelInfo(panel) {
  const session = await getSession(panel);
  try {
    const response = await session.client.get(getPanelUrl(panel, '/server/status'));
    if (response.data && response.data.success) {
      return response.data.obj;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Generate config link for a client based on inbound settings
 */
function generateConfigLink(inboundRaw, clientUuid, clientEmail, panelBaseUrl) {
  try {
    let settings = {};
    let streamSettings = {};
    let sniffing = {};

    try {
      settings = typeof inboundRaw.settings === 'string'
        ? JSON.parse(inboundRaw.settings)
        : inboundRaw.settings || {};
      streamSettings = typeof inboundRaw.streamSettings === 'string'
        ? JSON.parse(inboundRaw.streamSettings)
        : inboundRaw.streamSettings || {};
    } catch {
      return null;
    }

    const protocol = inboundRaw.protocol;
    const port = inboundRaw.port;

    // Extract host from base URL
    let host = '';
    try {
      host = new URL(panelBaseUrl).hostname;
    } catch {
      host = panelBaseUrl;
    }

    const network = streamSettings.network || 'tcp';
    const security = streamSettings.security || 'none';

    if (protocol === 'vless') {
      const params = new URLSearchParams();
      params.set('type', network);
      params.set('security', security);

      if (security === 'reality') {
        const realitySettings = streamSettings.realitySettings || {};
        const realityInner = realitySettings.settings || {};
        params.set('pbk', realitySettings.publicKey || realityInner.publicKey || '');
        params.set('fp', realitySettings.fingerprint || realityInner.fingerprint || 'chrome');
        params.set('spx', realitySettings.spiderX || realityInner.spiderX || '/');
        if (realitySettings.serverNames && realitySettings.serverNames.length > 0) {
          params.set('sni', realitySettings.serverNames[0]);
        }
        params.set('sid', realitySettings.shortIds ? realitySettings.shortIds[0] : '');
      } else if (security === 'tls') {
        const tlsSettings = streamSettings.tlsSettings || {};
        params.set('sni', tlsSettings.serverName || host);
        params.set('fp', tlsSettings.fingerprint || 'chrome');
      }

      if (network === 'ws') {
        const wsSettings = streamSettings.wsSettings || {};
        params.set('path', wsSettings.path || '/');
        params.set('host', (wsSettings.headers && wsSettings.headers.Host) || host);
      } else if (network === 'grpc') {
        const grpcSettings = streamSettings.grpcSettings || {};
        params.set('serviceName', grpcSettings.serviceName || '');
        params.set('mode', grpcSettings.multiMode ? 'multi' : 'gun');
      } else if (network === 'xhttp') {
        const xhttpSettings = streamSettings.xhttpSettings || {};
        params.set('path', xhttpSettings.path || '/');
        if (xhttpSettings.host) {
          params.set('host', xhttpSettings.host);
        }
        if (xhttpSettings.mode) {
          params.set('mode', xhttpSettings.mode);
        }
      } else if (network === 'tcp' && security === 'reality') {
        const tcpSettings = streamSettings.tcpSettings || {};
        const headerType = (tcpSettings.header && tcpSettings.header.type) || 'none';
        params.set('headerType', headerType);
        if (streamSettings.realitySettings) {
          params.set('dest', streamSettings.realitySettings.dest || '');
        }
      }

      const remark = encodeURIComponent(clientEmail);
      return `vless://${clientUuid}@${host}:${port}?${params.toString()}#${remark}`;
    }

    if (protocol === 'trojan') {
      const params = new URLSearchParams();
      params.set('type', network);
      params.set('security', security === 'none' ? 'tls' : security);

      if (security === 'tls' || security === 'none') {
        const tlsSettings = streamSettings.tlsSettings || {};
        params.set('sni', tlsSettings.serverName || host);
        params.set('fp', tlsSettings.fingerprint || 'chrome');
      }

      if (network === 'ws') {
        const wsSettings = streamSettings.wsSettings || {};
        params.set('path', wsSettings.path || '/');
        params.set('host', (wsSettings.headers && wsSettings.headers.Host) || host);
      }

      // Trojan password from client settings
      const clientConfig = (settings.clients || []).find(
        (c) => c.id === clientUuid || c.password === clientUuid
      );
      const trojanPassword = clientConfig ? (clientConfig.password || clientUuid) : clientUuid;

      const remark = encodeURIComponent(clientEmail);
      return `trojan://${trojanPassword}@${host}:${port}?${params.toString()}#${remark}`;
    }

    if (protocol === 'vmess') {
      // Get vmessId - might be UUID
      const vmessConfig = {
        v: '2',
        ps: clientEmail,
        add: host,
        port: String(port),
        id: clientUuid,
        aid: '0',
        scy: 'auto',
        net: network,
        type: 'none',
        host: host,
        path: '/',
        tls: security === 'tls' ? 'tls' : '',
        sni: host,
        alpn: '',
      };

      if (network === 'ws') {
        const wsSettings = streamSettings.wsSettings || {};
        vmessConfig.path = wsSettings.path || '/';
        vmessConfig.host = (wsSettings.headers && wsSettings.headers.Host) || host;
      }

      if (security === 'tls') {
        const tlsSettings = streamSettings.tlsSettings || {};
        vmessConfig.sni = tlsSettings.serverName || host;
      }

      const encoded = Buffer.from(JSON.stringify(vmessConfig)).toString('base64');
      return `vmess://${encoded}`;
    }

    if (protocol === 'shadowsocks') {
      // Extract method and password from settings
      const ssSettings = settings;
      const method = ssSettings.method || 'aes-256-gcm';
      const ssPassword = ssSettings.password || clientUuid;
      const credentials = Buffer.from(`${method}:${ssPassword}`).toString('base64');
      const remark = encodeURIComponent(clientEmail);
      return `ss://${credentials}@${host}:${port}#${remark}`;
    }

    return null;
  } catch (err) {
    logger.error('Error generating config link:', err);
    return null;
  }
}

/**
 * Clear cached session for a panel (force re-login next time)
 */
function clearSession(panelId) {
  sessionCache.delete(panelId);
}

module.exports = {
  loginToPanel,
  getSession,
  testConnection,
  getInbounds,
  getInbound,
  getClients,
  createUnifiedClient,
  createClient,
  updateClient,
  deleteClient,
  resetClientTraffic,
  getClientStats,
  getPanelInfo,
  getPanelSubBaseUrl,
  generateConfigLink,
  clearSession,
};
