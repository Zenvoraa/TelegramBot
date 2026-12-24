'use strict';

const { getAllUsers, getUserById, getUserByTelegramId, updateUserStatus, countUsers, countNewUsers } = require('../../../services/userService');
const {
  getUserServices,
  getAllServices,
  getServiceById,
  addTrafficToService,
  renewService,
  toggleServiceStatus,
  resetServiceTraffic,
  updateServiceName,
  deleteService,
  createManualService,
} = require('../../../services/serviceService');
const { getOrdersByUserId } = require('../../../services/orderService');
const { getPaymentStats } = require('../../../services/paymentService');
const { getAllSettings, setSetting, getAdminLogs, logAdminAction } = require('../../../services/settingsService');
const { usersListKeyboard, userActionsKeyboard, cancelKeyboard } = require('../../keyboards');
const { InlineKeyboard } = require('grammy');
const { formatDateTime, formatPrice, sanitizeClientName, daysRemaining, escapeHtml } = require('../../../utils/helpers');
const logger = require('../../../utils/logger');

/**
 * Show users list
 */
async function handleUsersList(ctx) {
  const users = getAllUsers(20);
  const total = countUsers();

  await ctx.editMessageText(
    `👥 <b>کاربران (${total})</b>`,
    {
      parse_mode: 'HTML',
      reply_markup: usersListKeyboard(users),
    }
  );
}

/**
 * View user details
 */
async function handleUserView(ctx, userId) {
  const user = getUserById(userId);
  if (!user) {
    await ctx.answerCallbackQuery('کاربر یافت نشد!');
    return;
  }

  const services = getUserServices(userId);
  const orders = getOrdersByUserId(userId, 5);
  const statusIcon = user.status === 'active' ? '🟢' : '🔴';

  let text = `👤 <b>کاربر #${user.id}</b>\n\n`;
  text += `🆔 تلگرام: <code>${user.telegram_id}</code>\n`;
  text += `👤 نام: <b>${escapeHtml(user.first_name || '---')}</b>\n`;
  text += (user.username ? `🔖 یوزرنیم: @${escapeHtml(user.username)}\n` : '');
  text += `${statusIcon} وضعیت: <b>${user.status}</b>\n`;
  text += `📅 عضویت: <b>${formatDateTime(user.created_at)}</b>\n`;
  text += `🕐 آخرین بازدید: <b>${formatDateTime(user.last_seen_at)}</b>\n`;
  text += `\n📦 سرویس‌ها: <b>${services.length}</b>\n`;
  text += `🛒 سفارش‌ها: <b>${orders.length}</b>`;

  await ctx.editMessageText(text, {
    parse_mode: 'HTML',
    reply_markup: userActionsKeyboard(userId, user.status),
  });
}

/**
 * Ban user
 */
async function handleBanUser(ctx, userId) {
  const user = getUserById(userId);
  if (!user) return;

  updateUserStatus(userId, 'banned');
  await ctx.answerCallbackQuery('کاربر مسدود شد.');
  await handleUserView(ctx, userId);
}

/**
 * Unban user
 */
async function handleUnbanUser(ctx, userId) {
  const user = getUserById(userId);
  if (!user) return;

  updateUserStatus(userId, 'active');
  await ctx.answerCallbackQuery('کاربر رفع مسدودیت شد.');
  await handleUserView(ctx, userId);
}

/**
 * Show user's services
 */
async function handleUserServices(ctx, userId) {
  const user = getUserById(userId);
  const services = getUserServices(userId);

  let text = `📦 <b>سرویس‌های ${escapeHtml(user?.first_name || 'کاربر')}</b>\n\n`;
  if (services.length === 0) {
    text += 'هیچ سرویسی ندارد.';
  } else {
    for (const s of services) {
      const icon = s.status === 'active' ? '🟢' : '🔴';
      text += `${icon} ${escapeHtml(s.client_name)} - ${escapeHtml(s.product_name)}\n`;
    }
  }

  await ctx.editMessageText(text, {
    parse_mode: 'HTML',
    reply_markup: new InlineKeyboard().text('🔙 بازگشت', `admin:user:${userId}`),
  });
}

/**
 * Show admin statistics
 */
