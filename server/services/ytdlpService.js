'use strict';

const YTDlpWrap = require('yt-dlp-wrap').default;
const path = require('path');
const fs = require('fs');
const readline = require('readline');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const { fromRoot } = require('../paths');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const YTDLP_PATH = process.env.YTDLP_PATH || '';
const DOWNLOAD_DIR = fromRoot(process.env.DOWNLOAD_DIR || './server/downloads');
const TEMP_DIR = fromRoot(process.env.TEMP_DIR || './server/temp');
// Folder holding ffmpeg / ffprobe / yt-dlp
const BIN_DIR = path.resolve(__dirname, '../../client/bin');

// Ensure directories exist
[DOWNLOAD_DIR, TEMP_DIR].forEach(dir => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

// Resolve yt-dlp path: env YTDLP_PATH, local project root binary, or default fallback
let resolvedYtdlpPath = YTDLP_PATH;
if (!resolvedYtdlpPath) {
  const localWinExe = path.join(BIN_DIR, 'yt-dlp.exe');
  const localUnixExe = path.join(BIN_DIR, 'yt-dlp');
  if (fs.existsSync(localWinExe)) {
    resolvedYtdlpPath = localWinExe;
  } else if (fs.existsSync(localUnixExe)) {
    resolvedYtdlpPath = localUnixExe;
  }
}

let ytDlpWrap;
if (resolvedYtdlpPath && fs.existsSync(resolvedYtdlpPath)) {
  console.log(`[yt-dlp] Using binary found at: ${resolvedYtdlpPath}`);
  ytDlpWrap = new YTDlpWrap(resolvedYtdlpPath);
} else {
  console.log('[yt-dlp] Using global/fallback yt-dlp executable');
  ytDlpWrap = new YTDlpWrap();
}

// ─── YouTube authentication (cookies) ─────────────────────────────────────────
// Optional. If YouTube asks to "Sign in to confirm you're not a bot", or for age-restricted
// videos, set YTDLP_COOKIES_FILE in server/.env to a Netscape-format cookies.txt of a
// logged-in account. yt-dlp rewrites the cookie file as it runs, so it gets a copy in TEMP_DIR.
const COOKIES_COPY = path.join(TEMP_DIR, 'yt-cookies.txt');
let cookiesPath = null;

function prepareCookies() {
  try {
    if (!process.env.YTDLP_COOKIES_FILE) return;
    const file = fromRoot(process.env.YTDLP_COOKIES_FILE);
    if (!fs.existsSync(file)) {
      console.warn(`[yt-dlp] YTDLP_COOKIES_FILE not found: ${file}`);
      return;
    }
    let text = fs.readFileSync(file, 'utf8');
    if (!text.includes('youtube.com')) {
      console.warn('[yt-dlp] Cookies were provided but contain no youtube.com entries — ignoring.');
      return;
    }
    if (!text.startsWith('# Netscape') && !text.startsWith('# HTTP Cookie File')) {
      text = '# Netscape HTTP Cookie File\n' + text;
    }
    fs.writeFileSync(COOKIES_COPY, text.endsWith('\n') ? text : text + '\n', { mode: 0o600 });
    cookiesPath = COOKIES_COPY;
    console.log('[yt-dlp] YouTube cookies loaded from YTDLP_COOKIES_FILE');
  } catch (err) {
    console.error('[yt-dlp] Could not load cookies:', err.message);
  }
}
prepareCookies();

/**
 * Authentication arguments added to every yt-dlp call.
 * A browser chosen in the UI (--cookies-from-browser) takes precedence over the cookie file.
 */
function authArgs(browser) {
  const args = [];
  if (browser && browser !== 'none') {
    args.push('--cookies-from-browser', browser);
  } else if (cookiesPath) {
    args.push('--cookies', cookiesPath);
  }
  return args;
}

/**
 * Turn yt-dlp's long stderr dump into a short message a visitor can understand.
 * The full error still goes to the server log for the admin.
 */
function friendlyError(err) {
  const raw = (err && (err.message || String(err))) || 'Unknown error';
  console.error('[yt-dlp] ' + (raw.split('\n').find(l => l.includes('ERROR:')) || raw.slice(0, 300)).trim());
  const rules = [
    [/confirm you.?re not a bot/i, cookiesPath
      ? 'YouTube asked to confirm you are not a bot. Your cookies file may have expired — export it again.'
      : 'YouTube asked to confirm you are not a bot. In Settings, choose the browser you are signed in to YouTube with, then try again.'],
    [/confirm your age|age-restricted|inappropriate for some users/i, 'This video is age-restricted and could not be accessed.'],
    [/members-only|join this channel/i, 'This video is for channel members only.'],
    [/requires payment|purchase|rental/i, 'This is paid content (purchase/rental) and cannot be downloaded.'],
    [/private video|video is private/i, 'This video is private.'],
    [/premieres in|live event will begin/i, 'This video has not been released yet.'],
    [/not available in your country|geo.?restrict/i, 'This video is not available in your region.'],
    [/video unavailable|has been removed|does not exist/i, 'This video is unavailable or has been removed.'],
    [/HTTP Error 429|too many requests/i, 'YouTube is rate-limiting requests. Please try again in a few minutes.']
  ];
  for (const [re, msg] of rules) {
    if (re.test(raw)) {
      if (/not a bot/i.test(raw) && !cookiesPath) {
        console.warn('[yt-dlp] Bot check hit and no cookies configured — set YTDLP_COOKIES_FILE (see README).');
      }
      return msg;
    }
  }
  // Unknown error: keep just the first "ERROR:" line instead of the whole dump
  const m = raw.match(/ERROR:\s*(?:\[[^\]]+\]\s*)?(?:[\w-]{11}:\s*)?([^\n]+)/);
  return m ? m[1].trim() : raw.split('\n')[0].slice(0, 300);
}

