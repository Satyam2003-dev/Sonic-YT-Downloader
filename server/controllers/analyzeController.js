'use strict';

const ytdlp = require('../services/ytdlpService');
const { validateUrl, cleanBrowser } = require('../middlewares/validator');

async function analyze(req, res, next) {
  try {
    const url = req.validatedUrl || req.body?.url;
    const isPlaylist = req.body?.isPlaylist === true || req.body?.isPlaylist === 'true';
    const browser = cleanBrowser(req.body?.browser);

    if (!url) return res.status(400).json({ success: false, error: 'URL is required.' });

    const result = validateUrl(url);
    if (!result.valid) return res.status(400).json({ success: false, error: result.error });

    if (isPlaylist) {
      const items = await ytdlp.analyzePlaylist(url, browser);
      if (items.length === 0) {
        return res.status(404).json({ success: false, error: 'No playable videos were found in this playlist.' });
      }
      return res.json({
        success: true, type: 'playlist', title: items[0].playlistTitle || 'Playlist', items, count: items.length
      });
    }

    const metadata = await ytdlp.analyzeUrl(url, browser);
    return res.json({ success: true, type: 'video', data: metadata });
  } catch (err) {
    console.error('[Analyze] Error:', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
}

module.exports = { analyze };
