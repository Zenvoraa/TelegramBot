'use strict';

const { InlineKeyboard, Keyboard } = require('grammy');

// =====================
// Main User Menu
// =====================
const mainMenuKeyboard = new Keyboard()
  .text('🛒 خرید سرویس').text('📦 سرویس‌های من')
  .row()
  .text('🧪 اکانت تست').text('👤 پروفایل')
  .row()
  .text('📞 پشتیبانی')
  .resized();

const adminMainMenuKeyboard = new Keyboard()
  .text('🛒 خرید سرویس').text('📦 سرویس‌های من')
  .row()
  .text('🧪 اکانت تست').text('🛠 پنل مدیریت')
  .row()
  .text('👤 پروفایل').text('📞 پشتیبانی')
  .resized();

// =====================
// Admin Panel Menu
// =====================
const adminPanelKeyboard = new InlineKeyboard()
  .text('👥 کاربران', 'admin:users').text('🛒 سفارش‌ها', 'admin:orders')
  .row()
  .text('💳 پرداخت‌ها', 'admin:payments').text('📦 سرویس‌ها', 'admin:services')
  .row()
  .text('🖥 پنل‌های X-UI', 'admin:panels').text('📡 Inboundها', 'admin:inbounds')
  .row()
  .text('💰 محصولات', 'admin:products').text('🧪 اکانت تست', 'admin:test_account')
  .row()
  .text('🎁 تخفیف‌ها', 'admin:discounts').text('📊 آمار', 'admin:stats')
  .row()
  .text('📢 Broadcast', 'admin:broadcast').text('⚙️ تنظیمات', 'admin:settings')
  .row()
  .text('📜 Logs', 'admin:logs');

// =====================
// Cancel / Back keyboards
// =====================
function cancelKeyboard() {
  return new InlineKeyboard().text('❌ لغو', 'cancel');
}

function backKeyboard(callbackData = 'back') {
  return new InlineKeyboard().text('🔙 بازگشت', callbackData);
}

function confirmCancelKeyboard(confirmData, cancelData = 'cancel') {
  return new InlineKeyboard()
    .text('✅ تأیید', confirmData)
    .text('❌ لغو', cancelData);
}

// =====================
// Panel Management
// =====================
function panelsListKeyboard(panels) {
  const kb = new InlineKeyboard();
  for (const panel of panels) {
    const statusIcon = panel.status === 'active' ? '🟢' : '🔴';
    kb.text(`${statusIcon} ${panel.name}`, `admin:panel:${panel.id}`).row();
  }
  kb.text('➕ افزودن پنل', 'admin:panel:add').row();
  kb.text('🔙 بازگشت', 'admin:back');
  return kb;
}

function panelActionsKeyboard(panelId) {
  return new InlineKeyboard()
    .text('🔍 تست اتصال', `admin:panel:test:${panelId}`)
    .row()
    .text('📡 Inboundها', `admin:panel:inbounds:${panelId}`)
    .text('🔄 بروزرسانی', `admin:panel:sync:${panelId}`)
    .row()
    .text('✏️ ویرایش', `admin:panel:edit:${panelId}`)
    .text('🗑 حذف', `admin:panel:delete:${panelId}`)
    .row()
    .text('🔙 بازگشت', 'admin:panels');
}

// =====================
// Product keyboards
// =====================
function productsListKeyboard(products, forUser = false) {
  const kb = new InlineKeyboard();
  for (const p of products) {
    const hasLimit = p.stock_limit !== null && p.stock_limit !== undefined && p.stock_limit > 0;
    const sold = p.sold_count || 0;
    const remaining = hasLimit ? Math.max(0, p.stock_limit - sold) : null;
    const isOutOfStock = hasLimit && remaining <= 0;

    let label;
    if (forUser) {
      label = isOutOfStock
        ? `❌ ${p.name} - ناموجود`
        : `${p.name} - ${p.price.toLocaleString('fa-IR')} تومان`;
    } else {
      const stockTag = hasLimit ? ` [${remaining}/${p.stock_limit}]` : '';
      label = `${isOutOfStock ? '🔴' : '🟢'} ${p.name}${stockTag} - ${p.price.toLocaleString('fa-IR')} تومان`;
    }
    const cbData = forUser ? `buy:product:${p.id}` : `admin:product:${p.id}`;
    kb.text(label, cbData).row();
  }
  if (!forUser) {
    kb.text('➕ افزودن محصول', 'admin:product:add').row();
    kb.text('🔙 بازگشت', 'admin:back');
  }
  return kb;
}

