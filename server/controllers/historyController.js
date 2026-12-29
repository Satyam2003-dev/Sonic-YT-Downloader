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
      type = '',
      sortBy = 'created_at',
      order = 'DESC'
    } = req.query;

    const result = db.getHistory({
      page: Math.max(1, parseInt(page, 10) || 1),
      limit: Math.min(Math.max(1, parseInt(limit, 10) || 20), 100),
      search: String(search).trim(),
      status: String(status).trim(),
      fileType: ['video', 'audio'].includes(type) ? type : '',
      sortBy,
      order: String(order).toUpperCase()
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

/** Delete the downloaded file of a history record, if it is still there */
function deleteFile(item) {
  if (!item?.file_path) return false;
  try {
    if (!fs.statSync(item.file_path).isFile()) return false;
    fs.unlinkSync(item.file_path);
    return true;
  } catch (err) {
    if (err.code === 'ENOENT') return false; // moved or already deleted by the user
    throw new Error(`Could not delete the file: ${err.message}`);
  }
}

async function deleteHistoryItem(req, res) {
  try {
    const { id } = req.params;
    const item = db.getDownload(id);
    if (!item) return res.status(404).json({ success: false, error: 'Record not found.' });

    queue.cancel(id); // does nothing unless it is still in the queue
    const fileDeleted = req.query.file === '1' && deleteFile(item);
    db.deleteDownload(id);
    res.json({ success: true, fileDeleted });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
}

/** Forget finished, failed and cancelled downloads. Files and the running queue are left alone. */
async function clearHistory(req, res) {
  try {
    const { changes } = db.clearHistory();
    res.json({ success: true, count: Number(changes) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
}

async function exportHistory(req, res) {
  try {
    const result = db.getHistory({ page: 1, limit: 10000 });
    const cell = (v) => {
      let t = String(v ?? '');
      if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`; // stop spreadsheets from running a title as a formula
      return `"${t.replace(/"/g, '""')}"`;
    };
    const date = (s) => (s ? new Date(s * 1000).toISOString() : '');
    const csv = '\uFEFF' + [ // BOM: makes Excel read Hindi, emoji etc. correctly
      ['ID', 'Title', 'URL', 'Type', 'Format', 'Quality', 'Status', 'Size (bytes)', 'File', 'Created At', 'Completed At'],
      ...result.rows.map(r => [
        r.id, r.title, r.url, r.file_type, r.format, r.quality, r.status, r.total_bytes, r.file_path,
        date(r.created_at), date(r.completed_at)
      ])
    ].map(row => row.map(cell).join(',')).join('\r\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="sonic-history.csv"');
    res.send(csv);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
}

module.exports = { getHistory, deleteHistoryItem, clearHistory, exportHistory };
