'use strict';

const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');

const BIN_DIR = path.resolve(__dirname, '../../client/bin');

/** npm packages that ship the binaries; ffmpeg-static has none if its install script was blocked */
function packaged(name) {
  try {
    const mod = require(`${name}-static`);
    const file = typeof mod === 'string' ? mod : mod?.path;
    return file && fs.existsSync(file) ? file : null;
  } catch {
    return null;
  }
}

/**
 * Make sure FFmpeg is available: FFMPEG_PATH, then the bundled copy, then the system one.
 */
async function ensureFfmpeg() {
  if (process.env.FFMPEG_PATH && fs.existsSync(process.env.FFMPEG_PATH)) {
    console.log(`[FFmpeg] Using FFMPEG_PATH: ${process.env.FFMPEG_PATH}`);
    return;
  }

  const ext = process.platform === 'win32' ? '.exe' : '';
  try {
    fs.mkdirSync(BIN_DIR, { recursive: true });
    for (const name of ['ffmpeg', 'ffprobe']) {
      const target = path.join(BIN_DIR, name + ext);
      const source = packaged(name);
      if (source && !fs.existsSync(target)) fs.copyFileSync(source, target);
    }
  } catch (e) {
    console.error('[FFmpeg] Failed to copy the bundled binaries:', e.message);
  }

  if (fs.existsSync(path.join(BIN_DIR, `ffmpeg${ext}`))) {
    console.log(`[FFmpeg] Using the bundled copy in ${BIN_DIR}`);
    return;
  }

  await new Promise((resolve) => {
    execFile('ffmpeg', ['-version'], (err, stdout) => {
      if (!err) {
        console.log(`[FFmpeg] Using the system copy — ${stdout.split('\n')[0]}`);
      } else {
        console.warn('[FFmpeg] NOT FOUND. Merging HD video and converting audio will fail.');
        console.warn('[FFmpeg] Run "npm rebuild ffmpeg-static", or install it: https://ffmpeg.org/download.html');
      }
      resolve();
    });
  });
}

module.exports = { ensureFfmpeg };
