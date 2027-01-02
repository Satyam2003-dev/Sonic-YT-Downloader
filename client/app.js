/* Sonic Downloader — client */

'use strict';

const API = {
  ANALYZE:  '/api/analyze',
  DOWNLOAD: '/api/download',
  QUEUE:    '/api/download/queue',
  STATS:    '/api/stats',
  SYSTEM:   '/api/system'
};

const AUDIO_OPTIONS = [
  // bps = bytes per second, for the size estimate
  { ext: 'original', bitrate: '', name: 'Original audio', desc: 'Untouched source, no re-encode', bps: 0 },
  { ext: 'mp3',  bitrate: '320', name: '320 kbps MP3', desc: 'Best MP3 quality',            bps: 40000 },
  { ext: 'mp3',  bitrate: '256', name: '256 kbps MP3', desc: 'High quality',                bps: 32000 },
  { ext: 'mp3',  bitrate: '192', name: '192 kbps MP3', desc: 'Standard quality',            bps: 24000 },
  { ext: 'mp3',  bitrate: '128', name: '128 kbps MP3', desc: 'Small file',                  bps: 16000 },
  { ext: 'm4a',  bitrate: '256', name: 'M4A (AAC)',    desc: 'Great on Apple devices',      bps: 32000 },
  { ext: 'opus', bitrate: '160', name: 'Opus',         desc: 'Best quality for its size',   bps: 20000 },
  { ext: 'flac', bitrate: '',    name: 'FLAC',         desc: 'Lossless, large file',        bps: 90000 },
  { ext: 'aac',  bitrate: '256', name: 'AAC',          desc: 'Plain .aac file',             bps: 32000 },
  { ext: 'ogg',  bitrate: '192', name: 'OGG (Vorbis)', desc: 'Open format, games and Linux', bps: 24000 },
  { ext: 'wav',  bitrate: '',    name: 'WAV',          desc: 'Uncompressed, very large',    bps: 192000 }
];

// ─── Helpers ────────────────────────────────────────────────────────────────
const $ = id => document.getElementById(id);
const qsa = (sel, root = document) => [...root.querySelectorAll(sel)];
const icon = name => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;

/** Titles come from other websites: never put them into innerHTML unescaped */
function esc(text) {
  return String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** This page is open on the computer that runs the server */
const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${parseFloat((bytes / 1024 ** i).toFixed(i > 1 ? 1 : 0))} ${units[i]}`;
}

function formatDuration(seconds) {
  if (!seconds) return '0:00';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = String(Math.floor(seconds % 60)).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

function formatDate(unixSeconds) {
  if (!unixSeconds) return '—';
  return new Date(unixSeconds * 1000).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function formatViews(n) {
  if (!n) return '—';
  return new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
}

async function apiFetch(url, { method = 'GET', body } = {}) {
  try {
    const res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined
    });
    return await res.json().catch(() => ({ success: false, error: `The server sent an unexpected reply (${res.status}).` }));
  } catch {
    return { success: false, error: 'Cannot reach the server. Is the app still running?' };
  }
}

function debounce(fn, delay) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

// Video containers offered under "Save as"
const VIDEO_FORMATS = [
  ['mp4',    'MP4',                 'Plays almost everywhere. No quality loss.'],
  ['mkv',    'MKV',                 'Always the best streams, any codec. No quality loss.'],
  ['webm',   'WebM',                'Open web format, where the site offers it. No quality loss.'],
  ['mov',    'MOV',                 'For Apple editing apps. No quality loss.'],
  ['compat', 'MP4 for old devices', 'H.264 + AAC, up to 720p. Re-encoded, takes longer.'],
  ['avi',    'AVI',                 'For very old players only. Re-encoded, takes longer.'],
  ['3gp',    '3GP',                 'For very old phones. Small picture, re-encoded.']
];
const FORMAT_LABEL = { compat: 'MP4 · old devices', original: 'Original' };

/** "1:30", "1:02:03" or "90" → seconds; '' → 0; anything else → NaN */
function parseTime(text) {
  const t = String(text).trim();
  if (!t) return 0;
  if (!/^\d+(:\d{1,2}){0,2}(\.\d+)?$/.test(t)) return NaN;
  return t.split(':').reduce((total, part) => total * 60 + parseFloat(part), 0);
}

function languageName(code) {
  try { return new Intl.DisplayNames(undefined, { type: 'language' }).of(code.replace(/-orig$/, '')) || code; } catch { return code; }
}

const KIND_ICON = { image: 'image', gif: 'gif_box', pdf: 'picture_as_pdf', page: 'public', media: 'movie', file: 'draft' };
const KIND_LABEL = { image: 'Images', gif: 'GIFs', pdf: 'PDFs', page: 'Web page', media: 'Media', file: 'Files' };
const ARCHIVES = ['zip', '7z', 'rar', 'gz', 'tar', 'tgz', 'bz2', 'xz'];

/** Show the icon of the media type when a thumbnail fails to load */
function thumb(item) {
  const fallback = item.kind ? (ARCHIVES.includes(item.ext) ? 'folder_zip' : KIND_ICON[item.kind] || 'draft')
    : item.file_type === 'file' ? 'draft' : item.file_type === 'text' ? 'notes' : item.file_type === 'audio' ? 'music_note' : 'movie';
  return `<div class="thumb">${icon(fallback)}${item.thumbnail ? `<img src="${esc(item.thumbnail)}" alt="" loading="lazy">` : ''}</div>`;
}
document.addEventListener('error', (e) => {
  if (e.target.matches?.('.thumb img')) e.target.remove();
}, true);

// ─── Saved preferences ──────────────────────────────────────────────────────
const Prefs = {
  get(key, fallback) { return localStorage.getItem(`pref_${key}`) || fallback; },
  set(key, value) { localStorage.setItem(`pref_${key}`, value); },
  get browser() { return this.get('cookies_browser', 'none'); },
  get type() { return this.get('default_type', 'video'); },
  get bitrate() { return this.get('audio_bitrate', '320'); },
  get video() { return this.get('video_default', 'compatible'); },
  /** The container for converted video ('compatible' is the stored name of plain MP4) */
  get container() { return ['compatible', 'original'].includes(this.video) ? 'mp4' : this.video; },
  get folder() { return this.get('folder', ''); }
};

// ─── Heading text helper ────────────────────────────────────────────────────
const Ice = {
  /** Keep headings clean and readable with native SF Pro rendering */
  letters(el) {
    el.textContent = el.textContent.trim();
  },
  /** Escape dynamic media titles cleanly */
  words(text) {
    return esc(text);
  }
};

// ─── Toasts ─────────────────────────────────────────────────────────────────
const Toast = {
  show(message, type = 'success', duration = 4000) {
    const icons = { success: 'check_circle', warning: 'warning', error: 'error', info: 'info' };
    const box = $('toastContainer');
    const el = document.createElement('div');
    el.className = `toast-item ${type}`;
    el.innerHTML = `${icon(icons[type])}<span>${esc(message)}</span>`;
    box.appendChild(el);
    while (box.children.length > 4) box.firstChild.remove();
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => el.remove(), 300);
    }, duration);
  },
  success(msg) { this.show(msg, 'success'); },
  warning(msg) { this.show(msg, 'warning', 5000); },
  error(msg) { this.show(msg || 'Something went wrong.', 'error', 7000); },
  info(msg) { this.show(msg, 'info'); }
};

// ─── Dialog ─────────────────────────────────────────────────────────────────
const UIModal = {
  /**
   * Ask for confirmation. Resolves to false, or to { checked } when confirmed.
   * `checkbox` adds an option; `typeToConfirm` requires a word to be typed first.
   */
  confirm({ title, message, icon: iconName = 'warning', confirmText = 'OK', cancelText = 'Cancel', checkbox = '', typeToConfirm = '' }) {
    return new Promise((resolve) => {
      const modal = $('modal');
      const ok = $('modalConfirm');
      const cancel = $('modalCancel');
      const input = $('modalInput');
      const check = $('modalCheck');
      const before = document.activeElement;

      $('modalTitle').textContent = title;
      $('modalBody').textContent = message;
      $('modalIcon').textContent = iconName;
      ok.textContent = confirmText;
      cancel.textContent = cancelText;
      $('modalCheckRow').hidden = !checkbox;
      $('modalCheckLabel').textContent = checkbox;
      check.checked = false;
      input.hidden = !typeToConfirm;
      input.value = '';
      input.placeholder = `Type ${typeToConfirm} to confirm`;
      ok.disabled = !!typeToConfirm;

      const close = (result) => {
        modal.classList.remove('active');
        ok.onclick = cancel.onclick = modal.onclick = modal.onkeydown = input.oninput = null;
        before?.focus?.();
        resolve(result);
      };
      input.oninput = () => { ok.disabled = input.value.trim() !== typeToConfirm; };
      ok.onclick = () => close({ checked: check.checked });
      cancel.onclick = () => close(false);
      modal.onclick = (e) => { if (e.target === modal) close(false); };
      modal.onkeydown = (e) => {
        if (e.key === 'Escape') close(false);
        if (e.key === 'Enter' && e.target === input && !ok.disabled) ok.click();
        if (e.key === 'Tab') { // keep focus inside the dialog
          const items = qsa('button, input', modal).filter(x => !x.disabled && x.offsetParent);
          const edge = e.shiftKey ? items[0] : items[items.length - 1];
          if (document.activeElement === edge) {
            e.preventDefault();
            (e.shiftKey ? items[items.length - 1] : items[0]).focus();
          }
        }
      };
      modal.classList.add('active');
      (typeToConfirm ? input : cancel).focus();
    });
  }
};

// ─── Navigation ─────────────────────────────────────────────────────────────
const Nav = {
  currentSection: 'downloader',

  init() {
    qsa('[data-section]').forEach(btn => btn.addEventListener('click', () => this.navigate(btn.dataset.section)));
  },

  navigate(section) {
    if (this.currentSection === section) return;
    this.currentSection = section;
    qsa('[data-section]').forEach(el => {
      el.classList.toggle('active', el.dataset.section === section);
      if (el.dataset.section === section) el.setAttribute('aria-current', 'page');
      else el.removeAttribute('aria-current');
    });
    qsa('.section').forEach(el => el.classList.toggle('active', el.id === `section-${section}`));
    window.scrollTo(0, 0);
    if (section !== 'downloader') $('metaVideoEmbed').pause();
    if (section === 'queue') QueueUI.load();
    if (section === 'about') About.load();
  }
};

// ─── Appearance & accent color (theme.js applies saved choices before first paint) ──
const Theme = {
  MODES: [['auto', 'Automatic', 'contrast'], ['dark', 'Dark', 'dark_mode'], ['light', 'Light', 'light_mode']],
  ACCENTS: [
    // The seven colours of the rainbow, in order. (Some keys are older than their names.)
    ['red',           'Red',    '#ef4444'],
    ['golden-gate',   'Orange', '#f2672e'],
    ['solar-yellow',  'Yellow', '#eab308'],
    ['sierra-pine',   'Green',  '#22a447'],
    ['pacific-blue',  'Blue',   '#0a84ff'],
    ['indigo',        'Indigo', '#4f46e5'],
    ['sonoma-violet', 'Violet', '#9333ea']
  ],

  init() {
    const box = $('modePicker');
    box.innerHTML = this.MODES.map(([key, label, ic]) =>
      `<button type="button" class="swatch" value="${key}">${icon(ic)}<span>${label}</span></button>`).join('');
    box.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (btn) this.set(btn.value);
    });

    const accentBox = $('accentPicker');
    if (accentBox) {
      accentBox.innerHTML = this.ACCENTS.map(([key, label, color]) =>
        `<button type="button" class="accent-chip" data-accent-choice="${key}" title="${label}" aria-label="${label}" style="--chip:${color}">
          <span class="accent-dot"></span>
          <span class="accent-label">${label}</span>
        </button>`).join('');
      accentBox.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-accent-choice]');
        if (btn) this.setAccent(btn.dataset.accentChoice);
      });
    }

    const sideBox = $('sidebarAccentPicker');
    if (sideBox) {
      sideBox.innerHTML = this.ACCENTS.map(([key, label, color]) =>
        `<button type="button" class="accent-mini" data-accent-choice="${key}" title="${label}" aria-label="Theme color: ${label}" style="--chip:${color}"></button>`).join('');
      sideBox.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-accent-choice]');
        if (btn) this.setAccent(btn.dataset.accentChoice);
      });
    }

    $('modeBtn').addEventListener('click', () => this.set(this.current === 'dark' ? 'light' : 'dark'));
    document.addEventListener('modechange', () => this.show());
    this.show();
  },

  get current() { return document.documentElement.dataset.mode; },
  get accent() { return document.documentElement.dataset.accent || 'golden-gate'; },

  set(mode) {
    localStorage.setItem('sonic_mode', mode);
    window.applyMode();
  },

  setAccent(accent) {
    localStorage.setItem('sonic_accent', accent);
    window.applyMode();
  },

  show() {
    const saved = localStorage.getItem('sonic_mode') || 'auto';
    qsa('#modePicker button').forEach(b => b.setAttribute('aria-pressed', b.value === saved));
    qsa('[data-accent-choice]').forEach(b => b.setAttribute('aria-pressed', b.dataset.accentChoice === this.accent));
    const next = this.current === 'dark' ? 'light' : 'dark';
    $('modeBtn').innerHTML = `${icon(`${next}_mode`)}<span>${next === 'dark' ? 'Dark' : 'Light'} mode</span>`;
    $('modeBtn').setAttribute('aria-label', `Switch to ${next} mode`);
    this.updateFavicon();
  },

  updateFavicon() {
    const fav = $('favicon');
    if (!fav) return;
    const map = {
      'golden-gate':   ['#ff7e5f', '#d64527', '#fff'],
      'pacific-blue':  ['#38a0ff', '#0055b3', '#fff'],
      'sierra-pine':   ['#3ad268', '#1a6e30', '#fff'],
      'sonoma-violet': ['#9f67ff', '#5b21b6', '#fff'],
      'red':           ['#f87171', '#b91c1c', '#fff'],
      'indigo':        ['#818cf8', '#3730a3', '#fff'],
      'solar-yellow':  ['#facc15', '#ca8a04', '#1c1917']
    };
    const [c1, c2, stroke] = map[this.accent] || map['golden-gate'];
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='${c1}'/><stop offset='1' stop-color='${c2}'/></linearGradient></defs><rect width='32' height='32' rx='8' fill='url(%23g)'/><path d='M16 7v12m-5.5-5.5L16 19l5.5-5.5M9 24h14' fill='none' stroke='${stroke}' stroke-width='2.8' stroke-linecap='round' stroke-linejoin='round'/></svg>`;
    fav.href = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  }
};

