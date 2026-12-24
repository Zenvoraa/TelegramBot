'use strict';

const { Bot, session } = require('grammy');
const logger = require('../utils/logger');
const { authMiddleware, adminOnlyMiddleware, sessionMiddleware, rateLimitMiddleware, errorHandlerMiddleware } = require('./middlewares');

// User handlers
const { handleStart, handleHelp, handleProfile, handleSupport, handleSupportMessage } = require('./handlers/user/commonHandler');
const { handleBuyService, handleProductSelected, handleClientNameInput, handleDiscountInput, handleSkipDiscount, handleProceedPayment, handleReceiptUpload, BUY_STATES } = require('./handlers/user/buyHandler');
const { handleMyServices, handleServiceView, handleServiceConfigs, handleConfigDetail, handleCopyConfig, handleConfigQR, handleServiceSubscription, handleServiceSubQR, handleAllQRCodes, handleAddTraffic, handleAddTrafficInput, handleRenewService, handleServiceStatus } = require('./handlers/user/serviceHandler');

// Admin handlers
const { handleAdminPanel, handlePanelsList, handlePanelView, handleAddPanel, handlePanelUrlInput, handlePanelNameInput, handlePanelUsernameInput, handlePanelPasswordInput, handleTestPanel, handleSyncInbounds, handlePanelInbounds, handleDeletePanel, handleConfirmDeletePanel, handleEditPanel, handleEditPanelField, handleEditPanelInput, PANEL_STATES } = require('./handlers/admin/panelHandler');
const { handleProductsList, handleProductView, handleAddProduct, handleProductNameInput, handleProductTrafficInput, handleProductDurationInput, handleProductPriceInput, handleProductStockInput, handleProductStockUnlimited, handleProductSetPanel, handleToggleInbound, handleSaveProductInbounds, handleProductInbounds, handleToggleProductStatus, handleEditProduct, handleEditProductField, handleEditProductInput, handleDeleteProduct, handleConfirmDeleteProduct, PRODUCT_STATES } = require('./handlers/admin/productHandler');
const { handlePaymentsList, handlePaymentView, handleApprovePayment, handleApprovePaymentByOrder, handleRejectPayment, handleRejectPaymentByOrder, handleRejectConfirm, handleRetryProvisioning, handleOrdersList, handleOrderView } = require('./handlers/admin/paymentHandler');
const { handleDiscountsList, handleDiscountView, handleAddDiscount, handleDiscountCodeInput, handleDiscountTypeSelect, handleDiscountValueInput, handleDiscountMaxUsesInput, handleDiscountExpiryInput, handleToggleDiscountStatus, handleDeleteDiscount, handleConfirmDeleteDiscount, DISCOUNT_STATES } = require('./handlers/admin/discountHandler');
const {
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
} = require('./handlers/admin/adminHandler');
const {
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
} = require('./handlers/admin/testAccountHandler');
const { adminPanelKeyboard, mainMenuKeyboard, adminMainMenuKeyboard } = require('./keyboards');

/**
 * Create and configure the bot
 */
