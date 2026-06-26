'use strict';

const express = require('express');
const router = express.Router();
const { resetSystem, promptFolderDialog } = require('../controllers/systemController');

router.post('/reset', resetSystem);
router.get('/dialog/folder', promptFolderDialog);

module.exports = router;
