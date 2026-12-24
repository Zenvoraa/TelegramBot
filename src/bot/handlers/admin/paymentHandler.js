'use strict';

const { getPendingPayments, getPaymentById, approvePayment, rejectPayment, getPaymentByOrderId, getPaymentStats } = require('../../../services/paymentService');
const { updateOrderStatus, getOrderById, getAllOrders, getOrdersByStatus } = require('../../../services/orderService');
const { provisionService, retryFailedClients, getServiceByOrderId, getServiceById, addTrafficToService } = require('../../../services/serviceService');
const { releaseProductStock } = require('../../../services/productService');
const { notifyPaymentApproved, notifyPaymentRejected, notifyServiceActivated, notifyAdminProvisioningError } = require('../../../services/notificationService');
const { sendServiceToUser } = require('../user/serviceHandler');
const { pendingPaymentsKeyboard, paymentActionsKeyboard, orderActionsKeyboard, ordersListKeyboard } = require('../../keyboards');
const { InlineKeyboard } = require('grammy');
const { formatPrice, formatDateTime, escapeHtml, daysRemaining } = require('../../../utils/helpers');
const logger = require('../../../utils/logger');

/**
 * Show pending payments
 */
async function handlePaymentsList(ctx) {
  const payments = getPendingPayments(20);

  if (payments.length === 0) {
    await ctx.editMessageText(
      '💳 <b>پرداخت‌ها</b>\n\n✅ هیچ پرداخت در انتظار بررسی وجود ندارد.',
      {
        parse_mode: 'HTML',
        reply_markup: new InlineKeyboard().text('🔙 بازگشت', 'admin:back'),
      }
    );
    return;
  }

  await ctx.editMessageText(
    `💳 <b>پرداخت‌های در انتظار (${payments.length})</b>`,
    {
      parse_mode: 'HTML',
      reply_markup: pendingPaymentsKeyboard(payments),
    }
  );
}

/**
 * View payment details
 */
async function handlePaymentView(ctx, paymentId) {
  const payment = getPaymentById(paymentId);
  if (!payment) {
    await ctx.answerCallbackQuery('پرداخت یافت نشد!');
    return;
  }

  await ctx.answerCallbackQuery();
  const text = buildPaymentText(payment);

  await ctx.editMessageText(text, {
    parse_mode: 'HTML',
    reply_markup: new InlineKeyboard()
      .text('✅ تأیید', `admin:payment:approve:${paymentId}`)
      .text('❌ رد', `admin:payment:reject:${paymentId}`)
      .row()
      .text('🔙 بازگشت', 'admin:payments'),
  });

  // If has receipt, forward it
  if (payment.receipt_file_id) {
    await ctx.replyWithPhoto(payment.receipt_file_id, {
      caption: `رسید پرداخت - سفارش #${payment.order_id}`,
    });
  }
}

function buildPaymentText(payment) {
  return `💳 <b>جزئیات پرداخت</b>\n\n` +
    `📋 سفارش: <b>#${payment.order_id}</b>\n` +
    `👤 کاربر: <b>${escapeHtml(payment.first_name || '---')}</b>\n` +
    (payment.username ? `🔖 یوزرنیم: @${escapeHtml(payment.username)}\n` : '') +
    `📦 محصول: <b>${escapeHtml(payment.product_name)}</b>\n` +
    `💰 مبلغ: <b>${formatPrice(payment.amount)}</b>\n` +
    `🕐 ارسال: <b>${payment.submitted_at ? formatDateTime(payment.submitted_at) : '---'}</b>\n` +
    `📊 وضعیت: <b>${payment.status}</b>`;
}

/**
 * Approve payment by payment ID
 */
async function handleApprovePayment(ctx, paymentId) {
  const payment = getPaymentById(paymentId);
  if (!payment) {
    await ctx.answerCallbackQuery('پرداخت یافت نشد!');
    return;
  }

  await processApproval(ctx, payment);
}

/**
 * Approve payment by order ID (from forwarded receipt)
 */
