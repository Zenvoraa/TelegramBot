'use strict';

process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = './database/test_bot.db';
process.env.ENCRYPTION_KEY = 'test_secret_key_for_xui_encryption_12345';
process.env.BOT_TOKEN = '123456789:AAF_mock_telegram_bot_token';
process.env.ADMIN_IDS = '1001,1002';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

// Clean test database if exists
const testDbPath = path.resolve(process.env.DATABASE_PATH);
if (fs.existsSync(testDbPath)) {
  fs.unlinkSync(testDbPath);
}

const { initDatabase, closeDatabase, getDatabase } = require('../src/database/database');
const { runMigrations } = require('../src/database/migrations/001_initial_schema');
const { encrypt, decrypt, escapeHtml, formatBytes, generateUUID, generateSubToken, normalizePanelUrl } = require('../src/utils/helpers');
const { findOrCreateUser, isAdmin } = require('../src/services/userService');
const panelService = require('../src/services/panelService');
const { createProduct, getProductById, setProductInbounds, isProductInStock, getRemainingStock, reserveProductStock, releaseProductStock } = require('../src/services/productService');
const { createDiscountCode, validateDiscountCode } = require('../src/services/discountService');
const { createOrder, getOrderById, updateOrderStatus } = require('../src/services/orderService');
const { createPayment, submitPaymentReceipt, approvePayment, getPaymentById } = require('../src/services/paymentService');
const { getServiceById, provisionService } = require('../src/services/serviceService');
const { generateSubscriptionContent, getSubscriptionUrl, resolveServiceSubscriptionUrl } = require('../src/services/subscriptionService');
const { generateQRBuffer } = require('../src/services/qrService');

