'use strict';

// Plain files: images, GIFs, PDFs, archives, documents... anything a link serves as-is.
// yt-dlp only understands media pages, so these are inspected and fetched directly.

const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { EventEmitter } = require('events');
const { validateUrl, isPrivateHost } = require('../middlewares/validator');
const { DOWNLOAD_DIR } = require('./ytdlpService');

// Some sites refuse one kind of client and accept the other, so both are tried
const AGENTS = ['Mozilla/5.0', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'];
const MAX_ITEMS = 200;
const MAX_HTML = 3 * 1024 * 1024;

const MIME_EXT = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif',
  'image/svg+xml': 'svg', 'image/bmp': 'bmp', 'image/tiff': 'tiff', 'image/x-icon': 'ico', 'image/heic': 'heic',
  'application/pdf': 'pdf', 'application/zip': 'zip', 'application/x-7z-compressed': '7z', 'application/gzip': 'gz',
  'application/x-rar-compressed': 'rar', 'application/vnd.rar': 'rar', 'application/x-tar': 'tar',
  'application/json': 'json', 'application/xml': 'xml', 'text/plain': 'txt', 'text/csv': 'csv', 'text/markdown': 'md',
  'application/epub+zip': 'epub', 'application/msword': 'doc', 'application/rtf': 'rtf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/vnd.ms-excel': 'xls', 'application/vnd.ms-powerpoint': 'ppt',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/x-matroska': 'mkv',
  'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/flac': 'flac', 'audio/aac': 'aac',
  'font/woff2': 'woff2', 'font/ttf': 'ttf', 'application/x-apple-diskimage': 'dmg', 'application/vnd.android.package-archive': 'apk'
};

const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'webp', 'avif', 'svg', 'bmp', 'tiff', 'ico', 'heic'];
// Links with these endings are files, whatever page they sit on
const FILE_EXT = [
  ...IMAGE_EXT, 'gif', 'pdf', 'zip', '7z', 'rar', 'gz', 'tar', 'tgz', 'bz2', 'xz', 'epub', 'mobi',
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'txt', 'csv', 'json', 'xml', 'md',
  'psd', 'ai', 'eps', 'ttf', 'otf', 'woff', 'woff2', 'dmg', 'pkg', 'exe', 'msi', 'apk', 'iso', 'deb', 'rpm',
  'srt', 'vtt', 'ass', 'torrent', 'stl', 'obj', 'glb'
];
const MEDIA_EXT = ['mp4', 'webm', 'mov', 'mkv', 'm4v', 'avi', 'mp3', 'm4a', 'ogg', 'oga', 'opus', 'wav', 'flac', 'aac'];

function extOf(url) {
  try {
    const m = /\.([a-z0-9]{1,8})$/i.exec(new URL(url).pathname);
    return m ? m[1].toLowerCase() : '';
  } catch { return ''; }
}

/** A link that obviously points at a plain (non-video) file */
function looksLikeFile(url) {
  return FILE_EXT.includes(extOf(url));
}

function kindOf(ext) {
  if (ext === 'gif') return 'gif';
  if (IMAGE_EXT.includes(ext)) return 'image';
  if (ext === 'pdf') return 'pdf';
  if (MEDIA_EXT.includes(ext)) return 'media';
  return 'file';
}

function nameOf(url, fallback = 'download') {
  try {
    const last = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() || '');
    return last.replace(/\.[a-z0-9]{1,8}$/i, '') || fallback;
  } catch { return fallback; }
}

/**
 * fetch() that follows redirects itself, so every hop is checked: a public link must not
 * be able to bounce the server onto an address inside the local network.
 */
async function safeFetch(url, { headers = {}, signal, method = 'GET' } = {}) {
  const allowPrivate = isPrivateHost(new URL(url).hostname); // only admitted for the local user
  let current = url;
  for (let hop = 0; hop < 6; hop++) {
    let res;
    for (const agent of AGENTS) {
      res = await fetch(current, {
        method, signal, redirect: 'manual',
        headers: { 'User-Agent': agent, Accept: '*/*', 'Accept-Language': 'en-US,en;q=0.8', ...headers }
      });
      if (![401, 403, 406].includes(res.status)) break;
      if (agent !== AGENTS[AGENTS.length - 1]) await res.body?.cancel().catch(() => {});
    }
    if (res.status < 300 || res.status >= 400 || !res.headers.get('location')) return { res, url: current };
    const next = new URL(res.headers.get('location'), current).href;
    await res.body?.cancel().catch(() => {});
    const ok = validateUrl(next, { allowPrivate });
    if (!ok.valid) throw new Error('The link redirects somewhere that is not allowed.');
    current = ok.url;
  }
  throw new Error('The link redirects too many times.');
}

