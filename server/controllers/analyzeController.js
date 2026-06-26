'use strict';

const ytdlp = require('../services/ytdlpService');
const { validateUrl } = require('../middlewares/validator');

async function analyze(req, res, next) {
  try {
    const url = req.validatedUrl || req.body?.url;
    const isPlaylist = req.body?.isPlaylist === true || req.body?.isPlaylist === 'true';
    const browser = req.body?.browser || 'none';

    if (!url) return res.status(400).json({ success: false, error: 'URL is required.' });

    const result = validateUrl(url);
    if (!result.valid) return res.status(400).json({ success: false, error: result.error });

    if (isPlaylist) {
      const items = await ytdlp.analyzePlaylist(url, browser);
      return res.json({ success: true, type: 'playlist', items, count: items.length });
    }

    const metadata = await ytdlp.analyzeUrl(url, browser);
    return res.json({ success: true, type: 'video', data: metadata });
  } catch (err) {
    console.error('[Analyze] Error:', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
}

module.exports = { analyze };
