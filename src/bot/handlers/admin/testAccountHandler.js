'use strict';

const { InlineKeyboard } = require('grammy');
const panelService = require('../../../services/panelService');
const {
  getTestAccountConfig,
  saveTestAccountConfig,
  setTestAccountInbounds,
  toggleTestAccountEnabled,
  hasUserClaimedTestAccount,
  getTestAccountClaims,
  getTestAccountClaimByServiceId,
  claimTestAccount,
} = require('../../../services/testAccountService');
const { getServiceById, deleteService } = require('../../../services/serviceService');
const { sendServiceToUser } = require('../user/serviceHandler');
const { logAdminAction } = require('../../../services/settingsService');
const { cancelKeyboard } = require('../../keyboards');
const { escapeHtml } = require('../../../utils/helpers');
const logger = require('../../../utils/logger');

const TESTACC_STATES = {
  EDITING_FIELD: 'admin:testacc:editing',
  SELECTING_INBOUNDS: 'admin:testacc:selecting_inbounds',
};

function buildAdminTestAccountView() {
  const cfg = getTestAccountConfig();
  const statusIcon = cfg.enabled ? '🟢 فعال' : '🔴 غیرفعال';
  const stockText = cfg.stockLimit > 0
    ? `${cfg.usedCount} / ${cfg.stockLimit} عدد (باقیمانده: ${cfg.remainingStock})${cfg.inStock ? '' : ' ❌ تکمیل'}`
    : `♾ نامحدود (ساخته‌شده: ${cfg.usedCount})`;

  let inboundText = 'انتخاب نشده';
  if (cfg.inbounds.length > 0) {
    inboundText = cfg.inbounds.map((ib) => `${escapeHtml(ib.name)} (${escapeHtml(ib.protocol)}:${ib.port})`).join('، ');
  }

  let text = `🧪 <b>تنظیمات اکانت تست رایگان</b>\n\n`;
  text += `📌 وضعیت: <b>${statusIcon}</b>\n`;
  text += `🖥 پنل: <b>${escapeHtml(cfg.panel ? cfg.panel.name : 'انتخاب نشده')}</b>\n`;
  text += `📡 Inbound اختصاصی: <b>${inboundText}</b>\n`;
  text += `💾 حجم: <b>${cfg.trafficGb} GB</b>\n`;
  text += `⏱ مدت: <b>${cfg.durationDays} روز</b>\n`;
  text += `📊 ظرفیت: <b>${stockText}</b>`;

  const toggleLabel = cfg.enabled ? '⏸ غیرفعال کردن' : '▶️ فعال کردن';
  const kb = new InlineKeyboard()
    .text(toggleLabel, 'admin:testacc:toggle')
    .row()
    .text('📡 انتخاب پنل و Inbound', 'admin:testacc:select_panel')
    .row()
    .text('👥 دریافت‌کنندگان اکانت تست', 'admin:testacc:recipients')
    .row()
    .text('📊 تنظیم ظرفیت (تعداد)', 'admin:testacc:edit:stock')
    .text('🔄 ریست شمارنده', 'admin:testacc:reset_count')
    .row()
    .text('💾 تنظیم حجم (GB)', 'admin:testacc:edit:traffic')
    .text('⏱ تنظیم مدت (روز)', 'admin:testacc:edit:duration')
    .row()
    .text('🔙 بازگشت', 'admin:back');

  return { text, kb };
}

async function handleAdminTestAccount(ctx) {
  if (ctx.callbackQuery) await ctx.answerCallbackQuery().catch(() => {});
  const { text, kb } = buildAdminTestAccountView();

  if (ctx.callbackQuery) {
    try {
      await ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup: kb });
      return;
    } catch {}
  }
  await ctx.reply(text, { parse_mode: 'HTML', reply_markup: kb });
}

