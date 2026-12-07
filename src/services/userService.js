'use strict';

const { getDatabase } = require('../database/database');
const logger = require('../utils/logger');

/**
 * Find or create user by telegram ID
 */
function findOrCreateUser(telegramUser) {
  const db = getDatabase();
  const { id: telegramId, username, first_name, last_name } = telegramUser;
  const adminIds = (process.env.ADMIN_IDS || '').split(',').map((id) => id.trim()).filter(Boolean);
  const adminFlag = adminIds.includes(String(telegramId)) ? 1 : 0;

  const existing = db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(telegramId);

  if (existing) {
    // Update last seen and info
    db.prepare(`
      UPDATE users SET
        username = ?,
        first_name = ?,
        last_name = ?,
        is_admin = ?,
        last_seen_at = datetime('now'),
        updated_at = datetime('now')
      WHERE telegram_id = ?
    `).run(username || null, first_name || null, last_name || null, adminFlag, telegramId);
    return { ...existing, username, first_name, last_name, is_admin: adminFlag };
  }

  const now = new Date().toISOString();
  const result = db.prepare(`
    INSERT INTO users (telegram_id, username, first_name, last_name, status, is_admin, created_at, updated_at, last_seen_at)
    VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?)
  `).run(telegramId, username || null, first_name || null, last_name || null, adminFlag, now, now, now);

  return db.prepare('SELECT * FROM users WHERE id = ?').get(result.lastInsertRowid);
}

/**
 * Get user by telegram ID
 */
function getUserByTelegramId(telegramId) {
  const db = getDatabase();
  return db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(telegramId);
}

/**
 * Get user by ID
 */
function getUserById(id) {
  const db = getDatabase();
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

/**
 * Check if user is admin
 */
function isAdmin(telegramId) {
  const adminIds = (process.env.ADMIN_IDS || '').split(',').map((id) => id.trim()).filter(Boolean);
  return adminIds.includes(String(telegramId));
}

/**
 * Check if user is banned
 */
function isUserBanned(telegramId) {
  const db = getDatabase();
  const user = db.prepare("SELECT status FROM users WHERE telegram_id = ?").get(telegramId);
  return user && user.status === 'banned';
}

/**
 * Get all users (admin)
 */
function getAllUsers(limit = 50, offset = 0) {
  const db = getDatabase();
  return db.prepare(`
    SELECT * FROM users ORDER BY created_at DESC LIMIT ? OFFSET ?
  `).all(limit, offset);
}

/**
 * Ban/unban user
 */
function updateUserStatus(userId, status) {
  const db = getDatabase();
  db.prepare("UPDATE users SET status = ?, updated_at = datetime('now') WHERE id = ?").run(status, userId);
}

/**
 * Count total users
 */
function countUsers() {
  const db = getDatabase();
  return db.prepare('SELECT COUNT(*) as count FROM users').get().count;
}

/**
 * Count new users in last N days
 */
function countNewUsers(days = 7) {
  const db = getDatabase();
  return db.prepare(`
    SELECT COUNT(*) as count FROM users
    WHERE created_at >= datetime('now', '-${days} days')
  `).get().count;
}

module.exports = {
  findOrCreateUser,
  getUserByTelegramId,
  getUserById,
  isAdmin,
  isUserBanned,
  getAllUsers,
  updateUserStatus,
  countUsers,
  countNewUsers,
};