/**
 * Auto-download yt-dlp binary if not found
 */
async function ensureBinary() {
  try {
    const version = await ytDlpWrap.getVersion();
    console.log(`[yt-dlp] Binary found — version: ${version}`);
  } catch {
    console.log('[yt-dlp] Binary not found, auto-downloading from GitHub...');
    try {
      // Save into client/bin (the folder checked at startup) and point the wrapper at that exact file
      if (!fs.existsSync(BIN_DIR)) fs.mkdirSync(BIN_DIR, { recursive: true });
      const target = path.join(BIN_DIR, process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
      await YTDlpWrap.downloadFromGithub(target);
      if (process.platform !== 'win32') fs.chmodSync(target, 0o755);
      ytDlpWrap = new YTDlpWrap(target);
      const version = await ytDlpWrap.getVersion();
      console.log(`[yt-dlp] Binary downloaded — version: ${version}`);
    } catch (err) {
      console.error('[yt-dlp] Could not download binary:', err.message);
      console.error('[yt-dlp] Please install yt-dlp manually: https://github.com/yt-dlp/yt-dlp/releases');
    }
  }
}

/**
 * Parse one line of yt-dlp output
 * Example: [download]  45.2% of  123.45MiB at  1.23MiB/s ETA 00:32
 */
function parseProgressLine(line) {
  const m = line.match(/^\[download\]\s+([\d.]+)%(?:\s+of\s+~?\s*([\d.]+\s*\w+))?(?:\s+at\s+(\S+(?:\s+B\/s)?))?(?:\s+ETA\s+([\d:]+))?/);
  if (m) {
    return {
      type: 'progress',
      percent: parseFloat(m[1]) || 0,
      totalSize: m[2] || '',
      speed: m[3] && !/unknown/i.test(m[3]) ? m[3] : '',
      eta: m[4] || ''
    };
  }
  // "[info] abc: Downloading 1 format(s): 137+140" — tells us how many files make up this download
  const formats = line.match(/Downloading \d+ format\(s\):\s*(\S+)/);
  if (formats) return { type: 'formats', parts: formats[1].split('+').length };
  if (/^\[download\] Destination:/.test(line)) return { type: 'destination' };
  if (/^\[Merger\]/i.test(line)) return { type: 'merging' };
  if (/^\[(ExtractAudio|VideoConvertor|VideoRemuxer)\]/i.test(line)) return { type: 'converting' };
  return null;
}

/**
 * Analyze a URL and return full metadata using yt-dlp JSON output
 */
async function analyzeUrl(url, browser) {
  try {
    const args = [
      url,
      '--dump-json',
      '--no-warnings',
      '--no-playlist',
      '--skip-download',
      '--no-check-certificates'
    ];

    args.push(...authArgs(browser));

    const rawOutput = await ytDlpWrap.execPromise(args);
    const info = JSON.parse(rawOutput);
    return formatMetadata(info);
  } catch (err) {
    if (browser && browser !== 'none') {
      console.warn(`[yt-dlp] Analysis with cookies (${browser}) failed. Retrying without cookies... Error: ${err.message}`);
      return analyzeUrl(url, 'none');
    }
    throw new Error(`Analysis failed: ${friendlyError(err)}`);
  }
}

const MAX_PLAYLIST_ITEMS = 200;

/**
 * Analyze a playlist URL — returns list of video entries
 */
async function analyzePlaylist(url, browser) {
  try {
    const args = [
      url,
      '--flat-playlist',
      '--dump-json',
      '--yes-playlist',
      '--playlist-end', String(MAX_PLAYLIST_ITEMS), // mixes and channels can be endless
      '--no-warnings',
      '--skip-download'
    ];

    args.push(...authArgs(browser));

    const rawOutput = await ytDlpWrap.execPromise(args);
    const lines = rawOutput.trim().split('\n').filter(l => l.trim());
    const results = lines.map(line => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter(Boolean);

    return results
      .filter(r => /^[\w-]{11}$/.test(r.id || '')) // skip nested playlists / channel tabs
      .filter(r => !/^\[(private|deleted) video\]$/i.test(r.title || ''))
      .map(r => ({
        id: r.id,
        title: r.title || 'Unknown',
        author: r.uploader || r.channel || '',
        url: `https://www.youtube.com/watch?v=${r.id}`,
        duration: r.duration || 0,
        thumbnail: `https://i.ytimg.com/vi/${r.id}/mqdefault.jpg`,
        playlistTitle: r.playlist_title || r.playlist || ''
      }));
  } catch (err) {
    if (browser && browser !== 'none') {
      console.warn(`[yt-dlp] Playlist analysis with cookies (${browser}) failed. Retrying without cookies... Error: ${err.message}`);
      return analyzePlaylist(url, 'none');
    }
    throw new Error(`Playlist analysis failed: ${friendlyError(err)}`);
  }
}

/**
 * Format raw yt-dlp metadata into our schema
 */
function formatMetadata(info) {
  const videoFormats = [];
  const audioFormats = [];

  if (info.formats && Array.isArray(info.formats)) {
    const seenVideo = new Set();
    const seenAudio = new Set();

    // One entry per resolution. The same resolution comes in several codecs; H.264 plays
    // everywhere (QuickTime, TVs, phones), so prefer it, and plain https over HLS.
    const codecRank = (f) => {
      const codec = /^avc/.test(f.vcodec) ? 0 : /^vp0?9/.test(f.vcodec) ? 2 : /^av01/.test(f.vcodec) ? 4 : 6;
      return codec + (/m3u8/.test(f.protocol || '') ? 1 : 0);
    };
    const isHdr = f => ['HDR10', 'HDR10+', 'HDR12', 'HDR', 'HLG', 'DV'].includes(f.dynamic_range);
    info.formats
      .filter(f => f.vcodec && f.vcodec !== 'none' && f.height > 0)
      .sort((a, b) => b.height - a.height || (b.fps || 0) - (a.fps || 0) || codecRank(a) - codecRank(b))
      .forEach(f => {
        const fps = Math.round(f.fps || 30);
        const hdr = isHdr(f);
        const key = `${f.height}-${fps >= 50}-${hdr}`;
        if (seenVideo.has(key)) return;
        seenVideo.add(key);
        videoFormats.push({
          formatId: f.format_id,
          ext: f.ext === 'webm' ? 'webm' : 'mp4',
          height: f.height,
          width: f.width,
          fps,
          vcodec: f.vcodec.split('.')[0],
          acodec: f.acodec,
          filesize: f.filesize || f.filesize_approx || null,
          tbr: Math.round(f.tbr || 0),
          hdr,
          label: `${f.height}p${fps >= 50 ? ` ${fps}fps` : ''}${hdr ? ' HDR' : ''}`
        });
      });

    // Audio-only formats
    info.formats
      .filter(f => (!f.vcodec || f.vcodec === 'none') && f.acodec && f.acodec !== 'none' && f.abr)
      .sort((a, b) => (b.abr || 0) - (a.abr || 0))
      .forEach(f => {
        const key = `${Math.round(f.abr || 0)}-${f.ext}`;
        if (!seenAudio.has(key)) {
          seenAudio.add(key);
          audioFormats.push({
            formatId: f.format_id,
            ext: f.ext,
            acodec: f.acodec?.split('.')[0] || '',
            abr: Math.round(f.abr || 0),
            filesize: f.filesize || f.filesize_approx || null,
            label: `${Math.round(f.abr || 0)}kbps ${(f.ext || '').toUpperCase()}`
          });
        }
      });
  }

  return {
    id: info.id,
    url: info.webpage_url || info.original_url || '',
    title: info.title || 'Unknown',
    author: info.uploader || info.channel || '',
    channelUrl: info.channel_url || '',
    thumbnail: info.thumbnail || '',
    thumbnails: (info.thumbnails || []).slice(-3),
    duration: info.duration || 0,
    durationString: info.duration_string || '',
    viewCount: info.view_count || 0,
    likeCount: info.like_count || 0,
    uploadDate: info.upload_date || '',
    description: (info.description || '').slice(0, 500),
    isLive: info.is_live || false,
    isPlaylist: !!(info.playlist_id),
    videoFormats,
    audioFormats,
    chapters: info.chapters || []
  };
}

/**
 * Pick the yt-dlp -f expression for a video download.
 * The audio codec has to suit the container: AAC (m4a) in a .webm makes ffmpeg fail.
 */
function videoFormatSpec(quality, ext) {
  const audio = ext === 'webm' ? 'bestaudio[ext=webm]' : 'bestaudio[ext=m4a]';
  const bestVideo = ext === 'webm' ? 'bestvideo[ext=webm]' : 'bestvideo';

  // "h1080" = best available up to that height (used for playlists)
  const cap = /^h(\d{3,4})$/.exec(quality || '');
  if (cap) {
    const v = `${bestVideo}[height<=${cap[1]}]`;
    return `${v}+${audio}/${v}+bestaudio/best[height<=${cap[1]}]/best`;
  }
  if (quality && quality !== 'best' && quality !== 'bestvideo') {
    return `${quality}+${audio}/${quality}+bestaudio/${quality}/best`;
  }
  return `${bestVideo}+${audio}/bestvideo+bestaudio/best`;
}

/**
 * Build yt-dlp argument array for a download
 */
function buildDownloadArgs({ url, quality, ext, outputPath, isAudio, audioBitrate, browser, resultFile }) {
  const args = [];

  if (isAudio) {
    args.push('-f', 'bestaudio/best', '-x', '--audio-format', ext || 'mp3');
    if (audioBitrate) args.push('--audio-quality', `${audioBitrate}K`);
  } else {
    args.push('-f', videoFormatSpec(quality, ext), '--merge-output-format', ext || 'mp4');
    // Highest resolution first; at equal quality prefer H.264/AAC, which plays everywhere
    if (ext !== 'webm') args.push('-S', 'res,fps,hdr:12,vcodec:h264,acodec:aac');
  }

  args.push(...authArgs(browser));
  args.push('-o', outputPath);
  // yt-dlp writes the final path (after merging/converting) here, so we never have to guess it
  args.push('--print-to-file', 'after_move:filepath', escapeTemplate(resultFile));
  args.push(
    '--no-playlist',
    '--no-warnings',
    '--progress',
    '--newline',
    '-c', // Resume/continue partial downloads
    '--no-check-certificates',
    '--concurrent-fragments', '8' // Download DASH/HLS fragments in parallel
  );

  // Use the bundled ffmpeg when there is one; otherwise yt-dlp finds the system ffmpeg itself
  const localFfmpeg = path.join(BIN_DIR, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  if (process.env.FFMPEG_PATH && fs.existsSync(process.env.FFMPEG_PATH)) {
    args.push('--ffmpeg-location', process.env.FFMPEG_PATH);
  } else if (fs.existsSync(localFfmpeg)) {
    args.push('--ffmpeg-location', BIN_DIR);
  }

  args.push('--', url);
  return args;
}

/** "%" starts a field in yt-dlp output templates, so a literal one must be doubled */
function escapeTemplate(text) {
  return text.replace(/%/g, '%%');
}

/** Make a title safe as a file name on every OS, within the 255-byte file name limit */
function sanitizeFilename(filename) {
  let name = String(filename || '')
    .replace(/[\\/:*?"<>|\x00-\x1F\x7F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '');
  // Trim by bytes (Hindi, emoji... take 3–4 bytes each) without cutting a character in half
  let out = '';
  let bytes = 0;
  for (const ch of name) {
    bytes += Buffer.byteLength(ch);
    if (bytes > 180) break;
    out += ch;
  }
  return out.replace(/[. ]+$/, '') || 'download';
}

/** Kill yt-dlp together with any ffmpeg it started */
function killProcess(proc) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null || !proc.pid) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true }).on('error', () => proc.kill());
    } else {
      process.kill(-proc.pid, 'SIGTERM'); // whole process group (spawned with detached: true)
    }
  } catch {
    proc.kill();
  }
}