async function handleStats(ctx) {
  const totalUsers = countUsers();
  const newUsers7d = countNewUsers(7);
  const paymentStats = getPaymentStats();
  const services = getAllServices(1000, 0);
  const activeServices = services.filter((s) => s.status === 'active').length;

  const text = `📊 <b>آمار سیستم</b>\n\n` +
    `👥 کل کاربران: <b>${totalUsers}</b>\n` +
    `👥 کاربران جدید (7 روز): <b>${newUsers7d}</b>\n\n` +
    `📦 کل سرویس‌ها: <b>${services.length}</b>\n` +
    `✅ سرویس‌های فعال: <b>${activeServices}</b>\n\n` +
    `💰 درآمد تأییدشده: <b>${formatPrice(paymentStats.total_approved_amount || 0)}</b>\n` +
    `✅ پرداخت‌های تأیید: <b>${paymentStats.approved_count}</b>\n` +
    `❌ پرداخت‌های رد: <b>${paymentStats.rejected_count}</b>\n` +
    `⏳ در انتظار: <b>${paymentStats.pending_count}</b>`;

  if (ctx.callbackQuery) {
    await ctx.editMessageText(text, {
      parse_mode: 'HTML',
      reply_markup: new InlineKeyboard().text('🔙 بازگشت', 'admin:back'),
    });
  } else {
    await ctx.reply(text, { parse_mode: 'HTML' });
  }
}

/**
 * Show settings
 */
async function handleSettings(ctx) {
  const settings = getAllSettings();

  let text = `⚙️ <b>تنظیمات</b>\n\n`;
  for (const s of settings) {
    const value = s.value ? (s.value.length > 30 ? s.value.substring(0, 30) + '...' : s.value) : '---';
    text += `🔹 <b>${s.key}:</b> <code>${value}</code>\n`;
  }

  const kb = new InlineKeyboard()
    .text('✏️ تغییر کارت بانکی', 'admin:settings:card')
    .text('👤 تغییر صاحب کارت', 'admin:settings:card_owner')
    .row()
    .text('💬 پیام خوشامد', 'admin:settings:welcome')
    .text('📢 کانال عضویت اجباری', 'admin:settings:channel')
    .row()
    .text('🔧 حالت تعمیرات', 'admin:settings:maintenance')
    .row()
    .text('⏰ هشدار روزهای انقضا', 'admin:settings:notify_days_before_expiry')
    .row()
    .text('💾 هشدار حجم باقی‌مانده (GB)', 'admin:settings:notify_traffic_remaining_gb')
    .row()
    .text('📊 هشدار درصد مصرف', 'admin:settings:notify_traffic_percent')
    .row()
    .text('💰 قیمت هر گیگ حجم اضافه', 'admin:settings:traffic_addon_price_per_gb')
    .row()
    .text('🔙 بازگشت', 'admin:back');

  await ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup: kb });
}

/**
 * Show admin logs
 */
async function handleLogs(ctx) {
  const logs = getAdminLogs(20);

  let text = `📜 <b>لاگ‌های مدیران (آخرین 20)</b>\n\n`;
  if (logs.length === 0) {
    text += 'هیچ لاگی وجود ندارد.';
  } else {
    for (const log of logs.slice(0, 10)) {
      text += `🔹 <b>${escapeHtml(log.action)}</b> - ${escapeHtml(log.first_name || 'Admin')}\n`;
      text += `  <i>${escapeHtml(log.description || '')}</i>\n`;
      text += `  📅 ${formatDateTime(log.created_at)}\n\n`;
    }
  }

  await ctx.editMessageText(text, {
    parse_mode: 'HTML',
    reply_markup: new InlineKeyboard().text('🔙 بازگشت', 'admin:back'),
  });
}

/**
 * Handle broadcast message prompt
 */
async function handleBroadcast(ctx) {
  const totalUsers = countUsers();
  ctx.setSession({ state: 'admin:broadcast', data: {} });

  await ctx.editMessageText(
    `📢 <b>ارسال پیام همگانی (Broadcast)</b>\n\n` +
    `👥 تعداد کاربران عضو ربات: <b>${totalUsers} نفر</b>\n\n` +
    `هر نوع پیامی (متن، عکس با کپشن، ویدیو، فایل یا ویس) که بفرستید برای تمام کاربران ربات ارسال می‌شود:`,
    { parse_mode: 'HTML', reply_markup: cancelKeyboard() }
  );
}

/**
 * Preview & ask confirmation before broadcasting any message
 */
