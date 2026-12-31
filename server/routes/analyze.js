'use strict';

const express = require('express');
const router = express.Router();
const { analyze } = require('../controllers/analyzeController');
const { analyzeLimiter } = require('../middlewares/rateLimiter');
const { urlValidationMiddleware } = require('../middlewares/validator');

router.post('/', analyzeLimiter, urlValidationMiddleware, analyze);

module.exports = router;
