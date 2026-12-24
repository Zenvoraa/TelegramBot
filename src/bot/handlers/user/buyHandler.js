'use strict';

const { getAllProducts, getProductById, isProductInStock, getRemainingStock, reserveProductStock } = require('../../../services/productService');
const { validateDiscountCode, applyDiscountCode } = require('../../../services/discountService');
const { createOrder } = require('../../../services/orderService');
const { createPayment, submitPaymentReceipt } = require('../../../services/paymentService');
const { getPaymentCardInfo } = require('../../../services/settingsService');
const { notifyAdminNewPayment } = require('../../../services/notificationService');
const {
  productsListKeyboard,
  skipDiscountKeyboard,
  paymentMethodKeyboard,
  confirmPaymentKeyboard,
  cancelKeyboard,
  mainMenuKeyboard,
  adminMainMenuKeyboard,
} = require('../../keyboards');
const { sanitizeClientName, formatPrice, escapeHtml } = require('../../../utils/helpers');
const logger = require('../../../utils/logger');

const BUY_STATES = {
  SELECTING_PRODUCT: 'buy:selecting_product',
  ENTERING_CLIENT_NAME: 'buy:entering_client_name',
  ENTERING_DISCOUNT: 'buy:entering_discount',
  AWAITING_PAYMENT: 'buy:awaiting_payment',
  UPLOADING_RECEIPT: 'buy:uploading_receipt',
};

/**
 * Show product list for purchase
 */
async function handleBuyService(ctx) {
  const products = getAllProducts();

  if (products.length === 0) {
    await ctx.reply('😔 در حال حاضر محصولی موجود نیست. لطفاً بعداً مراجعه کنید.');
    return;
  }

  ctx.setSession({ state: BUY_STATES.SELECTING_PRODUCT, data: {} });

  let text = '🛒 <b>خرید سرویس VPN</b>\n\nیکی از محصولات زیر را انتخاب کنید:\n\n';
  for (const p of products) {
    const remaining = getRemainingStock(p);
    const inStock = isProductInStock(p);
    text += `📦 <b>${escapeHtml(p.name)}</b> ${inStock ? '' : '❌ <b>(ناموجود)</b>'}\n`;
    text += `💾 حجم: ${p.traffic_gb} GB | ⏱ مدت: ${p.duration_days} روز\n`;
    if (remaining !== null) {
      text += `📊 ظرفیت باقیمانده: ${inStock ? `${remaining} عدد` : 'تکمیل شده'}\n`;
    }
    text += `💰 قیمت: ${formatPrice(p.price)}\n\n`;
  }

  const kb = productsListKeyboard(products, true);
  await ctx.reply(text, { parse_mode: 'HTML', reply_markup: kb });
}

/**
 * Product selected
 */
async function handleProductSelected(ctx, productId) {
  const product = getProductById(productId);

  if (!product) {
    await ctx.answerCallbackQuery('محصول یافت نشد!');
    return;
  }

  if (product.status !== 'active') {
    await ctx.answerCallbackQuery('این محصول در حال حاضر در دسترس نیست.');
    return;
  }

  if (!isProductInStock(product)) {
    await ctx.answerCallbackQuery('❌ ظرفیت این محصول تکمیل شده و در حال حاضر ناموجود است.', { show_alert: true });
    return;
  }

  if (!product.inbounds || product.inbounds.length === 0) {
    await ctx.answerCallbackQuery('این محصول هنوز پیکربندی نشده است.');
    return;
  }

  await ctx.answerCallbackQuery();

  ctx.setSession({
    state: BUY_STATES.ENTERING_CLIENT_NAME,
    data: { productId: product.id, productName: product.name, price: product.price },
  });

  await ctx.editMessageText(
    `📦 <b>${escapeHtml(product.name)}</b>\n\n` +
    `💾 حجم: <b>${product.traffic_gb} GB</b>\n` +
    `⏱ مدت: <b>${product.duration_days} روز</b>\n` +
    `💰 قیمت: <b>${formatPrice(product.price)}</b>\n` +
    `🔗 تعداد Config: <b>${product.inbounds.length}</b>\n\n` +
    `📝 لطفاً یک نام برای Config خود وارد کنید:\n\n` +
    `<i>مثال: iPhone, Laptop, Home, ...</i>`,
    {
      parse_mode: 'HTML',
      reply_markup: cancelKeyboard(),
    }
  );
}

/**
 * Handle client name input
 */
async function handleClientNameInput(ctx) {
  const session = ctx.session;
  if (session.state !== BUY_STATES.ENTERING_CLIENT_NAME) return false;

  const rawName = ctx.message.text.trim();
  const clientName = sanitizeClientName(rawName);

  if (!clientName || clientName.length < 2) {
    await ctx.reply(
      '⚠️ نام وارد شده معتبر نیست.\n\nلطفاً یک نام مناسب وارد کنید (حداقل 2 کاراکتر، فقط حروف و اعداد):',
      { reply_markup: cancelKeyboard() }
    );
    return true;
  }

  ctx.setSession({
    state: BUY_STATES.ENTERING_DISCOUNT,
    data: { ...session.data, clientName },
  });

  await ctx.reply(
    `✅ نام Config: <b>${clientName}</b>\n\n` +
    `🎁 آیا کد تخفیف دارید؟ کد را وارد کنید یا بدون کد تخفیف ادامه دهید:`,
    {
      parse_mode: 'HTML',
      reply_markup: skipDiscountKeyboard(),
    }
  );

  return true;
}

