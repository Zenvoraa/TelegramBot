'use strict';

const { adminPanelKeyboard, panelsListKeyboard, panelActionsKeyboard, cancelKeyboard, backKeyboard } = require('../../keyboards');
const panelService = require('../../../services/panelService');
const { logAdminAction } = require('../../../services/settingsService');
const { isValidUrl, normalizePanelUrl, escapeHtml } = require('../../../utils/helpers');
const logger = require('../../../utils/logger');

const PANEL_STATES = {
  ADDING_URL: 'admin:panel:adding_url',
  ADDING_NAME: 'admin:panel:adding_name',
  ADDING_USERNAME: 'admin:panel:adding_username',
  ADDING_PASSWORD: 'admin:panel:adding_password',
  EDITING_VALUE: 'admin:panel:editing_value',
};

/**
 * Show admin main panel
 */
async function handleAdminPanel(ctx) {
  if (!ctx.isAdmin) return;
  await ctx.reply('🛠 <b>پنل مدیریت</b>\n\nیک بخش را انتخاب کنید:', {
    parse_mode: 'HTML',
    reply_markup: adminPanelKeyboard,
  });
}

/**
 * Show panels list
 */
async function handlePanelsList(ctx) {
  const panels = panelService.getAllPanels();
  const text = `🖥 <b>پنل‌های X-UI</b>\n\nتعداد: ${panels.length}`;

  if (ctx.callbackQuery) {
    await ctx.editMessageText(text, {
      parse_mode: 'HTML',
      reply_markup: panelsListKeyboard(panels),
    });
  } else {
    await ctx.reply(text, {
      parse_mode: 'HTML',
      reply_markup: panelsListKeyboard(panels),
    });
  }
}

/**
 * Show panel details
 */
async function handlePanelView(ctx, panelId) {
  const panel = panelService.getPanelById(panelId);
  if (!panel) {
    await ctx.answerCallbackQuery('پنل یافت نشد!');
    return;
  }

  const statusIcon = panel.status === 'active' ? '🟢' : (panel.status === 'error' ? '🔴' : '⚪');
  const inbounds = panelService.getInboundsByPanelId(panelId);

  let text = `🖥 <b>${escapeHtml(panel.name)}</b>\n\n`;
  text += `${statusIcon} وضعیت: <b>${panel.status}</b>\n`;
  text += `🔗 آدرس: <code>${escapeHtml(panel.base_url)}</code>\n`;
  text += `📡 آدرس ساب: <code>${escapeHtml(panel.sub_base_url || 'از تنظیمات پنل شناسایی نشده')}</code>\n`;
  text += `👤 کاربر: <b>${escapeHtml(panel.username)}</b>\n`;
  text += `📡 Inboundها: <b>${inbounds.length}</b>\n`;
  if (panel.last_check_at) {
    text += `🕐 آخرین تست: <b>${new Date(panel.last_check_at).toLocaleString('fa-IR')}</b>\n`;
    text += `📝 نتیجه: ${escapeHtml(panel.last_check_status || '---')}\n`;
  }

  await ctx.editMessageText(text, {
    parse_mode: 'HTML',
    reply_markup: panelActionsKeyboard(panelId),
  });
}

/**
 * Start add panel flow
 */
async function handleAddPanel(ctx) {
  ctx.setSession({
    state: PANEL_STATES.ADDING_URL,
    data: {},
  });

  await ctx.editMessageText(
    `➕ <b>افزودن پنل X-UI جدید</b>\n\n` +
    `🔗 <b>مرحله ۱/۴:</b> آدرس پنل را وارد کنید:\n\n` +
    `<i>مثال: https://example.com:2053</i>`,
    {
      parse_mode: 'HTML',
      reply_markup: cancelKeyboard(),
    }
  );
}

/**
 * Handle panel URL input
 */
async function handlePanelUrlInput(ctx) {
  const session = ctx.session;
  if (session.state !== PANEL_STATES.ADDING_URL) return false;

  let url = normalizePanelUrl(ctx.message.text);
  if (!isValidUrl(url)) {
    await ctx.reply(
      '❌ آدرس وارد شده معتبر نیست.\n\nلطفاً آدرس کامل را وارد کنید:\n<i>مثال: https://example.com:2053/webpath</i>',
      { parse_mode: 'HTML', reply_markup: cancelKeyboard() }
    );
    return true;
  }

  ctx.setSession({
    state: PANEL_STATES.ADDING_NAME,
    data: { url },
  });

  await ctx.reply(
    `✅ آدرس: <code>${escapeHtml(url)}</code>\n\n` +
    `📝 <b>مرحله ۲/۴:</b> نام پنل را وارد کنید:\n\n<i>مثال: Germany-1</i>`,
    { parse_mode: 'HTML', reply_markup: cancelKeyboard() }
  );
  return true;
}

