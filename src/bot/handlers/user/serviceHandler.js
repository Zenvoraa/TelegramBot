'use strict';

const { getUserServices, getServiceById, addTrafficToService, renewService, getServiceTrafficStats } = require('../../../services/serviceService');
const { getServiceSubscriptionUrl, resolveServiceSubscriptionUrl, generateSubscriptionContent } = require('../../../services/subscriptionService');
const { generateConfigQR, generateSubscriptionQR } = require('../../../services/qrService');
const { getAllProducts } = require('../../../services/productService');
const { createOrder } = require('../../../services/orderService');
const { createPayment } = require('../../../services/paymentService');
const { getPaymentCardInfo } = require('../../../services/settingsService');
const { formatBytes, formatDate, daysRemaining, formatPrice, escapeHtml } = require('../../../utils/helpers');
const {
  userServicesKeyboard,
  serviceActionsKeyboard,
  serviceConfigsKeyboard,
  serviceConfigDetailKeyboard,
  productsListKeyboard,
  cancelKeyboard,
  mainMenuKeyboard,
  adminMainMenuKeyboard,
} = require('../../keyboards');
const { InlineKeyboard, InputFile } = require('grammy');
const logger = require('../../../utils/logger');

/**
 * Show user's services list
 */
async function handleMyServices(ctx) {
  const user = ctx.dbUser;
  const services = getUserServices(user.id);

  if (ctx.callbackQuery) {
    await ctx.answerCallbackQuery().catch(() => {});
  }

  if (services.length === 0) {
    const menu = ctx.isAdmin ? adminMainMenuKeyboard : mainMenuKeyboard;
    await ctx.reply(
      '📦 <b>سرویس‌های من</b>\n\nهنوز سرویسی خریداری نکرده‌اید.\n\nبرای خرید از منو گزینه 🛒 خرید سرویس را انتخاب کنید.',
      { parse_mode: 'HTML', reply_markup: menu }
    );
    return;
  }

  const text = `📦 <b>سرویس‌های من (${services.length})</b>\n\nیک سرویس را برای مشاهده جزئیات انتخاب کنید:`;
  if (ctx.callbackQuery) {
    try {
      await ctx.editMessageText(text, {
        parse_mode: 'HTML',
        reply_markup: userServicesKeyboard(services),
      });
      return;
    } catch {
      // Fallback to reply if message cannot be edited
    }
  }
  await ctx.reply(text, {
    parse_mode: 'HTML',
    reply_markup: userServicesKeyboard(services),
  });
}

/**
 * Show service details
 */
async function handleServiceView(ctx, serviceId) {
  const service = getServiceById(serviceId);

  if (!service || service.user_id !== ctx.dbUser.id) {
    await ctx.answerCallbackQuery('سرویس یافت نشد!');
    return;
  }

  await ctx.answerCallbackQuery().catch(() => {});

  const days = daysRemaining(service.expires_at);
  const statusIcon = service.status === 'active' ? '🟢' : '🔴';
  const statusText = service.status === 'active' ? 'فعال' : 'غیرفعال';

  const successClients = service.clients.filter((c) => c.provisioning_status === 'success');
  const failedClients = service.clients.filter((c) => c.provisioning_status === 'failed');

  let text = `📦 <b>${escapeHtml(service.client_name)}</b>\n\n`;
  text += `${statusIcon} وضعیت: <b>${statusText}</b>\n`;
  text += `💾 حجم: <b>${service.traffic_gb} GB</b>\n`;
  text += `⏱ مدت: <b>${service.duration_days} روز</b>\n`;
  text += `📅 انقضا: <b>${formatDate(service.expires_at)}</b>\n`;
  text += `⏰ باقی‌مانده: <b>${days} روز</b>\n`;
  text += `🔗 تعداد Config: <b>${successClients.length}</b>\n`;

  if (failedClients.length > 0) {
    text += `⚠️ Config ناموفق: <b>${failedClients.length}</b>\n`;
  }

  await ctx.editMessageText(text, {
    parse_mode: 'HTML',
    reply_markup: serviceActionsKeyboard(serviceId),
  });
}