function describe(res, url) {
  const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const disposition = res.headers.get('content-disposition') || '';
  const named = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
  let filename = '';
  if (named) { try { filename = decodeURIComponent(named[1]); } catch { filename = named[1]; } }
  const ext = (/\.([a-z0-9]{1,8})$/i.exec(filename)?.[1] || MIME_EXT[type] || extOf(url) || 'bin').toLowerCase();
  const range = /\/(\d+)$/.exec(res.headers.get('content-range') || '');
  const size = range ? Number(range[1]) : Number(res.headers.get('content-length')) || 0;
  return { type, ext, size, filename: filename.replace(/\.[a-z0-9]{1,8}$/i, '') };
}

const attr = (tag, name) => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)?.slice(1).find(v => v !== undefined) || '';
const decode = s => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

/** Find the downloadable things a web page links to or shows */
function scrape(html, pageUrl) {
  const found = new Map(); // url → item
  const add = (raw, title = '', picture = false) => {
    if (!raw || found.size >= MAX_ITEMS) return;
    let url;
    try { url = new URL(decode(raw.trim()), pageUrl); } catch { return; }
    if (!['http:', 'https:'].includes(url.protocol)) return;
    url.hash = '';
    const ext = extOf(url.href);
    if (found.has(url.href)) return;
    // Only endings that really are file types count ("/ebooks/11.epub3.images" is not one)
    const known = FILE_EXT.includes(ext) || MEDIA_EXT.includes(ext) ? ext : '';
    found.set(url.href, { url: url.href, ext: known, picture, title: decode(title).trim().slice(0, 200) });
  };

  // The page's own headline image / media
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const key = (attr(m[0], 'property') || attr(m[0], 'name')).toLowerCase();
    if (/^(og:image(:secure_url|:url)?|og:video(:secure_url|:url)?|og:audio|twitter:image(:src)?)$/.test(key)) add(attr(m[0], 'content'), '', /image/.test(key));
  }
  // Links to files
  for (const m of html.matchAll(/<a\b[^>]*>/gi)) {
    const href = attr(m[0], 'href');
    const ext = extOf((() => { try { return new URL(decode(href), pageUrl).href; } catch { return ''; } })());
    if (FILE_EXT.includes(ext) || MEDIA_EXT.includes(ext) || /\bdownload\b/i.test(m[0])) add(href, attr(m[0], 'download') || attr(m[0], 'title'));
  }
  // Pictures: the largest candidate of a srcset, else the plain source
  for (const m of html.matchAll(/<(?:img|source)\b[^>]*>/gi)) {
    const set = attr(m[0], 'srcset') || attr(m[0], 'data-srcset');
    const biggest = set.split(',').map(s => s.trim().split(/\s+/)).filter(p => p[0])
      .sort((a, b) => (parseFloat(b[1]) || 0) - (parseFloat(a[1]) || 0))[0]?.[0];
    const src = biggest || attr(m[0], 'data-src') || attr(m[0], 'data-original') || attr(m[0], 'src');
    if (src && !src.startsWith('data:')) add(src, attr(m[0], 'alt'), /^<img/i.test(m[0]));
  }
  for (const m of html.matchAll(/<(?:video|audio|embed|object)\b[^>]*>/gi)) add(attr(m[0], 'src') || attr(m[0], 'data'));

  return [...found.values()]
    // Tracking pixels and interface sprites are not what anyone came for
    .filter(it => !/(pixel|spacer|blank|sprite|tracking|beacon|1x1)\b/i.test(it.url))
    .map((it, i) => {
      const ext = it.ext || 'file'; // 'file': the real type is read from the reply when downloading
      const kind = it.ext ? kindOf(it.ext) : (it.picture ? 'image' : 'file');
      return {
        id: String(i + 1),
        url: it.url,
        title: it.title || nameOf(it.url, `file-${i + 1}`),
        ext,
        kind,
        size: 0,
        thumbnail: ['image', 'gif'].includes(kind) ? it.url : ''
      };
    });
}

/**
 * A quick look at what a link serves. Resolves to the file (as a one-item list) when it is
 * a plain file, or null when it is a web page or a video/audio stream (yt-dlp's business).
 */
