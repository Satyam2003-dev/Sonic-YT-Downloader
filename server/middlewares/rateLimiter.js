'use strict';

const { rateLimit } = require('express-rate-limit');
require('dotenv').config({ path: require('path').join(__dirname, '../.env'), quiet: true });

const windowMs = parseInt(process.env.RATE_LIMIT_WINDOW_MS || '900000', 10);
const max = parseInt(process.env.RATE_LIMIT_MAX || '1000', 10);
const analyzeMax = parseInt(process.env.ANALYZE_RATE_LIMIT_MAX || '300', 10);

const generalLimiter = rateLimit({
  windowMs,
  limit: max,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many requests, please try again later.' }
});

const analyzeLimiter = rateLimit({
  windowMs,
  limit: analyzeMax,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many analysis requests, please try again later.' }
});

const downloadLimiter = rateLimit({
  windowMs: 60000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many download requests, please slow down.' }
});

module.exports = { generalLimiter, analyzeLimiter, downloadLimiter };