async function handleBroadcastMessage(ctx) {
  const session = ctx.session;
  if (session.state !== 'admin:broadcast') return false;

  const { getAllUsers } = require('../../../services/userService');
  const users = getAllUsers(10000, 0).filter((u) => u.status !== 'banned');

  ctx.setSession({
    state: 'admin:broadcast:confirm',
    data: {
      fromChatId: ctx.chat.id,
      messageId: ctx.message.message_id,
      targetCount: users.length,
    },
  });

  await ctx.reply(
    `📢 <b>تأیید ارسال همگانی</b>\n\n` +
    `این پیام به <b>${users.length} کاربر</b> ارسال خواهد شد.\nآیا مطمئن هستید؟`,
    {
      parse_mode: 'HTML',
      reply_markup: new InlineKeyboard()
        .text(`✅ بله، ارسال کن (${users.length})`, 'admin:broadcast:confirm')
        .text('❌ لغو', 'cancel'),
    }
  );
  return true;
}

/**
 * Execute broadcast via copyMessage (supports text, photo, video, file, etc.)
 */
async function handleBroadcastConfirm(ctx) {
  const session = ctx.session;
  if (session.state !== 'admin:broadcast:confirm') {
    await ctx.answerCallbackQuery('زمان تأیید منقضی شده است.', { show_alert: true });
    return;
  }

  await ctx.answerCallbackQuery('در حال شروع ارسال...');
  const { fromChatId, messageId } = session.data;
  ctx.clearSession();

  const { getAllUsers } = require('../../../services/userService');
  const users = getAllUsers(10000, 0).filter((u) => u.status !== 'banned');

  await ctx.editMessageText(`📤 در حال ارسال به ${users.length} کاربر...`);

  let sent = 0;
  let failed = 0;

  for (const user of users) {
    try {
      await ctx.api.copyMessage(user.telegram_id, fromChatId, messageId);
      sent++;
    } catch {
      failed++;
    }

    if ((sent + failed) % 25 === 0) {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  logAdminAction(ctx.dbUser.id, 'broadcast', 'users', null, `Broadcast sent=${sent}, failed=${failed}`);
  await ctx.reply(`✅ <b>ارسال همگانی کامل شد.</b>\n\n📬 موفق: <b>${sent}</b>\n❌ ناموفق (بلاک/حذف‌شده): <b>${failed}</b>`, {
    parse_mode: 'HTML',
  });
}

/**
 * Direct message to a specific user (start flow)
 */
async function handleAdminMessageUser(ctx, userId) {
  const user = getUserById(userId);
  if (!user) {
    await ctx.answerCallbackQuery('کاربر یافت نشد!');
    return;
  }

  await ctx.answerCallbackQuery().catch(() => {});
  ctx.setSession({ state: 'admin:user:messaging', data: { userId, telegramId: user.telegram_id } });

  await ctx.reply(
    `✉️ <b>ارسال پیام به ${escapeHtml(user.first_name || user.username || user.telegram_id)}</b>\n\nپیام خود (متن یا رسانه) را بفرستید:`,
    { parse_mode: 'HTML', reply_markup: cancelKeyboard() }
  );
}

/**
 * Deliver direct message to user
 */
async function handleAdminMessageUserInput(ctx) {
  const session = ctx.session;
  if (session.state !== 'admin:user:messaging') return false;

  const { telegramId } = session.data;
  ctx.clearSession();

  try {
    await ctx.api.copyMessage(telegramId, ctx.chat.id, ctx.message.message_id);
    await ctx.reply('✅ پیام با موفقیت برای کاربر ارسال شد.');
  } catch (err) {
    await ctx.reply(`❌ ارسال ناموفق: ${err.message}`);
  }
  return true;
}

/**
 * Reply to user support ticket (start flow)
 */
async function handleSupportReplyStart(ctx, telegramId) {
  await ctx.answerCallbackQuery().catch(() => {});
  ctx.setSession({ state: 'admin:support:replying', data: { telegramId } });

  await ctx.reply(
    `↩️ <b>پاسخ به کاربر</b> (<code>${telegramId}</code>)\n\nمتن یا پیام پاسخ خود را ارسال کنید:`,
    { parse_mode: 'HTML', reply_markup: cancelKeyboard() }
  );
}

/**
 * Deliver support reply to user
 */
async function handleSupportReplyInput(ctx) {
  const session = ctx.session;
  if (session.state !== 'admin:support:replying') return false;

  const { telegramId } = session.data;
  ctx.clearSession();

  try {
    await ctx.api.sendMessage(telegramId, '💬 <b>پاسخ پشتیبانی:</b>', { parse_mode: 'HTML' });
    await ctx.api.copyMessage(telegramId, ctx.chat.id, ctx.message.message_id);
    await ctx.reply('✅ پاسخ پشتیبانی برای کاربر ارسال شد.');
  } catch (err) {
    await ctx.reply(`❌ ارسال پاسخ ناموفق: ${err.message}`);
  }
  return true;
}

/**
 * Handle setting change flow
 */
async function handleSettingChange(ctx, key) {
  ctx.setSession({ state: 'admin:setting:changing', data: { key } });

  const prompts = {
    card: `💳 شماره کارت جدید را وارد کنید:`,
    card_owner: `👤 نام صاحب کارت را وارد کنید:`,
    welcome: `💬 پیام خوشامدگویی جدید را وارد کنید:`,
    channel: `📢 آیدی کانال را با @ وارد کنید (مثلاً @mychannel) یا عدد 0 برای غیرفعال کردن:`,
    maintenance: `🔧 حالت تعمیرات را وارد کنید (1=فعال، 0=غیرفعال):`,
    notify_days_before_expiry: `⏰ چند روز مانده به انقضا هشدار ارسال شود؟ عدد 0 برای غیرفعال‌کردن.`,
    notify_traffic_remaining_gb: `💾 وقتی حجم باقی‌مانده به چند گیگابایت رسید هشدار ارسال شود؟ عدد 0 برای غیرفعال‌کردن.`,
    notify_traffic_percent: `📊 وقتی چند درصد حجم مصرف شد هشدار ارسال شود؟ عددی بین 0 تا 100؛ عدد 0 برای غیرفعال‌کردن.`,
    traffic_addon_price_per_gb: `💰 قیمت فروش هر گیگابایت حجم اضافه را به تومان وارد کنید. عدد 0 فروش حجم اضافه را غیرفعال می‌کند.`,
  };

  await ctx.reply(prompts[key] || `مقدار جدید را وارد کنید:`, {
    reply_markup: cancelKeyboard(),
  });
}

/**
 * Process setting change
 */
async function handleSettingChangeInput(ctx) {
  const session = ctx.session;
  if (session.state !== 'admin:setting:changing') return false;

  const { key } = session.data;
  let value = ctx.message.text.trim();

  if (['notify_days_before_expiry', 'notify_traffic_remaining_gb', 'notify_traffic_percent', 'traffic_addon_price_per_gb'].includes(key)) {
    const n = Number(value);
    const max = key === 'notify_traffic_percent' ? 100 : (key === 'traffic_addon_price_per_gb' ? 1000000000000 : 100000);
    if (!Number.isFinite(n) || n < 0 || n > max || (key === 'traffic_addon_price_per_gb' && !Number.isSafeInteger(n))) {
      await ctx.reply('❌ مقدار نامعتبر است. لطفاً یک عدد معتبر وارد کنید.');
      return true;
    }
    value = String(n);
  }

  if (key === 'channel' && (value === '0' || value.toLowerCase() === 'off')) {
    value = '';
  }

  const keyMap = {
    card: 'card_number',
    welcome: 'bot_welcome_message',
    channel: 'required_channel',
    maintenance: 'maintenance_mode',
  };

  setSetting(keyMap[key] || key, value);
  ctx.clearSession();

  await ctx.reply(`✅ تنظیم <b>${key}</b> بروزرسانی شد.`, { parse_mode: 'HTML' });
  return true;
}

/**
 * Show all services (admin)
 */
async function handleAdminServicesList(ctx) {
  const services = getAllServices(25, 0);

  let text = `📦 <b>سرویس‌های کاربران (${services.length})</b>\n\nبرای ویرایش یا حذف، سرویس مورد نظر را انتخاب کنید:`;
  const kb = new InlineKeyboard();
  kb.text('➕ ساخت سرویس دستی', 'admin:service:manual_add').row();

  if (services.length === 0) {
    text = `📦 <b>سرویس‌های کاربران</b>\n\nهیچ سرویسی ثبت نشده است.`;
  } else {
    for (const s of services) {
      const icon = s.status === 'active' ? '🟢' : '🔴';
      kb.text(`${icon} #${s.id} ${s.client_name} (${s.first_name || s.username || s.telegram_id})`, `admin:service:${s.id}`).row();
    }
  }
  kb.text('🔙 بازگشت', 'admin:back');

  if (ctx.callbackQuery) {
    await ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup: kb });
  } else {
    await ctx.reply(text, { parse_mode: 'HTML', reply_markup: kb });
  }
}

