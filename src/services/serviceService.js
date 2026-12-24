'use strict';

const { getDatabase } = require('../database/database');
const xuiService = require('./xuiService');
const panelService = require('./panelService');
const { generateUUID, generateClientEmail, generateSubToken, addDays, gbToBytes } = require('../utils/helpers');
const logger = require('../utils/logger');

/**
 * Provision a service after payment approval
 * This is idempotent - safe to call multiple times
 */
async function provisionService(orderId) {
  const db = getDatabase();

  const order = db.prepare(`
    SELECT o.*, p.name as product_name, p.traffic_gb, p.duration_days,
           p.panel_id, p.traffic_mode,
           u.telegram_id as user_telegram_id
    FROM orders o
    JOIN products p ON p.id = o.product_id
    JOIN users u ON u.id = o.user_id
    WHERE o.id = ?
  `).get(orderId);

  if (!order) throw new Error(`Order ${orderId} not found`);

  // Check order status - must be 'paid' to provision
  if (!['paid', 'provisioning', 'failed'].includes(order.status)) {
    throw new Error(`Order ${orderId} has status '${order.status}', cannot provision`);
  }

  // Idempotency: check if service already exists and completed
  const existingService = db.prepare('SELECT * FROM services WHERE order_id = ?').get(orderId);
  if (existingService && order.status === 'completed') {
    logger.info(`Order ${orderId} already provisioned (service ${existingService.id})`);
    return getServiceById(existingService.id);
  }

  // Update order to provisioning
  db.prepare("UPDATE orders SET status = 'provisioning', updated_at = datetime('now') WHERE id = ?").run(orderId);

  // Get product inbounds
  const productInbounds = db.prepare(`
    SELECT pi.inbound_id, xi.xui_inbound_id, xi.panel_id, xi.protocol, xi.name as inbound_name,
           xi.raw_data
    FROM product_inbounds pi
    JOIN xui_inbounds xi ON xi.id = pi.inbound_id
    WHERE pi.product_id = ?
  `).all(order.product_id);

  if (productInbounds.length === 0) {
    throw new Error(`Product ${order.product_id} has no inbounds configured`);
  }

  // Create service record if it doesn't exist
  let serviceId = existingService ? existingService.id : null;
  const expiresAt = addDays(new Date(), order.duration_days);
  const subscriptionToken = existingService ? existingService.subscription_token : generateSubToken();

  if (!serviceId) {
    const now = new Date().toISOString();
    const serviceResult = db.prepare(`
      INSERT INTO services (user_id, order_id, product_id, client_name, traffic_gb, duration_days, traffic_mode, status, expires_at, subscription_token, started_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, datetime('now'), ?, ?)
    `).run(
      order.user_id,
      orderId,
      order.product_id,
      order.client_name,
      order.traffic_gb,
      order.duration_days,
      order.traffic_mode || 'per_client',
      expiresAt.toISOString(),
      subscriptionToken,
      now,
      now
    );
    serviceId = serviceResult.lastInsertRowid;
    logger.info(`Created service ${serviceId} for order ${orderId}`);
  }

  // Get panel
  const panel = panelService.getPanelById(order.panel_id);
  if (!panel) throw new Error(`Panel ${order.panel_id} not found`);

  // Provision clients: prefer unified 3x-ui multi-inbound client when no clients succeeded yet
  const results = [];
  let allSuccess = true;
  let anySuccess = false;

  const existingAll = db.prepare('SELECT * FROM service_clients WHERE service_id = ?').all(serviceId);
  const anyAlreadySucceeded = existingAll.some((c) => c.provisioning_status === 'success');
  let usedUnifiedFlow = false;

  if (!anyAlreadySucceeded && productInbounds.length > 0) {
    const sharedUuid = generateUUID();
    const sharedEmail = generateClientEmail(order.client_name, serviceId);
    const sharedSubId = sharedUuid.replace(/-/g, '').substring(0, 16);
    const xuiInboundIds = productInbounds.map((pi) => pi.xui_inbound_id);

    // Ensure pending rows exist for all inbounds with the shared credentials
    const scIdByInbound = new Map();
    for (const pi of productInbounds) {
      const existing = existingAll.find((c) => c.xui_inbound_id === pi.inbound_id);
      if (existing) {
        db.prepare(`
          UPDATE service_clients SET
            xui_client_uuid = ?,
            xui_client_email = ?,
            xui_sub_id = ?,
            provisioning_status = 'pending',
            provisioning_error = NULL,
            provisioning_attempts = provisioning_attempts + 1,
            updated_at = datetime('now')
          WHERE id = ?
        `).run(sharedUuid, sharedEmail, sharedSubId, existing.id);
        scIdByInbound.set(pi.inbound_id, existing.id);
      } else {
        const scRes = db.prepare(`
          INSERT INTO service_clients (service_id, xui_panel_id, xui_inbound_id, xui_client_uuid, xui_client_email, xui_sub_id, protocol, provisioning_status, provisioning_attempts, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 1, datetime('now'), datetime('now'))
        `).run(serviceId, panel.id, pi.inbound_id, sharedUuid, sharedEmail, sharedSubId, pi.protocol);
        scIdByInbound.set(pi.inbound_id, scRes.lastInsertRowid);
      }
    }

    try {
      const unifiedRes = await xuiService.createUnifiedClient(panel, xuiInboundIds, {
        uuid: sharedUuid,
        email: sharedEmail,
        trafficGB: order.traffic_gb,
        expiryDays: order.duration_days,
        tgId: String(order.user_telegram_id),
        subId: sharedSubId,
      });

      if (unifiedRes.supported) {
        usedUnifiedFlow = true;
        const finalUuid = unifiedRes.uuid || sharedUuid;
        const finalEmail = unifiedRes.email || sharedEmail;
        const finalSubId = unifiedRes.subId || sharedSubId;

        for (const pi of productInbounds) {
          let configLink = null;
          try {
            const rawInbound = pi.raw_data ? JSON.parse(pi.raw_data) : null;
            if (rawInbound) {
              configLink = xuiService.generateConfigLink(rawInbound, finalUuid, finalEmail, panel.base_url);
            }
          } catch (configErr) {
            logger.warn(`Could not generate config link for unified client ${finalEmail}:`, configErr.message);
          }

          db.prepare(`
            UPDATE service_clients SET
              xui_client_uuid = ?,
              xui_client_email = ?,
              xui_sub_id = ?,
              provisioning_status = 'success',
              provisioning_error = NULL,
              config_link = ?,
              updated_at = datetime('now')
            WHERE id = ?
          `).run(finalUuid, finalEmail, finalSubId, configLink, scIdByInbound.get(pi.inbound_id));

          results.push({ inboundId: pi.inbound_id, status: 'success', email: finalEmail, configLink });
        }
        anySuccess = true;
        allSuccess = true;
      }
    } catch (err) {
      usedUnifiedFlow = true;
      logger.error(`Failed to create unified client for order ${orderId}:`, err.message);
      for (const pi of productInbounds) {
        db.prepare(`
          UPDATE service_clients SET
            provisioning_status = 'failed',
            provisioning_error = ?,
            updated_at = datetime('now')
          WHERE id = ?
        `).run(err.message, scIdByInbound.get(pi.inbound_id));
        results.push({ inboundId: pi.inbound_id, status: 'failed', error: err.message });
      }
      allSuccess = false;
      anySuccess = false;
    }
  }

  // Fallback per-inbound provisioning (for legacy X-UI panels without /panel/api/clients/add, or partial retry)
  if (!usedUnifiedFlow) {
    for (const productInbound of productInbounds) {
    // Check if this client already exists and succeeded
    const existingClient = db.prepare(`
      SELECT * FROM service_clients
      WHERE service_id = ? AND xui_inbound_id = ?
    `).get(serviceId, productInbound.inbound_id);

    if (existingClient && existingClient.provisioning_status === 'success') {
      logger.info(`Client for inbound ${productInbound.inbound_id} already provisioned, skipping`);
      results.push({ inboundId: productInbound.inbound_id, status: 'success', skipped: true });
      anySuccess = true;
      continue;
    }

    // Generate client credentials
    const uuid = existingClient ? existingClient.xui_client_uuid : generateUUID();
    const email = existingClient ? existingClient.xui_client_email : generateClientEmail(order.client_name, serviceId);
    const subId = existingClient ? existingClient.xui_sub_id : uuid.replace(/-/g, '').substring(0, 16);

    // Create or update service_client record as 'pending'
    let serviceClientId;
    if (existingClient) {
      serviceClientId = existingClient.id;
      db.prepare(`
        UPDATE service_clients SET
          provisioning_status = 'pending',
          provisioning_error = NULL,
          provisioning_attempts = provisioning_attempts + 1,
          updated_at = datetime('now')
        WHERE id = ?
      `).run(serviceClientId);
    } else {
      const scResult = db.prepare(`
        INSERT INTO service_clients (service_id, xui_panel_id, xui_inbound_id, xui_client_uuid, xui_client_email, xui_sub_id, protocol, provisioning_status, provisioning_attempts, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 1, datetime('now'), datetime('now'))
      `).run(
        serviceId,
        panel.id,
        productInbound.inbound_id,
        uuid,
        email,
        subId,
        productInbound.protocol
      );
      serviceClientId = scResult.lastInsertRowid;
    }

    // Attempt to create client in X-UI
    try {
      await xuiService.createClient(panel, productInbound.xui_inbound_id, {
        uuid,
        email,
        trafficGB: order.traffic_gb,
        expiryDays: order.duration_days,
        tgId: String(order.user_telegram_id),
        subId,
      });

      // Generate config link
      let configLink = null;
      try {
        const rawInbound = productInbound.raw_data ? JSON.parse(productInbound.raw_data) : null;
        if (rawInbound) {
          configLink = xuiService.generateConfigLink(rawInbound, uuid, email, panel.base_url);
        }
      } catch (configErr) {
        logger.warn(`Could not generate config link for client ${email}:`, configErr.message);
      }

      // Update service_client as success
      db.prepare(`
        UPDATE service_clients SET
          provisioning_status = 'success',
          provisioning_error = NULL,
          config_link = ?,
          updated_at = datetime('now')
        WHERE id = ?
      `).run(configLink, serviceClientId);

      results.push({ inboundId: productInbound.inbound_id, status: 'success', email, configLink });
      anySuccess = true;
      logger.info(`Successfully provisioned client ${email} for inbound ${productInbound.inbound_id}`);
    } catch (err) {
      logger.error(`Failed to create client for inbound ${productInbound.inbound_id}:`, err.message);

      // Update service_client as failed
      db.prepare(`
        UPDATE service_clients SET
          provisioning_status = 'failed',
          provisioning_error = ?,
          updated_at = datetime('now')
        WHERE id = ?
      `).run(err.message, serviceClientId);

      results.push({ inboundId: productInbound.inbound_id, status: 'failed', error: err.message });
      allSuccess = false;
    }
    }
  }

  // Update order and service status based on results
  if (allSuccess) {
    db.prepare("UPDATE orders SET status = 'completed', updated_at = datetime('now') WHERE id = ?").run(orderId);
    db.prepare("UPDATE services SET status = 'active', updated_at = datetime('now') WHERE id = ?").run(serviceId);
    logger.info(`Order ${orderId} fully provisioned`);
  } else if (anySuccess) {
    db.prepare("UPDATE orders SET status = 'failed', notes = ?, updated_at = datetime('now') WHERE id = ?").run(
      'بخشی از Clientها ساخته نشدند. نیاز به Retry است.',
      orderId
    );
    logger.warn(`Order ${orderId} partially provisioned`);
  } else {
    db.prepare("UPDATE orders SET status = 'failed', updated_at = datetime('now') WHERE id = ?").run(orderId);
    logger.error(`Order ${orderId} provisioning completely failed`);
  }

  const service = getServiceById(serviceId);
  return {
    service,
    results,
    allSuccess,
    anySuccess,
  };
}

