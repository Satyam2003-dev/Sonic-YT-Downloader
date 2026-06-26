'use strict';

const db = require('../services/dbService');
const ytdlp = require('../services/ytdlpService');
const queue = require('../services/queueService');

async function getStats(req, res) {
  try {
    const stats = db.getStats();
    const queueStatus = queue.getQueueStatus();
    const version = await ytdlp.getVersion().catch(() => 'unknown');

    const formatBytes = (b) => {
      if (!b || b === 0) return '0 B';
      const units = ['B', 'KB', 'MB', 'GB', 'TB'];
      const i = Math.floor(Math.log(b) / Math.log(1024));
      return `${(b / Math.pow(1024, i)).toFixed(2)} ${units[i]}`;
    };

    const formatDuration = (s) => {
      if (!s) return '0s';
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      return h > 0 ? `${h}h ${m}m` : `${m}m`;
    };

    res.json({
      success: true,
      data: {
        ...stats,
        totalBytesFormatted: formatBytes(stats.totalBytes),
        largestFileFormatted: formatBytes(stats.largestFile),
        avgSpeedFormatted: formatBytes(stats.avgSpeed) + '/s',
        totalDurationFormatted: formatDuration(stats.totalDurationSeconds),
        queue: {
          active: queueStatus.active,
          queued: queueStatus.queued,
          paused: queueStatus.paused
        },
        ytdlpVersion: version
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
}

module.exports = { getStats };
