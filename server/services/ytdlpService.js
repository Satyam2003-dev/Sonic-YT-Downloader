'use strict';

const YTDlpWrap = require('yt-dlp-wrap').default;
const path = require('path');
const fs = require('fs');
const { EventEmitter } = require('events');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const { IS_VERCEL, DOWNLOAD_DIR, TEMP_DIR, BIN_DIR } = require('./runtimePaths');

const YTDLP_PATH = process.env.YTDLP_PATH || '';
// Standalone Linux build (no Python needed). The plain "yt-dlp" asset that yt-dlp-wrap
// downloads on Linux is a Python zipapp, and the Vercel runtime has no python3.
const YTDLP_LINUX_STANDALONE_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux';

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
// YouTube often answers servers on cloud IPs (Vercel, AWS, ...) with "Sign in to confirm
// you're not a bot". Passing the cookies of a logged-in account gets past that check.
//   YTDLP_COOKIES       — contents of a Netscape-format cookies.txt (raw text or base64)
//   YTDLP_COOKIES_FILE  — or a path to such a file (local use)
// yt-dlp rewrites the cookie file as it runs, so it always gets a writable copy in TEMP_DIR.
const COOKIES_COPY = path.join(TEMP_DIR, 'yt-cookies.txt');
let cookiesPath = null;

function prepareCookies() {
  try {
    let text = null;
    if (process.env.YTDLP_COOKIES) {
      text = process.env.YTDLP_COOKIES.trim();
      // Accept base64 too (easier to paste as a single-line env var)
      if (!text.includes('\t') && /^[A-Za-z0-9+/=\s]+$/.test(text)) {
        text = Buffer.from(text, 'base64').toString('utf8');
      }
      text = text.replace(/\\n/g, '\n').replace(/\\t/g, '\t'); // literal "\n" / "\t" from single-line pastes
    } else if (process.env.YTDLP_COOKIES_FILE && fs.existsSync(process.env.YTDLP_COOKIES_FILE)) {
      text = fs.readFileSync(process.env.YTDLP_COOKIES_FILE, 'utf8');
    }
    if (!text) return;
    if (!text.includes('youtube.com')) {
      console.warn('[yt-dlp] Cookies were provided but contain no youtube.com entries — ignoring.');
      return;
    }
    if (!text.startsWith('# Netscape') && !text.startsWith('# HTTP Cookie File')) {
      text = '# Netscape HTTP Cookie File\n' + text;
    }
    fs.writeFileSync(COOKIES_COPY, text.endsWith('\n') ? text : text + '\n', { mode: 0o600 });
    cookiesPath = COOKIES_COPY;
    console.log('[yt-dlp] YouTube cookies loaded from', process.env.YTDLP_COOKIES ? 'YTDLP_COOKIES' : 'YTDLP_COOKIES_FILE');
  } catch (err) {
    console.error('[yt-dlp] Could not load cookies:', err.message);
  }
}
prepareCookies();

/**
 * Arguments for authentication + YouTube's JS challenge, added to every yt-dlp call.
 * A browser chosen in the UI (--cookies-from-browser) takes precedence over the cookie file.
 */
