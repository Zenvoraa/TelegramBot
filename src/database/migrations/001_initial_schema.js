'use strict';

const { getDatabase } = require('../database');
const logger = require('../../utils/logger');

const migrations = [
  {
    version: 1,
    name: 'initial_schema',
    up: (db) => {
      // =====================
      // Users Table
      // =====================
      db.exec(`
        CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          telegram_id INTEGER UNIQUE NOT NULL,
          username TEXT,
          first_name TEXT,
          last_name TEXT,
          phone TEXT,
          status TEXT DEFAULT 'active' CHECK(status IN ('active', 'banned', 'pending')),
          is_admin INTEGER DEFAULT 0,
          created_at TEXT DEFAULT (datetime('now')),
          updated_at TEXT DEFAULT (datetime('now')),
          last_seen_at TEXT DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_users_telegram_id ON users(telegram_id);
      `);

      // =====================
      // X-UI Panels Table
      // =====================
      db.exec(`
        CREATE TABLE IF NOT EXISTS xui_panels (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          base_url TEXT NOT NULL,
          username TEXT NOT NULL,
          encrypted_password TEXT NOT NULL,
          status TEXT DEFAULT 'active' CHECK(status IN ('active', 'inactive', 'error')),
          last_check_at TEXT,
          last_check_status TEXT,
          note TEXT,
          created_at TEXT DEFAULT (datetime('now')),
          updated_at TEXT DEFAULT (datetime('now'))
        );
      `);

      // =====================
      // X-UI Inbounds Table
      // =====================
      db.exec(`
        CREATE TABLE IF NOT EXISTS xui_inbounds (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          panel_id INTEGER NOT NULL,
          xui_inbound_id INTEGER NOT NULL,
          name TEXT NOT NULL,
          protocol TEXT,
          port INTEGER,
          network TEXT,
          security TEXT,
          status TEXT DEFAULT 'active' CHECK(status IN ('active', 'inactive')),
          remark TEXT,
          raw_data TEXT,
          created_at TEXT DEFAULT (datetime('now')),
          updated_at TEXT DEFAULT (datetime('now')),
          FOREIGN KEY (panel_id) REFERENCES xui_panels(id) ON DELETE CASCADE,
          UNIQUE(panel_id, xui_inbound_id)
        );
        CREATE INDEX IF NOT EXISTS idx_xui_inbounds_panel_id ON xui_inbounds(panel_id);
      `);

      // =====================
      // Products Table
      // =====================
      db.exec(`
        CREATE TABLE IF NOT EXISTS products (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          description TEXT,
          traffic_gb INTEGER NOT NULL,
          duration_days INTEGER NOT NULL,
          price INTEGER NOT NULL,
          panel_id INTEGER,
          status TEXT DEFAULT 'active' CHECK(status IN ('active', 'inactive')),
          sort_order INTEGER DEFAULT 0,
          traffic_mode TEXT DEFAULT 'per_client' CHECK(traffic_mode IN ('per_client', 'shared')),
          created_at TEXT DEFAULT (datetime('now')),
          updated_at TEXT DEFAULT (datetime('now')),
          FOREIGN KEY (panel_id) REFERENCES xui_panels(id) ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS idx_products_status ON products(status);
      `);

      // =====================
      // Product Inbounds (Many-to-Many)
      // =====================
      db.exec(`
        CREATE TABLE IF NOT EXISTS product_inbounds (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          product_id INTEGER NOT NULL,
          inbound_id INTEGER NOT NULL,
          created_at TEXT DEFAULT (datetime('now')),
          FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
          FOREIGN KEY (inbound_id) REFERENCES xui_inbounds(id) ON DELETE CASCADE,
          UNIQUE(product_id, inbound_id)
        );
        CREATE INDEX IF NOT EXISTS idx_product_inbounds_product_id ON product_inbounds(product_id);
      `);

      // =====================
      // Discount Codes
      // =====================
      db.exec(`
        CREATE TABLE IF NOT EXISTS discount_codes (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          code TEXT UNIQUE NOT NULL,
          type TEXT NOT NULL CHECK(type IN ('percent', 'fixed')),
          value INTEGER NOT NULL,
          max_uses INTEGER,
          used_count INTEGER DEFAULT 0,
          minimum_amount INTEGER DEFAULT 0,
          product_id INTEGER,
          expires_at TEXT,
          status TEXT DEFAULT 'active' CHECK(status IN ('active', 'inactive', 'expired')),
          created_by INTEGER,
          created_at TEXT DEFAULT (datetime('now')),
          updated_at TEXT DEFAULT (datetime('now')),
          FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS idx_discount_codes_code ON discount_codes(code);
      `);

      // =====================
      // Orders Table
      // =====================
      db.exec(`
        CREATE TABLE IF NOT EXISTS orders (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL,
          product_id INTEGER NOT NULL,
          client_name TEXT NOT NULL,
          original_price INTEGER NOT NULL,
          discount_code_id INTEGER,
          discount_amount INTEGER DEFAULT 0,
          final_price INTEGER NOT NULL,
          status TEXT DEFAULT 'pending' CHECK(status IN ('pending','awaiting_payment','paid','provisioning','completed','failed','rejected','cancelled')),
          notes TEXT,
          created_at TEXT DEFAULT (datetime('now')),
          updated_at TEXT DEFAULT (datetime('now')),
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
          FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT,
          FOREIGN KEY (discount_code_id) REFERENCES discount_codes(id) ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS idx_orders_user_id ON orders(user_id);
        CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
      `);

      // =====================
      // Discount Usages
      // =====================
      db.exec(`
        CREATE TABLE IF NOT EXISTS discount_usages (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          discount_code_id INTEGER NOT NULL,
          user_id INTEGER NOT NULL,
          order_id INTEGER NOT NULL,
          used_at TEXT DEFAULT (datetime('now')),
          FOREIGN KEY (discount_code_id) REFERENCES discount_codes(id) ON DELETE RESTRICT,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
          FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
        );
      `);

      // =====================
      // Payments Table
      // =====================
      db.exec(`
        CREATE TABLE IF NOT EXISTS payments (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          order_id INTEGER NOT NULL UNIQUE,
          user_id INTEGER NOT NULL,
          amount INTEGER NOT NULL,
          card_number TEXT,
          receipt_file_id TEXT,
          receipt_message_id INTEGER,
          status TEXT DEFAULT 'pending' CHECK(status IN ('pending','submitted','approved','rejected')),
          admin_id INTEGER,
          admin_note TEXT,
          submitted_at TEXT,
          reviewed_at TEXT,
          created_at TEXT DEFAULT (datetime('now')),
          updated_at TEXT DEFAULT (datetime('now')),
          FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT
        );
        CREATE INDEX IF NOT EXISTS idx_payments_order_id ON payments(order_id);
        CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status);
      `);

      // =====================
      // Services Table
      // =====================
      db.exec(`
        CREATE TABLE IF NOT EXISTS services (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL,
          order_id INTEGER UNIQUE NOT NULL,
          product_id INTEGER NOT NULL,
          client_name TEXT NOT NULL,
          traffic_gb INTEGER NOT NULL,
          duration_days INTEGER NOT NULL,
          traffic_mode TEXT DEFAULT 'per_client',
          status TEXT DEFAULT 'active' CHECK(status IN ('active','expired','disabled','suspended')),
          started_at TEXT DEFAULT (datetime('now')),
          expires_at TEXT NOT NULL,
          subscription_token TEXT UNIQUE,
          created_at TEXT DEFAULT (datetime('now')),
          updated_at TEXT DEFAULT (datetime('now')),
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
          FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT,
          FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT
        );
        CREATE INDEX IF NOT EXISTS idx_services_user_id ON services(user_id);
        CREATE INDEX IF NOT EXISTS idx_services_status ON services(status);
        CREATE INDEX IF NOT EXISTS idx_services_expires_at ON services(expires_at);
        CREATE INDEX IF NOT EXISTS idx_services_subscription_token ON services(subscription_token);
      `);

      // =====================
      // Service Clients Table
      // =====================
      db.exec(`
        CREATE TABLE IF NOT EXISTS service_clients (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          service_id INTEGER NOT NULL,
          xui_panel_id INTEGER NOT NULL,
          xui_inbound_id INTEGER NOT NULL,
          xui_client_uuid TEXT NOT NULL,
          xui_client_email TEXT NOT NULL,
          xui_sub_id TEXT,
          protocol TEXT,
          config_link TEXT,
          provisioning_status TEXT DEFAULT 'pending' CHECK(provisioning_status IN ('pending','success','failed')),
          provisioning_error TEXT,
          provisioning_attempts INTEGER DEFAULT 0,
          traffic_up INTEGER DEFAULT 0,
          traffic_down INTEGER DEFAULT 0,
          traffic_total INTEGER DEFAULT 0,
          created_at TEXT DEFAULT (datetime('now')),
          updated_at TEXT DEFAULT (datetime('now')),
          FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE,
          FOREIGN KEY (xui_panel_id) REFERENCES xui_panels(id) ON DELETE RESTRICT,
          FOREIGN KEY (xui_inbound_id) REFERENCES xui_inbounds(id) ON DELETE RESTRICT
        );
        CREATE INDEX IF NOT EXISTS idx_service_clients_service_id ON service_clients(service_id);
        CREATE INDEX IF NOT EXISTS idx_service_clients_email ON service_clients(xui_client_email);
      `);

      // =====================
      // Transactions (audit trail)
      // =====================
      db.exec(`
        CREATE TABLE IF NOT EXISTS transactions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER,
          order_id INTEGER,
          service_id INTEGER,
          type TEXT NOT NULL,
          amount INTEGER DEFAULT 0,
          description TEXT,
          metadata TEXT,
          created_at TEXT DEFAULT (datetime('now')),
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
          FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL,
          FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS idx_transactions_user_id ON transactions(user_id);
      `);

      // =====================
      // Admin Logs
      // =====================
      db.exec(`
        CREATE TABLE IF NOT EXISTS admin_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          admin_id INTEGER NOT NULL,
          action TEXT NOT NULL,
          target_type TEXT,
          target_id INTEGER,
          description TEXT,
          metadata TEXT,
          created_at TEXT DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_admin_logs_admin_id ON admin_logs(admin_id);
        CREATE INDEX IF NOT EXISTS idx_admin_logs_created_at ON admin_logs(created_at);
      `);

      // =====================
      // Notifications
      // =====================
      db.exec(`
        CREATE TABLE IF NOT EXISTS notifications (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL,
          type TEXT NOT NULL,
          message TEXT NOT NULL,
          related_id INTEGER,
          is_sent INTEGER DEFAULT 0,
          sent_at TEXT,
          created_at TEXT DEFAULT (datetime('now')),
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_notifications_user_id ON notifications(user_id);
        CREATE INDEX IF NOT EXISTS idx_notifications_is_sent ON notifications(is_sent);
      `);

      // =====================
      // Settings
      // =====================
      db.exec(`
        CREATE TABLE IF NOT EXISTS settings (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          key TEXT UNIQUE NOT NULL,
          value TEXT,
          description TEXT,
          updated_at TEXT DEFAULT (datetime('now'))
        );

        -- Default settings
        INSERT OR IGNORE INTO settings (key, value, description) VALUES
          ('card_number', '', 'شماره کارت بانکی'),
          ('card_owner', '', 'نام صاحب کارت'),
          ('bot_welcome_message', 'به ربات VPN خوش آمدید! 🎉', 'پیام خوشامدگویی'),
          ('maintenance_mode', '0', 'حالت تعمیرات'),
          ('notify_days_before_expiry', '3', 'تعداد روز قبل از انقضا برای اطلاع‌رسانی'),
          ('notify_traffic_percent', '80', 'درصد مصرف ترافیک برای اطلاع‌رسانی');
      `);

      // =====================
      // Migration Tracking
      // =====================
      db.exec(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          applied_at TEXT DEFAULT (datetime('now'))
        );
      `);
    },
  },
  {
    version: 2,
    name: 'add_product_stock',
    up: (db) => {
      const columns = db.prepare('PRAGMA table_info(products)').all().map((c) => c.name);
      if (!columns.includes('stock_limit')) {
        db.exec('ALTER TABLE products ADD COLUMN stock_limit INTEGER DEFAULT NULL;');
      }
      if (!columns.includes('sold_count')) {
        db.exec('ALTER TABLE products ADD COLUMN sold_count INTEGER DEFAULT 0;');
      }
    },
  },
  {
    version: 3,
    name: 'add_panel_sub_base_url',
    up: (db) => {
      const columns = db.prepare('PRAGMA table_info(xui_panels)').all().map((c) => c.name);
      if (!columns.includes('sub_base_url')) {
        db.exec('ALTER TABLE xui_panels ADD COLUMN sub_base_url TEXT DEFAULT NULL;');
      }
    },
  },
  {
    version: 4,
    name: 'add_test_account_support',
    up: (db) => {
      const prodCols = db.prepare('PRAGMA table_info(products)').all().map((c) => c.name);
      if (!prodCols.includes('is_test')) {
        db.exec('ALTER TABLE products ADD COLUMN is_test INTEGER DEFAULT 0;');
      }

      db.exec(`
        CREATE TABLE IF NOT EXISTS test_account_claims (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL UNIQUE,
          service_id INTEGER,
          created_at TEXT DEFAULT (datetime('now')),
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
          FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE SET NULL
        );

        INSERT OR IGNORE INTO settings (key, value, description) VALUES
          ('test_account_enabled', '0', 'وضعیت اکانت تست (1=فعال، 0=غیرفعال)'),
          ('test_account_traffic_gb', '5', 'حجم اکانت تست (GB)'),
          ('test_account_duration_days', '1', 'مدت اکانت تست (روز)'),
          ('test_account_panel_id', '', 'شناسه پنل اکانت تست'),
          ('test_account_inbound_ids', '[]', 'شناسه Inboundهای اختصاصی اکانت تست'),
          ('test_account_stock_limit', '0', 'ظرفیت کل اکانت تست (0=نامحدود)'),
          ('test_account_used_count', '0', 'تعداد اکانت تست ساخته‌شده');
      `);
    },
  },
  {
    version: 5,
    name: 'add_traffic_warning_settings',
    up: (db) => {
      db.exec(`INSERT OR IGNORE INTO settings (key, value, description) VALUES
        ('notify_traffic_remaining_gb', '10', 'هشدار به کاربر وقتی حجم باقی‌مانده به این مقدار GB برسد؛ صفر برای غیرفعال‌سازی'),
        ('notify_traffic_percent', '80', 'هشدار به کاربر پس از رسیدن درصد مصرف به این مقدار؛ صفر برای غیرفعال‌سازی');
      `);
    },
  },
  {
    version: 6,
    name: 'add_traffic_addon_price_setting',
    up: (db) => {
      db.exec(`INSERT OR IGNORE INTO settings (key, value, description) VALUES
        ('traffic_addon_price_per_gb', '0', 'قیمت فروش هر گیگابایت حجم اضافه به تومان؛ صفر برای غیرفعال‌سازی');
      `);
    },
  },
];

async function runMigrations() {
  const db = getDatabase();

  // Create migrations table if not exists
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT DEFAULT (datetime('now'))
    );
  `);

  const appliedVersions = db
    .prepare('SELECT version FROM schema_migrations')
    .all()
    .map((r) => r.version);

  for (const migration of migrations) {
    if (!appliedVersions.includes(migration.version)) {
      logger.info(`Running migration ${migration.version}: ${migration.name}`);

      const runMigration = db.transaction(() => {
        migration.up(db);
        db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)').run(
          migration.version,
          migration.name
        );
      });

      try {
        runMigration();
        logger.info(`Migration ${migration.version} applied successfully.`);
      } catch (err) {
        logger.error(`Migration ${migration.version} failed:`, err);
        throw err;
      }
    } else {
      logger.debug(`Migration ${migration.version} already applied, skipping.`);
    }
  }
}

module.exports = { runMigrations };