async function peek(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const { res, url: finalUrl } = await safeFetch(url, { signal: ctrl.signal, headers: { Range: 'bytes=0-0' } });
    await res.body?.cancel().catch(() => {});
    if (!res.ok) return null;
    const info = describe(res, finalUrl);
    if (!info.type || /^(text\/html|application\/xhtml|video\/|audio\/)|mpegurl|dash\+xml/.test(info.type)) return null;
    if (info.type === 'application/octet-stream' && MEDIA_EXT.includes(info.ext)) return null;
    return oneFile(info, finalUrl);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function oneFile(info, finalUrl) {
  const kind = kindOf(info.ext);
  const title = info.filename || nameOf(finalUrl);
  return {
    title,
    items: [{ id: '1', url: finalUrl, title, ext: info.ext, kind, size: info.size, thumbnail: ['image', 'gif'].includes(kind) ? finalUrl : '' }]
  };
}

/**
 * Look at a link as a plain file or an ordinary web page.
 * Returns { title, items } or null when there is nothing to download.
 */
async function inspect(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    // One byte is enough to learn the type and the full size
    let { res, url: finalUrl } = await safeFetch(url, { signal: ctrl.signal, headers: { Range: 'bytes=0-0' } });
    if (res.status === 416 || res.status === 400) {
      await res.body?.cancel().catch(() => {});
      ({ res, url: finalUrl } = await safeFetch(url, { signal: ctrl.signal }));
    }
    if (!res.ok) throw new Error(`The site answered with an error (${res.status}).`);
    const info = describe(res, finalUrl);

    if (!/^(text\/html|application\/xhtml)/.test(info.type)) {
      await res.body?.cancel().catch(() => {});
      return oneFile(info, finalUrl);
    }

    // A web page: the ranged request returned one byte, so read it properly
    if (res.status === 206) {
      await res.body?.cancel().catch(() => {});
      ({ res, url: finalUrl } = await safeFetch(url, { signal: ctrl.signal }));
    }
    let html = '';
    const decoder = new TextDecoder();
    for await (const chunk of res.body) {
      html += decoder.decode(chunk, { stream: true });
      if (html.length > MAX_HTML) break;
    }
    const title = decode(/<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1] || '').replace(/\s+/g, ' ').trim() || new URL(finalUrl).hostname;
    // The page itself can always be kept, followed by everything found on it
    const page = { id: 'page', url: finalUrl, title, ext: 'html', kind: 'page', size: 0, thumbnail: '' };
    return { title, items: [page, ...scrape(html, finalUrl)] };
  } finally {
    clearTimeout(timer);
  }
}

const perSecond = n => {
  const units = ['B', 'KiB', 'MiB', 'GiB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 2 : 0)}${units[i]}/s`;
};
const clock = s => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/**
 * Download one file. Same contract as ytdlpService.download: an EventEmitter with .kill(),
 * events progress / complete({ filePath, size }) / error(err). A killed download keeps its
 * ".part" file, so resuming continues where it stopped.
 */
function download({ id, url, outputName, ext, downloadPath }) {
  const emitter = new EventEmitter();
  const dir = downloadPath ? path.resolve(downloadPath) : DOWNLOAD_DIR;
  const ctrl = new AbortController();
  let killed = false;
  emitter.kill = () => { killed = true; ctrl.abort(); };

  (async () => {
    fs.mkdirSync(dir, { recursive: true });
    const base = path.join(dir, outputName || id);
    // The name of the unfinished file must not depend on the (not yet known) real type
    const part = `${base}.part`;
    const have = fs.statSync(part, { throwIfNoEntry: false })?.size || 0;

    let { res, url: finalUrl } = await safeFetch(url, { signal: ctrl.signal, headers: have ? { Range: `bytes=${have}-` } : {} });
    if (res.status === 416) { // the part on disk is stale: start over
      await res.body?.cancel().catch(() => {});
      fs.rmSync(part, { force: true });
      ({ res, url: finalUrl } = await safeFetch(url, { signal: ctrl.signal }));
    }
    if (!res.ok) throw new Error(`The site answered with an error (${res.status}).`);

    const resumed = res.status === 206 && have > 0;
    const info = describe(res, finalUrl);
    const realExt = /^[a-z0-9]{1,8}$/.test(ext || '') && ext !== 'file' && ext !== 'bin' ? ext : info.ext;
    const total = resumed ? info.size : Number(res.headers.get('content-length')) || 0;
    let done = resumed ? have : 0;

    const out = fs.createWriteStream(part, { flags: resumed ? 'a' : 'w' });
    let mark = Date.now();
    let markBytes = done;
    let speed = 0;
    const body = Readable.fromWeb(res.body);
    body.on('data', (chunk) => {
      done += chunk.length;
      const now = Date.now();
      if (now - mark >= 500) {
        speed = ((done - markBytes) / (now - mark)) * 1000;
        mark = now;
        markBytes = done;
      }
      emitter.emit('progress', {
        type: 'progress',
        percent: total ? Math.min(100, (done / total) * 100) : 0,
        speed: speed ? perSecond(speed) : '',
        eta: total && speed ? clock((total - done) / speed) : '',
        totalSize: ''
      });
    });
    await new Promise((resolve, reject) => {
      body.on('error', reject);
      out.on('error', reject);
      out.on('finish', resolve);
      body.pipe(out);
    });
    if (total && done < total) throw new Error('The connection closed before the file was complete.');

    const filePath = `${base}.${realExt}`;
    fs.renameSync(part, filePath);
    emitter.emit('complete', { filePath, size: fs.statSync(filePath).size });
  })().catch((err) => {
    if (killed) return;
    setImmediate(() => emitter.emit('error', new Error(
      err.name === 'AbortError' ? 'The download was interrupted.'
        : err.cause?.code === 'ENOTFOUND' ? 'The site could not be found.'
          : err.message || 'The file could not be downloaded.'
    )));
  });

  return emitter;
}

module.exports = { inspect, peek, download, looksLikeFile, kindOf };
