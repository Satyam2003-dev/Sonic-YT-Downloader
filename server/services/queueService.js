'use strict';

const fs = require('fs');
const { EventEmitter } = require('events');
const { randomUUID } = require('crypto'); // built into Node: no package needed for ids
const db = require('./dbService');
const ytdlp = require('./ytdlpService');
const files = require('./fileService');
require('dotenv').config({ path: require('path').join(__dirname, '../.env'), quiet: true });

const MAX_CONCURRENT = parseInt(process.env.MAX_CONCURRENT_DOWNLOADS || '3', 10);
const MAX_QUEUE = parseInt(process.env.MAX_QUEUE_SIZE || '200', 10);

// Failures that another download method cannot fix
const FINAL_ERROR = /DRM|private|members-only|paid|signed in|age-restricted|not available in your region|unavailable|not been released|No downloadable|FFmpeg is missing|could not be converted/i;

class QueueService extends EventEmitter {
  constructor() {
    super();
    this.active = new Map();   // id → { emitter, process }
    this.queue = [];           // ordered pending items
    this.paused = new Set();   // ids that are user-paused
  }

  /**
   * Bring back downloads that were unfinished when the server stopped.
   * They come back paused, so nothing starts without the user asking.
   */
  restore() {
    for (const item of db.getUnfinished()) {
      this.paused.add(item.id);
      db.updateDownload(item.id, { status: 'paused', speed: '', eta: '' });
    }
    // Older versions never saved file sizes; read them from the files that still exist
    const noSize = db.db.prepare("SELECT id, file_path FROM downloads WHERE status = 'completed' AND file_path != '' AND COALESCE(total_bytes, 0) = 0").all();
    for (const { id, file_path } of noSize) {
      const size = fs.statSync(file_path, { throwIfNoEntry: false })?.size;
      if (size) db.updateDownload(id, { total_bytes: size });
    }
    if (this.paused.size) console.log(`[Queue] Restored ${this.paused.size} unfinished download(s) as paused`);
  }

  get size() {
    return this.queue.length + this.active.size + this.paused.size;
  }

  /** How many more downloads the queue accepts */
  get room() {
    return Math.max(0, MAX_QUEUE - this.size);
  }

  /**
   * Choose a file name that neither exists on disk nor is claimed by another queued download.
   * Without this, yt-dlp sees the old file and reports "already downloaded".
   */
  _uniqueName(title, downloadPath, format) {
    const ext = format === 'compat' ? 'mp4' : format; // the old-device format is still an .mp4 file
    const dir = downloadPath || ytdlp.DOWNLOAD_DIR;
    const taken = new Set();
    try {
      for (const f of fs.readdirSync(dir)) taken.add(f.toLowerCase());
    } catch { /* folder doesn't exist yet */ }
    const claimed = new Set(
      db.getUnfinished()
        .filter(i => (i.download_path || ytdlp.DOWNLOAD_DIR) === dir)
        .map(i => (i.output_name || '').toLowerCase())
    );
    const base = ytdlp.sanitizeFilename(title);
    for (let n = 1; ; n++) {
      const name = n === 1 ? base : `${base} (${n})`;
      const lower = name.toLowerCase();
      // 'original' keeps whatever extension the site serves, so any file with this name counts
      const onDisk = (ext === 'original' ? [...taken].some(f => f.startsWith(`${lower}.`)) : taken.has(`${lower}.${ext}`))
        || [...taken].some(f => ytdlp.isPartial(f, lower));
      if (!onDisk && !claimed.has(lower)) return name;
    }
  }

  /**
   * Add an item to the queue
   */
  add({ url, title, author, thumbnail, duration, format, quality, codec, bitrate, file_type, is_playlist, playlist_title, playlist_count, playlist_index, playlist_item = 0, clip_start = 0, clip_end = 0, subs = '', priority = 0, download_path = '', browser = 'none' }) {
    if (this.room === 0) {
      const err = new Error(`The queue is full (${MAX_QUEUE} downloads). Wait for some to finish, or cancel a few.`);
      err.status = 409;
      throw err;
    }

    const id = randomUUID();

    db.insertDownload({
      id,
      url,
      title: title || 'Unknown',
      author: author || '',
      thumbnail: thumbnail || '',
      duration: duration || 0,
      format: format || 'mp4',
      quality: quality || 'best',
      codec: codec || '',
      bitrate: bitrate || '',
      file_type: file_type || 'video',
      status: 'waiting',
      priority,
      is_playlist: is_playlist ? 1 : 0,
      playlist_title: playlist_title || '',
      playlist_count: playlist_count || 0,
      playlist_index: playlist_index || 0,
      download_path,
      browser,
      playlist_item,
      output_name: this._uniqueName(title || id, download_path, format || 'mp4')
    });
    if (clip_start || clip_end || subs) db.updateDownload(id, { clip_start, clip_end, subs });
    db.incrementDailyStat('total_downloads');

    this.queue.push({ id, priority });
    this.queue.sort((a, b) => b.priority - a.priority);

    this._processNext();
    this._changed();

    return id;
  }