function productActionsKeyboard(productId) {
  return new InlineKeyboard()
    .text('✏️ ویرایش', `admin:product:edit:${productId}`)
    .text('🗑 حذف', `admin:product:delete:${productId}`)
    .row()
    .text('📡 Inboundها', `admin:product:inbounds:${productId}`)
    .row()
    .text('🔙 بازگشت', 'admin:products');
}

// =====================
// Inbound selection for product
// =====================
function inboundSelectionKeyboard(allInbounds, selectedIds, productId) {
  const kb = new InlineKeyboard();
  for (const inbound of allInbounds) {
    const isSelected = selectedIds.includes(inbound.id);
    const icon = isSelected ? '☑️' : '☐';
    const statusIcon = inbound.status === 'active' ? '🟢' : '🔴';
    kb.text(`${icon} ${statusIcon} ${inbound.name}`, `admin:inbound:toggle:${inbound.id}:${productId}`).row();
  }
  kb.text('✅ ذخیره', `admin:inbound:save:${productId}`).text('❌ لغو', 'cancel');
  return kb;
}

// =====================
// Payment keyboards
// =====================
function paymentActionsKeyboard(paymentId, orderId) {
  return new InlineKeyboard()
    .text('✅ تأیید', `admin:payment:approve:${paymentId}`)
    .text('❌ رد', `admin:payment:reject:${paymentId}`);
}

function pendingPaymentsKeyboard(payments) {
  const kb = new InlineKeyboard();
  for (const p of payments) {
    kb.text(
      `💳 سفارش #${p.order_id} - ${p.amount.toLocaleString('fa-IR')} تومان`,
      `admin:payment:view:${p.id}`
    ).row();
  }
  kb.text('🔙 بازگشت', 'admin:back');
  return kb;
}

// =====================
// User Service keyboards
// =====================
function userServicesKeyboard(services) {
  const kb = new InlineKeyboard();
  for (const s of services) {
    const statusIcon = s.status === 'active' ? '🟢' : '🔴';
    kb.text(`${statusIcon} ${s.client_name}`, `service:view:${s.id}`).row();
  }
  kb.text('🔙 بازگشت به منو', 'back:main');
  return kb;
}

function serviceActionsKeyboard(serviceId, expired = false) {
  const kb = new InlineKeyboard()
    .text('📊 وضعیت', `service:status:${serviceId}`)
    .row()
    .text('📋 Config‌ها', `service:configs:${serviceId}`)
    .text('🔗 Subscription', `service:sub:${serviceId}`)
    .row()
    .text('📱 QR Code', `service:qr:${serviceId}`)
    .row();
  if (expired) {
    kb.text('🛒 خرید پلن جدید', `service:renew:${serviceId}`).row();
  } else {
    kb.text('➕ افزایش حجم', `service:addtraffic:${serviceId}`)
      .text('🔄 تمدید', `service:renew:${serviceId}`)
      .row();
  }
  kb.text('🔙 بازگشت', 'service:back');
  return kb;
}

function serviceConfigsKeyboard(clients, serviceId) {
  const kb = new InlineKeyboard();
  for (let i = 0; i < clients.length; i++) {
    const client = clients[i];
    if (client.provisioning_status === 'success') {
      const icon = getProtocolIcon(client.protocol);
      kb.text(`${icon} Config ${i + 1}: ${client.inbound_name || client.protocol}`, `service:config:${client.id}`).row();
    }
  }
  kb.text('🔙 بازگشت', `service:view:${serviceId}`);
  return kb;
}

function serviceConfigDetailKeyboard(clientId, serviceId) {
  return new InlineKeyboard()
    .text('📋 کپی Config', `service:copyconfig:${clientId}`)
    .text('📱 QR Code', `service:qrconfig:${clientId}`)
    .row()
    .text('🔙 بازگشت', `service:configs:${serviceId}`);
}