// ─── Live updates ───────────────────────────────────────────────────────────
const SocketClient = {
  init() {
    if (typeof io === 'undefined') return this._status('disconnected', 'Offline');
    const socket = io({ transports: ['websocket', 'polling'] }); // skip the slow long-polling handshake
    let wasOffline = false;

    socket.on('connect', () => {
      this._status('connected', 'Ready');
      if (wasOffline) Toast.success('Connected again.');
      wasOffline = false;
      QueueUI.refresh(); // catch up on anything missed
    });
    const offline = () => {
      this._status('disconnected', 'Offline');
      if (!wasOffline) Toast.warning('Lost the connection to the server. Reconnecting...');
      wasOffline = true;
    };
    socket.on('disconnect', offline);
    socket.on('connect_error', offline);

    socket.on('download-progress', (data) => {
      QueueUI.updateItemProgress(data);
      LiveBar.update(data);
    });
    socket.on('download-completed', (data) => {
      Toast.success(`Finished: ${data.title}`);
    });
    socket.on('download-failed', (data) => {
      Toast.error(`${data.title}: ${data.error}`);
    });
    ['download-paused', 'download-cancelled'].forEach(ev => socket.on(ev, ({ id }) => LiveBar.remove(id)));
    // A finished or failed item leaves the queue and joins the history
    ['download-completed', 'download-failed', 'download-cancelled'].forEach(ev => socket.on(ev, () => {
      if (Nav.currentSection === 'queue') QueueUI.loadHistory();
    }));
    socket.on('queue-updated', (data) => QueueUI.render(data));
  },

  _status(state, label) {
    qsa('.status-dot').forEach(d => { d.className = `status-dot ${state}`; });
    $('serverStatusLabel').textContent = label;
  }
};

// ─── Downloader ─────────────────────────────────────────────────────────────
/** Tidy whatever was pasted: find the link inside text, add a missing https:// */
function normalizeUrl(text) {
  const found = text.match(/https?:\/\/\S+/i);
  if (found) return found[0];
  const t = text.trim();
  if (/^[\w-]{11}$/.test(t)) return `https://www.youtube.com/watch?v=${t}`;
  return /^[\w.-]+\.\w+\//.test(t) ? `https://${t}` : t;
}

/** A readable name for the site a link points at, shown while typing */
const SITE_NAMES = {
  'youtube.com': 'YouTube', 'youtu.be': 'YouTube', 'instagram.com': 'Instagram', 'tiktok.com': 'TikTok',
  'x.com': 'X', 'twitter.com': 'X', 'facebook.com': 'Facebook', 'fb.watch': 'Facebook', 'bilibili.com': 'Bilibili',
  'b23.tv': 'Bilibili', 'vimeo.com': 'Vimeo', 'twitch.tv': 'Twitch', 'reddit.com': 'Reddit', 'soundcloud.com': 'SoundCloud',
  'dailymotion.com': 'Dailymotion', 'crunchyroll.com': 'Crunchyroll', 'pinterest.com': 'Pinterest', 'linkedin.com': 'LinkedIn',
  'bandcamp.com': 'Bandcamp', 'threads.net': 'Threads', 'threads.com': 'Threads', 'snapchat.com': 'Snapchat', 'rumble.com': 'Rumble',
  'nicovideo.jp': 'Niconico', 'vk.com': 'VK', 'ted.com': 'TED', 'archive.org': 'Internet Archive'
};
function siteName(url) {
  try {
    const host = new URL(url).hostname.replace(/^(www|m|mobile|music|vm|vt|old)\./, '');
    const known = Object.keys(SITE_NAMES).find(d => host === d || host.endsWith(`.${d}`));
    return known ? SITE_NAMES[known] : host;
  } catch { return ''; }
}