/**
 * Retry failed clients for a service
 * Only retries clients with provisioning_status = 'failed'
 */
async function retryFailedClients(serviceId) {
  const db = getDatabase();

  const service = getServiceById(serviceId);
  if (!service) throw new Error(`Service ${serviceId} not found`);

  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(service.order_id);
  if (!order) throw new Error(`Order not found for service ${serviceId}`);

  // Reset order status for retry
  db.prepare("UPDATE orders SET status = 'paid', updated_at = datetime('now') WHERE id = ?").run(order.id);

  return provisionService(order.id);
}

/**
 * Get service by ID with all clients
 */
function getServiceById(id) {
  const db = getDatabase();
  const service = db.prepare(`
    SELECT s.*, u.telegram_id, u.first_name, u.username,
           p.name as product_name
    FROM services s
    JOIN users u ON u.id = s.user_id
    JOIN products p ON p.id = s.product_id
    WHERE s.id = ?
  `).get(id);

  if (!service) return null;

  const clients = db.prepare(`
    SELECT sc.*, xi.name as inbound_name, xi.protocol, xi.xui_inbound_id,
           xp.name as panel_name
    FROM service_clients sc
    JOIN xui_inbounds xi ON xi.id = sc.xui_inbound_id
    JOIN xui_panels xp ON xp.id = sc.xui_panel_id
    WHERE sc.service_id = ?
    ORDER BY sc.id
  `).all(id);

  return { ...service, clients };
}

