'use strict';

/**
 * Central place for every writable path the server uses.
 *
 * Locally everything lives inside the project (server/downloads, server/temp,
 * server/database, client/bin). On Vercel the deployment is read-only except
 * for /tmp, so the same folders are created under /tmp/sonic instead.
 * Any value set in .env / the Vercel dashboard still wins.
 */

const path = require('path');
const os = require('os');

const IS_VERCEL = !!process.env.VERCEL;
const RUNTIME_ROOT = IS_VERCEL ? path.join(os.tmpdir(), 'sonic') : null;

const DOWNLOAD_DIR = path.resolve(
  process.env.DOWNLOAD_DIR || (IS_VERCEL ? path.join(RUNTIME_ROOT, 'downloads') : './server/downloads')
);
const TEMP_DIR = path.resolve(
  process.env.TEMP_DIR || (IS_VERCEL ? path.join(RUNTIME_ROOT, 'temp') : './server/temp')
);
const DB_PATH = path.resolve(
  process.env.DB_PATH || (IS_VERCEL ? path.join(RUNTIME_ROOT, 'ytdownload.db') : './server/database/ytdownload.db')
);
// Folder that holds ffmpeg / ffprobe / yt-dlp (passed to yt-dlp as --ffmpeg-location)
const BIN_DIR = IS_VERCEL
  ? path.join(RUNTIME_ROOT, 'bin')
  : path.resolve(__dirname, '../../client/bin');

module.exports = { IS_VERCEL, DOWNLOAD_DIR, TEMP_DIR, DB_PATH, BIN_DIR };