const Downloader = {
  meta: null,
  playlist: null,
  type: 'video',
  videoFormat: null,
  audioFormat: null,
  _busy: false,

  init() {
    const input = $('urlInput');
    $('urlForm').addEventListener('submit', (e) => { e.preventDefault(); this.analyze(); });
    const toggleClear = () => {
      $('urlClearBtn').hidden = !input.value;
      const site = siteName(normalizeUrl(input.value));
      $('siteChip').hidden = !site;
      $('siteChip').textContent = site;
    };
    this._syncInput = toggleClear;
    input.addEventListener('input', toggleClear);

    $('urlClearBtn').addEventListener('click', () => {
      input.value = '';
      toggleClear();
      this.clear();
      input.focus();
    });

    $('urlPasteBtn').addEventListener('click', async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (!text.trim()) return Toast.info('The clipboard is empty.');
        input.value = normalizeUrl(text);
        toggleClear();
      } catch {
        input.focus();
        Toast.warning('The browser blocked clipboard access. Paste with Cmd/Ctrl + V instead.');
      }
    });

    // Paste anywhere on the page (outside a text box) to look a link up straight away
    document.addEventListener('paste', (e) => {
      if (e.target.closest?.('input, textarea, select') || document.querySelector('.modal-overlay.active')) return;
      const link = normalizeUrl(e.clipboardData?.getData('text') || '');
      if (!/^https?:\/\//i.test(link)) return;
      e.preventDefault();
      if (Nav.currentSection !== 'downloader') Nav.navigate('downloader');
      input.value = link;
      this.analyze();
    });

    $('tabVideo').addEventListener('click', () => this.setType('video'));
    $('tabAudio').addEventListener('click', () => this.setType('audio'));
    $('tabText').addEventListener('click', () => this.setType('text'));
    $('saveAs').innerHTML = VIDEO_FORMATS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
    $('saveAs').addEventListener('change', () => this.showSaveAs());
    $('downloadBtn').addEventListener('click', () => this.downloadOne());
    $('quickPlayBtn').addEventListener('click', () => this.preview());
    $('openPlaylistBtn').addEventListener('click', () => this.analyze(true));

    $('playlistType').addEventListener('change', () => this.fillPlaylistQuality());
    $('playlistKind').addEventListener('change', () => this.filterKind());
    $('playlistAll').addEventListener('change', (e) => {
      qsa('#playlistItems input').forEach(c => { c.checked = e.target.checked; });
      this.countSelected();
    });
    $('playlistItems').addEventListener('change', () => this.countSelected());
    $('playlistDownloadBtn').addEventListener('click', () => this.downloadPlaylist());
  },

  clear() {
    this.meta = null;
    this.playlist = null;
    VideoPlayer.reset();
    $('analysisPanel').classList.add('hidden');
    $('playlistPanel').classList.add('hidden');
    $('steps').hidden = false;
  },

  async analyze(asPlaylist = false) {
    if (this._busy) return;
    const input = $('urlInput');
    const url = normalizeUrl(input.value);
    if (!url) {
      input.focus();
      return Toast.warning('Paste a link first.');
    }
    input.value = url;
    this._syncInput();

    // The server works out by itself whether the link is one video or a list
    const isPlaylist = asPlaylist;
    const btn = $('analyzeBtn');
    this._busy = true;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span><span>Looking...</span>';
    const nothingShown = !this.meta && !this.playlist;
    if (nothingShown) { $('steps').hidden = true; $('skeleton').hidden = false; }
    try {
      const res = await apiFetch(API.ANALYZE, { method: 'POST', body: { url, isPlaylist, browser: Prefs.browser } });
      if (!res.success) throw new Error(res.error);
      this.clear();
      $('steps').hidden = true;
      if (res.type === 'files') this.renderFiles(res);
      else if (res.type === 'playlist') this.renderPlaylist(res);
      else this.renderVideo(res.data, url);
    } catch (err) {
      Toast.error(err.message);
    } finally {
      $('skeleton').hidden = true;
      if (!this.meta && !this.playlist) $('steps').hidden = false;
      this._busy = false;
      btn.disabled = false;
      btn.innerHTML = `${icon('search')}<span>Analyze</span>`;
    }
  },

  // — One video —
  renderVideo(meta, url) {
    meta.url = meta.url || url;
    this.meta = meta;
    const site = siteName(meta.url) || meta.site;
    $('metaTitle').innerHTML = Ice.words(meta.title);
    $('metaAuthor').textContent = meta.author || site || 'Unknown';
    $('metaViews').textContent = `${formatViews(meta.viewCount)} views`;
    $('metaViews').parentElement.hidden = !meta.viewCount;
    $('metaDurStr').textContent = meta.isLive ? 'Live' : formatDuration(meta.duration);
    $('metaDurStr').parentElement.hidden = !meta.isLive && !meta.duration;
    $('metaDescription').textContent = meta.description || '';
    $('metaTypeBadge').textContent = meta.isLive ? 'Live' : (site || 'Video');
    $('metaThumbnail').src = meta.thumbnail || '';

    let inList = false;
    try { inList = new URL(url).searchParams.has('list'); } catch { /* not a full link */ }
    $('openPlaylistBtn').hidden = !inList;

    this.renderFormats();
    // Tools: a fresh cut, and the subtitle languages this video has
    $('cutStart').value = $('cutEnd').value = '';
    const subs = meta.subtitles || [];
    $('subsSelect').innerHTML = '<option value="">None</option>' + subs.map(sub => {
      const code = sub.code.replace(/^auto:/, '');
      return `<option value="${esc(sub.code)}">${esc(languageName(code))}${sub.auto ? ' (automatic)' : ''}</option>`;
    }).join('');
    $('subsSelect').hidden = $('subsLabel').hidden = subs.length === 0;
    $('tabVideo').disabled = !meta.hasVideo; // a song or podcast: there is no picture to save
    this.setType(meta.hasVideo ? Prefs.type : 'audio');
    $('analysisPanel').classList.remove('hidden');
    $('analysisPanel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  },

  renderFormats() {
    const { videoFormats = [], duration, original = {} } = this.meta;
    const top = videoFormats[0];
    const source = [original.ext && original.ext.toUpperCase(), original.height && `${original.height}p`, original.vcodec]
      .filter(Boolean).join(' · ');
    const video = [
      { formatId: 'best', ext: 'mp4', name: 'Best quality', desc: top ? `Highest available, ${top.label} · MP4` : 'Highest available · MP4', size: 'Auto' },
      { formatId: 'original', ext: 'original', name: 'Original file', desc: source ? `Untouched source · ${source}` : 'Untouched source, exactly as the site stores it', size: 'Auto' },
      ...videoFormats.map(f => ({
        ...f, name: f.label, desc: [f.ext.toUpperCase(), f.vcodec].filter(Boolean).join(' · '), size: f.filesize ? formatBytes(f.filesize) : '—'
      }))
    ];
    const wantOriginal = Prefs.video === 'original';
    $('saveAs').value = Prefs.container;
    this._cards($('videoFormatsScroller'), video, wantOriginal ? 1 : 0, (f) => { this.videoFormat = f; this.showSaveAs(); });

    const audio = AUDIO_OPTIONS.map(o => ({ ...o, size: o.bps && duration ? `~${formatBytes(duration * o.bps)}` : (o.bps ? o.ext.toUpperCase() : 'Auto') }));
    const start = Math.max(0, audio.findIndex(o => o.ext === 'mp3' && o.bitrate === Prefs.bitrate));
    this._cards($('audioFormatsScroller'), audio, start, (f) => { this.audioFormat = f; });

    // Text: the words of the video, per language, as a readable transcript or timed subtitles
    const text = (this.meta.subtitles || []).flatMap(sub => {
      const lang = languageName(sub.code.replace(/^auto:/, '')) + (sub.auto ? ' (automatic)' : '');
      return [
        { ext: 'txt', code: sub.code, name: `Transcript · ${lang}`, desc: 'Plain text, no timings. For reading, notes and search.', size: 'TXT' },
        { ext: 'srt', code: sub.code, name: `Subtitles · ${lang}`, desc: 'Timed captions. For players and video editors.', size: 'SRT' }
      ];
    });
    $('tabText').hidden = text.length === 0;
    if (text.length) this._cards($('textFormatsScroller'), text, 0, (f) => { this.textFormat = f; });
  },

  _cards(box, options, selected, onSelect) {
    box.innerHTML = '';
    const pick = (i) => {
      [...box.children].forEach((c, n) => c.setAttribute('aria-checked', n === i));
      onSelect(options[i]);
    };
    options.forEach((o, i) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'format-card';
      card.setAttribute('role', 'radio');
      card.style.setProperty('--i', Math.min(i, 10));
      card.innerHTML = `<span class="format-name">${esc(o.name)}<small>${esc(o.desc)}</small></span><span class="format-size">${esc(o.size)}</span>`;
      card.addEventListener('click', () => pick(i));
      box.appendChild(card);
    });
    pick(selected);
  },

  /** The original file keeps its own type, so there is nothing to choose then */
  showSaveAs() {
    const original = this.videoFormat?.formatId === 'original';
    $('saveAs').disabled = original;
    $('saveAsHint').textContent = original
      ? 'The original file keeps the type the site uses.'
      : VIDEO_FORMATS.find(([v]) => v === $('saveAs').value)?.[2] || '';
  },

  setType(type) {
    this.type = type;
    $('saveAsRow').hidden = type !== 'video';
    qsa('.tab-btn').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === type));
    $('videoFormatsScroller').classList.toggle('hidden', type !== 'video');
    $('audioFormatsScroller').classList.toggle('hidden', type !== 'audio');
    $('textFormatsScroller').classList.toggle('hidden', type !== 'text');
    $('toolsRow').hidden = type === 'text'; // cutting and extra subtitles make no sense for text
  },

  preview() {
    if (this.meta) VideoPlayer.load(this.meta);
  },

  /** Folder to save to: '' = default folder, null = the user closed the picker */
  async chooseFolder() {
    if (Prefs.folder === 'default' || !isLocal) return '';
    if (Prefs.folder) return Prefs.folder;
    return Settings.pickFolder();
  },

  async _submit(btn, send) {
    const label = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span><span>Choosing folder...</span>';
    try {
      const folder = await this.chooseFolder();
      if (folder === null) return;
      const res = await send(folder);
      if (!res.success) throw new Error(res.error);
      Toast.success(res.count > 1 ? `${res.count} downloads added.` : 'Download added.');
      // The thing you chose is drawn into the Queue button, then the Queue opens
      await Fx.genie($('analysisPanel').classList.contains('hidden') ? btn : $('vpShell'), document.querySelector('.nav-item[data-section="queue"]'));
      Nav.navigate('queue');
    } catch (err) {
      Toast.error(err.message);
    } finally {
      btn.disabled = false;
      btn.innerHTML = label;
    }
  },

  downloadOne() {
    if (!this.meta) return;
    const { url, title, author, thumbnail, duration } = this.meta;
    const audio = this.type === 'audio';
    if (this.type === 'text') {
      const t = this.textFormat;
      return this._submit($('downloadBtn'), folder => apiFetch(API.DOWNLOAD, {
        method: 'POST',
        body: { url, title, author, thumbnail, duration, format: t.ext, subs: t.code, file_type: 'text', download_path: folder, browser: Prefs.browser }
      }));
    }
    const f = audio ? this.audioFormat : this.videoFormat;
    const start = parseTime($('cutStart').value);
    const end = parseTime($('cutEnd').value);
    if (Number.isNaN(start) || Number.isNaN(end)) return Toast.warning('Write cut times like 1:30 or 90.');
    if (end && end <= start) return Toast.warning('The end of the cut must be after its start.');
    if (duration && start >= duration) return Toast.warning('The cut starts after the end of the video.');
    this._submit($('downloadBtn'), folder => apiFetch(API.DOWNLOAD, {
      method: 'POST',
      body: {
        url, title, author, thumbnail, duration,
        format: audio || f.formatId === 'original' ? f.ext : $('saveAs').value,
        quality: audio ? 'best' : f.formatId,
        bitrate: audio ? f.bitrate : '',
        clip_start: start,
        clip_end: end,
        subs: $('subsSelect').value,
        file_type: this.type,
        download_path: folder,
        browser: Prefs.browser
      }
    }));
  },

  // — Images, documents and other plain files (one, or everything found on a page) —
  renderFiles({ title, items }) {
    this.playlist = { title, items, files: true };
    $('playlistTitle').innerHTML = Ice.words(title);
    const alone = items.length === 1;
    const host = (u) => { try { return new URL(u).hostname; } catch { return ''; } };
    $('playlistItems').innerHTML = items.map((it, i) => `
      <label class="playlist-row" data-kind="${esc(it.kind)}" style="--i:${Math.min(i, 12)}">
        <input type="checkbox" ${alone || it.kind !== 'page' ? 'checked' : ''} data-i="${i}">
        <span class="playlist-num">${i + 1}</span>
        ${thumb(it)}
        <span class="playlist-name">${esc(it.title)}<small>${esc(it.kind === 'page' ? 'This page, saved as HTML' : host(it.url))}</small></span>
        <span class="playlist-dur">${esc([it.ext !== 'file' && it.ext.toUpperCase(), it.size && formatBytes(it.size)].filter(Boolean).join(' · '))}</span>
      </label>`).join('');

    // A filter by type, when a page holds more than one kind of thing
    const kinds = [...new Set(items.map(it => it.kind))];
    $('playlistKind').hidden = kinds.length < 2;
    $('playlistKind').innerHTML = `<option value="">Everything</option>` +
      kinds.map(k => `<option value="${k}">${KIND_LABEL[k] || k} (${items.filter(it => it.kind === k).length})</option>`).join('');
    $('playlistType').hidden = $('playlistQuality').hidden = true;
    this.countSelected();
    $('playlistPanel').classList.remove('hidden');
    $('playlistPanel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  },

  /** Show one type of file only, and select exactly what is shown */
  filterKind() {
    const kind = $('playlistKind').value;
    qsa('#playlistItems .playlist-row').forEach(row => {
      const show = !kind || row.dataset.kind === kind;
      row.hidden = !show;
      row.querySelector('input').checked = show && (!!kind || row.dataset.kind !== 'page');
    });
    this.countSelected();
  },

  // — Playlist —
  renderPlaylist({ title, items }) {
    this.playlist = { title, items };
    $('playlistKind').hidden = true;
    $('playlistType').hidden = $('playlistQuality').hidden = false;
    $('playlistTitle').innerHTML = Ice.words(title);
    $('playlistItems').innerHTML = items.map((it, i) => `
      <label class="playlist-row" style="--i:${Math.min(i, 12)}">
        <input type="checkbox" checked data-i="${i}">
        <span class="playlist-num">${i + 1}</span>
        ${thumb({ thumbnail: it.thumbnail })}
        <span class="playlist-name">${esc(it.title)}<small>${esc(it.author)}</small></span>
        <span class="playlist-dur">${it.duration ? formatDuration(it.duration) : ''}</span>
      </label>`).join('');
    $('playlistAll').checked = true;
    $('playlistType').value = Prefs.type;
    this.fillPlaylistQuality();
    this.countSelected();
    $('playlistPanel').classList.remove('hidden');
    $('playlistPanel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  },

  fillPlaylistQuality() {
    const audio = $('playlistType').value === 'audio';
    const options = audio
      ? AUDIO_OPTIONS.map((o, i) => [i, o.name])
      : [['best', 'Best quality'], ['original', 'Original files'], ['h2160', 'Up to 4K'], ['h1440', 'Up to 1440p'], ['h1080', 'Up to 1080p'], ['h720', 'Up to 720p'], ['h480', 'Up to 480p'], ['h360', 'Up to 360p']];
    $('playlistQuality').innerHTML = options.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
    const wantOriginal = Prefs.video === 'original';
    $('playlistQuality').value = audio
      ? Math.max(0, AUDIO_OPTIONS.findIndex(o => o.ext === 'mp3' && o.bitrate === Prefs.bitrate))
      : (wantOriginal ? 'original' : 'h1080');
  },

  countSelected() {
    const boxes = qsa('#playlistItems .playlist-row:not([hidden]) input');
    const n = boxes.filter(c => c.checked).length;
    $('playlistCount').textContent = `${n} of ${boxes.length} selected`;
    $('playlistAll').checked = n === boxes.length;
    $('playlistAll').indeterminate = n > 0 && n < boxes.length;
    $('playlistDownloadBtn').disabled = n === 0;
  },

  downloadPlaylist() {
    const { title, items, files } = this.playlist;
    if (files) {
      const picked = qsa('#playlistItems input:checked').map(c => {
        const it = items[c.dataset.i];
        return { url: it.url, title: it.title, format: it.ext, thumbnail: it.thumbnail };
      });
      return this._submit($('playlistDownloadBtn'), folder => apiFetch(`${API.DOWNLOAD}/batch`, {
        method: 'POST',
        body: { items: picked, playlist_title: title, file_type: 'file', download_path: folder }
      }));
    }
    const audio = $('playlistType').value === 'audio';
    const quality = $('playlistQuality').value;
    const opt = audio ? AUDIO_OPTIONS[quality] : { ext: quality === 'original' ? 'original' : Prefs.container, bitrate: '' };
    const picked = qsa('#playlistItems input:checked').map(c => {
      const { url, title: name, author, thumbnail, duration, playlistItem } = items[c.dataset.i];
      return { url, title: name, author, thumbnail, duration, playlist_item: playlistItem || 0 };
    });
    this._submit($('playlistDownloadBtn'), folder => apiFetch(`${API.DOWNLOAD}/batch`, {
      method: 'POST',
      body: {
        items: picked,
        playlist_title: title,
        format: opt.ext,
        quality: audio ? 'best' : quality,
        bitrate: opt.bitrate,
        file_type: audio ? 'audio' : 'video',
        download_path: folder,
        browser: Prefs.browser
      }
    }));
  }
};

// ─── Preview Player Controller ───────────────────────────────────
const VideoPlayer = {
  _meta: null,
  _loaded: false,
  _loading: false,
  _isDragging: false,
  _hideTimer: null,
  _selectedQuality: 'auto',
  _audioUrl: null,
  _isDualStream: false,
  _audioEl: null,
  _currentSpeed: 1,

  /* ─── Helpers ─────────────────────────────────────────────────── */
  _fmt(s) {
    if (!s || isNaN(s) || !isFinite(s)) return '0:00';
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = Math.floor(s % 60);
    if (h > 0) return `${h}:${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}`;
    return `${m}:${String(sec).padStart(2,'0')}`;
  },

  _pct(cur, total) { return total ? Math.min(100, (cur / total) * 100) : 0; },

  /* ─── Show/hide UI ─────────────────────────────────────────────── */
  _showUI() {
    const shell = $('vpShell');
    if (!shell) return;
    shell.classList.add('show-ui');
    clearTimeout(this._hideTimer);
    const video = $('metaVideoEmbed');
    const settingsWrap = $('vpSettingsWrap');
    const isMenuOpen = settingsWrap && settingsWrap.classList.contains('open');
    if (video && !video.paused && !isMenuOpen) {
      this._hideTimer = setTimeout(() => shell.classList.remove('show-ui'), 3000);
    }
  },

  /* ─── Flash center icon ────────────────────────────────────────── */
  _flashCenter(sym) {
    const el = $('vpCenterIcon');
    const s = $('vpCenterIconSym');
    const ring = $('vpRipple');
    if (!el || !s) return;
    s.textContent = sym;
    el.classList.remove('flash');
    void el.offsetWidth; // reflow
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 500);
    if (ring) {
      ring.classList.remove('rippling');
      void ring.offsetWidth;
      ring.classList.add('rippling');
      setTimeout(() => ring.classList.remove('rippling'), 600);
    }
  },

  /* ─── Update progress bar ──────────────────────────────────────── */
  _updateProgress(video) {
    if (!video || !video.duration || this._isDragging) return;
    const pct = this._pct(video.currentTime, video.duration);
    const played = $('vpPlayed');
    const thumb = $('vpThumb');
    const time = $('vpTime');
    if (played) played.style.width = `${pct}%`;
    if (thumb) thumb.style.left = `${pct}%`;
    if (time) time.textContent = `${this._fmt(video.currentTime)} / ${this._fmt(video.duration)}`;

    // Buffered
    const buffered = $('vpBuffered');
    if (buffered && video.buffered.length > 0) {
      const bf = this._pct(video.buffered.end(video.buffered.length - 1), video.duration);
      buffered.style.width = `${bf}%`;
    }
  },

  /* ─── Update volume bar ────────────────────────────────────────── */
  _updateVolume(video) {
    const fill = $('vpVolFill');
    const thumb = $('vpVolThumb');
    const muteIcon = $('vpMuteIcon');
    const vol = video.muted ? 0 : video.volume;
    if (fill) fill.style.width = `${vol * 100}%`;
    if (thumb) thumb.style.left = `${vol * 100}%`;
    if (muteIcon) {
      muteIcon.textContent = vol === 0 ? 'volume_off' : vol < 0.5 ? 'volume_down' : 'volume_up';
    }
  },

  /* ─── Change Quality ───────────────────────────────────────────── */
  async changeQuality(formatId, label) {
    const video = $('metaVideoEmbed');
    const audio = $('vpAudio') || this._audioEl;
    const spinner = $('vpLoading');
    const shell = $('vpShell');
    if (!video || !this._meta) return;

    this._selectedQuality = formatId;
    const qVal = $('vpQualityVal');
    if (qVal) qVal.textContent = label;

    // Update active class in quality options
    qsa('.vp-quality-opt').forEach(opt => {
      opt.classList.toggle('active', opt.dataset.quality === formatId);
    });

    const isAuto = formatId === 'auto';
    let targetFormat = null;
    if (!isAuto && this._meta.videoFormats) {
      targetFormat = this._meta.videoFormats.find(f => f.formatId === formatId);
    }

    // Picture and sound arrive as two streams on sites that store them apart; everywhere
    // else one stream carries both.
    const silent = isAuto ? this._meta.separateAudio : (targetFormat && (!targetFormat.acodec || targetFormat.acodec === 'none'));
    const isVideoOnly = !!(silent && this._meta.separateAudio);

    // Show loading spinner
    if (spinner) spinner.classList.add('active');
    
    // Remember current position and playback state
    const currentPos = video.currentTime || 0;
    const wasPlaying = !video.paused;

    // Pause current playing elements
    video.pause();
    if (audio) { audio.pause(); audio.removeAttribute('src'); }

    try {
      const pipe = (params) => '/api/music/pipe?' + new URLSearchParams({ url: this._meta.url, browser: Prefs.browser, ...params });

      // Setup audio element reference
      this._audioEl = audio;
      this._isDualStream = isVideoOnly && !!audio;
      if (this._isDualStream) {
        this._audioUrl = this._audioUrl || pipe({ kind: 'audio' });
        audio.src = this._audioUrl;
        audio.volume = video.volume;
        audio.muted = video.muted;
        audio.playbackRate = video.playbackRate;
      }
      const res = { url: isAuto ? pipe({ kind: isVideoOnly ? 'video' : 'combined' }) : pipe({ kind: 'video', format: formatId }) };

      // Load video source
      video.src = res.url;
      
      // A video-only stream has no sound of its own, so it never needs muting. (Muting it
      // here used to mute the audio element as well, through the volumechange handler.)

      // Seek back to position
      video.load();
      video.playbackRate = this._currentSpeed; // load() resets the speed
      if (currentPos) video.currentTime = currentPos;
      if (this._isDualStream && audio) {
        audio.load();
        audio.playbackRate = this._currentSpeed;
        if (currentPos) audio.currentTime = currentPos;
      }

      // If it was playing or this is the initial load, play it
      if (wasPlaying || !this._loaded) {
        video.play().then(() => {
          if (this._isDualStream && audio) audio.play().catch(()=>{});
        }).catch(e => console.warn('Play blocked:', e));
      }

      this._loaded = true;
      shell?.classList.add('active');
    } catch (err) {
      Toast.error('Quality: ' + err.message);
    } finally {
      if (spinner) spinner.classList.remove('active');
    }
  },

  /* ─── Load video ───────────────────────────────────────────────── */
  async load(meta) {
    this._meta = meta;
    const shell = $('vpShell');
    const video = $('metaVideoEmbed');
    const spinner = $('vpLoading');

    if (!shell || !video) return;

    // The button reads "Stop Preview" while a preview is loaded
    if (this._loaded) {
      this.reset();
      return;
    }
    if (this._loading) return;
    this._loading = true;

    // Reset state
    this._loaded = false;
    this._selectedQuality = 'auto';
    this._audioUrl = null;
    this._isDualStream = false;

    // Populate quality submenu options
    const qualityOptsContainer = $('vpQualityOptions');
    if (qualityOptsContainer) {
      // Clear all except default auto
      qualityOptsContainer.innerHTML = '<button class="vp-quality-opt active" data-quality="auto">Auto</button>';

      if (meta.videoFormats && meta.videoFormats.length > 0) {
        meta.videoFormats.forEach(f => {
          const btn = document.createElement('button');
          btn.className = 'vp-quality-opt';
          btn.dataset.quality = f.formatId;
          btn.textContent = f.label;
          
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.changeQuality(f.formatId, f.label);
            $('vpSettingsMenu')?.classList.remove('open');
            $('vpSettingsWrap')?.classList.remove('open');
          });
          qualityOptsContainer.appendChild(btn);
        });
      }
    }

    // Setup main auto quality selector click
    const autoBtn = qualityOptsContainer?.querySelector('[data-quality="auto"]');
    autoBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.changeQuality('auto', 'Auto');
      $('vpSettingsMenu')?.classList.remove('open');
      $('vpSettingsWrap')?.classList.remove('open');
    });

    // Update title overlay
    const title = $('vpTitleOverlay');
    if (title) title.textContent = meta.title || '';

    const btn = $('quickPlayBtn');
    if (btn) btn.innerHTML = '<span class="spinner"></span><span>Loading stream...</span>';

    // Start loading at 'Auto'
    await this.changeQuality('auto', 'Auto');
    this._loading = false;
    if (this._meta !== meta) return; // another video was analyzed meanwhile

    if (this._loaded) {
      if (btn) btn.innerHTML = '<span class="material-symbols-outlined">stop_circle</span><span>Stop Preview</span>';
    } else {
      if (btn) btn.innerHTML = '<span class="material-symbols-outlined">smart_display</span><span>Preview Video</span>';
    }
  },

  /* ─── Reset ────────────────────────────────────────────────────── */
  reset() {
    const shell = $('vpShell');
    const video = $('metaVideoEmbed');
    const audio = $('vpAudio') || this._audioEl;
    // Clear the flag first: removing the source fires an 'error' event we don't want to report
    this._loaded = false;
    if (video) { video.pause(); video.removeAttribute('src'); video.load(); }
    if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load(); }
    if (shell) shell.classList.remove('active', 'show-ui', 'playing', 'paused');
    const spinner = $('vpLoading');
    if (spinner) spinner.classList.remove('active');
    const btn = $('quickPlayBtn');
    if (btn) btn.innerHTML = '<span class="material-symbols-outlined">smart_display</span><span>Preview Video</span>';
    this._loaded = false;
    this._meta = null;
    this._audioUrl = null;
    this._isDualStream = false;
    const played = $('vpPlayed');
    const thumb = $('vpThumb');
    const buf = $('vpBuffered');
    if (played) played.style.width = '0%';
    if (thumb) thumb.style.left = '0%';
    if (buf) buf.style.width = '0%';
    const time = $('vpTime');
    if (time) time.textContent = '0:00 / 0:00';
  },

  /* ─── Init all event listeners ─────────────────────────────────── */
  init() {
    const shell    = $('vpShell');
    const video    = $('metaVideoEmbed');
    const spinner  = $('vpLoading');
    const centerTap= $('vpCenterTap');
    const playBtn  = $('vpPlayPause');
    const playIcon = $('vpPlayIcon');
    const skipBack = $('vpSkipBack');
    const skipFwd  = $('vpSkipFwd');
    const muteBtn  = $('vpMute');
    const muteIcon = $('vpMuteIcon');
    const volInput = $('vpVolume');
    const timeEl   = $('vpTime');
    const progressArea = $('vpProgressArea');
    const progressTrack= $('vpProgressTrack');
    const tooltip  = $('vpTooltip');
    const pipBtn   = $('vpPip');
    const fsBtn    = $('vpFullscreen');
    const fsIcon   = $('vpFsIcon');

    if (!video || !shell) return;

    /* ── Show UI on mouse move */
    shell.addEventListener('mousemove', () => this._showUI());
    shell.addEventListener('mouseleave', () => {
      clearTimeout(this._hideTimer);
      const settingsWrap = $('vpSettingsWrap');
      const isMenuOpen = settingsWrap && settingsWrap.classList.contains('open');
      if (video && !video.paused && !isMenuOpen) shell.classList.remove('show-ui');
    });

    /* ── Center tap: play/pause (or start the preview) */
    centerTap?.addEventListener('click', () => {
      if (!this._loaded) { Downloader.preview(); return; }
      if (video.paused) {
        video.play();
        this._flashCenter('play_arrow');
      } else {
        video.pause();
        this._flashCenter('pause');
      }
    });

    /* ── Video events */
    video.addEventListener('error', () => {
      if (!this._loaded) return;
      this.reset();
      Toast.error('The preview could not be played. Downloading may still work.');
    });
    video.addEventListener('waiting', () => {
      if (spinner) spinner.classList.add('active');
      if (this._isDualStream && this._audioEl) this._audioEl.pause();
    });
    video.addEventListener('canplay', () => {
      if (spinner) spinner.classList.remove('active');
    });
    video.addEventListener('playing', () => {
      if (spinner) spinner.classList.remove('active');
      shell.classList.add('active', 'show-ui', 'playing');
      shell.classList.remove('paused');
      if (playIcon) playIcon.textContent = 'pause';
      const ci = $('vpCenterIconSym');
      if (ci) ci.textContent = 'pause';
      this._showUI();
      if (this._isDualStream && this._audioEl && !video.paused) {
        this._audioEl.play().catch(()=>{});
      }
    });
    video.addEventListener('pause', () => {
      shell.classList.add('show-ui', 'paused');
      shell.classList.remove('playing');
      clearTimeout(this._hideTimer);
      if (playIcon) playIcon.textContent = 'play_arrow';
      const ci = $('vpCenterIconSym');
      if (ci) ci.textContent = 'play_arrow';
      if (this._isDualStream && this._audioEl) this._audioEl.pause();
    });
    video.addEventListener('ended', () => {
      shell.classList.remove('active', 'playing', 'paused');
      shell.classList.add('show-ui');
      if (playIcon) playIcon.textContent = 'play_arrow';
      if (this._isDualStream && this._audioEl) this._audioEl.pause();
    });
    video.addEventListener('timeupdate', () => {
      this._updateProgress(video);
      // Keep the separate audio track in step with the picture
      const a = this._audioEl;
      if (this._isDualStream && a && !a.paused && Math.abs(a.currentTime - video.currentTime) > 0.35) {
        a.currentTime = video.currentTime;
      }
    });
    video.addEventListener('progress',   () => this._updateProgress(video));
    
    video.addEventListener('volumechange', () => {
      this._updateVolume(video);
      if (this._isDualStream && this._audioEl) {
        this._audioEl.volume = video.volume;
        this._audioEl.muted = video.muted;
      }
    });

    /* ── Play / Pause button */
    playBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      video.paused ? video.play() : video.pause();
    });

    /* ── Skip buttons */
    skipBack?.addEventListener('click', (e) => {
      e.stopPropagation();
      video.currentTime = Math.max(0, video.currentTime - 10);
      if (this._isDualStream && this._audioEl) this._audioEl.currentTime = video.currentTime;
      this._flashCenter('replay_10');
    });
    skipFwd?.addEventListener('click', (e) => {
      e.stopPropagation();
      video.currentTime = Math.min(video.duration || 0, video.currentTime + 10);
      if (this._isDualStream && this._audioEl) this._audioEl.currentTime = video.currentTime;
      this._flashCenter('forward_10');
    });

    /* ── Progress bar: drag to seek */
    let dragPct = 0;
    const seekFromEvent = (e, commit = false) => {
      const rect = progressTrack.getBoundingClientRect();
      const x = Math.max(0, Math.min(e.clientX - rect.left, rect.width));
      dragPct = x / rect.width;
      
      const played = $('vpPlayed');
      const thumb  = $('vpThumb');
      if (played) played.style.width = `${dragPct * 100}%`;
      if (thumb)  thumb.style.left  = `${dragPct * 100}%`;
      if (tooltip) {
        tooltip.textContent = this._fmt(dragPct * (video.duration || 0));
        tooltip.style.left = `${dragPct * 100}%`;
      }
      
      if (commit && video.duration) {
        video.currentTime = dragPct * video.duration;
        if (this._isDualStream && this._audioEl) {
          this._audioEl.currentTime = video.currentTime;
        }
      }
    };

    // Tooltip on hover
    progressArea?.addEventListener('mousemove', (e) => {
      if (!video.duration) return;
      if (this._isDragging) {
        seekFromEvent(e);
      } else {
        const rect = progressTrack.getBoundingClientRect();
        const x = Math.max(0, Math.min(e.clientX - rect.left, rect.width));
        const pct = x / rect.width;
        if (tooltip) {
          tooltip.style.left = `${pct * 100}%`;
          tooltip.textContent = this._fmt(pct * video.duration);
        }
      }
    });

    progressArea?.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      this._isDragging = true;
      progressArea.classList.add('dragging');
      seekFromEvent(e);
      const onMove = (ev) => { if (this._isDragging) seekFromEvent(ev); };
      const onUp   = (ev) => {
        this._isDragging = false;
        progressArea.classList.remove('dragging');
        seekFromEvent(ev, true);
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });

    /* ── Mute button */
    muteBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      video.muted = !video.muted;
    });

    /* ── Volume slider */
    volInput?.addEventListener('input', (e) => {
      e.stopPropagation();
      video.volume = parseFloat(volInput.value);
      video.muted = video.volume === 0;
    });

    /* ── Settings Gear Menu (YouTube style) */
    const settingsBtn = $('vpSettingsBtn');
    const settingsWrap = $('vpSettingsWrap');
    const settingsMenu = $('vpSettingsMenu');
    const menuMain = $('vpMenuMain');
    const menuSpeed = $('vpMenuSpeed');
    const menuQuality = $('vpMenuQuality');
    const speedRow = $('vpMenuSpeedRow');
    const qualityRow = $('vpMenuQualityRow');
    const speedBack = $('vpSpeedBack');
    const qualityBack = $('vpQualityBack');

    settingsBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      settingsWrap?.classList.toggle('open');
      if (settingsWrap?.classList.contains('open')) {
        menuMain?.classList.add('active');
        menuSpeed?.classList.remove('active');
        menuQuality?.classList.remove('active');
      }
    });

    document.addEventListener('click', (e) => {
      if (settingsWrap && !settingsWrap.contains(e.target)) {
        settingsWrap.classList.remove('open');
      }
    });

    speedRow?.addEventListener('click', (e) => {
      e.stopPropagation();
      menuMain?.classList.remove('active');
      menuSpeed?.classList.add('active');
    });

    qualityRow?.addEventListener('click', (e) => {
      e.stopPropagation();
      menuMain?.classList.remove('active');
      menuQuality?.classList.add('active');
    });

    speedBack?.addEventListener('click', (e) => {
      e.stopPropagation();
      menuSpeed?.classList.remove('active');
      menuMain?.classList.add('active');
    });

    qualityBack?.addEventListener('click', (e) => {
      e.stopPropagation();
      menuQuality?.classList.remove('active');
      menuMain?.classList.add('active');
    });

    // Speed options click
    qsa('.vp-speed-opt').forEach(opt => {
      opt.addEventListener('click', (e) => {
        e.stopPropagation();
        const rate = parseFloat(opt.dataset.rate);
        video.playbackRate = rate;
        if (this._isDualStream && this._audioEl) {
          this._audioEl.playbackRate = rate;
        }
        this._currentSpeed = rate;
        
        const label = rate === 1 ? 'Normal' : `${rate}×`;
        const speedVal = $('vpSpeedVal');
        if (speedVal) speedVal.textContent = label;

        qsa('.vp-speed-opt').forEach(o => o.classList.toggle('active', parseFloat(o.dataset.rate) === rate));
        settingsWrap?.classList.remove('open');
      });
    });

    /* ── PiP */
    pipBtn?.addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        if (document.pictureInPictureElement) { await document.exitPictureInPicture(); }
        else { await video.requestPictureInPicture(); }
      } catch { Toast.warning('PiP not supported in this browser.'); }
    });

    /* ── Fullscreen */
    fsBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!document.fullscreenElement) { shell.requestFullscreen().catch(()=>{}); }
      else { document.exitFullscreen(); }
    });
    document.addEventListener('fullscreenchange', () => {
      if (fsIcon) fsIcon.textContent = document.fullscreenElement ? 'fullscreen_exit' : 'fullscreen';
    });

    /* ── Keyboard shortcuts (YouTube-style) */
    document.addEventListener('keydown', (e) => {
      const tag = document.activeElement?.tagName;
      if (['INPUT','TEXTAREA','SELECT'].includes(tag) || !this._loaded) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return; // leave Cmd+F, Cmd+L... to the browser
      if (Nav.currentSection !== 'downloader' || document.querySelector('.modal-overlay.active')) return;
      if (e.key === ' ' && tag === 'BUTTON') return; // space already presses the focused button
      switch(e.key.toLowerCase()) {
        case 'k': case ' ':
          e.preventDefault();
          video.paused ? video.play() : video.pause();
          break;
        case 'j':
          e.preventDefault();
          video.currentTime = Math.max(0, video.currentTime - 10);
          if (this._isDualStream && this._audioEl) this._audioEl.currentTime = video.currentTime;
          this._flashCenter('replay_10');
          this._showUI();
          break;
        case 'l':
          e.preventDefault();
          video.currentTime = Math.min(video.duration||0, video.currentTime + 10);
          if (this._isDualStream && this._audioEl) this._audioEl.currentTime = video.currentTime;
          this._flashCenter('forward_10');
          this._showUI();
          break;
        case 'arrowleft':
          e.preventDefault();
          video.currentTime = Math.max(0, video.currentTime - 5);
          if (this._isDualStream && this._audioEl) this._audioEl.currentTime = video.currentTime;
          this._showUI();
          break;
        case 'arrowright':
          e.preventDefault();
          video.currentTime = Math.min(video.duration||0, video.currentTime + 5);
          if (this._isDualStream && this._audioEl) this._audioEl.currentTime = video.currentTime;
          this._showUI();
          break;
        case 'arrowup':
          e.preventDefault();
          video.volume = Math.min(1, video.volume + 0.1);
          video.muted = false;
          this._showUI();
          break;
        case 'arrowdown':
          e.preventDefault();
          video.volume = Math.max(0, video.volume - 0.1);
          this._showUI();
          break;
        case 'm':
          e.preventDefault();
          video.muted = !video.muted;
          break;
        case 'f':
          e.preventDefault();
          if (!document.fullscreenElement) { shell.requestFullscreen().catch(()=>{}); }
          else { document.exitFullscreen(); }
          break;
      }
    });

    /* ── Scroll on volume icon to adjust volume */
    $('vpMute')?.addEventListener('wheel', (e) => {
      e.preventDefault();
      video.volume = Math.min(1, Math.max(0, video.volume + (e.deltaY < 0 ? 0.1 : -0.1)));
      video.muted = video.volume === 0;
      this._showUI();
    }, { passive: false });
  }
};

