/* ═══════════════════════════════════════════════════════════════════════
   YT-Sonic — Client Application Logic
   Modular Vanilla JS · Client Caching · Real-time Socket.io Sync
   ═══════════════════════════════════════════════════════════════════════ */

'use strict';

// ─── API Endpoint Mappings ──────────────────────────────────────────────────
const API = {
  ANALYZE:  '/api/analyze',
  DOWNLOAD: '/api/download',
  PAUSE:    '/api/download/pause',
  RESUME:   '/api/download/resume',
  CANCEL:   '/api/download/cancel',
  QUEUE:    '/api/download/queue',
  STATS:    '/api/stats',
  HISTORY:  '/api/history',
  SYSTEM_RESET: '/api/system/reset'
};

// ─── Audio Extract Bitrates ─────────────────────────────────────────────────
const AUDIO_FORMATS = [
  { name: 'MP3', ext: 'mp3', desc: 'Universal Audio Format' },
  { name: 'M4A', ext: 'm4a', desc: 'Apple High-Quality AAC' },
  { name: 'Opus', ext: 'opus', desc: 'Best Quality to File-Size' },
  { name: 'FLAC', ext: 'flac', desc: 'Lossless Studio Audio' },
  { name: 'WAV', ext: 'wav', desc: 'Raw Uncompressed Audio' }
];

// ─── DOM Selector Shortcodes ────────────────────────────────────────────────
const $ = id => document.getElementById(id);
const qsa = sel => [...document.querySelectorAll(sel)];

// ─── Intelligent Client-Side Caching ────────────────────────────────────────
const ClientCache = {
  store: new Map(),
  
  get(key) {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiry) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  },
  
  set(key, value, ttlMs = 15000) { // Default TTL: 15 seconds
    this.store.set(key, {
      value,
      expiry: Date.now() + ttlMs
    });
  },
  
  invalidate(prefix) {
    for (const key of this.store.keys()) {
      if (key.startsWith(prefix)) {
        this.store.delete(key);
      }
    }
  },
  
  clear() {
    this.store.clear();
  }
};

