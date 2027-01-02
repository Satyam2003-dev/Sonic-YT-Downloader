'use strict';

const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/downloadController');
const { downloadLimiter } = require('../middlewares/rateLimiter');

router.post('/', downloadLimiter, ctrl.startDownload);
router.post('/batch', downloadLimiter, ctrl.startBatch);
router.post('/retry/:id', ctrl.retryDownload);
router.post('/pause-all', ctrl.pauseAll);
router.post('/resume-all', ctrl.resumeAll);
router.post('/pause/:id', ctrl.pauseDownload);
router.post('/resume/:id', ctrl.resumeDownload);
router.post('/cancel/:id', ctrl.cancelDownload);
router.get('/queue', ctrl.getQueue);
router.get('/history', ctrl.getHistory);
router.post('/history/clear', ctrl.clearHistory);
router.get('/progress/:id', ctrl.getProgress);
router.get('/file/:id', ctrl.serveFile);

module.exports = router;