/**
 * Start a download — returns an EventEmitter with .kill()
 * Events: progress, complete({ filePath, size }), error(err). Exactly one of complete/error fires,
 * and neither fires after kill().
 */
function download({ id, url, outputName, quality, ext, isAudio, audioBitrate, downloadPath, browser }) {
  const emitter = new EventEmitter();
  const targetDir = downloadPath ? path.resolve(downloadPath) : DOWNLOAD_DIR;
  const resultFile = path.join(TEMP_DIR, `${id}.path`);
  let settled = false;
  let proc = null;

  const removeResultFile = () => fs.rmSync(resultFile, { force: true });
  const fail = (err) => {
    if (settled) return;
    settled = true;
    removeResultFile();
    emitter.emit('error', err);
  };

  emitter.kill = () => {
    settled = true;
    killProcess(proc);
    removeResultFile();
  };

  try {
    fs.mkdirSync(targetDir, { recursive: true });
    removeResultFile();

    const args = buildDownloadArgs({
      url, quality, ext, isAudio, audioBitrate, browser, resultFile,
      outputPath: `${escapeTemplate(path.join(targetDir, outputName || id))}.%(ext)s`
    });
    console.log(`[yt-dlp] Starting download ${id}`);

    proc = spawn(ytDlpWrap.getBinaryPath(), args, {
      windowsHide: true,
      detached: process.platform !== 'win32',
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
    });

    // A merged download fetches video then audio, each reporting 0–100%. Weight the two
    // so the bar only ever moves forward.
    let parts = 1;
    let part = 0;
    let best = 0;
    const overall = (pct) => {
      if (parts < 2) return pct;
      return part <= 1 ? pct * 0.9 : 90 + pct * 0.1;
    };

    readline.createInterface({ input: proc.stdout }).on('line', (line) => {
      if (settled) return;
      const ev = parseProgressLine(line.trim());
      if (!ev) return;
      if (ev.type === 'formats') parts = ev.parts;
      else if (ev.type === 'destination') part++;
      else if (ev.type === 'progress') {
        best = Math.max(best, Math.min(100, overall(ev.percent)));
        emitter.emit('progress', { ...ev, percent: best });
      } else emitter.emit('progress', ev);
    });

    let stderr = '';
    proc.stderr.on('data', (d) => { stderr = (stderr + d).slice(-20000); });
    proc.on('error', (err) => fail(new Error(
      err.code === 'ENOENT' ? 'yt-dlp is not installed or could not be found.' : err.message
    )));
    proc.on('close', (code) => {
      if (settled) return;
      if (code !== 0) return fail(new Error(friendlyError(new Error(stderr || `yt-dlp exited with code ${code}`))));

      let filePath = '';
      let size = 0;
      try {
        filePath = fs.readFileSync(resultFile, 'utf8').trim().split(/\r?\n/).pop();
        size = fs.statSync(filePath).size;
      } catch (e) {
        return fail(new Error('The download finished but the saved file could not be found.'));
      }
      settled = true;
      removeResultFile();
      console.log(`[yt-dlp] Completed ${id} → ${filePath}`);
      emitter.emit('complete', { filePath, size });
    });
  } catch (err) {
    // Let the caller attach its listeners first
    setImmediate(() => fail(err));
  }

  return emitter;
}