  /** Tell clients the queue changed (once per tick, however many items changed) */
  _changed() {
    if (this._changePending) return;
    this._changePending = true;
    setImmediate(() => {
      this._changePending = false;
      this.emit('queue-updated', this.getQueueStatus());
    });
  }

  /**
   * Process next item from queue if slot available
   */
  _processNext() {
    while (this.active.size < MAX_CONCURRENT && this.queue.length > 0) {
      this._startDownload(this.queue.shift().id);
    }
  }

  /**
   * Start downloading an item
   */
  _startDownload(id, forceNoCookies = false, alternative = false) {
    const item = db.getDownload(id);
    if (!item) return;

    const browserToUse = forceNoCookies ? 'none' : (item.browser || 'none');

    const emitter = item.file_type === 'file' ? files.download({
      id, url: item.url, outputName: item.output_name, ext: item.format, downloadPath: item.download_path
    }) : item.file_type === 'text' ? ytdlp.downloadText({
      id, url: item.url, outputName: item.output_name, format: item.format, subs: item.subs,
      downloadPath: item.download_path, playlistItem: item.playlist_item || 0, browser: browserToUse
    }) : ytdlp.download({
      id,
      url: item.url,
      outputName: item.output_name,
      ext: item.format,
      isAudio: item.file_type === 'audio',
      audioBitrate: parseInt(item.bitrate, 10) || null,
      quality: item.quality,
      downloadPath: item.download_path,
      playlistItem: item.playlist_item || 0,
      clipStart: item.clip_start || 0,
      clipEnd: item.clip_end || 0,
      subs: item.subs || '',
      alternative,
      browser: browserToUse
    });

    this.active.set(id, emitter);
    db.updateDownload(id, { status: 'downloading', started_at: Math.floor(Date.now() / 1000), error_message: '' });
    if (!forceNoCookies) this.emit('download-started', { id, title: item.title });

    let lastPercent = 0;
    let lastDbPercent = -1;
    let lastEmit = 0;

    emitter.on('progress', (data) => {
      if (data.type === 'progress') {
        lastPercent = data.percent;

        // Write to SQLite only when the whole-number percentage changes
        const whole = Math.floor(data.percent);
        if (whole !== lastDbPercent) {
          db.updateDownload(id, { progress: data.percent, speed: data.speed, eta: data.eta });
          lastDbPercent = whole;
        }

        // Fragmented downloads print hundreds of lines a second; four updates a second is plenty
        const now = Date.now();
        if (now - lastEmit < 250) return;
        lastEmit = now;
        this.emit('download-progress', {
          id,
          title: item.title,
          percent: data.percent,
          speed: data.speed,
          eta: data.eta,
          totalSize: data.totalSize,
          status: 'downloading'
        });
      } else {
        // merging | converting
        db.updateDownload(id, { status: data.type, speed: '', eta: '' });
        this.emit('download-progress', { id, title: item.title, percent: lastPercent, status: data.type, speed: '', eta: '' });
      }
    });

    emitter.on('complete', ({ filePath, size }) => {
      db.updateDownload(id, {
        status: 'completed',
        progress: 100,
        file_path: filePath,
        total_bytes: size,
        downloaded_bytes: size,
        completed_at: Math.floor(Date.now() / 1000),
        speed: '',
        eta: ''
      });
      db.incrementDailyStat('completed_downloads');
      db.incrementDailyStat('total_bytes', size);

      this.active.delete(id);
      this.emit('download-progress', { id, title: item.title, percent: 100, speed: '', eta: '', status: 'completed' });
      this.emit('download-completed', { id, title: item.title });
      this._processNext();
      this._changed();
    });

    emitter.on('error', (err) => {
      this.active.delete(id);

      // Reading browser cookies can fail (browser open, keychain refused): try once without them
      if (browserToUse !== 'none') {
        console.warn(`[Queue] Download ${id} with ${browserToUse} cookies failed, retrying without: ${err.message}`);
        this._startDownload(id, true, alternative);
        return;
      }

      // Second method: one ready-made file over a plain connection. It gets past most
      // failures of the fast path (throttled fragments, merge problems, flaky IPv6).
      if (!alternative && ['video', 'audio'].includes(item.file_type) && !FINAL_ERROR.test(err.message)) {
        console.warn(`[Queue] Download ${id} failed (${err.message}); trying the alternative method`);
        this._startDownload(id, true, true);
        return;
      }

      db.updateDownload(id, { status: 'failed', error_message: err.message, speed: '', eta: '' });
      db.incrementDailyStat('failed_downloads');

      this.emit('download-progress', { id, title: item.title, percent: lastPercent, speed: '', eta: '', status: 'failed' });
      this.emit('download-failed', { id, error: err.message, title: item.title });
      this._processNext();
      this._changed();
    });
  }