async function handleApprovePaymentByOrder(ctx, orderId) {
  const payment = getPaymentByOrderId(orderId);
  if (!payment) {
    await ctx.answerCallbackQuery('پرداخت یافت نشد!');
    return;
  }

  // Check not already approved
  if (payment.status === 'approved') {
    await ctx.answerCallbackQuery('این پرداخت قبلاً تأیید شده است!', { show_alert: true });
    return;
  }

  await processApproval(ctx, payment);
}

/**
 * Core approval processing
 */
async function processApproval(ctx, payment) {
  await ctx.answerCallbackQuery('در حال پردازش...');

  const orderId = payment.order_id;

  // Check duplicate approval
  const order = getOrderById(orderId);
  if (!order) {
    await ctx.reply('❌ سفارش یافت نشد.');
    return;
  }

  if (['completed', 'provisioning'].includes(order.status)) {
    await ctx.reply(`⚠️ سفارش #${orderId} قبلاً پردازش شده است (وضعیت: ${order.status}).`);
    return;
  }

  let addonCheck = null;
  try { addonCheck = order.notes ? JSON.parse(order.notes) : null; } catch {}
  if (addonCheck && addonCheck.type === 'traffic_addon') {
    const targetService = getServiceById(addonCheck.serviceId);
    if (!targetService || targetService.status !== 'active' || daysRemaining(targetService.expires_at) <= 0) {
      await ctx.answerCallbackQuery('سرویس منقضی شده؛ پرداخت حجم اضافه را تأیید نکنید.', { show_alert: true }).catch(() => {});
      await ctx.reply(`⛔ سفارش افزایش حجم #${orderId} قابل تأیید نیست؛ اعتبار زمانی سرویس #${addonCheck.serviceId} تمام شده است. لطفاً وضعیت پرداخت مشتری را بررسی و برای بازپرداخت یا خرید پلن جدید با او هماهنگ کنید.`);
      if (order.telegram_id || payment.telegram_id) {
        await ctx.api.sendMessage(order.telegram_id || payment.telegram_id, '⏰ اعتبار زمانی سرویس شما پیش از تأیید سفارش افزایش حجم تمام شده است. امکان افزودن حجم به این سرویس وجود ندارد. لطفاً برای هماهنگی پرداخت یا خرید پلن جدید با پشتیبانی تماس بگیرید.').catch(() => {});
      }
      return;
    }
  }

  // Approve payment
  approvePayment(payment.id, ctx.dbUser.id, null);

  // Update order to paid
  updateOrderStatus(orderId, 'paid');

  await ctx.reply(`✅ پرداخت سفارش #${orderId} تأیید شد. در حال ساخت سرویس...`);

  // Notify user
  await notifyPaymentApproved(order.telegram_id || payment.telegram_id, orderId, payment.amount).catch(() => {});

  // Traffic add-on orders update the existing X-UI clients; they must never provision a new service.
  let addon = null;
  try { addon = order.notes ? JSON.parse(order.notes) : null; } catch {}
  if (addon && addon.type === 'traffic_addon') {
    try {
      await addTrafficToService(addon.serviceId, addon.additionalGB, orderId);
      await ctx.reply(`✅ حجم اضافه سفارش #${orderId} با موفقیت به سرویس #${addon.serviceId} افزوده شد.`);
      await ctx.api.sendMessage(order.telegram_id || payment.telegram_id,
        `🎉 <b>افزایش حجم با موفقیت انجام شد!</b>\n\n➕ حجم اضافه‌شده: <b>${addon.additionalGB} GB</b>\n💾 حجم جدید سرویس: <b>به‌روزرسانی شد</b>\n📋 شماره سفارش: <b>#${orderId}</b>`,
        { parse_mode: 'HTML' }
      );
    } catch (err) {
      logger.error(`Traffic add-on failed for order ${orderId}:`, err);
      await ctx.reply(`❌ پرداخت تأیید شد اما افزایش حجم انجام نشد: ${err.message}\nپس از رفع مشکل پنل، همین سفارش را دوباره بررسی کنید.`);
      await notifyAdminProvisioningError(orderId, err.message).catch(() => {});
    }
    return;
  }

  // Provision service
  try {
    const result = await provisionService(orderId);

    if (result.allSuccess) {
      await ctx.reply(`✅ سرویس برای سفارش #${orderId} با موفقیت ساخته شد.`);

      // Notify user with service details
      await notifyServiceActivated(order.telegram_id || payment.telegram_id, result.service).catch(() => {});

      // Send full service details to user
      await sendServiceToUser(ctx.api, result.service, order.telegram_id || payment.telegram_id).catch(() => {});
    } else if (result.anySuccess) {
      await ctx.reply(
        `⚠️ سرویس سفارش #${orderId} بخشی فعال شد.\n\n` +
        `موفق: ${result.results.filter(r => r.status === 'success').length}\n` +
        `ناموفق: ${result.results.filter(r => r.status === 'failed').length}\n\n` +
        `برای Retry می‌توانید از پنل مدیریت سرویس‌ها استفاده کنید.`
      );
    } else {
      await ctx.reply(`❌ ساخت سرویس برای سفارش #${orderId} کاملاً ناموفق بود. نیاز به بررسی دارد.`);
      await notifyAdminProvisioningError(orderId, 'All clients failed').catch(() => {});
    }
  } catch (err) {
    logger.error(`Provisioning failed for order ${orderId}:`, err);
    await ctx.reply(`❌ خطا در ساخت سرویس: ${err.message}`);
    await notifyAdminProvisioningError(orderId, err.message).catch(() => {});
  }
}