/**
 * Handle panel name input
 */
async function handlePanelNameInput(ctx) {
  const session = ctx.session;
  if (session.state !== PANEL_STATES.ADDING_NAME) return false;

  const name = ctx.message.text.trim();
  if (!name || name.length < 2) {
    await ctx.reply('❌ نام وارد شده معتبر نیست. حداقل 2 کاراکتر:', { reply_markup: cancelKeyboard() });
    return true;
  }

  ctx.setSession({ state: PANEL_STATES.ADDING_USERNAME, data: { ...session.data, name } });

  await ctx.reply(
    `✅ نام: <b>${escapeHtml(name)}</b>\n\n` +
    `👤 <b>مرحله ۳/۴:</b> Username پنل را وارد کنید:`,
    { parse_mode: 'HTML', reply_markup: cancelKeyboard() }
  );
  return true;
}

/**
 * Handle panel username input
 */
async function handlePanelUsernameInput(ctx) {
  const session = ctx.session;
  if (session.state !== PANEL_STATES.ADDING_USERNAME) return false;

  const username = ctx.message.text.trim();
  if (!username) {
    await ctx.reply('❌ Username معتبر نیست:', { reply_markup: cancelKeyboard() });
    return true;
  }

  ctx.setSession({ state: PANEL_STATES.ADDING_PASSWORD, data: { ...session.data, username } });

  await ctx.reply(
    `✅ Username: <b>${escapeHtml(username)}</b>\n\n` +
    `🔑 <b>مرحله ۴/۴:</b> Password پنل را وارد کنید:`,
    { parse_mode: 'HTML', reply_markup: cancelKeyboard() }
  );
  return true;
}

/**
 * Handle panel password input - test and save
 */
async function handlePanelPasswordInput(ctx) {
  const session = ctx.session;
  if (session.state !== PANEL_STATES.ADDING_PASSWORD) return false;

  const password = ctx.message.text.trim();
  if (!password) {
    await ctx.reply('❌ Password معتبر نیست:', { reply_markup: cancelKeyboard() });
    return true;
  }

  const { url, name, username } = session.data;

  // Try to delete password message for security
  try {
    await ctx.api.deleteMessage(ctx.chat.id, ctx.message.message_id);
  } catch {
    // Ignore if can't delete
  }

  const testingMsg = await ctx.reply('🔍 در حال تست اتصال...');

  try {
    // Add panel first
    const panelId = panelService.addPanel({ name, base_url: url, username, password });

    // Test connection
    const panel = panelService.getPanelById(panelId);
    const testResult = await panelService.testPanelConnection(panelId);

    ctx.clearSession();

    if (testResult.success) {
      // Auto-fetch inbounds
      const inbounds = await panelService.syncPanelInbounds(panelId);

      logAdminAction(ctx.dbUser.id, 'add_panel', 'panel', panelId, `Added panel: ${name}`);

      await ctx.api.editMessageText(
        ctx.chat.id,
        testingMsg.message_id,
        `✅ <b>پنل با موفقیت اضافه شد!</b>\n\n` +
        `🖥 نام: <b>${escapeHtml(name)}</b>\n` +
        `🔗 آدرس: <code>${escapeHtml(url)}</code>\n` +
        `📡 آدرس ساب: <code>${escapeHtml(panelService.getPanelById(panelId).sub_base_url || 'در تنظیمات پنل پیدا نشد')}</code>\n` +
        `📡 Inboundها: <b>${inbounds.length}</b>\n\n` +
        `اتصال موفق بود. Inboundها ذخیره شدند. در صورت خالی بودن آدرس ساب، آن را در تنظیمات X-UI فعال کنید یا از بخش ویرایش پنل وارد کنید.`,
        { parse_mode: 'HTML', reply_markup: panelActionsKeyboard(panelId) }
      );
    } else {
      await ctx.api.editMessageText(
        ctx.chat.id,
        testingMsg.message_id,
        `⚠️ <b>پنل اضافه شد اما اتصال ناموفق بود:</b>\n\n${escapeHtml(testResult.message)}\n\nمی‌توانید بعداً دوباره تست کنید.`,
        { parse_mode: 'HTML', reply_markup: panelActionsKeyboard(panelId) }
      );
    }
  } catch (err) {
    logger.error('Add panel error:', err);
    await ctx.api.editMessageText(
      ctx.chat.id,
      testingMsg.message_id,
      `❌ خطا در افزودن پنل: ${err.message}`,
      { parse_mode: 'HTML' }
    );
    ctx.clearSession();
  }

  return true;
}

