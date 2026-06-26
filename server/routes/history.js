'use strict';

const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/historyController');

router.get('/', ctrl.getHistory);
router.get('/export', ctrl.exportHistory);
router.delete('/clear', ctrl.clearHistory);
router.delete('/:id', ctrl.deleteHistoryItem);

module.exports = router;