// ─── Progress strip on the Downloader page ──────────────────────────────────
const LiveBar = {
  items: new Map(),

  update(data) {
    if (['completed', 'failed'].includes(data.status)) return this.remove(data.id);
    this.items.set(data.id, data);
    this.draw();
  },

  remove(id) {
    this.items.delete(id);
    this.draw();
  },

  /** Drop anything the server no longer counts as running */
  sync(items) {
    const running = new Set(items.filter(i => STATUS[i.status]?.running).map(i => i.id));
    [...this.items.keys()].forEach(id => { if (!running.has(id)) this.items.delete(id); });
    this.draw();
  },

  draw() {
    const all = [...this.items.values()];
    $('liveBar').hidden = all.length === 0;
    if (all.length === 0) return;
    const percent = all.reduce((sum, d) => sum + (d.percent || 0), 0) / all.length;
    const one = all.length === 1 ? all[0] : null;
    $('liveBarTitle').textContent = one ? one.title : `${all.length} downloads running`;
    $('liveBarInfo').textContent = [one && describe(one), `${Math.floor(percent)}%`].filter(Boolean).join(' · ');
    $('liveBarFill').style.width = `${percent}%`;
  }
};

// ─── Queue ──────────────────────────────────────────────────────────────────
const STATUS = {
  waiting:     { label: 'Waiting' },
  downloading: { label: 'Downloading', running: true },
  merging:     { label: 'Joining video and audio', running: true },
  converting:  { label: 'Converting', running: true },
  paused:      { label: 'Paused' },
  completed:   { label: 'Completed' },
  failed:      { label: 'Failed' },
  cancelled:   { label: 'Cancelled' }
};