/**
 * Test panel connection
 */
async function handleTestPanel(ctx, panelId) {
  await ctx.answerCallbackQuery('در حال تست...');

  const panel = panelService.getPanelById(panelId);
  if (!panel) {
    await ctx.reply('❌ پنل یافت نشد.');
    return;
  }

  try {
    const result = await panelService.testPanelConnection(panelId);

    const statusIcon = result.success ? '✅' : '❌';
    const text = `${statusIcon} <b>نتیجه تست اتصال</b>\n\n🖥 پنل: ${escapeHtml(panel.name)}\n📝 ${escapeHtml(result.message)}`;

    await ctx.reply(text, {
      parse_mode: 'HTML',
      reply_markup: panelActionsKeyboard(panelId),
    });
  } catch (err) {
    await ctx.reply(`❌ خطا: ${err.message}`);
  }
}

/**
 * Sync (refresh) inbounds
 */
async function handleSyncInbounds(ctx, panelId) {
  await ctx.answerCallbackQuery('در حال بروزرسانی...');

  const panel = panelService.getPanelById(panelId);
  if (!panel) return;

  try {
    const inbounds = await panelService.syncPanelInbounds(panelId);

    let text = `🔄 <b>Inboundها بروزرسانی شدند</b>\n\n🖥 پنل: <b>${escapeHtml(panel.name)}</b>\n📡 تعداد: <b>${inbounds.length}</b>\n\n`;
    for (const ib of inbounds) {
      const icon = ib.status === 'active' ? '🟢' : '🔴';
      text += `${icon} ${escapeHtml(ib.name)} (${escapeHtml(ib.protocol)} :${ib.port})\n`;
    }

    await ctx.reply(text, {
      parse_mode: 'HTML',
      reply_markup: panelActionsKeyboard(panelId),
    });
  } catch (err) {
    logger.error('Sync inbounds error:', err);
    await ctx.reply(`❌ خطا در بروزرسانی: ${err.message}`);
  }
}

/**
 * Show panel inbounds
 */
async function handlePanelInbounds(ctx, panelId) {
  const panel = panelService.getPanelById(panelId);
  if (!panel) return;

  const inbounds = panelService.getInboundsByPanelId(panelId);

  let text = `📡 <b>Inboundهای ${escapeHtml(panel.name)}</b>\n\nتعداد: ${inbounds.length}\n\n`;
  for (const ib of inbounds) {
    const icon = ib.status === 'active' ? '🟢' : '🔴';
    text += `${icon} <b>${escapeHtml(ib.name)}</b>\n`;
    text += `  🔌 پروتکل: ${escapeHtml(ib.protocol)} | پورت: ${ib.port}\n`;
    if (ib.network) text += `  🌐 شبکه: ${escapeHtml(ib.network)}\n`;
    if (ib.security) text += `  🔒 امنیت: ${escapeHtml(ib.security)}\n`;
    text += '\n';
  }

  await ctx.editMessageText(text, {
    parse_mode: 'HTML',
    reply_markup: panelActionsKeyboard(panelId),
  });
}

/**
 * Delete panel
 */
async function handleDeletePanel(ctx, panelId) {
  const panel = panelService.getPanelById(panelId);
  if (!panel) return;

  const { InlineKeyboard } = require('grammy');
  await ctx.editMessageText(
    `🗑 <b>حذف پنل</b>\n\nآیا مطمئن هستید که می‌خواهید پنل <b>${escapeHtml(panel.name)}</b> را حذف کنید?\n\n⚠️ این عملیات برگشت‌پذیر نیست!`,
    {
      parse_mode: 'HTML',
      reply_markup: new InlineKeyboard()
        .text('✅ بله، حذف کن', `admin:panel:confirm_delete:${panelId}`)
        .text('❌ لغو', `admin:panel:${panelId}`),
    }
  );
}

/**
 * Show edit panel options
 */
async function handleEditPanel(ctx, panelId) {
  const panel = panelService.getPanelById(panelId);
  if (!panel) {
    await ctx.answerCallbackQuery('پنل یافت نشد!');
    return;
  }

  await ctx.answerCallbackQuery().catch(() => {});
  const { InlineKeyboard } = require('grammy');

  await ctx.editMessageText(
    `✏️ <b>ویرایش پنل: ${escapeHtml(panel.name)}</b>\n\nکدام مورد را می‌خواهید ویرایش کنید؟`,
    {
      parse_mode: 'HTML',
      reply_markup: new InlineKeyboard()
        .text('📝 نام پنل', `admin:panel:editfield:${panelId}:name`)
        .text('🔗 آدرس (URL)', `admin:panel:editfield:${panelId}:base_url`)
        .row()
        .text('👤 Username', `admin:panel:editfield:${panelId}:username`)
        .text('🔑 Password', `admin:panel:editfield:${panelId}:password`)
        .row()
        .text('📡 آدرس ساب (Sub URL)', `admin:panel:editfield:${panelId}:sub_base_url`)
        .row()
        .text('🔙 بازگشت', `admin:panel:${panelId}`),
    }
  );
}