async function handleAdminTestAccRecipients(ctx) {
  await ctx.answerCallbackQuery().catch(() => {});
  const claims = getTestAccountClaims();
  const kb = new InlineKeyboard();

  if (claims.length === 0) {
    await ctx.editMessageText('👥 هنوز کاربری اکانت تست نگرفته است.', {
      reply_markup: new InlineKeyboard().text('🔙 بازگشت', 'admin:test_account'),
    });
    return;
  }

  for (const claim of claims) {
    const userLabel = claim.first_name || claim.username || claim.telegram_id;
    kb.text(`👤 ${String(userLabel).slice(0, 40)} #${claim.service_id}`, `admin:testacc:recipient:${claim.service_id}`).row();
  }
  kb.text('🔙 بازگشت', 'admin:test_account');

  await ctx.editMessageText(`👥 <b>دریافت‌کنندگان اکانت تست (${claims.length})</b>\n\nبرای دیدن اطلاعات یا حذف اکانت انتخاب کنید:`, {
    parse_mode: 'HTML',
    reply_markup: kb,
  });
}

async function handleAdminTestAccRecipientView(ctx, serviceId) {
  await ctx.answerCallbackQuery().catch(() => {});
  const claim = getTestAccountClaimByServiceId(serviceId);
  const service = getServiceById(serviceId);
  if (!claim || !service) {
    await ctx.editMessageText('❌ دریافت‌کننده یا اکانت تست پیدا نشد.', {
      reply_markup: new InlineKeyboard().text('🔙 بازگشت', 'admin:testacc:recipients'),
    });
    return;
  }

  const userLabel = claim.first_name || 'بدون نام';
  let text = `🧪 <b>اکانت تست #${service.id}</b>\n\n`;
  text += `👤 کاربر: <b>${escapeHtml(userLabel)}</b>\n`;
  text += `🆔 Telegram ID: <code>${claim.telegram_id}</code>\n`;
  if (claim.username) text += `🔖 Username: @${escapeHtml(claim.username)}\n`;
  text += `📅 دریافت: <b>${escapeHtml(claim.claimed_at)}</b>\n`;
  text += `📦 وضعیت: <b>${escapeHtml(service.status)}</b>\n`;
  text += `💾 حجم: <b>${service.traffic_gb} GB</b> | مدت: <b>${service.duration_days} روز</b>\n`;
  text += `⏳ انقضا: <b>${escapeHtml(service.expires_at)}</b>\n\n`;
  text += '<b>کلاینت‌های پنل:</b>\n';

  for (const client of service.clients) {
    text += `• ${escapeHtml(client.panel_name)} / ${escapeHtml(client.inbound_name)} (${escapeHtml(client.protocol)})\n`;
    text += `  Email: <code>${escapeHtml(client.xui_client_email)}</code> | ${escapeHtml(client.provisioning_status)}\n`;
  }

  const kb = new InlineKeyboard()
    .text('🗑 حذف اکانت تست', `admin:testacc:delete:${serviceId}`)
    .row()
    .text('🔙 بازگشت به فهرست', 'admin:testacc:recipients');
  await ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup: kb });
}

async function handleAdminTestAccDeletePrompt(ctx, serviceId) {
  await ctx.answerCallbackQuery().catch(() => {});
  const claim = getTestAccountClaimByServiceId(serviceId);
  const service = getServiceById(serviceId);
  if (!claim || !service) {
    await ctx.editMessageText('❌ اکانت تست پیدا نشد.', {
      reply_markup: new InlineKeyboard().text('🔙 بازگشت', 'admin:testacc:recipients'),
    });
    return;
  }

  const kb = new InlineKeyboard()
    .text('✅ حذف از XUI و دیتابیس', `admin:testacc:confirm_delete:${serviceId}`)
    .row()
    .text('❌ انصراف', `admin:testacc:recipient:${serviceId}`);
  await ctx.editMessageText(
    `⚠️ اکانت تست #${serviceId} متعلق به ${escapeHtml(claim.first_name || claim.telegram_id)} حذف شود؟\n\nکلاینت پنل و اطلاعات سرویس پاک می‌شوند و ظرفیت تست آزاد می‌شود.`,
    { parse_mode: 'HTML', reply_markup: kb }
  );
}