async function runTests() {
  console.log('🧪 Running Multi-Panel X-UI Bot Comprehensive Test Suite...\n');

  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    try {
      await fn();
      console.log(`  ✅ ${name}`);
      passed++;
    } catch (err) {
      console.error(`  ❌ ${name}`);
      console.error(`     Error: ${err.message}`);
      failed++;
    }
  }

  // 1. Helpers & Encryption
  await test('Helpers & Encryption', () => {
    const text = 'mySecretPassword123';
    const encrypted = encrypt(text);
    assert.notStrictEqual(encrypted, text);
    assert.ok(encrypted.startsWith('aes-256-gcm:v1:'));
    const decrypted = decrypt(encrypted);
    assert.strictEqual(decrypted, text);

    const CryptoJS = require('crypto-js');
    const legacyEncrypted = CryptoJS.AES.encrypt(text, process.env.ENCRYPTION_KEY).toString();
    assert.strictEqual(decrypt(legacyEncrypted), text);

    const [iv, tag, payload] = encrypted.slice('aes-256-gcm:v1:'.length).split('.');
    const tamperedTag = Buffer.from(tag, 'base64');
    tamperedTag[0] ^= 1;
    assert.throws(() => decrypt(`aes-256-gcm:v1:${iv}.${tamperedTag.toString('base64')}.${payload}`));

    assert.strictEqual(formatBytes(1073741824), '1.00 GB');
    assert.ok(generateUUID().length > 20);
    assert.ok(generateSubToken().length >= 32);
    assert.strictEqual(escapeHtml('<a href="https://bad.example">x</a>&'), '&lt;a href=&quot;https://bad.example&quot;&gt;x&lt;/a&gt;&amp;');
    assert.strictEqual(
      normalizePanelUrl('https://85.192.29.89:2088/bxiQqIqBtyTllAIig1/panel/'),
      'https://85.192.29.89:2088/bxiQqIqBtyTllAIig1'
    );
    assert.strictEqual(
      normalizePanelUrl('https://85.192.29.89:2088/bxiQqIqBtyTllAIig1/login'),
      'https://85.192.29.89:2088/bxiQqIqBtyTllAIig1'
    );
  });

  await test('Production X-UI connections require HTTPS', async () => {
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const { loginToPanel } = require('../src/services/xuiService');
      await assert.rejects(
        loginToPanel({
          id: 'insecure-panel',
          base_url: 'http://panel.example.com',
          encrypted_password: encrypt('panel-password'),
        }),
        /X-UI panel URL must use HTTPS in production/
      );
    } finally {
      process.env.NODE_ENV = previousNodeEnv;
    }
  });

  // 2. Database & Migrations
  await test('Database Init & Migrations', async () => {
    initDatabase();
    await runMigrations();
    const db = getDatabase();
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
    const tableNames = tables.map((t) => t.name);
    
    assert.ok(tableNames.includes('users'));
    assert.ok(tableNames.includes('xui_panels'));
    assert.ok(tableNames.includes('xui_inbounds'));
    assert.ok(tableNames.includes('products'));
    assert.ok(tableNames.includes('product_inbounds'));
    assert.ok(tableNames.includes('orders'));
    assert.ok(tableNames.includes('services'));
    assert.ok(tableNames.includes('service_clients'));
  });

  let userId = null;
  // 3. User Management
  await test('User Creation & Retrieval', () => {
    const user = findOrCreateUser({
      id: 123456,
      username: 'testuser',
      first_name: 'Test',
      last_name: 'User',
    });

    assert.ok(user.id);
    userId = user.id;
    assert.strictEqual(user.telegram_id, 123456);
    assert.strictEqual(user.username, 'testuser');

    getDatabase().prepare('UPDATE users SET is_admin = 1 WHERE telegram_id = ?').run(123456);
    assert.strictEqual(isAdmin(123456), false);
  });

  // 4. Panel Management & Inbound Storage
  let panelId = null;
  let inboundId1 = null;
  let inboundId2 = null;

  await test('Panel Add & Inbound Management', () => {
    panelId = panelService.addPanel({
      name: 'Germany-1',
      base_url: 'https://de1.example.com:2053',
      username: 'admin',
      password: 'panelpassword123',
    });

    assert.ok(panelId);
    const panel = panelService.getPanelById(panelId);
    assert.strictEqual(panel.name, 'Germany-1');

    // Add dummy inbounds
    const db = getDatabase();
    const CryptoJS = require('crypto-js');
    const legacyPassword = CryptoJS.AES.encrypt('panelpassword123', process.env.ENCRYPTION_KEY).toString();
    db.prepare('UPDATE xui_panels SET encrypted_password = ? WHERE id = ?').run(legacyPassword, panelId);
    assert.strictEqual(panelService.upgradeLegacyPanelPasswords(), 1);
    assert.ok(panelService.getPanelById(panelId).encrypted_password.startsWith('aes-256-gcm:v1:'));
    assert.strictEqual(panelService.getPanelWithCredentials(panelId).password, 'panelpassword123');

    inboundId1 = db.prepare(`
      INSERT INTO xui_inbounds (panel_id, xui_inbound_id, name, protocol, port, status, raw_data)
      VALUES (?, 1, 'VLESS Reality', 'vless', 443, 'active', '{}')
    `).run(panelId).lastInsertRowid;

    inboundId2 = db.prepare(`
      INSERT INTO xui_inbounds (panel_id, xui_inbound_id, name, protocol, port, status, raw_data)
      VALUES (?, 2, 'VLESS WS TLS', 'vless', 8443, 'active', '{}')
    `).run(panelId).lastInsertRowid;

    assert.ok(inboundId1);
    assert.ok(inboundId2);
  });

  // 5. Product Creation & Multi-Inbound Assignment
  let productId = null;
  await test('Product Creation with Multi-Inbound Linkage', () => {
    productId = createProduct({
      name: '100GB / 30 Days Multi-Config',
      traffic_gb: 100,
      duration_days: 30,
      price: 500000,
      panel_id: panelId,
      description: 'High speed VPN with 2 protocols',
    });

    assert.ok(productId);

    // Link product to both inbounds
    setProductInbounds(productId, [inboundId1, inboundId2]);

    const product = getProductById(productId);
    assert.strictEqual(product.name, '100GB / 30 Days Multi-Config');
    assert.strictEqual(product.inbounds.length, 2);
  });

  // 6. Discount Code System
  let discountId = null;
  await test('Discount Code System', () => {
    discountId = createDiscountCode({
      code: 'OFF50',
      type: 'percent',
      value: 10, // 10%
      max_uses: 10,
      minimum_amount: 100000,
    });

    assert.ok(discountId);
    const validation = validateDiscountCode('OFF50', userId, productId, 500000);
    assert.strictEqual(validation.valid, true);
    assert.strictEqual(validation.discountAmount, 50000); // 10% of 500k = 50k
    assert.strictEqual(validation.finalPrice, 450000);
  });

  // 7. Order & Payment Flow
  let orderId = null;
  let paymentId = null;
  await test('Order & Payment Creation', () => {
    orderId = createOrder({
      userId: userId,
      productId: productId,
      clientName: 'iPhone-15',
      originalPrice: 500000,
      discountCodeId: discountId,
      discountAmount: 50000,
      finalPrice: 450000,
    });

    assert.ok(orderId);
    const order = getOrderById(orderId);
    assert.strictEqual(order.client_name, 'iPhone-15');
    assert.strictEqual(order.final_price, 450000);
    assert.strictEqual(order.status, 'pending');

    paymentId = createPayment(orderId, userId, order.final_price);
    assert.ok(paymentId);

    submitPaymentReceipt(orderId, { receiptFileId: 'mock_photo_file_id_telegram' });
    const payment = getPaymentById(paymentId);
    assert.strictEqual(payment.status, 'submitted');
  });

  // 8. Payment Approval & Multi-Inbound Service Provisioning
  let serviceId = null;
  await test('Payment Approval & Multi-Inbound Service Provisioning', async () => {
    approvePayment(paymentId, 1001, 'Approved by admin');
    updateOrderStatus(orderId, 'paid');

    await provisionService(orderId);

    const order = getOrderById(orderId);
    assert.ok(['completed', 'provisioning', 'failed'].includes(order.status));

    const db = getDatabase();
    const service = db.prepare('SELECT * FROM services WHERE order_id = ?').get(orderId);
    assert.ok(service);
    serviceId = service.id;

    const fullService = getServiceById(serviceId);
    assert.strictEqual(fullService.client_name, 'iPhone-15');
    assert.strictEqual(fullService.clients.length, 2); // 2 inbounds -> 2 clients
  });

  // 9. Subscription Generation
  await test('Subscription Content & URL', () => {
    const fullService = getServiceById(serviceId);
    assert.ok(fullService.subscription_token);

    const subUrl = getSubscriptionUrl(fullService.subscription_token);
    assert.ok(subUrl.includes(fullService.subscription_token));

    const subContent = generateSubscriptionContent(fullService);
    assert.ok(typeof subContent === 'string');

    const previousBaseUrl = process.env.SUBSCRIPTION_BASE_URL;
    const previousPort = process.env.SUBSCRIPTION_PORT;
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.SUBSCRIPTION_BASE_URL = 'https://vpn.example.com';
    process.env.SUBSCRIPTION_PORT = '3000';
    process.env.NODE_ENV = 'production';
    assert.ok(getSubscriptionUrl(fullService.subscription_token).startsWith('https://vpn.example.com/sub/'));
    process.env.SUBSCRIPTION_BASE_URL = 'http://vpn.example.com';
    assert.throws(() => getSubscriptionUrl(fullService.subscription_token), /must use HTTPS/);
    process.env.SUBSCRIPTION_BASE_URL = previousBaseUrl;
    process.env.SUBSCRIPTION_PORT = previousPort;
    process.env.NODE_ENV = previousNodeEnv;
  });

  // 10. QR Code Generation
  await test('QR Code Generation', async () => {
    const qrBuffer = await generateQRBuffer('vless://mock-uuid-test@example.com:443');
    assert.ok(Buffer.isBuffer(qrBuffer));
    assert.ok(qrBuffer.length > 100);
  });

  // 11. Mock X-UI End-to-End Integration (Cookie ==, Sync, Provision, Traffic Cron)
  await test('Mock X-UI Panel Integration & Traffic Sync', async () => {
    const axios = require('axios');
    const { PassThrough } = require('stream');
    const http = require('http');
    const { createMockXuiApp } = require('../scripts/mock-xui-server');
    const { updateActiveServicesTraffic } = require('../src/services/serviceService');

    const mockApp = createMockXuiApp({ basePath: '/testpanel', requireCsrf: true, v3ClientsApi: true, clientDeleteApi: false });
    mockApp.locals.inbounds[0].id = 44;
    mockApp.locals.inbounds[1].id = 45;
    const origAdapter = axios.defaults.adapter;

    // Route http://mock.local requests directly into the Express app in-process
    axios.defaults.adapter = async (config) => {
      const targetUrl = new URL(config.url, config.baseURL || undefined);
      if (targetUrl.hostname !== 'mock.local') {
        const defaultAdapters = Array.isArray(origAdapter) ? origAdapter : [origAdapter];
        return axios.getAdapter(defaultAdapters)(config);
      }

      return new Promise((resolve, reject) => {
        const bodyData = config.data
          ? (typeof config.data === 'string' || Buffer.isBuffer(config.data)
            ? config.data
            : (config.data instanceof URLSearchParams ? config.data.toString() : JSON.stringify(config.data)))
          : '';
        const reqSocket = new PassThrough();
        const resSocket = new PassThrough();
        resSocket.resume();

        const reqStream = new http.IncomingMessage(reqSocket);
        reqStream.method = (config.method || 'GET').toUpperCase();
        reqStream.url = targetUrl.pathname + targetUrl.search;
        reqStream.headers = Object.fromEntries(
          Object.entries(config.headers || {}).map(([k, v]) => [k.toLowerCase(), String(v)])
        );
        if (bodyData) {
          reqStream.headers['content-length'] = String(Buffer.byteLength(bodyData));
        }

        const res = new http.ServerResponse(reqStream);
        res.assignSocket(resSocket);

        const chunks = [];
        let settled = false;
        const finishResponse = () => {
          if (settled) return;
          settled = true;
          const rawText = Buffer.concat(chunks).toString('utf8');
          const headerIdx = rawText.indexOf('\r\n\r\n');
          const bodyStr = headerIdx >= 0 ? rawText.slice(headerIdx + 4) : rawText;
          let parsed = bodyStr;
          try {
            parsed = JSON.parse(bodyStr);
          } catch {}

          const headers = res.getHeaders();
          if (headers['set-cookie'] && !Array.isArray(headers['set-cookie'])) {
            headers['set-cookie'] = [headers['set-cookie']];
          }

          const responseObj = {
            data: parsed,
            status: res.statusCode,
            statusText: res.statusMessage || 'OK',
            headers,
            config,
          };

          const validate = config.validateStatus || ((s) => s >= 200 && s < 300);
          if (!validate(res.statusCode)) {
            const err = new Error(`Request failed with status code ${res.statusCode}`);
            err.response = responseObj;
            err.config = config;
            return reject(err);
          }

          resolve(responseObj);
        };

        const origWrite = res.write.bind(res);
        const origEnd = res.end.bind(res);
        res.write = (chunk, ...rest) => {
          if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          return origWrite(chunk, ...rest);
        };
        res.end = (chunk, ...rest) => {
          if (chunk && typeof chunk !== 'function') {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
          const result = origEnd(chunk, ...rest);
          queueMicrotask(finishResponse);
          return result;
        };

        res.on('finish', finishResponse);

        mockApp(reqStream, res);

        if (bodyData) reqStream.push(bodyData);
        reqStream.push(null);
      });
    };

    try {
      const mockPanelId = panelService.addPanel({
        name: 'LocalMockPanel',
        base_url: 'http://mock.local/testpanel',
        username: 'admin',
        password: 'admin123',
      });

      const conn = await panelService.testPanelConnection(mockPanelId);
      assert.strictEqual(conn.success, true);
      assert.strictEqual(conn.inboundCount, 2);

      const syncedInbounds = await panelService.syncPanelInbounds(mockPanelId);
      assert.strictEqual(syncedInbounds.length, 2);

      const mockProductId = createProduct({
        name: 'Mock 50GB / 30D',
        traffic_gb: 50,
        duration_days: 30,
        price: 250000,
        panel_id: mockPanelId,
      });
      setProductInbounds(mockProductId, syncedInbounds.map((i) => i.id));

      const mockOrderId = createOrder({
        userId,
        productId: mockProductId,
        clientName: 'MacBook',
        originalPrice: 250000,
        discountAmount: 0,
        finalPrice: 250000,
      });
      const mockPayId = createPayment(mockOrderId, userId, 250000);
      approvePayment(mockPayId, 1001, 'OK');
      updateOrderStatus(mockOrderId, 'paid');

      const prov = await provisionService(mockOrderId);
      assert.strictEqual(prov.allSuccess, true);
      assert.strictEqual(prov.service.clients.length, 2);
      assert.ok(prov.service.clients.every((c) => c.config_link && c.config_link.startsWith('vless://')));
      // Unified client check: both inbound links share ONE client UUID, email, and subId
      assert.strictEqual(prov.service.clients[0].xui_client_uuid, prov.service.clients[1].xui_client_uuid);
      assert.strictEqual(prov.service.clients[0].xui_client_email, prov.service.clients[1].xui_client_email);
      assert.strictEqual(prov.service.clients[0].xui_sub_id, prov.service.clients[1].xui_sub_id);

      const { getServiceTrafficStats } = require('../src/services/serviceService');
      const trafficStats = await getServiceTrafficStats(prov.service.id);
      // Mock returns 104857600 up + 524288000 down = 629145600; must NOT double-count across 2 rows
      assert.strictEqual(trafficStats.totalUsed, 104857600 + 524288000);

      const subBase64 = generateSubscriptionContent(prov.service);
      const decodedSub = Buffer.from(subBase64, 'base64').toString('utf8');
      assert.strictEqual(decodedSub.split('\n').length, 2);

      const resolvedSubUrl = await resolveServiceSubscriptionUrl(prov.service);
      assert.strictEqual(
        resolvedSubUrl,
        `https://sub.example.local:8443/sub/${prov.service.clients[0].xui_sub_id}`
      );

      const syncStats = await updateActiveServicesTraffic();
      assert.ok(syncStats.synced >= 1);

      // Admin service management: addTraffic, renew, toggle, reset, rename, manual grant, delete
      const {
        addTrafficToService,
        renewService,
        toggleServiceStatus,
        resetServiceTraffic,
        updateServiceName,
        createManualService,
        deleteService,
      } = require('../src/services/serviceService');

      const addRes = await addTrafficToService(prov.service.id, 25);
      assert.strictEqual(addRes[0].status, 'success');
      assert.strictEqual(getServiceById(prov.service.id).traffic_gb, 75);

      const renewRes = await renewService(prov.service.id, 15);
      assert.strictEqual(renewRes.results[0].status, 'success');

      const disabledSvc = await toggleServiceStatus(prov.service.id, false);
      assert.strictEqual(disabledSvc.status, 'disabled');
      const enabledSvc = await toggleServiceStatus(prov.service.id, true);
      assert.strictEqual(enabledSvc.status, 'active');

      await resetServiceTraffic(prov.service.id);
      const renamedSvc = updateServiceName(prov.service.id, 'MacBook-Pro');
      assert.strictEqual(renamedSvc.client_name, 'MacBook-Pro');

      const manualProv = await createManualService({
        userId,
        productId: mockProductId,
        clientName: 'Gift-User',
      });
      assert.strictEqual(manualProv.allSuccess, true);

      const delRes = await deleteService(manualProv.service.id);
      assert.strictEqual(delRes.deleted, true);
      assert.strictEqual(delRes.panelErrors.length, 0);
      assert.strictEqual(getServiceById(manualProv.service.id), null);
      assert.ok(mockApp.locals.inbounds.every((inbound) =>
        !JSON.parse(inbound.settings).clients.some((client) => client.email === manualProv.service.clients[0].xui_client_email)
      ));

      mockApp.locals.clientDeleteApiEnabled = true;
      const modernProv = await createManualService({ userId, productId: mockProductId, clientName: 'Modern-Delete' });
      const modernDelRes = await deleteService(modernProv.service.id);
      assert.strictEqual(modernDelRes.panelErrors.length, 0);
      assert.ok(mockApp.locals.inbounds.every((inbound) =>
        !JSON.parse(inbound.settings).clients.some((client) => client.email === modernProv.service.clients[0].xui_client_email)
      ));

      const retryProv = await createManualService({ userId, productId: mockProductId, clientName: 'Retry-Delete' });
      const xuiService = require('../src/services/xuiService');
      const originalDeleteClient = xuiService.deleteClient;
      xuiService.deleteClient = async () => { throw new Error('Simulated panel failure'); };
      try {
        await assert.rejects(deleteService(retryProv.service.id), /Service was not deleted from the panel/);
        assert.ok(getServiceById(retryProv.service.id));
      } finally {
        xuiService.deleteClient = originalDeleteClient;
      }
      const retryDelRes = await deleteService(retryProv.service.id);
      assert.strictEqual(retryDelRes.deleted, true);

      // Test Account feature: 1 day, 5GB, dedicated inbound, toggleable, capacity limit, 1 per user
      const {
        getTestAccountConfig,
        saveTestAccountConfig,
        setTestAccountInbounds,
        toggleTestAccountEnabled,
        hasUserClaimedTestAccount,
        getTestAccountClaims,
        claimTestAccount,
      } = require('../src/services/testAccountService');
      const { getAllProducts } = require('../src/services/productService');

      setTestAccountInbounds(mockPanelId, [syncedInbounds[0].id]);
      saveTestAccountConfig({ stockLimit: 1 });
      let tCfg = toggleTestAccountEnabled();
      assert.strictEqual(tCfg.enabled, true);
      assert.strictEqual(tCfg.trafficGb, 5);
      assert.strictEqual(tCfg.durationDays, 1);
      assert.strictEqual(tCfg.inboundIds.length, 1);

      // Internal test product must NOT appear in normal buy catalog
      assert.ok(!getAllProducts(true).some((prod) => prod.is_test === 1));

      const testProv = await claimTestAccount(findOrCreateUser({ id: 999888, first_name: 'Tester' }));
      assert.strictEqual(testProv.allSuccess, true);
      assert.strictEqual(testProv.service.traffic_gb, 5);
      assert.strictEqual(testProv.service.duration_days, 1);
      assert.strictEqual(testProv.service.clients.length, 1);
      assert.strictEqual(testProv.service.clients[0].xui_inbound_id, syncedInbounds[0].xui_inbound_id);
      assert.strictEqual(hasUserClaimedTestAccount(getDatabase().prepare('SELECT id FROM users WHERE telegram_id = 999888').get().id), true);

      // Second user should hit stock limit (1)
      let stockBlocked = false;
      try {
        await claimTestAccount(findOrCreateUser({ id: 999889, first_name: 'Tester2' }));
      } catch (e) {
        stockBlocked = e.message.includes('ظرفیت');
      }
      assert.strictEqual(stockBlocked, true);

      // Raise stock limit -> same user 999888 should still be blocked from claiming a 2nd test account
      saveTestAccountConfig({ stockLimit: 5 });
      let duplicateUserBlocked = false;
      try {
        await claimTestAccount(findOrCreateUser({ id: 999888, first_name: 'Tester' }));
      } catch (e) {
        duplicateUserBlocked = e.message.includes('قبلاً');
      }
      assert.strictEqual(duplicateUserBlocked, true);

      const testClaims = getTestAccountClaims();
      assert.strictEqual(testClaims.length, 1);
      assert.strictEqual(testClaims[0].service_id, testProv.service.id);
      await deleteService(testProv.service.id);
      assert.strictEqual(getTestAccountClaims().length, 0);
      assert.strictEqual(hasUserClaimedTestAccount(getDatabase().prepare('SELECT id FROM users WHERE telegram_id = 999888').get().id), false);
      assert.strictEqual(getTestAccountConfig().usedCount, 0);
      assert.ok(mockApp.locals.inbounds.every((inbound) =>
        !JSON.parse(inbound.settings).clients.some((client) => client.email === testProv.service.clients[0].xui_client_email)
      ));
    } finally {
      axios.defaults.adapter = origAdapter;
    }
  });

  // 12. Product Stock Capacity & Out-of-Stock Enforcement
  await test('Product Stock Limit & Out-of-Stock Enforcement', () => {
    const limitedId = createProduct({
      name: 'Limited 2x',
      traffic_gb: 50,
      duration_days: 30,
      price: 300000,
      panel_id: panelId,
      stock_limit: 2,
    });

    let p = getProductById(limitedId);
    assert.strictEqual(isProductInStock(p), true);
    assert.strictEqual(getRemainingStock(p), 2);

    assert.strictEqual(reserveProductStock(limitedId), true);
    assert.strictEqual(reserveProductStock(limitedId), true);
    assert.strictEqual(reserveProductStock(limitedId), false);

    p = getProductById(limitedId);
    assert.strictEqual(isProductInStock(p), false);
    assert.strictEqual(getRemainingStock(p), 0);

    releaseProductStock(limitedId);
    p = getProductById(limitedId);
    assert.strictEqual(isProductInStock(p), true);
    assert.strictEqual(getRemainingStock(p), 1);
  });

  // 13. Bot Creation & Grammy InputFile QR Smoke Test
  await test('Bot Initialization & Router Wiring', () => {
    const { InputFile } = require('grammy');
    const { createBot } = require('../src/bot/bot');
    const bot = createBot();
    assert.ok(bot);
    const input = new InputFile(Buffer.from('test'), 'qr.png');
    assert.ok(input);
  });

  // 13. Cleanup test database
  closeDatabase();
  if (fs.existsSync(testDbPath)) {
    fs.unlinkSync(testDbPath);
  }

  console.log(`\n====================================`);
  console.log(`Test Execution Finished!`);
  console.log(`Passed: ${passed} | Failed: ${failed}`);
  console.log(`====================================\n`);

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Fatal error running tests:', err);
  process.exit(1);
});