/**
 * Prompt for new panel field value
 */
async function handleEditPanelField(ctx, panelId, field) {
  const panel = panelService.getPanelById(panelId);
  if (!panel) {
    await ctx.answerCallbackQuery('پنل یافت نشد!');
    return;
  }

  await ctx.answerCallbackQuery().catch(() => {});

  const labels = {
    name: 'نام جدید پنل را وارد کنید:',
    base_url: 'آدرس جدید پنل (URL) را وارد کنید:\n<i>مثال: https://example.com:2053/path</i>',
    sub_base_url: 'آدرس پایه سابسکریپشن پنل را وارد کنید:\n<i>مثال: https://msi.mozarella.ir:8443/sub</i>',
    username: 'Username جدید پنل را وارد کنید:',
    password: 'Password جدید پنل را وارد کنید:',
  };

  ctx.setSession({
    state: PANEL_STATES.EDITING_VALUE,
    data: { panelId, field },
  });

  await ctx.editMessageText(
    `✏️ <b>ویرایش ${panel.name}</b>\n\n${labels[field] || 'مقدار جدید را وارد کنید:'}`,
    {
      parse_mode: 'HTML',
      reply_markup: cancelKeyboard(),
    }
  );
}

/**
 * Save edited panel field value
 */
async function handleEditPanelInput(ctx) {
  const session = ctx.session;
  if (session.state !== PANEL_STATES.EDITING_VALUE) return false;

  const { panelId, field } = session.data;
  let value = ctx.message.text.trim();

  if (field === 'base_url') {
    value = normalizePanelUrl(value);
    if (!isValidUrl(value)) {
      await ctx.reply('❌ آدرس وارد شده معتبر نیست. دوباره وارد کنید:', { reply_markup: cancelKeyboard() });
      return true;
    }
  } else if (field === 'sub_base_url') {
    value = value.replace(/\/+$/, '');
    if (!isValidUrl(value)) {
      await ctx.reply('❌ آدرس سابسکریپشن معتبر نیست. مثال:\nhttps://msi.mozarella.ir:8443/sub', { reply_markup: cancelKeyboard() });
      return true;
    }
  } else if (!value) {
    await ctx.reply('❌ مقدار وارد شده نمی‌تواند خالی باشد:', { reply_markup: cancelKeyboard() });
    return true;
  }

  if (field === 'password') {
    try {
      await ctx.api.deleteMessage(ctx.chat.id, ctx.message.message_id);
    } catch {}
  }

  panelService.updatePanel(panelId, { [field]: value });
  const xuiService = require('../../../services/xuiService');
  xuiService.clearSession(panelId);
  logAdminAction(ctx.dbUser.id, 'edit_panel', 'panel', panelId, `Updated panel ${field}`);
  ctx.clearSession();

  await ctx.reply('✅ اطلاعات پنل بروزرسانی شد.', {
    reply_markup: panelActionsKeyboard(panelId),
  });
  return true;
}

/**
 * Confirm panel deletion
 */
async function handleConfirmDeletePanel(ctx, panelId) {
  const panel = panelService.getPanelById(panelId);
  if (!panel) return;

  panelService.deletePanel(panelId);
  logAdminAction(ctx.dbUser.id, 'delete_panel', 'panel', panelId, `Deleted panel: ${panel.name}`);

  await ctx.editMessageText(`✅ پنل <b>${escapeHtml(panel.name)}</b> حذف شد.`, { parse_mode: 'HTML' });
  await handlePanelsList(ctx);
}

module.exports = {
  PANEL_STATES,
  handleAdminPanel,
  handlePanelsList,
  handlePanelView,
  handleAddPanel,
  handlePanelUrlInput,
  handlePanelNameInput,
  handlePanelUsernameInput,
  handlePanelPasswordInput,
  handleTestPanel,
  handleSyncInbounds,
  handlePanelInbounds,
  handleDeletePanel,
  handleConfirmDeletePanel,
  handleEditPanel,
  handleEditPanelField,
  handleEditPanelInput,
};