function authArgs(browser) {
  const args = [];
  if (browser && browser !== 'none') {
    args.push('--cookies-from-browser', browser);
  } else if (cookiesPath) {
    args.push('--cookies', cookiesPath);
  }
  // yt-dlp needs a JavaScript runtime to solve YouTube's challenges. Deno is used by default
  // when installed (locally); Vercel has none, but it does have Node — use that.
  if (IS_VERCEL) args.push('--js-runtimes', `node:${process.execPath}`);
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
      ? 'YouTube is temporarily blocking this server. Please try again in a few minutes.'
      : 'YouTube is blocking this server right now. Please try again later.'],
    [/confirm your age|age-restricted|inappropriate for some users/i, 'This video is age-restricted and could not be accessed.'],
    [/members-only|join this channel/i, 'This video is for channel members only.'],
    [/requires payment|purchase|rental/i, 'This is paid content (purchase/rental) and cannot be downloaded.'],
    [/private video|video is private/i, 'This video is private.'],
    [/premieres in|live event will begin/i, 'This video has not been released yet.'],
    [/not available in your country|geo.?restrict/i, 'This video is not available in the server’s region.'],
    [/video unavailable|has been removed|does not exist/i, 'This video is unavailable or has been removed.'],
    [/HTTP Error 429|too many requests/i, 'YouTube is rate-limiting this server. Please try again in a few minutes.']
  ];
  for (const [re, msg] of rules) {
    if (re.test(raw)) {
      if (/not a bot/i.test(raw) && !cookiesPath) {
        console.warn('[yt-dlp] Bot check hit and no cookies configured — set YTDLP_COOKIES (see README).');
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
      // Vercel: prefer the binary bundled at build time (scripts/fetch-yt-dlp.js) — copied to /tmp
      // because the bundle is read-only and may not keep the executable bit
      const bundled = path.resolve(__dirname, '../../bin/yt-dlp_linux');
      if (IS_VERCEL && fs.existsSync(bundled)) {
        fs.copyFileSync(bundled, target);
      } else if (IS_VERCEL) {
        // Fallback: direct "latest" link — avoids the GitHub API (60 req/hour limit on shared cloud IPs)
        await YTDlpWrap.downloadFile(YTDLP_LINUX_STANDALONE_URL, target);
      } else {
        await YTDlpWrap.downloadFromGithub(target);
      }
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
 * Parse yt-dlp progress output line
 * Example: [download]  45.2% of  123.45MiB at  1.23MiB/s ETA 00:32
 */
function parseProgressLine(line) {
  // Standard progress line
  const progressMatch = line.match(
    /\[download\]\s+([\d.]+)%\s+of\s+~?\s*([\d.]+\s*\w+(?:iB)?)\s+at\s+([\d.]+\s*\w+(?:iB)?\/s)(?:\s+ETA\s+([\d:]+(?:Unknown)?))?/i
  );
  if (progressMatch) {
    return {
      type: 'progress',
      percent: parseFloat(progressMatch[1]),
      totalSize: progressMatch[2]?.trim(),
      speed: progressMatch[3]?.trim(),
      eta: progressMatch[4]?.trim() || 'N/A'
    };
  }

  // Destination line
  const destMatch = line.match(/\[download\] Destination:\s+(.+)/);
  if (destMatch) return { type: 'destination', file: destMatch[1].trim() };

  // Merge/convert lines
  if (line.match(/\[Merger\]/i) || line.includes('Merging formats')) return { type: 'merging' };
  if (line.match(/\[ExtractAudio\]/i) || line.match(/\[ffmpeg\]/i)) return { type: 'converting' };
  if (line.match(/has already been downloaded/)) return { type: 'already_downloaded' };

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
      '--no-warnings',
      '--skip-download'
    ];

    args.push(...authArgs(browser));

    const rawOutput = await ytDlpWrap.execPromise(args);
    const lines = rawOutput.trim().split('\n').filter(l => l.trim());
    const results = lines.map(line => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter(Boolean);

    return results.map(r => ({
      id: r.id,
      title: r.title || 'Unknown',
      url: r.url || r.webpage_url || `https://www.youtube.com/watch?v=${r.id}`,
      duration: r.duration,
      thumbnail: r.thumbnail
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

    // Video formats — must have both video AND height
    info.formats
      .filter(f => f.vcodec && f.vcodec !== 'none' && f.height && f.height > 0)
      .sort((a, b) => (b.height || 0) - (a.height || 0))
      .forEach(f => {
        const key = `${f.height}-${f.vcodec?.split('.')[0]}`;
        if (!seenVideo.has(key)) {
          seenVideo.add(key);
          const fps = Math.round(f.fps || 30);
          const isHDR = ['HDR10', 'HDR', 'HLG', 'DV'].includes(f.dynamic_range);
          videoFormats.push({
            formatId: f.format_id,
            ext: f.ext || 'mp4',
            height: f.height,
            width: f.width,
            fps,
            vcodec: f.vcodec?.split('.')[0] || '',
            acodec: f.acodec,
            filesize: f.filesize || f.filesize_approx || null,
            tbr: Math.round(f.tbr || 0),
            hdr: isHDR,
            label: `${f.height}p${fps >= 60 ? ` ${fps}fps` : ''}${isHDR ? ' HDR' : ''}`
          });
        }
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
 * Build yt-dlp argument array for a download
 */
function buildDownloadArgs({ url, formatId, ext, outputPath, isAudio, audioBitrate, browser }) {
  const args = [url];

  if (isAudio) {
    // Audio extraction
    args.push('-f', 'bestaudio/best');
    args.push('-x');
    args.push('--audio-format', ext || 'mp3');
    if (audioBitrate) {
      args.push('--audio-quality', `${audioBitrate}k`);
    }
  } else if (formatId && formatId !== 'best' && formatId !== 'bestvideo') {
    // Specific format requested — get best audio alongside it
    args.push('-f', `${formatId}+bestaudio[ext=m4a]/${formatId}+bestaudio/best`);
  } else {
    // Best quality
    args.push('-f', 'bestvideo+bestaudio/best');
  }

  if (!isAudio) {
    args.push('--merge-output-format', ext || 'mp4');
  }

  args.push(...authArgs(browser));

  args.push('-o', outputPath);
  args.push('--no-warnings');
  args.push('--progress');
  args.push('--newline');
  args.push('-c'); // Resume/continue partial downloads
  args.push('--no-check-certificates');

  // FAST DOWNLOAD: Download concurrent fragments in parallel (DASH/HLS speedup)
  args.push('--concurrent-fragments', '8');

  // LOCAL FFMPEG LINKING: Explicitly pass downloaded local bin ffmpeg path to yt-dlp
  const localFfmpeg = path.join(BIN_DIR, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  if (fs.existsSync(localFfmpeg)) {
    args.push('--ffmpeg-location', BIN_DIR);
  }

  return args;
}

/**
 * Start a download — returns an EventEmitter with .kill() method
 */
function sanitizeFilename(filename) {
  if (!filename) return 'download';
  return filename
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 150);
}

function download({ id, url, title, formatId, ext, isAudio, audioBitrate, downloadPath, browser }) {
  const emitter = new EventEmitter();
  // On Vercel only /tmp is writable, so custom folders are ignored there
  if (IS_VERCEL) downloadPath = '';
  const targetDir = downloadPath ? path.resolve(downloadPath) : DOWNLOAD_DIR;

  // Ensure target folder exists
  if (!fs.existsSync(targetDir)) {
    try {
      fs.mkdirSync(targetDir, { recursive: true });
    } catch (e) {
      console.error(`[yt-dlp] Failed to create custom download directory: ${e.message}`);
    }
  }

  const filenameTemplate = downloadPath 
    ? `${sanitizeFilename(title || id)}.%(ext)s`
    : `${id}.%(ext)s`;

  const outputTemplate = path.join(targetDir, filenameTemplate);

  const args = buildDownloadArgs({
    url,
    formatId: formatId && formatId !== 'best' ? formatId : null,
    ext,
    outputPath: outputTemplate,
    isAudio,
    audioBitrate,
    browser
  });

  console.log(`[yt-dlp] Starting download ${id}:`, args.join(' '));

  let ytDlpProcess = null;
  let killed = false;

  try {
    ytDlpProcess = ytDlpWrap.exec(args);

    ytDlpProcess.on('progress', (progressData) => {
      if (progressData.percent !== undefined) {
        emitter.emit('progress', {
          type: 'progress',
          percent: parseFloat(progressData.percent) || 0,
          totalSize: progressData.totalSize || '',
          speed: progressData.currentSpeed || '',
          eta: progressData.eta || 'N/A'
        });
      }
    });

    ytDlpProcess.on('youtubeDlEvent', (eventType, eventData) => {
      if (eventType === 'download') {
        const parsed = parseProgressLine(eventData);
        if (parsed) emitter.emit('progress', parsed);
      } else if (eventType === 'Merger' || eventType === 'merger') {
        emitter.emit('progress', { type: 'merging' });
      } else if (eventType === 'ExtractAudio' || eventType === 'ffmpeg') {
        emitter.emit('progress', { type: 'converting' });
      }
    });

    ytDlpProcess.on('error', (err) => {
      if (!killed) {
        console.error(`[yt-dlp] Error for ${id}:`, err.message || err);
        emitter.emit('error', new Error(friendlyError(err)));
      }
    });

    ytDlpProcess.on('close', (code) => {
      if (killed) return;

      if (code === 0 || code === null) {
        let outputFile = null;
        try {
          const prefix = downloadPath ? sanitizeFilename(title || id) : id;
          const files = fs.readdirSync(targetDir)
            .filter(f => f.startsWith(prefix))
            .filter(f => !f.endsWith('.part') && !f.endsWith('.ytdl'))
            .map(f => ({
              name: f,
              path: path.join(targetDir, f),
              stat: fs.statSync(path.join(targetDir, f))
            }))
            .sort((a, b) => b.stat.mtime - a.stat.mtime);

          if (files.length > 0) outputFile = files[0].path;
        } catch (e) {
          console.error('[yt-dlp] Error finding output file:', e.message);
        }

        console.log(`[yt-dlp] Completed ${id} → ${outputFile}`);
        emitter.emit('complete', { filePath: outputFile });
      } else {
        const err = new Error(`yt-dlp exited with code ${code}`);
        emitter.emit('error', err);
      }
    });

    emitter.kill = () => {
      killed = true;
      if (ytDlpProcess && typeof ytDlpProcess.kill === 'function') {
        ytDlpProcess.kill();
      }
    };

  } catch (err) {
    console.error(`[yt-dlp] Failed to start ${id}:`, err.message);
    emitter.emit('error', err);
    emitter.kill = () => {};
  }

  return emitter;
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
 * Get direct streaming audio URL for a video ID
 */
async function getStreamUrl(videoId, browser) {
  try {
    const args = [
      '-f', 'bestaudio/best',
      '-g',
      `https://www.youtube.com/watch?v=${videoId}`,
      '--no-check-certificates'
    ];
    args.push(...authArgs(browser));
    const rawOutput = await ytDlpWrap.execPromise(args);
    return rawOutput.trim();
  } catch (err) {
    if (browser && browser !== 'none') {
      console.warn(`[yt-dlp] Stream extraction with cookies (${browser}) failed. Retrying without cookies... Error: ${err.message}`);
      return getStreamUrl(videoId, 'none');
    }
    throw new Error(`Stream extraction failed: ${friendlyError(err)}`);
  }
}

/**
 * Get direct streaming video URL for a video ID
 */
async function getVideoStreamUrl(videoId, formatId, browser) {
  try {
    const formatSpec = formatId ? formatId : 'best[ext=mp4]/best';
    const args = [
      '-f', formatSpec,
      '-g',
      `https://www.youtube.com/watch?v=${videoId}`,
      '--no-check-certificates'
    ];
    args.push(...authArgs(browser));
    const rawOutput = await ytDlpWrap.execPromise(args);
    return rawOutput.trim();
  } catch (err) {
    if (browser && browser !== 'none') {
      console.warn(`[yt-dlp] Video stream extraction with cookies (${browser}) failed. Retrying without cookies... Error: ${err.message}`);
      return getVideoStreamUrl(videoId, formatId, 'none');
    }
    throw new Error(`Video stream extraction failed: ${friendlyError(err)}`);
  }
}

/**
 * Stream a single format through yt-dlp (stdout). YouTube rejects raw googlevideo URLs
 * requested by a browser (HTTP 403), so the preview player is fed through this instead.
 * Returns a Readable stream; call .destroy() / the returned kill() to stop yt-dlp.
 */
function streamFormat(videoId, formatSpec, browser) {
  const args = [
    `https://www.youtube.com/watch?v=${videoId}`,
    '-f', formatSpec,
    '-o', '-',
    '--no-part',
    '--no-warnings',
    '--no-playlist',
    '--no-check-certificates'
  ];
  args.push(...authArgs(browser));
  return ytDlpWrap.execStream(args);
}

/**
 * Get yt-dlp version
 */
async function getVersion() {
  try {
    return await ytDlpWrap.getVersion();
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
  getStreamUrl,
  getVideoStreamUrl,
  streamFormat,
  friendlyError,
  DOWNLOAD_DIR,
  TEMP_DIR
};
