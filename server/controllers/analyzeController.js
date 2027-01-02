'use strict';

const ytdlp = require('../services/ytdlpService');
const files = require('../services/fileService');
const { cleanBrowser } = require('../middlewares/validator');

// Re-analyzing the same link (tab switch, retry, "show the whole playlist" and back) is instant.
// Media URLs inside the metadata expire, but only titles/format lists are served from here.
const CACHE_TTL = 10 * 60 * 1000;
const CACHE_MAX = 60;
const cache = new Map();    // key → { at, body }
const inFlight = new Map(); // key → Promise, so a double click shares one yt-dlp run

function cached(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL) { cache.delete(key); return null; }
  return hit.body;
}

function remember(key, body) {
  cache.set(key, { at: Date.now(), body });
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}

/** Images, GIFs, PDFs, archives... or every such thing an ordinary web page holds */
async function asFiles(url) {
  const found = await files.inspect(url);
  if (!found) return null;
  return { success: true, type: 'files', title: found.title, items: found.items, count: found.items.length };
}

async function run(url, wholeList, browser) {
  // Both looks start together: a quick check of what the link serves, and the media extractor.
  // An image, PDF, archive... is answered at once; pages and streams wait for the extractor.
  const media = ytdlp.analyze(url, browser, wholeList);
  media.catch(() => {}); // handled below, or deliberately ignored when the link is a plain file
  const plain = await files.peek(url);
  if (plain) return { success: true, type: 'files', title: plain.title, items: plain.items, count: plain.items.length };

  let result;
  try {
    result = await media;
  } catch (err) {
    if (!err.noMedia) throw err;
    const fallback = await asFiles(url).catch(() => null);
    if (fallback) return fallback;
    throw err;
  }
  if (result.type === 'playlist') {
    if (result.items.length === 0) {
      const err = new Error('Nothing downloadable was found at this link.');
      err.status = 404;
      throw err;
    }
    return { success: true, type: 'playlist', title: result.title, items: result.items, count: result.items.length };
  }
  return { success: true, type: 'video', data: result.data };
}

async function analyze(req, res) {
  const url = req.validatedUrl;
  const wholeList = req.body?.isPlaylist === true || req.body?.isPlaylist === 'true';
  const browser = cleanBrowser(req.body?.browser);
  const key = `${wholeList ? 'L' : 'V'}|${browser}|${url}`;

  try {
    const hit = cached(key);
    if (hit) return res.json(hit);

    let job = inFlight.get(key);
    if (!job) {
      job = run(url, wholeList, browser).finally(() => inFlight.delete(key));
      inFlight.set(key, job);
    }
    const body = await job;
    remember(key, body);
    return res.json(body);
  } catch (err) {
    console.error('[Analyze] Error:', err.message);
    return res.status(err.status || 500).json({ success: false, error: err.message });
  }
}

module.exports = { analyze };
