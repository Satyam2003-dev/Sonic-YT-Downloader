'use strict';

const db = require('../services/dbService');
const fs = require('fs');
const queue = require('../services/queueService');



async function getHistory(req, res) {
  try {
    const {
      page = 1,
      limit = 20,
      search = '',
      status = '',
      sortBy = 'created_at',
      order = 'DESC'
    } = req.query;

    const result = db.getHistory({
      page: parseInt(page),
      limit: Math.min(parseInt(limit), 100),
      search: search.trim(),
      status: status.trim(),
      sortBy,
      order
    });

    res.json({
      success: true,
      data: result.rows,
      pagination: {
        total: result.total,
        page: result.page,
        limit: result.limit,
        pages: Math.ceil(result.total / result.limit)
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
}

async function deleteHistoryItem(req, res) {
  try {
    const { id } = req.params;
    const item = db.getDownload(id);
    if (item) {
      // Cancel active queue item if downloading/waiting/paused
      if (['downloading', 'waiting', 'paused', 'merging', 'converting'].includes(item.status)) {
        queue.cancel(id);
      }
    }
    db.deleteDownload(id);
    res.json({ success: true, message: 'Item removed from history.' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
}

async function clearHistory(req, res) {
  try {
    const items = db.db.prepare("SELECT id, file_path, status FROM downloads").all();
    for (const item of items) {
      if (['downloading', 'waiting', 'paused', 'merging', 'converting'].includes(item.status)) {
        queue.cancel(item.id);
      }
    }
    // Delete all downloads
    db.db.prepare("DELETE FROM downloads").run();
    res.json({ success: true, message: 'Cleared all history items and active downloads.' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
}

async function exportHistory(req, res) {
  try {
    const result = db.getHistory({ page: 1, limit: 10000 });
    const csv = [
      'ID,Title,URL,Format,Quality,Status,Size,Created At,Completed At',
      ...result.rows.map(r => [
        r.id, `"${(r.title || '').replace(/"/g, '""')}"`, r.url,
        r.format, r.quality, r.status, r.total_bytes,
        r.created_at, r.completed_at
      ].join(','))
    ].join('\n');

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="ytdownload-history.csv"');
    res.send(csv);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
}

module.exports = { getHistory, deleteHistoryItem, clearHistory, exportHistory };
