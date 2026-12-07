'use strict';

const { getDatabase } = require('../database/database');
const logger = require('../utils/logger');

/**
 * Get a setting value by key
 */
function getSetting(key, defaultValue = null) {
  const db = getDatabase();
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : defaultValue;
}

/**
 * Set a setting value
 */
function setSetting(key, value) {
  const db = getDatabase();
  db.prepare(`
    INSERT INTO settings (key, value, updated_at)
    VALUES (?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
  `).run(key, value);
}

/**
 * Get all settings
 */
function getAllSettings() {
  const db = getDatabase();
  return db.prepare('SELECT * FROM settings ORDER BY key').all();
}

/**
 * Get card info for payment
 */
function getPaymentCardInfo() {
  return {
    cardNumber: getSetting('card_number') || process.env.CARD_NUMBER || '',
    cardOwner: getSetting('card_owner') || process.env.CARD_OWNER || '',
  };
}

/**
 * Log admin action
 */
function logAdminAction(adminId, action, targetType, targetId, description, metadata) {
  const db = getDatabase();
  db.prepare(`
    INSERT INTO admin_logs (admin_id, action, target_type, target_id, description, metadata, created_at)
    VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
  `).run(
    adminId,
    action,
    targetType || null,
    targetId || null,
    description || null,
    metadata ? JSON.stringify(metadata) : null
  );
}

/**
 * Get admin logs
 */
function getAdminLogs(limit = 50) {
  const db = getDatabase();
  return db.prepare(`
    SELECT al.*, u.first_name, u.username
    FROM admin_logs al
    LEFT JOIN users u ON u.id = al.admin_id
    ORDER BY al.created_at DESC
    LIMIT ?
  `).all(limit);
}

/**
 * Check if maintenance mode is on
 */
function isMaintenanceMode() {
  return getSetting('maintenance_mode', '0') === '1';
}

module.exports = {
  getSetting,
  setSetting,
  getAllSettings,
  getPaymentCardInfo,
  logAdminAction,
  getAdminLogs,
  isMaintenanceMode,
};
