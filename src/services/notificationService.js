'use strict';

const { InlineKeyboard } = require('grammy');
const { getDatabase } = require('../database/database');
const { getExpiringSoonServices, getServiceTrafficStats } = require('./serviceService');
const { getSetting } = require('./settingsService');
const { formatBytes, daysRemaining, escapeHtml } = require('../utils/helpers');
const logger = require('../utils/logger');

let botInstance = null;

function setBotInstance(bot) {
  botInstance = bot;
}

async function sendNotification(telegramId, message, extra = {}) {
  if (!botInstance) {
    logger.warn('Bot instance not set, cannot send notification');
    return false;
  }
  try {
    await botInstance.api.sendMessage(telegramId, message, { parse_mode: 'HTML', ...extra });
    return true;
  } catch (err) {
    logger.error(`Failed to send notification to ${telegramId}:`, err.message);
    return false;
  }
}

function saveNotification(userId, type, message, relatedId) {
  const db = getDatabase();
  db.prepare(`
    INSERT INTO notifications (user_id, type, message, related_id, is_sent, created_at)
    VALUES (?, ?, ?, ?, 0, datetime('now'))
  `).run(userId, type, message, relatedId || null);
}

function markNotificationSent(id) {
  const db = getDatabase();
  db.prepare("UPDATE notifications SET is_sent = 1, sent_at = datetime('now') WHERE id = ?").run(id);
}

function serviceKeyboard(serviceId) {
  return new InlineKeyboard()
    .text('📦 مشاهده سرویس', `service:view:${serviceId}`)
    .row()
    .text('➕ افزایش حجم', `service:addtraffic:${serviceId}`)
    .text('🔄 تمدید', `service:renew:${serviceId}`);
}

function alreadyNotified(db, userId, serviceId, types, hours = 24) {
  const placeholders = types.map(() => '?').join(',');
  return db.prepare(`
    SELECT id FROM notifications
    WHERE user_id = ? AND related_id = ? AND type IN (${placeholders})
      AND created_at >= datetime('now', ?)
    LIMIT 1
  `).get(userId, serviceId, ...types, `-${hours} hours`);
}

async function checkExpiryNotifications() {
  const daysThreshold = Math.max(0, parseInt(getSetting('notify_days_before_expiry', process.env.NOTIFY_DAYS_BEFORE_EXPIRY || '3'), 10) || 0);
  if (!daysThreshold) return;
  const services = getExpiringSoonServices(daysThreshold);
  const db = getDatabase();

  for (const service of services) {
    if (alreadyNotified(db, service.user_id, service.id, ['expiry_warning'])) continue;
    const days = daysRemaining(service.expires_at);
    const message = `⚠️ <b>هشدار نزدیک‌شدن به انقضای سرویس</b>\n\n` +
      `📦 سرویس: <b>${escapeHtml(service.client_name)}</b>\n` +
      `⏰ زمان باقی‌مانده: <b>${days} روز</b>\n\n` +
      `برای جلوگیری از قطع سرویس، می‌توانید تمدید را بررسی کنید.`;
    const sent = await sendNotification(service.telegram_id, message, { reply_markup: serviceKeyboard(service.id) });
    if (sent) {
      saveNotification(service.user_id, 'expiry_warning', message, service.id);
      markNotificationSent(db.prepare('SELECT last_insert_rowid() as id').get().id);
    }
  }
}

async function checkTrafficNotifications() {
  const remainingThreshold = Math.max(0, Number(getSetting('notify_traffic_remaining_gb', '10')) || 0);
  const percentThreshold = Math.min(100, Math.max(0, Number(getSetting('notify_traffic_percent', '80')) || 0));
  if (!remainingThreshold && !percentThreshold) return { checked: 0, notified: 0 };

  const db = getDatabase();
  const services = db.prepare(`
    SELECT s.id, s.user_id, s.client_name, s.traffic_gb, u.telegram_id
    FROM services s JOIN users u ON u.id = s.user_id
    WHERE s.status = 'active'
  `).all();

  let checked = 0;
  let notified = 0;
  for (const row of services) {
    try {
      const stats = await getServiceTrafficStats(row.id);
      if (!stats || !Number.isFinite(Number(row.traffic_gb)) || row.traffic_gb <= 0) continue;
      checked++;
      const totalBytes = Number(row.traffic_gb) * 1024 ** 3;
      const usedBytes = Math.max(0, stats.totalUsed || 0);
      const remainingBytes = Math.max(0, totalBytes - usedBytes);
      const remainingGb = remainingBytes / (1024 ** 3);
      const usedPercent = Math.min(100, (usedBytes / totalBytes) * 100);
      const lowByGb = remainingThreshold > 0 && usedBytes > 0 && remainingGb <= remainingThreshold;
      const lowByPercent = percentThreshold > 0 && usedPercent >= percentThreshold;
      if (!lowByGb && !lowByPercent) continue;
      if (alreadyNotified(db, row.user_id, row.id, ['traffic_warning', 'traffic_remaining_warning'])) continue;

      const message = `⚠️ <b>هشدار نزدیک‌شدن به سقف حجم سرویس</b>\n\n` +
        `📦 سرویس: <b>${escapeHtml(row.client_name)}</b>\n` +
        `📊 مصرف‌شده: <b>${formatBytes(usedBytes)}</b> از <b>${row.traffic_gb} GB</b>\n` +
        `💾 حجم باقی‌مانده: <b>${remainingGb.toFixed(2)} GB</b>\n` +
        `📈 درصد مصرف: <b>${usedPercent.toFixed(1)}٪</b>\n\n` +
        `اگر به حجم بیشتری نیاز دارید، از گزینه افزایش حجم استفاده کنید.`;
      const sent = await sendNotification(row.telegram_id, message, { reply_markup: serviceKeyboard(row.id) });
      if (sent) {
        saveNotification(row.user_id, 'traffic_warning', message, row.id);
        markNotificationSent(db.prepare('SELECT last_insert_rowid() as id').get().id);
        notified++;
      }
    } catch (err) {
      logger.warn(`Traffic warning check failed for service #${row.id}: ${err.message}`);
    }
  }
  logger.info(`Traffic notifications: checked=${checked}, notified=${notified}`);
  return { checked, notified };
}

