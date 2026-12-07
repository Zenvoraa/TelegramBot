'use strict';

const QRCode = require('qrcode');
const logger = require('../utils/logger');

/**
 * Generate QR code as a Buffer (PNG)
 */
async function generateQRBuffer(text) {
  try {
    const buffer = await QRCode.toBuffer(text, {
      type: 'png',
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 400,
      color: {
        dark: '#000000',
        light: '#FFFFFF',
      },
    });
    return buffer;
  } catch (err) {
    logger.error('QR generation error:', err);
    throw new Error(`Failed to generate QR code: ${err.message}`);
  }
}

/**
 * Generate QR code as base64 string
 */
async function generateQRBase64(text) {
  try {
    return await QRCode.toDataURL(text, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 400,
    });
  } catch (err) {
    logger.error('QR generation error:', err);
    throw new Error(`Failed to generate QR code: ${err.message}`);
  }
}

/**
 * Generate QR for subscription URL
 */
async function generateSubscriptionQR(subscriptionUrl) {
  return generateQRBuffer(subscriptionUrl);
}

/**
 * Generate QR for a config link
 */
async function generateConfigQR(configLink) {
  return generateQRBuffer(configLink);
}

module.exports = {
  generateQRBuffer,
  generateQRBase64,
  generateSubscriptionQR,
  generateConfigQR,
};
