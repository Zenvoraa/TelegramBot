'use strict';

const { getDatabase } = require('../database/database');
const logger = require('../utils/logger');

/**
 * Validate a discount code for an order
 * Returns { valid, discount, error }
 */
function validateDiscountCode(code, userId, productId, originalPrice) {
  const db = getDatabase();

  const discount = db.prepare(`
    SELECT * FROM discount_codes
    WHERE code = ? AND status = 'active'
  `).get(code.trim().toUpperCase());

  if (!discount) {
    return { valid: false, error: 'کد تخفیف یافت نشد یا منقضی شده است.' };
  }

  // Check expiry
  if (discount.expires_at && new Date(discount.expires_at) < new Date()) {
    return { valid: false, error: 'کد تخفیف منقضی شده است.' };
  }

  // Check max uses
  if (discount.max_uses && discount.used_count >= discount.max_uses) {
    return { valid: false, error: 'کد تخفیف به حداکثر تعداد استفاده رسیده است.' };
  }

  // Check minimum amount
  if (discount.minimum_amount && originalPrice < discount.minimum_amount) {
    return {
      valid: false,
      error: `حداقل مبلغ خرید برای این کد تخفیف ${discount.minimum_amount.toLocaleString('fa-IR')} تومان است.`,
    };
  }

  // Check product restriction
  if (discount.product_id && discount.product_id !== productId) {
    return { valid: false, error: 'این کد تخفیف برای محصول انتخابی معتبر نیست.' };
  }

  // Check if user already used this code
  const alreadyUsed = db.prepare(`
    SELECT id FROM discount_usages WHERE discount_code_id = ? AND user_id = ?
  `).get(discount.id, userId);

  if (alreadyUsed) {
    return { valid: false, error: 'شما قبلاً از این کد تخفیف استفاده کرده‌اید.' };
  }

  // Calculate discount amount
  let discountAmount = 0;
  if (discount.type === 'percent') {
    discountAmount = Math.floor((originalPrice * discount.value) / 100);
  } else if (discount.type === 'fixed') {
    discountAmount = Math.min(discount.value, originalPrice);
  }

  return {
    valid: true,
    discount,
    discountAmount,
    finalPrice: originalPrice - discountAmount,
  };
}

/**
 * Apply discount code to an order (mark as used)
 */
function applyDiscountCode(discountId, userId, orderId) {
  const db = getDatabase();
  const applyDiscount = db.transaction(() => {
    db.prepare(`
      INSERT INTO discount_usages (discount_code_id, user_id, order_id, used_at)
      VALUES (?, ?, ?, datetime('now'))
    `).run(discountId, userId, orderId);

    db.prepare(`
      UPDATE discount_codes SET used_count = used_count + 1, updated_at = datetime('now')
      WHERE id = ?
    `).run(discountId);
  });
  applyDiscount();
}

/**
 * Create a discount code
 */
function createDiscountCode({
  code,
  type,
  value,
  max_uses,
  minimum_amount,
  product_id,
  expires_at,
  created_by,
}) {
  const db = getDatabase();
  const now = new Date().toISOString();
  const result = db.prepare(`
    INSERT INTO discount_codes (code, type, value, max_uses, minimum_amount, product_id, expires_at, status, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
  `).run(
    code.trim().toUpperCase(),
    type,
    value,
    max_uses || null,
    minimum_amount || 0,
    product_id || null,
    expires_at || null,
    created_by || null,
    now,
    now
  );
  return result.lastInsertRowid;
}

/**
 * Get all discount codes
 */
function getAllDiscountCodes() {
  const db = getDatabase();
  return db.prepare('SELECT * FROM discount_codes ORDER BY created_at DESC').all();
}

/**
 * Get discount code by ID
 */
function getDiscountCodeById(id) {
  const db = getDatabase();
  return db.prepare('SELECT * FROM discount_codes WHERE id = ?').get(id);
}

/**
 * Update discount status
 */
function updateDiscountStatus(id, status) {
  const db = getDatabase();
  db.prepare("UPDATE discount_codes SET status = ?, updated_at = datetime('now') WHERE id = ?").run(status, id);
}

/**
 * Delete discount code
 */
function deleteDiscountCode(id) {
  const db = getDatabase();
  db.prepare('DELETE FROM discount_codes WHERE id = ?').run(id);
}

module.exports = {
  validateDiscountCode,
  applyDiscountCode,
  createDiscountCode,
  getAllDiscountCodes,
  getDiscountCodeById,
  updateDiscountStatus,
  deleteDiscountCode,
};