  /**
   * Pause a running or waiting download
   */
  pause(id) {
    const emitter = this.active.get(id);
    const waiting = this.queue.some(q => q.id === id);
    if (!emitter && !waiting) return false;

    if (emitter) {
      emitter.kill();
      this.active.delete(id);
    } else {
      this.queue = this.queue.filter(q => q.id !== id);
    }
    this.paused.add(id);
    db.updateDownload(id, { status: 'paused', speed: '', eta: '' });
    this.emit('download-paused', { id });
    this._processNext();
    this._changed();
    return true;
  }

  /** Pause everything, including items still waiting for a slot */
  pauseAll() {
    // Waiting items first, so pausing a running one doesn't start the next
    const ids = [...this.queue.map(q => q.id), ...this.active.keys()];
    ids.forEach(id => this.pause(id));
    return ids.length;
  }

  /**
   * Resume a paused download
   */
  resume(id) {
    if (!this.paused.delete(id)) return false;
    const item = db.getDownload(id);
    if (!item) return false;

    db.updateDownload(id, { status: 'waiting' });
    this.queue.push({ id, priority: item.priority || 0 });
    this.queue.sort((a, b) => b.priority - a.priority);
    this.emit('download-resumed', { id });
    this._processNext();
    this._changed();
    return true;
  }

  resumeAll() {
    const ids = [...this.paused];
    ids.forEach(id => this.resume(id));
    return ids.length;
  }

  /** Keep the old name so a failed download can continue, unless a finished file has it by now */
  _retryName(item) {
    const name = item.output_name;
    let files = [];
    try { files = fs.readdirSync(item.download_path || ytdlp.DOWNLOAD_DIR); } catch { /* no folder yet */ }
    const finished = item.format === 'original'
      ? files.some(f => f.startsWith(`${name}.`) && !ytdlp.isPartial(f, name))
      : files.includes(`${name}.${item.format === 'compat' ? 'mp4' : item.format}`);
    return name && item.status === 'failed' && !finished ? name : this._uniqueName(item.title, item.download_path, item.format);
  }

  /**
   * Put a failed or cancelled download back in the queue
   */
  retry(id, browser) {
    const item = db.getDownload(id);
    if (!item || !['failed', 'cancelled'].includes(item.status)) return false;
    db.updateDownload(id, {
      status: 'waiting', progress: 0, error_message: '',
      browser: browser || item.browser || 'none',
      output_name: this._retryName(item)
    });
    this.queue.push({ id, priority: item.priority || 0 });
    this._processNext();
    this._changed();
    return true;
  }

  /**
   * Cancel a download
   */
  cancel(id) {
    const emitter = this.active.get(id);
    const known = emitter || this.paused.has(id) || this.queue.some(q => q.id === id);
    if (!known) return false;

    const item = db.getDownload(id);
    if (emitter) {
      emitter.kill();
      this.active.delete(id);
    }
    this.queue = this.queue.filter(q => q.id !== id);
    this.paused.delete(id);

    db.updateDownload(id, { status: 'cancelled', speed: '', eta: '' });
    if (item) {
      // yt-dlp needs a moment to exit before its unfinished files can be removed
      const target = { id, outputName: item.output_name, downloadPath: item.download_path };
      setTimeout(() => {
        const now = db.getDownload(id);
        if (!now || now.status === 'cancelled') ytdlp.removePartials(target);
      }, emitter ? 1500 : 0).unref();
    }
    this.emit('download-cancelled', { id });
    this._processNext();
    this._changed();
    return true;
  }

  /** Cancel everything without letting waiting items start in between */
  cancelAll() {
    const ids = [...this.queue.map(q => q.id), ...this.paused, ...this.active.keys()];
    this.queue = [];
    ids.forEach(id => {
      if (!this.active.has(id) && !this.paused.has(id)) this.paused.add(id); // was waiting
      this.cancel(id);
    });
    return ids.length;
  }

  /** Stop yt-dlp processes on server shutdown; the items come back as paused next time */
  shutdown() {
    this.queue = [];
    for (const [id, emitter] of this.active) {
      emitter.kill();
      db.updateDownload(id, { status: 'paused', speed: '', eta: '' });
    }
    this.active.clear();
  }

  /**
   * Get current queue status
   */
  getQueueStatus() {
    const activeIds = [...this.active.keys()];
    const queueIds = this.queue.map(q => q.id);
    const pausedIds = [...this.paused];

    const allIds = [...new Set([...activeIds, ...queueIds, ...pausedIds])];
    const items = allIds.map(id => db.getDownload(id)).filter(Boolean);

    return {
      active: activeIds.length,
      queued: queueIds.length,
      paused: pausedIds.length,
      maxConcurrent: MAX_CONCURRENT,
      items
    };
  }

  /**
   * Get progress for a specific download
   */
  getProgress(id) {
    return db.getDownload(id);
  }
}

// Singleton
const queueService = new QueueService();
queueService.restore();
module.exports = queueService;
