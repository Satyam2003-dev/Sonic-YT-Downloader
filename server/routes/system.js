'use strict';

const express = require('express');
const router = express.Router();
const { resetSystem, revealFile, promptFolderDialog } = require('../controllers/systemController');

router.post('/reset', resetSystem);
router.post('/reveal/:id', revealFile);
router.get('/dialog/folder', promptFolderDialog);

module.exports = router;
