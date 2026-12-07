'use strict';

const { mainMenuKeyboard, adminMainMenuKeyboard } = require('../../keyboards');
const { getSetting } = require('../../../services/settingsService');
const { getUserByTelegramId } = require('../../../services/userService');
const { escapeHtml } = require('../../../utils/helpers');
const logger = require('../../../utils/logger');

/**
 * /start command handler
 */
async function handleStart(ctx) {
  const user = ctx.dbUser;
  const name = user.first_name || user.username || 'کاربر';
  const welcomeMessage = getSetting('bot_welcome_message', 'به ربات VPN خوش آمدید! 🎉');

  const menu = ctx.isAdmin ? adminMainMenuKeyboard : mainMenuKeyboard;

  const text = `سلام <b>${escapeHtml(name)}</b>! 👋\n\n` +
    `${welcomeMessage}\n\n` +
    `از منوی زیر یکی از گزینه‌ها را انتخاب کنید:`;

  await ctx.reply(text, {
    parse_mode: 'HTML',
    reply_markup: menu,
  });
}

/**
 * /help command
 */
async function handleHelp(ctx) {
  const text = `📚 <b>راهنمای ربات</b>\n\n` +
    `🛒 <b>خرید سرویس</b> - خرید VPN جدید\n` +
    `📦 <b>سرویس‌های من</b> - مشاهده و مدیریت سرویس‌های فعال\n` +
    `👤 <b>پروفایل</b> - اطلاعات حساب کاربری\n` +
    `📞 <b>پشتیبانی</b> - ارتباط با پشتیبانی\n\n` +
    `دستورات:\n` +
    `/start - شروع/بازگشت به منو\n` +
    `/help - این راهنما\n` +
    `/services - سرویس‌های من\n` +
    `/profile - پروفایل من`;

  await ctx.reply(text, { parse_mode: 'HTML' });
}

/**
 * Profile command
 */
async function handleProfile(ctx) {
  const user = ctx.dbUser;

  const text = `👤 <b>پروفایل شما</b>\n\n` +
    `🆔 آیدی تلگرام: <code>${user.telegram_id}</code>\n` +
    `👤 نام: <b>${escapeHtml(user.first_name || '---')}</b>\n` +
    `🔖 یوزرنیم: ${user.username ? '@' + escapeHtml(user.username) : '---'}\n` +
    `📅 عضویت: <b>${new Date(user.created_at).toLocaleDateString('fa-IR')}</b>\n` +
    `🔰 وضعیت: <b>${user.status === 'active' ? '✅ فعال' : '🚫 مسدود'}</b>`;

  await ctx.reply(text, { parse_mode: 'HTML' });
}

/**
 * Support command
 */
async function handleSupport(ctx) {
  const { cancelKeyboard } = require('../../keyboards');
  ctx.setSession({ state: 'support:writing', data: {} });

  await ctx.reply(
    `📞 <b>پشتیبانی</b>\n\n` +
    `پیام، سوال یا تصویر مورد نظر خود را همینجا ارسال کنید تا مستقیماً به مدیران ارسال شود:\n\n` +
    `⏰ ساعات پاسخگویی: 24/7`,
    {
      parse_mode: 'HTML',
      reply_markup: cancelKeyboard(),
    }
  );
}

/**
 * Forward user support message to admins
 */
async function handleSupportMessage(ctx) {
  const session = ctx.session;
  if (!session || session.state !== 'support:writing') return false;

  ctx.clearSession();

  const { InlineKeyboard } = require('grammy');
  const user = ctx.dbUser;
  const adminIds = (process.env.ADMIN_IDS || '').split(',').map((id) => id.trim()).filter(Boolean);

  const headerText =
    `📩 <b>پیام پشتیبانی جدید</b>\n\n` +
    `👤 کاربر: <b>${escapeHtml(user.first_name || '---')}</b>\n` +
    `🆔 آیدی: <code>${ctx.from.id}</code>\n` +
    (user.username ? `🔖 یوزرنیم: @${escapeHtml(user.username)}\n` : '');

  const replyKb = new InlineKeyboard().text('↩️ پاسخ به کاربر', `admin:support:reply:${ctx.from.id}`);

  let delivered = 0;
  for (const adminId of adminIds) {
    try {
      await ctx.api.sendMessage(parseInt(adminId, 10), headerText, {
        parse_mode: 'HTML',
        reply_markup: replyKb,
      });
      await ctx.api.copyMessage(parseInt(adminId, 10), ctx.chat.id, ctx.message.message_id);
      delivered++;
    } catch (err) {
      logger.warn(`Failed forwarding support message to admin ${adminId}: ${err.message}`);
    }
  }

  const menu = ctx.isAdmin ? adminMainMenuKeyboard : mainMenuKeyboard;
  await ctx.reply(
    delivered > 0
      ? '✅ پیام شما برای پشتیبانی ارسال شد. به زودی پاسخ داده می‌شود.'
      : '⚠️ ارسال پیام با مشکل مواجه شد. لطفاً بعداً دوباره تلاش کنید.',
    { reply_markup: menu }
  );
  return true;
}

module.exports = {
  handleStart,
  handleHelp,
  handleProfile,
  handleSupport,
  handleSupportMessage,
};