/** "1.2MiB/s · 00:32 left" */
function describe({ status, speed, eta }) {
  if (status !== 'downloading') return '';
  return [speed, eta && `${eta} left`].filter(Boolean).join(' · ');
}

const QueueUI = {
  init() {
    $('pauseAllBtn').addEventListener('click', () => this.all('pause-all', 'paused'));
    $('resumeAllBtn').addEventListener('click', () => this.all('resume-all', 'resumed'));
    $('queueList').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (btn) this.act(btn.dataset.action, btn.closest('.item-card').dataset.id);
    });
    this.refresh = debounce(() => this.load(), 100);
    $('historyList').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-history]');
      if (btn) this.historyAct(btn.dataset.history, btn.closest('.item-card').dataset.id);
    });
    $('clearHistoryBtn').addEventListener('click', () => this.clearHistory());
  },

  async load() {
    if (document.hidden) return; // the socket 'connect' refresh catches up when the tab returns
    const res = await apiFetch(API.QUEUE);
    if (res.success) this.render(res.data);
  },

  async loadStats() {
    const res = await apiFetch(API.STATS);
    if (res.success) Motion.count($('statCompleted'), res.data.completedDownloads);
  },

  render(data) {
    const { items = [], active, queued, paused } = data;
    const total = active + queued + paused;
    qsa('.queue-badge').forEach(b => { b.textContent = total; b.hidden = total === 0; });
    LiveBar.sync(items);
    if (Nav.currentSection !== 'queue') return;

    this.loadStats();
    this.loadHistory();
    Motion.count($('statActive'), active);
    Motion.count($('statQueued'), queued);
    Motion.count($('statPaused'), paused);
    $('pauseAllBtn').disabled = active + queued === 0;
    $('resumeAllBtn').disabled = paused === 0;

    const list = $('queueList');
    if (items.length === 0) {
      list.innerHTML = `<div class="empty-state">${icon('inbox')}<b>Nothing in the queue</b><p>Paste a link on the Downloader page to start one.</p></div>`;
      return;
    }
    // Keep keyboard focus on the same button across redraws
    const focused = document.activeElement?.closest?.('#queueList [data-action]');
    const key = focused && [focused.closest('.item-card').dataset.id, focused.dataset.action];
    list.innerHTML = items.map(i => this.card(i)).join('');
    if (key) list.querySelector(`[data-id="${key[0]}"] [data-action="${key[1]}"]`)?.focus();
  },

  // — History: what finished, failed or was cancelled —
  async loadHistory() {
    const res = await apiFetch(`${API.DOWNLOAD}/history`);
    if (!res.success) return;
    const sig = JSON.stringify(res.data.map(i => [i.id, i.status, i.missing]));
    if (sig === this._historySig) return; // nothing changed: leave the list (and focus) alone
    this._historySig = sig;
    $('historyHead').hidden = res.data.length === 0;
    $('historyList').innerHTML = res.data.map(i => this.historyCard(i)).join('');
  },

  historyCard(item) {
    const btn = (action, ic, label, cls = '') =>
      `<button class="btn-round ${cls}" data-history="${action}" title="${label}" aria-label="${label}">${icon(ic)}</button>`;
    const done = item.status === 'completed' && !item.missing;
    const when = formatDate(item.completed_at || item.started_at || item.created_at);
    const note = item.status === 'failed' ? item.error_message
      : item.missing ? 'The file was moved or deleted.' : '';
    return `
      <article class="item-card past" data-id="${esc(item.id)}">
        ${thumb(item)}
        <div class="item-main">
          <div class="item-title" title="${esc(item.title)}">${esc(item.title)}</div>
          <div class="item-meta">
            <span class="pill ${item.status}">${STATUS[item.status]?.label || esc(item.status)}</span>
            <span>${esc(FORMAT_LABEL[item.format] || String(item.format).toUpperCase())}</span>
            ${item.total_bytes ? `<span>${formatBytes(item.total_bytes)}</span>` : ''}
            <span>${esc(when)}</span>
          </div>
          ${note ? `<div class="item-error">${esc(note)}</div>` : ''}
        </div>
        <div class="item-actions">
          ${done && isLocal ? btn('reveal', 'folder_open', 'Show in folder') : ''}
          ${done ? `<a class="btn-round" href="${API.DOWNLOAD}/file/${esc(item.id)}" download title="Save to this device" aria-label="Save to this device">${icon('download')}</a>` : ''}
          ${['failed', 'cancelled'].includes(item.status) ? btn('retry', 'restart_alt', 'Try again', 'go') : ''}
        </div>
      </article>`;
  },

  async historyAct(action, id) {
    const res = action === 'reveal'
      ? await apiFetch(`${API.SYSTEM}/reveal/${id}`, { method: 'POST' })
      : await apiFetch(`${API.DOWNLOAD}/retry/${id}`, { method: 'POST', body: { browser: Prefs.browser } });
    if (!res.success) Toast.error(res.error);
    else if (action === 'retry') Toast.info('Trying again.');
    this._historySig = '';
    this.load();
  },

  async clearHistory() {
    const ok = await UIModal.confirm({
      title: 'Clear the history?',
      message: 'The list is emptied. The files you downloaded stay where they are.',
      icon: 'history',
      confirmText: 'Clear history'
    });
    if (!ok) return;
    const res = await apiFetch(`${API.DOWNLOAD}/history/clear`, { method: 'POST' });
    if (!res.success) return Toast.error(res.error);
    this._historySig = '';
    this.loadHistory();
  },

  card(item) {
    const pct = item.progress || 0;
    // A cut is fetched through ffmpeg, which reports no percentage: show that it is moving
    const unknown = (item.clip_start > 0 || item.clip_end > 0) && pct === 0 && item.status === 'downloading';
    const btn = (action, ic, label, cls = '') =>
      `<button class="btn-round ${cls}" data-action="${action}" title="${label}" aria-label="${label}">${icon(ic)}</button>`;
    return `
      <article class="item-card tilt" data-tilt="2.5" data-id="${esc(item.id)}">
        ${thumb(item)}
        <div class="item-main">
          <div class="item-title" title="${esc(item.title)}">${esc(item.title)}</div>
          <div class="item-meta">
            <span class="pill ${item.status}" data-f="status">${STATUS[item.status]?.label || esc(item.status)}</span>
            <span>${esc(FORMAT_LABEL[item.format] || String(item.format).toUpperCase())}</span>
            <span data-f="info">${esc(describe(item))}</span>
          </div>
          <div class="progress${unknown ? ' unknown' : ''}"><div class="progress-fill" data-f="fill" style="width:${pct}%"></div></div>
        </div>
        <div class="item-percent" data-f="percent">${unknown ? '' : `${Math.floor(pct)}%`}</div>
        <div class="item-actions">
          ${['downloading', 'waiting'].includes(item.status) ? btn('pause', 'pause', 'Pause') : ''}
          ${item.status === 'paused' ? btn('resume', 'play_arrow', 'Resume', 'go') : ''}
          ${btn('cancel', 'close', 'Cancel', 'danger')}
        </div>
      </article>`;
  },

  updateItemProgress(data) {
    const card = document.querySelector(`#queueList [data-id="${data.id}"]`);
    if (!card) return;
    const f = name => card.querySelector(`[data-f="${name}"]`);
    const unknown = card.querySelector('.progress.unknown');
    if (unknown && (data.percent > 0 || data.status !== 'downloading')) unknown.classList.remove('unknown');
    f('fill').style.width = `${data.percent || 0}%`;
    f('percent').textContent = card.querySelector('.progress.unknown') ? '' : `${Math.floor(data.percent || 0)}%`;
    f('info').textContent = describe(data);
    f('status').textContent = STATUS[data.status]?.label || data.status;
    f('status').className = `pill ${data.status}`;
    if (data.status !== 'downloading') card.querySelector('[data-action="pause"]')?.remove();
  },

  async act(action, id) {
    if (action === 'cancel') {
      const ok = await UIModal.confirm({
        title: 'Cancel this download?',
        message: 'The part downloaded so far will be deleted.',
        icon: 'cancel',
        confirmText: 'Cancel download',
        cancelText: 'Keep it'
      });
      if (!ok) return;
    }
    const res = await apiFetch(`${API.DOWNLOAD}/${action}/${id}`, { method: 'POST' });
    if (!res.success) Toast.error(res.error);
    this.load();
  },

  async all(action, done) {
    const res = await apiFetch(`${API.DOWNLOAD}/${action}`, { method: 'POST' });
    if (res.success) Toast.info(`${res.count} download${res.count === 1 ? '' : 's'} ${done}.`);
    else Toast.error(res.error);
    this.load();
  }
};

