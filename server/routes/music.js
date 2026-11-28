'use strict';

// Streams used by the in-app Preview player (client/app.js → VideoPlayer).
//
// YouTube answers HTTP 403 when a browser requests the raw googlevideo URL that
// `yt-dlp -g` returns, so /stream and /video-stream hand back a local /pipe URL
// instead, and /pipe streams the media through yt-dlp's stdout.

const express = require('express');
const router = express.Router();
const ytdlp = require('../services/ytdlpService');

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const FORMAT_ID_RE = /^[A-Za-z0-9_-]{1,32}$/;
const BROWSER_RE = /^[a-z]{1,20}$/;

// Video-only DASH stream; the player pairs it with the audio stream. (The combined
// format 18 now returns HTTP 403 even to yt-dlp, so it can't be used.)
const AUTO_VIDEO = 'bestvideo[ext=mp4][height<=720]/bestvideo[ext=mp4]/bestvideo';
const AUTO_AUDIO = 'bestaudio[ext=m4a]/bestaudio';

function readParams(req, res) {
  const { id, format } = req.query;
  const browser = BROWSER_RE.test(req.query.browser || '') ? req.query.browser : 'none';
  if (!id || !VIDEO_ID_RE.test(id)) {
    res.status(400).json({ success: false, error: 'Invalid video id.' });
    return null;
  }
  if (format && !FORMAT_ID_RE.test(format)) {
    res.status(400).json({ success: false, error: 'Invalid format id.' });
    return null;
  }
  return { id, browser, format };
}

function pipeUrl(params) {
  return '/api/music/pipe?' + new URLSearchParams(params).toString();
}

// Audio-only preview stream
router.get('/stream', (req, res) => {
  const p = readParams(req, res);
  if (!p) return;
  res.json({ success: true, url: pipeUrl({ id: p.id, kind: 'audio', browser: p.browser }) });
});

// Video preview stream (a specific format id, or the best video-only stream up to 720p)
router.get('/video-stream', (req, res) => {
  const p = readParams(req, res);
  if (!p) return;
  const params = { id: p.id, kind: 'video', browser: p.browser };
  if (p.format) params.format = p.format;
  res.json({ success: true, url: pipeUrl(params) });
});

// The actual media bytes, piped from yt-dlp
router.get('/pipe', (req, res) => {
  const p = readParams(req, res);
  if (!p) return;
  const isAudio = req.query.kind === 'audio';
  const spec = p.format || (isAudio ? AUTO_AUDIO : AUTO_VIDEO);

  const stream = ytdlp.streamFormat(p.id, spec, p.browser);
  res.setHeader('Content-Type', isAudio ? 'audio/mp4' : 'video/mp4');
  res.setHeader('Cache-Control', 'no-store');

  stream.on('error', (err) => {
    console.error('[Preview] Stream failed:', (err.message || String(err)).split('\n')[0]);
    if (!res.headersSent) res.status(502).json({ success: false, error: 'Stream failed.' });
    else res.end();
  });
  stream.pipe(res);

  // Stop yt-dlp when the player goes away (seek, close, new video)
  res.on('close', () => {
    const proc = stream.ytDlpProcess;
    if (proc && proc.exitCode === null) proc.kill();
  });
});

module.exports = router;
