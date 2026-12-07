'use strict';

const { getDatabase } = require('../database/database');
const logger = require('../utils/logger');

/**
 * Create a new order
 */
function createOrder({ userId, productId, clientName, originalPrice, discountCodeId, discountAmount, finalPrice }) {
  const db = getDatabase();
  const now = new Date().toISOString();
  const result = db.prepare(`
    INSERT INTO orders (user_id, product_id, client_name, original_price, discount_code_id, discount_amount, final_price, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
  `).run(
    userId,
    productId,
    clientName,
    originalPrice,
    discountCodeId || null,
    discountAmount || 0,
    finalPrice,
    now,
    now
  );
  return result.lastInsertRowid;
}

/**
 * Get order by ID with related data
 */
function getOrderById(id) {
  const db = getDatabase();
  const order = db.prepare(`
    SELECT o.*, u.telegram_id, u.first_name, u.username,
           p.name as product_name, p.traffic_gb, p.duration_days, p.panel_id,
           p.traffic_mode
    FROM orders o
    JOIN users u ON u.id = o.user_id
    JOIN products p ON p.id = o.product_id
    WHERE o.id = ?
  `).get(id);
  return order;
}

/**
 * Get orders by user ID
 */
function getOrdersByUserId(userId, limit = 10) {
  const db = getDatabase();
  return db.prepare(`
    SELECT o.*, p.name as product_name, p.traffic_gb, p.duration_days
    FROM orders o
    JOIN products p ON p.id = o.product_id
    WHERE o.user_id = ?
    ORDER BY o.created_at DESC
    LIMIT ?
  `).all(userId, limit);
}

/**
 * Update order status
 */
function updateOrderStatus(id, status, notes) {
  const db = getDatabase();
  db.prepare(`
    UPDATE orders SET status = ?, notes = COALESCE(?, notes), updated_at = datetime('now')
    WHERE id = ?
  `).run(status, notes || null, id);
}

/**
 * Get orders by status
 */
function getOrdersByStatus(status, limit = 50) {
  const db = getDatabase();
  return db.prepare(`
    SELECT o.*, u.telegram_id, u.first_name, u.username,
           p.name as product_name, p.traffic_gb, p.duration_days
    FROM orders o
    JOIN users u ON u.id = o.user_id
    JOIN products p ON p.id = o.product_id
    WHERE o.status = ?
    ORDER BY o.created_at DESC
    LIMIT ?
  `).all(status, limit);
}

/**
 * Get all orders (for admin)
 */
function getAllOrders(limit = 50, offset = 0) {
  const db = getDatabase();
  return db.prepare(`
    SELECT o.*, u.telegram_id, u.first_name, u.username,
           p.name as product_name
    FROM orders o
    JOIN users u ON u.id = o.user_id
    JOIN products p ON p.id = o.product_id
    ORDER BY o.created_at DESC
    LIMIT ? OFFSET ?
  `).all(limit, offset);
}

/**
 * Count orders
 */
function countOrders(status) {
  const db = getDatabase();
  if (status) {
    return db.prepare('SELECT COUNT(*) as count FROM orders WHERE status = ?').get(status).count;
  }
  return db.prepare('SELECT COUNT(*) as count FROM orders').get().count;
}

module.exports = {
  createOrder,
  getOrderById,
  getOrdersByUserId,
  updateOrderStatus,
  getOrdersByStatus,
  getAllOrders,
  countOrders,
};
