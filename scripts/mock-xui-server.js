'use strict';

/**
 * Local Mock 3x-ui / X-UI Panel Server for localhost testing.
 * Usage: npm run mock:xui
 * Default URL: http://127.0.0.1:2053
 * Default credentials: admin / admin123
 */

const express = require('express');

function createMockXuiApp(options = {}) {
  const expectedUser = options.username || process.env.MOCK_XUI_USER || 'admin';
  const expectedPass = options.password || process.env.MOCK_XUI_PASS || 'admin123';
  const basePath = (options.basePath || process.env.MOCK_XUI_PATH || '').replace(/\/+$/, '');
  const requireCsrf = Boolean(options.requireCsrf);
  const v3ClientsApi = Boolean(options.v3ClientsApi);
  const validCookieValue = 'mock_3xui_session_token_abc123==';
  const validCsrfToken = 'mock_csrf_token_xyz789';
  const csrfCookieName = '3xui_csrf';

  const inbounds = [
    {
      id: 1,
      up: 0,
      down: 0,
      total: 0,
      remark: 'VLESS-Reality-Local',
      enable: true,
      expiryTime: 0,
      listen: '',
      port: 443,
      protocol: 'vless',
      settings: JSON.stringify({ clients: [], decryption: 'none', fallbacks: [] }),
      streamSettings: JSON.stringify({
        network: 'tcp',
        security: 'reality',
        realitySettings: {
          show: false,
          dest: 'www.google.com:443',
          serverNames: ['www.google.com'],
          shortIds: ['a1b2c3d4'],
          settings: {
            publicKey: 'MOCK_PUBLIC_KEY_FOR_LOCAL_TESTING_ONLY',
            fingerprint: 'chrome',
            spiderX: '/',
          },
        },
        tcpSettings: { header: { type: 'none' } },
      }),
      sniffing: JSON.stringify({ enabled: true, destOverride: ['http', 'tls'] }),
    },
    {
      id: 2,
      up: 0,
      down: 0,
      total: 0,
      remark: 'VLESS-WS-Local',
      enable: true,
      expiryTime: 0,
      listen: '',
      port: 8443,
      protocol: 'vless',
      settings: JSON.stringify({ clients: [], decryption: 'none', fallbacks: [] }),
      streamSettings: JSON.stringify({
        network: 'ws',
        security: 'tls',
        tlsSettings: { serverName: 'localhost', fingerprint: 'chrome' },
        wsSettings: { path: '/ws', headers: { Host: 'localhost' } },
      }),
      sniffing: JSON.stringify({ enabled: true, destOverride: ['http', 'tls'] }),
    },
  ];

  const app = express();
  app.locals.clientDeleteApiEnabled = options.clientDeleteApi !== false;
  app.use(express.urlencoded({ extended: true }));
  app.use(express.json());

  const router = express.Router();

  function requireCsrfIfEnabled(req, res, next) {
    if (!requireCsrf) return next();
    const cookieHeader = req.headers.cookie || '';
    const headerToken = req.headers['x-csrf-token'];
    if (!cookieHeader.includes(`${csrfCookieName}=`) || headerToken !== validCsrfToken) {
      return res.status(403).send('');
    }
    next();
  }

  function requireAuth(req, res, next) {
    const cookieHeader = req.headers.cookie || '';
    if (!cookieHeader.includes(`3x-ui=${validCookieValue}`)) {
      return res.status(401).json({ success: false, msg: 'Unauthorized' });
    }
    next();
  }

  router.get('/', (req, res) => {
    res.setHeader('Set-Cookie', `${csrfCookieName}=${validCsrfToken}; Path=/; HttpOnly`);
    return res.send(`<html><head><meta name="csrf-token" content="${validCsrfToken}"></head><body>3x-ui</body></html>`);
  });

  router.get('/csrf-token', (req, res) => {
    res.setHeader('Set-Cookie', `${csrfCookieName}=${validCsrfToken}; Path=/; HttpOnly`);
    return res.json({ success: true, token: validCsrfToken });
  });

  router.post('/login', requireCsrfIfEnabled, (req, res) => {
    const { username, password } = req.body || {};
    if (username === expectedUser && password === expectedPass) {
      const cookiesToSet = [`3x-ui=${validCookieValue}; Path=/; HttpOnly`];
      if (requireCsrf) {
        cookiesToSet.push(`${csrfCookieName}=${validCsrfToken}; Path=/; HttpOnly`);
      }
      res.setHeader('Set-Cookie', cookiesToSet);
      return res.json({ success: true, msg: 'Login successful', obj: null });
    }
    return res.status(200).json({ success: false, msg: 'Wrong username or password' });
  });

  router.get('/panel/api/inbounds/list', requireAuth, (req, res) => {
    return res.json({ success: true, msg: '', obj: inbounds });
  });

  router.get('/panel/api/inbounds/get/:id', requireAuth, (req, res) => {
    const id = parseInt(req.params.id, 10);
    const inbound = inbounds.find((ib) => ib.id === id);
    if (!inbound) return res.json({ success: false, msg: 'Inbound not found' });
    return res.json({ success: true, msg: '', obj: inbound });
  });

  router.post('/panel/api/inbounds/addClient', requireAuth, requireCsrfIfEnabled, (req, res) => {
    if (v3ClientsApi) {
      return res.status(404).send('');
    }
    const id = parseInt(req.body?.id, 10);
    const inbound = inbounds.find((ib) => ib.id === id);
    if (!inbound) return res.json({ success: false, msg: 'Inbound not found' });

    const parsedSettings = JSON.parse(inbound.settings);
    const newSettings = typeof req.body.settings === 'string'
      ? JSON.parse(req.body.settings)
      : req.body.settings;

    const newClients = newSettings?.clients || [];
    for (const c of newClients) {
      parsedSettings.clients.push({ ...c, up: 0, down: 0 });
    }
    inbound.settings = JSON.stringify(parsedSettings);
    return res.json({ success: true, msg: 'Client added', obj: null });
  });

  router.post('/panel/api/clients/add', requireAuth, requireCsrfIfEnabled, (req, res) => {
    const client = req.body?.client;
    const inboundIds = req.body?.inboundIds || [];
    if (!client || inboundIds.length === 0) {
      return res.json({ success: false, msg: 'Invalid payload' });
    }
    for (const rawId of inboundIds) {
      const inbound = inbounds.find((ib) => ib.id === parseInt(rawId, 10));
      if (!inbound) return res.json({ success: false, msg: `Inbound ${rawId} not found` });
      const parsedSettings = JSON.parse(inbound.settings);
      parsedSettings.clients.push({ ...client, up: 0, down: 0 });
      inbound.settings = JSON.stringify(parsedSettings);
    }
    return res.json({ success: true, msg: 'Client added via v3 clients API', obj: null });
  });

  router.post('/panel/api/inbounds/updateClient/:clientId', requireAuth, (req, res) => {
    const id = parseInt(req.body?.id, 10);
    const inbound = inbounds.find((ib) => ib.id === id);
    if (!inbound) return res.json({ success: false, msg: 'Inbound not found' });

    const parsedSettings = JSON.parse(inbound.settings);
    const updSettings = typeof req.body.settings === 'string'
      ? JSON.parse(req.body.settings)
      : req.body.settings;

    const updated = updSettings?.clients?.[0];
    if (updated) {
      const idx = parsedSettings.clients.findIndex(
        (c) => c.id === req.params.clientId || c.email === req.params.clientId
      );
      if (idx >= 0) {
        parsedSettings.clients[idx] = { ...parsedSettings.clients[idx], ...updated };
      }
    }
    inbound.settings = JSON.stringify(parsedSettings);
    return res.json({ success: true, msg: 'Client updated', obj: null });
  });

  router.post('/panel/api/clients/update/:email', requireAuth, requireCsrfIfEnabled, (req, res) => {
    const email = decodeURIComponent(req.params.email);
    const updated = req.body?.client || req.body;
    let found = false;
    for (const ib of inbounds) {
      const parsedSettings = JSON.parse(ib.settings);
      const idx = parsedSettings.clients.findIndex((c) => c.email === email || c.uuid === email || c.id === email);
      if (idx >= 0) {
        parsedSettings.clients[idx] = { ...parsedSettings.clients[idx], ...updated };
        ib.settings = JSON.stringify(parsedSettings);
        found = true;
      }
    }
    return res.json({ success: found, msg: found ? 'Updated' : 'Client not found' });
  });

  router.post('/panel/api/clients/del/:email', requireAuth, requireCsrfIfEnabled, (req, res) => {
    if (!app.locals.clientDeleteApiEnabled) return res.status(404).send('');
    const email = decodeURIComponent(req.params.email);
    let removed = false;
    for (const ib of inbounds) {
      const parsedSettings = JSON.parse(ib.settings);
      const before = parsedSettings.clients.length;
      parsedSettings.clients = parsedSettings.clients.filter((c) => c.email !== email && c.uuid !== email && c.id !== email);
      if (parsedSettings.clients.length < before) removed = true;
      ib.settings = JSON.stringify(parsedSettings);
    }
    return res.json({ success: removed, msg: removed ? 'Deleted' : 'Client not found' });
  });

  router.post('/panel/api/clients/resetTraffic/:email', requireAuth, requireCsrfIfEnabled, (req, res) => {
    const email = decodeURIComponent(req.params.email);
    let found = false;
    for (const ib of inbounds) {
      const parsedSettings = JSON.parse(ib.settings);
      for (const c of parsedSettings.clients) {
        if (c.email === email) {
          c.up = 0;
          c.down = 0;
          found = true;
        }
      }
      ib.settings = JSON.stringify(parsedSettings);
    }
    return res.json({ success: found, msg: found ? 'Reset' : 'Client not found' });
  });

  router.post('/panel/api/inbounds/:id/delClient/:clientId', requireAuth, (req, res) => {
    const id = parseInt(req.params.id, 10);
    const inbound = inbounds.find((ib) => ib.id === id);
    if (!inbound) return res.json({ success: false, msg: 'Inbound not found' });

    const parsedSettings = JSON.parse(inbound.settings);
    parsedSettings.clients = parsedSettings.clients.filter(
      (c) => c.id !== req.params.clientId && c.email !== req.params.clientId && c.uuid !== req.params.clientId
    );
    inbound.settings = JSON.stringify(parsedSettings);
    return res.json({ success: true, msg: 'Client deleted', obj: null });
  });

  router.get('/panel/api/inbounds/getClientTraffics/:email', requireAuth, (req, res) => {
    const email = req.params.email;
    for (const ib of inbounds) {
      const parsedSettings = JSON.parse(ib.settings);
      const client = parsedSettings.clients.find((c) => c.email === email);
      if (client) {
        return res.json({
          success: true,
          msg: '',
          obj: {
            id: ib.id,
            email: client.email,
            enable: client.enable !== false,
            up: client.up || 104857600,
            down: client.down || 524288000,
            total: client.totalGB || 0,
            expiryTime: client.expiryTime || 0,
          },
        });
      }
    }
    return res.json({ success: false, msg: 'Client not found' });
  });

  router.get('/server/status', requireAuth, (req, res) => {
    return res.json({ success: true, msg: '', obj: { cpu: 5.2, mem: { current: 512, total: 2048 } } });
  });

  router.post('/panel/setting/all', requireAuth, requireCsrfIfEnabled, (req, res) => {
    return res.json({
      success: true,
      msg: '',
      obj: {
        subEnable: true,
        subURI: 'https://sub.example.local:8443/sub',
        subDomain: 'sub.example.local',
        subPort: 8443,
        subPath: '/sub/',
      },
    });
  });

  app.use(basePath || '/', router);
  app.locals.inbounds = inbounds;
  return app;
}

if (require.main === module) {
  const port = parseInt(process.env.MOCK_XUI_PORT || '2053', 10);
  const basePath = (process.env.MOCK_XUI_PATH || '').replace(/\/+$/, '');
  const app = createMockXuiApp();
  app.listen(port, '127.0.0.1', () => {
    console.log(`Mock X-UI Panel running at http://127.0.0.1:${port}${basePath}`);
    console.log(`Credentials: ${process.env.MOCK_XUI_USER || 'admin'} / ${process.env.MOCK_XUI_PASS || 'admin123'}`);
  });
}

module.exports = { createMockXuiApp };

