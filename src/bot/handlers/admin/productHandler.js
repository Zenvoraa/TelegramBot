'use strict';

const { getAllProducts, getProductById, createProduct, updateProduct, deleteProduct, setProductInbounds, getProductsWithInboundCount, getProductInboundIds, isProductInStock, getRemainingStock } = require('../../../services/productService');
const panelService = require('../../../services/panelService');
const { logAdminAction } = require('../../../services/settingsService');
const { formatPrice, escapeHtml } = require('../../../utils/helpers');
const { productsListKeyboard, productActionsKeyboard, inboundSelectionKeyboard, cancelKeyboard } = require('../../keyboards');
const { InlineKeyboard } = require('grammy');
const logger = require('../../../utils/logger');

const PRODUCT_STATES = {
  ADDING_NAME: 'admin:product:adding_name',
  ADDING_TRAFFIC: 'admin:product:adding_traffic',
  ADDING_DURATION: 'admin:product:adding_duration',
  ADDING_PRICE: 'admin:product:adding_price',
  ADDING_STOCK: 'admin:product:adding_stock',
  SELECTING_PANEL: 'admin:product:selecting_panel',
  EDITING_VALUE: 'admin:product:editing_value',
};

/**
 * Show products list
 */
async function handleProductsList(ctx) {
  const products = getProductsWithInboundCount();
  let text = `💰 <b>محصولات</b>\n\nتعداد: ${products.length}`;

  await ctx.editMessageText(text, {
    parse_mode: 'HTML',
    reply_markup: productsListKeyboard(products),
  });
}

/**
 * Show product details
 */
async function handleProductView(ctx, productId) {
  const product = getProductById(productId);
  if (!product) {
    await ctx.answerCallbackQuery('محصول یافت نشد!');
    return;
  }

  const statusIcon = product.status === 'active' ? '🟢' : '🔴';
  const remaining = getRemainingStock(product);
  const inStock = isProductInStock(product);

  let text = `📦 <b>${escapeHtml(product.name)}</b>\n\n`;
  text += `${statusIcon} وضعیت: <b>${product.status === 'active' ? 'فعال' : 'غیرفعال'}</b>\n`;
  text += `💾 حجم: <b>${product.traffic_gb} GB</b>\n`;
  text += `⏱ مدت: <b>${product.duration_days} روز</b>\n`;
  text += `💰 قیمت: <b>${formatPrice(product.price)}</b>\n`;
  if (product.stock_limit && product.stock_limit > 0) {
    text += `📊 ظرفیت: <b>${product.stock_limit} عدد</b> (فروخته: ${product.sold_count || 0} | باقیمانده: ${remaining}) ${inStock ? '🟢' : '❌ ناموجود'}\n`;
  } else {
    text += `📊 ظرفیت: <b>نامحدود</b> (فروخته: ${product.sold_count || 0})\n`;
  }
  if (product.panel_id) {
    const panel = panelService.getPanelById(product.panel_id);
    text += `🖥 پنل: <b>${escapeHtml(panel ? panel.name : '---')}</b>\n`;
  }
  text += `📡 Inboundها: <b>${product.inbounds ? product.inbounds.length : 0}</b>\n`;

  if (product.inbounds && product.inbounds.length > 0) {
    text += '\nInboundهای انتخاب‌شده:\n';
    for (const ib of product.inbounds) {
      text += `  🔹 ${escapeHtml(ib.name)} (${escapeHtml(ib.protocol)})\n`;
    }
  }

  await ctx.editMessageText(text, {
    parse_mode: 'HTML',
    reply_markup: productActionsKeyboard(productId),
  });
}

/**
 * Start add product flow
 */
async function handleAddProduct(ctx) {
  ctx.setSession({
    state: PRODUCT_STATES.ADDING_NAME,
    data: {},
  });

  await ctx.editMessageText(
    `➕ <b>افزودن محصول جدید</b>\n\n<b>مرحله ۱/۶:</b> نام محصول را وارد کنید:\n\n<i>مثال: 100GB / 30 Days</i>`,
    { parse_mode: 'HTML', reply_markup: cancelKeyboard() }
  );
}