// ─── Settings ───────────────────────────────────────────────────────────────
const Settings = {
  init() {
    [['prefType', 'default_type', Prefs.type], ['prefVideo', 'video_default', Prefs.video], ['prefBitrate', 'audio_bitrate', Prefs.bitrate], ['prefBrowser', 'cookies_browser', Prefs.browser]]
      .forEach(([id, key, value]) => {
        $(id).value = value;
        $(id).addEventListener('change', (e) => { Prefs.set(key, e.target.value); Toast.success('Saved.'); });
      });

    if (!isLocal) $('folderRow').hidden = true; // files are saved on the server's computer
    this.showFolder();
    $('prefFolder').addEventListener('change', async (e) => {
      const mode = e.target.value;
      if (mode === 'pick') {
        const folder = await this.pickFolder();
        if (folder) Prefs.set('folder', folder);
      } else {
        Prefs.set('folder', mode === 'ask' ? '' : mode);
      }
      this.showFolder();
    });
    $('triggerResetBtn').addEventListener('click', () => this.reset());
  },

  showFolder() {
    const f = Prefs.folder;
    const custom = f && f !== 'default';
    $('prefFolderCustom').hidden = !custom;
    $('prefFolderCustom').value = f;
    $('prefFolderCustom').textContent = f;
    $('prefFolder').value = f || 'ask';
  },

  /** Native folder picker: the path, null if closed, or '' (default folder) if there is no picker */
  async pickFolder() {
    const res = await apiFetch(`${API.SYSTEM}/dialog/folder`);
    if (res.success) return res.path;
    if (res.error === 'Cancelled') return null;
    Toast.warning('The folder picker is not available, so the default downloads folder is used.');
    return '';
  },

  async reset() {
    const ok = await UIModal.confirm({
      title: 'Reset the app?',
      message: 'This stops all downloads, empties the queue, clears your settings, and deletes the files in the app’s own downloads folder. Files you saved to other folders are kept. This cannot be undone.',
      icon: 'delete_forever',
      confirmText: 'Reset everything',
      typeToConfirm: 'RESET'
    });
    if (!ok) return;
    const res = await apiFetch(`${API.SYSTEM}/reset`, { method: 'POST' });
    if (!res.success) return Toast.error(res.error);
    localStorage.clear();
    location.reload();
  }
};

