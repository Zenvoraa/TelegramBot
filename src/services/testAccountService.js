'use strict';

const { getDatabase } = require('../database/database');
const { getSetting, setSetting } = require('./settingsService');
const panelService = require('./panelService');
const { createOrder, updateOrderStatus } = require('./orderService');
const { provisionService } = require('./serviceService');
const { setProductInbounds } = require('./productService');
const logger = require('../utils/logger');

function getTestAccountConfig() {
  const enabled = getSetting('test_account_enabled', '0') === '1';
  const trafficGb = parseInt(getSetting('test_account_traffic_gb', '5'), 10) || 5;
  const durationDays = parseInt(getSetting('test_account_duration_days', '1'), 10) || 1;
  const panelIdRaw = getSetting('test_account_panel_id', '');
  const panelId = panelIdRaw ? parseInt(panelIdRaw, 10) : null;
  const stockLimit = parseInt(getSetting('test_account_stock_limit', '0'), 10) || 0;
  const usedCount = parseInt(getSetting('test_account_used_count', '0'), 10) || 0;

  let inboundIds = [];
  try {
    const parsed = JSON.parse(getSetting('test_account_inbound_ids', '[]'));
    if (Array.isArray(parsed)) {
      inboundIds = parsed.map((id) => parseInt(id, 10)).filter((id) => !isNaN(id));
    }
  } catch {
    inboundIds = [];
  }

  const panel = panelId ? panelService.getPanelById(panelId) : null;
  const inbounds = inboundIds
    .map((id) => panelService.getInboundById(id))
    .filter(Boolean);

  const remainingStock = stockLimit > 0 ? Math.max(0, stockLimit - usedCount) : null;
  const inStock = stockLimit <= 0 || usedCount < stockLimit;

  return {
    enabled,
    trafficGb,
    durationDays,
    panelId,
    panel,
    inboundIds: inbounds.map((ib) => ib.id),
    inbounds,
    stockLimit,
    usedCount,
    remainingStock,
    inStock,
  };
}

function saveTestAccountConfig(updates) {
  if (updates.enabled !== undefined) {
    setSetting('test_account_enabled', updates.enabled ? '1' : '0');
  }
  if (updates.trafficGb !== undefined) {
    setSetting('test_account_traffic_gb', String(parseInt(updates.trafficGb, 10) || 5));
  }
  if (updates.durationDays !== undefined) {
    setSetting('test_account_duration_days', String(parseInt(updates.durationDays, 10) || 1));
  }
  if (updates.panelId !== undefined) {
    setSetting('test_account_panel_id', updates.panelId ? String(updates.panelId) : '');
  }
  if (updates.inboundIds !== undefined) {
    setSetting('test_account_inbound_ids', JSON.stringify(updates.inboundIds));
  }
  if (updates.stockLimit !== undefined) {
    setSetting('test_account_stock_limit', String(Math.max(0, parseInt(updates.stockLimit, 10) || 0)));
  }
  if (updates.usedCount !== undefined) {
    setSetting('test_account_used_count', String(Math.max(0, parseInt(updates.usedCount, 10) || 0)));
  }
  return getTestAccountConfig();
}

function setTestAccountInbounds(panelId, inboundIds) {
  saveTestAccountConfig({ panelId, inboundIds });
  return syncInternalTestProduct();
}

function toggleTestAccountEnabled() {
  const cfg = getTestAccountConfig();
  if (!cfg.enabled && (!cfg.panelId || cfg.inboundIds.length === 0)) {
    throw new Error('ابتدا پنل و Inbound اختصاصی اکانت تست را انتخاب کنید.');
  }
  return saveTestAccountConfig({ enabled: !cfg.enabled });
}

function syncInternalTestProduct() {
  const db = getDatabase();
  const cfg = getTestAccountConfig();
  const existing = db.prepare('SELECT id FROM products WHERE COALESCE(is_test, 0) = 1 LIMIT 1').get();
  const now = new Date().toISOString();

  let productId;
  if (existing) {
    productId = existing.id;
    db.prepare(`
      UPDATE products SET
        name = 'اکانت تست رایگان',
        traffic_gb = ?,
        duration_days = ?,
        price = 0,
        panel_id = ?,
        status = 'inactive',
        is_test = 1,
        updated_at = ?
      WHERE id = ?
    `).run(cfg.trafficGb, cfg.durationDays, cfg.panelId, now, productId);
  } else {
    const res = db.prepare(`
      INSERT INTO products (name, description, traffic_gb, duration_days, price, panel_id, status, sort_order, is_test, created_at, updated_at)
      VALUES ('اکانت تست رایگان', 'سرویس تست رایگان', ?, ?, 0, ?, 'inactive', 999, 1, ?, ?)
    `).run(cfg.trafficGb, cfg.durationDays, cfg.panelId, now, now);
    productId = res.lastInsertRowid;
  }

  setProductInbounds(productId, cfg.inboundIds);
  return productId;
}

