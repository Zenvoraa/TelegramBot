'use strict';

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const logger = require('../src/utils/logger');

function runBackup() {
  const dbPath = process.env.DATABASE_PATH || './database/bot.db';
  const resolvedDbPath = path.resolve(dbPath);

  if (!fs.existsSync(resolvedDbPath)) {
    logger.warn(`Backup warning: Database file not found at ${resolvedDbPath}. Nothing to backup yet.`);
    return;
  }

  const backupDir = path.resolve('./backups');
  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  }
  if (process.platform !== 'win32') {
    fs.chmodSync(backupDir, 0o700);
  }

  const now = new Date();
  const timestamp = now.toISOString().replace(/[:.]/g, '-');
  const backupFileName = `backup_${timestamp}.db`;
  const backupPath = path.join(backupDir, backupFileName);

  try {
    fs.copyFileSync(resolvedDbPath, backupPath);
    if (process.platform !== 'win32') {
      fs.chmodSync(backupPath, 0o600);
    }
    const sizeMb = (fs.statSync(backupPath).size / (1024 * 1024)).toFixed(2);
    logger.info(`✅ Database backup created successfully: ${backupFileName} (${sizeMb} MB)`);

    // Clean up old backups (keep last 30)
    const MAX_BACKUPS = 30;
    const files = fs.readdirSync(backupDir)
      .filter(f => f.startsWith('backup_') && f.endsWith('.db'))
      .map(f => ({
        name: f,
        path: path.join(backupDir, f),
        mtime: fs.statSync(path.join(backupDir, f)).mtimeMs,
      }))
      .sort((a, b) => b.mtime - a.mtime);

    if (files.length > MAX_BACKUPS) {
      const toDelete = files.slice(MAX_BACKUPS);
      toDelete.forEach(file => {
        fs.unlinkSync(file.path);
        logger.info(`Removed old backup file: ${file.name}`);
      });
    }
  } catch (err) {
    if (fs.existsSync(backupPath)) fs.unlinkSync(backupPath);
    logger.error('❌ Failed to create database backup:', err);
    process.exit(1);
  }
}

runBackup();