/**
 * Handle discount code input
 */
async function handleDiscountInput(ctx) {
  const session = ctx.session;
  if (session.state !== BUY_STATES.ENTERING_DISCOUNT) return false;

  const code = ctx.message.text.trim();
  await processDiscount(ctx, code);
  return true;
}

/**
 * Skip discount
 */
async function handleSkipDiscount(ctx) {
  const session = ctx.session;
  if (session.state !== BUY_STATES.ENTERING_DISCOUNT) return;

  await ctx.answerCallbackQuery();
  await processDiscount(ctx, null);
}

/**
 * Process discount and show payment info
 */
async function processDiscount(ctx, discountCode) {
  const session = ctx.session;
  const { productId, clientName, price } = session.data;
  const user = ctx.dbUser;

  let discountId = null;
  let discountAmount = 0;
  let finalPrice = price;

  if (discountCode) {
    const result = validateDiscountCode(discountCode, user.id, productId, price);

    if (!result.valid) {
      await ctx.reply(
        `❌ ${result.error}\n\nکد تخفیف دیگری وارد کنید یا بدون تخفیف ادامه دهید:`,
        { reply_markup: skipDiscountKeyboard() }
      );
      return;
    }

    discountId = result.discount.id;
    discountAmount = result.discountAmount;
    finalPrice = result.finalPrice;
  }

  ctx.setSession({
    state: BUY_STATES.AWAITING_PAYMENT,
    data: {
      ...session.data,
      discountId,
      discountAmount,
      finalPrice,
    },
  });

  const product = getProductById(productId);
  const cardInfo = getPaymentCardInfo();

  let orderText = `📋 <b>خلاصه سفارش</b>\n\n`;
  orderText += `📦 محصول: <b>${escapeHtml(product.name)}</b>\n`;
  orderText += `💾 حجم: <b>${product.traffic_gb} GB</b>\n`;
  orderText += `⏱ مدت: <b>${product.duration_days} روز</b>\n`;
  orderText += `📝 نام Config: <b>${escapeHtml(clientName)}</b>\n`;
  orderText += `🔗 تعداد Config: <b>${product.inbounds.length}</b>\n\n`;

  if (discountAmount > 0) {
    orderText += `💰 قیمت اصلی: <s>${formatPrice(price)}</s>\n`;
    orderText += `🎁 تخفیف: <b>- ${formatPrice(discountAmount)}</b>\n`;
  }

  orderText += `💵 <b>قیمت نهایی: ${formatPrice(finalPrice)}</b>\n\n`;

  if (cardInfo.cardNumber) {
    orderText += `💳 <b>اطلاعات پرداخت:</b>\n`;
    orderText += `شماره کارت: <code>${cardInfo.cardNumber}</code>\n`;
    orderText += `به نام: <b>${cardInfo.cardOwner}</b>\n\n`;
  }

  orderText += `برای ادامه، روی دکمه پرداخت بزنید:`;

  const msg = ctx.message || ctx.callbackQuery.message;

  try {
    await ctx.reply(orderText, {
      parse_mode: 'HTML',
      reply_markup: new (require('grammy').InlineKeyboard)()
        .text('💳 پرداخت و ارسال رسید', 'buy:proceed_payment')
        .row()
        .text('❌ لغو', 'cancel'),
    });
  } catch (err) {
    logger.error('Error showing order summary:', err);
  }
}

/**
 * Proceed to payment (create order and payment record)
 */
async function handleProceedPayment(ctx) {
  const session = ctx.session;
  if (session.state !== BUY_STATES.AWAITING_PAYMENT) return;

  await ctx.answerCallbackQuery();

  const { productId, clientName, price, discountId, discountAmount, finalPrice } = session.data;
  const user = ctx.dbUser;

  const product = getProductById(productId);
  if (!product || product.status !== 'active' || !isProductInStock(product)) {
    ctx.clearSession();
    await ctx.reply('❌ متأسفانه ظرفیت این محصول تکمیل شده و در حال حاضر ناموجود است.');
    return;
  }

  // Create order
  const orderId = createOrder({
    userId: user.id,
    productId,
    clientName,
    originalPrice: price,
    discountCodeId: discountId || null,
    discountAmount: discountAmount || 0,
    finalPrice,
  });

  // Apply discount code if used
  if (discountId) {
    applyDiscountCode(discountId, user.id, orderId);
  }

  // Create payment record
  const paymentId = createPayment(orderId, user.id, finalPrice);

  ctx.setSession({
    state: BUY_STATES.UPLOADING_RECEIPT,
    data: { ...session.data, orderId, paymentId },
  });

  const cardInfo = getPaymentCardInfo();

  await ctx.editMessageText(
    `💳 <b>پرداخت</b>\n\n` +
    `💵 مبلغ: <b>${formatPrice(finalPrice)}</b>\n\n` +
    (cardInfo.cardNumber
      ? `شماره کارت: <code>${cardInfo.cardNumber}</code>\n` +
        `به نام: <b>${cardInfo.cardOwner}</b>\n\n`
      : '') +
    `📤 پس از پرداخت، تصویر رسید یا شناسه پرداخت خود را ارسال کنید:`,
    {
      parse_mode: 'HTML',
      reply_markup: cancelKeyboard(),
    }
  );
}

