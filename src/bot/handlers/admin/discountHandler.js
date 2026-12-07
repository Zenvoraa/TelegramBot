'use strict';

const { createDiscountCode, getAllDiscountCodes, getDiscountCodeById, updateDiscountStatus, deleteDiscountCode } = require('../../../services/discountService');
const { discountsListKeyboard, cancelKeyboard } = require('../../keyboards');
const { InlineKeyboard } = require('grammy');
const { escapeHtml } = require('../../../utils/helpers');
const { logAdminAction } = require('../../../services/settingsService');
const logger = require('../../../utils/logger');

const DISCOUNT_STATES = {
  ADDING_CODE: 'admin:discount:adding_code',
  ADDING_TYPE: 'admin:discount:adding_type',
  ADDING_VALUE: 'admin:discount:adding_value',
  ADDING_MAX_USES: 'admin:discount:adding_max_uses',
  ADDING_EXPIRY: 'admin:discount:adding_expiry',
};

/**
 * Show discounts list
 */
async function handleDiscountsList(ctx) {
  const discounts = getAllDiscountCodes();

  await ctx.editMessageText(
    `🎁 <b>کدهای تخفیف</b>\n\nتعداد: ${discounts.length}`,
    {
      parse_mode: 'HTML',
      reply_markup: discountsListKeyboard(discounts),
    }
  );
}

/**
 * View discount details
 */
async function handleDiscountView(ctx, discountId) {
  const d = getDiscountCodeById(discountId);
  if (!d) {
    await ctx.answerCallbackQuery('کد تخفیف یافت نشد!');
    return;
  }

  const statusIcon = d.status === 'active' ? '🟢' : '🔴';
  const typeText = d.type === 'percent' ? `${d.value}%` : `${d.value.toLocaleString('fa-IR')} تومان`;

  let text = `🎁 <b>کد تخفیف: ${escapeHtml(d.code)}</b>\n\n`;
  text += `${statusIcon} وضعیت: <b>${d.status}</b>\n`;
  text += `🏷 نوع: <b>${d.type === 'percent' ? 'درصدی' : 'مقدار ثابت'}</b>\n`;
  text += `💰 مقدار: <b>${typeText}</b>\n`;
  text += `📊 استفاده: <b>${d.used_count}${d.max_uses ? '/' + d.max_uses : ''}</b>\n`;
  if (d.minimum_amount) text += `⬇️ حداقل خرید: <b>${d.minimum_amount.toLocaleString('fa-IR')} تومان</b>\n`;
  if (d.expires_at) text += `📅 انقضا: <b>${new Date(d.expires_at).toLocaleDateString('fa-IR')}</b>\n`;

  const kb = new InlineKeyboard();
  if (d.status === 'active') {
    kb.text('🔴 غیرفعال کردن', `admin:discount:deactivate:${discountId}`);
  } else {
    kb.text('🟢 فعال کردن', `admin:discount:activate:${discountId}`);
  }
  kb.row()
    .text('🗑 حذف', `admin:discount:delete:${discountId}`)
    .row()
    .text('🔙 بازگشت', 'admin:discounts');

  await ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup: kb });
}

/**
 * Start add discount flow
 */
async function handleAddDiscount(ctx) {
  ctx.setSession({ state: DISCOUNT_STATES.ADDING_CODE, data: {} });

  await ctx.editMessageText(
    `➕ <b>کد تخفیف جدید</b>\n\n<b>مرحله ۱/۵:</b> کد تخفیف را وارد کنید:\n<i>مثال: SUMMER20</i>`,
    { parse_mode: 'HTML', reply_markup: cancelKeyboard() }
  );
}

/**
 * Handle discount code input
 */
async function handleDiscountCodeInput(ctx) {
  const session = ctx.session;
  if (session.state !== DISCOUNT_STATES.ADDING_CODE) return false;

  const code = ctx.message.text.trim().toUpperCase();
  if (!code || code.length < 3) {
    await ctx.reply('❌ کد معتبر نیست (حداقل 3 کاراکتر):', { reply_markup: cancelKeyboard() });
    return true;
  }

  ctx.setSession({ state: DISCOUNT_STATES.ADDING_TYPE, data: { code } });

  await ctx.reply(
    `✅ کد: <b>${escapeHtml(code)}</b>\n\n<b>مرحله ۲/۵:</b> نوع تخفیف را انتخاب کنید:`,
    {
      parse_mode: 'HTML',
      reply_markup: new InlineKeyboard()
        .text('📊 درصدی', 'admin:discount:type:percent')
        .text('💰 مقدار ثابت', 'admin:discount:type:fixed'),
    }
  );
  return true;
}

/**
 * Handle discount type selection
 */
async function handleDiscountTypeSelect(ctx, type) {
  const session = ctx.session;
  if (session.state !== DISCOUNT_STATES.ADDING_TYPE) return;

  await ctx.answerCallbackQuery();
  ctx.setSession({ state: DISCOUNT_STATES.ADDING_VALUE, data: { ...session.data, type } });

  const hint = type === 'percent' ? 'مثال: 20 (برای 20%)' : 'مثال: 50000 (تومان)';
  await ctx.reply(
    `<b>مرحله ۳/۵:</b> مقدار تخفیف را وارد کنید:\n<i>${hint}</i>`,
    { parse_mode: 'HTML', reply_markup: cancelKeyboard() }
  );
}

/**
 * Handle discount value input
 */
