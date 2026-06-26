'use strict';

const rateLimit = require('express-rate-limit');
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

const windowMs = parseInt(process.env.RATE_LIMIT_WINDOW_MS || '900000', 10);
const max = parseInt(process.env.RATE_LIMIT_MAX || '100', 10);
const analyzeMax = parseInt(process.env.ANALYZE_RATE_LIMIT_MAX || '30', 10);

const generalLimiter = rateLimit({
  windowMs,
  max,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' }
});

const analyzeLimiter = rateLimit({
  windowMs,
  max: analyzeMax,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many analysis requests, please try again later.' }
});

const downloadLimiter = rateLimit({
  windowMs: 60000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many download requests, please slow down.' }
});

const musicLimiter = rateLimit({
  windowMs: 60000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many music requests, please try again later.' }
});

module.exports = { generalLimiter, analyzeLimiter, downloadLimiter, musicLimiter };
