'use strict';

// 'original' keeps the file exactly as the site serves it (no re-encode, no container change)
// 'compat' is an H.264/AAC MP4 re-encoded for old phones, TVs and players
const ALLOWED_VIDEO_FORMATS = ['mp4', 'webm', 'mkv', 'mov', 'avi', '3gp', 'compat', 'original'];
const ALLOWED_AUDIO_FORMATS = ['mp3', 'm4a', 'aac', 'ogg', 'opus', 'wav', 'flac', 'original'];

/** Hosts on this computer or the local network (matched on the literal host name; no DNS lookup) */
function isPrivateHost(hostname) {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (/^(127|10|0)\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  return h === '::1' || h === '::' || /^f[cd][0-9a-f]{2}:|^fe80:/.test(h) || h.startsWith('::ffff:');
}

/**
 * Validate a media page URL. Any public http(s) site is accepted: yt-dlp decides whether it
 * can extract something. Addresses on the local network are only reachable for the person
 * sitting at this computer, so the app can't be used to probe someone's LAN from another device.
 */
function validateUrl(url, { allowPrivate = false } = {}) {
  if (!url || typeof url !== 'string') return { valid: false, error: 'A link is required.' };
  const trimmed = url.trim();
  if (trimmed.length > 4000) return { valid: false, error: 'That link is too long.' };

  // Reject URLs with control characters (prevents edge case injections)
  if (/[\x00-\x1F\x7F]/.test(trimmed)) {
    return { valid: false, error: 'The link contains invalid characters.' };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'That does not look like a link.' };
  }

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    return { valid: false, error: 'Only http and https links are supported.' };
  }
  if (!parsed.hostname) return { valid: false, error: 'That does not look like a link.' };
  if (!allowPrivate && isPrivateHost(parsed.hostname)) {
    return { valid: false, error: 'Local network addresses can only be used on the computer running the app.' };
  }

  // The normalized form, so a leading "-" can never be read as a yt-dlp option
  return { valid: true, url: parsed.href };
}

/**
 * Validate format selection
 */
function validateFormat(format, fileType) {
  if (fileType === 'text') {
    // Subtitles with timings (.srt) or a plain-text transcript (.txt)
    return ['srt', 'txt'].includes(format) ? { valid: true } : { valid: false, error: 'Unsupported text format.' };
  }
  if (fileType === 'file') {
    // A plain file keeps its own extension
    return /^[a-z0-9]{1,8}$/.test(format) ? { valid: true } : { valid: false, error: 'Unsupported file type.' };
  }
  if (fileType === 'audio') {
    if (!ALLOWED_AUDIO_FORMATS.includes(format)) {
      return { valid: false, error: `Unsupported audio format. Allowed: ${ALLOWED_AUDIO_FORMATS.join(', ')}` };
    }
  } else {
    if (!ALLOWED_VIDEO_FORMATS.includes(format)) {
      return { valid: false, error: `Unsupported video format. Allowed: ${ALLOWED_VIDEO_FORMATS.join(', ')}` };
    }
  }
  return { valid: true };
}

/**
 * Express middleware for URL validation
 */
function urlValidationMiddleware(req, res, next) {
  const url = req.body?.url || req.query?.url;
  const result = validateUrl(url, { allowPrivate: isLocalRequest(req) });

  if (!result.valid) {
    return res.status(400).json({ success: false, error: result.error });
  }

  req.validatedUrl = result.url;
  next();
}

// 'best', 'original', a height cap such as 'h1080', or one yt-dlp format id such as '137',
// 'hls-1080p' or 'dash-video=2500000'. Never the selector syntax (+ / [ ] ,).
const QUALITY_RE = /^[A-Za-z0-9][\w.=:@-]{0,79}$/;
const BROWSERS = ['none', 'chrome', 'safari', 'firefox', 'edge', 'brave', 'chromium', 'opera', 'vivaldi'];

function cleanBrowser(browser) {
  return BROWSERS.includes(browser) ? browser : 'none';
}

function isLocalRequest(req) {
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
}

/**
 * Block other websites from using this API through the user's browser (e.g. a page that
 * silently posts to http://localhost:3000/api/system/reset).
 */
function sameOriginOnly(allowedOrigins) {
  return (req, res, next) => {
    const origin = req.get('origin');
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('sec-fetch-site') !== 'cross-site') return next();
    if (!origin && req.get('sec-fetch-site') !== 'cross-site') return next(); // curl, scripts
    let host = null;
    try { host = new URL(origin).host; } catch { /* "null" or missing */ }
    if (allowedOrigins.includes(origin) || (host && host === req.get('host'))) return next();
    return res.status(403).json({ success: false, error: 'Cross-site requests are not allowed.' });
  };
}

module.exports = { isPrivateHost, QUALITY_RE, cleanBrowser, isLocalRequest, sameOriginOnly, validateUrl, validateFormat, urlValidationMiddleware };
