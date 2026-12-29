/* Sonic YT Downloader — client */

'use strict';

const API = {
  ANALYZE:  '/api/analyze',
  DOWNLOAD: '/api/download',
  QUEUE:    '/api/download/queue',
  STATS:    '/api/stats',
  HISTORY:  '/api/history',
  SYSTEM:   '/api/system'
};

const AUDIO_OPTIONS = [
  // bps = bytes per second, for the size estimate
  { ext: 'mp3',  bitrate: '320', name: '320 kbps MP3', desc: 'Best MP3 quality',            bps: 40000 },
  { ext: 'mp3',  bitrate: '256', name: '256 kbps MP3', desc: 'High quality',                bps: 32000 },
  { ext: 'mp3',  bitrate: '192', name: '192 kbps MP3', desc: 'Standard quality',            bps: 24000 },
  { ext: 'mp3',  bitrate: '128', name: '128 kbps MP3', desc: 'Small file',                  bps: 16000 },
  { ext: 'm4a',  bitrate: '256', name: 'M4A (AAC)',    desc: 'Great on Apple devices',      bps: 32000 },
  { ext: 'opus', bitrate: '160', name: 'Opus',         desc: 'Best quality for its size',   bps: 20000 },
  { ext: 'flac', bitrate: '',    name: 'FLAC',         desc: 'Lossless, large file',        bps: 90000 },
  { ext: 'wav',  bitrate: '',    name: 'WAV',          desc: 'Uncompressed, very large',    bps: 192000 }
];

// ─── Helpers ────────────────────────────────────────────────────────────────
const $ = id => document.getElementById(id);
const qsa = (sel, root = document) => [...root.querySelectorAll(sel)];
const icon = name => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;

/** Titles come from YouTube: never put them into innerHTML unescaped */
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

/** Show the icon of the media type when a thumbnail fails to load */
function thumb(item) {
  const fallback = item.file_type === 'audio' ? 'music_note' : 'movie';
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
  get folder() { return this.get('folder', ''); }
};

// ─── Ice lettering (drawn by .ice in styles.css) ────────────────────────────
const Ice = {
  _wrap(text, inner) {
    return `<span class="sr-only">${esc(text)}</span><span aria-hidden="true">${inner}</span>`;
  },
  /** One block of ice per letter, for the app's own headings */
  letters(el) {
    const text = el.textContent.trim();
    el.innerHTML = this._wrap(text, text.split(' ').map(word => `<span class="word">${
      [...word].map(ch => `<i class="ice" data-c="${esc(ch)}">${esc(ch)}</i>`).join('')
    }</span>`).join(' '));
  },
  /** One block per word: safe for scripts such as Hindi, whose letters join up */
  words(text) {
    const t = String(text ?? '');
    return this._wrap(t, t.split(/\s+/).filter(Boolean).map(w => `<i class="ice" data-c="${esc(w)}">${esc(w)}</i>`).join(' '));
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
    if (section === 'history') HistoryUI.load();
  }
};

// ─── Dark and light wood (theme.js applies the saved choice before first paint) ──
const Theme = {
  MODES: [['auto', 'Automatic', 'contrast'], ['dark', 'Black wood', 'dark_mode'], ['light', 'Light wood', 'light_mode']],

  init() {
    const box = $('modePicker');
    box.innerHTML = this.MODES.map(([key, label, ic]) =>
      `<button type="button" class="swatch" value="${key}">${icon(ic)}<span>${label}</span></button>`).join('');
    box.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (btn) this.set(btn.value);
    });
    $('modeBtn').addEventListener('click', () => this.set(this.current === 'dark' ? 'light' : 'dark'));
    document.addEventListener('modechange', () => this.show());
    this.show();
  },

  get current() { return document.documentElement.dataset.mode; },

  set(mode) {
    localStorage.setItem('sonic_mode', mode);
    window.applyMode();
  },

  show() {
    const saved = localStorage.getItem('sonic_mode') || 'auto';
    qsa('#modePicker button').forEach(b => b.setAttribute('aria-pressed', b.value === saved));
    const next = this.current === 'dark' ? 'light' : 'dark';
    $('modeBtn').innerHTML = `${icon(`${next}_mode`)}<span>${next === 'dark' ? 'Dark' : 'Light'} mode</span>`;
    $('modeBtn').setAttribute('aria-label', `Switch to ${next} mode`);
  }
};