const PARTIAL_RE = /(^|\.)(f[\w-]+\.\w+|temp\.\w+|part|ytdl|part-Frag\d+(\.part)?)$/;

/** Is `file` an unfinished piece of the download called `outputName`? */
function isPartial(file, outputName) {
  const base = `${outputName}.`;
  return file.startsWith(base) && PARTIAL_RE.test(file.slice(base.length));
}

/** Remove the unfinished files (.part, .ytdl, .f137.mp4, .temp.mp4) a cancelled download leaves behind */
function removePartials({ id, outputName, downloadPath }) {
  const dir = downloadPath ? path.resolve(downloadPath) : DOWNLOAD_DIR;
  try {
    for (const f of fs.readdirSync(dir)) {
      if (isPartial(f, outputName || id)) fs.rmSync(path.join(dir, f), { force: true });
    }
  } catch { /* folder is gone — nothing to clean */ }
}

/**
 * Search YouTube for a query using flat-playlist dump
 */
async function searchYouTube(query, limit = 6, country = null) {
  try {
    const args = [
      `ytsearch${limit}:${query}`,
      '--flat-playlist',
      '--dump-json',
      '--no-warnings',
      '--no-check-certificates'
    ];

    if (country) {
      args.push('--geo-bypass-country', country);
    }

    args.push(...authArgs('none'));

    const rawOutput = await ytDlpWrap.execPromise(args);
    const lines = rawOutput.trim().split('\n').filter(l => l.trim());
    return lines.map(line => {
      try {
        const r = JSON.parse(line);
        return {
          id: r.id,
          title: r.title || 'Unknown Title',
          author: r.uploader || r.channel || 'Unknown Artist',
          url: r.url || `https://www.youtube.com/watch?v=${r.id}`,
          duration: r.duration || 0,
          thumbnail: r.thumbnails?.[0]?.url || `https://i.ytimg.com/vi/${r.id}/mqdefault.jpg`
        };
      } catch {
        return null;
      }
    }).filter(Boolean);
  } catch (err) {
    throw new Error(`Search failed: ${friendlyError(err)}`);
  }
}