/**
 * Show service configs list
 */
async function handleServiceConfigs(ctx, serviceId) {
  const service = getServiceById(serviceId);

  if (!service || service.user_id !== ctx.dbUser.id) {
    await ctx.answerCallbackQuery('سرویس یافت نشد!');
    return;
  }

  const successClients = service.clients.filter((c) => c.provisioning_status === 'success' && c.config_link);

  if (successClients.length === 0) {
    await ctx.answerCallbackQuery('هیچ Config فعالی وجود ندارد.');
    return;
  }

  await ctx.answerCallbackQuery().catch(() => {});

  let text = `📋 <b>Config‌های سرویس ${escapeHtml(service.client_name)}</b>\n\n`;
  text += `تعداد Config: <b>${successClients.length}</b>\n\nیک Config را برای مشاهده جزئیات انتخاب کنید:`;

  await ctx.editMessageText(text, {
    parse_mode: 'HTML',
    reply_markup: serviceConfigsKeyboard(successClients, serviceId),
  });
}

/**
 * Show single config detail
 */
async function handleConfigDetail(ctx, clientId) {
  const db = require('../../../database/database').getDatabase();
  const client = db.prepare(`
    SELECT sc.*, xi.name as inbound_name, xi.protocol,
           s.client_name, s.id as service_id, s.user_id
    FROM service_clients sc
    JOIN xui_inbounds xi ON xi.id = sc.xui_inbound_id
    JOIN services s ON s.id = sc.service_id
    WHERE sc.id = ?
  `).get(clientId);

  if (!client || client.user_id !== ctx.dbUser.id) {
    await ctx.answerCallbackQuery('Config یافت نشد!');
    return;
  }

  await ctx.answerCallbackQuery().catch(() => {});

  const { getProtocolIcon } = require('../../keyboards');
  const icon = getProtocolIcon(client.protocol);

  let text = `${icon} <b>${escapeHtml(client.inbound_name)}</b>\n\n`;
  text += `🔒 پروتکل: <b>${client.protocol}</b>\n`;
  text += `📧 Email: <code>${escapeHtml(client.xui_client_email)}</code>\n\n`;

  if (client.config_link) {
    text += `📋 <b>Config Link:</b>\n<code>${escapeHtml(client.config_link)}</code>`;
  } else {
    text += `⚠️ Config Link در دسترس نیست.`;
  }

  await ctx.editMessageText(text, {
    parse_mode: 'HTML',
    reply_markup: serviceConfigDetailKeyboard(clientId, client.service_id),
  });
}

/**
 * Send raw config string in a dedicated message for easy copy
 */
async function handleCopyConfig(ctx, clientId) {
  const db = require('../../../database/database').getDatabase();
  const client = db.prepare(`
    SELECT sc.*, s.user_id, xi.name as inbound_name
    FROM service_clients sc
    JOIN services s ON s.id = sc.service_id
    JOIN xui_inbounds xi ON xi.id = sc.xui_inbound_id
    WHERE sc.id = ?
  `).get(clientId);

  if (!client || client.user_id !== ctx.dbUser.id || !client.config_link) {
    await ctx.answerCallbackQuery('Config یافت نشد!');
    return;
  }

  await ctx.answerCallbackQuery('لینک ارسال شد.');
  await ctx.reply(`<code>${escapeHtml(client.config_link)}</code>`, { parse_mode: 'HTML' });
}

/**
 * Send config QR
 */