// ─── Live updates ───────────────────────────────────────────────────────────
const SocketClient = {
  init() {
    if (typeof io === 'undefined') return this._status('disconnected', 'Offline');
    const socket = io();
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
      if (Nav.currentSection === 'history') HistoryUI.load();
    });
    socket.on('download-failed', (data) => {
      Toast.error(`${data.title}: ${data.error}`);
      if (Nav.currentSection === 'history') HistoryUI.load();
    });
    ['download-paused', 'download-cancelled'].forEach(ev => socket.on(ev, ({ id }) => LiveBar.remove(id)));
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

/** Playlists, albums and channels: links that hold many videos */
function isListUrl(url) {
  try {
    return /^\/(playlist|browse\/|@|channel\/|c\/|user\/)/.test(new URL(url).pathname);
  } catch { return false; }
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
    const toggleClear = () => { $('urlClearBtn').hidden = !input.value; };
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

    // The chips choose what you want to download, then wait for a link
    qsa('.category-pill').forEach(pill => pill.addEventListener('click', () => {
      const { type, hint } = pill.dataset;
      qsa('.category-pill').forEach(p => p.setAttribute('aria-pressed', p === pill));
      this._wanted = type;
      input.placeholder = hint;
      input.focus();
      if (this.meta) this.setType(type);
      if (this.playlist) { $('playlistType').value = type; this.fillPlaylistQuality(); }
    }));

    $('tabVideo').addEventListener('click', () => this.setType('video'));
    $('tabAudio').addEventListener('click', () => this.setType('audio'));
    $('downloadBtn').addEventListener('click', () => this.downloadOne());
    $('quickPlayBtn').addEventListener('click', () => this.preview());
    $('openPlaylistBtn').addEventListener('click', () => this.analyze(true));

    $('playlistType').addEventListener('change', () => this.fillPlaylistQuality());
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
  },

  async analyze(asPlaylist = false) {
    if (this._busy) return;
    const input = $('urlInput');
    const url = normalizeUrl(input.value);
    if (!url) {
      input.focus();
      return Toast.warning('Paste a YouTube link first.');
    }
    input.value = url;
    $('urlClearBtn').hidden = false;

    const isPlaylist = asPlaylist || isListUrl(url);
    const btn = $('analyzeBtn');
    this._busy = true;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span><span>Looking...</span>';
    try {
      const res = await apiFetch(API.ANALYZE, { method: 'POST', body: { url, isPlaylist, browser: Prefs.browser } });
      if (!res.success) throw new Error(res.error);
      this.clear();
      if (res.type === 'playlist') this.renderPlaylist(res);
      else this.renderVideo(res.data, url);
    } catch (err) {
      Toast.error(err.message);
    } finally {
      this._busy = false;
      btn.disabled = false;
      btn.innerHTML = `${icon('search')}<span>Analyze</span>`;
    }
  },

  // — One video —
  renderVideo(meta, url) {
    this.meta = meta;
    $('metaTitle').innerHTML = Ice.words(meta.title);
    $('metaAuthor').textContent = meta.author || 'Unknown channel';
    $('metaViews').textContent = `${formatViews(meta.viewCount)} views`;
    $('metaDurStr').textContent = meta.isLive ? 'Live' : formatDuration(meta.duration);
    $('metaDescription').textContent = meta.description || '';
    $('metaTypeBadge').textContent = meta.isLive ? 'Live' : 'Video';
    $('metaThumbnail').src = meta.thumbnail || '';

    let inList = false;
    try { inList = new URL(url).searchParams.has('list'); } catch { /* not a full link */ }
    $('openPlaylistBtn').hidden = !inList;

    this.renderFormats();
    this.setType(this._wanted || Prefs.type);
    $('analysisPanel').classList.remove('hidden');
    $('analysisPanel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  },

  renderFormats() {
    const { videoFormats = [], duration } = this.meta;
    const top = videoFormats[0];
    const video = [
      { formatId: 'best', ext: 'mp4', name: 'Best quality', desc: top ? `Highest available, ${top.label}` : 'Highest available', size: 'Auto' },
      ...videoFormats.map(f => ({
        ...f, name: f.label, desc: f.ext.toUpperCase(), size: f.filesize ? formatBytes(f.filesize) : '—'
      }))
    ];
    this._cards($('videoFormatsScroller'), video, 0, (f) => { this.videoFormat = f; });

    const audio = AUDIO_OPTIONS.map(o => ({ ...o, size: duration ? `~${formatBytes(duration * o.bps)}` : o.ext.toUpperCase() }));
    const start = Math.max(0, audio.findIndex(o => o.ext === 'mp3' && o.bitrate === Prefs.bitrate));
    this._cards($('audioFormatsScroller'), audio, start, (f) => { this.audioFormat = f; });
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
      card.innerHTML = `<span class="format-name">${esc(o.name)}<small>${esc(o.desc)}</small></span><span class="format-size">${esc(o.size)}</span>`;
      card.addEventListener('click', () => pick(i));
      box.appendChild(card);
    });
    pick(selected);
  },

  setType(type) {
    this.type = type;
    qsa('.tab-btn').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === type));
    $('videoFormatsScroller').classList.toggle('hidden', type !== 'video');
    $('audioFormatsScroller').classList.toggle('hidden', type !== 'audio');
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
    const f = audio ? this.audioFormat : this.videoFormat;
    this._submit($('downloadBtn'), folder => apiFetch(API.DOWNLOAD, {
      method: 'POST',
      body: {
        url, title, author, thumbnail, duration,
        format: f.ext,
        quality: audio ? 'best' : f.formatId,
        bitrate: audio ? f.bitrate : '',
        file_type: this.type,
        download_path: folder,
        browser: Prefs.browser
      }
    }));
  },

  // — Playlist —
  renderPlaylist({ title, items }) {
    this.playlist = { title, items };
    $('playlistTitle').innerHTML = Ice.words(title);
    $('playlistItems').innerHTML = items.map((it, i) => `
      <label class="playlist-row">
        <input type="checkbox" checked data-i="${i}">
        <span class="playlist-num">${i + 1}</span>
        ${thumb({ thumbnail: it.thumbnail })}
        <span class="playlist-name">${esc(it.title)}<small>${esc(it.author)}</small></span>
        <span class="playlist-dur">${it.duration ? formatDuration(it.duration) : ''}</span>
      </label>`).join('');
    $('playlistAll').checked = true;
    $('playlistType').value = this._wanted || Prefs.type;
    this.fillPlaylistQuality();
    this.countSelected();
    $('playlistPanel').classList.remove('hidden');
    $('playlistPanel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  },

  fillPlaylistQuality() {
    const audio = $('playlistType').value === 'audio';
    const options = audio
      ? AUDIO_OPTIONS.map((o, i) => [i, o.name])
      : [['best', 'Best quality'], ['h2160', 'Up to 4K'], ['h1440', 'Up to 1440p'], ['h1080', 'Up to 1080p'], ['h720', 'Up to 720p'], ['h480', 'Up to 480p'], ['h360', 'Up to 360p']];
    $('playlistQuality').innerHTML = options.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
    $('playlistQuality').value = audio
      ? Math.max(0, AUDIO_OPTIONS.findIndex(o => o.ext === 'mp3' && o.bitrate === Prefs.bitrate))
      : 'h1080';
  },

  countSelected() {
    const boxes = qsa('#playlistItems input');
    const n = boxes.filter(c => c.checked).length;
    $('playlistCount').textContent = `${n} of ${boxes.length} selected`;
    $('playlistAll').checked = n === boxes.length;
    $('playlistAll').indeterminate = n > 0 && n < boxes.length;
    $('playlistDownloadBtn').disabled = n === 0;
  },

  downloadPlaylist() {
    const { title, items } = this.playlist;
    const audio = $('playlistType').value === 'audio';
    const quality = $('playlistQuality').value;
    const opt = audio ? AUDIO_OPTIONS[quality] : { ext: 'mp4', bitrate: '' };
    const picked = qsa('#playlistItems input:checked').map(c => {
      const { url, title: name, author, thumbnail, duration } = items[c.dataset.i];
      return { url, title: name, author, thumbnail, duration };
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

// ─── YouTube-Style Video Player Controller ───────────────────────────────────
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

    // Determine if target format is video-only
    // Auto also plays video + audio separately: YouTube now blocks the old combined format (18).
    const isVideoOnly = isAuto || (targetFormat && (!targetFormat.acodec || targetFormat.acodec === 'none'));

    // Show loading spinner
    if (spinner) spinner.classList.add('active');
    
    // Remember current position and playback state
    const currentPos = video.currentTime || 0;
    const wasPlaying = !video.paused;

    // Pause current playing elements
    video.pause();
    if (audio) { audio.pause(); audio.removeAttribute('src'); }

    try {
      const browser = Prefs.browser;
      const urlQuery = `/api/music/video-stream?id=${this._meta.id}&browser=${browser}` + (isAuto ? '' : `&format=${formatId}`);
      const res = await apiFetch(urlQuery);
      if (!res.success || !res.url) throw new Error(res.error || 'Stream not available');

      // Setup audio element reference
      this._audioEl = audio;

      if (isVideoOnly) {
        this._isDualStream = true;
        // Fetch audio stream URL if not cached
        if (!this._audioUrl) {
          const browser = Prefs.browser;
          const aRes = await apiFetch(`/api/music/stream?id=${this._meta.id}&browser=${browser}`);
          if (aRes.success && aRes.url) {
            this._audioUrl = aRes.url;
          }
        }

        if (this._audioUrl && audio) {
          audio.src = this._audioUrl;
          audio.volume = video.volume;
          audio.muted = video.muted;
          audio.playbackRate = video.playbackRate;
        } else {
          console.warn('[VideoPlayer] Could not fetch audio stream for dual play');
          this._isDualStream = false;
        }
      } else {
        this._isDualStream = false;
      }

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
  },

  async load() {
    const res = await apiFetch(API.QUEUE);
    if (res.success) this.render(res.data);
  },

  async loadStats() {
    const res = await apiFetch(API.STATS);
    if (res.success) $('statCompleted').textContent = res.data.completedDownloads;
  },

  render(data) {
    const { items = [], active, queued, paused } = data;
    const total = active + queued + paused;
    qsa('.queue-badge').forEach(b => { b.textContent = total; b.hidden = total === 0; });
    LiveBar.sync(items);
    if (Nav.currentSection !== 'queue') return;

    this.loadStats();
    $('statActive').textContent = active;
    $('statQueued').textContent = queued;
    $('statPaused').textContent = paused;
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

  card(item) {
    const pct = item.progress || 0;
    const btn = (action, ic, label, cls = '') =>
      `<button class="btn-round ${cls}" data-action="${action}" title="${label}" aria-label="${label}">${icon(ic)}</button>`;
    return `
      <article class="item-card" data-id="${esc(item.id)}">
        ${thumb(item)}
        <div class="item-main">
          <div class="item-title" title="${esc(item.title)}">${esc(item.title)}</div>
          <div class="item-meta">
            <span class="pill ${item.status}" data-f="status">${STATUS[item.status]?.label || esc(item.status)}</span>
            <span>${esc(item.format).toUpperCase()}</span>
            <span data-f="info">${esc(describe(item))}</span>
          </div>
          <div class="progress"><div class="progress-fill" data-f="fill" style="width:${pct}%"></div></div>
        </div>
        <div class="item-percent" data-f="percent">${Math.floor(pct)}%</div>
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
    f('fill').style.width = `${data.percent || 0}%`;
    f('percent').textContent = `${Math.floor(data.percent || 0)}%`;
    f('info').textContent = describe(data);
    f('status').textContent = STATUS[data.status]?.label || data.status;
    f('status').className = `pill ${data.status}`;
    if (data.status !== 'downloading') card.querySelector('[data-action="pause"]')?.remove();
  },

  async act(action, id) {
    if (action === 'cancel') {
      const ok = await UIModal.confirm({
        title: 'Cancel this download?',
        message: 'The part downloaded so far will be deleted. You can restart it later from History.',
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

// ─── History ────────────────────────────────────────────────────────────────
const HistoryUI = {
  page: 1,
  pages: 1,
  rows: [],

  init() {
    const restart = () => { this.page = 1; this.load(); };
    $('historySearchInput').addEventListener('input', debounce(restart, 300));
    ['historyStatusFilter', 'historyTypeFilter', 'historySortFilter'].forEach(id => $(id).addEventListener('change', restart));
    $('btnHistoryPrev').addEventListener('click', () => { this.page--; this.load(); });
    $('btnHistoryNext').addEventListener('click', () => { this.page++; this.load(); });
    $('historyClearBtn').addEventListener('click', () => this.clear());
    $('historyRows').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const row = this.rows.find(r => r.id === btn.closest('.item-card').dataset.id);
      if (row) this[btn.dataset.action](row);
    });
  },

  async load() {
    const sortBy = $('historySortFilter').value;
    const params = new URLSearchParams({
      page: this.page,
      limit: 10,
      search: $('historySearchInput').value,
      status: $('historyStatusFilter').value,
      type: $('historyTypeFilter').value,
      sortBy,
      order: sortBy === 'title' ? 'ASC' : 'DESC'
    });
    const request = this._request = {}; // ignore replies that arrive after a newer request
    const res = await apiFetch(`${API.HISTORY}?${params}`);
    if (request !== this._request) return;
    if (!res.success) return Toast.error(res.error);

    this.pages = res.pagination.pages || 1;
    if (this.page > this.pages) { this.page = this.pages; return this.load(); } // last row of a page was deleted
    this.rows = res.data;
    $('historyPaginationInfo').textContent = `Page ${this.page} of ${this.pages} · ${res.pagination.total} item${res.pagination.total === 1 ? '' : 's'}`;
    $('btnHistoryPrev').disabled = this.page <= 1;
    $('btnHistoryNext').disabled = this.page >= this.pages;
    $('historyRows').innerHTML = this.rows.length
      ? this.rows.map(r => this.row(r)).join('')
      : `<div class="empty-state">${icon('history')}<b>Nothing here yet</b><p>Downloads that match these filters will show up here.</p></div>`;
  },

  row(r) {
    const btn = (action, ic, label, cls = '') =>
      `<button class="btn-round ${cls}" data-action="${action}" title="${label}" aria-label="${label}">${icon(ic)}</button>`;
    const done = r.status === 'completed';
    return `
      <article class="item-card" data-id="${esc(r.id)}">
        ${thumb(r)}
        <div class="item-main">
          <div class="item-title" title="${esc(r.title)}">${esc(r.title)}</div>
          <div class="item-meta">
            ${done ? '' : `<span class="pill ${r.status}">${STATUS[r.status]?.label || esc(r.status)}</span>`}
            <span>${esc(r.format).toUpperCase()}</span>
            ${r.total_bytes ? `<span>${formatBytes(r.total_bytes)}</span>` : ''}
            <span>${formatDate(r.completed_at || r.created_at)}</span>
          </div>
          ${r.status === 'failed' && r.error_message ? `<p class="item-error">${esc(r.error_message)}</p>` : ''}
        </div>
        <div class="item-actions">
          ${done && isLocal ? btn('reveal', 'folder_open', 'Show in folder', 'go') : ''}
          ${done ? `<a class="btn-round" href="${API.DOWNLOAD}/file/${esc(r.id)}" title="Save a copy" aria-label="Save a copy">${icon('download')}</a>` : ''}
          ${['failed', 'cancelled'].includes(r.status) ? btn('retry', 'refresh', 'Try again', 'go') : ''}
          ${btn('remove', 'delete', 'Remove', 'danger')}
        </div>
      </article>`;
  },

  async reveal(row) {
    const res = await apiFetch(`${API.SYSTEM}/reveal/${row.id}`, { method: 'POST' });
    if (!res.success) Toast.warning(res.error);
  },

  async retry(row) {
    const res = await apiFetch(`${API.DOWNLOAD}/retry/${row.id}`, { method: 'POST', body: { browser: Prefs.browser } });
    if (!res.success) return Toast.error(res.error);
    Nav.navigate('queue');
  },

  async remove(row) {
    const ok = await UIModal.confirm({
      title: 'Remove from history?',
      message: row.title,
      icon: 'delete',
      confirmText: 'Remove',
      checkbox: row.status === 'completed' ? 'Also delete the downloaded file' : ''
    });
    if (!ok) return;
    const res = await apiFetch(`${API.HISTORY}/${row.id}${ok.checked ? '?file=1' : ''}`, { method: 'DELETE' });
    if (!res.success) Toast.error(res.error);
    else if (ok.checked) Toast.info(res.fileDeleted ? 'Removed, and the file was deleted.' : 'Removed. The file was already gone.');
    else Toast.info('Removed from history.');
    this.load();
  },

  async clear() {
    const ok = await UIModal.confirm({
      title: 'Clear the whole history?',
      message: 'This empties the list of completed, failed and cancelled downloads. Your downloaded files stay where they are.',
      icon: 'delete_sweep',
      confirmText: 'Clear history'
    });
    if (!ok) return;
    const res = await apiFetch(`${API.HISTORY}/clear`, { method: 'DELETE' });
    if (!res.success) return Toast.error(res.error);
    Toast.info(`${res.count} item${res.count === 1 ? '' : 's'} cleared.`);
    this.page = 1;
    this.load();
  }
};

// ─── Settings ───────────────────────────────────────────────────────────────
const Settings = {
  init() {
    [['prefType', 'default_type', Prefs.type], ['prefBitrate', 'audio_bitrate', Prefs.bitrate], ['prefBrowser', 'cookies_browser', Prefs.browser]]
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
      message: 'This stops all downloads, empties the queue and history, clears your settings, and deletes the files in the app’s own downloads folder. Files you saved to other folders are kept. This cannot be undone.',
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

document.addEventListener('DOMContentLoaded', () => {
  qsa('.lettering').forEach(el => Ice.letters(el));
  Theme.init();
  Nav.init();
  Downloader.init();
  VideoPlayer.init();
  QueueUI.init();
  HistoryUI.init();
  Settings.init();
  SocketClient.init();
  QueueUI.load();
  checkUrlParams();
});