/**
 * Handle product name input
 */
async function handleProductNameInput(ctx) {
  const session = ctx.session;
  if (session.state !== PRODUCT_STATES.ADDING_NAME) return false;

  const name = ctx.message.text.trim();
  if (!name || name.length < 3) {
    await ctx.reply('❌ نام معتبر نیست (حداقل 3 کاراکتر):', { reply_markup: cancelKeyboard() });
    return true;
  }

  ctx.setSession({ state: PRODUCT_STATES.ADDING_TRAFFIC, data: { ...session.data, name } });
  await ctx.reply(`✅ نام: <b>${escapeHtml(name)}</b>\n\n<b>مرحله ۲/۶:</b> حجم را به GB وارد کنید:\n<i>مثال: 100</i>`, {
    parse_mode: 'HTML', reply_markup: cancelKeyboard()
  });
  return true;
}

/**
 * Handle product traffic input
 */
async function handleProductTrafficInput(ctx) {
  const session = ctx.session;
  if (session.state !== PRODUCT_STATES.ADDING_TRAFFIC) return false;

  const trafficGB = parseInt(ctx.message.text.trim());
  if (isNaN(trafficGB) || trafficGB <= 0) {
    await ctx.reply('❌ مقدار معتبر نیست. یک عدد صحیح مثبت وارد کنید:', { reply_markup: cancelKeyboard() });
    return true;
  }

  ctx.setSession({ state: PRODUCT_STATES.ADDING_DURATION, data: { ...session.data, traffic_gb: trafficGB } });
  await ctx.reply(`✅ حجم: <b>${trafficGB} GB</b>\n\n<b>مرحله ۳/۶:</b> مدت را به روز وارد کنید:\n<i>مثال: 30</i>`, {
    parse_mode: 'HTML', reply_markup: cancelKeyboard()
  });
  return true;
}

/**
 * Handle product duration input
 */
async function handleProductDurationInput(ctx) {
  const session = ctx.session;
  if (session.state !== PRODUCT_STATES.ADDING_DURATION) return false;

  const days = parseInt(ctx.message.text.trim());
  if (isNaN(days) || days <= 0) {
    await ctx.reply('❌ مقدار معتبر نیست:', { reply_markup: cancelKeyboard() });
    return true;
  }

  ctx.setSession({ state: PRODUCT_STATES.ADDING_PRICE, data: { ...session.data, duration_days: days } });
  await ctx.reply(`✅ مدت: <b>${days} روز</b>\n\n<b>مرحله ۴/۶:</b> قیمت را به تومان وارد کنید:\n<i>مثال: 500000</i>`, {
    parse_mode: 'HTML', reply_markup: cancelKeyboard()
  });
  return true;
}

/**
 * Handle product price input - then select panel
 */
async function handleProductPriceInput(ctx) {
  const session = ctx.session;
  if (session.state !== PRODUCT_STATES.ADDING_PRICE) return false;

  const price = parseInt(ctx.message.text.trim().replace(/,/g, ''));
  if (isNaN(price) || price <= 0) {
    await ctx.reply('❌ قیمت معتبر نیست:', { reply_markup: cancelKeyboard() });
    return true;
  }

  ctx.setSession({ state: PRODUCT_STATES.ADDING_STOCK, data: { ...session.data, price } });

  const kb = new InlineKeyboard()
    .text('♾ نامحدود', 'admin:product:stock_unlimited')
    .text('❌ لغو', 'cancel');

  await ctx.reply(
    `✅ قیمت: <b>${formatPrice(price)}</b>\n\n<b>مرحله ۵/۶:</b> ظرفیت فروش (تعداد) را وارد کنید:\n<i>مثال: 50 (یا عدد 0 برای نامحدود)</i>`,
    { parse_mode: 'HTML', reply_markup: kb }
  );
  return true;
}

/**
 * Helper to move to panel selection step after stock is chosen
 */