/** Open the app with ?url=... or ?v=... to analyze a link straight away */
function checkUrlParams() {
  const params = new URLSearchParams(location.search);
  const link = params.get('url') || params.get('v');
  if (!link) return;
  history.replaceState({}, document.title, location.pathname);
  $('urlInput').value = link;
  Downloader.analyze();
}

// ─── Depth: pointer-driven 3D tilt ──────────────────────────────────────────
// One delegated listener and one animation frame per pointer move: surfaces marked
// .tilt lean toward the cursor, and the hero scene and backdrop drift with it.
const Depth = {
  init() {
    const fine = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!fine || calm) return;
    // Only these two read the page-wide pointer position, so only they are restyled
    const scenes = qsa('.ambient-bg');
    let current = null;
    let lampX = '';
    let lampY = '';
    let button = null;
    let frame = 0;
    let last = null;

    const apply = () => {
      frame = 0;
      const e = last;
      // Whole-page parallax, -1..1 from the centre of the window
      const px = ((e.clientX / innerWidth) * 2 - 1).toFixed(2);
      const py = ((e.clientY / innerHeight) * 2 - 1).toFixed(2);
      // The cursor is the lamp: every shadow on the page falls away from it. Updated in
      // coarse steps, so the whole page is restyled only a few times per sweep.
      const lx = (Math.round(px * 8) / 8).toFixed(3);
      const ly = (Math.round(py * 8) / 8).toFixed(3);
      if (lx !== lampX || ly !== lampY) {
        lampX = lx; lampY = ly;
        document.documentElement.style.setProperty('--sx', lx);
        document.documentElement.style.setProperty('--sy', ly);
      }
      scenes.forEach(el => { el.style.setProperty('--px', px); el.style.setProperty('--py', py); });

      // Buttons lean toward the cursor too, more sharply than panels
      const btn = e.target.closest?.('button:not(:disabled)') || null;
      if (button && button !== btn) this.releaseButton(button);
      button = btn;
      if (btn) {
        const b = btn.getBoundingClientRect();
        const bx = (e.clientX - b.left) / b.width - 0.5;
        const by = (e.clientY - b.top) / b.height - 0.5;
        // small round buttons can turn further than wide ones without looking warped
        const reach = b.width > 160 ? 9 : 16;
        btn.style.setProperty('--by', `${(bx * 2 * reach).toFixed(1)}deg`);
        btn.style.setProperty('--bx', `${(-by * 2 * reach).toFixed(1)}deg`);
      }

      const el = e.target.closest?.('.tilt') || null;
      if (current && current !== el) this.release(current);
      current = el;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width;
      const y = (e.clientY - r.top) / r.height;
      const max = parseFloat(el.dataset.tilt) || 4;
      el.style.setProperty('--ry', `${((x - 0.5) * 2 * max).toFixed(2)}deg`);
      el.style.setProperty('--rx', `${((0.5 - y) * 2 * max).toFixed(2)}deg`);
      el.style.setProperty('--mx', `${(x * 100).toFixed(1)}%`);
      el.style.setProperty('--my', `${(y * 100).toFixed(1)}%`);
      el.classList.add('tilting');
    };

    document.addEventListener('pointermove', (e) => {
      last = e;
      if (!frame) frame = requestAnimationFrame(apply);
    }, { passive: true });
    document.addEventListener('pointerleave', () => {
      if (current) this.release(current);
      if (button) this.releaseButton(button);
      current = button = null;
    });
  },

  releaseButton(el) {
    ['--bx', '--by'].forEach(p => el.style.removeProperty(p));
  },

  /** Every click gets a press-and-spring-back, on touch screens as well */
  clicks() {
    if (Fx.calm) return;
    document.addEventListener('click', (e) => {
      const btn = e.target.closest?.('button');
      if (!btn || btn.disabled) return;
      btn.classList.remove('clicked');
      void btn.offsetWidth; // restart the animation on a fast second click
      btn.classList.add('clicked');
    });
    document.addEventListener('animationend', (e) => {
      if (e.animationName === 'click-pop') e.target.classList.remove('clicked');
    });
  },

  release(el) {
    el.classList.remove('tilting');
    ['--rx', '--ry'].forEach(p => el.style.removeProperty(p));
  }
};

// ─── Effects: genie ─────────────────────────────────────────────────────────
// A short one-shot animation on a layer above the page. Skipped when the system asks for
// reduced motion; it never blocks a click.
const Fx = {
  calm: window.matchMedia('(prefers-reduced-motion: reduce)').matches,

  /** Squeeze a copy of `from` into a funnel and pour it into `to`, like a window minimizing */
  genie(from, to) {
    if (this.calm || !from || !to || !from.animate) return Promise.resolve();
    const a = from.getBoundingClientRect();
    const b = to.getBoundingClientRect();
    if (!a.width || !b.width) return Promise.resolve();
    const ghost = document.createElement('div');
    ghost.className = 'genie-ghost';
    const poster = from.querySelector?.('img')?.currentSrc;
    if (poster) ghost.style.backgroundImage = `url("${poster.replace(/"/g, '%22')}")`;
    Object.assign(ghost.style, { left: `${a.left}px`, top: `${a.top}px`, width: `${a.width}px`, height: `${a.height}px` });
    $('fxLayer').appendChild(ghost);

    const dx = b.left + b.width / 2 - (a.left + a.width / 2);
    const dy = b.top + b.height / 2 - (a.top + a.height / 2);
    // The narrow end of the funnel points at the target: left or right edge, whichever is nearer
    const toLeft = dx < 0;
    const wide = 'polygon(0 0, 100% 0, 100% 100%, 0 100%)';
    const funnel = toLeft ? 'polygon(0 38%, 100% 0, 100% 100%, 0 62%)' : 'polygon(0 0, 100% 38%, 100% 62%, 0 100%)';
    const thread = toLeft ? 'polygon(0 47%, 100% 40%, 100% 60%, 0 53%)' : 'polygon(0 40%, 100% 47%, 100% 53%, 0 60%)';
    const done = ghost.animate([
      { transform: 'translate(0, 0) scale(1)', clipPath: wide, opacity: 0.95 },
      { transform: `translate(${dx * 0.18}px, ${dy * 0.18}px) scale(0.92, 0.86)`, clipPath: funnel, opacity: 0.95, offset: 0.35 },
      { transform: `translate(${dx}px, ${dy}px) scale(0.06, 0.05)`, clipPath: thread, opacity: 0.4 }
    ], { duration: 560, easing: 'cubic-bezier(0.55, 0, 0.75, 0.25)', fill: 'forwards' }).finished;
    return done.catch(() => {}).then(() => {
      ghost.remove();
      to.classList.remove('genie-hit');
      void to.offsetWidth;
      to.classList.add('genie-hit');
    });
  }
};

// ─── Motion: counting numbers ───────────────────────────────────────────────
const Motion = {
  /** Numbers roll to their new value instead of jumping */
  count(el, to) {
    to = Number(to) || 0;
    const from = Number(el.dataset.n ?? el.textContent) || 0;
    el.dataset.n = to;
    if (Fx.calm || from === to || document.hidden) { el.textContent = to; return; }
    const start = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - start) / 520);
      el.textContent = Math.round(from + (to - from) * (1 - Math.pow(1 - t, 3)));
      if (t < 1 && Number(el.dataset.n) === to) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    el.classList.remove('bump');
    void el.offsetWidth;
    el.classList.add('bump');
  }
};

// ─── About: which sites are supported ───────────────────────────────────────
const About = {
  _loaded: false,

  init() {
    $('siteSearch').addEventListener('input', debounce(() => this.search(), 220));
  },

  async load() {
    if (this._loaded) return;
    const res = await apiFetch(`${API.SYSTEM}/sites`);
    if (!res.success) return;
    this._loaded = true;
    $('siteCount').textContent = `${res.count.toLocaleString()} sites have a dedicated extractor. Type a name to check yours. Sites that are not listed still work for images, files and plain pages.`;
    $('ytdlpVersion').textContent = `Installed version: ${res.version}.`;
  },

  async search() {
    const q = $('siteSearch').value.trim();
    const box = $('siteMatches');
    if (q.length < 2) { box.innerHTML = ''; return; }
    const res = await apiFetch(`${API.SYSTEM}/sites?q=${encodeURIComponent(q)}`);
    if (q !== $('siteSearch').value.trim()) return; // a newer search is already running
    if (!res.success) { box.innerHTML = `<li class="miss">${esc(res.error)}</li>`; return; }
    box.innerHTML = res.matches.length
      ? res.matches.map(m => `<li class="${m.broken ? 'miss' : 'hit'}">${esc(m.name)}${m.broken ? ' (currently broken)' : ''}</li>`).join('')
      : '<li class="miss">No dedicated extractor. Paste the link anyway: images, files and the page itself can still be saved.</li>';
  }
};