function createBot() {
  const token = process.env.BOT_TOKEN;
  if (!token) throw new Error('BOT_TOKEN is not set!');

  const bot = new Bot(token);

  // Global middlewares
  bot.use(errorHandlerMiddleware);
  bot.use(rateLimitMiddleware);
  bot.use(sessionMiddleware);
  bot.use(authMiddleware);

  // Global bot error handler
  bot.catch((err) => {
    logger.error('Telegram Bot Error:', {
      errorType: err.error?.name || err.name,
      updateId: err.ctx?.update?.update_id,
      userId: err.ctx?.from?.id,
    });
  });

  // ========================
  // Commands
  // ========================
  bot.command('start', handleStart);
  bot.command('help', handleHelp);
  bot.command('profile', handleProfile);
  bot.command('services', handleMyServices);
  bot.command('admin', async (ctx) => {
    if (!ctx.isAdmin) return;
    await handleAdminPanel(ctx);
  });

  // ========================
  // Reply Keyboard Texts
  // ========================
  bot.hears('🛒 خرید سرویس', handleBuyService);
  bot.hears('📦 سرویس‌های من', handleMyServices);
  bot.hears('🧪 اکانت تست', handleUserTestAccount);
  bot.hears('👤 پروفایل', handleProfile);
  bot.hears('📞 پشتیبانی', handleSupport);
  bot.hears('🛠 پنل مدیریت', async (ctx) => {
    if (!ctx.isAdmin) return;
    await ctx.reply('🛠 پنل مدیریت', { reply_markup: adminPanelKeyboard });
  });

  // ========================
  // Callback Query Router
  // ========================
  bot.on('callback_query:data', async (ctx) => {
    const data = ctx.callbackQuery.data;

    try {
      // ---- Cancel ----
      if (data === 'cancel') {
        ctx.clearSession();
        await ctx.answerCallbackQuery('لغو شد.');
        try {
          await ctx.editMessageText('❌ عملیات لغو شد.');
        } catch {}
        return;
      }

      if (data === 'check_membership') {
        await ctx.answerCallbackQuery('✅ عضویت تأیید شد!').catch(() => {});
        await handleStart(ctx);
        return;
      }

      if (data === 'user:testacc:claim') {
        await handleUserTestAccountClaim(ctx);
        return;
      }

      if (data === 'back:main') {
        await ctx.answerCallbackQuery();
        const menu = ctx.isAdmin ? adminMainMenuKeyboard : mainMenuKeyboard;
        await ctx.reply('منوی اصلی:', { reply_markup: menu });
        return;
      }

      if (data === 'admin:back') {
        await ctx.answerCallbackQuery();
        await ctx.editMessageText('🛠 پنل مدیریت:', { reply_markup: adminPanelKeyboard });
        return;
      }

      // ---- Buy Flow ----
      if (data.startsWith('buy:product:')) {
        const productId = parseInt(data.split(':')[2]);
        await handleProductSelected(ctx, productId);
        return;
      }
      if (data === 'buy:nodiscount') {
        await handleSkipDiscount(ctx);
        return;
      }
      if (data === 'buy:proceed_payment') {
        await handleProceedPayment(ctx);
        return;
      }

      // ---- User Services ----
      if (data.startsWith('service:view:')) {
        const sid = parseInt(data.split(':')[2]);
        await handleServiceView(ctx, sid);
        return;
      }
      if (data.startsWith('service:configs:')) {
        const sid = parseInt(data.split(':')[2]);
        await handleServiceConfigs(ctx, sid);
        return;
      }
      if (data.startsWith('service:config:')) {
        const cid = parseInt(data.split(':')[2]);
        await handleConfigDetail(ctx, cid);
        return;
      }
      if (data.startsWith('service:copyconfig:')) {
        const cid = parseInt(data.split(':')[2]);
        await handleCopyConfig(ctx, cid);
        return;
      }
      if (data.startsWith('service:qrconfig:')) {
        const cid = parseInt(data.split(':')[2]);
        await handleConfigQR(ctx, cid);
        return;
      }
      if (data.startsWith('service:sub:')) {
        const sid = parseInt(data.split(':')[2]);
        await handleServiceSubscription(ctx, sid);
        return;
      }
      if (data.startsWith('service:subqr:')) {
        const sid = parseInt(data.split(':')[2]);
        await handleServiceSubQR(ctx, sid);
        return;
      }
      if (data.startsWith('service:qr:')) {
        const sid = parseInt(data.split(':')[2]);
        await handleAllQRCodes(ctx, sid);
        return;
      }
      if (data.startsWith('service:addtraffic:')) {
        const sid = parseInt(data.split(':')[2]);
        await handleAddTraffic(ctx, sid);
        return;
      }
      if (data.startsWith('service:renew:')) {
        const sid = parseInt(data.split(':')[2]);
        await handleRenewService(ctx, sid);
        return;
      }
      if (data.startsWith('service:status:')) {
        const sid = parseInt(data.split(':')[2]);
        await handleServiceStatus(ctx, sid);
        return;
      }
      if (data === 'service:back') {
        await handleMyServices(ctx);
        return;
      }

      // ---- Admin Guards ----
      if (data.startsWith('admin:') && !ctx.isAdmin) {
        await ctx.answerCallbackQuery('⛔ دسترسی ندارید!', { show_alert: true });
        return;
      }

      // ---- Admin Main Sections ----
      if (data === 'admin:users') { await handleUsersList(ctx); return; }
      if (data === 'admin:orders') { await handleOrdersList(ctx); return; }
      if (data === 'admin:payments') { await handlePaymentsList(ctx); return; }
      if (data === 'admin:services') { await handleAdminServicesList(ctx); return; }
      if (data === 'admin:panels') { await handlePanelsList(ctx); return; }
      if (data === 'admin:inbounds') { await handleAdminAllInbounds(ctx); return; }
      if (data === 'admin:products') { await handleProductsList(ctx); return; }
      if (data === 'admin:test_account') { await handleAdminTestAccount(ctx); return; }
      if (data === 'admin:discounts') { await handleDiscountsList(ctx); return; }
      if (data === 'admin:stats') { await handleStats(ctx); return; }
      if (data === 'admin:logs') { await handleLogs(ctx); return; }
      if (data === 'admin:settings') { await handleSettings(ctx); return; }
      if (data === 'admin:broadcast') { await handleBroadcast(ctx); return; }

      // ---- Admin Panels ----
      if (data === 'admin:panel:add') { await handleAddPanel(ctx); return; }
      if (data.startsWith('admin:panel:test:')) {
        const pid = parseInt(data.split(':')[3]);
        await handleTestPanel(ctx, pid);
        return;
      }
      if (data.startsWith('admin:panel:sync:')) {
        const pid = parseInt(data.split(':')[3]);
        await handleSyncInbounds(ctx, pid);
        return;
      }
      if (data.startsWith('admin:panel:inbounds:')) {
        const pid = parseInt(data.split(':')[3]);
        await handlePanelInbounds(ctx, pid);
        return;
      }
      if (data.startsWith('admin:panel:editfield:')) {
        const parts = data.split(':');
        const pid = parseInt(parts[3]);
        const field = parts[4];
        await handleEditPanelField(ctx, pid, field);
        return;
      }
      if (data.startsWith('admin:panel:edit:')) {
        const pid = parseInt(data.split(':')[3]);
        await handleEditPanel(ctx, pid);
        return;
      }
      if (data.startsWith('admin:panel:delete:')) {
        const pid = parseInt(data.split(':')[3]);
        await handleDeletePanel(ctx, pid);
        return;
      }
      if (data.startsWith('admin:panel:confirm_delete:')) {
        const pid = parseInt(data.split(':')[3]);
        await handleConfirmDeletePanel(ctx, pid);
        return;
      }
      if (data.startsWith('admin:panel:')) {
        const pid = parseInt(data.split(':')[2]);
        if (!isNaN(pid)) { await handlePanelView(ctx, pid); return; }
      }

      // ---- Admin Products ----
      if (data === 'admin:product:add') { await handleAddProduct(ctx); return; }
      if (data === 'admin:product:stock_unlimited') { await handleProductStockUnlimited(ctx); return; }
      if (data.startsWith('admin:product:setpanel:')) {
        const pid = parseInt(data.split(':')[3]);
        await handleProductSetPanel(ctx, pid);
        return;
      }
      if (data.startsWith('admin:inbound:toggle:')) {
        const parts = data.split(':');
        const inboundId = parseInt(parts[3]);
        const productId = parseInt(parts[4]);
        await handleToggleInbound(ctx, inboundId, productId);
        return;
      }
      if (data.startsWith('admin:inbound:save:')) {
        const productId = parseInt(data.split(':')[3]);
        await handleSaveProductInbounds(ctx, productId);
        return;
      }
      if (data.startsWith('admin:product:inbounds:')) {
        const pid = parseInt(data.split(':')[3]);
        await handleProductInbounds(ctx, pid);
        return;
      }
      if (data.startsWith('admin:product:editfield:')) {
        const parts = data.split(':');
        const pid = parseInt(parts[3]);
        const field = parts[4];
        await handleEditProductField(ctx, pid, field);
        return;
      }
      if (data.startsWith('admin:product:edit:')) {
        const pid = parseInt(data.split(':')[3]);
        await handleEditProduct(ctx, pid);
        return;
      }
      if (data.startsWith('admin:product:toggle:')) {
        const pid = parseInt(data.split(':')[3]);
        await handleToggleProductStatus(ctx, pid);
        return;
      }
      if (data.startsWith('admin:product:delete:')) {
        const pid = parseInt(data.split(':')[3]);
        await handleDeleteProduct(ctx, pid);
        return;
      }
      if (data.startsWith('admin:product:confirm_delete:')) {
        const pid = parseInt(data.split(':')[3]);
        await handleConfirmDeleteProduct(ctx, pid);
        return;
      }
      if (data.startsWith('admin:product:')) {
        const pid = parseInt(data.split(':')[2]);
        if (!isNaN(pid)) { await handleProductView(ctx, pid); return; }
      }

      // ---- Admin Payments ----
      if (data.startsWith('admin:payment:view:')) {
        const pid = parseInt(data.split(':')[3]);
        await handlePaymentView(ctx, pid);
        return;
      }
      if (data.startsWith('admin:payment:approve:')) {
        const pid = parseInt(data.split(':')[3]);
        await handleApprovePayment(ctx, pid);
        return;
      }
      if (data.startsWith('admin:payment:approve_by_order:')) {
        const oid = parseInt(data.split(':')[3]);
        await handleApprovePaymentByOrder(ctx, oid);
        return;
      }
      if (data.startsWith('admin:payment:reject:')) {
        const pid = parseInt(data.split(':')[3]);
        await handleRejectPayment(ctx, pid);
        return;
      }
      if (data.startsWith('admin:payment:reject_by_order:')) {
        const oid = parseInt(data.split(':')[3]);
        await handleRejectPaymentByOrder(ctx, oid);
        return;
      }
      if (data.startsWith('admin:payment:reject_confirm:')) {
        const pid = parseInt(data.split(':')[3]);
        await handleRejectConfirm(ctx, pid, null);
        return;
      }

      // ---- Admin Orders ----
      if (data.startsWith('admin:order:retry:')) {
        const oid = parseInt(data.split(':')[3]);
        await handleRetryProvisioning(ctx, oid);
        return;
      }
      if (data.startsWith('admin:order:')) {
        const oid = parseInt(data.split(':')[2]);
        if (!isNaN(oid)) { await handleOrderView(ctx, oid); return; }
      }
      // ---- Admin Services & Manual Grant ----
      if (data === 'admin:service:manual_add') { await handleAdminManualServiceStart(ctx); return; }
      if (data === 'admin:service:manual_self') { await handleAdminManualServiceSelf(ctx); return; }
      if (data.startsWith('admin:service:manual_prod:')) {
        const pid = parseInt(data.split(':')[3]);
        await handleAdminManualServiceProduct(ctx, pid);
        return;
      }
      if (data.startsWith('admin:service:addtraffic:')) {
        const sid = parseInt(data.split(':')[3]);
        await handleAdminServiceEditPrompt(ctx, sid, 'addtraffic');
        return;
      }
      if (data.startsWith('admin:service:renew:')) {
        const sid = parseInt(data.split(':')[3]);
        await handleAdminServiceEditPrompt(ctx, sid, 'renew');
        return;
      }
      if (data.startsWith('admin:service:rename:')) {
        const sid = parseInt(data.split(':')[3]);
        await handleAdminServiceEditPrompt(ctx, sid, 'rename');
        return;
      }
      if (data.startsWith('admin:service:toggle:')) {
        const sid = parseInt(data.split(':')[3]);
        await handleAdminServiceToggle(ctx, sid);
        return;
      }
      if (data.startsWith('admin:service:resettraffic:')) {
        const sid = parseInt(data.split(':')[3]);
        await handleAdminServiceResetTraffic(ctx, sid);
        return;
      }
      if (data.startsWith('admin:service:delete:')) {
        const sid = parseInt(data.split(':')[3]);
        await handleAdminServiceDelete(ctx, sid);
        return;
      }
      if (data.startsWith('admin:service:confirm_delete:')) {
        const sid = parseInt(data.split(':')[3]);
        await handleAdminServiceConfirmDelete(ctx, sid, false);
        return;
      }
      if (data.startsWith('admin:service:force_delete:')) {
        const sid = parseInt(data.split(':')[3]);
        await handleAdminServiceConfirmDelete(ctx, sid, true);
        return;
      }
      if (data.startsWith('admin:service:')) {
        const sid = parseInt(data.split(':')[2]);
        if (!isNaN(sid)) { await handleAdminServiceView(ctx, sid); return; }
      }

      // ---- Admin Broadcast & Support ----
      if (data === 'admin:broadcast:confirm') {
        await handleBroadcastConfirm(ctx);
        return;
      }
      if (data.startsWith('admin:support:reply:')) {
        const tgId = parseInt(data.split(':')[3]);
        await handleSupportReplyStart(ctx, tgId);
        return;
      }

      // ---- Admin Test Account ----
      if (data === 'admin:testacc:toggle') { await handleAdminTestAccToggle(ctx); return; }
      if (data === 'admin:testacc:reset_count') { await handleAdminTestAccResetCount(ctx); return; }
      if (data === 'admin:testacc:recipients') { await handleAdminTestAccRecipients(ctx); return; }
      if (data.startsWith('admin:testacc:confirm_delete:')) {
        const serviceId = parseInt(data.split(':')[3], 10);
        if (Number.isInteger(serviceId)) await handleAdminTestAccDeleteConfirm(ctx, serviceId);
        return;
      }
      if (data.startsWith('admin:testacc:delete:')) {
        const serviceId = parseInt(data.split(':')[3], 10);
        if (Number.isInteger(serviceId)) await handleAdminTestAccDeletePrompt(ctx, serviceId);
        return;
      }
      if (data.startsWith('admin:testacc:recipient:')) {
        const serviceId = parseInt(data.split(':')[3], 10);
        if (Number.isInteger(serviceId)) await handleAdminTestAccRecipientView(ctx, serviceId);
        return;
      }
      if (data === 'admin:testacc:select_panel') { await handleAdminTestAccSelectPanel(ctx); return; }
      if (data === 'admin:testacc:inbsave') { await handleAdminTestAccInboundSave(ctx); return; }
      if (data.startsWith('admin:testacc:panel:')) {
        const pid = parseInt(data.split(':')[3]);
        await handleAdminTestAccPanelSelected(ctx, pid);
        return;
      }
      if (data.startsWith('admin:testacc:inbtoggle:')) {
        const ibid = parseInt(data.split(':')[3]);
        await handleAdminTestAccInboundToggle(ctx, ibid);
        return;
      }
      if (data.startsWith('admin:testacc:edit:')) {
        const field = data.split(':')[3];
        await handleAdminTestAccEditPrompt(ctx, field);
        return;
      }

      // ---- Admin Discounts ----
      if (data === 'admin:discount:add') { await handleAddDiscount(ctx); return; }
      if (data.startsWith('admin:discount:type:')) {
        const type = data.split(':')[3];
        await handleDiscountTypeSelect(ctx, type);
        return;
      }
      if (data.startsWith('admin:discount:activate:')) {
        const did = parseInt(data.split(':')[3]);
        await handleToggleDiscountStatus(ctx, did, 'active');
        return;
      }
      if (data.startsWith('admin:discount:deactivate:')) {
        const did = parseInt(data.split(':')[3]);
        await handleToggleDiscountStatus(ctx, did, 'inactive');
        return;
      }
      if (data.startsWith('admin:discount:delete:')) {
        const did = parseInt(data.split(':')[3]);
        await handleDeleteDiscount(ctx, did);
        return;
      }
      if (data.startsWith('admin:discount:confirm_delete:')) {
        const did = parseInt(data.split(':')[3]);
        await handleConfirmDeleteDiscount(ctx, did);
        return;
      }
      if (data.startsWith('admin:discount:')) {
        const did = parseInt(data.split(':')[2]);
        if (!isNaN(did)) { await handleDiscountView(ctx, did); return; }
      }

      // ---- Admin Users ----
      if (data.startsWith('admin:user:ban:')) {
        const uid = parseInt(data.split(':')[3]);
        await handleBanUser(ctx, uid);
        return;
      }
      if (data.startsWith('admin:user:unban:')) {
        const uid = parseInt(data.split(':')[3]);
        await handleUnbanUser(ctx, uid);
        return;
      }
      if (data.startsWith('admin:user:services:')) {
        const uid = parseInt(data.split(':')[3]);
        await handleUserServices(ctx, uid);
        return;
      }
      if (data.startsWith('admin:user:message:')) {
        const uid = parseInt(data.split(':')[3]);
        await handleAdminMessageUser(ctx, uid);
        return;
      }
      if (data.startsWith('admin:user:')) {
        const uid = parseInt(data.split(':')[2]);
        if (!isNaN(uid)) { await handleUserView(ctx, uid); return; }
      }

      // ---- Admin Settings ----
      if (data.startsWith('admin:settings:')) {
        const key = data.split(':')[2];
        await handleSettingChange(ctx, key);
        return;
      }

      // Unknown callback
      await ctx.answerCallbackQuery('❓ نامشخص');
    } catch (err) {
      logger.error('Callback error:', { data, error: err.message });
      try {
        await ctx.answerCallbackQuery('❌ خطایی رخ داد.', { show_alert: true });
      } catch {
        // Ignore if callback query was already answered or expired
      }
    }
  });

  // ========================
  // Message Handler (for state-based flows)
  // ========================
  bot.on('message', async (ctx) => {
    const session = ctx.session;

    if (!session || !session.state) {
      // No active session state, ignore
      return;
    }

    const state = session.state;

    // ---- Traffic Add-on Flow ----
    if (state === 'service:addtraffic:entering_gb') {
      const handled = await handleAddTrafficInput(ctx);
      if (handled) return;
    }

    // ---- Buy Flow ----
    if (state === BUY_STATES.ENTERING_CLIENT_NAME) {
      const handled = await handleClientNameInput(ctx);
      if (handled) return;
    }
    if (state === BUY_STATES.ENTERING_DISCOUNT) {
      if (ctx.message.text) {
        const handled = await handleDiscountInput(ctx);
        if (handled) return;
      }
    }
    if (state === BUY_STATES.UPLOADING_RECEIPT) {
      const handled = await handleReceiptUpload(ctx);
      if (handled) return;
    }

    // ---- Admin Panel Flow ----
    if (state === PANEL_STATES.ADDING_URL) {
      const handled = await handlePanelUrlInput(ctx);
      if (handled) return;
    }
    if (state === PANEL_STATES.ADDING_NAME) {
      const handled = await handlePanelNameInput(ctx);
      if (handled) return;
    }
    if (state === PANEL_STATES.ADDING_USERNAME) {
      const handled = await handlePanelUsernameInput(ctx);
      if (handled) return;
    }
    if (state === PANEL_STATES.ADDING_PASSWORD) {
      const handled = await handlePanelPasswordInput(ctx);
      if (handled) return;
    }
    if (state === PANEL_STATES.EDITING_VALUE) {
      const handled = await handleEditPanelInput(ctx);
      if (handled) return;
    }

    // ---- Admin Product Flow ----
    if (state === PRODUCT_STATES.ADDING_NAME) {
      const handled = await handleProductNameInput(ctx);
      if (handled) return;
    }
    if (state === PRODUCT_STATES.ADDING_TRAFFIC) {
      const handled = await handleProductTrafficInput(ctx);
      if (handled) return;
    }
    if (state === PRODUCT_STATES.ADDING_DURATION) {
      const handled = await handleProductDurationInput(ctx);
      if (handled) return;
    }
    if (state === PRODUCT_STATES.ADDING_PRICE) {
      const handled = await handleProductPriceInput(ctx);
      if (handled) return;
    }
    if (state === PRODUCT_STATES.ADDING_STOCK) {
      const handled = await handleProductStockInput(ctx);
      if (handled) return;
    }
    if (state === PRODUCT_STATES.EDITING_VALUE) {
      const handled = await handleEditProductInput(ctx);
      if (handled) return;
    }

    // ---- Admin Discount Flow ----
    if (state === DISCOUNT_STATES.ADDING_CODE) {
      const handled = await handleDiscountCodeInput(ctx);
      if (handled) return;
    }
    if (state === DISCOUNT_STATES.ADDING_VALUE) {
      const handled = await handleDiscountValueInput(ctx);
      if (handled) return;
    }
    if (state === DISCOUNT_STATES.ADDING_MAX_USES) {
      const handled = await handleDiscountMaxUsesInput(ctx);
      if (handled) return;
    }
    if (state === DISCOUNT_STATES.ADDING_EXPIRY) {
      const handled = await handleDiscountExpiryInput(ctx);
      if (handled) return;
    }

    // ---- Admin Reject Reason ----
    if (state === 'admin:payment:rejecting') {
      const { paymentId } = session.data;
      const rawReason = ctx.message.text?.trim();
      const reason = !rawReason || rawReason === '/skip' ? null : rawReason;
      ctx.clearSession();
      await handleRejectConfirm(ctx, paymentId, reason);
      return;
    }

    // ---- Support Flow ----
    if (state === 'support:writing') {
      const handled = await handleSupportMessage(ctx);
      if (handled) return;
    }

    // ---- Admin Broadcast ----
    if (state === 'admin:broadcast') {
      const handled = await handleBroadcastMessage(ctx);
      if (handled) return;
    }

    // ---- Admin Direct Message & Support Reply ----
    if (state === 'admin:user:messaging') {
      const handled = await handleAdminMessageUserInput(ctx);
      if (handled) return;
    }
    if (state === 'admin:support:replying') {
      const handled = await handleSupportReplyInput(ctx);
      if (handled) return;
    }

    // ---- Admin Service Edit & Manual Grant ----
    if (state === 'admin:service:editing') {
      const handled = await handleAdminServiceEditInput(ctx);
      if (handled) return;
    }
    if (state === 'admin:service:manual_user') {
      const handled = await handleAdminManualServiceUserInput(ctx);
      if (handled) return;
    }
    if (state === 'admin:service:manual_name') {
      const handled = await handleAdminManualServiceNameInput(ctx);
      if (handled) return;
    }

    // ---- Admin Test Account Edit ----
    if (state === TESTACC_STATES.EDITING_FIELD) {
      const handled = await handleAdminTestAccInput(ctx);
      if (handled) return;
    }

    // ---- Admin Settings Change ----
    if (state === 'admin:setting:changing') {
      const handled = await handleSettingChangeInput(ctx);
      if (handled) return;
    }
  });

  return bot;
}

module.exports = { createBot };