/**
 * Get service by order ID
 */
function getServiceByOrderId(orderId) {
  const db = getDatabase();
  const service = db.prepare('SELECT id FROM services WHERE order_id = ?').get(orderId);
  if (!service) return null;
  return getServiceById(service.id);
}

/**
 * Get user services
 */
function getUserServices(userId) {
  const db = getDatabase();
  const services = db.prepare(`
    SELECT s.*, p.name as product_name
    FROM services s
    JOIN products p ON p.id = s.product_id
    WHERE s.user_id = ?
    ORDER BY s.created_at DESC
  `).all(userId);

  return services.map((s) => {
    const clients = db.prepare(`
      SELECT sc.*, xi.name as inbound_name, xi.protocol
      FROM service_clients sc
      JOIN xui_inbounds xi ON xi.id = sc.xui_inbound_id
      WHERE sc.service_id = ?
      ORDER BY sc.id
    `).all(s.id);
    return { ...s, clients };
  });
}

/**
 * Add traffic to all clients of a service
 */
async function addTrafficToService(serviceId, additionalGB, orderId = null) {
  const db = getDatabase();
  const service = getServiceById(serviceId);
  if (!service) throw new Error(`Service ${serviceId} not found`);
  if (service.status !== 'active' || !service.expires_at || new Date(service.expires_at).getTime() <= Date.now()) {
    throw new Error('Service time has expired or the service is not active; traffic add-ons are not allowed.');
  }
  if (orderId) {
    const order = db.prepare('SELECT status FROM orders WHERE id = ?').get(orderId);
    if (!order) throw new Error(`Add-on order ${orderId} not found`);
    if (order.status === 'completed') throw new Error(`Add-on order ${orderId} has already been applied`);
  }

  const newTrafficGB = service.traffic_gb + additionalGB;
  const panel = panelService.getPanelById(service.clients[0]?.xui_panel_id);
  if (!panel) throw new Error('Panel not found for service');

  const results = [];
  const seenEmails = new Set();
  for (const client of service.clients) {
    if (client.provisioning_status !== 'success') continue;
    if (client.xui_client_email && seenEmails.has(client.xui_client_email)) continue;
    if (client.xui_client_email) seenEmails.add(client.xui_client_email);

    try {
      await xuiService.updateClient(panel, client.xui_inbound_id, client.xui_client_uuid, {
        trafficGB: newTrafficGB,
      });
      results.push({ clientId: client.id, status: 'success' });
    } catch (err) {
      logger.error(`Failed to update traffic for client ${client.id}:`, err.message);
      results.push({ clientId: client.id, status: 'failed', error: err.message });
    }
  }

  if (results.length === 0) throw new Error('No successfully provisioned X-UI clients were found for this service.');
  const failed = results.filter((r) => r.status === 'failed');
  if (failed.length > 0) {
    throw new Error(`Traffic update failed for ${failed.length} client(s); retry the same add-on order after fixing panel connectivity.`);
  }

  // Commit the quota and add-on order together after every X-UI client succeeded.
  const commitAddon = db.transaction(() => {
    db.prepare("UPDATE services SET traffic_gb = ?, updated_at = datetime('now') WHERE id = ?").run(newTrafficGB, serviceId);
    if (orderId) {
      db.prepare("UPDATE orders SET status = 'completed', updated_at = datetime('now') WHERE id = ? AND status != 'completed'").run(orderId);
    }
  });
  commitAddon();

  return results;
}