// ─── Helper Formatting Utilities ────────────────────────────────────────────
function formatBytes(bytes, decimals = 2) {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(decimals))} ${sizes[i]}`;
}

function formatDuration(seconds) {
  if (!seconds) return '0:00';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatDate(timestamp) {
  if (!timestamp) return '—';
  const d = typeof timestamp === 'string' && timestamp.match(/^\d{8}$/)
    ? new Date(`${timestamp.slice(0,4)}-${timestamp.slice(4,6)}-${timestamp.slice(6,8)}`)
    : new Date(timestamp * 1000);
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

function formatViews(n) {
  if (!n) return '—';
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return n.toLocaleString();
}

// YouTube itag → quality label for embed vq parameter
function itagToQuality(itag) {
  const map = { '137': 'hd1080', '136': 'hd720', '135': 'large', '134': 'medium', '133': 'small' };
  return map[String(itag)] || 'auto';
}

// ─── API Fetch Utility with Error Handling & Caching ────────────────────────
async function apiFetch(url, options = {}, useCache = false, ttl = 10000) {
  const cacheKey = useCache ? `${url}:${JSON.stringify(options)}` : null;
  if (useCache) {
    const cached = ClientCache.get(cacheKey);
    if (cached) return cached;
  }
  
  try {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...options.headers },
      ...options
    });
    const data = await res.json().catch(() => ({ success: false, error: 'Invalid JSON response from server' }));
    
    if (useCache && data.success) {
      ClientCache.set(cacheKey, data, ttl);
    }
    return data;
  } catch (err) {
    return { success: false, error: err.message || 'Connection failed' };
  }
}

// Debounce helper
function debounce(fn, delay) {
  let timeout;
  return function(...args) {
    clearTimeout(timeout);
    timeout = setTimeout(() => fn.apply(this, args), delay);
  };
}

// ─── Tactile Toast Notifications ────────────────────────────────────────────
const Toast = {
  container: null,
  
  init() {
    this.container = $('toastContainer') || document.body;
  },
  
  show(message, type = 'success', duration = 4000) {
    const icons = { success: 'check_circle', warning: 'warning', error: 'error', info: 'info' };
    const el = document.createElement('div');
    el.className = `toast-item ${type}`;
    el.innerHTML = `
      <span class="material-symbols-outlined toast-icon">${icons[type]}</span>
      <span>${message}</span>
    `;
    this.container.appendChild(el);
    
    // Trigger transition
    setTimeout(() => el.classList.add('show'), 50);
    
    // Auto remove
    setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => el.remove(), 300);
    }, duration);
  },
  
  success(msg) { this.show(msg, 'success'); },
  warning(msg) { this.show(msg, 'warning'); },
  error(msg) { this.show(msg, 'error', 5000); },
  info(msg) { this.show(msg, 'info'); }
};

// ─── Interactive Custom Modal Dialogs ───────────────────────────────────────
const UIModal = {
  confirm({
    title = 'Confirmation',
    subtitle = 'Please verify before proceeding',
    message = 'Are you sure you want to proceed with this action?',
    icon = 'warning',
    confirmText = 'Proceed',
    cancelText = 'Cancel',
    isDanger = true
  } = {}) {
    return new Promise((resolve) => {
      const modal = $('warningModal');
      const titleEl = $('warningModalTitle');
      const subEl = $('warningModalSubtitle') || modal?.querySelector('.modal-subtitle');
      const bodyEl = $('warningModalBody');
      const cancelBtn = $('warningCancelBtn');
      const confirmBtn = $('warningConfirmBtn');
      const iconEl = $('warningModalIcon') || modal?.querySelector('.modal-icon-badge span');

      if (!modal || !cancelBtn || !confirmBtn) {
        return resolve(window.confirm(message));
      }

      if (titleEl) titleEl.textContent = title;
      if (subEl) subEl.textContent = subtitle;
      if (bodyEl) bodyEl.textContent = message;
      if (iconEl) iconEl.textContent = icon;
      if (confirmBtn) {
        confirmBtn.textContent = confirmText;
        confirmBtn.className = isDanger ? 'btn-neumorphic btn-danger' : 'btn-neumorphic';
      }
      if (cancelBtn) cancelBtn.textContent = cancelText;

      modal.classList.add('active');

      const cleanup = (res) => {
        modal.classList.remove('active');
        cancelBtn.removeEventListener('click', onCancel);
        confirmBtn.removeEventListener('click', onConfirm);
        resolve(res);
      };

      const onCancel = () => cleanup(false);
      const onConfirm = () => cleanup(true);

      cancelBtn.addEventListener('click', onCancel);
      confirmBtn.addEventListener('click', onConfirm);
    });
  }
};

// ─── Single-Page Router & Navigation ────────────────────────────────────────
const Nav = {
  currentSection: 'downloader',
  
  init() {
    // Desktop Sidebar bindings
    qsa('.nav-item').forEach(item => {
      item.addEventListener('click', (e) => {
        e.preventDefault();
        const section = item.dataset.section;
        if (section) this.navigate(section);
        this.closeMobileMenu();
      });
    });
    
    // Mobile Bottom Nav bindings
    qsa('.mobile-nav-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const section = btn.dataset.section;
        if (section) this.navigate(section);
      });
    });
    
    // Mobile menu toggling
    $('mobileMenuBtn')?.addEventListener('click', () => this.toggleMobileMenu());
    $('mobileFab')?.addEventListener('click', () => this.navigate('downloader'));
    // Theme controls are bound via Theme._bindControls() at Theme.init()
  },
  
  navigate(section) {
    if (this.currentSection === section) return;
    
    // Update active nav markers
    qsa('.nav-item').forEach(el => el.classList.toggle('active', el.dataset.section === section));
    qsa('.mobile-nav-btn').forEach(el => el.classList.toggle('active', el.dataset.section === section));
    
    // Transition sections
    const prevSec = $(`section-${this.currentSection}`);
    const nextSec = $(`section-${section}`);
    
    if (prevSec) {
      prevSec.classList.remove('active');
    }
    
    setTimeout(() => {
      this.currentSection = section;
      if (nextSec) {
        nextSec.classList.add('active');
      }
      
      // Load lazy components
      if (section === 'queue') QueueUI.load();
      if (section === 'history') HistoryUI.load();
    }, 150);
  },
  
  toggleMobileMenu() {
    const sidebar = $('sidebarMenu');
    if (sidebar) {
      sidebar.classList.toggle('open');
    }
  },
  
  closeMobileMenu() {
    $('sidebarMenu')?.classList.remove('open');
  }
};

// ─── Multi-Theme Manager ────────────────────────────────────────────────────
const Theme = {
  // gradient palettes: { key, label, colors:[from, to] }
  PALETTES: [
    { key: 'green',         label: 'Forest',        colors: ['#16a34a', '#4ade80'] },
    { key: 'red-yellow',    label: 'Blaze',         colors: ['#dc2626', '#facc15'] },
    { key: 'orange-red',    label: 'Ember',         colors: ['#f97316', '#ef4444'] },
    { key: 'blue-green',    label: 'Ocean',         colors: ['#0891b2', '#22c55e'] },
    { key: 'blue-pink',     label: 'Aurora',        colors: ['#3b82f6', '#ec4899'] },
    { key: 'red-blue',      label: 'Dusk',          colors: ['#e11d48', '#2563eb'] },
    { key: 'purple-orange', label: 'Cosmic',        colors: ['#9333ea', '#f97316'] },
    { key: 'teal-yellow',   label: 'Tropics',       colors: ['#0d9488', '#eab308'] },
  ],

  // base modes
  BASES: ['light', 'dark', 'super-dark'],

  currentBase: 'dark',
  currentPalette: 'orange-red',

  /** Build [data-theme] value from base + palette */
  _themeKey(base, palette) {
    if (base === 'light') return palette;          // e.g. "green"
    if (base === 'dark') return `dark-${palette}`; // e.g. "dark-green"
    return `super-dark-${palette}`;               // e.g. "super-dark-green"
  },

  init() {
    const savedBase    = localStorage.getItem('sonic_base')    || 'dark';
    const savedPalette = localStorage.getItem('sonic_palette') || 'orange-red';
    this.currentBase    = savedBase;
    this.currentPalette = savedPalette;

    this._renderSwatches();
    this._apply(savedBase, savedPalette, false);
    this._bindControls();
  },

  _renderSwatches() {
    const wrap = document.getElementById('themeSwatches');
    if (!wrap) return;
    wrap.innerHTML = this.PALETTES.map(p => `
      <div class="theme-swatch${p.key === this.currentPalette ? ' active' : ''}"
           data-palette="${p.key}"
           title="${p.label}"
           style="background: linear-gradient(135deg, ${p.colors[0]} 0%, ${p.colors[1]} 100%);">
      </div>
    `).join('');

    wrap.querySelectorAll('.theme-swatch').forEach(sw => {
      sw.addEventListener('click', () => {
        this._apply(this.currentBase, sw.dataset.palette);
      });
    });
  },

  _apply(base, palette, notify = true) {
    this.currentBase    = base;
    this.currentPalette = palette;

    const themeKey = this._themeKey(base, palette);
    document.documentElement.setAttribute('data-theme', themeKey);
    // Keep className in sync (some selectors use [data-theme^=...])
    document.documentElement.className = themeKey;

    localStorage.setItem('sonic_base',    base);
    localStorage.setItem('sonic_palette', palette);

    // Update base-row buttons
    document.querySelectorAll('.theme-base-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.base === base);
    });

    // Update swatch active state
    document.querySelectorAll('.theme-swatch').forEach(sw => {
      sw.classList.toggle('active', sw.dataset.palette === palette);
    });

    if (notify) Toast.info(`Theme: ${this._paletteName(palette)} · ${this._baseName(base)}`);
  },

  _paletteName(key) {
    return this.PALETTES.find(p => p.key === key)?.label || key;
  },
  _baseName(base) {
    return base === 'super-dark' ? 'Abyss' : base.charAt(0).toUpperCase() + base.slice(1);
  },

  _bindControls() {
    // Base-mode buttons
    document.querySelectorAll('.theme-base-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this._apply(btn.dataset.base, this.currentPalette);
      });
    });

    // Mobile theme button: cycles base modes
    const mobileBtn = document.getElementById('mobileThemeToggle');
    if (mobileBtn) {
      mobileBtn.addEventListener('click', () => {
        const idx = this.BASES.indexOf(this.currentBase);
        const next = this.BASES[(idx + 1) % this.BASES.length];
        this._apply(next, this.currentPalette);
      });
    }
  },

  // Legacy compat — used nowhere now but kept to avoid crashes
  toggle() {
    const next = this.currentBase === 'light' ? 'dark' : 'light';
    this._apply(next, this.currentPalette);
  }
};

// ─── Socket.io State Receivers ──────────────────────────────────────────────
const SocketClient = {
  socket: null,
  
  init() {
    // Serverless hosts (Vercel) have no Socket.io server, so /socket.io/socket.io.js
    // never loads — fall back to polling the REST queue endpoint instead.
    if (typeof io === 'undefined') {
      this.startPolling();
      return;
    }
    try {
      this.socket = io({ transports: ['websocket', 'polling'] });
      
      this.socket.on('connect', () => {
        const ind = $('serverStatusIndicator');
        const lbl = $('serverStatusLabel');
        if (ind) ind.className = 'status-dot connected';
        if (lbl) lbl.textContent = 'Operational';
        Toast.success('Harvester server online.');
      });
      
      this.socket.on('disconnect', () => {
        const ind = $('serverStatusIndicator');
        const lbl = $('serverStatusLabel');
        if (ind) ind.className = 'status-dot disconnected';
        if (lbl) lbl.textContent = 'Offline';
        Toast.warning('Harvester server link broken.');
      });
      
      this.socket.on('download-started', (data) => {
        Toast.info(`Harvest started: ${data.title}`);
        ClientCache.invalidate('stats');
        ClientCache.invalidate('history');
        QueueUI.load();
      });
      
      this.socket.on('download-progress', (data) => {
        QueueUI.updateItemProgress(data);
        // Also update the global live download bar (always visible)
        QueueUI.updateLiveBar(data);
      });
      
      this.socket.on('download-completed', (data) => {
        Toast.success(`Finished: ${data.title}`);
        ClientCache.invalidate('stats');
        ClientCache.invalidate('history');
        QueueUI.load();
        if (Nav.currentSection === 'history') HistoryUI.load();
      });
      
      this.socket.on('download-failed', (data) => {
        Toast.error(`Failed: ${data.title} — ${data.error}`);
        ClientCache.invalidate('stats');
        QueueUI.load();
      });
      
      this.socket.on('download-paused', () => QueueUI.load());
      this.socket.on('download-resumed', () => QueueUI.load());
      this.socket.on('queue-updated', (data) => {
        QueueUI.updateBadge(data);
        if (Nav.currentSection === 'queue') QueueUI.load();
      });
      
    } catch (e) {
      console.warn('Socket.io client bootstrap failed:', e.message);
      const ind = $('serverStatusIndicator');
      const lbl = $('serverStatusLabel');
      if (ind) ind.className = 'status-dot disconnected';
      if (lbl) lbl.textContent = 'Socket Error';
    }
  },

  // ── REST polling fallback (same UI updates the socket events drive) ──
  _known: new Map(), // id → last seen status
  startPolling(intervalMs = 2500) {
    const setStatus = (ok) => {
      const ind = $('serverStatusIndicator');
      const lbl = $('serverStatusLabel');
      if (ind) ind.className = `status-dot ${ok ? 'connected' : 'disconnected'}`;
      if (lbl) lbl.textContent = ok ? 'Operational' : 'Offline';
    };

    const tick = async () => {
      if (document.hidden) return;
      const res = await apiFetch(API.QUEUE);
      setStatus(!!res.success);
      if (!res.success) return;

      const data = res.data;
      QueueUI.updateBadge(data);
      const seen = new Set();
      for (const item of data.items || []) {
        seen.add(item.id);
        const prev = this._known.get(item.id);
        if (!prev && item.status === 'downloading') Toast.info(`Harvest started: ${item.title}`);
        const update = { id: item.id, percent: item.progress, speed: item.speed, eta: item.eta, status: item.status };
        QueueUI.updateItemProgress(update);
        if (item.status === 'downloading' || item.status === 'merging' || item.status === 'converting') {
          QueueUI.updateLiveBar(update);
        }
        if (prev && prev !== item.status && Nav.currentSection === 'queue') QueueUI.load();
        this._known.set(item.id, item.status);
      }

      // Items that left the active queue have finished, failed or were cancelled
      for (const [id] of this._known) {
        if (seen.has(id)) continue;
        this._known.delete(id);
        const p = await apiFetch(`/api/download/progress/${id}`);
        const item = p.success ? p.data : null;
        if (item && item.status === 'completed') {
          Toast.success(`Finished: ${item.title}`);
          QueueUI.updateLiveBar({ percent: 100, status: 'completed' });
        } else if (item && item.status === 'failed') {
          Toast.error(`Failed: ${item.title} — ${item.error_message || 'unknown error'}`);
          QueueUI.updateLiveBar({ percent: item.progress, status: 'failed' });
        }
        ClientCache.invalidate('stats');
        ClientCache.invalidate('history');
        if (Nav.currentSection === 'queue') QueueUI.load();
        if (Nav.currentSection === 'history') HistoryUI.load();
      }
    };

    tick();
    setInterval(tick, intervalMs);
  }
};

// ─── Downloader Harvester Controller ────────────────────────────────────────
const Harvester = {
  currentMeta: null,
  selectedVideoFormat: null,
  selectedAudioFormat: null,
  activeFormatType: 'video', // 'video' | 'audio'
  
  init() {
    $('analyzeBtn')?.addEventListener('click', () => this.analyze());
    $('urlInput')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.analyze();
    });
    
    // Paste/clear bindings
    const urlInput = $('urlInput');
    urlInput?.addEventListener('input', () => {
      const clearBtn = $('urlClearBtn');
      if (clearBtn) clearBtn.style.display = urlInput.value ? 'flex' : 'none';
    });
    
    $('urlClearBtn')?.addEventListener('click', () => {
      urlInput.value = '';
      $('urlClearBtn').style.display = 'none';
      $('analysisPanel')?.classList.add('hidden');
      this.currentMeta = null;
    });
    
    $('urlPasteBtn')?.addEventListener('click', async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (text && urlInput) {
          urlInput.value = text;
          urlInput.dispatchEvent(new Event('input'));
          Toast.info('URL pasted from clipboard.');
        }
      } catch (err) {
        Toast.warning('Clipboard read permission denied.');
      }
    });
    
    // Tab selectors
    $('tabVideo')?.addEventListener('click', () => this.setFormatTab('video'));
    $('tabAudio')?.addEventListener('click', () => this.setFormatTab('audio'));
    
    $('downloadBtn')?.addEventListener('click', () => this.startHarvest());
    $('quickPlayBtn')?.addEventListener('click', () => this.quickPlayStream());

    // Programmatic click handlers for category pills to bypass inline event CSP
    document.querySelectorAll('.category-pill').forEach(pill => {
      pill.addEventListener('click', () => {
        const type = pill.getAttribute('data-type');
        if (type) window.triggerQuickPaste(type);
      });
    });
  },
  
  setFormatTab(type) {
    this.activeFormatType = type;
    qsa('.format-tab-btn').forEach(btn => btn.classList.toggle('active', btn.dataset.tab === type));
    
    const vScroller = $('videoFormatsScroller');
    const aScroller = $('audioFormatsScroller');
    
    if (type === 'video') {
      vScroller?.classList.remove('hidden');
      aScroller?.classList.add('hidden');
    } else {
      vScroller?.classList.add('hidden');
      aScroller?.classList.remove('hidden');
    }
  },
  
  async analyze() {
    const url = $('urlInput')?.value?.trim();
    if (!url) {
      Toast.warning('Please input a valid URL first.');
      return;
    }
    
    const btn = $('analyzeBtn');
    const textSpan = $('analyzeBtnText');
    
    if (btn) btn.disabled = true;
    if (textSpan) textSpan.innerHTML = '<span class="fa-solid fa-spinner fa-spin"></span> Harvester Indexing...';
    
    try {
      const browser = localStorage.getItem('pref_cookies_browser') || 'none';
      const res = await apiFetch(API.ANALYZE, {
        method: 'POST',
        body: JSON.stringify({ url, browser })
      });
      
      if (!res.success) throw new Error(res.error || 'Harvester index failed.');
      
      this.currentMeta = res.data;
      this.renderAnalysis(res.data);
      
      $('analysisPanel')?.classList.remove('hidden');
      $('analysisPanel')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      Toast.success('Media analyzed successfully.');
      
    } catch (err) {
      Toast.error(err.message);
    } finally {
      if (btn) btn.disabled = false;
      if (textSpan) textSpan.textContent = 'Analyze';
    }
  },
  
  renderAnalysis(meta) {
    // Set text fields
    $('metaTitle').textContent = meta.title || 'Unknown Title';
    $('metaAuthor').textContent = meta.author || 'Unknown Channel';
    $('metaViews').textContent = formatViews(meta.viewCount);
    $('metaDurStr').textContent = meta.durationString || formatDuration(meta.duration);
    $('metaDescription').textContent = meta.description || 'No description available.';
    
    // Reset video player on new URL analysis
    VideoPlayer.reset();
    
    // Thumbnail and Duration
    const thumbnail = $('metaThumbnail');
    if (thumbnail) {
      const bestThumb = meta.thumbnails?.find(t => t.url) || { url: meta.thumbnail };
      thumbnail.src = bestThumb?.url || meta.thumbnail || '';
      thumbnail.alt = meta.title || 'Thumbnail';
      thumbnail.style.display = 'block'; // Ensure thumb is visible
    }
    
    // Update type badge in video player top bar
    const badge = $('metaTypeBadge');
    if (badge) {
      badge.textContent = meta.isLive ? 'Live Stream' : (meta.isPlaylist ? 'Playlist' : 'Video');
      badge.className = `media-type-badge ${meta.isLive ? 'status-failed' : ''}`;
    }

    
    // Video formats
    this.renderVideoFormats(meta.videoFormats || []);
    // Audio formats — pass exact duration for real file size calculations
    this.renderAudioFormats(meta.duration || 0);
    
    // Cache the exact duration for music card size updates
    if (meta.id && meta.duration) {
      Harvester.exactSizeCache = Harvester.exactSizeCache || {};
      Harvester.exactSizeCache[meta.id] = meta.duration;
      // Update music card if same track is in the grid
      const chip = document.querySelector(`#music-card-${meta.id} .music-meta-size-chip`);
      if (chip) {
        // Use 320kbps MP3 as reference for the exact size
        chip.textContent = formatBytes(Math.round(meta.duration * 40000));
        chip.title = 'Exact 320kbps MP3 size';
        chip.classList.add('exact');
      }
    }
    const defaultTab = localStorage.getItem('pref_default_type') || 'video';
    this.setFormatTab(defaultTab);
  },
  
  renderVideoFormats(formats) {
    const container = $('videoFormatsScroller');
    if (!container) return;
    container.innerHTML = '';
    
    if (formats.length === 0) {
      container.innerHTML = '<div style="font-size: 0.9rem; color: var(--text-muted); font-weight:600; padding:16px;">No video formats detected.</div>';
      return;
    }
    
    // Add Best auto quality first
    const autoCard = this.createVideoCard({
      formatId: 'best',
      ext: 'mp4',
      hdr: false,
      filesize: null,
      label: 'Best Adaptive Resolution'
    }, 'Auto-Select Max Resolution', 'Combines highest video resolution & bitrates');
    container.appendChild(autoCard);
    
    formats.slice(0, 10).forEach(fmt => {
      const card = this.createVideoCard(fmt, fmt.label, `${fmt.ext.toUpperCase()} · ${fmt.vcodec || 'Codec'}${fmt.fps ? ` · ${fmt.fps} fps` : ''}`);
      container.appendChild(card);
    });
    
    this.selectedVideoFormat = { formatId: 'best', ext: 'mp4' };
  },
  
  createVideoCard(fmt, label, subtitle) {
    const card = document.createElement('div');
    card.className = 'format-card-item';
    if (fmt.formatId === 'best') card.classList.add('selected');
    
    const sizeStr = fmt.filesize ? formatBytes(fmt.filesize) : 'Dynamic Size';
    const hdr = fmt.hdr ? '<span class="format-card-hdr-badge">HDR</span>' : '';
    
    card.innerHTML = `
      <div class="format-card-left">
        <div class="format-card-title">${label}${hdr}</div>
        <div class="format-card-subtitle">${subtitle}</div>
      </div>
      <div class="format-card-size">${sizeStr}</div>
    `;
    
    card.addEventListener('click', () => {
      qsa('#videoFormatsScroller .format-card-item').forEach(c => c.classList.remove('selected'));
      card.classList.add('selected');
      this.selectedVideoFormat = { formatId: fmt.formatId, ext: fmt.ext || 'mp4' };
    });
    
    return card;
  },
  
  renderAudioFormats(exactDuration = 0) {
    const container = $('audioFormatsScroller');
    if (!container) return;
    container.innerHTML = '';
    
    // Bytes per second for each format at given bitrate (bitrate_kbps * 1000 / 8)
    const AUDIO_OPTIONS = [
      { ext: 'mp3', bitrate: '320', name: '320 kbps MP3', desc: 'Extreme High Quality',   bps: 40000 },
      { ext: 'mp3', bitrate: '256', name: '256 kbps MP3', desc: 'High Quality',           bps: 32000 },
      { ext: 'mp3', bitrate: '192', name: '192 kbps MP3', desc: 'Standard Quality',       bps: 24000 },
      { ext: 'mp3', bitrate: '128', name: '128 kbps MP3', desc: 'Low Bandwidth',          bps: 16000 },
      { ext: 'flac', bitrate: '', name: 'FLAC Lossless', desc: 'Studio Quality (Large)',   bps: 300000 },
      { ext: 'wav',  bitrate: '', name: 'WAV Uncompressed', desc: 'Raw Audio (Very Large)',bps: 176400 },
      { ext: 'opus', bitrate: '160', name: '160 kbps Opus', desc: 'Best Size/Quality',    bps: 20000 },
      { ext: 'm4a',  bitrate: '256', name: '256 kbps M4A', desc: 'Apple High-Quality AAC',bps: 32000 }
    ];
    
    const currentPrefBitrate = localStorage.getItem('pref_audio_bitrate') || '320';
    
    let selectedIndex = AUDIO_OPTIONS.findIndex(o => o.ext === 'mp3' && o.bitrate === currentPrefBitrate);
    if (selectedIndex === -1) selectedIndex = 0;

    AUDIO_OPTIONS.forEach((opt, index) => {
      const card = document.createElement('div');
      card.className = 'format-card-item';
      
      if (index === selectedIndex) {
        card.classList.add('selected');
        this.selectedAudioFormat = { ext: opt.ext, bitrate: opt.bitrate };
      }
      
      card.innerHTML = `
        <div class="format-card-left">
          <div class="format-card-title">${opt.name} Extract</div>
          <div class="format-card-subtitle">${opt.desc}</div>
        </div>
        <div class="format-card-size">${exactDuration > 0 ? formatBytes(Math.round(exactDuration * opt.bps)) : opt.ext.toUpperCase()}</div>
      `;
      
      card.addEventListener('click', () => {
        qsa('#audioFormatsScroller .format-card-item').forEach(c => c.classList.remove('selected'));
        card.classList.add('selected');
        this.selectedAudioFormat = { ext: opt.ext, bitrate: opt.bitrate };
        if (opt.bitrate && opt.ext === 'mp3') {
          localStorage.setItem('pref_audio_bitrate', opt.bitrate);
        }
      });
      
      container.appendChild(card);
    });
  },
  
  async startHarvest() {
    if (!this.currentMeta) return;
    
    const isAudio = this.activeFormatType === 'audio';
    let format, quality;
    
    if (isAudio) {
      if (!this.selectedAudioFormat) { Toast.warning('Please select an audio format.'); return; }
      format = this.selectedAudioFormat.ext;
      quality = 'best';
    } else {
      if (!this.selectedVideoFormat) { Toast.warning('Please select a video quality.'); return; }
      format = this.selectedVideoFormat.ext;
      quality = this.selectedVideoFormat.formatId;
    }
    
    const audioBitrate = isAudio && this.selectedAudioFormat.bitrate 
      ? this.selectedAudioFormat.bitrate 
      : (localStorage.getItem('pref_audio_bitrate') || '320');
    
    const downloadBtn = $('downloadBtn');
    const btnText = $('downloadBtnText');
    
    if (downloadBtn) downloadBtn.disabled = true;
    if (btnText) btnText.innerHTML = '<span class="fa-solid fa-circle-notch fa-spin"></span> Selecting Folder...';
    
    try {
      const dialogData = await fetch('/api/system/dialog/folder')
        .then(r => r.json())
        .catch(() => ({ success: false, error: 'PickerUnavailable' }));

      let customPath = '';
      if (dialogData.success) {
        customPath = dialogData.path;
      } else if (dialogData.error === 'Cancelled') {
        return; // user closed the picker — `finally` restores the button
      } else {
        // No native folder picker (headless/remote server, missing zenity, blocked PowerShell...):
        // fall back to the server's default downloads folder instead of silently doing nothing.
        Toast.warning('Folder picker unavailable — saving to the default downloads folder.');
      }
      if (btnText) btnText.innerHTML = '<span class="fa-solid fa-circle-notch fa-spin"></span> Enqueuing...';

      const res = await apiFetch(API.DOWNLOAD, {
        method: 'POST',
        body: JSON.stringify({
          url: this.currentMeta.url,
          title: this.currentMeta.title,
          author: this.currentMeta.author,
          thumbnail: this.currentMeta.thumbnail,
          duration: this.currentMeta.duration,
          format,
          quality,
          file_type: this.activeFormatType,
          bitrate: isAudio ? audioBitrate : '',
          download_path: customPath,
          browser: localStorage.getItem('pref_cookies_browser') || 'none'
        })
      });
      
      if (!res.success) throw new Error(res.error || 'Failed to start download queue.');
      
      Toast.success(`Added to harvest queue: ${this.currentMeta.title}`);
      ClientCache.invalidate('stats');
      Nav.navigate('queue');
      
    } catch (err) {
      Toast.error(err.message);
    } finally {
      if (downloadBtn) downloadBtn.disabled = false;
      if (btnText) btnText.textContent = 'Start Download';
    }
  },
  
  async quickPlayStream() {
    if (!this.currentMeta) return;
    VideoPlayer.load(this.currentMeta);
  }
};

