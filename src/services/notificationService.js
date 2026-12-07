'use strict';

const { getDatabase } = require('../database/database');
const { getExpiringSoonServices } = require('./serviceService');
const { formatBytes, daysRemaining, escapeHtml } = require('../utils/helpers');
const logger = require('../utils/logger');

let botInstance = null;

/**
 * Set the bot instance for sending notifications
 */
function setBotInstance(bot) {
  botInstance = bot;
}

/**
 * Send a notification to a user
 */
async function sendNotification(telegramId, message) {
  if (!botInstance) {
    logger.warn('Bot instance not set, cannot send notification');
    return false;
  }

  try {
    await botInstance.api.sendMessage(telegramId, message, { parse_mode: 'HTML' });
    return true;
  } catch (err) {
    logger.error(`Failed to send notification to ${telegramId}:`, err.message);
    return false;
  }
}

/**
 * Save a notification to DB
 */
function saveNotification(userId, type, message, relatedId) {
  const db = getDatabase();
  db.prepare(`
    INSERT INTO notifications (user_id, type, message, related_id, is_sent, created_at)
    VALUES (?, ?, ?, ?, 0, datetime('now'))
  `).run(userId, type, message, relatedId || null);
}

/**
 * Mark notification as sent
 */
function markNotificationSent(id) {
  const db = getDatabase();
  db.prepare("UPDATE notifications SET is_sent = 1, sent_at = datetime('now') WHERE id = ?").run(id);
}

/**
 * Check and send expiry notifications
 */
async function checkExpiryNotifications() {
  const daysThreshold = parseInt(process.env.NOTIFY_DAYS_BEFORE_EXPIRY || '3');
  const services = getExpiringSoonServices(daysThreshold);

  const db = getDatabase();
  for (const service of services) {
    const days = daysRemaining(service.expires_at);

    // Check if we already sent this notification recently (within 24 hours)
    const recentNotif = db.prepare(`
      SELECT id FROM notifications
      WHERE user_id = ? AND type = 'expiry_warning' AND related_id = ?
        AND created_at >= datetime('now', '-24 hours')
    `).get(service.user_id, service.id);

    if (recentNotif) continue;

    const message = `⚠️ <b>هشدار انقضای سرویس</b>\n\n` +
      `📦 سرویس: <b>${escapeHtml(service.client_name)}</b>\n` +
      `⏰ مدت باقی‌مانده: <b>${days} روز</b>\n\n` +
      `برای تمدید سرویس خود به بخش <b>📦 سرویس‌های من</b> مراجعه کنید.`;

    const sent = await sendNotification(service.telegram_id, message);

    // Save notification record
    saveNotification(service.user_id, 'expiry_warning', message, service.id);
    if (sent) {
      markNotificationSent(db.prepare("SELECT last_insert_rowid() as id").get().id);
    }
  }
}

/**
 * Send service activated notification to user
 */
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

  const sent = await sendNotification(telegramId, message);
  saveNotification(userId, 'service_activated', message, service.id);
}

/**
 * Send payment approved notification
 */
async function notifyPaymentApproved(telegramId, orderId, amount) {
  const db = getDatabase();
  const userId = db.prepare('SELECT id FROM users WHERE telegram_id = ?').get(telegramId)?.id;
  if (!userId) return;

  const message = `✅ <b>پرداخت شما تأیید شد</b>\n\n` +
    `💰 مبلغ: <b>${amount.toLocaleString('fa-IR')} تومان</b>\n` +
    `📋 سفارش: <b>#${orderId}</b>\n\n` +
    `⏳ سرویس شما در حال آماده‌سازی است...`;

  await sendNotification(telegramId, message);
  saveNotification(userId, 'payment_approved', message, orderId);
}

/**
 * Send payment rejected notification
 */
async function notifyPaymentRejected(telegramId, orderId, reason) {
  const db = getDatabase();
  const userId = db.prepare('SELECT id FROM users WHERE telegram_id = ?').get(telegramId)?.id;
  if (!userId) return;

  const message = `❌ <b>پرداخت شما رد شد</b>\n\n` +
    `📋 سفارش: <b>#${orderId}</b>\n` +
    (reason ? `📝 دلیل: <b>${reason}</b>\n` : '') +
    `\nبرای اطلاعات بیشتر با پشتیبانی تماس بگیرید.`;

  await sendNotification(telegramId, message);
  saveNotification(userId, 'payment_rejected', message, orderId);
}

/**
 * Send provisioning error notification to admins
 */
async function notifyAdminProvisioningError(orderId, error) {
  const adminIds = (process.env.ADMIN_IDS || '').split(',').map((id) => id.trim());

  for (const adminId of adminIds) {
    if (!adminId) continue;
    const message = `⚠️ <b>خطا در ساخت سرویس</b>\n\n` +
      `📋 سفارش: <b>#${orderId}</b>\n` +
      `❌ خطا: <code>${error}</code>\n\n` +
      `برای Retry به پنل مدیریت مراجعه کنید.`;

    await sendNotification(parseInt(adminId), message).catch(() => {});
  }
}

/**
 * Notify admins about new pending payment
 */
async function notifyAdminNewPayment(paymentId, userId, orderId, amount) {
  const adminIds = (process.env.ADMIN_IDS || '').split(',').map((id) => id.trim());

  for (const adminId of adminIds) {
    if (!adminId) continue;
    const message = `💳 <b>پرداخت جدید</b>\n\n` +
      `💰 مبلغ: <b>${amount.toLocaleString('fa-IR')} تومان</b>\n` +
      `📋 سفارش: <b>#${orderId}</b>\n\n` +
      `برای بررسی به پنل مدیریت مراجعه کنید.`;

    await sendNotification(parseInt(adminId), message).catch(() => {});
  }
}

module.exports = {
  setBotInstance,
  sendNotification,
  saveNotification,
  checkExpiryNotifications,
  notifyServiceActivated,
  notifyPaymentApproved,
  notifyPaymentRejected,
  notifyAdminProvisioningError,
  notifyAdminNewPayment,
};