async function notifyServiceActivated(telegramId, service) {
  const db = getDatabase();
  const userId = db.prepare('SELECT id FROM users WHERE telegram_id = ?').get(telegramId)?.id;
  if (!userId) return;
  const configCount = service.clients ? service.clients.filter((c) => c.config_link).length : 0;
  const message = `🎉 <b>سرویس شما فعال شد!</b>\n\n` +
    `📝 نام: <b>${escapeHtml(service.client_name)}</b>\n` +
    `💾 حجم: <b>${service.traffic_gb} GB</b>\n` +
    `📅 مدت: <b>${service.duration_days} روز</b>\n` +
    `🔗 تعداد Config: <b>${configCount}</b>\n\n` +
    `برای دریافت Config و لینک Subscription به بخش <b>📦 سرویس‌های من</b> مراجعه کنید.`;
  await sendNotification(telegramId, message);
  saveNotification(userId, 'service_activated', message, service.id);
}

async function notifyPaymentApproved(telegramId, orderId, amount) {
  const db = getDatabase();
  const userId = db.prepare('SELECT id FROM users WHERE telegram_id = ?').get(telegramId)?.id;
  if (!userId) return;
  const message = `✅ <b>پرداخت شما تأیید شد</b>\n\n💰 مبلغ: <b>${amount.toLocaleString('fa-IR')} تومان</b>\n📋 سفارش: <b>#${orderId}</b>\n\n⏳ سرویس شما در حال آماده‌سازی است...`;
  await sendNotification(telegramId, message);
  saveNotification(userId, 'payment_approved', message, orderId);
}

async function notifyPaymentRejected(telegramId, orderId, reason) {
  const db = getDatabase();
  const userId = db.prepare('SELECT id FROM users WHERE telegram_id = ?').get(telegramId)?.id;
  if (!userId) return;
  const message = `❌ <b>پرداخت شما رد شد</b>\n\n📋 سفارش: <b>#${orderId}</b>\n` +
    (reason ? `📝 دلیل: <b>${escapeHtml(reason)}</b>\n` : '') +
    `\nبرای اطلاعات بیشتر با پشتیبانی تماس بگیرید.`;
  await sendNotification(telegramId, message);
  saveNotification(userId, 'payment_rejected', message, orderId);
}

async function notifyAdminProvisioningError(orderId, error) {
  const adminIds = (process.env.ADMIN_IDS || '').split(',').map((id) => id.trim());
  for (const adminId of adminIds) {
    if (!adminId) continue;
    const message = `⚠️ <b>خطا در ساخت سرویس</b>\n\n📋 سفارش: <b>#${orderId}</b>\n❌ خطا: <code>${escapeHtml(error)}</code>\n\nبرای Retry به پنل مدیریت مراجعه کنید.`;
    await sendNotification(parseInt(adminId, 10), message).catch(() => {});
  }
}

async function notifyAdminNewPayment(paymentId, userId, orderId, amount) {
  const adminIds = (process.env.ADMIN_IDS || '').split(',').map((id) => id.trim());
  for (const adminId of adminIds) {
    if (!adminId) continue;
    const message = `💳 <b>پرداخت جدید</b>\n\n💰 مبلغ: <b>${amount.toLocaleString('fa-IR')} تومان</b>\n📋 سفارش: <b>#${orderId}</b>\n\nبرای بررسی به پنل مدیریت مراجعه کنید.`;
    await sendNotification(parseInt(adminId, 10), message).catch(() => {});
  }
}

module.exports = {
  setBotInstance,
  sendNotification,
  saveNotification,
  checkExpiryNotifications,
  checkTrafficNotifications,
  notifyServiceActivated,
  notifyPaymentApproved,
  notifyPaymentRejected,
  notifyAdminProvisioningError,
  notifyAdminNewPayment,
};