async function promptProductPanelSelection(ctx, stockLimit) {
  const session = ctx.session;
  const panels = panelService.getAllPanels();
  if (panels.length === 0) {
    await ctx.reply('❌ هیچ پنلی تعریف نشده. ابتدا یک پنل اضافه کنید.');
    ctx.clearSession();
    return;
  }

  ctx.setSession({
    state: PRODUCT_STATES.SELECTING_PANEL,
    data: { ...session.data, stock_limit: stockLimit },
  });

  const kb = new InlineKeyboard();
  for (const p of panels) {
    kb.text(`🖥 ${p.name}`, `admin:product:setpanel:${p.id}`).row();
  }
  kb.text('❌ لغو', 'cancel');

  const stockLabel = stockLimit ? `${stockLimit} عدد` : 'نامحدود';
  await ctx.reply(
    `✅ ظرفیت: <b>${stockLabel}</b>\n\n<b>مرحله ۶/۶:</b> پنل X-UI را انتخاب کنید:`,
    { parse_mode: 'HTML', reply_markup: kb }
  );
}

/**
 * Handle product stock limit input
 */
async function handleProductStockInput(ctx) {
  const session = ctx.session;
  if (session.state !== PRODUCT_STATES.ADDING_STOCK) return false;

  const raw = parseInt(ctx.message.text.trim(), 10);
  if (isNaN(raw) || raw < 0) {
    await ctx.reply('❌ مقدار معتبر نیست. یک عدد صحیح مثبت (یا 0 برای نامحدود) وارد کنید:', {
      reply_markup: cancelKeyboard(),
    });
    return true;
  }

  const stockLimit = raw === 0 ? null : raw;
  await promptProductPanelSelection(ctx, stockLimit);
  return true;
}

/**
 * Handle unlimited stock button
 */
async function handleProductStockUnlimited(ctx) {
  const session = ctx.session;
  if (session.state !== PRODUCT_STATES.ADDING_STOCK) return;

  await ctx.answerCallbackQuery();
  await promptProductPanelSelection(ctx, null);
}

/**
 * Panel selected for product - now select inbounds
 */
async function handleProductSetPanel(ctx, panelId) {
  const session = ctx.session;
  if (session.state !== PRODUCT_STATES.SELECTING_PANEL) return;

  await ctx.answerCallbackQuery();

  const panel = panelService.getPanelById(panelId);
  if (!panel) {
    await ctx.reply('❌ پنل یافت نشد.');
    return;
  }

  const inbounds = panelService.getInboundsByPanelId(panelId);
  if (inbounds.length === 0) {
    await ctx.reply('❌ این پنل Inbound ندارد. ابتدا Inboundها را sync کنید.', {
      reply_markup: cancelKeyboard()
    });
    return;
  }

  // Create the product
  const { name, traffic_gb, duration_days, price, stock_limit } = session.data;
  const productId = createProduct({ name, traffic_gb, duration_days, price, panel_id: panelId, stock_limit });

  ctx.setSession({
    state: 'admin:product:selecting_inbounds',
    data: { productId, panelId, selectedInboundIds: [] },
  });

  const kb = inboundSelectionKeyboard(inbounds, [], productId);

  await ctx.editMessageText(
    `✅ محصول ساخته شد!\n\n` +
    `🖥 پنل: <b>${panel.name}</b>\n\n` +
    `📡 <b>انتخاب Inboundها:</b>\n\n` +
    `Inboundهایی که می‌خواهید برای این محصول استفاده شوند را انتخاب کنید:`,
    {
      parse_mode: 'HTML',
      reply_markup: kb,
    }
  );
}

/**
 * Toggle inbound selection for product
 */
async function handleToggleInbound(ctx, inboundId, productId) {
  const session = ctx.session;
  await ctx.answerCallbackQuery();

  let selectedIds = session.data.selectedInboundIds || getProductInboundIds(productId);

  if (selectedIds.includes(inboundId)) {
    selectedIds = selectedIds.filter((id) => id !== inboundId);
  } else {
    selectedIds.push(inboundId);
  }

  ctx.setSession({
    ...session,
    data: { ...session.data, selectedInboundIds: selectedIds },
  });

  const panelId = session.data.panelId;
  const inbounds = panelService.getInboundsByPanelId(panelId);

  await ctx.editMessageReplyMarkup({
    reply_markup: inboundSelectionKeyboard(inbounds, selectedIds, productId),
  });
}