// ─── 3D earth ───────────────────────────────────────────────────────────────
// A real globe: NASA's Blue Marble satellite image wrapped onto a sphere, pixel by pixel,
// with sunlight, a night side and an atmosphere. No 3D library: each pixel of the disc knows
// which point of the map it shows, and spinning only shifts that lookup sideways.
const Globe = {
  init() {
    const canvas = $('globe');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const S = 360;             // drawing size in pixels (the canvas is scaled by CSS)
    const R = 142;             // radius of the planet (room is left around it for the orbits)
    const C = S / 2;
    const TW = 1024, TH = 512; // texture size; the width is a power of two for cheap wrapping
    const TILT = 0.41;         // the axis leans 23.5°, like the real one
    canvas.width = canvas.height = S;

    // For every pixel on the disc: its map row, its map column at spin 0, and how lit it is
    // (typed arrays sized for the whole square; only the first `count` entries are used)
    const index = new Uint32Array(S * S);
    const rowOf = new Uint32Array(S * S);
    const colOf = new Uint16Array(S * S);
    const light = new Uint16Array(S * S);
    let count = 0;
    const ct = Math.cos(TILT), st = Math.sin(TILT);
    const sun = [-0.55, 0.45, 0.7]; // upper left, a little toward the viewer
    const sunLen = Math.hypot(...sun);
    for (let py = 0; py < S; py++) {
      for (let px = 0; px < S; px++) {
        const x = (px - C) / R, y = (C - py) / R;
        const d = x * x + y * y;
        if (d > 1) continue;
        const z = Math.sqrt(1 - d);
        // undo the tilt to find the point in the planet's own frame
        const wy = y * ct + z * st;
        const wz = -y * st + z * ct;
        const lat = Math.asin(Math.max(-1, Math.min(1, wy)));
        const lon = Math.atan2(x, wz);
        index[count] = (py * S + px) * 4;
        rowOf[count] = Math.min(TH - 1, Math.floor((0.5 - lat / Math.PI) * TH)) * TW;
        colOf[count] = Math.floor((lon / (2 * Math.PI) + 0.5) * TW);
        // daylight with a soft terminator; the night side keeps a little glow so it is not a hole
        const day = (x * sun[0] + y * sun[1] + z * sun[2]) / sunLen;
        const edge = Math.min(1, (1 - Math.sqrt(d)) * 14); // smooth the rim
        light[count++] = Math.round((0.16 + 0.98 * Math.max(0, Math.min(1, day * 1.5 + 0.25))) * 256) * edge;
      }
    }
    const frameData = ctx.createImageData(S, S);
    const out = frameData.data;
    let tex = null;

    // Arcs between random places on land: downloads on their way
    const LAND = [[-125, -70, 30, 50], [-80, -40, -25, 5], [-5, 40, 40, 60], [-10, 40, -25, 30], [60, 120, 22, 55], [72, 88, 10, 28], [115, 150, -35, -18]];
    const place = () => {
      const [w, e, s0, n] = LAND[(Math.random() * LAND.length) | 0];
      const lon = (w + Math.random() * (e - w)) / 57.29578;
      const lat = (s0 + Math.random() * (n - s0)) / 57.29578;
      return [Math.sin(lon) * Math.cos(lat), Math.sin(lat), Math.cos(lon) * Math.cos(lat)];
    };
    const newArc = () => ({ a: place(), b: place(), t: 0, speed: 0.005 + Math.random() * 0.004 });
    const arcs = Array.from({ length: 4 }, (_, i) => ({ ...newArc(), t: i / 4 }));

    // Satellites: each on its own tilted orbit, passing in front of and behind the planet
    const sats = [
      { a: 0.4, speed: 0.0028, incl: 0.9, node: 0.5, r: 1.15 },
      { a: 3.3, speed: -0.002, incl: -0.45, node: 2.1, r: 1.12 },
      { a: 5.1, speed: 0.0015, incl: 1.45, node: -0.8, r: 1.17 }
    ];
    const satAt = (sat, a) => {
      // a point on a circle, tipped by the orbit's inclination, turned to where it crosses the equator
      const x0 = Math.cos(a), y0 = Math.sin(a) * Math.sin(sat.incl), z0 = Math.sin(a) * Math.cos(sat.incl);
      const cn = Math.cos(sat.node), sn = Math.sin(sat.node);
      const x = x0 * cn + z0 * sn, z = -x0 * sn + z0 * cn;
      return [x * sat.r, (y0 * ct - z * st) * sat.r, (y0 * st + z * ct) * sat.r];
    };
    /** A small spacecraft: a foil-wrapped body, a dish, and two blue solar wings */
    const drawSat = (x, y, angle, scale, alpha) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.scale(scale, scale);
      ctx.globalAlpha = alpha;
      for (const side of [-1, 1]) {
        ctx.fillStyle = '#c9ccd4'; // the boom holding a wing
        ctx.fillRect(side * 4, -0.6, side * 3, 1.2);
        ctx.fillStyle = '#1f4fa8';
        ctx.fillRect(side > 0 ? 7 : -18, -4, 11, 8);
        ctx.strokeStyle = 'rgba(160, 200, 255, 0.75)'; // cell lines
        ctx.lineWidth = 0.5;
        for (let i = 1; i < 4; i++) {
          const cx = (side > 0 ? 7 : -18) + i * 2.75;
          ctx.beginPath(); ctx.moveTo(cx, -4); ctx.lineTo(cx, 4); ctx.stroke();
        }
        ctx.beginPath(); ctx.moveTo(side > 0 ? 7 : -18, 0); ctx.lineTo(side > 0 ? 18 : -7, 0); ctx.stroke();
      }
      ctx.fillStyle = '#e8c56a'; // gold foil
      ctx.fillRect(-4, -5, 8, 10);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.fillRect(-4, -5, 3, 10);
      ctx.fillStyle = '#f2f3f6'; // dish, pointing at the ground
      ctx.beginPath(); ctx.arc(0, 7.5, 3.4, Math.PI, 0); ctx.fill();
      ctx.strokeStyle = '#f2f3f6';
      ctx.lineWidth = 0.8;
      ctx.beginPath(); ctx.moveTo(0, -5); ctx.lineTo(0, -9); ctx.stroke(); // antenna
      ctx.restore();
    };

    let spin = 1.2;
    let accent = '#ff7354';
    const project = ([x, y, z]) => {
      const cs = Math.cos(spin), sn = Math.sin(spin);
      const x1 = x * cs + z * sn;
      const z1 = -x * sn + z * cs;
      return [C + x1 * R, C - (y * ct - z1 * st) * R, y * st + z1 * ct];
    };

    const draw = () => {
      if (tex) {
        const shift = (TW - (Math.round((spin / (2 * Math.PI)) * TW) % TW)) % TW;
        for (let i = 0; i < count; i++) {
          const t = (rowOf[i] + ((colOf[i] + shift) & (TW - 1))) * 4;
          const o = index[i];
          const l = light[i];
          out[o] = (tex[t] * l) >> 8;
          out[o + 1] = (tex[t + 1] * l) >> 8;
          out[o + 2] = (tex[t + 2] * l) >> 8;
          out[o + 3] = l > 40 ? 255 : l * 6;
        }
        ctx.putImageData(frameData, 0, 0);
      } else {
        ctx.clearRect(0, 0, S, S);
        ctx.fillStyle = '#0b1a33';
        ctx.beginPath();
        ctx.arc(C, C, R, 0, 6.2832);
        ctx.fill();
      }

      // Atmosphere: a thin blue rim, brighter toward the sun
      ctx.globalCompositeOperation = 'lighter';
      let g = ctx.createRadialGradient(C, C, R * 0.86, C, C, R * 1.12);
      g.addColorStop(0, 'rgba(90, 160, 255, 0)');
      g.addColorStop(0.72, 'rgba(90, 160, 255, 0.34)');
      g.addColorStop(1, 'rgba(90, 160, 255, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, S, S);
      g = ctx.createRadialGradient(C - R * 0.5, C - R * 0.45, 0, C - R * 0.5, C - R * 0.45, R * 0.9);
      g.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
      g.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(C, C, R, 0, 6.2832);
      ctx.fill();
      ctx.globalCompositeOperation = 'source-over';

      // Satellites (hidden while the planet is between them and the viewer)
      for (const sat of sats) {
        const [x, y, z] = satAt(sat, sat.a);
        if (z < 0 && Math.hypot(x, y) < 1.02) continue;
        const [nx, ny] = satAt(sat, sat.a + Math.sign(sat.speed) * 0.05);
        const near = 1 + z * 0.22; // larger on the near side of its orbit
        drawSat(C + x * R, C - y * R, Math.atan2(-(ny - y), nx - x), 0.72 * near, z < 0 ? 0.55 : 1);
        // a blinking position light
        if (Math.sin(sat.a * 30) > 0.6) {
          ctx.fillStyle = '#ff5a4d';
          ctx.beginPath(); ctx.arc(C + x * R, C - y * R, 1.4 * near, 0, 6.2832); ctx.fill();
        }
      }

      // Arcs, with a bright head
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      for (const arc of arcs) {
        const head = Math.min(1, arc.t);
        const tail = Math.max(0, arc.t - 0.4);
        let prev = null;
        for (let k = 0; k <= 16; k++) {
          const u = tail + ((head - tail) * k) / 16;
          const v = [0, 1, 2].map(i => arc.a[i] + (arc.b[i] - arc.a[i]) * u);
          const len = Math.hypot(v[0], v[1], v[2]) || 1;
          const lift = 1.02 + Math.sin(Math.PI * u) * 0.26;
          const pt = project(v.map(c => (c / len) * lift));
          if (prev && pt[2] > 0 && prev[2] > 0) {
            ctx.globalAlpha = (k / 16) * 0.95;
            ctx.strokeStyle = k > 13 ? '#fff' : accent;
            ctx.beginPath();
            ctx.moveTo(prev[0], prev[1]);
            ctx.lineTo(pt[0], pt[1]);
            ctx.stroke();
          }
          prev = pt;
        }
      }
      ctx.globalAlpha = 1;
    };

    let running = false;
    let visible = false;
    let frame = 0;
    let pull = 0;
    const tick = () => {
      spin += 0.0035 + pull * 0.004;
      for (const arc of arcs) {
        arc.t += arc.speed;
        if (arc.t > 1.3) Object.assign(arc, newArc());
      }
      for (const sat of sats) sat.a += sat.speed;
      draw();
      frame = requestAnimationFrame(tick);
    };
    const setRunning = () => {
      const on = visible && !Fx.calm && !document.hidden;
      if (on === running) return;
      running = on;
      if (on) frame = requestAnimationFrame(tick);
      else cancelAnimationFrame(frame);
    };
    const readTheme = () => {
      const c = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
      if (/^#[0-9a-f]{6}$/i.test(c)) accent = c;
    };

    readTheme();
    draw();
    const img = new Image();
    img.onload = () => {
      const off = document.createElement('canvas');
      off.width = TW;
      off.height = TH;
      const octx = off.getContext('2d', { willReadFrequently: true });
      octx.drawImage(img, 0, 0, TW, TH);
      tex = octx.getImageData(0, 0, TW, TH).data;
      draw();
    };
    img.decoding = 'async';
    img.fetchPriority = 'low'; // decoration: it must not compete with the stylesheet and script
    img.src = canvas.dataset.src || 'earth.jpg';

    document.addEventListener('modechange', () => requestAnimationFrame(() => { readTheme(); if (!running) draw(); }));
    new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; setRunning(); }).observe(canvas);
    document.addEventListener('visibilitychange', setRunning);
    document.addEventListener('pointermove', (e) => { pull = (e.clientX / innerWidth) * 2 - 1; }, { passive: true });
  }
};

document.addEventListener('DOMContentLoaded', () => {
  qsa('.lettering').forEach(el => Ice.letters(el));
  About.init();
  // The earth is decoration: it is set up once the page is usable
  (window.requestIdleCallback || ((fn) => setTimeout(fn, 60)))(() => Globe.init(), { timeout: 800 });
  Depth.init();
  Depth.clicks();
  Theme.init();
  Nav.init();
  Downloader.init();
  VideoPlayer.init();
  QueueUI.init();
  Settings.init();
  SocketClient.init();
  QueueUI.load();
  checkUrlParams();
});
