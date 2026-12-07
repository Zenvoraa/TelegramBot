'use strict';

const { getDatabase } = require('../database/database');
const { encrypt, decrypt, isAuthenticatedCiphertext, normalizePanelUrl } = require('../utils/helpers');
const xuiService = require('./xuiService');
const logger = require('../utils/logger');

/**
 * Get all panels
 */
function getAllPanels() {
  const db = getDatabase();
  return db.prepare('SELECT * FROM xui_panels ORDER BY name').all();
}

/**
 * Get panel by ID (with decrypted password for internal use)
 */
function getPanelById(id) {
  const db = getDatabase();
  return db.prepare('SELECT * FROM xui_panels WHERE id = ?').get(id);
}

/**
 * Get panel with decrypted password
 */
function getPanelWithCredentials(id) {
  const panel = getPanelById(id);
  if (!panel) return null;
  return {
    ...panel,
    password: decrypt(panel.encrypted_password),
  };
}

/**
 * Upgrade stored panel passwords from legacy AES-CBC to authenticated AES-GCM
 */
function upgradeLegacyPanelPasswords() {
  const db = getDatabase();
  const legacyRows = db.prepare('SELECT id, encrypted_password FROM xui_panels').all()
    .filter((panel) => !isAuthenticatedCiphertext(panel.encrypted_password));
  if (legacyRows.length === 0) return 0;

  const updatePassword = db.prepare('UPDATE xui_panels SET encrypted_password = ? WHERE id = ?');
  const upgrade = db.transaction(() => {
    for (const panel of legacyRows) {
      updatePassword.run(encrypt(decrypt(panel.encrypted_password)), panel.id);
    }
  });
  upgrade();
  return legacyRows.length;
}

/**
 * Add a new panel
 */
function addPanel({ name, base_url, username, password, sub_base_url }) {
  const db = getDatabase();
  const encrypted = encrypt(password);
  const now = new Date().toISOString();
  const normalizedSub = sub_base_url ? String(sub_base_url).trim().replace(/\/+$/, '') : null;

  const stmt = db.prepare(`
    INSERT INTO xui_panels (name, base_url, username, encrypted_password, sub_base_url, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'active', ?, ?)
  `);

  const result = stmt.run(name, normalizePanelUrl(base_url), username, encrypted, normalizedSub, now, now);
  return result.lastInsertRowid;
}

/**
 * Update panel
 */
function updatePanel(id, updates) {
  const db = getDatabase();
  const now = new Date().toISOString();

  const fields = [];
  const values = [];

  if (updates.name !== undefined) { fields.push('name = ?'); values.push(updates.name); }
  if (updates.base_url !== undefined) { fields.push('base_url = ?'); values.push(normalizePanelUrl(updates.base_url)); }
  if (updates.sub_base_url !== undefined) {
    fields.push('sub_base_url = ?');
    values.push(updates.sub_base_url ? String(updates.sub_base_url).trim().replace(/\/+$/, '') : null);
  }
  if (updates.username !== undefined) { fields.push('username = ?'); values.push(updates.username); }
  if (updates.password !== undefined) {
    fields.push('encrypted_password = ?');
    values.push(encrypt(updates.password));
  }
  if (updates.status !== undefined) { fields.push('status = ?'); values.push(updates.status); }

  fields.push('updated_at = ?');
  values.push(now);
  values.push(id);

  db.prepare(`UPDATE xui_panels SET ${fields.join(', ')} WHERE id = ?`).run(...values);
}

/**
 * Delete panel
 */
function deletePanel(id) {
  const db = getDatabase();
  db.prepare('DELETE FROM xui_panels WHERE id = ?').run(id);
}

/**
 * Update panel last check status
 */
function updatePanelCheckStatus(id, success, message) {
  const db = getDatabase();
  db.prepare(`
    UPDATE xui_panels
    SET last_check_at = datetime('now'),
        last_check_status = ?,
        status = ?,
        updated_at = datetime('now')
    WHERE id = ?
  `).run(
    message,
    success ? 'active' : 'error',
    id
  );
}

/**
 * Refresh panel's native subscription base URL from X-UI settings
 */
