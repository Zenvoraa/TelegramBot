'use strict';

const { findOrCreateUser, isAdmin, isUserBanned } = require('../../services/userService');
const { isMaintenanceMode, getSetting } = require('../../services/settingsService');
const { InlineKeyboard } = require('grammy');
const logger = require('../../utils/logger');

/**
 * Session data structure
 */
function createInitialSession() {
  return {
    state: null,
    data: {},
    lastActivity: Date.now(),
  };
}

/**
 * Auth + user registration middleware
 */
async function authMiddleware(ctx, next) {
  if (!ctx.from) return next();

  try {
    // Register/update user
    const user = findOrCreateUser(ctx.from);
    ctx.dbUser = user;

    // Check if banned
    if (user.status === 'banned') {
      await ctx.reply('⛔ حساب شما مسدود شده است. برای اطلاعات بیشتر با پشتیبانی تماس بگیرید.');
      return;
    }

    // Check maintenance mode (except admins)
    const adminCheck = isAdmin(ctx.from.id);
    if (!adminCheck && isMaintenanceMode()) {
      await ctx.reply('🔧 ربات در حال تعمیرات است. لطفاً بعداً مراجعه کنید.');
      return;
    }

    ctx.isAdmin = adminCheck;

    // Check required channel membership (when configured by admin)
    const requiredChannel = (getSetting('required_channel', '') || '').trim();
    if (!adminCheck && requiredChannel) {
      const channelId = requiredChannel.startsWith('@') || requiredChannel.startsWith('-100')
        ? requiredChannel
        : `@${requiredChannel}`;
      try {
        const member = await ctx.api.getChatMember(channelId, ctx.from.id);
        if (['left', 'kicked'].includes(member.status)) {
          const channelUsername = channelId.startsWith('@') ? channelId.slice(1) : null;
          const kb = new InlineKeyboard();
          if (channelUsername) {
            kb.url('📢 عضویت در کانال', `https://t.me/${channelUsername}`).row();
          }
          kb.text('✅ عضو شدم (بررسی مجدد)', 'check_membership');

          if (ctx.callbackQuery) {
            await ctx.answerCallbackQuery('❌ ابتدا باید عضو کانال شوید!', { show_alert: true }).catch(() => {});
          }
          await ctx.reply(
            `📢 <b>عضویت اجباری</b>\n\nبرای استفاده از ربات، ابتدا در کانال زیر عضو شوید و سپس دکمه «عضو شدم» را بزنید:\n\n${channelId}`,
            { parse_mode: 'HTML', reply_markup: kb }
          );
          return;
        }
      } catch (chanErr) {
        logger.warn('Required channel membership check failed; denying access', {
          userId: ctx.from.id,
          errorType: chanErr.name,
          errorCode: chanErr.error_code || chanErr.code,
        });
        if (ctx.callbackQuery) {
          await ctx.answerCallbackQuery('بررسی عضویت ممکن نشد؛ کمی بعد دوباره تلاش کنید.', { show_alert: true }).catch(() => {});
        } else {
          await ctx.reply('بررسی عضویت ممکن نشد؛ کمی بعد دوباره تلاش کنید.').catch(() => {});
        }
        return;
      }
    }

  } catch (err) {
    logger.error('Authentication middleware failed; denying update', {
      userId: ctx.from.id,
      errorType: err.name,
      errorCode: err.error_code || err.code,
    });
    if (ctx.callbackQuery) {
      await ctx.answerCallbackQuery('خطای موقت احراز هویت؛ دوباره تلاش کنید.', { show_alert: true }).catch(() => {});
    } else {
      await ctx.reply('خطای موقت احراز هویت؛ دوباره تلاش کنید.').catch(() => {});
    }
    return;
  }

  return next();
}

/**
 * Admin-only middleware
 */
async function adminOnlyMiddleware(ctx, next) {
  if (!ctx.isAdmin) {
    await ctx.reply('⛔ این بخش فقط برای مدیران در دسترس است.');
    return;
  }
  return next();
}

/**
 * Session middleware (in-memory)
 * Note: For production, use Redis or DB-backed sessions
 */
const sessions = new Map();
const SESSION_TIMEOUT = parseInt(process.env.SESSION_TIMEOUT || '30') * 60 * 1000;
let lastSessionCleanup = 0;

function getSession(userId) {
  const session = sessions.get(userId);
  if (!session) {
    const newSession = createInitialSession();
    sessions.set(userId, newSession);
    return newSession;
  }

  // Check timeout
  if (Date.now() - session.lastActivity > SESSION_TIMEOUT) {
    const newSession = createInitialSession();
    sessions.set(userId, newSession);
    return newSession;
  }

  session.lastActivity = Date.now();
  return session;
}

function setSession(userId, data) {
  const session = getSession(userId);
  Object.assign(session, data);
  session.lastActivity = Date.now();
  sessions.set(userId, session);
}

function clearSession(userId) {
  sessions.set(userId, createInitialSession());
}

async function sessionMiddleware(ctx, next) {
  if (!ctx.from) return next();

  const now = Date.now();
  if (now - lastSessionCleanup > 60 * 1000) {
    for (const [userId, session] of sessions) {
      if (now - session.lastActivity > SESSION_TIMEOUT) sessions.delete(userId);
    }
    lastSessionCleanup = now;
  }

  const userId = ctx.from.id;
  ctx.session = getSession(userId);
  ctx.setSession = (data) => setSession(userId, data);
  ctx.clearSession = () => clearSession(userId);

  return next();
}

/**
 * Rate limiting middleware
 */
const rateLimits = new Map();
let lastRateLimitCleanup = 0;

async function rateLimitMiddleware(ctx, next) {
  if (!ctx.from) return next();

  const userId = ctx.from.id;
  const now = Date.now();
  const windowMs = 10 * 1000; // 10 seconds
  const maxRequests = 15;

  if (now - lastRateLimitCleanup > 60 * 1000) {
    for (const [id, limit] of rateLimits) {
      if (now - limit.start > windowMs) rateLimits.delete(id);
    }
    lastRateLimitCleanup = now;
  }

  const userLimit = rateLimits.get(userId) || { count: 0, start: now };

  if (now - userLimit.start > windowMs) {
    userLimit.count = 1;
    userLimit.start = now;
  } else {
    userLimit.count++;
  }

  rateLimits.set(userId, userLimit);

  if (userLimit.count > maxRequests) {
    logger.warn(`Rate limit exceeded for user ${userId}`);
    await ctx.reply('⚠️ تعداد درخواست‌های شما زیاد است. لطفاً چند لحظه صبر کنید.');
    return;
  }

  return next();
}

/**
 * Error handler middleware
 */
async function errorHandlerMiddleware(ctx, next) {
  try {
    await next();
  } catch (err) {
    const update = ctx.update || {};
    logger.error('Bot handler failed:', {
      errorType: err.name,
      userId: ctx.from?.id,
      updateId: update.update_id,
      updateType: Object.keys(update).find((key) => key !== 'update_id'),
    });

    try {
      await ctx.reply('❌ خطایی رخ داد. لطفاً دوباره تلاش کنید یا /start را بزنید.');
    } catch {
      // Ignore if can't send message
    }
  }
}

module.exports = {
  authMiddleware,
  adminOnlyMiddleware,
  sessionMiddleware,
  rateLimitMiddleware,
  errorHandlerMiddleware,
  getSession,
  setSession,
  clearSession,
};