// ─── YouTube-Style Video Player Controller ───────────────────────────────────
const VideoPlayer = {
  _meta: null,
  _loaded: false,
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
    if (audio) { audio.pause(); audio.src = ''; }

    try {
      const browser = localStorage.getItem('pref_cookies_browser') || 'none';
      const urlQuery = `/api/music/video-stream?id=${this._meta.id}&browser=${browser}` + (isAuto ? '' : `&format=${formatId}`);
      const res = await apiFetch(urlQuery, {}, true, 2 * 60 * 60 * 1000);
      if (!res.success || !res.url) throw new Error(res.error || 'Stream not available');

      // Setup audio element reference
      this._audioEl = audio;

      if (isVideoOnly) {
        this._isDualStream = true;
        // Fetch audio stream URL if not cached
        if (!this._audioUrl) {
          const browser = localStorage.getItem('pref_cookies_browser') || 'none';
          const aRes = await apiFetch(`/api/music/stream?id=${this._meta.id}&browser=${browser}`, {}, true, 2 * 60 * 60 * 1000);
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
      
      // If we are dual streaming, we mute the video so only the audio element makes sound
      video.muted = this._isDualStream ? true : (parseFloat($('vpVolume')?.value || 1) === 0);

      // Seek back to position
      video.load();
      video.currentTime = currentPos;
      if (this._isDualStream && audio) {
        audio.load();
        audio.currentTime = currentPos;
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

    // Already loaded — toggle play/pause
    if (this._loaded && video.src && video.src.length > 10) {
      if (video.paused) { video.play(); } else { video.pause(); }
      return;
    }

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
          const isVideoOnly = !f.acodec || f.acodec === 'none';
          
          btn.textContent = `${f.label}${isVideoOnly ? ' (no audio native)' : ''}`;
          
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
    if (btn) btn.innerHTML = '<span class="fa-solid fa-spinner fa-spin"></span><span>Loading stream...</span>';

    // Start loading at 'Auto'
    await this.changeQuality('auto', 'Auto');

    if (this._loaded) {
      if (btn) btn.innerHTML = '<span class="material-symbols-outlined">stop_circle</span><span>Stop Video</span>';
    } else {
      if (btn) btn.innerHTML = '<span class="material-symbols-outlined">smart_display</span><span>Preview Video</span>';
    }
  },

  /* ─── Reset ────────────────────────────────────────────────────── */
  reset() {
    const shell = $('vpShell');
    const video = $('metaVideoEmbed');
    const audio = $('vpAudio') || this._audioEl;
    if (video) { video.pause(); video.src = ''; }
    if (audio) { audio.pause(); audio.src = ''; }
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

    /* ── Center tap: play/pause */
    centerTap?.addEventListener('click', (e) => {
      if (!this._loaded) return;
      if (video.paused) {
        video.play();
        this._flashCenter('pause');
      } else {
        video.pause();
        this._flashCenter('play_arrow');
      }
    });

    /* ── Video events */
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
    video.addEventListener('timeupdate', () => this._updateProgress(video));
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




// ─── Operations Center Queue UI ─────────────────────────────────────────────
const QueueUI = {
  activeProgressIds: new Set(),
  
  async load() {
    const statsRes = await apiFetch(API.STATS, {}, true, 5000); // 5s Cache for stats
    if (statsRes.success) {
      this.updateStatsDashboard(statsRes.data);
    }
    
    const queueRes = await apiFetch(API.QUEUE);
    if (queueRes.success) {
      this.renderQueue(queueRes.data);
    }
  },
  
  updateStatsDashboard(data) {
    $('statCompleted').textContent = data.completedDownloads || 0;
  },
  
  renderQueue(data) {
    const container = $('queueList');
    if (!container) return;
    
    const { items = [], active, queued, paused } = data;
    
    // Update active indicators
    $('statActive').textContent = active || 0;
    $('statQueued').textContent = queued || 0;
    $('statPaused').textContent = paused || 0;
    
    this.updateBadge(data);
    
    if (items.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <span class="material-symbols-outlined empty-state-icon">satellite_dish</span>
          <div class="empty-state-title">No Active Operations</div>
          <div class="empty-state-desc">Paste a link and trigger analysis to populate the downloader queue.</div>
        </div>`;
      return;
    }
    
    container.innerHTML = '';
    const fragment = document.createDocumentFragment();
    
    items.forEach(item => {
      fragment.appendChild(this.createQueueItemCard(item));
    });
    
    container.appendChild(fragment);
  },
  
  createQueueItemCard(item) {
    const card = document.createElement('div');
    card.className = 'queue-list-item';
    card.id = `queue-card-${item.id}`;
    
    const progress = item.progress || 0;
    const canPause = item.status === 'downloading';
    const canResume = item.status === 'paused';
    const isComplete = item.status === 'completed';
    const canCancel = ['downloading', 'waiting', 'paused'].includes(item.status);
    
    const typeIcon = item.file_type === 'audio' ? 'music_note' : 'movie';
    
    card.innerHTML = `
      <div class="queue-item-main">
        <div class="queue-item-thumb">
          ${item.thumbnail ? `<img src="${item.thumbnail}" alt="" loading="lazy" onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';" />` : ''}
          <span class="material-symbols-outlined" style="font-size: 24px; color: var(--text-muted); display: none;">${typeIcon}</span>
        </div>
        <div class="queue-item-details">
          <div class="queue-item-title" title="${item.title}">${item.title}</div>
          <div class="queue-item-meta">
            <span class="queue-item-status-pill status-${item.status}" id="status-pill-${item.id}">${item.status.toUpperCase()}</span>
            <span>•</span>
            <span id="speed-${item.id}">${item.speed || '-- B/s'}</span>
            <span>•</span>
            <span id="eta-${item.id}">${item.eta ? `${item.eta} left` : '--'}</span>
            <span>•</span>
            <span id="progress-percent-${item.id}">${progress.toFixed(0)}%</span>
          </div>
        </div>
        <div class="queue-item-controls">
          ${canPause ? `<button class="btn-circle" onclick="QueueUI.pause('${item.id}')" title="Pause"><span class="material-symbols-outlined">pause</span></button>` : ''}
          ${canResume ? `<button class="btn-circle" onclick="QueueUI.resume('${item.id}')" title="Resume"><span class="material-symbols-outlined">play_arrow</span></button>` : ''}
          ${isComplete ? `<a href="/api/download/file/${item.id}" class="btn-circle" title="Download File"><span class="material-symbols-outlined">download</span></a>` : ''}
          ${canCancel ? `<button class="btn-circle btn-circle-danger" onclick="QueueUI.cancel('${item.id}')" title="Cancel"><span class="material-symbols-outlined">close</span></button>` : ''}
        </div>
      </div>
      <div class="progress-track">
        <div class="progress-fill ${item.status}" id="progress-fill-${item.id}" style="width: ${progress}%;"></div>
      </div>
    `;
    
    return card;
  },
  
  updateItemProgress(data) {
    const { id, percent, speed, eta, status } = data;
    
    const fill = $(`progress-fill-${id}`);
    const pct = $(`progress-percent-${id}`);
    const spd = $(`speed-${id}`);
    const et = $(`eta-${id}`);
    const pill = $(`status-pill-${id}`);
    
    if (fill) fill.style.width = `${percent || 0}%`;
    if (pct) pct.textContent = `${(percent || 0).toFixed(0)}%`;
    if (spd) spd.textContent = speed || '-- B/s';
    if (et) et.textContent = eta ? `${eta} left` : '--';
    
    if (pill && status) {
      pill.textContent = status.toUpperCase();
      pill.className = `queue-item-status-pill status-${status}`;
    }
  },
  
  // Live download bar — shows real-time speed/eta always at top of downloader
  _liveBarEl: null,
  updateLiveBar(data) {
    const { percent, speed, eta, status } = data;
    if (!this._liveBarEl) {
      const bar = document.createElement('div');
      bar.id = 'liveDownloadBar';
      bar.className = 'live-download-bar';
      bar.innerHTML = `
        <div class="live-bar-info">
          <span class="material-symbols-outlined" style="font-size:18px;color:var(--accent-color)">downloading</span>
          <span id="liveBarTitle">Downloading...</span>
        </div>
        <div class="live-bar-stats">
          <span id="liveBarSpeed">-- B/s</span>
          <span style="opacity:0.4">•</span>
          <span id="liveBarEta">--</span>
          <span style="opacity:0.4">•</span>
          <span id="liveBarPct">0%</span>
        </div>
        <div class="live-bar-track"><div class="live-bar-fill" id="liveBarFill"></div></div>
      `;
      const section = $('section-downloader');
      if (section) section.prepend(bar);
      this._liveBarEl = bar;
    }
    this._liveBarEl.style.display = 'flex';
    const pctNum = parseFloat(percent || 0).toFixed(0);
    const fill = $('liveBarFill');
    if (fill) fill.style.width = `${pctNum}%`;
    const lspd = $('liveBarSpeed');
    const leta = $('liveBarEta');
    const lpct = $('liveBarPct');
    if (lspd) lspd.textContent = speed && speed !== '' ? speed : '-- B/s';
    if (leta) leta.textContent = eta && eta !== 'N/A' ? `${eta} left` : (status === 'merging' ? 'Merging...' : status === 'converting' ? 'Converting...' : '--');
    if (lpct) lpct.textContent = `${pctNum}%`;
    // Hide bar when done
    if (status === 'completed' || status === 'failed' || status === 'cancelled') {
      setTimeout(() => {
        if (this._liveBarEl) { this._liveBarEl.style.display = 'none'; }
      }, 3000);
    }
  },
  
  updateBadge(data) {
    const badge = $('queueBadge');
    if (!badge) return;
    const total = (data.active || 0) + (data.queued || 0) + (data.paused || 0);
    badge.textContent = total;
    badge.style.display = total > 0 ? 'inline-flex' : 'none';
  },
  
  async pause(id) {
    const res = await apiFetch(`${API.PAUSE}/${id}`, { method: 'POST' });
    if (res.success) {
      Toast.info('Download task paused.');
      this.load();
    } else {
      Toast.error(res.error);
    }
  },
  
  async resume(id) {
    const res = await apiFetch(`${API.RESUME}/${id}`, { method: 'POST' });
    if (res.success) {
      Toast.info('Download task resumed.');
      this.load();
    } else {
      Toast.error(res.error);
    }
  },
  
  async cancel(id) {
    const confirmed = await UIModal.confirm({
      title: 'Cancel Download',
      subtitle: 'Abort harvest operation',
      message: 'Are you sure you want to cancel this download task?',
      icon: 'cancel',
      confirmText: 'Cancel Download',
      isDanger: true
    });
    if (!confirmed) return;
    const res = await apiFetch(`${API.CANCEL}/${id}`, { method: 'POST' });
    if (res.success) {
      Toast.warning('Download task cancelled.');
      ClientCache.invalidate('stats');
      this.load();
    } else {
      Toast.error(res.error);
    }
  },
  
  async pauseAll() {
    const res = await apiFetch(API.QUEUE);
    if (!res.success || !res.data || !res.data.items) return;
    const downloading = res.data.items.filter(i => i.status === 'downloading');
    if (downloading.length === 0) {
      Toast.info('No active tasks to pause.');
      return;
    }
    Toast.info('Pausing all active tasks...');
    await Promise.all(downloading.map(i => apiFetch(`${API.PAUSE}/${i.id}`, { method: 'POST' })));
    Toast.success('All active downloads paused.');
    this.load();
  },
  
  async resumeAll() {
    const res = await apiFetch(API.QUEUE);
    if (!res.success || !res.data || !res.data.items) return;
    const paused = res.data.items.filter(i => i.status === 'paused');
    if (paused.length === 0) {
      Toast.info('No paused tasks to resume.');
      return;
    }
    Toast.info('Resuming all tasks...');
    await Promise.all(paused.map(i => apiFetch(`${API.RESUME}/${i.id}`, { method: 'POST' })));
    Toast.success('All downloads resumed.');
    this.load();
  }
};



// ─── Download History Page Controller ────────────────────────────────────────
const HistoryUI = {
  page: 1,
  limit: 10,
  totalPages: 1,
  
  init() {
    $('historySearchInput')?.addEventListener('input', debounce(() => {
      this.page = 1;
      this.load();
    }, 300));
    
    $('historyTypeFilter')?.addEventListener('change', () => {
      this.page = 1;
      this.load();
    });
    
    $('historySortFilter')?.addEventListener('change', () => {
      this.page = 1;
      this.load();
    });
    
    $('btnHistoryPrev')?.addEventListener('click', () => {
      if (this.page > 1) {
        this.page--;
        this.load();
      }
    });
    
    $('btnHistoryNext')?.addEventListener('click', () => {
      if (this.page < this.totalPages) {
        this.page++;
        this.load();
      }
    });
    
    $('historyExportBtn')?.addEventListener('click', () => this.exportCSV());
  },
  
  async load() {
    const search = $('historySearchInput')?.value || '';
    const type = $('historyTypeFilter')?.value || '';
    const sortBy = $('historySortFilter')?.value || 'created_at';
    
    const params = new URLSearchParams({
      page: this.page,
      limit: this.limit,
      search,
      status: 'completed', // Only show completed items in History
      sortBy,
      order: 'DESC'
    });
    
    const cacheKey = `history:${params.toString()}`;
    const res = await apiFetch(`/api/history?${params.toString()}`, {}, true, 10000); // Cache history requests for 10s
    
    if (res.success) {
      this.totalPages = res.pagination.pages || 1;
      this.renderRows(res.data);
      this.updatePaginationUI(res.pagination);
    }
  },
  
  renderRows(rows) {
    const container = $('historyRowsContainer');
    if (!container) return;
    container.innerHTML = '';
    
    if (rows.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <span class="material-symbols-outlined empty-state-icon">history</span>
          <div class="empty-state-title">No completed extractions</div>
          <div class="empty-state-desc">Harvester logs are empty. Extracted audio or video files will appear here.</div>
        </div>`;
      return;
    }
    
    const fragment = document.createDocumentFragment();
    rows.forEach(row => {
      const el = document.createElement('div');
      el.className = 'history-item-row';
      
      const typeIcon = row.file_type === 'audio' ? 'music_note' : 'movie';
      const sizeStr = row.total_bytes ? formatBytes(row.total_bytes) : 'Dynamic Size';
      
      el.innerHTML = `
        <div class="history-item-thumb">
          ${row.thumbnail ? `<img src="${row.thumbnail}" alt="" loading="lazy" onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';" />` : ''}
          <span class="material-symbols-outlined" style="font-size: 20px; color: var(--text-muted); display: none;">${typeIcon}</span>
        </div>
        <div class="history-item-title" title="${row.title}">${row.title}</div>
        <div class="history-item-format">${row.format.toUpperCase()}</div>
        <div class="history-item-size">${sizeStr}</div>
        <div class="history-item-date">${formatDate(row.created_at)}</div>
        <div class="history-item-actions">
          <button class="btn-circle btn-circle-danger delete-history-btn" title="Delete record & files"><span class="material-symbols-outlined">delete</span></button>
        </div>
      `;
      
      // Delete event
      el.querySelector('.delete-history-btn').addEventListener('click', async (e) => {
        e.stopPropagation();
        const confirmed = await UIModal.confirm({
          title: 'Delete History Record',
          subtitle: 'Unlink finished media & remove log',
          message: `Are you sure you want to delete "${row.title || 'this item'}" from history and delete the downloaded file?`,
          icon: 'delete_forever',
          confirmText: 'Delete Record',
          isDanger: true
        });
        if (!confirmed) return;
        
        try {
          const res = await apiFetch(`/api/history/${row.id}`, { method: 'DELETE' });
          if (!res.success) throw new Error(res.error || 'Failed to remove log.');
          Toast.success('History log and files deleted.');
          ClientCache.invalidate('history');
          ClientCache.invalidate('stats');
          this.load();
        } catch (err) {
          Toast.error(err.message);
        }
      });
      
      fragment.appendChild(el);
    });
    container.appendChild(fragment);
  },
  
  updatePaginationUI(pag) {
    const curPage = pag.page || 1;
    const totPages = pag.pages || 1;
    
    $('historyPaginationInfo').textContent = `Showing Page ${curPage} of ${totPages}`;
    
    $('btnHistoryPrev').disabled = curPage <= 1;
    $('btnHistoryNext').disabled = curPage >= totPages;
  },
  
  exportCSV() {
    window.open('/api/history/export', '_blank');
    Toast.success('CSV log exported successfully.');
  }
};

// ─── Settings Manager & System Reset Wizard ──────────────────────────────────
const Settings = {
  init() {
    // System Reset triggers
    $('triggerResetBtn')?.addEventListener('click', () => this.triggerResetWizard());
  },
  
  // WIPE & RESET APPLICATION FLOW (Warnings -> Confirm -> Destruction input confirm -> Trigger reset)
  async triggerResetWizard() {
    const confirmed = await UIModal.confirm({
      title: 'Wipe Warning',
      subtitle: 'Irreversible destructive action',
      message: 'Are you absolutely sure you want to perform a factory reset? This will unlink finished files, cancel active downloads, flush cache registries, and wipe all download histories.',
      icon: 'warning',
      confirmText: 'Proceed to Verify',
      isDanger: true
    });
    if (!confirmed) {
      Toast.info('Wipe sequence aborted.');
      return;
    }
    this.triggerDestructiveConfirm();
  },
  
  triggerDestructiveConfirm() {
    const destModal = $('destructiveModal');
    if (!destModal) return;
    
    destModal.classList.add('active');
    
    const cancelBtn = $('destructiveCancelBtn');
    const confirmBtn = $('destructiveConfirmBtn');
    const input = $('destructiveConfirmInput');
    
    if (input) {
      input.value = '';
      if (confirmBtn) confirmBtn.disabled = true;
    }
    
    const checkInput = () => {
      if (confirmBtn && input) {
        confirmBtn.disabled = input.value !== 'RESET';
      }
    };
    
    input?.addEventListener('input', checkInput);
    
    const cleanup = () => {
      destModal.classList.remove('active');
      input?.removeEventListener('input', checkInput);
      cancelBtn.removeEventListener('click', onCancel);
      confirmBtn.removeEventListener('click', onConfirm);
    };
    
    const onCancel = () => {
      cleanup();
      Toast.info('System reset aborted at secondary phase.');
    };
    
    const onConfirm = async () => {
      cleanup();
      
      Toast.warning('Wiping data & shutting down active downloads...');
      
      try {
        const res = await apiFetch(API.SYSTEM_RESET, { method: 'POST' });
        if (!res.success) throw new Error(res.error || 'Reset API call failed.');
        
        // Success notification
        Toast.success('System reset completed successfully.');
        
        // Reset local storage
        localStorage.clear();
        sessionStorage.clear();
        
        // Clear caches
        ClientCache.clear();
        
        // Reload after delay
        setTimeout(() => {
          window.location.reload();
        }, 1500);
        
      } catch (err) {
        Toast.error(`Wipe failed: ${err.message}`);
      }
    };
    
    cancelBtn.addEventListener('click', onCancel);
    confirmBtn.addEventListener('click', onConfirm);
  }
};

// ─── Deep linking URL parameter triggers ──────────────────────────────────
function checkUrlParams() {
  const params = new URLSearchParams(window.location.search);
  const analyzeUrl = params.get('v') || params.get('url');
  
  if (analyzeUrl) {
    const input = $('urlInput');
    if (input) {
      input.value = analyzeUrl.length === 11 ? `https://www.youtube.com/watch?v=${analyzeUrl}` : analyzeUrl;
      input.dispatchEvent(new Event('input'));
    }
    Nav.navigate('downloader');
    Harvester.analyze();
    window.history.replaceState({}, document.title, window.location.pathname);
  }
}

window.quickSearch = function(query) {
  if (!query) return;
  const input = $('urlInput');
  if (input) {
    input.value = query;
    input.dispatchEvent(new Event('input'));
  }
  Nav.navigate('downloader');
  Harvester.analyze();
};

window.triggerQuickPaste = function(type) {
  if (type === 'video') {
    $('urlInput').value = 'https://www.youtube.com/watch?v=VeC9L7XS4og';
  } else if (type === 'audio') {
    $('urlInput').value = 'https://www.youtube.com/watch?v=VeC9L7XS4og';
  } else if (type === 'album') {
    $('urlInput').value = 'https://music.youtube.com/browse/MPREb_9nqEki4ZDpp';
  } else if (type === 'playlist') {
    $('urlInput').value = 'https://www.youtube.com/playlist?list=PL4fGSI1pDJn5kI81J1NSb512R0yK8Uo1R';
  } else if (type === 'shorts') {
    $('urlInput').value = 'https://www.youtube.com/shorts/5kS7a0F3HdA';
  } else if (type === 'history') {
    Nav.navigate('history');
    return;
  }
  $('urlInput').dispatchEvent(new Event('input'));
  Harvester.analyze();
};

// ─── App Bootstrap ──────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  Theme.init();
  Toast.init();
  SocketClient.init();
  Nav.init();
  Harvester.init();
  VideoPlayer.init();
  HistoryUI.init();
  Settings.init();
  
  // Load initial queue counts
  QueueUI.load();
  
  // Check deep links
  checkUrlParams();
  
  console.log('⚡ YT-Sonic harvesters operational.');
});

// Expose QueueUI and VideoPlayer globally
window.QueueUI = QueueUI;
window.VideoPlayer = VideoPlayer;
