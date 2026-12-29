'use strict';

/**
 * Database Service — uses Node.js built-in node:sqlite (Node 22.5+)
 * No native compilation needed — zero external dependencies.
 */

let DatabaseSync;
try {
  ({ DatabaseSync } = require('node:sqlite'));
} catch (e) {
  console.error(`[DB] Node.js ${process.version} cannot load the built-in node:sqlite module.`);
  console.error('[DB] Please upgrade to Node.js 22.13.0 or newer: https://nodejs.org');
  process.exit(1);
}
const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const { fromRoot } = require('../paths');
const DB_PATH = fromRoot(process.env.DB_PATH || './server/database/ytdownload.db');
const dbDir = path.dirname(DB_PATH);

if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

// Open database (synchronous, WAL mode for performance)
const db = new DatabaseSync(DB_PATH);

// Enable WAL mode for better concurrent access
db.exec("PRAGMA journal_mode = WAL");
db.exec("PRAGMA foreign_keys = ON");
db.exec("PRAGMA synchronous = NORMAL");

// ─── Schema Init ─────────────────────────────────────────────────────────────
db.exec(`
  CREATE TABLE IF NOT EXISTS downloads (
    id TEXT PRIMARY KEY,
    url TEXT NOT NULL,
    title TEXT DEFAULT 'Unknown',
    author TEXT DEFAULT '',
    thumbnail TEXT DEFAULT '',
    duration INTEGER DEFAULT 0,
    format TEXT DEFAULT 'mp4',
    quality TEXT DEFAULT 'best',
    codec TEXT DEFAULT '',
    bitrate TEXT DEFAULT '',
    file_type TEXT DEFAULT 'video',
    status TEXT DEFAULT 'waiting',
    progress REAL DEFAULT 0,
    speed TEXT DEFAULT '',
    eta TEXT DEFAULT '',
    downloaded_bytes INTEGER DEFAULT 0,
    total_bytes INTEGER DEFAULT 0,
    file_path TEXT DEFAULT '',
    error_message TEXT DEFAULT '',
    is_playlist INTEGER DEFAULT 0,
    playlist_title TEXT DEFAULT '',
    playlist_count INTEGER DEFAULT 0,
    playlist_index INTEGER DEFAULT 0,
    priority INTEGER DEFAULT 0,
    created_at INTEGER DEFAULT (strftime('%s','now')),
    started_at INTEGER,
    completed_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT,
    updated_at INTEGER DEFAULT (strftime('%s','now'))
  );

  CREATE TABLE IF NOT EXISTS daily_stats (
    date TEXT PRIMARY KEY,
    total_downloads INTEGER DEFAULT 0,
    completed_downloads INTEGER DEFAULT 0,
    failed_downloads INTEGER DEFAULT 0,
    total_bytes INTEGER DEFAULT 0,
    total_duration_seconds INTEGER DEFAULT 0
  );

  CREATE INDEX IF NOT EXISTS idx_downloads_status ON downloads(status);
  CREATE INDEX IF NOT EXISTS idx_downloads_created_at ON downloads(created_at DESC);
`);

// Safe migration for download_path column
try {
  db.exec("ALTER TABLE downloads ADD COLUMN download_path TEXT DEFAULT ''");
} catch (e) {
  // column already exists
}

// Safe migration for browser column
try {
  db.exec("ALTER TABLE downloads ADD COLUMN browser TEXT DEFAULT 'none'");
} catch (e) {
  // column already exists
}

// Safe migration for output_name column (file name without extension)
try {
  db.exec("ALTER TABLE downloads ADD COLUMN output_name TEXT DEFAULT ''");
} catch (e) {
  // column already exists
}

console.log('[DB] SQLite database initialized at:', DB_PATH);

// ─── Downloads ────────────────────────────────────────────────────────────────

function insertDownload(data) {
  const stmt = db.prepare(`
    INSERT INTO downloads (
      id, url, title, author, thumbnail, duration, format, quality,
      codec, bitrate, file_type, status, priority,
      is_playlist, playlist_title, playlist_count, playlist_index, download_path, browser, output_name
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?, ?
    )
  `);
  return stmt.run(
    data.id, data.url, data.title || 'Unknown', data.author || '',
    data.thumbnail || '', data.duration || 0, data.format || 'mp4', data.quality || 'best',
    data.codec || '', data.bitrate || '', data.file_type || 'video', data.status || 'waiting', data.priority || 0,
    data.is_playlist ? 1 : 0, data.playlist_title || '', data.playlist_count || 0, data.playlist_index || 0,
    data.download_path || '', data.browser || 'none', data.output_name || ''
  );
}