/**
 * Build keyboard for admin service actions
 */
function buildAdminServiceKeyboard(service) {
  const toggleLabel = service.status === 'active' ? '⏸ غیرفعال کردن' : '▶️ فعال کردن';
  const kb = new InlineKeyboard()
    .text('➕ افزودن حجم', `admin:service:addtraffic:${service.id}`)
    .text('⏱ تمدید مدت', `admin:service:renew:${service.id}`)
    .row()
    .text('🔄 ریست مصرف', `admin:service:resettraffic:${service.id}`)
    .text(toggleLabel, `admin:service:toggle:${service.id}`)
    .row()
    .text('✏️ تغییر نام', `admin:service:rename:${service.id}`)
    .text('🗑 حذف سرویس', `admin:service:delete:${service.id}`)
    .row();

  const failedClients = (service.clients || []).filter((c) => c.provisioning_status === 'failed');
  if (failedClients.length > 0) {
    kb.text('🔄 Retry ساخت کلاینت‌ها', `admin:order:retry:${service.order_id}`).row();
  }
  kb.text('📋 مشاهده سفارش', `admin:order:${service.order_id}`).row();
  kb.text('🔙 بازگشت', 'admin:services');
  return kb;
}

/**
 * View single service details (admin)
 */
async function handleAdminServiceView(ctx, serviceId) {
  const service = getServiceById(serviceId);
  if (!service) {
    if (ctx.callbackQuery) await ctx.answerCallbackQuery('سرویس یافت نشد!');
    return;
  }

  if (ctx.callbackQuery) await ctx.answerCallbackQuery().catch(() => {});

  const { resolveServiceSubscriptionUrl } = require('../../../services/subscriptionService');
  const subUrl = await resolveServiceSubscriptionUrl(service);

  const failedClients = service.clients.filter((c) => c.provisioning_status === 'failed');
  const successClients = service.clients.filter((c) => c.provisioning_status === 'success');
  const firstClient = service.clients[0];

  let text = `📦 <b>سرویس #${service.id}</b>\n\n`;
  text += `📝 نام: <b>${escapeHtml(service.client_name)}</b>\n`;
  text += `👤 کاربر: <b>${escapeHtml(service.first_name || '---')}</b> (${service.username ? '@' + escapeHtml(service.username) : service.telegram_id})\n`;
  text += `📦 محصول: <b>${escapeHtml(service.product_name)}</b>\n`;
  text += `💾 حجم: <b>${service.traffic_gb} GB</b>\n`;
  text += `📅 انقضا: <b>${formatDateTime(service.expires_at)}</b> (${daysRemaining(service.expires_at)} روز مانده)\n`;
  text += `📊 وضعیت: <b>${service.status === 'active' ? '🟢 فعال' : '🔴 ' + service.status}</b>\n`;
  if (firstClient?.xui_client_email) {
    text += `📧 کلاینت پنل: <code>${escapeHtml(firstClient.xui_client_email)}</code>\n`;
  }
  if (subUrl) {
    text += `🔗 لینک ساب: <code>${escapeHtml(subUrl)}</code>\n`;
  }
  text += `✅ کلاینت موفق: <b>${successClients.length}</b> | ❌ ناموفق: <b>${failedClients.length}</b>`;

  const kb = buildAdminServiceKeyboard(service);
  if (ctx.callbackQuery) {
    try {
      await ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup: kb });
      return;
    } catch {}
  }
  await ctx.reply(text, { parse_mode: 'HTML', reply_markup: kb });
}

