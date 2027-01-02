'use strict';

// Streams used by the in-app Preview player (client/app.js → VideoPlayer).
//
// Sites answer HTTP 403 when a browser requests the raw media URL that `yt-dlp -g`
// returns, so /pipe streams the media through yt-dlp's stdout instead.

const express = require('express');
const router = express.Router();
const ytdlp = require('../services/ytdlpService');
const { cleanBrowser, validateUrl, isLocalRequest, QUALITY_RE } = require('../middlewares/validator');

// Video-only stream; the player pairs it with the audio stream.
const AUTO_VIDEO = 'bestvideo[ext=mp4][height<=720]/bestvideo[ext=mp4]/bestvideo';
const AUTO_AUDIO = 'bestaudio[ext=m4a]/bestaudio';
// Sites that serve picture and sound in one file. Plain http first: HLS arrives as MPEG-TS,
// which browsers other than Safari cannot play.
const AUTO_COMBINED = 'best[protocol^=http][ext=mp4][height<=720]/best[protocol^=http][ext=mp4]/best[ext=mp4]/best';

// kind: video (picture only) | audio (sound only) | combined (both in one stream)
router.get('/pipe', (req, res) => {
  const link = validateUrl(req.query.url, { allowPrivate: isLocalRequest(req) });
  if (!link.valid) return res.status(400).json({ success: false, error: link.error });
  const format = req.query.format;
  if (format && !QUALITY_RE.test(format)) return res.status(400).json({ success: false, error: 'Invalid format id.' });
  const browser = cleanBrowser(req.query.browser);
  const kind = ['audio', 'combined'].includes(req.query.kind) ? req.query.kind : 'video';
  const spec = format || { audio: AUTO_AUDIO, combined: AUTO_COMBINED, video: AUTO_VIDEO }[kind];

  const proc = ytdlp.streamFormat(link.url, spec, browser, Math.max(0, parseInt(req.query.item, 10) || 0));
  let stderr = '';
  proc.stderr.on('data', (d) => { stderr = (stderr + d).slice(-5000); });

  const fail = (message) => {
    console.error('[Preview] Stream failed:', message);
    if (!res.headersSent) res.status(502).json({ success: false, error: message });
    else res.destroy(); // a cut connection, not a clean end, so the player knows it is incomplete
  };

  // Send headers only once there is media, so failures can still be reported as errors
  proc.stdout.once('data', (first) => {
    res.setHeader('Content-Type', kind === 'audio' ? 'audio/mp4' : 'video/mp4');
    res.setHeader('Cache-Control', 'no-store');
    res.write(first);
    proc.stdout.pipe(res, { end: false });
  });
  proc.on('error', (err) => fail(err.message));
  proc.on('close', (code) => {
    if (res.destroyed || res.writableEnded) return;
    if (code === 0 && res.headersSent) res.end();
    else fail(ytdlp.friendlyError(new Error(stderr || `yt-dlp exited with code ${code}`)));
  });

  // Stop yt-dlp when the player goes away (close, new video)
  res.on('close', () => ytdlp.killProcess(proc));
});

module.exports = router;