/**
 * Reject payment by payment ID
 */
async function handleRejectPayment(ctx, paymentId) {
  if (ctx.callbackQuery) {
    await ctx.answerCallbackQuery().catch(() => {});
  }

  ctx.setSession({
    state: 'admin:payment:rejecting',
    data: { paymentId },
  });

  await ctx.reply(
    `❌ <b>رد پرداخت</b>\n\nدلیل رد را وارد کنید (یا /skip برای بدون دلیل):`,
    {
      parse_mode: 'HTML',
      reply_markup: new InlineKeyboard().text('⏭ بدون دلیل', `admin:payment:reject_confirm:${paymentId}`),
    }
  );
}

/**
 * Reject payment by order ID
 */
async function handleRejectPaymentByOrder(ctx, orderId) {
  const payment = getPaymentByOrderId(orderId);
  if (!payment) {
    await ctx.answerCallbackQuery('پرداخت یافت نشد!');
    return;
  }

  await handleRejectPayment(ctx, payment.id);
}

/**
 * Confirm reject with reason
 */
async function handleRejectConfirm(ctx, paymentId, reason) {
  if (ctx.callbackQuery) {
    await ctx.answerCallbackQuery().catch(() => {});
  }

  const payment = getPaymentById(paymentId);
  if (!payment) return;

  rejectPayment(paymentId, ctx.dbUser.id, reason || null);
  updateOrderStatus(payment.order_id, 'rejected', reason);

  ctx.clearSession();

  await ctx.reply(`✅ پرداخت سفارش #${payment.order_id} رد شد.`);

  // Notify user and release reserved stock if receipt was submitted
  const order = getOrderById(payment.order_id);
  if (order) {
    if (payment.status === 'submitted') {
      releaseProductStock(order.product_id);
    }
    await notifyPaymentRejected(order.telegram_id, payment.order_id, reason).catch(() => {});
  }
}

/**
 * Retry failed provisioning
 */
