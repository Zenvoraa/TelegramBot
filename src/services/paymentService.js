'use strict';

const { getDatabase } = require('../database/database');
const logger = require('../utils/logger');

/**
 * Create a payment record for an order
 */
function createPayment(orderId, userId, amount) {
  const db = getDatabase();
  const now = new Date().toISOString();
  const existing = db.prepare('SELECT id FROM payments WHERE order_id = ?').get(orderId);
  if (existing) return existing.id;

  const result = db.prepare(`
    INSERT INTO payments (order_id, user_id, amount, status, created_at, updated_at)
    VALUES (?, ?, ?, 'pending', ?, ?)
  `).run(orderId, userId, amount, now, now);
  return result.lastInsertRowid;
}

/**
 * Submit payment receipt
 */
function submitPaymentReceipt(orderId, { receiptFileId, cardNumber, messageId }) {
  const db = getDatabase();
  db.prepare(`
    UPDATE payments SET
      receipt_file_id = ?,
      card_number = ?,
      receipt_message_id = ?,
      status = 'submitted',
      submitted_at = datetime('now'),
      updated_at = datetime('now')
    WHERE order_id = ?
  `).run(receiptFileId || null, cardNumber || null, messageId || null, orderId);
}

/**
 * Get payment by order ID
 */
function getPaymentByOrderId(orderId) {
  const db = getDatabase();
  return db.prepare(`
    SELECT p.*, o.final_price, o.status as order_status,
           u.telegram_id, u.first_name, u.username
    FROM payments p
    JOIN orders o ON o.id = p.order_id
    JOIN users u ON u.id = p.user_id
    WHERE p.order_id = ?
  `).get(orderId);
}

/**
 * Approve payment
 */
function approvePayment(paymentId, adminId, note) {
  const db = getDatabase();
  db.prepare(`
    UPDATE payments SET
      status = 'approved',
      admin_id = ?,
      admin_note = ?,
      reviewed_at = datetime('now'),
      updated_at = datetime('now')
    WHERE id = ?
  `).run(adminId, note || null, paymentId);
}

/**
 * Reject payment
 */
function rejectPayment(paymentId, adminId, note) {
  const db = getDatabase();
  db.prepare(`
    UPDATE payments SET
      status = 'rejected',
      admin_id = ?,
      admin_note = ?,
      reviewed_at = datetime('now'),
      updated_at = datetime('now')
    WHERE id = ?
  `).run(adminId, note || null, paymentId);
}

/**
 * Get pending payments
 */
function getPendingPayments(limit = 20) {
  const db = getDatabase();
  return db.prepare(`
    SELECT p.*, o.id as order_id, o.final_price,
           u.telegram_id, u.first_name, u.username,
           pr.name as product_name
    FROM payments p
    JOIN orders o ON o.id = p.order_id
    JOIN users u ON u.id = p.user_id
    JOIN products pr ON pr.id = o.product_id
    WHERE p.status = 'submitted'
    ORDER BY p.submitted_at ASC
    LIMIT ?
  `).all(limit);
}

/**
 * Get payment by ID
 */
function getPaymentById(id) {
  const db = getDatabase();
  return db.prepare(`
    SELECT p.*, o.id as order_id, o.final_price, o.client_name,
           u.telegram_id, u.first_name, u.username,
           pr.name as product_name
    FROM payments p
    JOIN orders o ON o.id = p.order_id
    JOIN users u ON u.id = p.user_id
    JOIN products pr ON pr.id = o.product_id
    WHERE p.id = ?
  `).get(id);
}

/**
 * Get payment statistics
 */
function getPaymentStats() {
  const db = getDatabase();
  const stats = db.prepare(`
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN status = 'approved' THEN amount ELSE 0 END) as total_approved_amount,
      COUNT(CASE WHEN status = 'approved' THEN 1 END) as approved_count,
      COUNT(CASE WHEN status = 'rejected' THEN 1 END) as rejected_count,
      COUNT(CASE WHEN status = 'submitted' THEN 1 END) as pending_count
    FROM payments
  `).get();
  return stats;
}

module.exports = {
  createPayment,
  submitPaymentReceipt,
  getPaymentByOrderId,
  approvePayment,
  rejectPayment,
  getPendingPayments,
  getPaymentById,
  getPaymentStats,
};
