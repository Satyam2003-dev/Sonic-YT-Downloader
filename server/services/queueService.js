'use strict';

const { EventEmitter } = require('events');
const { v4: uuidv4 } = require('uuid');
const db = require('./dbService');
const ytdlp = require('./ytdlpService');
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

const MAX_CONCURRENT = parseInt(process.env.MAX_CONCURRENT_DOWNLOADS || '3', 10);
const MAX_QUEUE = parseInt(process.env.MAX_QUEUE_SIZE || '50', 10);

class QueueService extends EventEmitter {
  constructor() {
    super();
    this.active = new Map();   // id → { emitter, process }
    this.queue = [];           // ordered pending items
    this.paused = new Set();   // ids that are user-paused
  }

  /**
   * Add an item to the queue
   */
  async add({ url, title, author, thumbnail, duration, format, quality, codec, bitrate, file_type, is_playlist, playlist_title, playlist_count, playlist_index, priority = 0, download_path = '', browser = 'none' }) {
    if (this.queue.length + this.active.size >= MAX_QUEUE) {
      throw new Error('Queue is full. Please wait for active downloads to complete.');
    }

    const id = uuidv4();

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
      browser
    });

    this.queue.push({ id, priority });
    this.queue.sort((a, b) => b.priority - a.priority);

    this.emit('queue-updated', this.getQueueStatus());
    this._processNext();

    return id;
  }

  /**
   * Process next item from queue if slot available
   */
  _processNext() {
    while (this.active.size < MAX_CONCURRENT && this.queue.length > 0) {
      const next = this.queue.shift();
      if (!this.paused.has(next.id)) {
        this._startDownload(next.id);
      }
    }
  }

  /**
   * Start downloading an item
   */
  async _startDownload(id, forceNoCookies = false) {
    const item = db.getDownload(id);
    if (!item) return;

    db.updateDownload(id, { status: 'downloading', started_at: Math.floor(Date.now() / 1000) });
    this.emit('download-started', { id, title: item.title });

    const browserToUse = forceNoCookies ? 'none' : (item.browser || 'none');

    const emitter = ytdlp.download({
      id,
      url: item.url,
      title: item.title,
      formatId: item.quality !== 'best' ? item.quality : null,
      ext: item.format,
      isAudio: item.file_type === 'audio',
      audioBitrate: item.bitrate ? parseInt(item.bitrate) : null,
      quality: item.quality,
      downloadPath: item.download_path,
      browser: browserToUse
    });

    this.active.set(id, emitter);

    let lastPercent = 0;
    let lastSpeed = '';
    let lastEta = '';
    let totalSize = '';
    let lastDbPercent = -1;

    emitter.on('progress', (data) => {
      if (data.type === 'progress') {
        lastPercent = data.percent;
        lastSpeed = data.speed || lastSpeed;
        lastEta = data.eta || lastEta;
        totalSize = data.totalSize || totalSize;

        // Reduce SQLite disk write frequency by throttling DB writes to 1% steps
        const currentPercentInt = Math.floor(data.percent);
        if (currentPercentInt !== lastDbPercent) {
          db.updateDownload(id, {
            progress: data.percent,
            speed: data.speed,
            eta: data.eta,
            status: 'downloading'
          });
          lastDbPercent = currentPercentInt;
        }

        // Keep real-time Socket.io UI emissions fast and granular
        this.emit('download-progress', {
          id,
          percent: data.percent,
          speed: data.speed,
          eta: data.eta,
          totalSize: data.totalSize,
          status: 'downloading'
        });
      } else if (data.type === 'merging') {
        db.updateDownload(id, { status: 'merging' });
        this.emit('download-progress', { id, percent: lastPercent, status: 'merging', speed: '', eta: 'Merging...' });
      } else if (data.type === 'converting') {
        db.updateDownload(id, { status: 'converting' });
        this.emit('download-progress', { id, percent: lastPercent, status: 'converting', speed: '', eta: 'Converting...' });
      }
    });

    emitter.on('complete', ({ filePath }) => {
      const now = Math.floor(Date.now() / 1000);
      db.updateDownload(id, {
        status: 'completed',
        progress: 100,
        file_path: filePath,
        completed_at: now,
        speed: '',
        eta: ''
      });
      db.incrementDailyStat('completed_downloads');
      db.incrementDailyStat('total_downloads');

      // Emit a final download-progress event to close/complete the UI states immediately
      this.emit('download-progress', {
        id,
        percent: 100,
        speed: '',
        eta: '',
        status: 'completed'
      });

      this.active.delete(id);
      this.emit('download-completed', { id, filePath, title: item.title });
      this.emit('queue-updated', this.getQueueStatus());
      this._processNext();
    });

    emitter.on('error', (err) => {
      // If download failed and we used cookies, auto-retry without cookies (in case of browser locks)
      if (browserToUse && browserToUse !== 'none') {
        console.warn(`[Queue] Download ${id} with cookies (${browserToUse}) failed. Retrying without cookies... Error: ${err.message}`);
        this.active.delete(id);
        this._startDownload(id, true);
        return;
      }

      db.updateDownload(id, { status: 'failed', error_message: err.message });
      db.incrementDailyStat('failed_downloads');
      db.incrementDailyStat('total_downloads');

      // Emit a final download-progress event to report error status to UI immediately
      this.emit('download-progress', {
        id,
        percent: lastPercent,
        speed: '',
        eta: 'Failed',
        status: 'failed'
      });

      this.active.delete(id);
      this.emit('download-failed', { id, error: err.message, title: item.title });
      this.emit('queue-updated', this.getQueueStatus());
      this._processNext();
    });
  }

  /**
   * Pause a download
   */
  pause(id) {
    const emitter = this.active.get(id);
    if (emitter && emitter.kill) {
      emitter.kill();
      this.active.delete(id);
      this.paused.add(id);
      db.updateDownload(id, { status: 'paused' });
      this.emit('download-paused', { id });
      this.emit('queue-updated', this.getQueueStatus());
      return true;
    }
    return false;
  }

  /**
   * Resume a paused download
   */
  resume(id) {
    if (this.paused.has(id)) {
      this.paused.delete(id);
      db.updateDownload(id, { status: 'waiting' });

      const item = db.getDownload(id);
      this.queue.unshift({ id, priority: item?.priority || 0 });
      this.emit('download-resumed', { id });
      this.emit('queue-updated', this.getQueueStatus());
      this._processNext();
      return true;
    }
    return false;
  }

  /**
   * Cancel a download
   */
  cancel(id) {
    const emitter = this.active.get(id);
    if (emitter && emitter.kill) {
      emitter.kill();
      this.active.delete(id);
    }

    // Remove from queue
    this.queue = this.queue.filter(item => item.id !== id);
    this.paused.delete(id);

    db.updateDownload(id, { status: 'cancelled' });
    this.emit('queue-updated', this.getQueueStatus());
    this._processNext();
    return true;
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
   * Resolves once a download completes, fails or is cancelled (used on Vercel with waitUntil)
   */
  whenSettled(id) {
    return new Promise((resolve) => {
      const finish = () => {
        this.off('download-completed', onEnd);
        this.off('download-failed', onEnd);
        this.off('queue-updated', onQueue);
        resolve();
      };
      const onEnd = (data) => { if (data && data.id === id) finish(); };
      const onQueue = () => { if (db.getDownload(id)?.status === 'cancelled') finish(); };
      this.on('download-completed', onEnd);
      this.on('download-failed', onEnd);
      this.on('queue-updated', onQueue);
    });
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
module.exports = queueService;