/**
 * Admin toggle service enable/disable
 */
async function handleAdminServiceToggle(ctx, serviceId) {
  const service = getServiceById(serviceId);
  if (!service) {
    await ctx.answerCallbackQuery('سرویس یافت نشد!');
    return;
  }

  const enable = service.status !== 'active';
  await ctx.answerCallbackQuery(enable ? 'در حال فعال‌سازی...' : 'در حال غیرفعال‌سازی...');

  try {
    await toggleServiceStatus(serviceId, enable);
    logAdminAction(ctx.dbUser.id, enable ? 'enable_service' : 'disable_service', 'service', serviceId);
    await handleAdminServiceView(ctx, serviceId);
  } catch (err) {
    await ctx.reply(`❌ خطا در تغییر وضعیت سرویس: ${err.message}`);
  }
}

/**
 * Admin reset service traffic
 */
async function handleAdminServiceResetTraffic(ctx, serviceId) {
  await ctx.answerCallbackQuery('در حال ریست مصرف...');

  try {
    await resetServiceTraffic(serviceId);
    logAdminAction(ctx.dbUser.id, 'reset_service_traffic', 'service', serviceId);
    await ctx.reply(`✅ ترافیک مصرفی سرویس #${serviceId} صفر شد.`);
    await handleAdminServiceView(ctx, serviceId);
  } catch (err) {
    await ctx.reply(`❌ خطا در ریست ترافیک: ${err.message}`);
  }
}