async function handleConfigQR(ctx, clientId) {
  const db = require('../../../database/database').getDatabase();
  const client = db.prepare(`
    SELECT sc.*, s.user_id, xi.name as inbound_name
    FROM service_clients sc
    JOIN services s ON s.id = sc.service_id
    JOIN xui_inbounds xi ON xi.id = sc.xui_inbound_id
    WHERE sc.id = ?
  `).get(clientId);

  if (!client || client.user_id !== ctx.dbUser.id || !client.config_link) {
    await ctx.answerCallbackQuery('Config یافت نشد!');
    return;
  }

  await ctx.answerCallbackQuery('در حال ساخت QR...');

  try {
    const qrBuffer = await generateConfigQR(client.config_link);
    await ctx.replyWithPhoto(
      new InputFile(qrBuffer, 'config-qr.png'),
      {
        caption: `📱 <b>QR Code</b>\n${client.inbound_name}`,
        parse_mode: 'HTML',
      }
    );
  } catch (err) {
    logger.error('QR generation error:', err);
    await ctx.reply('❌ خطا در ساخت QR Code.');
  }
}

/**
 * Show subscription link
 */
async function handleServiceSubscription(ctx, serviceId) {
  const service = getServiceById(serviceId);

  if (!service || service.user_id !== ctx.dbUser.id) {
    await ctx.answerCallbackQuery('سرویس یافت نشد!');
    return;
  }

  await ctx.answerCallbackQuery().catch(() => {});

  const subUrl = await resolveServiceSubscriptionUrl(service);
  if (!subUrl) {
    await ctx.editMessageText(
      `⚠️ <b>لینک Subscription در دسترس نیست.</b>\n\n` +
      `آدرس Subscription از تنظیمات پنل X-UI دریافت نشد. کانفیگ‌های سرویس همچنان از بخش کانفیگ‌ها قابل دریافت هستند. ` +
      `آدرس ساب را در تنظیمات پنل X-UI فعال کنید و سپس اتصال پنل را دوباره بررسی کنید.`,
      { parse_mode: 'HTML', reply_markup: new InlineKeyboard().text('🔙 بازگشت', `service:view:${serviceId}`) }
    );
    return;
  }

  const text = `🔗 <b>لینک Subscription</b>\n\n` +
    `<code>${escapeHtml(subUrl)}</code>\n\n` +
    `این لینک را در اپ V2Ray/Hiddify/NekoRay وارد کنید.\n` +
    `تمام Config‌های سرویس شما در این لینک گنجانده شده‌اند.`;

  await ctx.editMessageText(text, {
    parse_mode: 'HTML',
    reply_markup: new InlineKeyboard()
      .text('📱 QR لینک Subscription', `service:subqr:${serviceId}`)
      .row()
      .text('🔙 بازگشت', `service:view:${serviceId}`),
  });
}

/**
 * Show QR for subscription
 */
async function handleServiceSubQR(ctx, serviceId) {
  const service = getServiceById(serviceId);
  if (!service || service.user_id !== ctx.dbUser.id) {
    await ctx.answerCallbackQuery('سرویس یافت نشد!');
    return;
  }

  await ctx.answerCallbackQuery('در حال ساخت QR...');

  const subUrl = await resolveServiceSubscriptionUrl(service);
  if (!subUrl) {
    await ctx.reply('⚠️ لینک Subscription در تنظیمات پنل X-UI موجود نیست.');
    return;
  }

  try {
    const qrBuffer = await generateSubscriptionQR(subUrl);
    await ctx.replyWithPhoto(
      new InputFile(qrBuffer, 'subscription-qr.png'),
      {
        caption: `📱 <b>QR لینک Subscription</b>\n${escapeHtml(service.client_name)}`,
        parse_mode: 'HTML',
      }
    );
  } catch (err) {
    logger.error('Subscription QR error:', err);
    await ctx.reply('❌ خطا در ساخت QR Code.');
  }
}

/**
 * Show QR codes for all configs
 */