function hasUserClaimedTestAccount(userId) {
  const db = getDatabase();
  const row = db.prepare('SELECT id FROM test_account_claims WHERE user_id = ?').get(userId);
  return Boolean(row);
}

function getTestAccountClaims() {
  const db = getDatabase();
  return db.prepare(`
    SELECT c.user_id, c.service_id, c.created_at AS claimed_at,
           u.telegram_id, u.first_name, u.username,
           s.client_name, s.status, s.expires_at, s.traffic_gb, s.duration_days
    FROM test_account_claims c
    JOIN users u ON u.id = c.user_id
    JOIN services s ON s.id = c.service_id
    ORDER BY c.created_at DESC
  `).all();
}

function getTestAccountClaimByServiceId(serviceId) {
  const db = getDatabase();
  return db.prepare(`
    SELECT c.user_id, c.service_id, c.created_at AS claimed_at,
           u.telegram_id, u.first_name, u.username
    FROM test_account_claims c
    JOIN users u ON u.id = c.user_id
    WHERE c.service_id = ?
  `).get(serviceId);
}

function reserveTestAccountSlot() {
  const db = getDatabase();
  const tx = db.transaction(() => {
    const limitRow = db.prepare("SELECT value FROM settings WHERE key = 'test_account_stock_limit'").get();
    const usedRow = db.prepare("SELECT value FROM settings WHERE key = 'test_account_used_count'").get();
    const limit = parseInt(limitRow?.value || '0', 10) || 0;
    const used = parseInt(usedRow?.value || '0', 10) || 0;

    if (limit > 0 && used >= limit) {
      return false;
    }

    db.prepare(`
      INSERT INTO settings (key, value, updated_at)
      VALUES ('test_account_used_count', ?, datetime('now'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
    `).run(String(used + 1));
    return true;
  });

  return tx();
}

function releaseTestAccountSlot() {
  const db = getDatabase();
  const tx = db.transaction(() => {
    const usedRow = db.prepare("SELECT value FROM settings WHERE key = 'test_account_used_count'").get();
    const used = parseInt(usedRow?.value || '0', 10) || 0;
    const next = Math.max(0, used - 1);
    db.prepare(`
      INSERT INTO settings (key, value, updated_at)
      VALUES ('test_account_used_count', ?, datetime('now'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
    `).run(String(next));
  });
  tx();
}

async function claimTestAccount(dbUser, { isAdmin = false } = {}) {
  const cfg = getTestAccountConfig();
  if (!cfg.enabled) {
    throw new Error('دریافت اکانت تست در حال حاضر غیرفعال است.');
  }
  if (!cfg.panelId || cfg.inboundIds.length === 0) {
    throw new Error('Inbound اختصاصی برای اکانت تست تنظیم نشده است.');
  }
  if (!isAdmin && hasUserClaimedTestAccount(dbUser.id)) {
    throw new Error('شما قبلاً اکانت تست خود را دریافت کرده‌اید.');
  }

  const reserved = reserveTestAccountSlot();
  if (!reserved) {
    throw new Error('ظرفیت اکانت تست تکمیل شده و در حال حاضر ناموجود است.');
  }

  const productId = syncInternalTestProduct();
  const clientName = `test_${dbUser.telegram_id}`;
  const orderId = createOrder({
    userId: dbUser.id,
    productId,
    clientName,
    originalPrice: 0,
    discountAmount: 0,
    finalPrice: 0,
  });
  updateOrderStatus(orderId, 'paid', 'اکانت تست رایگان');

  try {
    const prov = await provisionService(orderId);
    if (!prov.allSuccess) {
      throw new Error('ساخت اکانت تست روی پنل با خطا مواجه شد.');
    }

    const db = getDatabase();
    db.prepare(`
      INSERT INTO test_account_claims (user_id, service_id, created_at)
      VALUES (?, ?, datetime('now'))
      ON CONFLICT(user_id) DO UPDATE SET service_id = excluded.service_id, created_at = datetime('now')
    `).run(dbUser.id, prov.service.id);

    logger.info(`Test account #${prov.service.id} created for user ${dbUser.telegram_id}`);
    return prov;
  } catch (err) {
    releaseTestAccountSlot();
    throw err;
  }
}

module.exports = {
  getTestAccountConfig,
  saveTestAccountConfig,
  setTestAccountInbounds,
  toggleTestAccountEnabled,
  syncInternalTestProduct,
  hasUserClaimedTestAccount,
  getTestAccountClaims,
  getTestAccountClaimByServiceId,
  reserveTestAccountSlot,
  releaseTestAccountSlot,
  claimTestAccount,
};