async function handleDiscountValueInput(ctx) {
  const session = ctx.session;
  if (session.state !== DISCOUNT_STATES.ADDING_VALUE) return false;

  const value = parseInt(ctx.message.text.trim());
  if (isNaN(value) || value <= 0) {
    await ctx.reply('❌ مقدار معتبر نیست:', { reply_markup: cancelKeyboard() });
    return true;
  }

  if (session.data.type === 'percent' && value > 100) {
    await ctx.reply('❌ درصد نمی‌تواند بیشتر از 100 باشد:', { reply_markup: cancelKeyboard() });
    return true;
  }

  ctx.setSession({ state: DISCOUNT_STATES.ADDING_MAX_USES, data: { ...session.data, value } });
  await ctx.reply(
    `<b>مرحله ۴/۵:</b> حداکثر تعداد استفاده را وارد کنید:\n<i>مثال: 100 (یا 0 برای نامحدود)</i>`,
    { parse_mode: 'HTML', reply_markup: cancelKeyboard() }
  );
  return true;
}

/**
 * Handle max uses input
 */
async function handleDiscountMaxUsesInput(ctx) {
  const session = ctx.session;
  if (session.state !== DISCOUNT_STATES.ADDING_MAX_USES) return false;

  const maxUses = parseInt(ctx.message.text.trim());
  if (isNaN(maxUses) || maxUses < 0) {
    await ctx.reply('❌ عدد معتبر نیست:', { reply_markup: cancelKeyboard() });
    return true;
  }

  ctx.setSession({
    state: DISCOUNT_STATES.ADDING_EXPIRY,
    data: { ...session.data, max_uses: maxUses > 0 ? maxUses : null },
  });
  await ctx.reply(
    `<b>مرحله ۵/۵:</b> تاریخ انقضا را وارد کنید (YYYY-MM-DD):\n<i>مثال: 2025-12-31 یا 0 برای بدون انقضا</i>`,
    { parse_mode: 'HTML', reply_markup: cancelKeyboard() }
  );
  return true;
}

/**
 * Handle expiry date input - create discount code
 */
async function handleDiscountExpiryInput(ctx) {
  const session = ctx.session;
  if (session.state !== DISCOUNT_STATES.ADDING_EXPIRY) return false;

  const expiryInput = ctx.message.text.trim();
  let expiresAt = null;

  if (expiryInput !== '0' && expiryInput !== '') {
    const date = new Date(expiryInput);
    if (isNaN(date.getTime())) {
      await ctx.reply('❌ تاریخ معتبر نیست (YYYY-MM-DD):', { reply_markup: cancelKeyboard() });
      return true;
    }
    expiresAt = date.toISOString();
  }

  const { code, type, value, max_uses } = session.data;

  const discountId = createDiscountCode({
    code,
    type,
    value,
    max_uses,
    expires_at: expiresAt,
    created_by: ctx.dbUser.id,
  });

  logAdminAction(ctx.dbUser.id, 'create_discount', 'discount', discountId, `Created discount: ${code}`);
  ctx.clearSession();

  await ctx.reply(
    `✅ <b>کد تخفیف ساخته شد!</b>\n\n` +
    `🎁 کد: <b>${code}</b>\n` +
    `نوع: <b>${type === 'percent' ? value + '%' : value.toLocaleString('fa-IR') + ' تومان'}</b>\n` +
    (max_uses ? `حداکثر استفاده: <b>${max_uses}</b>\n` : '') +
    (expiresAt ? `انقضا: <b>${new Date(expiresAt).toLocaleDateString('fa-IR')}</b>` : ''),
    { parse_mode: 'HTML' }
  );
  return true;
}

/**
 * Toggle discount status
 */
async function handleToggleDiscountStatus(ctx, discountId, newStatus) {
  await ctx.answerCallbackQuery();
  updateDiscountStatus(discountId, newStatus);
  await handleDiscountView(ctx, discountId);
}

/**
 * Delete discount code
 */
async function handleDeleteDiscount(ctx, discountId) {
  const d = getDiscountCodeById(discountId);
  if (!d) return;

  await ctx.editMessageText(
    `🗑 حذف کد تخفیف <b>${escapeHtml(d.code)}</b>؟`,
    {
      parse_mode: 'HTML',
      reply_markup: new InlineKeyboard()
        .text('✅ حذف', `admin:discount:confirm_delete:${discountId}`)
        .text('❌ لغو', `admin:discount:${discountId}`),
    }
  );
}

/**
 * Confirm delete
 */
async function handleConfirmDeleteDiscount(ctx, discountId) {
  const d = getDiscountCodeById(discountId);
  if (d) {
    deleteDiscountCode(discountId);
    logAdminAction(ctx.dbUser.id, 'delete_discount', 'discount', discountId, `Deleted: ${d.code}`);
  }
  ctx.clearSession();
  await ctx.editMessageText('✅ کد تخفیف حذف شد.', { parse_mode: 'HTML' });
  await handleDiscountsList(ctx);
}

module.exports = {
  DISCOUNT_STATES,
  handleDiscountsList,
  handleDiscountView,
  handleAddDiscount,
  handleDiscountCodeInput,
  handleDiscountTypeSelect,
  handleDiscountValueInput,
  handleDiscountMaxUsesInput,
  handleDiscountExpiryInput,
  handleToggleDiscountStatus,
  handleDeleteDiscount,
  handleConfirmDeleteDiscount,
};
