'use strict';

const { getDatabase } = require('../database/database');
const logger = require('../utils/logger');

/**
 * Get all active products
 */
function getAllProducts(includeInactive = false) {
  const db = getDatabase();
  const query = includeInactive
    ? 'SELECT * FROM products WHERE COALESCE(is_test, 0) = 0 ORDER BY sort_order, price'
    : "SELECT * FROM products WHERE status = 'active' AND COALESCE(is_test, 0) = 0 ORDER BY sort_order, price";
  return db.prepare(query).all();
}

/**
 * Get product by ID with its inbound assignments
 */
function getProductById(id) {
  const db = getDatabase();
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  if (!product) return null;

  const inbounds = db.prepare(`
    SELECT pi.*, xi.name, xi.protocol, xi.port, xi.network, xi.security, xi.xui_inbound_id,
           xi.panel_id, xp.name as panel_name, xp.base_url as panel_base_url
    FROM product_inbounds pi
    JOIN xui_inbounds xi ON xi.id = pi.inbound_id
    JOIN xui_panels xp ON xp.id = xi.panel_id
    WHERE pi.product_id = ?
    ORDER BY xi.xui_inbound_id
  `).all(id);

  return { ...product, inbounds };
}

/**
 * Create a new product
 */
function createProduct({ name, description, traffic_gb, duration_days, price, panel_id, status, sort_order, stock_limit }) {
  const db = getDatabase();
  const now = new Date().toISOString();
  const normalizedStock = (stock_limit !== undefined && stock_limit !== null && parseInt(stock_limit, 10) > 0)
    ? parseInt(stock_limit, 10)
    : null;
  const result = db.prepare(`
    INSERT INTO products (name, description, traffic_gb, duration_days, price, panel_id, status, sort_order, stock_limit, sold_count, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `).run(
    name,
    description || null,
    traffic_gb,
    duration_days,
    price,
    panel_id || null,
    status || 'active',
    sort_order || 0,
    normalizedStock,
    now,
    now
  );
  return result.lastInsertRowid;
}

/**
 * Update product
 */
function updateProduct(id, updates) {
  const db = getDatabase();
  const now = new Date().toISOString();
  const fields = [];
  const values = [];

  const allowedFields = ['name', 'description', 'traffic_gb', 'duration_days', 'price', 'panel_id', 'status', 'sort_order', 'traffic_mode', 'stock_limit', 'sold_count'];
  for (const field of allowedFields) {
    if (updates[field] !== undefined) {
      fields.push(`${field} = ?`);
      values.push(updates[field]);
    }
  }

  if (fields.length === 0) return;
  fields.push('updated_at = ?');
  values.push(now);
  values.push(id);

  db.prepare(`UPDATE products SET ${fields.join(', ')} WHERE id = ?`).run(...values);
}

/**
 * Delete product
 */
function deleteProduct(id) {
  const db = getDatabase();
  db.prepare('DELETE FROM products WHERE id = ?').run(id);
}

/**
 * Set inbound assignments for a product (replaces existing)
 */
function setProductInbounds(productId, inboundIds) {
  const db = getDatabase();
  const setInbounds = db.transaction(() => {
    db.prepare('DELETE FROM product_inbounds WHERE product_id = ?').run(productId);
    const now = new Date().toISOString();
    for (const inboundId of inboundIds) {
      db.prepare('INSERT OR IGNORE INTO product_inbounds (product_id, inbound_id, created_at) VALUES (?, ?, ?)').run(
        productId,
        inboundId,
        now
      );
    }
  });
  setInbounds();
}

/**
 * Get inbound IDs assigned to a product
 */
function getProductInboundIds(productId) {
  const db = getDatabase();
  return db.prepare('SELECT inbound_id FROM product_inbounds WHERE product_id = ?')
    .all(productId)
    .map((r) => r.inbound_id);
}

/**
 * Get product list with inbound count for display
 */
function getProductsWithInboundCount() {
  const db = getDatabase();
  return db.prepare(`
    SELECT p.*, xp.name as panel_name,
           COUNT(pi.id) as inbound_count
    FROM products p
    LEFT JOIN xui_panels xp ON xp.id = p.panel_id
    LEFT JOIN product_inbounds pi ON pi.product_id = p.id
    WHERE COALESCE(p.is_test, 0) = 0
    GROUP BY p.id
    ORDER BY p.sort_order, p.price
  `).all();
}

/**
 * Check if a product currently has available stock
 */
function isProductInStock(product) {
  if (!product) return false;
  if (product.stock_limit === null || product.stock_limit === undefined || product.stock_limit <= 0) {
    return true;
  }
  return (product.sold_count || 0) < product.stock_limit;
}

/**
 * Get remaining stock count (null means unlimited)
 */
function getRemainingStock(product) {
  if (!product) return 0;
  if (product.stock_limit === null || product.stock_limit === undefined || product.stock_limit <= 0) {
    return null;
  }
  return Math.max(0, product.stock_limit - (product.sold_count || 0));
}

/**
 * Atomically reserve 1 unit of product stock when a receipt is submitted
 * Returns true if reserved (or unlimited), false if out of stock
 */
function reserveProductStock(productId) {
  const db = getDatabase();
  const result = db.prepare(`
    UPDATE products
    SET sold_count = COALESCE(sold_count, 0) + 1,
        updated_at = datetime('now')
    WHERE id = ?
      AND (stock_limit IS NULL OR stock_limit <= 0 OR COALESCE(sold_count, 0) < stock_limit)
  `).run(productId);
  return result.changes > 0;
}

/**
 * Release 1 unit of product stock (e.g. if payment is rejected)
 */
function releaseProductStock(productId) {
  const db = getDatabase();
  db.prepare(`
    UPDATE products
    SET sold_count = MAX(0, COALESCE(sold_count, 0) - 1),
        updated_at = datetime('now')
    WHERE id = ?
  `).run(productId);
}

module.exports = {
  getAllProducts,
  getProductById,
  createProduct,
  updateProduct,
  deleteProduct,
  setProductInbounds,
  getProductInboundIds,
  getProductsWithInboundCount,
  isProductInStock,
  getRemainingStock,
  reserveProductStock,
  releaseProductStock,
};