/**
 * Renew service (extend expiry for all clients)
 */
async function renewService(serviceId, additionalDays) {
  const db = getDatabase();
  const service = getServiceById(serviceId);
  if (!service) throw new Error(`Service ${serviceId} not found`);

  const currentExpiry = new Date(service.expires_at);
  const newExpiry = addDays(currentExpiry < new Date() ? new Date() : currentExpiry, additionalDays);
  const newExpiryMs = newExpiry.getTime();

  const panel = panelService.getPanelById(service.clients[0]?.xui_panel_id);
  if (!panel) throw new Error('Panel not found for service');

  const results = [];
  const seenEmails = new Set();
  for (const client of service.clients) {
    if (client.provisioning_status !== 'success') continue;
    if (client.xui_client_email && seenEmails.has(client.xui_client_email)) continue;
    if (client.xui_client_email) seenEmails.add(client.xui_client_email);

    try {
      await xuiService.updateClient(panel, client.xui_inbound_id, client.xui_client_uuid, {
        expiryTimestamp: newExpiryMs,
      });
      results.push({ clientId: client.id, status: 'success' });
    } catch (err) {
      logger.error(`Failed to renew client ${client.id}:`, err.message);
      results.push({ clientId: client.id, status: 'failed', error: err.message });
    }
  }

  // Update service expiry
  db.prepare("UPDATE services SET expires_at = ?, updated_at = datetime('now') WHERE id = ?").run(
    newExpiry.toISOString(),
    serviceId
  );

  return { results, newExpiry: newExpiry.toISOString() };
}