async function handleRetryProvisioning(ctx, orderId) {
  await ctx.answerCallbackQuery('در حال Retry...');

  try {
    const order = getOrderById(orderId);
    let addon = null;
    try { addon = order?.notes ? JSON.parse(order.notes) : null; } catch {}
    if (addon && addon.type === 'traffic_addon') {
      await addTrafficToService(addon.serviceId, addon.additionalGB, orderId);
      await ctx.reply(`✅ حجم اضافه سفارش #${orderId} با موفقیت اعمال شد.`);
      if (order?.telegram_id) await ctx.api.sendMessage(order.telegram_id, `🎉 افزایش حجم ${addon.additionalGB} گیگابایتی سرویس شما انجام شد.`);
      return;
    }
    const existingService = getServiceByOrderId(orderId);
    const result = existingService
      ? await retryFailedClients(existingService.id)
      : await provisionService(orderId);

    if (result.allSuccess) {
      await ctx.reply(`✅ Retry موفق. سرویس کامل شد.`);
      if (result.service) {
        const order = getOrderById(orderId);
        const telegramId = order?.telegram_id || result.service.telegram_id;
        if (telegramId) {
          await notifyServiceActivated(telegramId, result.service).catch(() => {});
          await sendServiceToUser(ctx.api, result.service, telegramId).catch(() => {});
        }
      }
    } else if (result.anySuccess) {
      await ctx.reply(`⚠️ Retry بخشی موفق بود.`);
    } else {
      await ctx.reply(`❌ Retry ناموفق بود. تنظیمات پنل را بررسی کنید.`);
    }
  } catch (err) {
    await ctx.reply(`❌ خطا در Retry: ${err.message}`);
  }
}

/**
 * Show all orders (admin)
 */
async function handleOrdersList(ctx) {
  const orders = getAllOrders(20);

  if (orders.length === 0) {
    await ctx.editMessageText('🛒 <b>سفارش‌ها</b>\n\nهیچ سفارشی وجود ندارد.', {
      parse_mode: 'HTML',
      reply_markup: new InlineKeyboard().text('🔙 بازگشت', 'admin:back'),
    });
    return;
  }

  await ctx.editMessageText(`🛒 <b>سفارش‌ها (${orders.length})</b>`, {
    parse_mode: 'HTML',
    reply_markup: ordersListKeyboard(orders),
  });
}

/**
 * View order details (admin)
 */
async function handleOrderView(ctx, orderId) {
  const order = getOrderById(orderId);
  if (!order) {
    await ctx.answerCallbackQuery('سفارش یافت نشد!');
    return;
  }

  await ctx.answerCallbackQuery().catch(() => {});
  const service = getServiceByOrderId(orderId);

  let text = `📋 <b>سفارش #${orderId}</b>\n\n`;
  text += `👤 کاربر: <b>${escapeHtml(order.first_name || '---')}</b>\n`;
  text += `📦 محصول: <b>${escapeHtml(order.product_name)}</b>\n`;
  text += `📝 نام Config: <b>${escapeHtml(order.client_name)}</b>\n`;
  text += `💰 قیمت نهایی: <b>${formatPrice(order.final_price)}</b>\n`;
  text += `📊 وضعیت: <b>${order.status}</b>\n`;
  text += `📅 تاریخ: <b>${formatDateTime(order.created_at)}</b>\n`;

  if (service) {
    const failedClients = service.clients.filter(c => c.provisioning_status === 'failed');
    text += `\n🔗 سرویس #${service.id}\n`;
    if (failedClients.length > 0) {
      text += `⚠️ ${failedClients.length} Client ناموفق\n`;
    }
  }

  await ctx.editMessageText(text, {
    parse_mode: 'HTML',
    reply_markup: orderActionsKeyboard(orderId, order.status, service?.id),
  });
}

/**
 * Show payment stats
 */
async function handlePaymentStats(ctx) {
  const stats = getPaymentStats();

  const text = `📊 <b>آمار پرداخت‌ها</b>\n\n` +
    `💰 مجموع درآمد تأیید شده: <b>${formatPrice(stats.total_approved_amount || 0)}</b>\n` +
    `✅ تأییدشده: <b>${stats.approved_count}</b>\n` +
    `❌ ردشده: <b>${stats.rejected_count}</b>\n` +
    `⏳ در انتظار: <b>${stats.pending_count}</b>\n` +
    `📊 کل: <b>${stats.total}</b>`;

  await ctx.reply(text, { parse_mode: 'HTML' });
}

module.exports = {
  handlePaymentsList,
  handlePaymentView,
  handleApprovePayment,
  handleApprovePaymentByOrder,
  handleRejectPayment,
  handleRejectPaymentByOrder,
  handleRejectConfirm,
  handleRetryProvisioning,
  handleOrdersList,
  handleOrderView,
  handlePaymentStats,
};