/**
 * Save inbound selection for product
 */
async function handleSaveProductInbounds(ctx, productId) {
  const session = ctx.session;
  await ctx.answerCallbackQuery();

  const selectedIds = session.data.selectedInboundIds || [];

  if (selectedIds.length === 0) {
    await ctx.answerCallbackQuery('حداقل یک Inbound باید انتخاب شود!', { show_alert: true });
    return;
  }

  setProductInbounds(productId, selectedIds);

  const product = getProductById(productId);
  logAdminAction(ctx.dbUser.id, 'create_product', 'product', productId, `Created product: ${product?.name}`);

  ctx.clearSession();

  await ctx.editMessageText(
    `✅ <b>محصول با موفقیت ذخیره شد!</b>\n\n` +
    `📦 نام: <b>${product?.name}</b>\n` +
    `📡 تعداد Inbound: <b>${selectedIds.length}</b>`,
    {
      parse_mode: 'HTML',
      reply_markup: productActionsKeyboard(productId),
    }
  );
}

/**
 * Show inbound selection for editing
 */
async function handleProductInbounds(ctx, productId) {
  const product = getProductById(productId);
  if (!product) return;

  const inbounds = panelService.getInboundsByPanelId(product.panel_id);
  const selectedIds = getProductInboundIds(productId);

  ctx.setSession({
    state: 'admin:product:selecting_inbounds',
    data: { productId, panelId: product.panel_id, selectedInboundIds: selectedIds },
  });

  await ctx.editMessageText(
    `📡 <b>انتخاب Inboundها - ${product.name}</b>\n\nInboundهای مورد استفاده را انتخاب کنید:`,
    {
      parse_mode: 'HTML',
      reply_markup: inboundSelectionKeyboard(inbounds, selectedIds, productId),
    }
  );
}

/**
 * Show edit product menu
 */
async function handleEditProduct(ctx, productId) {
  const product = getProductById(productId);
  if (!product) {
    await ctx.answerCallbackQuery('محصول یافت نشد!');
    return;
  }

  await ctx.answerCallbackQuery().catch(() => {});
  const toggleText = product.status === 'active' ? '🔴 غیرفعال کردن' : '🟢 فعال کردن';

  await ctx.editMessageText(
    `✏️ <b>ویرایش محصول: ${escapeHtml(product.name)}</b>\n\nکدام مورد را می‌خواهید ویرایش کنید؟`,
    {
      parse_mode: 'HTML',
      reply_markup: new InlineKeyboard()
        .text('📝 نام', `admin:product:editfield:${productId}:name`)
        .text('💾 حجم (GB)', `admin:product:editfield:${productId}:traffic_gb`)
        .row()
        .text('⏱ مدت (روز)', `admin:product:editfield:${productId}:duration_days`)
        .text('💰 قیمت', `admin:product:editfield:${productId}:price`)
        .row()
        .text('📦 ظرفیت (تعداد)', `admin:product:editfield:${productId}:stock_limit`)
        .text(toggleText, `admin:product:toggle:${productId}`)
        .row()
        .text('🔙 بازگشت', `admin:product:${productId}`),
    }
  );
}

/**
 * Prompt for edited product field value
 */
async function handleEditProductField(ctx, productId, field) {
  const product = getProductById(productId);
  if (!product) {
    await ctx.answerCallbackQuery('محصول یافت نشد!');
    return;
  }

  await ctx.answerCallbackQuery().catch(() => {});

  const labels = {
    name: 'نام جدید محصول را وارد کنید:',
    traffic_gb: 'حجم جدید را به GB وارد کنید (عدد صحیح):',
    duration_days: 'مدت جدید را به روز وارد کنید (عدد صحیح):',
    price: 'قیمت جدید را به تومان وارد کنید:',
    stock_limit: 'ظرفیت فروش جدید را به عدد وارد کنید (یا 0 برای نامحدود):',
  };

  ctx.setSession({
    state: PRODUCT_STATES.EDITING_VALUE,
    data: { productId, field },
  });

  await ctx.editMessageText(
    `✏️ <b>ویرایش ${escapeHtml(product.name)}</b>\n\n${labels[field] || 'مقدار جدید را وارد کنید:'}`,
    {
      parse_mode: 'HTML',
      reply_markup: cancelKeyboard(),
    }
  );
}

