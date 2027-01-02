'use strict';

const YTDlpWrap = require('yt-dlp-wrap').default;
const path = require('path');
const fs = require('fs');
const readline = require('readline');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const { fromRoot } = require('../paths');
require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });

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

// ─── Account authentication (cookies) ─────────────────────────────────────────
// Optional. When a site wants you signed in (bot checks, age-restricted, members-only or
// subscriber content your account can already watch), set YTDLP_COOKIES_FILE in server/.env
// to a Netscape-format cookies.txt of a logged-in account. yt-dlp rewrites the cookie file as it runs, so it gets a copy in TEMP_DIR.
const COOKIES_COPY = path.join(TEMP_DIR, 'site-cookies.txt');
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
    if (!text.trim()) {
      console.warn('[yt-dlp] YTDLP_COOKIES_FILE is empty — ignoring.');
      return;
    }
    if (!text.startsWith('# Netscape') && !text.startsWith('# HTTP Cookie File')) {
      text = '# Netscape HTTP Cookie File\n' + text;
    }
    fs.writeFileSync(COOKIES_COPY, text.endsWith('\n') ? text : text + '\n', { mode: 0o600 });
    cookiesPath = COOKIES_COPY;
    console.log('[yt-dlp] Cookies loaded from YTDLP_COOKIES_FILE');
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
  const signIn = cookiesPath
    ? 'Your cookies file may have expired — export it again.'
    : 'In Settings, choose the browser you are signed in with, then try again.';
  const rules = [
    [/DRM|drm protected/i, 'This video is DRM-protected by the site and cannot be downloaded.'],
    [/confirm you.?re not a bot/i, `The site asked to confirm you are not a bot. ${signIn}`],
    [/confirm your age|age-restricted|inappropriate for some users|age verif/i, `This video is age-restricted. ${signIn}`],
    [/members-only|join this channel|subscriber|premium|requires payment|purchase|rental|paid content|not.{0,20}entitled/i,
      `This is paid or members-only content. It can only be downloaded with an account that has access. ${signIn}`],
    [/log ?in required|login required|sign in|logged.in|authentication|rate-limit reached or login|use --cookies/i,
      `This site needs you to be signed in. ${signIn}`],
    [/private video|video is private|is private/i, 'This video is private.'],
    [/premieres in|live event will begin/i, 'This video has not been released yet.'],
    [/not available in your country|geo.?restrict|not available from your location/i, 'This video is not available in your region.'],
    [/video unavailable|has been removed|does not exist|HTTP Error 404/i, 'This video is unavailable or has been removed.'],
    [/HTTP Error 429|too many requests/i, 'The site is rate-limiting requests. Please try again in a few minutes.'],
    [/Unsupported URL/i, 'No downloadable video was found on this page.'],
    [/no video formats found|no media found|there.?s no video/i, 'No downloadable video was found on this page.'],
    [/ffmpeg.{0,40}not (found|installed)|ffprobe and ffmpeg not found/i, 'FFmpeg is missing, so the file could not be joined or converted. See the README.']
  ];
  for (const [re, msg] of rules) {
    if (re.test(raw)) return msg;
  }
  // Unknown error: keep just the first "ERROR:" line instead of the whole dump
  const m = raw.match(/ERROR:\s*(?:\[[^\]]+\]\s*)?(?:[\w.-]{1,40}:\s+)?([^\n]+)/);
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

const MAX_PLAYLIST_ITEMS = 200;
// One format id, as accepted by the download API (see QUALITY_RE in validator.js)
const FORMAT_ID_RE = /^[A-Za-z0-9][\w.=:@-]{0,79}$/;

/** The best thumbnail yt-dlp knows for an entry */
function pickThumbnail(r) {
  if (typeof r.thumbnail === 'string' && /^https?:/.test(r.thumbnail)) return r.thumbnail;
  const list = (r.thumbnails || []).filter(t => t && /^https?:/.test(t.url || ''));
  if (list.length) return list[list.length - 1].url;
  if (/^youtube/i.test(r.ie_key || r.extractor_key || '') && /^[\w-]{11}$/.test(r.id || '')) {
    return `https://i.ytimg.com/vi/${r.id}/mqdefault.jpg`;
  }
  return '';
}

