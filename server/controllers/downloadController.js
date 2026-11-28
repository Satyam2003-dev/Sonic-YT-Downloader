'use strict';

const queue = require('../services/queueService');
const db    = require('../services/dbService');
const path  = require('path');
const fs    = require('fs');
const ytdlp = require('../services/ytdlpService');
const { validateUrl, validateFormat } = require('../middlewares/validator');

async function startDownload(req, res) {
  try {
    let {
      url, title, author, thumbnail, duration,
      format   = 'mp4',
      quality  = 'best',
      codec    = '',
      bitrate  = '',
      file_type = 'video',
      priority  = 0,
      is_playlist   = false,
      playlist_title = '',
      playlist_count = 0,
      playlist_index = 0,
      download_path  = '',
      browser        = 'none'
    } = req.body;

    const urlResult = validateUrl(url);
    if (!urlResult.valid) return res.status(400).json({ success: false, error: urlResult.error });

    const fmtResult = validateFormat(format, file_type);
    if (!fmtResult.valid) return res.status(400).json({ success: false, error: fmtResult.error });

    // On Vercel files can only go to /tmp — ignore any client-supplied folder
    if (process.env.VERCEL) download_path = '';

    // Sanitize and validate custom user save path
    if (download_path && typeof download_path === 'string') {
      download_path = download_path.trim().replace(/^['"]|['"]$/g, '');

      const resolved = path.resolve(download_path);

      // Security: block path traversal / relative tricks but allow any absolute path
      if (!path.isAbsolute(resolved)) {
        return res.status(400).json({ success: false, error: 'Invalid download_path — must be an absolute path.' });
      }

      // Create directory if missing
      try {
        if (!fs.existsSync(resolved)) fs.mkdirSync(resolved, { recursive: true });
        download_path = resolved;
      } catch (e) {
        return res.status(400).json({ success: false, error: 'Unable to create download directory: ' + e.message });
      }
    }

    const id = await queue.add({
      url: urlResult.url, title, author, thumbnail, duration,
      format, quality, codec, bitrate, file_type,
      priority: parseInt(priority) || 0,
      is_playlist, playlist_title,
      playlist_count: parseInt(playlist_count) || 0,
      playlist_index: parseInt(playlist_index) || 0,
      download_path,
      browser
    });

    // Vercel: keep this function instance alive until yt-dlp finishes (bounded by maxDuration),
    // otherwise the background download is frozen as soon as this response is sent.
    if (process.env.VERCEL) {
      try { require('@vercel/functions').waitUntil(queue.whenSettled(id)); }
      catch (e) { console.warn('[Download] waitUntil unavailable:', e.message); }
    }

    res.json({ success: true, id, message: 'Added to download queue.' });
  } catch (err) {
    console.error('[Download] startDownload error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
}

async function pauseDownload(req, res) {
  const { id } = req.params;
  const success = queue.pause(id);
  res.json({ success, message: success ? 'Download paused.' : 'Download not active.' });
}

async function resumeDownload(req, res) {
  const { id } = req.params;
  const success = queue.resume(id);
  res.json({ success, message: success ? 'Download resumed.' : 'Download not paused.' });
}

async function cancelDownload(req, res) {
  const { id } = req.params;
  const success = queue.cancel(id);
  res.json({ success, message: success ? 'Download cancelled.' : 'Download not found.' });
}

async function getQueue(req, res) {
  const status = queue.getQueueStatus();
  res.json({ success: true, data: status });
}

async function getProgress(req, res) {
  const { id } = req.params;
  const data = db.getDownload(id);
  if (!data) return res.status(404).json({ success: false, error: 'Download not found.' });
  res.json({ success: true, data });
}

async function serveFile(req, res) {
  try {
    const { id } = req.params;
    const item = db.getDownload(id);

    if (!item) return res.status(404).json({ success: false, error: 'Download not found.' });
    if (item.status !== 'completed') return res.status(400).json({ success: false, error: 'Download not yet completed.' });

    const filePath = item.file_path;
    if (!filePath || !fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, error: 'File not found on disk.' });
    }

    const filename = path.basename(filePath);
    const stat = fs.statSync(filePath);

    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', stat.size);

    const stream = fs.createReadStream(filePath);
    stream.pipe(res);

    stream.on('error', (err) => {
      console.error('[ServeFile] Stream error:', err.message);
      if (!res.headersSent) res.status(500).json({ success: false, error: 'File read error.' });
    });
  } catch (err) {
    console.error('[ServeFile] Error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
}

module.exports = {
  startDownload,
  pauseDownload,
  resumeDownload,
  cancelDownload,
  getQueue,
  getProgress,
  serveFile
};