/**
 * Prompt admin for service edit field (addtraffic / renew / rename)
 */
async function handleAdminServiceEditPrompt(ctx, serviceId, action) {
  const service = getServiceById(serviceId);
  if (!service) {
    await ctx.answerCallbackQuery('سرویس یافت نشد!');
    return;
  }

  await ctx.answerCallbackQuery().catch(() => {});
  ctx.setSession({
    state: 'admin:service:editing',
    data: { serviceId, action },
  });

  const prompts = {
    addtraffic: `➕ <b>افزودن حجم به سرویس #${serviceId}</b>\nحجم فعلی: <b>${service.traffic_gb} GB</b>\n\nمقدار حجم اضافه‌شونده (GB) را وارد کنید:\n<i>مثال: 20</i>`,
    renew: `⏱ <b>تمدید سرویس #${serviceId}</b>\n\nتعداد روز اضافه‌شونده را وارد کنید:\n<i>مثال: 30</i>`,
    rename: `✏️ <b>تغییر نام سرویس #${serviceId}</b>\nنام فعلی: <b>${escapeHtml(service.client_name)}</b>\n\nنام جدید را وارد کنید:`,
  };

  await ctx.editMessageText(prompts[action] || 'مقدار جدید را وارد کنید:', {
    parse_mode: 'HTML',
    reply_markup: cancelKeyboard(),
  });
}

/**
 * Process admin service edit input
 */
async function handleAdminServiceEditInput(ctx) {
  const session = ctx.session;
  if (session.state !== 'admin:service:editing') return false;

  const { serviceId, action } = session.data;
  const raw = ctx.message.text?.trim() || '';

  try {
    if (action === 'addtraffic') {
      const gb = parseInt(raw, 10);
      if (isNaN(gb) || gb <= 0) {
        await ctx.reply('❌ عدد صحیح مثبت به GB وارد کنید:', { reply_markup: cancelKeyboard() });
        return true;
      }
      await addTrafficToService(serviceId, gb);
      logAdminAction(ctx.dbUser.id, 'add_service_traffic', 'service', serviceId, `+${gb} GB`);
      ctx.clearSession();
      await ctx.reply(`✅ ${gb} GB به سرویس #${serviceId} اضافه شد.`);
    } else if (action === 'renew') {
      const days = parseInt(raw, 10);
      if (isNaN(days) || days <= 0) {
        await ctx.reply('❌ تعداد روز صحیح مثبت وارد کنید:', { reply_markup: cancelKeyboard() });
        return true;
      }
      await renewService(serviceId, days);
      logAdminAction(ctx.dbUser.id, 'renew_service', 'service', serviceId, `+${days} days`);
      ctx.clearSession();
      await ctx.reply(`✅ سرویس #${serviceId} به مدت ${days} روز تمدید شد.`);
    } else if (action === 'rename') {
      if (raw.length < 2) {
        await ctx.reply('❌ نام باید حداقل 2 کاراکتر باشد:', { reply_markup: cancelKeyboard() });
        return true;
      }
      updateServiceName(serviceId, raw);
      logAdminAction(ctx.dbUser.id, 'rename_service', 'service', serviceId, raw);
      ctx.clearSession();
      await ctx.reply(`✅ نام سرویس #${serviceId} به <b>${raw}</b> تغییر یافت.`, { parse_mode: 'HTML' });
    }
    await handleAdminServiceView(ctx, serviceId);
  } catch (err) {
    ctx.clearSession();
    await ctx.reply(`❌ خطا در ویرایش سرویس: ${err.message}`);
  }
  return true;
}

/**
 * Confirm deletion of a customer service
 */
