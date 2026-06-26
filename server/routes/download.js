'use strict';

const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/downloadController');
const { downloadLimiter } = require('../middlewares/rateLimiter');

router.post('/', downloadLimiter, ctrl.startDownload);
router.post('/pause/:id', ctrl.pauseDownload);
router.post('/resume/:id', ctrl.resumeDownload);
router.post('/cancel/:id', ctrl.cancelDownload);
router.get('/queue', ctrl.getQueue);
router.get('/progress/:id', ctrl.getProgress);
router.get('/file/:id', ctrl.serveFile);

module.exports = router;
