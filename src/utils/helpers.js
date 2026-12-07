'use strict';

const CryptoJS = require('crypto-js');
const { createCipheriv, createDecipheriv, createHash, randomBytes } = require('crypto');
const { v4: uuidv4 } = require('uuid');
const logger = require('./logger');

const GCM_PREFIX = 'aes-256-gcm:v1:';

/**
 * Encrypt a plaintext string using authenticated AES-256-GCM
 */
function encrypt(text) {
  const key = process.env.ENCRYPTION_KEY;
  if (!key) throw new Error('ENCRYPTION_KEY is not set in environment');

  const keyBytes = createHash('sha256').update(key, 'utf8').digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyBytes, iv);
  const encrypted = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `${GCM_PREFIX}${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
}

/**
 * Decrypt authenticated AES-GCM values and legacy CryptoJS AES-CBC values
 */
function decrypt(cipherText) {
  const key = process.env.ENCRYPTION_KEY;
  if (!key) throw new Error('ENCRYPTION_KEY is not set in environment');

  if (cipherText.startsWith(GCM_PREFIX)) {
    const [ivText, tagText, encryptedText] = cipherText.slice(GCM_PREFIX.length).split('.');
    const iv = Buffer.from(ivText || '', 'base64');
    const tag = Buffer.from(tagText || '', 'base64');
    const encrypted = Buffer.from(encryptedText || '', 'base64');
    if (iv.length !== 12 || tag.length !== 16 || !encryptedText) {
      throw new Error('Invalid AES-GCM ciphertext');
    }

    const keyBytes = createHash('sha256').update(key, 'utf8').digest();
    const decipher = createDecipheriv('aes-256-gcm', keyBytes, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  }

  const bytes = CryptoJS.AES.decrypt(cipherText, key);
  const plaintext = bytes.toString(CryptoJS.enc.Utf8);
  if (!plaintext && cipherText) throw new Error('Unable to decrypt legacy AES-CBC ciphertext');
  return plaintext;
}

function isAuthenticatedCiphertext(cipherText) {
  return typeof cipherText === 'string' && cipherText.startsWith(GCM_PREFIX);
}

/**
 * Generate a random UUID v4
 */
function generateUUID() {
  return uuidv4();
}

/**
 * Format bytes to human-readable string (GB/MB/KB)
 */
function formatBytes(bytes) {
  if (!bytes || bytes === 0) return '0 B';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(2)} MB`;
  const kb = bytes / 1024;
  if (kb >= 1) return `${kb.toFixed(2)} KB`;
  return `${bytes} B`;
}

/**
 * Convert GB to bytes
 */
function gbToBytes(gb) {
  return gb * 1024 * 1024 * 1024;
}

/**
 * Convert bytes to GB (float)
 */
function bytesToGb(bytes) {
  return bytes / (1024 * 1024 * 1024);
}

/**
 * Format a date to Persian-style string
 */
function formatDate(date) {
  if (!date) return 'نامشخص';
  const d = new Date(date);
  if (isNaN(d.getTime())) return 'نامشخص';
  return d.toLocaleDateString('fa-IR', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

/**
 * Format a datetime to full string
 */
function formatDateTime(date) {
  if (!date) return 'نامشخص';
  const d = new Date(date);
  if (isNaN(d.getTime())) return 'نامشخص';
  return d.toLocaleString('fa-IR');
}

/**
 * Calculate days remaining until a date
 */
function daysRemaining(expiryDate) {
  if (!expiryDate) return 0;
  const now = new Date();
  const expiry = new Date(expiryDate);
  const diff = expiry - now;
  if (diff <= 0) return 0;
  return Math.ceil(diff / (1000 * 60 * 60 * 24));
}

/**
 * Format price to Persian number with comma
 */
function formatPrice(amount) {
  if (!amount && amount !== 0) return '---';
  return amount.toLocaleString('fa-IR') + ' تومان';
}

/**
 * Add days to a date
 */
function addDays(date, days) {
  const result = new Date(date || new Date());
  result.setDate(result.getDate() + days);
  return result;
}

/**
 * Generate a random subscription token
 */
function generateSubToken() {
  return uuidv4().replace(/-/g, '');
}

/**
 * Sanitize client name - only allow safe characters
 */
function sanitizeClientName(name) {
  if (!name) return '';
  // Allow letters (any language), numbers, hyphens, underscores
  return name.replace(/[^a-zA-Z0-9\u0600-\u06FF\-_]/g, '').substring(0, 30);
}

/**
 * Generate a unique email for XUI client
 * Format: clientName_randomPart@bot
 */
function generateClientEmail(clientName, serviceId) {
  const safe = sanitizeClientName(clientName).toLowerCase().replace(/\s+/g, '_');
  const suffix = Math.random().toString(36).substring(2, 7);
  return `${safe}_${serviceId}_${suffix}`;
}

/**
 * Validate URL format
 */
function isValidUrl(url) {
  try {
    const u = new URL(url);
    return ['http:', 'https:'].includes(u.protocol);
  } catch {
    return false;
  }
}

/**
 * Normalize an X-UI / 3x-ui base URL by stripping trailing dashboard/login paths
 * e.g. https://ip:2053/mybasepath/panel/inbounds -> https://ip:2053/mybasepath
 */
function normalizePanelUrl(rawUrl) {
  if (!rawUrl) return '';
  let cleaned = String(rawUrl).trim();
  try {
    const u = new URL(cleaned);
    let pathname = u.pathname.replace(/\/+$/, '');
    pathname = pathname.replace(/\/(login|panel\/inbounds|panel\/settings|panel\/xray|panel)$/i, '');
    return `${u.origin}${pathname}`;
  } catch {
    return cleaned
      .replace(/\/+$/, '')
      .replace(/\/(login|panel\/inbounds|panel\/settings|panel\/xray|panel)$/i, '')
      .replace(/\/+$/, '');
  }
}

/**
 * Sleep for ms milliseconds
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Chunk array into smaller arrays
 */
function chunkArray(arr, size) {
  const chunks = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}

/**
 * Escape HTML/Markdown special characters for Telegram
 */
function escapeMarkdown(text) {
  if (!text) return '';
  return String(text).replace(/[_*[\]()~`>#+\-=|{}.!\\]/g, '\\$&');
}

function escapeHtml(text) {
  return String(text ?? '').replace(/[&<>\"]/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
  })[character]);
}

/**
 * Truncate text to max length
 */
function truncate(text, maxLength = 100) {
  if (!text) return '';
  if (text.length <= maxLength) return text;
  return text.substring(0, maxLength - 3) + '...';
}

module.exports = {
  encrypt,
  decrypt,
  isAuthenticatedCiphertext,
  generateUUID,
  formatBytes,
  gbToBytes,
  bytesToGb,
  formatDate,
  formatDateTime,
  daysRemaining,
  formatPrice,
  addDays,
  generateSubToken,
  sanitizeClientName,
  generateClientEmail,
  isValidUrl,
  normalizePanelUrl,
  sleep,
  chunkArray,
  escapeMarkdown,
  escapeHtml,
  truncate,
};