async function handleAdminServiceDelete(ctx, serviceId) {
  const service = getServiceById(serviceId);
  if (!service) {
    await ctx.answerCallbackQuery('سرویس یافت نشد!');
    return;
  }

  await ctx.answerCallbackQuery().catch(() => {});
  await ctx.editMessageText(
    `🗑 <b>حذف سرویس #${serviceId}</b>\n\n` +
    `📝 نام: <b>${escapeHtml(service.client_name)}</b>\n` +
    `👤 کاربر: <b>${escapeHtml(service.first_name || service.telegram_id)}</b>\n\n` +
    `⚠️ با حذف سرویس، کلاینت از پنل X-UI و دیتابیس پاک می‌شود و غیرقابل برگشت است.`,
    {
      parse_mode: 'HTML',
      reply_markup: new InlineKeyboard()
        .text('✅ حذف کامل (پنل + دیتابیس)', `admin:service:confirm_delete:${serviceId}`)
        .row()
        .text('⚡ حذف فقط از دیتابیس', `admin:service:force_delete:${serviceId}`)
        .row()
        .text('❌ انصراف', `admin:service:${serviceId}`),
    }
  );
}

/**
 * Execute service deletion
 */
async function handleAdminServiceConfirmDelete(ctx, serviceId, skipPanel = false) {
  await ctx.answerCallbackQuery('در حال حذف...');

  try {
    const res = await deleteService(serviceId, { skipPanel });
    logAdminAction(ctx.dbUser.id, 'delete_service', 'service', serviceId, `skipPanel=${skipPanel}`);
    let msg = `✅ سرویس #${serviceId} با موفقیت حذف شد.`;
    if (res.panelErrors && res.panelErrors.length > 0) {
      msg += `\n⚠️ هشدار پنل: ${res.panelErrors.join(' | ')}`;
    }
    await ctx.editMessageText(msg, { parse_mode: 'HTML' });
    await handleAdminServicesList(ctx);
  } catch (err) {
    await ctx.reply(`❌ خطا در حذف سرویس: ${err.message}`);
  }
}

/**
 * Start manual service grant flow
 */
async function handleAdminManualServiceStart(ctx) {
  await ctx.answerCallbackQuery().catch(() => {});
  ctx.setSession({ state: 'admin:service:manual_user', data: {} });

  await ctx.editMessageText(
    `➕ <b>ساخت سرویس دستی (بدون پرداخت)</b>\n\n` +
    `آیدی عددی تلگرام کاربر را وارد کنید (یا برای خودتان دکمه زیر را بزنید):`,
    {
      parse_mode: 'HTML',
      reply_markup: new InlineKeyboard()
        .text('👤 ساخت برای خودم', 'admin:service:manual_self')
        .row()
        .text('❌ لغو', 'cancel'),
    }
  );
}

async function promptManualServiceProducts(ctx, targetUser) {
  const { getAllProducts } = require('../../../services/productService');
  const products = getAllProducts(true);

  if (products.length === 0) {
    ctx.clearSession();
    await ctx.reply('❌ هیچ محصولی تعریف نشده است.');
    return;
  }

  ctx.setSession({
    state: 'admin:service:manual_product',
    data: { targetUserId: targetUser.id, targetTelegramId: targetUser.telegram_id },
  });

  const kb = new InlineKeyboard();
  for (const p of products) {
    kb.text(`📦 ${p.name} (${p.traffic_gb}GB / ${p.duration_days}d)`, `admin:service:manual_prod:${p.id}`).row();
  }
  kb.text('❌ لغو', 'cancel');

  await ctx.reply(
    `👤 کاربر انتخاب‌شده: <b>${escapeHtml(targetUser.first_name || targetUser.username || targetUser.telegram_id)}</b>\n\nمحصول مورد نظر را انتخاب کنید:`,
    { parse_mode: 'HTML', reply_markup: kb }
  );
}

async function handleAdminManualServiceSelf(ctx) {
  await ctx.answerCallbackQuery().catch(() => {});
  await promptManualServiceProducts(ctx, ctx.dbUser);
}

async function handleAdminManualServiceUserInput(ctx) {
  const session = ctx.session;
  if (session.state !== 'admin:service:manual_user') return false;

  const tgId = parseInt(ctx.message.text?.trim(), 10);
  if (isNaN(tgId)) {
    await ctx.reply('❌ لطفاً یک آیدی عددی معتبر تلگرام وارد کنید:', { reply_markup: cancelKeyboard() });
    return true;
  }

  let user = getUserByTelegramId(tgId);
  if (!user) {
    const { findOrCreateUser } = require('../../../services/userService');
    user = findOrCreateUser({ id: tgId, first_name: `User ${tgId}` });
  }

  await promptManualServiceProducts(ctx, user);
  return true;
}