// =====================
// Orders keyboard
// =====================
function ordersListKeyboard(orders) {
  const kb = new InlineKeyboard();
  for (const o of orders) {
    kb.text(`📋 سفارش #${o.id} - ${o.product_name}`, `admin:order:${o.id}`).row();
  }
  kb.text('🔙 بازگشت', 'admin:back');
  return kb;
}

function orderActionsKeyboard(orderId, orderStatus, serviceId) {
  const kb = new InlineKeyboard();
  if (orderStatus === 'failed' || orderStatus === 'paid') {
    kb.text('🔄 Retry', `admin:order:retry:${orderId}`).row();
  }
  if (serviceId) {
    kb.text('📦 مشاهده سرویس', `admin:service:${serviceId}`).row();
  }
  kb.text('🔙 بازگشت', 'admin:orders');
  return kb;
}

// =====================
// Discount keyboards
// =====================
function discountsListKeyboard(discounts) {
  const kb = new InlineKeyboard();
  for (const d of discounts) {
    const icon = d.status === 'active' ? '🟢' : '🔴';
    kb.text(`${icon} ${d.code}`, `admin:discount:${d.id}`).row();
  }
  kb.text('➕ کد جدید', 'admin:discount:add').row();
  kb.text('🔙 بازگشت', 'admin:back');
  return kb;
}

// =====================
// Users keyboard
// =====================
function usersListKeyboard(users) {
  const kb = new InlineKeyboard();
  for (const u of users) {
    const name = u.first_name || u.username || `User ${u.id}`;
    kb.text(name, `admin:user:${u.id}`).row();
  }
  kb.text('🔙 بازگشت', 'admin:back');
  return kb;
}

function userActionsKeyboard(userId, userStatus) {
  const kb = new InlineKeyboard();
  if (userStatus === 'banned') {
    kb.text('✅ رفع محدودیت', `admin:user:unban:${userId}`);
  } else {
    kb.text('🚫 مسدود کردن', `admin:user:ban:${userId}`);
  }
  kb.text('✉️ ارسال پیام', `admin:user:message:${userId}`);
  kb.row().text('📦 سرویس‌ها', `admin:user:services:${userId}`).row();
  kb.text('🔙 بازگشت', 'admin:users');
  return kb;
}

// =====================
// Buy flow keyboards
// =====================
function skipDiscountKeyboard() {
  return new InlineKeyboard()
    .text('⏭ بدون کد تخفیف', 'buy:nodiscount')
    .text('❌ لغو', 'cancel');
}

function paymentMethodKeyboard(orderId) {
  return new InlineKeyboard()
    .text('💳 پرداخت کارت به کارت', `buy:pay:card:${orderId}`)
    .row()
    .text('❌ لغو', 'cancel');
}

function confirmPaymentKeyboard(orderId) {
  return new InlineKeyboard()
    .text('📤 ارسال رسید', `buy:receipt:${orderId}`)
    .text('❌ لغو', 'cancel');
}

// =====================
// Helpers
// =====================
function getProtocolIcon(protocol) {
  const icons = {
    vless: '⚡',
    vmess: '🔷',
    trojan: '🔴',
    shadowsocks: '🔮',
  };
  return icons[protocol] || '🔗';
}

module.exports = {
  mainMenuKeyboard,
  adminMainMenuKeyboard,
  adminPanelKeyboard,
  cancelKeyboard,
  backKeyboard,
  confirmCancelKeyboard,
  panelsListKeyboard,
  panelActionsKeyboard,
  productsListKeyboard,
  productActionsKeyboard,
  inboundSelectionKeyboard,
  paymentActionsKeyboard,
  pendingPaymentsKeyboard,
  userServicesKeyboard,
  serviceActionsKeyboard,
  serviceConfigsKeyboard,
  serviceConfigDetailKeyboard,
  ordersListKeyboard,
  orderActionsKeyboard,
  discountsListKeyboard,
  usersListKeyboard,
  userActionsKeyboard,
  skipDiscountKeyboard,
  paymentMethodKeyboard,
  confirmPaymentKeyboard,
  getProtocolIcon,
};