function updateDownload(id, data) {
  const keys = Object.keys(data);
  if (keys.length === 0) return;
  const setClauses = keys.map(k => `${k} = ?`).join(', ');
  const values = keys.map(k => data[k]);
  const stmt = db.prepare(`UPDATE downloads SET ${setClauses} WHERE id = ?`);
  return stmt.run(...values, id);
}

function getDownload(id) {
  return db.prepare('SELECT * FROM downloads WHERE id = ?').get(id);
}

function getHistory({ page = 1, limit = 20, search = '', status = '', fileType = '', sortBy = 'created_at', order = 'DESC' } = {}) {
  const offset = (page - 1) * limit;

  // Allowlist for sort column and order
  const allowedSort = ['created_at', 'title', 'status', 'total_bytes', 'completed_at'];
  const sortCol = allowedSort.includes(sortBy) ? sortBy : 'created_at';
  const sortOrder = order === 'ASC' ? 'ASC' : 'DESC';

  let where = 'WHERE 1=1';
  const params = [];

  if (search) {
    where += ' AND (title LIKE ? OR url LIKE ? OR author LIKE ?)';
    const q = `%${search}%`;
    params.push(q, q, q);
  }
  if (status) {
    where += ' AND status = ?';
    params.push(status);
  }
  if (fileType) {
    where += ' AND file_type = ?';
    params.push(fileType);
  }

  const rows = db.prepare(`
    SELECT * FROM downloads ${where}
    ORDER BY ${sortCol}${sortCol === 'title' ? ' COLLATE NOCASE' : ''} ${sortOrder}, rowid DESC
    LIMIT ? OFFSET ?
  `).all(...params, limit, offset);

  const countRow = db.prepare(`SELECT COUNT(*) as count FROM downloads ${where}`).get(...params);

  return { rows, total: countRow.count, page, limit };
}

function deleteDownload(id) {
  return db.prepare('DELETE FROM downloads WHERE id = ?').run(id);
}

function clearHistory() {
  return db.prepare(
    "DELETE FROM downloads WHERE status IN ('completed', 'failed', 'cancelled')"
  ).run();
}

// ─── Stats ────────────────────────────────────────────────────────────────────

function getStats() {
  const total     = db.prepare('SELECT COUNT(*) as count FROM downloads').get();
  const completed = db.prepare("SELECT COUNT(*) as count FROM downloads WHERE status = 'completed'").get();
  const failed    = db.prepare("SELECT COUNT(*) as count FROM downloads WHERE status = 'failed'").get();
  const totalBytes = db.prepare(
    "SELECT SUM(total_bytes) as total FROM downloads WHERE status = 'completed'"
  ).get();
  const largest   = db.prepare(
    "SELECT MAX(total_bytes) as max FROM downloads WHERE status = 'completed'"
  ).get();
  const totalDur  = db.prepare(
    "SELECT SUM(duration) as total FROM downloads WHERE status = 'completed'"
  ).get();

  return {
    totalDownloads:      total.count || 0,
    completedDownloads:  completed.count || 0,
    failedDownloads:     failed.count || 0,
    totalBytes:          totalBytes.total || 0,
    avgSpeed:            0,
    largestFile:         largest.max || 0,
    totalDurationSeconds: totalDur.total || 0
  };
}

function incrementDailyStat(field, value = 1) {
  const allowedFields = ['total_downloads', 'completed_downloads', 'failed_downloads', 'total_bytes'];
  if (!allowedFields.includes(field)) return;
  const date = new Date().toISOString().split('T')[0];
  db.prepare(`
    INSERT INTO daily_stats (date, ${field}) VALUES (?, ?)
    ON CONFLICT(date) DO UPDATE SET ${field} = ${field} + excluded.${field}
  `).run(date, value);
}

// ─── Settings ─────────────────────────────────────────────────────────────────

function getSetting(key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : null;
}

function setSetting(key, value) {
  db.prepare(`
    INSERT INTO settings (key, value, updated_at) VALUES (?, ?, strftime('%s','now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(key, String(value));
}

/** Downloads that were still in the queue when the server last stopped */
function getUnfinished() {
  return db.prepare(
    "SELECT * FROM downloads WHERE status IN ('waiting', 'downloading', 'merging', 'converting', 'paused') ORDER BY created_at, rowid"
  ).all();
}

module.exports = {
  db,
  getUnfinished,
  insertDownload,
  updateDownload,
  getDownload,
  getHistory,
  deleteDownload,
  clearHistory,
  getStats,
  incrementDailyStat,
  getSetting,
  setSetting
};