/**
 * Get traffic stats for a service (sum of all clients)
 */
async function getServiceTrafficStats(serviceId) {
  const service = getServiceById(serviceId);
  if (!service) return null;

  const panels = {};
  const seenEmails = new Set();
  let totalUp = 0;
  let totalDown = 0;

  for (const client of service.clients) {
    if (client.provisioning_status !== 'success') continue;

    // Unified multi-inbound clients share the same email; only count traffic once per email
    if (client.xui_client_email && seenEmails.has(client.xui_client_email)) continue;
    if (client.xui_client_email) seenEmails.add(client.xui_client_email);

    // Get or cache panel
    if (!panels[client.xui_panel_id]) {
      panels[client.xui_panel_id] = panelService.getPanelById(client.xui_panel_id);
    }

    const panel = panels[client.xui_panel_id];
    if (!panel) continue;

    try {
      const stats = await xuiService.getClientStats(panel, client.xui_client_email);
      if (stats) {
        totalUp += stats.up || 0;
        totalDown += stats.down || 0;

        // Update cached stats in DB
        const db = getDatabase();
        db.prepare(`
          UPDATE service_clients SET
            traffic_up = ?, traffic_down = ?, traffic_total = ?,
            updated_at = datetime('now')
          WHERE id = ?
        `).run(stats.up || 0, stats.down || 0, (stats.up || 0) + (stats.down || 0), client.id);
      }
    } catch (err) {
      logger.warn(`Could not fetch stats for client ${client.xui_client_email}:`, err.message);
    }
  }

  return { totalUp, totalDown, totalUsed: totalUp + totalDown };
}