/** Turn the entries of a playlist / channel / multi-video post into list rows */
function playlistItems(info) {
  const entries = (info.entries || []).filter(Boolean);
  const parent = info.webpage_url || info.original_url || '';
  const rows = entries.map((r, i) => {
    const own = [r.webpage_url, r.url, r.original_url].find(u => typeof u === 'string' && /^https?:\/\//.test(u)) || '';
    return { r, own, position: i + 1 };
  });
  // A post with several videos often gives every video the post's own address. Those are
  // fetched from the parent link by position instead.
  const distinct = new Set(rows.map(x => x.own).filter(Boolean));
  const byPosition = distinct.size < rows.length;

  return rows
    .filter(({ r }) => !/tab$|playlist$/i.test(r.ie_key || '')) // nested playlists / channel tabs
    .filter(({ r }) => !/^\[(private|deleted) video\]$/i.test(r.title || ''))
    .map(({ r, own, position }) => ({
      id: String(r.id || position),
      title: r.title || `${info.title || 'Video'} (${position})`,
      author: r.uploader || r.channel || info.uploader || info.channel || '',
      url: byPosition ? parent : own,
      playlistItem: byPosition ? position : 0,
      duration: Math.round(r.duration || 0),
      thumbnail: pickThumbnail(r),
      playlistTitle: info.title || r.playlist_title || r.playlist || ''
    }))
    .filter(it => it.url);
}

/**
 * Look at a link on any supported site. One yt-dlp run tells us whether it is a single
 * video (full metadata + formats) or a list (playlist, channel, album, multi-video post).
 * `wholeList` follows the playlist of a link that points at one video inside it.
 */
async function analyze(url, browser, wholeList = false) {
  try {
    const args = [
      '--dump-single-json',
      '--flat-playlist',
      wholeList ? '--yes-playlist' : '--no-playlist',
      '--playlist-end', String(MAX_PLAYLIST_ITEMS), // mixes and channels can be endless
      '--no-warnings',
      '--skip-download',
      '--no-check-certificates',
      '--socket-timeout', '20',
      ...authArgs(browser),
      '--', url
    ];

    const rawOutput = await ytDlpWrap.execPromise(args);
    const info = JSON.parse(rawOutput);

    if (info._type === 'playlist' || Array.isArray(info.entries)) {
      const items = playlistItems(info);
      return { type: 'playlist', title: info.title || info.playlist_title || 'Playlist', items };
    }
    return { type: 'video', data: formatMetadata(info) };
  } catch (err) {
    if (browser && browser !== 'none') {
      console.warn(`[yt-dlp] Analysis with cookies (${browser}) failed. Retrying without cookies... Error: ${String(err.message).slice(0, 200)}`);
      return analyze(url, 'none', wholeList);
    }
    const failure = new Error(friendlyError(err));
    // The page simply has no video: the caller may still find images or files on it
    failure.noMedia = /Unsupported URL|no video formats found|no media found|there.?s no video|HTTP Error 40[46]|Unable to download webpage/i.test(String(err.message));
    throw failure;
  }
}

/** Subtitle languages on offer: the uploaded ones, then automatic captions in the spoken language */
function subtitleChoices(info) {
  const ok = k => /^[A-Za-z0-9-]{1,20}$/.test(k) && k !== 'live_chat';
  const manual = Object.keys(info.subtitles || {}).filter(ok).slice(0, 60).map(code => ({ code, auto: false }));
  const autoKeys = Object.keys(info.automatic_captions || {}).filter(ok);
  // Automatic captions come machine-translated into a hundred languages; only the original is worth offering
  let auto = autoKeys.filter(k => /-orig$/.test(k));
  if (!auto.length) auto = autoKeys.filter(k => k === info.language);
  if (!auto.length) auto = autoKeys.filter(k => k === 'en');
  return [...manual, ...auto.slice(0, 2).map(code => ({ code: `auto:${code}`, auto: true }))];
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
      .filter(f => f.vcodec && f.vcodec !== 'none' && f.height > 0 && FORMAT_ID_RE.test(f.format_id || ''))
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
          sourceExt: f.ext || '',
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
      .filter(f => (!f.vcodec || f.vcodec === 'none') && f.acodec && f.acodec !== 'none' && f.abr && FORMAT_ID_RE.test(f.format_id || ''))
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

  const formats = Array.isArray(info.formats) ? info.formats : [];
  const isVideo = f => f.vcodec && f.vcodec !== 'none';
  const isAudioOnly = f => !isVideo(f) && f.acodec && f.acodec !== 'none';
  // Plain pages (a direct .mp4 link, small sites) often don't say what the codecs are
  const unknown = formats.length > 0 && formats.every(f => !f.vcodec && !f.acodec);
  const hasVideo = unknown ? !/^(mp3|m4a|aac|opus|ogg|flac|wav|weba)$/i.test(info.ext || '') : formats.some(isVideo) || (!formats.length && info.vcodec !== 'none');

  // The untouched source: what "Original file" will save
  const best = formats.filter(isVideo).sort((a, b) => (b.height || 0) - (a.height || 0) || (b.tbr || 0) - (a.tbr || 0))[0];
  const original = {
    ext: (best && best.ext) || info.ext || '',
    height: (best && best.height) || info.height || 0,
    vcodec: String((best && best.vcodec) || info.vcodec || '').split('.')[0].replace(/^none$/, '')
  };

  return {
    id: info.id,
    url: info.webpage_url || info.original_url || '',
    site: info.extractor_key || info.extractor || '',
    title: info.title || 'Unknown',
    author: info.uploader || info.channel || info.creator || '',
    channelUrl: info.channel_url || info.uploader_url || '',
    thumbnail: pickThumbnail(info),
    thumbnails: (info.thumbnails || []).slice(-3),
    duration: Math.round(info.duration || 0),
    durationString: info.duration_string || '',
    viewCount: info.view_count || 0,
    likeCount: info.like_count || 0,
    uploadDate: info.upload_date || '',
    description: (info.description || '').slice(0, 500),
    isLive: info.is_live || false,
    isPlaylist: !!(info.playlist_id),
    hasVideo,
    // Picture and sound come as two streams (the preview player plays them side by side)
    separateAudio: formats.some(f => isVideo(f) && f.acodec === 'none') && formats.some(isAudioOnly),
    original,
    subtitles: subtitleChoices(info),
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
  // 'any' (MKV) holds every codec, so it simply takes the best streams
  const audio = ext === 'webm' ? 'bestaudio[ext=webm]' : ext === 'any' ? 'bestaudio' : 'bestaudio[ext=m4a]';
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
function buildDownloadArgs({ url, quality, ext, outputPath, isAudio, audioBitrate, browser, resultFile, playlistItem, clipStart, clipEnd, subs, alternative }) {
  const args = [];

  const original = ext === 'original';
  if (isAudio) {
    // "-x" alone keeps the source codec (no re-encode); a format name converts
    args.push('-f', 'bestaudio/best', '-x');
    // .aac and .ogg are made afterwards by convertFor: yt-dlp keeps AAC inside .m4a, and
    // not every FFmpeg build has the Vorbis encoder it asks for
    if (!original && !['aac', 'ogg'].includes(ext)) {
      args.push('--audio-format', ext || 'mp3');
      if (audioBitrate) args.push('--audio-quality', `${audioBitrate}K`);
    }
  } else if (original) {
    // The highest-quality streams the site has, stored as they are: no codec preference,
    // no re-encode, and the container the streams came in (mkv only if they can't share one)
    const q = quality && !['best', 'original', 'bestvideo'].includes(quality) ? quality : '';
    args.push('-f', q ? `${q}+bestaudio/${q}/bestvideo*+bestaudio/best` : 'bestvideo*+bestaudio/best');
  } else if (ext === 'mkv') {
    // Best streams of any codec, stored without re-encoding
    args.push('-f', videoFormatSpec(quality, 'any'), '--merge-output-format', 'mkv', '--remux-video', 'mkv');
  } else if (ext === '3gp') {
    // For very old phones: a small picture is all they can show. Re-encoded afterwards (see convertFor).
    const q = !quality || quality === 'best' ? 'h360' : quality;
    args.push('-f', videoFormatSpec(q, 'mp4'), '--merge-output-format', 'mkv', '-S', 'res,fps,vcodec:h264,acodec:aac');
  } else if (ext === 'compat') {
    // For old devices: H.264 sources up to 720p unless a resolution was chosen. The result is
    // re-encoded afterwards (see convertFor), so it is joined as MKV first.
    const q = !quality || quality === 'best' ? 'h720' : quality;
    args.push('-f', videoFormatSpec(q, 'mp4'), '--merge-output-format', 'mkv', '-S', 'res,fps,vcodec:h264,acodec:aac');
  } else if (ext === 'avi') {
    // AVI cannot hold modern codecs: re-encode to MPEG-4 + MP3 at near-transparent quality
    args.push('-f', videoFormatSpec(quality, 'mp4'), '--merge-output-format', 'mkv', '-S', 'res,fps,vcodec:h264,acodec:aac',
      '--recode-video', 'avi', '--postprocessor-args', 'VideoConvertor:-c:v mpeg4 -vtag xvid -q:v 3 -c:a libmp3lame -q:a 2');
  } else {
    // mp4 | mov | webm: join the streams into that container, no re-encode
    args.push('-f', videoFormatSpec(quality, ext), '--merge-output-format', ext || 'mp4');
    // Highest resolution first; at equal quality prefer H.264/AAC, which plays everywhere
    if (ext !== 'webm') args.push('-S', 'res,fps,hdr:12,vcodec:h264,acodec:aac', '--remux-video', ext || 'mp4');
  }

  args.push(...authArgs(browser));
  args.push('-o', outputPath);
  // yt-dlp writes the final path (after merging/converting) here, so we never have to guess it
  args.push('--print-to-file', 'after_move:filepath', escapeTemplate(resultFile));
  // Cut: only the chosen part is fetched, with exact start and end (re-encoded at the cuts)
  if (clipStart > 0 || clipEnd > 0) {
    args.push('--download-sections', `*${clipStart || 0}-${clipEnd > 0 ? clipEnd : 'inf'}`, '--force-keyframes-at-cuts');
  }
  // Subtitles are saved next to the file as .srt, which every player and editor reads
  if (subs) {
    const auto = subs.startsWith('auto:');
    args.push(auto ? '--write-auto-subs' : '--write-subs', '--sub-langs', subs.replace(/^auto:/, ''), '--convert-subs', 'srt');
  }

  // One video of a multi-video post is addressed by its position in the post
  if (playlistItem > 0) args.push('--yes-playlist', '--playlist-items', String(playlistItem));
  else args.push('--no-playlist');
  args.push(
    '--no-warnings',
    '--progress',
    '--newline',
    '-c', // Resume/continue partial downloads
    '--no-check-certificates',
    '--concurrent-fragments', '8', // Download DASH/HLS fragments in parallel
    '--http-chunk-size', '10M',    // ranged requests: avoids per-connection throttling
    '--retries', '10',
    '--fragment-retries', '10',
    '--socket-timeout', '30'
  );

  // Use the bundled ffmpeg when there is one; otherwise yt-dlp finds the system ffmpeg itself
  const localFfmpeg = path.join(BIN_DIR, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  if (process.env.FFMPEG_PATH && fs.existsSync(process.env.FFMPEG_PATH)) {
    args.push('--ffmpeg-location', process.env.FFMPEG_PATH);
  } else if (fs.existsSync(localFfmpeg)) {
    args.push('--ffmpeg-location', BIN_DIR);
  }

  if (alternative) {
    // The slower, simpler path: a single ready-made file where the site has one, no
    // parallel fragments or ranged requests, IPv4 only
    if (!isAudio && ext !== 'original') {
      const cap = /^h(\d{3,4})$/.exec(quality || '');
      const f = args.indexOf('-f');
      args[f + 1] = cap ? `best[height<=${cap[1]}]/best/${args[f + 1]}` : `best/${args[f + 1]}`;
    }
    for (const flag of ['--concurrent-fragments', '--http-chunk-size']) {
      const i = args.indexOf(flag);
      if (i !== -1) args.splice(i, 2);
    }
    args.push('--force-ipv4', '--extractor-retries', '5');
  }

  args.push('--', url);
  return args;
}

function ffmpegPath() {
  const local = path.join(BIN_DIR, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  if (process.env.FFMPEG_PATH && fs.existsSync(process.env.FFMPEG_PATH)) return process.env.FFMPEG_PATH;
  return fs.existsSync(local) ? local : 'ffmpeg';
}

/**
 * Re-encode a finished download as the MP4 that old phones, TVs and players understand:
 * H.264 Main profile, 8-bit 4:2:0, stereo AAC, index at the front. CRF 18 is visually
 * lossless, so the picture is not noticeably degraded. Returns the ffmpeg process.
 */
let vorbisEncoder = null;
/** The Vorbis encoder this FFmpeg has: the good one if present, else the built-in one */
function vorbisArgs() {
  if (vorbisEncoder === null) {
    const out = require('child_process').spawnSync(ffmpegPath(), ['-hide_banner', '-encoders'], { encoding: 'utf8' }).stdout || '';
    vorbisEncoder = /\blibvorbis\b/.test(out) ? 'libvorbis' : 'vorbis';
  }
  return vorbisEncoder === 'libvorbis' ? ['-c:a', 'libvorbis'] : ['-c:a', 'vorbis', '-strict', 'experimental', '-ac', '2'];
}

function convertFor(kind, source, target, bitrate) {
  if (kind === 'aac' || kind === 'ogg') {
    const rate = `${bitrate || 192}k`;
    const codec = kind === 'aac' ? ['-c:a', 'aac', '-b:a', rate, '-f', 'adts'] : [...vorbisArgs(), '-b:a', rate, '-f', 'ogg'];
    return spawn(ffmpegPath(), ['-y', '-loglevel', 'error', '-i', source, '-vn', ...codec, target],
      { windowsHide: true, detached: process.platform !== 'win32' });
  }
  const codecs = kind === '3gp'
    // MPEG-4 video and AAC sound at 240 lines: what feature phones play
    ? ['-vf', 'scale=-2:240', '-c:v', 'mpeg4', '-q:v', '5', '-r', '25', '-c:a', 'aac', '-b:a', '96k', '-ac', '2', '-ar', '44100', '-f', '3gp']
    : ['-c:v', 'libx264', '-profile:v', 'main', '-level:v', '4.0', '-pix_fmt', 'yuv420p', '-crf', '18', '-preset', 'veryfast',
      '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-movflags', '+faststart'];
  return spawn(ffmpegPath(), [
    '-y', '-loglevel', 'error', '-i', source,
    '-map', '0:v:0', '-map', '0:a:0?',
    ...codecs, target
  ], { windowsHide: true, detached: process.platform !== 'win32' });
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
function download({ id, url, outputName, quality, ext, isAudio, audioBitrate, downloadPath, browser, playlistItem = 0, clipStart = 0, clipEnd = 0, subs = '', alternative = false }) {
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
      url, quality, ext, isAudio, audioBitrate, browser, resultFile, playlistItem, clipStart, clipEnd, subs, alternative,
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
      const finish = (finalPath) => {
        settled = true;
        removeResultFile();
        console.log(`[yt-dlp] Completed ${id} → ${finalPath}`);
        emitter.emit('complete', { filePath: finalPath, size: fs.statSync(finalPath).size });
      };
      const convert = isAudio ? ['aac', 'ogg'].includes(ext) : ['compat', '3gp'].includes(ext);
      if (!convert) return finish(filePath);
      const outExt = ext === 'compat' ? 'mp4' : ext;

      // One more pass through ffmpeg
      emitter.emit('progress', { type: 'converting' });
      const base = filePath.replace(/\.[^./\\]+$/, '');
      const temp = `${base}.temp.${outExt}`;
      let ffErr = '';
      proc = convertFor(ext, filePath, temp, audioBitrate); // emitter.kill() now stops the conversion
      proc.stderr.on('data', (d) => { ffErr = (ffErr + d).slice(-2000); });
      proc.on('error', () => fail(new Error('FFmpeg is missing, so the file could not be converted. See the README.')));
      proc.on('close', (ffCode) => {
        if (settled) return fs.rmSync(temp, { force: true });
        if (ffCode !== 0) {
          fs.rmSync(temp, { force: true });
          fs.rmSync(filePath, { force: true });
          console.error('[ffmpeg]', ffErr.trim());
          return fail(new Error('The file could not be converted to that format.'));
        }
        fs.rmSync(filePath, { force: true });
        fs.renameSync(temp, `${base}.${outExt}`);
        finish(`${base}.${outExt}`);
      });
    });
  } catch (err) {
    // Let the caller attach its listeners first
    setImmediate(() => fail(err));
  }

  return emitter;
}

/** Subtitle text without numbers, timings or markup; rolling captions repeat lines, so repeats are dropped */
function srtToText(srt) {
  const lines = [];
  for (const raw of srt.split(/\r?\n/)) {
    const line = raw.replace(/<[^>]+>|\{\\[^}]*\}/g, '').replace(/\s+/g, ' ').trim();
    if (!line || /^\d+$/.test(line) || /-->/.test(line)) continue;
    if (lines[lines.length - 1] !== line) lines.push(line);
  }
  // Short caption lines read better joined into paragraphs
  const paragraphs = [];
  for (let i = 0; i < lines.length; i += 6) paragraphs.push(lines.slice(i, i + 6).join(' '));
  return paragraphs.join('\n\n') + '\n';
}

/**
 * Save only the words of a video: its subtitles (.srt) or a plain transcript (.txt).
 * Same contract as download(): an EventEmitter with .kill() and progress / complete / error.
 */
function downloadText({ id, url, outputName, format, subs, downloadPath, browser, playlistItem = 0 }) {
  const emitter = new EventEmitter();
  const dir = downloadPath ? path.resolve(downloadPath) : DOWNLOAD_DIR;
  const name = outputName || id;
  // Fetched under a private name, so a video with the same title is never touched
  const stem = `${name}.subs-${id.slice(0, 8)}`;
  let settled = false;
  let proc = null;
  const cleanup = () => {
    try {
      for (const f of fs.readdirSync(dir)) if (f.startsWith(`${stem}.`)) fs.rmSync(path.join(dir, f), { force: true });
    } catch { /* folder is gone */ }
  };
  const fail = (err) => { if (settled) return; settled = true; cleanup(); emitter.emit('error', err); };
  emitter.kill = () => { settled = true; killProcess(proc); cleanup(); };

  try {
    fs.mkdirSync(dir, { recursive: true });
    const auto = subs.startsWith('auto:');
    proc = spawn(ytDlpWrap.getBinaryPath(), [
      '--skip-download', auto ? '--write-auto-subs' : '--write-subs',
      '--sub-langs', subs.replace(/^auto:/, ''), '--convert-subs', 'srt',
      ...(playlistItem > 0 ? ['--yes-playlist', '--playlist-items', String(playlistItem)] : ['--no-playlist']),
      '--no-warnings', '--no-check-certificates',
      ...authArgs(browser),
      '-o', `${escapeTemplate(path.join(dir, stem))}.%(ext)s`,
      '--', url
    ], { windowsHide: true, detached: process.platform !== 'win32' });

    let stderr = '';
    proc.stderr.on('data', (d) => { stderr = (stderr + d).slice(-5000); });
    proc.on('error', (err) => fail(new Error(err.code === 'ENOENT' ? 'yt-dlp is not installed or could not be found.' : err.message)));
    proc.on('close', (code) => {
      if (settled) return;
      if (code !== 0) return fail(new Error(friendlyError(new Error(stderr || `yt-dlp exited with code ${code}`))));
      const found = fs.readdirSync(dir).find(f => f.startsWith(`${stem}.`) && f.endsWith('.srt'));
      if (!found) return fail(new Error('This video has no subtitles in that language.'));
      const srt = fs.readFileSync(path.join(dir, found), 'utf8');
      const filePath = path.join(dir, `${name}.${format}`);
      fs.writeFileSync(filePath, format === 'txt' ? srtToText(srt) : srt);
      settled = true;
      cleanup();
      emitter.emit('progress', { type: 'progress', percent: 100, speed: '', eta: '', totalSize: '' });
      emitter.emit('complete', { filePath, size: fs.statSync(filePath).size });
    });
  } catch (err) {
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
 * Stream a single format through yt-dlp's stdout. Most sites reject their raw media URLs
 * when a browser on another origin requests them, so the preview player is fed through this.
 * Returns the child process; pipe its stdout and pass it to killProcess() to stop.
 */
function streamFormat(url, formatSpec, browser, playlistItem = 0) {
  return spawn(ytDlpWrap.getBinaryPath(), [
    '-f', formatSpec,
    '-o', '-',
    '--quiet',
    '--no-warnings',
    ...(playlistItem > 0 ? ['--yes-playlist', '--playlist-items', String(playlistItem)] : ['--no-playlist']),
    '--no-check-certificates',
    ...authArgs(browser),
    '--', url
  ], { windowsHide: true, detached: process.platform !== 'win32' });
}

let extractorList = null;
/** Names of the sites yt-dlp has a dedicated extractor for (asked once, then kept) */
async function listSites() {
  if (!extractorList) {
    extractorList = ytDlpWrap.execPromise(['--list-extractors']).then((out) => {
      const names = new Map();
      for (const line of out.split('\n')) {
        const broken = /CURRENTLY BROKEN/i.test(line);
        // "youtube:playlist" and "youtube:tab" are parts of one site
        const name = line.replace(/\(CURRENTLY BROKEN\)/i, '').trim().split(':')[0];
        if (!name || name === 'generic') continue;
        if (!names.has(name) || !broken) names.set(name, broken);
      }
      return [...names].map(([name, broken]) => ({ name, broken }));
    }).catch((err) => { extractorList = null; throw err; });
  }
  return extractorList;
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
  analyze,
  formatMetadata,
  download,
  downloadText,
  getVersion,
  listSites,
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
