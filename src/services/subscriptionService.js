'use strict';

const express = require('express');
const { getDatabase } = require('../database/database');
const { getServiceById } = require('./serviceService');
const panelService = require('./panelService');
const logger = require('../utils/logger');

let subscriptionServer = null;
let nextRateLimitCleanup = 0;

/**
 * Generate subscription content for a service
 * Returns base64-encoded list of all config links
 */
function generateSubscriptionContent(service) {
  if (!service || !service.clients) return '';

  const configLinks = service.clients
    .filter((c) => c.provisioning_status === 'success' && c.config_link)
    .map((c) => c.config_link);

  if (configLinks.length === 0) return '';

  // Base64-encode all config links joined by newline
  const combined = configLinks.join('\n');
  return Buffer.from(combined).toString('base64');
}

/**
 * Get subscription URL for a service
 */
function getSubscriptionUrl(subscriptionToken) {
  const baseUrl = process.env.SUBSCRIPTION_BASE_URL || 'http://localhost:3000';
  const path = process.env.SUBSCRIPTION_PATH || '/sub';
  const port = process.env.SUBSCRIPTION_PORT || '3000';

  const url = new URL(baseUrl);
  if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:') {
    throw new Error('SUBSCRIPTION_BASE_URL must use HTTPS in production');
  }
  if (!url.port && url.protocol === 'http:') {
    url.port = port;
  }

  return `${url.origin}${path}/${subscriptionToken}`;
}

/**
 * Get the effective subscription URL for a service (prefers X-UI's native sub URL + subId if configured)
 */
function getServiceSubscriptionUrl(service) {
  if (!service) return '';

  const clientWithSub = (service.clients || []).find((c) => c.xui_sub_id && c.xui_panel_id);
  if (clientWithSub) {
    const panel = panelService.getPanelById(clientWithSub.xui_panel_id);
    if (panel && panel.sub_base_url && (process.env.NODE_ENV !== 'production' || panel.sub_base_url.startsWith('https://'))) {
      return `${panel.sub_base_url.replace(/\/+$/, '')}/${clientWithSub.xui_sub_id}`;
    }
  }

  return getSubscriptionUrl(service.subscription_token);
}

/**
 * Resolve subscription URL and auto-detect panel sub_base_url if missing
 */
async function resolveServiceSubscriptionUrl(service) {
  if (!service) return '';

  const clientWithSub = (service.clients || []).find((c) => c.xui_sub_id && c.xui_panel_id);
  if (clientWithSub) {
    let panel = panelService.getPanelById(clientWithSub.xui_panel_id);
    if (panel && !panel.sub_base_url) {
      await panelService.refreshPanelSubUrl(panel.id).catch(() => {});
      panel = panelService.getPanelById(clientWithSub.xui_panel_id);
    }
    if (panel && panel.sub_base_url && (process.env.NODE_ENV !== 'production' || panel.sub_base_url.startsWith('https://'))) {
      return `${panel.sub_base_url.replace(/\/+$/, '')}/${clientWithSub.xui_sub_id}`;
    }
  }

  return getSubscriptionUrl(service.subscription_token);
}

/**
 * Start the subscription HTTP server
 */
function startSubscriptionServer() {
  const port = parseInt(process.env.SUBSCRIPTION_PORT || '3000');
  const path = process.env.SUBSCRIPTION_PATH || '/sub';

  const app = express();
  if (process.env.NODE_ENV === 'production') {
    app.set('trust proxy', 'loopback');
  }

  // Rate limiting basic
  const requestCounts = new Map();

  app.use((req, res, next) => {
    const ip = req.ip;
    const now = Date.now();
    const windowMs = 60 * 1000; // 1 minute
    const maxRequests = 30;

    if (now >= nextRateLimitCleanup) {
      for (const [address, entry] of requestCounts) {
        if (now - entry.start > windowMs) requestCounts.delete(address);
      }
      nextRateLimitCleanup = now + windowMs;
    }

    if (requestCounts.size >= 10000 && !requestCounts.has(ip)) {
      return res.status(503).send('Service temporarily unavailable');
    }

    const count = requestCounts.get(ip) || { count: 0, start: now };
    if (now - count.start > windowMs) {
      count.count = 1;
      count.start = now;
    } else {
      count.count++;
    }
    requestCounts.set(ip, count);

    if (count.count > maxRequests) {
      return res.status(429).send('Too Many Requests');
    }
    next();
  });

  // Subscription endpoint
  app.get(`${path}/:token`, async (req, res) => {
    try {
      const { token } = req.params;

      if (!token || token.length < 10) {
        return res.status(400).send('Invalid subscription token');
      }

      const db = getDatabase();
      const service = db.prepare(`
        SELECT id FROM services WHERE subscription_token = ? AND status = 'active'
      `).get(token);

      if (!service) {
        return res.status(404).send('Subscription not found or expired');
      }

      // Check expiry
      const fullService = getServiceById(service.id);
      if (!fullService) {
        return res.status(404).send('Service not found');
      }

      if (new Date(fullService.expires_at) < new Date()) {
        return res.status(403).send('Service expired');
      }

      const content = generateSubscriptionContent(fullService);

      res.set({
        'Content-Type': 'text/plain; charset=utf-8',
        'Profile-Update-Interval': '12',
        'Subscription-Userinfo': `upload=0; download=0; total=${fullService.traffic_gb * 1024 * 1024 * 1024}; expire=${Math.floor(new Date(fullService.expires_at).getTime() / 1000)}`,
        'Content-Disposition': `attachment; filename="${fullService.client_name}.txt"`,
        'Cache-Control': 'no-store, private',
        'Referrer-Policy': 'no-referrer',
      });

      return res.send(content);
    } catch (err) {
      logger.error('Subscription server error:', { errorType: err.name });
      return res.status(500).send('Internal server error');
    }
  });

  // Health check
  app.get('/health', (req, res) => res.json({ status: 'ok' }));

  const host = process.env.NODE_ENV === 'production' ? '127.0.0.1' : '0.0.0.0';
  subscriptionServer = app.listen(port, host, () => {
    logger.info(`Subscription server running on ${host}:${port}`);
  });

  subscriptionServer.on('error', (err) => {
    logger.error('Subscription server error:', err);
  });

  return subscriptionServer;
}

/**
 * Stop the subscription server
 */
function stopSubscriptionServer() {
  if (subscriptionServer) {
    subscriptionServer.close();
    subscriptionServer = null;
  }
}

module.exports = {
  generateSubscriptionContent,
  getSubscriptionUrl,
  getServiceSubscriptionUrl,
  resolveServiceSubscriptionUrl,
  startSubscriptionServer,
  stopSubscriptionServer,
};