async function handleAdminManualServiceProduct(ctx, productId) {
  const session = ctx.session;
  if (session.state !== 'admin:service:manual_product') return;

  await ctx.answerCallbackQuery().catch(() => {});
  ctx.setSession({
    state: 'admin:service:manual_name',
    data: { ...session.data, productId },
  });

  await ctx.editMessageText(
    `📝 یک نام برای Config / سرویس وارد کنید:\n<i>مثال: VIP-Ali</i>`,
    { parse_mode: 'HTML', reply_markup: cancelKeyboard() }
  );
}

async function handleAdminManualServiceNameInput(ctx) {
  const session = ctx.session;
  if (session.state !== 'admin:service:manual_name') return false;

  const clientName = sanitizeClientName(ctx.message.text?.trim());
  if (!clientName || clientName.length < 2) {
    await ctx.reply('❌ نام معتبر نیست (حداقل 2 کاراکتر انگلیسی/عدد):', { reply_markup: cancelKeyboard() });
    return true;
  }

  const { targetUserId, targetTelegramId, productId } = session.data;
  ctx.clearSession();

  const waitMsg = await ctx.reply('⏳ در حال ساخت سرویس روی پنل...');
  try {
    const prov = await createManualService({ userId: targetUserId, productId, clientName });
    logAdminAction(ctx.dbUser.id, 'manual_service', 'service', prov.service?.id, `For user ${targetTelegramId}`);

    if (prov.allSuccess) {
      const { sendServiceToUser } = require('../user/serviceHandler');
      await ctx.api.editMessageText(
        ctx.chat.id,
        waitMsg.message_id,
        `✅ سرویس دستی <b>#${prov.service.id}</b> با موفقیت ساخته شد و برای کاربر ارسال شد.`,
        { parse_mode: 'HTML' }
      );
      await sendServiceToUser(ctx.api, prov.service, targetTelegramId).catch(() => {});
    } else {
      await ctx.api.editMessageText(
        ctx.chat.id,
        waitMsg.message_id,
        `⚠️ ساخت سرویس بخشی/کاملاً ناموفق بود. از بخش سفارش‌ها بررسی کنید.`
      );
    }
  } catch (err) {
    await ctx.api.editMessageText(
      ctx.chat.id,
      waitMsg.message_id,
      `❌ خطا در ساخت سرویس: ${err.message}`
    );
  }
  return true;
}

/**
 * Show all synced inbounds across panels (admin)
 */
async function handleAdminAllInbounds(ctx) {
  const panelService = require('../../../services/panelService');
  const panels = panelService.getAllPanels();

  let text = `📡 <b>Inboundهای همه پنل‌ها</b>\n\n`;
  if (panels.length === 0) {
    text += 'هیچ پنلی تعریف نشده است.';
  } else {
    for (const p of panels) {
      const inbounds = panelService.getInboundsByPanelId(p.id);
      text += `🖥 <b>${p.name}</b> (${inbounds.length} Inbound)\n`;
      for (const ib of inbounds) {
        const icon = ib.status === 'active' ? '🟢' : '🔴';
        text += `  ${icon} ${ib.name} - ${ib.protocol}:${ib.port}\n`;
      }
      text += '\n';
    }
  }

  await ctx.editMessageText(text, {
    parse_mode: 'HTML',
    reply_markup: new InlineKeyboard()
      .text('🖥 مدیریت پنل‌ها', 'admin:panels')
      .row()
      .text('🔙 بازگشت', 'admin:back'),
  });
}

module.exports = {
  handleUsersList,
  handleUserView,
  handleBanUser,
  handleUnbanUser,
  handleUserServices,
  handleAdminServicesList,
  handleAdminServiceView,
  handleAdminServiceToggle,
  handleAdminServiceResetTraffic,
  handleAdminServiceEditPrompt,
  handleAdminServiceEditInput,
  handleAdminServiceDelete,
  handleAdminServiceConfirmDelete,
  handleAdminManualServiceStart,
  handleAdminManualServiceSelf,
  handleAdminManualServiceUserInput,
  handleAdminManualServiceProduct,
  handleAdminManualServiceNameInput,
  handleAdminAllInbounds,
  handleStats,
  handleSettings,
  handleLogs,
  handleBroadcast,
  handleBroadcastMessage,
  handleBroadcastConfirm,
  handleAdminMessageUser,
  handleAdminMessageUserInput,
  handleSupportReplyStart,
  handleSupportReplyInput,
  handleSettingChange,
  handleSettingChangeInput,
};
