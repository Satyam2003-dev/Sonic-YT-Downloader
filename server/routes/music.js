'use strict';

const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/musicController');
const { generalLimiter } = require('../middlewares/rateLimiter');

router.get('/search', generalLimiter, ctrl.searchMusic);
router.get('/trending', generalLimiter, ctrl.trendingMusic);
router.get('/stream', generalLimiter, ctrl.streamMusic);
router.get('/video-stream', generalLimiter, ctrl.streamVideo);
router.get('/similar', generalLimiter, ctrl.getSimilarSongs);

module.exports = router;