/**
 * Save edited product field value
 */
async function handleEditProductInput(ctx) {
  const session = ctx.session;
  if (session.state !== PRODUCT_STATES.EDITING_VALUE) return false;

  const { productId, field } = session.data;
  const raw = ctx.message.text.trim();
  let parsedValue = raw;

  if (field === 'stock_limit') {
    const stockNum = parseInt(raw.replace(/,/g, ''), 10);
    if (isNaN(stockNum) || stockNum < 0) {
      await ctx.reply('❌ مقدار باید یک عدد صحیح مثبت (یا 0 برای نامحدود) باشد:', { reply_markup: cancelKeyboard() });
      return true;
    }
    parsedValue = stockNum === 0 ? null : stockNum;
  } else if (['traffic_gb', 'duration_days', 'price'].includes(field)) {
    parsedValue = parseInt(raw.replace(/,/g, ''), 10);
    if (isNaN(parsedValue) || parsedValue <= 0) {
      await ctx.reply('❌ مقدار باید یک عدد صحیح مثبت باشد:', { reply_markup: cancelKeyboard() });
      return true;
    }
  } else if (!raw || raw.length < 2) {
    await ctx.reply('❌ مقدار وارد شده معتبر نیست:', { reply_markup: cancelKeyboard() });
    return true;
  }

  updateProduct(productId, { [field]: parsedValue });
  logAdminAction(ctx.dbUser.id, 'edit_product', 'product', productId, `Updated ${field} to ${parsedValue}`);
  ctx.clearSession();

  await ctx.reply('✅ محصول بروزرسانی شد.', {
    reply_markup: productActionsKeyboard(productId),
  });
  return true;
}

/**
 * Toggle product status
 */
async function handleToggleProductStatus(ctx, productId) {
  const product = getProductById(productId);
  if (!product) return;

  const newStatus = product.status === 'active' ? 'inactive' : 'active';
  updateProduct(productId, { status: newStatus });

  await ctx.answerCallbackQuery(`وضعیت به ${newStatus === 'active' ? 'فعال' : 'غیرفعال'} تغییر کرد.`);
  await handleProductView(ctx, productId);
}

/**
 * Delete product
 */
async function handleDeleteProduct(ctx, productId) {
  const product = getProductById(productId);
  if (!product) return;

  await ctx.editMessageText(
    `🗑 <b>حذف محصول</b>\n\nآیا مطمئن هستید که می‌خواهید محصول <b>${escapeHtml(product.name)}</b> را حذف کنید?`,
    {
      parse_mode: 'HTML',
      reply_markup: new InlineKeyboard()
        .text('✅ حذف', `admin:product:confirm_delete:${productId}`)
        .text('❌ لغو', `admin:product:${productId}`),
    }
  );
}

/**
 * Confirm product deletion
 */
async function handleConfirmDeleteProduct(ctx, productId) {
  const product = getProductById(productId);
  if (!product) return;

  deleteProduct(productId);
  logAdminAction(ctx.dbUser.id, 'delete_product', 'product', productId, `Deleted: ${product.name}`);

  await ctx.editMessageText(`✅ محصول <b>${escapeHtml(product.name)}</b> حذف شد.`, { parse_mode: 'HTML' });
  await handleProductsList(ctx);
}

module.exports = {
  PRODUCT_STATES,
  handleProductsList,
  handleProductView,
  handleAddProduct,
  handleProductNameInput,
  handleProductTrafficInput,
  handleProductDurationInput,
  handleProductPriceInput,
  handleProductStockInput,
  handleProductStockUnlimited,
  handleProductSetPanel,
  handleToggleInbound,
  handleSaveProductInbounds,
  handleProductInbounds,
  handleToggleProductStatus,
  handleEditProduct,
  handleEditProductField,
  handleEditProductInput,
  handleDeleteProduct,
  handleConfirmDeleteProduct,
};
