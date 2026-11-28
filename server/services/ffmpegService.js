'use strict';

const ffmpeg = require('fluent-ffmpeg');
const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const ffmpegStatic = require('ffmpeg-static');
const ffprobeStatic = require('ffprobe-static');
if (process.env.FFMPEG_PATH) {
  ffmpeg.setFfmpegPath(process.env.FFMPEG_PATH);
}

/**
 * Convert an audio file to target format and bitrate
 */
function convertAudio(inputPath, outputPath, { format = 'mp3', bitrate = '192' } = {}) {
  return new Promise((resolve, reject) => {
    const bitrateStr = bitrate ? `${bitrate}k` : '192k';

    let command = ffmpeg(inputPath)
      .toFormat(format)
      .audioCodec(getAudioCodec(format))
      .audioBitrate(bitrateStr)
      .output(outputPath);

    command.on('progress', (progress) => {
      // percent could be NaN for some formats
    });

    command.on('end', () => resolve(outputPath));
    command.on('error', reject);
    command.run();
  });
}

/**
 * Extract audio from video
 */
function extractAudio(inputPath, outputPath, { format = 'mp3', bitrate = '192' } = {}) {
  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .noVideo()
      .audioCodec(getAudioCodec(format))
      .audioBitrate(`${bitrate}k`)
      .toFormat(format)
      .output(outputPath)
      .on('end', () => resolve(outputPath))
      .on('error', reject)
      .run();
  });
}

/**
 * Get FFmpeg codec name for a format
 */
function getAudioCodec(format) {
  const codecs = {
    mp3: 'libmp3lame',
    m4a: 'aac',
    aac: 'aac',
    opus: 'libopus',
    wav: 'pcm_s16le',
    flac: 'flac',
    ogg: 'libvorbis'
  };
  return codecs[format] || 'libmp3lame';
}

/**
 * Get video/audio info via ffprobe
 */
function getMediaInfo(filePath) {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(filePath, (err, data) => {
      if (err) reject(err);
      else resolve(data);
    });
  });
}

/**
 * Ensure FFmpeg and FFprobe binaries are available locally or in system PATH.
 * Auto-downloads if not found.
 */
function ensureFfmpeg() {
  return new Promise((resolve) => {
    const binDir = path.resolve(__dirname, '../../client/bin');
    const ext = process.platform === 'win32' ? '.exe' : '';
    const localFfmpeg = path.join(binDir, `ffmpeg${ext}`);
    const localFfprobe = path.join(binDir, `ffprobe${ext}`);

    if (process.env.FFMPEG_PATH && fs.existsSync(process.env.FFMPEG_PATH)) {
      ffmpeg.setFfmpegPath(process.env.FFMPEG_PATH);
      console.log(`[FFmpeg] Custom path found: ${process.env.FFMPEG_PATH}`);
      return resolve();
    }

    if (!fs.existsSync(binDir)) {
      fs.mkdirSync(binDir, { recursive: true });
    }

    try {
      if (ffmpegStatic && fs.existsSync(ffmpegStatic)) {
        fs.copyFileSync(ffmpegStatic, localFfmpeg);
      }
      if (ffprobeStatic && ffprobeStatic.path && fs.existsSync(ffprobeStatic.path)) {
        fs.copyFileSync(ffprobeStatic.path, localFfprobe);
      }
    } catch (e) {
      console.error('[FFmpeg] Failed to copy static binaries:', e.message);
    }

    if (fs.existsSync(localFfmpeg) && fs.existsSync(localFfprobe)) {
      ffmpeg.setFfmpegPath(localFfmpeg);
      ffmpeg.setFfprobePath(localFfprobe);
      console.log(`[FFmpeg] Local static binaries configured at: ${binDir}`);
      return resolve();
    }
    
    console.log('[FFmpeg] Binaries could not be configured correctly.');
    resolve();
  });
}

module.exports = { convertAudio, extractAudio, getMediaInfo, getAudioCodec, ensureFfmpeg };
