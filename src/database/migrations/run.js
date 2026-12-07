'use strict';

require('dotenv').config();
const { initDatabase } = require('../database');
const { runMigrations } = require('./001_initial_schema');
const logger = require('../../utils/logger');

async function main() {
  try {
    initDatabase();
    await runMigrations();
    logger.info('All migrations completed successfully.');
    process.exit(0);
  } catch (err) {
    logger.error('Migration failed:', err);
    process.exit(1);
  }
}

main();