async function handleAllQRCodes(ctx, serviceId) {
  const service = getServiceById(serviceId);
  if (!service || service.user_id !== ctx.dbUser.id) {
    await ctx.answerCallbackQuery('سرویس یافت نشد!');
    return;
  }

  const successClients = service.clients.filter((c) => c.provisioning_status === 'success' && c.config_link);

  if (successClients.length === 0) {
    await ctx.answerCallbackQuery('هیچ Config فعالی وجود ندارد.');
    return;
  }

  await ctx.answerCallbackQuery(`در حال ساخت ${successClients.length} QR Code...`);

  for (let i = 0; i < successClients.length; i++) {
    const client = successClients[i];
    try {
      const qrBuffer = await generateConfigQR(client.config_link);
      await ctx.replyWithPhoto(
        new InputFile(qrBuffer, `config-${i + 1}-qr.png`),
        {
          caption: `📱 <b>QR Code ${i + 1}/${successClients.length}</b>\n${client.inbound_name || client.protocol}`,
          parse_mode: 'HTML',
        }
      );
    } catch (err) {
      logger.error(`QR error for client ${client.id}:`, err.message);
    }
  }

  // Also send subscription QR
  const subUrl = await resolveServiceSubscriptionUrl(service);
  if (!subUrl) return;
  try {
    const subQrBuffer = await generateSubscriptionQR(subUrl);
    await ctx.replyWithPhoto(
      new InputFile(subQrBuffer, 'subscription-qr.png'),
      {
        caption: `🔗 <b>QR لینک Subscription</b>\n(تمام Config‌ها)`,
        parse_mode: 'HTML',
      }
    );
  } catch (err) {
    logger.warn('Subscription QR error:', err.message);
  }
}

/**
 * Show add traffic options
 */
async function handleAddTraffic(ctx, serviceId) {
  await ctx.answerCallbackQuery().catch(() => {});
  await ctx.editMessageText(
    `➕ <b>افزایش حجم</b>\n\nچه مقدار حجم می‌خواهید اضافه کنید؟\n\nبرای افزایش حجم، یک سفارش جدید ثبت کنید یا با پشتیبانی تماس بگیرید.`,
    {
      parse_mode: 'HTML',
      reply_markup: new InlineKeyboard()
        .text('🔙 بازگشت', `service:view:${serviceId}`),
    }
  );
}

/**
 * Show renew options (select product with same duration)
 */
async function handleRenewService(ctx, serviceId) {
  await ctx.answerCallbackQuery().catch(() => {});
  await ctx.editMessageText(
    `🔄 <b>تمدید سرویس</b>\n\nبرای تمدید سرویس می‌توانید از منوی اصلی یک سفارش جدید ثبت کنید یا با پشتیبانی هماهنگ کنید:`,
    {
      parse_mode: 'HTML',
      reply_markup: new InlineKeyboard()
        .text('🔙 بازگشت', `service:view:${serviceId}`),
    }
  );
}

/**
 * Show service traffic status
 */
async function handleServiceStatus(ctx, serviceId) {
  const service = getServiceById(serviceId);
  if (!service || service.user_id !== ctx.dbUser.id) {
    await ctx.answerCallbackQuery('سرویس یافت نشد!');
    return;
  }

  await ctx.answerCallbackQuery('در حال دریافت اطلاعات...');

  let text = `📊 <b>وضعیت سرویس</b>\n\n`;
  text += `📝 نام: <b>${escapeHtml(service.client_name)}</b>\n`;
  text += `📦 محصول: <b>${escapeHtml(service.product_name)}</b>\n\n`;

  try {
    const stats = await getServiceTrafficStats(serviceId);
    if (stats) {
      text += `📥 دانلود: <b>${formatBytes(stats.totalDown)}</b>\n`;
      text += `📤 آپلود: <b>${formatBytes(stats.totalUp)}</b>\n`;
      text += `📊 کل مصرف: <b>${formatBytes(stats.totalUsed)}</b>\n`;
      text += `💾 کل حجم: <b>${service.traffic_gb} GB</b>\n`;

      const usedGB = stats.totalUsed / (1024 * 1024 * 1024);
      const percent = Math.min(Math.round((usedGB / service.traffic_gb) * 100), 100);
      text += `\n📈 درصد مصرف: <b>${percent}%</b>\n`;

      // Progress bar
      const filledBars = Math.round(percent / 10);
      const bar = '█'.repeat(filledBars) + '░'.repeat(10 - filledBars);
      text += `<code>[${bar}]</code>\n`;
    } else {
      text += `اطلاعات مصرف در دسترس نیست.\n`;
    }
  } catch (err) {
    text += `⚠️ خطا در دریافت آمار مصرف.\n`;
  }

  text += `\n📅 انقضا: <b>${formatDate(service.expires_at)}</b>\n`;
  text += `⏰ باقی‌مانده: <b>${daysRemaining(service.expires_at)} روز</b>`;

  await ctx.reply(text, {
    parse_mode: 'HTML',
    reply_markup: new InlineKeyboard().text('🔙 بازگشت', `service:view:${serviceId}`),
  });
}