/**
 * Get all services (admin)
 */
function getAllServices(limit = 50, offset = 0) {
  const db = getDatabase();
  return db.prepare(`
    SELECT s.*, u.first_name, u.username, u.telegram_id,
           p.name as product_name
    FROM services s
    JOIN users u ON u.id = s.user_id
    JOIN products p ON p.id = s.product_id
    ORDER BY s.created_at DESC
    LIMIT ? OFFSET ?
  `).all(limit, offset);
}

/**
 * Get services expiring soon (for notifications)
 */
function getExpiringSoonServices(daysThreshold) {
  const db = getDatabase();
  const cutoff = addDays(new Date(), daysThreshold).toISOString();
  return db.prepare(`
    SELECT s.*, u.telegram_id
    FROM services s
    JOIN users u ON u.id = s.user_id
    WHERE s.status = 'active' AND s.expires_at <= ? AND s.expires_at > datetime('now')
  `).all(cutoff);
}

/**
 * Sync traffic stats for all active services (used by background cron)
 */
async function updateActiveServicesTraffic() {
  const db = getDatabase();
  const activeServices = db.prepare(`
    SELECT id, expires_at FROM services WHERE status = 'active'
  `).all();

  let synced = 0;
  let expired = 0;
  const now = new Date();

  for (const svc of activeServices) {
    if (svc.expires_at && new Date(svc.expires_at) < now) {
      db.prepare("UPDATE services SET status = 'expired', updated_at = datetime('now') WHERE id = ?").run(svc.id);
      expired++;
      continue;
    }

    try {
      await getServiceTrafficStats(svc.id);
      synced++;
    } catch (err) {
      logger.warn(`Traffic sync failed for service #${svc.id}: ${err.message}`);
    }
  }

  logger.info(`Traffic sync complete: ${synced} synced, ${expired} marked expired`);
  return { synced, expired };
}

/**
 * Enable or disable a service on both X-UI panel and local DB
 */
async function toggleServiceStatus(serviceId, enable) {
  const db = getDatabase();
  const service = getServiceById(serviceId);
  if (!service) throw new Error(`Service ${serviceId} not found`);

  const panel = panelService.getPanelById(service.clients[0]?.xui_panel_id);
  const seenEmails = new Set();

  if (panel) {
    for (const client of service.clients) {
      if (client.provisioning_status !== 'success') continue;
      if (client.xui_client_email && seenEmails.has(client.xui_client_email)) continue;
      if (client.xui_client_email) seenEmails.add(client.xui_client_email);

      await xuiService.updateClient(panel, client.xui_inbound_id, client.xui_client_uuid, {
        enable: Boolean(enable),
        email: client.xui_client_email,
      });
    }
  }

  const newStatus = enable ? 'active' : 'disabled';
  db.prepare("UPDATE services SET status = ?, updated_at = datetime('now') WHERE id = ?").run(newStatus, serviceId);
  return getServiceById(serviceId);
}

/**
 * Reset consumed traffic for a service on both X-UI panel and local DB
 */
async function resetServiceTraffic(serviceId) {
  const db = getDatabase();
  const service = getServiceById(serviceId);
  if (!service) throw new Error(`Service ${serviceId} not found`);

  const panel = panelService.getPanelById(service.clients[0]?.xui_panel_id);
  const seenEmails = new Set();

  if (panel) {
    for (const client of service.clients) {
      if (client.provisioning_status !== 'success') continue;
      if (!client.xui_client_email || seenEmails.has(client.xui_client_email)) continue;
      seenEmails.add(client.xui_client_email);

      await xuiService.resetClientTraffic(panel, client.xui_inbound_id, client.xui_client_email);
    }
  }

  db.prepare(`
    UPDATE service_clients
    SET traffic_up = 0, traffic_down = 0, traffic_total = 0, updated_at = datetime('now')
    WHERE service_id = ?
  `).run(serviceId);

  return getServiceById(serviceId);
}

/**
 * Update service display name
 */
