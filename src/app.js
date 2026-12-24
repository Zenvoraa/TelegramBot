'use strict';

require('dotenv').config();

const cron = require('node-cron');
const { initDatabase, closeDatabase } = require('./database/database');
const { runMigrations } = require('./database/migrations/001_initial_schema');
const { createBot } = require('./bot/bot');
const { startSubscriptionServer, stopSubscriptionServer } = require('./services/subscriptionService');
const { setBotInstance, checkExpiryNotifications, checkTrafficNotifications } = require('./services/notificationService');
const { updateActiveServicesTraffic } = require('./services/serviceService');
const panelService = require('./services/panelService');
const logger = require('./utils/logger');

async function bootstrap() {
  logger.info('====================================');
  logger.info('Starting Multi-Panel X-UI Telegram Bot');
  logger.info('====================================');

  // Validate critical env variables
  const placeholderTokens = ['YOUR_BOT_TOKEN_HERE', 'YOUR_TELEGRAM_BOT_TOKEN_HERE'];
  if (!process.env.BOT_TOKEN || placeholderTokens.includes(process.env.BOT_TOKEN.trim())) {
    logger.error('❌ CRITICAL: BOT_TOKEN is missing or contains default placeholder in .env file!');
    logger.error('👉 Please edit the .env file and set BOT_TOKEN to your actual Telegram Bot Token from @BotFather.');
    process.exit(1);
  }

  if (!process.env.ENCRYPTION_KEY || process.env.ENCRYPTION_KEY.length < 16) {
    logger.warn('WARNING: ENCRYPTION_KEY is missing or too short (< 16 chars). X-UI passwords may not be securely stored.');
  }

  // 1. Initialize Database & Run Migrations
  try {
    initDatabase();
    await runMigrations();
    const upgradedPasswords = panelService.upgradeLegacyPanelPasswords();
    if (upgradedPasswords > 0) {
      logger.info(`Upgraded ${upgradedPasswords} stored panel password(s) to AES-256-GCM`);
    }
    logger.info('✅ Database initialized & migrations applied successfully');
  } catch (err) {
    logger.error('❌ Failed to initialize database or migrations:', err);
    process.exit(1);
  }

  // 2. Create Bot & set instance for notification service
  const bot = createBot();
  setBotInstance(bot);

  // 3. Start Subscription HTTP Server
  try {
    startSubscriptionServer();
    logger.info('✅ Subscription HTTP server started successfully');
  } catch (err) {
    logger.error('❌ Failed to start Subscription HTTP server:', err);
  }

  // 4. Register Background Cron Tasks
  // Expiry check daily at 09:00 AM
  cron.schedule('0 9 * * *', async () => {
    logger.info('⏰ Running daily expiry notifications check...');
    try {
      await checkExpiryNotifications();
    } catch (err) {
      logger.error('Error during expiry notification cron:', err);
    }
  });

  // Active services traffic sync & monitoring every 30 minutes
  cron.schedule('*/30 * * * *', async () => {
    logger.info('🔄 Running service traffic sync cron...');
    try {
      await updateActiveServicesTraffic();
      await checkTrafficNotifications();
    } catch (err) {
      logger.error('Error during traffic update cron:', err);
    }
  });

  // Panel connection check every 2 hours
  cron.schedule('0 */2 * * *', async () => {
    logger.info('📡 Running panel health check cron...');
    try {
      const panels = panelService.getAllPanels();
      for (const panel of panels) {
        if (panel.status === 'active') {
          const res = await panelService.testPanelConnection(panel.id);
          if (!res.success) {
            logger.warn(`Panel ${panel.name} (#${panel.id}) health check failed: ${res.message}`);
          }
        }
      }
    } catch (err) {
      logger.error('Error during panel health check cron:', err);
    }
  });

  logger.info('✅ Background cron jobs scheduled');

  // 5. Start Telegram Bot
  try {
    logger.info('🚀 Launching Telegram bot listener...');
    bot.api.setMyCommands([
      { command: 'start', description: 'شروع و منوی اصلی' },
      { command: 'services', description: 'سرویس‌های من' },
      { command: 'profile', description: 'پروفایل کاربری' },
      { command: 'help', description: 'راهنمای ربات' },
    ]).catch(() => {});
    bot.start({
      onStart: (botInfo) => {
        logger.info(`✅ Bot @${botInfo.username} is running and ready for requests!`);
      },
    }).catch((err) => {
      logger.error('❌ Failed to start Telegram bot listener:', err.message || err);
      process.exit(1);
    });
  } catch (err) {
    logger.error('❌ Failed to start Telegram bot:', err);
    process.exit(1);
  }
}

// Graceful Shutdown
function handleShutdown(signal) {
  logger.info(`Received ${signal}. Shutting down gracefully...`);
  
  try {
    stopSubscriptionServer();
    closeDatabase();
    logger.info('Clean shutdown completed.');
  } catch (err) {
    logger.error('Error during shutdown:', err);
  } finally {
    process.exit(0);
  }
}

process.on('SIGINT', () => handleShutdown('SIGINT'));
process.on('SIGTERM', () => handleShutdown('SIGTERM'));

process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

process.on('uncaughtException', (err) => {
  logger.error('Uncaught Exception thrown:', err);
});

// Run application
bootstrap();