async function refreshPanelSubUrl(panelId) {
  const panel = getPanelById(panelId);
  if (!panel) return null;

  const detectedSubUrl = await xuiService.getPanelSubBaseUrl(panel);
  if (detectedSubUrl) {
    updatePanel(panelId, { sub_base_url: detectedSubUrl });
    logger.info(`Detected sub_base_url for panel ${panel.name}: ${detectedSubUrl}`);
    return detectedSubUrl;
  }
  return panel.sub_base_url || null;
}

/**
 * Test panel connection
 */
async function testPanelConnection(panelId) {
  const panel = getPanelById(panelId);
  if (!panel) throw new Error('Panel not found');

  const result = await xuiService.testConnection(panel);
  updatePanelCheckStatus(panelId, result.success, result.message);
  if (result.success && !panel.sub_base_url) {
    await refreshPanelSubUrl(panelId).catch(() => {});
  }
  return result;
}

/**
 * Fetch and sync inbounds from panel to database
 */
async function syncPanelInbounds(panelId) {
  const panel = getPanelById(panelId);
  if (!panel) throw new Error('Panel not found');

  const rawInbounds = await xuiService.getInbounds(panel);
  const db = getDatabase();
  const now = new Date().toISOString();

  const saved = [];
  const syncInbounds = db.transaction(() => {
    for (const inbound of rawInbounds) {
      let streamSettings = {};
      try {
        streamSettings = typeof inbound.streamSettings === 'string'
          ? JSON.parse(inbound.streamSettings)
          : inbound.streamSettings || {};
      } catch {
        streamSettings = {};
      }

      const network = streamSettings.network || 'tcp';
      const security = streamSettings.security || 'none';

      const existing = db.prepare(`
        SELECT id FROM xui_inbounds WHERE panel_id = ? AND xui_inbound_id = ?
      `).get(panelId, inbound.id);

      if (existing) {
        db.prepare(`
          UPDATE xui_inbounds SET
            name = ?,
            protocol = ?,
            port = ?,
            network = ?,
            security = ?,
            status = ?,
            remark = ?,
            raw_data = ?,
            updated_at = ?
          WHERE panel_id = ? AND xui_inbound_id = ?
        `).run(
          inbound.remark || `Inbound ${inbound.id}`,
          inbound.protocol,
          inbound.port,
          network,
          security,
          inbound.enable ? 'active' : 'inactive',
          inbound.remark || '',
          JSON.stringify(inbound),
          now,
          panelId,
          inbound.id
        );
        saved.push(existing.id);
      } else {
        const result = db.prepare(`
          INSERT INTO xui_inbounds (panel_id, xui_inbound_id, name, protocol, port, network, security, status, remark, raw_data, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          panelId,
          inbound.id,
          inbound.remark || `Inbound ${inbound.id}`,
          inbound.protocol,
          inbound.port,
          network,
          security,
          inbound.enable ? 'active' : 'inactive',
          inbound.remark || '',
          JSON.stringify(inbound),
          now,
          now
        );
        saved.push(result.lastInsertRowid);
      }
    }
  });

  syncInbounds();
  if (!panel.sub_base_url) {
    await refreshPanelSubUrl(panelId).catch(() => {});
  }
  logger.info(`Synced ${rawInbounds.length} inbounds for panel ${panel.name}`);
  return getInboundsByPanelId(panelId);
}

/**
 * Get inbounds by panel ID
 */
function getInboundsByPanelId(panelId) {
  const db = getDatabase();
  return db.prepare('SELECT * FROM xui_inbounds WHERE panel_id = ? ORDER BY xui_inbound_id').all(panelId);
}

/**
 * Get inbound by local DB ID
 */
function getInboundById(id) {
  const db = getDatabase();
  return db.prepare('SELECT * FROM xui_inbounds WHERE id = ?').get(id);
}

module.exports = {
  getAllPanels,
  getPanelById,
  getPanelWithCredentials,
  upgradeLegacyPanelPasswords,
  addPanel,
  updatePanel,
  deletePanel,
  testPanelConnection,
  refreshPanelSubUrl,
  syncPanelInbounds,
  getInboundsByPanelId,
  getInboundById,
  updatePanelCheckStatus,
};