async function handleAdminTestAccDeleteConfirm(ctx, serviceId) {
  await ctx.answerCallbackQuery('در حال حذف اکانت تست...').catch(() => {});
  try {
    await deleteService(serviceId);
    logAdminAction(ctx.dbUser.id, 'delete_test_account', 'service', serviceId);
    await ctx.editMessageText('✅ اکانت تست از پنل XUI و دیتابیس حذف شد؛ ظرفیت نیز آزاد شد.', {
      reply_markup: new InlineKeyboard().text('🔙 دریافت‌کنندگان', 'admin:testacc:recipients'),
    });
  } catch (err) {
    logger.warn(`Failed deleting test account service #${serviceId}: ${err.message}`);
    await ctx.reply(`❌ حذف کامل نشد: ${err.message}`);
  }
}

async function handleAdminTestAccToggle(ctx) {
  try {
    const updated = toggleTestAccountEnabled();
    await ctx.answerCallbackQuery(updated.enabled ? '✅ اکانت تست فعال شد' : '⏸ اکانت تست غیرفعال شد');
    logAdminAction(ctx.dbUser.id, 'toggle_test_account', 'settings', null, `enabled=${updated.enabled}`);
    await handleAdminTestAccount(ctx);
  } catch (err) {
    await ctx.answerCallbackQuery(`❌ ${err.message}`, { show_alert: true });
  }
}

async function handleAdminTestAccResetCount(ctx) {
  saveTestAccountConfig({ usedCount: 0 });
  await ctx.answerCallbackQuery('✅ شمارنده مصرف صفر شد.');
  logAdminAction(ctx.dbUser.id, 'reset_test_account_count', 'settings', null);
  await handleAdminTestAccount(ctx);
}

async function handleAdminTestAccSelectPanel(ctx) {
  await ctx.answerCallbackQuery().catch(() => {});
  const panels = panelService.getAllPanels();

  if (panels.length === 0) {
    await ctx.editMessageText('❌ هیچ پنلی تعریف نشده است. ابتدا یک پنل X-UI اضافه کنید.', {
      reply_markup: new InlineKeyboard().text('🔙 بازگشت', 'admin:test_account'),
    });
    return;
  }

  const kb = new InlineKeyboard();
  for (const p of panels) {
    kb.text(`🖥 ${p.name}`, `admin:testacc:panel:${p.id}`).row();
  }
  kb.text('🔙 بازگشت', 'admin:test_account');

  await ctx.editMessageText(
    `📡 <b>انتخاب پنل برای اکانت تست</b>\n\nپنل مورد نظر را انتخاب کنید:`,
    { parse_mode: 'HTML', reply_markup: kb }
  );
}

function buildTestInboundSelectionKb(allInbounds, selectedIds) {
  const kb = new InlineKeyboard();
  for (const ib of allInbounds) {
    const isSel = selectedIds.includes(ib.id);
    const icon = isSel ? '☑️' : '☐';
    const statusIcon = ib.status === 'active' ? '🟢' : '🔴';
    kb.text(`${icon} ${statusIcon} ${ib.name} (${ib.protocol}:${ib.port})`, `admin:testacc:inbtoggle:${ib.id}`).row();
  }
  kb.text('✅ ذخیره Inboundها', 'admin:testacc:inbsave').text('🔙 بازگشت', 'admin:test_account');
  return kb;
}