/**
 * Handle receipt photo upload
 */
async function handleReceiptUpload(ctx) {
  const session = ctx.session;
  if (session.state !== BUY_STATES.UPLOADING_RECEIPT) return false;

  const { orderId, paymentId, finalPrice } = session.data;

  let receiptFileId = null;
  let receiptText = null;

  if (ctx.message.photo) {
    // Get largest photo
    const photos = ctx.message.photo;
    receiptFileId = photos[photos.length - 1].file_id;
  } else if (ctx.message.document) {
    receiptFileId = ctx.message.document.file_id;
  } else if (ctx.message.text) {
    receiptText = ctx.message.text;
  } else {
    await ctx.reply(
      '⚠️ لطفاً تصویر رسید پرداخت یا کد رهگیری را ارسال کنید:',
      { reply_markup: cancelKeyboard() }
    );
    return true;
  }

  // Atomically reserve 1 unit of product stock when receipt is submitted
  const reserved = session.data.trafficAddon ? true : reserveProductStock(session.data.productId);
  if (!reserved) {
    ctx.clearSession();
    const menu = ctx.isAdmin ? adminMainMenuKeyboard : mainMenuKeyboard;
    await ctx.reply('❌ متأسفانه ظرفیت این محصول تکمیل شد و امکان ثبت سفارش وجود ندارد.', {
      reply_markup: menu,
    });
    return true;
  }

  // Update payment with receipt
  submitPaymentReceipt(orderId, {
    receiptFileId,
    cardNumber: null,
    messageId: ctx.message.message_id,
  });

  // Update order status
  const { updateOrderStatus } = require('../../../services/orderService');
  updateOrderStatus(orderId, 'awaiting_payment');

  ctx.clearSession();

  const menu = ctx.isAdmin ? adminMainMenuKeyboard : mainMenuKeyboard;

  await ctx.reply(
    `✅ <b>رسید پرداخت دریافت شد!</b>\n\n` +
    `📋 شماره سفارش: <b>#${orderId}</b>\n` +
    `💰 مبلغ: <b>${formatPrice(finalPrice)}</b>\n\n` +
    `⏳ سفارش شما در صف بررسی است. پس از تأیید پرداخت، سرویس شما فعال می‌شود.\n\n` +
    `🕐 معمولاً در کمتر از 1 ساعت تأیید می‌شود.`,
    {
      parse_mode: 'HTML',
      reply_markup: menu,
    }
  );

  // Notify admins
  await notifyAdminNewPayment(paymentId, ctx.dbUser.id, orderId, finalPrice).catch(() => {});

  // Also forward receipt to admins
  const adminIds = (process.env.ADMIN_IDS || '').split(',').map((id) => id.trim());
  for (const adminId of adminIds) {
    if (!adminId) continue;
    try {
      const adminText = `💳 <b>رسید جدید</b>\n\nسفارش: #${orderId}\nمبلغ: ${formatPrice(finalPrice)}`;
      if (receiptFileId) {
        await ctx.api.sendPhoto(parseInt(adminId), receiptFileId, {
          caption: adminText,
          parse_mode: 'HTML',
          reply_markup: new (require('grammy').InlineKeyboard)()
            .text('✅ تأیید', `admin:payment:approve_by_order:${orderId}`)
            .text('❌ رد', `admin:payment:reject_by_order:${orderId}`),
        });
      } else {
        await ctx.api.sendMessage(parseInt(adminId),
          adminText + (receiptText ? `\nکد رهگیری: ${receiptText}` : ''),
          {
            parse_mode: 'HTML',
            reply_markup: new (require('grammy').InlineKeyboard)()
              .text('✅ تأیید', `admin:payment:approve_by_order:${orderId}`)
              .text('❌ رد', `admin:payment:reject_by_order:${orderId}`),
          }
        );
      }
    } catch (e) {
      logger.warn(`Could not forward receipt to admin ${adminId}:`, e.message);
    }
  }

  return true;
}

/**
 * Cancel buy flow
 */
async function handleCancelBuy(ctx) {
  ctx.clearSession();
  const menu = ctx.isAdmin ? adminMainMenuKeyboard : mainMenuKeyboard;
  await ctx.editMessageText('❌ عملیات لغو شد.', { reply_markup: undefined });
  await ctx.reply('به منوی اصلی بازگشتید:', { reply_markup: menu });
}

module.exports = {
  BUY_STATES,
  handleBuyService,
  handleProductSelected,
  handleClientNameInput,
  handleDiscountInput,
  handleSkipDiscount,
  handleProceedPayment,
  handleReceiptUpload,
  handleCancelBuy,
};