/**
 * Send all service info (configs, subscription, QR) to user after provisioning
 */
async function sendServiceToUser(ctx, service, telegramId) {
  const api = ctx.api || ctx;

  const subUrl = await resolveServiceSubscriptionUrl(service);
  const successClients = service.clients.filter((c) => c.provisioning_status === 'success');

  let text = `🎉 <b>سرویس شما فعال شد!</b>\n\n`;
  text += `📝 نام: <b>${escapeHtml(service.client_name)}</b>\n`;
  text += `💾 حجم: <b>${service.traffic_gb} GB</b>\n`;
  text += `⏱ مدت: <b>${service.duration_days} روز</b>\n`;
  text += `📅 انقضا: <b>${formatDate(service.expires_at)}</b>\n`;
  text += `🔗 تعداد Config: <b>${successClients.length}</b>\n\n`;

  // Send configs
  for (let i = 0; i < successClients.length; i++) {
    const client = successClients[i];
    if (client.config_link) {
      text += `📋 <b>Config ${i + 1} - ${escapeHtml(client.inbound_name || client.protocol)}:</b>\n`;
      text += `<code>${escapeHtml(client.config_link)}</code>\n\n`;
    }
  }

  if (subUrl) {
    text += `🔗 <b>لینک Subscription (همه Config‌ها):</b>\n<code>${escapeHtml(subUrl)}</code>\n\n`;
  } else {
    text += `⚠️ لینک Subscription از تنظیمات پنل X-UI دریافت نشد؛ کانفیگ‌ها جداگانه ارسال شده‌اند.\n\n`;
  }
  text += `برای دریافت QR Code به بخش سرویس‌های من مراجعه کنید.`;

  try {
    await api.sendMessage(telegramId, text, {
      parse_mode: 'HTML',
    });

    // Send QR codes for each config
    for (let i = 0; i < successClients.length; i++) {
      const client = successClients[i];
      if (client.config_link) {
        try {
          const qrBuffer = await generateConfigQR(client.config_link);
          await api.sendPhoto(telegramId, new InputFile(qrBuffer, `config-${i + 1}-qr.png`), {
            caption: `📱 QR Code ${i + 1}: ${client.inbound_name || client.protocol}`,
          });
        } catch (err) {
          logger.warn(`QR error for client ${i + 1}:`, err.message);
        }
      }
    }

    // Send subscription QR only when an X-UI subscription URL is configured.
    if (subUrl) try {
      const subQrBuffer = await generateSubscriptionQR(subUrl);
      await api.sendPhoto(telegramId, new InputFile(subQrBuffer, 'subscription-qr.png'), {
        caption: `🔗 QR لینک Subscription (همه Config‌ها)`,
      });
    } catch (err) {
      logger.warn('Subscription QR send error:', err.message);
    }
  } catch (err) {
    logger.error(`Failed to send service to user ${telegramId}:`, err.message);
  }
}

module.exports = {
  handleMyServices,
  handleServiceView,
  handleServiceConfigs,
  handleConfigDetail,
  handleCopyConfig,
  handleConfigQR,
  handleServiceSubscription,
  handleServiceSubQR,
  handleAllQRCodes,
  handleAddTraffic,
  handleRenewService,
  handleServiceStatus,
  sendServiceToUser,
};
