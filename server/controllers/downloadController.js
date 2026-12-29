'use strict';

const queue = require('../services/queueService');
const db    = require('../services/dbService');
const path  = require('path');
const fs    = require('fs');
const ytdlp = require('../services/ytdlpService');
const { validateUrl, validateFormat, cleanBrowser, isLocalRequest, QUALITY_RE } = require('../middlewares/validator');

const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const int = (v) => Math.max(0, parseInt(v, 10) || 0);

function badRequest(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/** Validate the options shared by every item of a request; returns the resolved folder */
function resolveFolder(req, folder) {
  if (!folder || typeof folder !== 'string') return '';
  // Only the person at this computer may choose where files are written
  if (!isLocalRequest(req)) throw badRequest('A custom folder can only be chosen on the computer running the app.', 403);

  const dir = folder.trim().replace(/^['"]|['"]$/g, '');
  if (!path.isAbsolute(dir)) throw badRequest('The download folder must be an absolute path.');
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
  } catch (e) {
    throw badRequest(`Cannot save to that folder: ${e.message}`);
  }
  return path.resolve(dir);
}

/** Turn untrusted request fields into a queue item */
function parseItem(body) {
  const { format = 'mp4', quality = 'best' } = body;
  const file_type = body.file_type === 'audio' ? 'audio' : 'video';

  const url = validateUrl(body.url);
  if (!url.valid) throw badRequest(url.error);
  const fmt = validateFormat(format, file_type);
  if (!fmt.valid) throw badRequest(fmt.error);
  if (!QUALITY_RE.test(String(quality))) throw badRequest('Invalid quality.');

  return {
    url: url.url,
    title: text(body.title, 500),
    author: text(body.author, 200),
    thumbnail: /^https:\/\//.test(body.thumbnail || '') ? text(body.thumbnail, 1000) : '',
    duration: int(body.duration),
    format,
    quality: String(quality),
    bitrate: int(body.bitrate) ? String(int(body.bitrate)) : '',
    file_type,
    priority: parseInt(body.priority, 10) || 0,
    is_playlist: !!body.is_playlist,
    playlist_title: text(body.playlist_title, 300),
    playlist_count: int(body.playlist_count),
    playlist_index: int(body.playlist_index),
    browser: cleanBrowser(body.browser)
  };
}

function sendError(res, err) {
  if (!err.status) console.error('[Download] Error:', err);
  res.status(err.status || 500).json({ success: false, error: err.message });
}

async function startDownload(req, res) {
  try {
    const item = parseItem(req.body);
    const id = queue.add({ ...item, download_path: resolveFolder(req, req.body.download_path) });
    res.json({ success: true, id, message: 'Added to download queue.' });
  } catch (err) {
    sendError(res, err);
  }
}

/** Queue many videos (a playlist) in one request: { items: [...], ...options shared by all } */
async function startBatch(req, res) {
  try {
    const { items, ...shared } = req.body;
    if (!Array.isArray(items) || items.length === 0) throw badRequest('No videos selected.');
    // Validate everything first, so a bad item doesn't leave half a playlist queued
    const parsed = items.map((it, i) => parseItem({
      ...shared, ...it, is_playlist: true, playlist_count: items.length, playlist_index: i + 1
    }));
    if (parsed.length > queue.room) {
      throw badRequest(`The queue has room for ${queue.room} more downloads, but ${parsed.length} were selected.`, 409);
    }
    const download_path = resolveFolder(req, shared.download_path);
    const ids = parsed.map(it => queue.add({ ...it, download_path }));
    res.json({ success: true, ids, count: ids.length });
  } catch (err) {
    sendError(res, err);
  }
}

/** Respond to an action on one queue item */
function reply(res, ok, message, error) {
  if (ok) return res.json({ success: true, message });
  return res.status(409).json({ success: false, error });
}

async function retryDownload(req, res) {
  try {
    if (queue.room === 0) throw badRequest('The queue is full.', 409);
    const browser = req.body?.browser ? cleanBrowser(req.body.browser) : null;
    reply(res, queue.retry(req.params.id, browser), 'Download restarted.', 'This download cannot be retried.');
  } catch (err) {
    sendError(res, err);
  }
}

async function pauseAll(_req, res) {
  res.json({ success: true, count: queue.pauseAll() });
}

async function resumeAll(_req, res) {
  res.json({ success: true, count: queue.resumeAll() });
}

async function pauseDownload(req, res) {
  reply(res, queue.pause(req.params.id), 'Download paused.', 'Download not active.');
}

async function resumeDownload(req, res) {
  reply(res, queue.resume(req.params.id), 'Download resumed.', 'Download not paused.');
}

async function cancelDownload(req, res) {
  reply(res, queue.cancel(req.params.id), 'Download cancelled.', 'Download not found.');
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

    // Older downloads were stored as "<id>.mp4"; give those their title back
    const ext = path.extname(filePath);
    const filename = path.basename(filePath, ext) === id
      ? ytdlp.sanitizeFilename(item.title) + ext
      : path.basename(filePath);
    // Handles Range requests, so an interrupted save can continue
    res.download(filePath, filename, { dotfiles: 'allow' }, (err) => {
      if (err && !res.headersSent) res.status(500).json({ success: false, error: 'File read error.' });
    });
  } catch (err) {
    console.error('[ServeFile] Error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
}

module.exports = {
  startDownload,
  startBatch,
  retryDownload,
  pauseAll,
  resumeAll,
  pauseDownload,
  resumeDownload,
  cancelDownload,
  getQueue,
  getProgress,
  serveFile
};