async function handleAdminTestAccPanelSelected(ctx, panelId) {
  await ctx.answerCallbackQuery().catch(() => {});
  const panel = panelService.getPanelById(panelId);
  if (!panel) return;

  const inbounds = panelService.getInboundsByPanelId(panelId);
  if (inbounds.length === 0) {
    await ctx.editMessageText('❌ این پنل Inbound همگام‌سازی‌شده‌ای ندارد. ابتدا در بخش پنل‌ها Sync کنید.', {
      reply_markup: new InlineKeyboard().text('🔙 بازگشت', 'admin:testacc:select_panel'),
    });
    return;
  }

  const cfg = getTestAccountConfig();
  const initialSelected = cfg.panelId === panelId ? [...cfg.inboundIds] : [];

  ctx.setSession({
    state: TESTACC_STATES.SELECTING_INBOUNDS,
    data: { panelId, selectedIds: initialSelected },
  });

  await ctx.editMessageText(
    `📡 <b>انتخاب Inbound اختصاصی اکانت تست</b>\n\nپنل: <b>${escapeHtml(panel.name)}</b>\nInbound مورد نظر (یک یا چند مورد) را انتخاب و سپس «ذخیره» را بزنید:`,
    {
      parse_mode: 'HTML',
      reply_markup: buildTestInboundSelectionKb(inbounds, initialSelected),
    }
  );
}

async function handleAdminTestAccInboundToggle(ctx, inboundId) {
  const session = ctx.session;
  if (session.state !== TESTACC_STATES.SELECTING_INBOUNDS) {
    await ctx.answerCallbackQuery('لطفاً دوباره پنل را انتخاب کنید.');
    return;
  }

  await ctx.answerCallbackQuery().catch(() => {});
  const { panelId } = session.data;
  let selectedIds = session.data.selectedIds || [];

  if (selectedIds.includes(inboundId)) {
    selectedIds = selectedIds.filter((id) => id !== inboundId);
  } else {
    selectedIds.push(inboundId);
  }

  ctx.setSession({
    state: TESTACC_STATES.SELECTING_INBOUNDS,
    data: { panelId, selectedIds },
  });

  const inbounds = panelService.getInboundsByPanelId(panelId);
  await ctx.editMessageReplyMarkup({
    reply_markup: buildTestInboundSelectionKb(inbounds, selectedIds),
  });
}

async function handleAdminTestAccInboundSave(ctx) {
  const session = ctx.session;
  if (session.state !== TESTACC_STATES.SELECTING_INBOUNDS) return;

  const { panelId, selectedIds } = session.data;
  if (!selectedIds || selectedIds.length === 0) {
    await ctx.answerCallbackQuery('❌ حداقل یک Inbound انتخاب کنید!', { show_alert: true });
    return;
  }

  await ctx.answerCallbackQuery('✅ ذخیره شد');
  setTestAccountInbounds(panelId, selectedIds);
  logAdminAction(ctx.dbUser.id, 'set_test_account_inbounds', 'settings', panelId, `inbounds=${selectedIds.join(',')}`);
  ctx.clearSession();

  await handleAdminTestAccount(ctx);
}

async function handleAdminTestAccEditPrompt(ctx, field) {
  await ctx.answerCallbackQuery().catch(() => {});
  ctx.setSession({
    state: TESTACC_STATES.EDITING_FIELD,
    data: { field },
  });

  const prompts = {
    stock: '📊 ظرفیت کل اکانت تست را وارد کنید (عدد صحیح مثبت، یا 0 برای نامحدود):\n<i>مثال: 20</i>',
    traffic: '💾 حجم اکانت تست را به GB وارد کنید:\n<i>مثال: 5</i>',
    duration: '⏱ مدت اعتبار اکانت تست را به روز وارد کنید:\n<i>مثال: 1</i>',
  };

  await ctx.editMessageText(prompts[field] || 'مقدار جدید را وارد کنید:', {
    parse_mode: 'HTML',
    reply_markup: cancelKeyboard(),
  });
}

