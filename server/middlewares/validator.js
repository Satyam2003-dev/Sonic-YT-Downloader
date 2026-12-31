'use strict';

const ALLOWED_DOMAINS = [
  'youtube.com',
  'youtu.be',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com'
];

const ALLOWED_VIDEO_FORMATS = ['mp4', 'webm', 'mkv'];
const ALLOWED_AUDIO_FORMATS = ['mp3', 'm4a', 'aac', 'opus', 'wav', 'flac'];

/**
 * Validate and sanitize a YouTube URL
 */
function validateUrl(url) {
  if (!url || typeof url !== 'string') return { valid: false, error: 'URL is required.' };

  // Reject URLs with control characters (prevents edge case injections)
  if (/[\x00-\x1F\x7F]/.test(url)) {
    return { valid: false, error: 'URL contains invalid characters.' };
  }

  let parsed;
  try {
    parsed = new URL(url.trim());
  } catch {
    return { valid: false, error: 'Invalid URL format.' };
  }

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    return { valid: false, error: 'Only HTTP/HTTPS URLs are allowed.' };
  }

  const isYouTube = ALLOWED_DOMAINS.some(d => parsed.hostname === d || parsed.hostname.endsWith(`.${d}`));

  if (!isYouTube) {
    return { valid: false, error: 'Only YouTube URLs are supported.' };
  }

  return { valid: true, url: url.trim() };
}

/**
 * Validate format selection
 */
function validateFormat(format, fileType) {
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
  const result = validateUrl(url);

  if (!result.valid) {
    return res.status(400).json({ success: false, error: result.error });
  }

  req.validatedUrl = result.url;
  next();
}

// 'best', a height cap such as 'h1080', or a yt-dlp format id such as '137' or '251-drc'
const QUALITY_RE = /^[A-Za-z0-9_-]{1,32}$/;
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

module.exports = { QUALITY_RE, cleanBrowser, isLocalRequest, sameOriginOnly, validateUrl, validateFormat, urlValidationMiddleware };
