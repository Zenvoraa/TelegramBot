'use strict';

const path = require('path');
const fs = require('fs');
const logger = require('../utils/logger');

let dbInstance = null;

class DatabaseWrapper {
  constructor(dbPath) {
    let DatabaseSync = null;

    try {
      DatabaseSync = require('node:sqlite').DatabaseSync;
    } catch (e) {
      throw new Error('Node.js 22.13 or newer with node:sqlite is required.', { cause: e });
    }

    logger.info('Using native Node.js node:sqlite (DatabaseSync) database engine');
    this.engine = 'node:sqlite';
    this.db = new DatabaseSync(dbPath);

    this.initPragmas();
  }

  initPragmas() {
    this.exec('PRAGMA journal_mode = WAL;');
    this.exec('PRAGMA synchronous = NORMAL;');
    this.exec('PRAGMA foreign_keys = ON;');
  }

  pragma(statement) {
    return this.exec(`PRAGMA ${statement}`);
  }

  exec(sql) {
    return this.db.exec(sql);
  }

  transaction(fn) {
    const self = this;
    if (this.engine === 'better-sqlite3') {
      return this.db.transaction(fn);
    }
    return (...args) => {
      self.exec('BEGIN TRANSACTION;');
      try {
        const res = fn(...args);
        self.exec('COMMIT;');
        return res;
      } catch (err) {
        try { self.exec('ROLLBACK;'); } catch (e) {}
        throw err;
      }
    };
  }

  prepare(sql) {
    const stmt = this.db.prepare(sql);
    const self = this;

    return {
      run(...params) {
        const res = stmt.run(...params);
        return {
          changes: Number(res.changes),
          lastInsertRowid: res.lastInsertRowid !== undefined ? Number(res.lastInsertRowid) : undefined,
        };
      },
      get(...params) {
        return stmt.get(...params);
      },
      all(...params) {
        return stmt.all(...params);
      },
    };
  }

  close() {
    this.db.close();
  }
}

function getDatabase() {
  if (!dbInstance) {
    throw new Error('Database not initialized. Call initDatabase() first.');
  }
  return dbInstance;
}

function initDatabase() {
  const dbPath = process.env.DATABASE_PATH || './database/bot.db';
  const isMemoryDatabase = dbPath === ':memory:' || dbPath.startsWith('file::memory:');
  const dbDir = path.dirname(dbPath);

  if (!isMemoryDatabase && !fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true, mode: 0o700 });
  }

  dbInstance = new DatabaseWrapper(dbPath);
  if (process.platform !== 'win32' && !isMemoryDatabase) {
    fs.chmodSync(dbPath, 0o600);
  }
  logger.info(`Database initialized: ${dbPath}`);
  return dbInstance;
}

function closeDatabase() {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
    logger.info('Database connection closed.');
  }
}

module.exports = { initDatabase, getDatabase, closeDatabase };