async function handleAdminTestAccInput(ctx) {
  const session = ctx.session;
  if (session.state !== TESTACC_STATES.EDITING_FIELD) return false;

  const { field } = session.data;
  const num = parseInt((ctx.message.text || '').trim(), 10);

  if (field === 'stock') {
    if (isNaN(num) || num < 0) {
      await ctx.reply('❌ عدد صحیح غیرمنفی وارد کنید (0 یعنی نامحدود):', { reply_markup: cancelKeyboard() });
      return true;
    }
    saveTestAccountConfig({ stockLimit: num });
  } else if (field === 'traffic') {
    if (isNaN(num) || num <= 0) {
      await ctx.reply('❌ حجم باید یک عدد صحیح مثبت باشد:', { reply_markup: cancelKeyboard() });
      return true;
    }
    saveTestAccountConfig({ trafficGb: num });
  } else if (field === 'duration') {
    if (isNaN(num) || num <= 0) {
      await ctx.reply('❌ مدت باید یک عدد صحیح مثبت (روز) باشد:', { reply_markup: cancelKeyboard() });
      return true;
    }
    saveTestAccountConfig({ durationDays: num });
  }

  logAdminAction(ctx.dbUser.id, 'edit_test_account', 'settings', null, `${field}=${num}`);
  ctx.clearSession();
  await handleAdminTestAccount(ctx);
  return true;
}

// ============================
// User Flow
// ============================

async function handleUserTestAccount(ctx) {
  const cfg = getTestAccountConfig();

  if (!cfg.enabled || !cfg.panelId || cfg.inboundIds.length === 0) {
    await ctx.reply('😔 دریافت اکانت تست رایگان در حال حاضر غیرفعال است.');
    return;
  }

  if (!cfg.inStock) {
    await ctx.reply('❌ ظرفیت اکانت تست تکمیل شده و در حال حاضر ناموجود است.');
    return;
  }

  if (!ctx.isAdmin && hasUserClaimedTestAccount(ctx.dbUser.id)) {
    await ctx.reply('⚠️ شما قبلاً اکانت تست رایگان خود را دریافت کرده‌اید.\n\nبرای مشاهده آن وارد بخش «📦 سرویس‌های من» شوید.');
    return;
  }

  const stockInfo = cfg.stockLimit > 0 ? `\n📊 ظرفیت باقیمانده: <b>${cfg.remainingStock} عدد</b>` : '';

  await ctx.reply(
    `🧪 <b>اکانت تست رایگان</b>\n\n` +
    `💾 حجم: <b>${cfg.trafficGb} GB</b>\n` +
    `⏱ مدت اعتبار: <b>${cfg.durationDays} روز</b>` +
    stockInfo +
    `\n\nهر کاربر فقط یک بار امکان دریافت اکانت تست دارد.\nبرای دریافت روی دکمه زیر بزنید:`,
    {
      parse_mode: 'HTML',
      reply_markup: new InlineKeyboard()
        .text('🚀 دریافت اکانت تست', 'user:testacc:claim')
        .row()
        .text('❌ لغو', 'cancel'),
    }
  );
}

async function handleUserTestAccountClaim(ctx) {
  await ctx.answerCallbackQuery('در حال ساخت اکانت تست...');

  try {
    await ctx.editMessageText('⏳ در حال ساخت اکانت تست شما روی سرور... لطفاً چند ثانیه صبر کنید.');
  } catch {}

  try {
    const prov = await claimTestAccount(ctx.dbUser, { isAdmin: ctx.isAdmin });
    try {
      await ctx.editMessageText('✅ اکانت تست شما با موفقیت ساخته شد!');
    } catch {}
    await sendServiceToUser(ctx.api, prov.service, ctx.from.id);
  } catch (err) {
    logger.warn(`Test account claim failed for user ${ctx.from.id}: ${err.message}`);
    try {
      await ctx.editMessageText(`❌ ${err.message}`);
    } catch {
      await ctx.reply(`❌ ${err.message}`);
    }
  }
}

module.exports = {
  TESTACC_STATES,
  handleAdminTestAccount,
  handleAdminTestAccRecipients,
  handleAdminTestAccRecipientView,
  handleAdminTestAccDeletePrompt,
  handleAdminTestAccDeleteConfirm,
  handleAdminTestAccToggle,
  handleAdminTestAccResetCount,
  handleAdminTestAccSelectPanel,
  handleAdminTestAccPanelSelected,
  handleAdminTestAccInboundToggle,
  handleAdminTestAccInboundSave,
  handleAdminTestAccEditPrompt,
  handleAdminTestAccInput,
  handleUserTestAccount,
  handleUserTestAccountClaim,
};
