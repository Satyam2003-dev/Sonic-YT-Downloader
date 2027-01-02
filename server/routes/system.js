'use strict';

const express = require('express');
const router = express.Router();
const { resetSystem, revealFile, promptFolderDialog, sites } = require('../controllers/systemController');

router.post('/reset', resetSystem);
router.post('/reveal/:id', revealFile);
router.get('/dialog/folder', promptFolderDialog);
router.get('/sites', sites);

module.exports = router;