/**
 * Stream a single format through yt-dlp's stdout. YouTube rejects raw googlevideo URLs
 * requested by a browser (HTTP 403), so the preview player is fed through this instead.
 * Returns the child process; pipe its stdout and pass it to killProcess() to stop.
 */
function streamFormat(videoId, formatSpec, browser) {
  return spawn(ytDlpWrap.getBinaryPath(), [
    '-f', formatSpec,
    '-o', '-',
    '--quiet',
    '--no-warnings',
    '--no-playlist',
    '--no-check-certificates',
    ...authArgs(browser),
    '--', `https://www.youtube.com/watch?v=${videoId}`
  ], { windowsHide: true, detached: process.platform !== 'win32' });
}

let cachedVersion = null;
/**
 * Get yt-dlp version
 */
async function getVersion() {
  try {
    // Starting yt-dlp takes about a second, so ask only once
    if (!cachedVersion) cachedVersion = (await ytDlpWrap.getVersion()).trim();
    return cachedVersion;
  } catch {
    return 'unknown';
  }
}

module.exports = {
  ensureBinary,
  analyzeUrl,
  analyzePlaylist,
  formatMetadata,
  download,
  getVersion,
  searchYouTube,
  streamFormat,
  killProcess,
  removePartials,
  isPartial,
  sanitizeFilename,
  prepareCookies,
  parseProgressLine,
  friendlyError,
  DOWNLOAD_DIR,
  TEMP_DIR
};