function updateServiceName(serviceId, newName) {
  const db = getDatabase();
  db.prepare("UPDATE services SET client_name = ?, updated_at = datetime('now') WHERE id = ?").run(newName, serviceId);
  return getServiceById(serviceId);
}

/**
 * Delete a service from X-UI panel and local database
 */
async function deleteService(serviceId, { skipPanel = false } = {}) {
  const db = getDatabase();
  const service = getServiceById(serviceId);
  if (!service) throw new Error(`Service ${serviceId} not found`);
  const testAccountClaim = db.prepare('SELECT user_id FROM test_account_claims WHERE service_id = ?').get(serviceId);

  const panelErrors = [];
  if (!skipPanel) {
    const deletedPanelClients = new Set();
    for (const client of service.clients) {
      if (client.provisioning_status !== 'success') continue;
      const clientKey = client.xui_client_email || client.xui_client_uuid;
      const panelClientKey = `${client.xui_panel_id}:${clientKey}`;
      if (deletedPanelClients.has(panelClientKey)) continue;

      const panel = panelService.getPanelById(client.xui_panel_id);
      if (!panel) {
        panelErrors.push(`Panel ${client.xui_panel_id} not found`);
        continue;
      }

      try {
        const deletion = await xuiService.deleteClient(panel, client.xui_inbound_id, client.xui_client_uuid, client.xui_client_email);
        if (deletion.scope === 'panel') deletedPanelClients.add(panelClientKey);
      } catch (err) {
        logger.warn(`Failed deleting client ${client.xui_client_email} from panel: ${err.message}`);
        panelErrors.push(err.message);
      }
    }
  }

  if (panelErrors.length > 0) {
    throw new Error(`Service was not deleted from the panel: ${panelErrors.join(' | ')}`);
  }

  const removeFromDb = db.transaction(() => {
    db.prepare('UPDATE transactions SET service_id = NULL WHERE service_id = ?').run(serviceId);
    db.prepare('DELETE FROM service_clients WHERE service_id = ?').run(serviceId);
    if (testAccountClaim) {
      db.prepare('DELETE FROM test_account_claims WHERE user_id = ?').run(testAccountClaim.user_id);
      const usedRow = db.prepare("SELECT value FROM settings WHERE key = 'test_account_used_count'").get();
      const usedCount = parseInt(usedRow?.value || '0', 10) || 0;
      db.prepare("UPDATE settings SET value = ?, updated_at = datetime('now') WHERE key = 'test_account_used_count'")
        .run(String(Math.max(0, usedCount - 1)));
    }
    db.prepare('DELETE FROM services WHERE id = ?').run(serviceId);
    if (service.order_id) {
      db.prepare("UPDATE orders SET status = 'cancelled', notes = COALESCE(notes, '') || ' [حذف سرویس توسط ادمین]', updated_at = datetime('now') WHERE id = ?")
        .run(service.order_id);
    }
  });

  removeFromDb();
  logger.info(`Deleted service #${serviceId} (skipPanel=${skipPanel})`);
  return { deleted: true, panelErrors };
}

/**
 * Manually create & provision a service for a user without payment (admin grant)
 */
async function createManualService({ userId, productId, clientName }) {
  const { createOrder, updateOrderStatus } = require('./orderService');
  const { getProductById } = require('./productService');

  const product = getProductById(productId);
  if (!product) throw new Error('محصول یافت نشد');

  const orderId = createOrder({
    userId,
    productId,
    clientName,
    originalPrice: product.price,
    discountAmount: product.price,
    finalPrice: 0,
  });

  updateOrderStatus(orderId, 'paid', 'سرویس دستی توسط ادمین');
  return provisionService(orderId);
}

module.exports = {
  provisionService,
  retryFailedClients,
  getServiceById,
  getServiceByOrderId,
  getUserServices,
  addTrafficToService,
  renewService,
  getServiceTrafficStats,
  updateActiveServicesTraffic,
  toggleServiceStatus,
  resetServiceTraffic,
  updateServiceName,
  deleteService,
  createManualService,
  getAllServices,
  getExpiringSoonServices,
};
