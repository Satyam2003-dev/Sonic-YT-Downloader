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

  const hostname = parsed.hostname.replace(/^www\./, '');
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

module.exports = { validateUrl, validateFormat, urlValidationMiddleware };
