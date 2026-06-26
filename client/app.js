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
  MUSIC_SEARCH: '/api/music/search',
  MUSIC_STREAM: '/api/music/stream',
  MUSIC_SIMILAR: '/api/music/similar',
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
    
    // Sync theme buttons
    $('sidebarThemeToggle')?.addEventListener('click', () => Theme.toggle());
    $('mobileThemeToggle')?.addEventListener('click', () => Theme.toggle());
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

// ─── Theme Manager (Light & Dark Only) ──────────────────────────────────────
const Theme = {
  current: 'dark',
  
  init() {
    const saved = localStorage.getItem('sonic_theme');
    const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const initialTheme = saved || (systemDark ? 'dark' : 'light');
    this.set(initialTheme);
  },
  
  set(theme) {
    this.current = theme;
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.className = theme;
    localStorage.setItem('sonic_theme', theme);
    
    // Update icons and labels
    const icon = theme === 'dark' ? 'light_mode' : 'dark_mode';
    const label = theme === 'dark' ? 'Light Mode' : 'Dark Mode';
    
    const sidebarIcon = $('themeToggleIcon');
    const sidebarLabel = $('themeToggleLabel');
    const mobileBtn = $('mobileThemeToggle');
    
    if (sidebarIcon) sidebarIcon.textContent = icon;
    if (sidebarLabel) sidebarLabel.textContent = label;
    if (mobileBtn) mobileBtn.textContent = icon;
  },
  
  toggle() {
    const target = this.current === 'dark' ? 'light' : 'dark';
    this.set(target);
    Toast.info(`Switched to ${target} theme.`);
  }
};

// ─── Socket.io State Receivers ──────────────────────────────────────────────
const SocketClient = {
  socket: null,
  
  init() {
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
      const browser = localStorage.getItem('pref_cookies_browser') || 'chrome';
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
      const dialogRes = await fetch('/api/system/dialog/folder');
      const dialogData = await dialogRes.json();
      
      if (!dialogData.success) {
        if (downloadBtn) downloadBtn.disabled = false;
        if (btnText) btnText.textContent = 'Start Download';
        if (dialogData.error !== 'Cancelled') Toast.error(dialogData.error);
        return;
      }
      
      const customPath = dialogData.path;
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
          browser: localStorage.getItem('pref_cookies_browser') || 'chrome'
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
    const isVideoOnly = targetFormat && (!targetFormat.acodec || targetFormat.acodec === 'none');

    // Show loading spinner
    if (spinner) spinner.classList.add('active');
    
    // Remember current position and playback state
    const currentPos = video.currentTime || 0;
    const wasPlaying = !video.paused;

    // Pause current playing elements
    video.pause();
    if (audio) { audio.pause(); audio.src = ''; }

    try {
      const browser = localStorage.getItem('pref_cookies_browser') || 'chrome';
      const urlQuery = `/api/music/video-stream?id=${this._meta.id}&browser=${browser}` + (isAuto ? '' : `&format=${formatId}`);
      const res = await apiFetch(urlQuery, {}, true, 2 * 60 * 60 * 1000);
      if (!res.success || !res.url) throw new Error(res.error || 'Stream not available');

      // Setup audio element reference
      this._audioEl = audio;

      if (isVideoOnly) {
        this._isDualStream = true;
        // Fetch audio stream URL if not cached
        if (!this._audioUrl) {
          const browser = localStorage.getItem('pref_cookies_browser') || 'chrome';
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
    if (!confirm('Cancel this harvest operation?')) return;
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

// ─── Music Discovery & Player Controller ────────────────────────────────────
const MusicPlayer = {
  // Offline fallback songs (intentionally empty — trending API provides content)
  defaultSongs: [],

  
  songs: [],
  trendingSongs: [],
  similarSongs: [],
  currentIndex: -1,
  currentTrack: null,
  isPlaying: false,
  audio: null,
  shuffle: false,
  repeat: 'all', // 'all' | 'one' | 'none'
  autoplay: true,
  // videoId -> { url, expiresAt } — TTL matches YouTube signed URL lifetime (~6h)
  streamCache: new Map(),
  STREAM_TTL_MS: 5.5 * 60 * 60 * 1000, // 5.5 hours

  _streamCacheGet(id) {
    const entry = this.streamCache.get(id);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) { this.streamCache.delete(id); return null; }
    return entry.url;
  },
  _streamCacheSet(id, url) {
    this.streamCache.set(id, { url, expiresAt: Date.now() + this.STREAM_TTL_MS });
  },

  // In-flight prefetch promises — prevents duplicate concurrent fetches for the same id
  _inflight: new Map(),
  // Token incremented on every play() call — stale async plays bail when token changes
  _playToken: 0,

  // Kick off a stream URL fetch in the background; returns the promise
  _prefetchStream(track) {
    if (!track || track.isStatic) return Promise.resolve(null);
    const cached = this._streamCacheGet(track.id);
    if (cached) return Promise.resolve(cached);
    if (this._inflight.has(track.id)) return this._inflight.get(track.id);

    const browser = localStorage.getItem('pref_cookies_browser') || 'chrome';
    const p = fetch(`${API.MUSIC_STREAM}?id=${track.id}&browser=${browser}`)
      .then(r => r.json())
      .then(data => {
        if (data.success && data.url) {
          this._streamCacheSet(track.id, data.url);
          return data.url;
        }
        return null;
      })
      .catch(() => null)
      .finally(() => this._inflight.delete(track.id));

    this._inflight.set(track.id, p);
    return p;
  },
  history: [],
  
  init() {
    this.audio = $('song');
    if (!this.audio) return;
    
    // Fetch daily trending music
    this.loadTrendingHits();
    
    // Bind main player UI actions
    $('playerPlayPause')?.addEventListener('click', () => this.togglePlay());
    $('playerForward')?.addEventListener('click', () => this.nextTrack());
    $('playerBackward')?.addEventListener('click', () => this.prevTrack());
    
    $('playerShuffle')?.addEventListener('click', () => this.toggleShuffle());
    $('playerRepeat')?.addEventListener('click', () => this.toggleRepeat());
    $('playerShareBtn')?.addEventListener('click', () => this.toggleSharePanel());
    $('playerDownloadBtn')?.addEventListener('click', () => this.downloadCurrentTrack());
    
    // Seek sliders
    const slider = $('playerSlider');
    this.audio.addEventListener('timeupdate', () => {
      if (this.audio.duration && slider) {
        slider.value = (this.audio.currentTime / this.audio.duration) * 100;
        const curTimeStr = formatDuration(this.audio.currentTime);
        const totalTimeStr = formatDuration(this.audio.duration);
        
        $('playerCurTime').textContent = curTimeStr;
        $('playerTotalTime').textContent = totalTimeStr;
        
        // Sync footer player
        const footerFill = $('footerProgressFill');
        if (footerFill) footerFill.style.width = `${slider.value}%`;
        
        const fCur = $('footerCurTime');
        const fTot = $('footerTotalTime');
        if (fCur) fCur.textContent = curTimeStr;
        if (fTot) fTot.textContent = totalTimeStr;
      }
    });
    
    slider?.addEventListener('input', () => {
      if (this.audio.duration) {
        this.audio.currentTime = (slider.value / 100) * this.audio.duration;
      }
    });
    
    // Volume Control
    const vSlider = $('volumeSlider');
    const fVSlider = $('footerVolumeSlider');
    
    const setVolume = (val) => {
      this.audio.volume = val / 100;
      const icon = $('volumeIcon');
      const fIcon = $('footerVolumeIcon');
      const iconName = val == 0 ? 'volume_off' : (val < 50 ? 'volume_down' : 'volume_up');
      
      if (icon) icon.textContent = iconName;
      if (fIcon) fIcon.textContent = iconName;
      if (vSlider) vSlider.value = val;
      if (fVSlider) fVSlider.value = val;
    };
    
    vSlider?.addEventListener('input', () => setVolume(vSlider.value));
    fVSlider?.addEventListener('input', () => setVolume(fVSlider.value));
    
    // Desktop Footer Player Bindings
    $('footerPlayPause')?.addEventListener('click', () => this.togglePlay());
    $('footerForward')?.addEventListener('click', () => this.nextTrack());
    $('footerBackward')?.addEventListener('click', () => this.prevTrack());
    $('footerShuffle')?.addEventListener('click', () => this.toggleShuffle());
    $('footerRepeat')?.addEventListener('click', () => this.toggleRepeat());
    $('footerShare')?.addEventListener('click', () => this.toggleSharePanel());
    $('footerQueueNav')?.addEventListener('click', () => Nav.navigate('queue'));
    
    // Seek on footer progress bar click
    $('footerProgressBar')?.addEventListener('click', (e) => {
      const bar = $('footerProgressBar');
      if (this.audio.duration && bar) {
        const rect = bar.getBoundingClientRect();
        const clickX = e.clientX - rect.left;
        const width = rect.right - rect.left;
        const pct = clickX / width;
        this.audio.currentTime = pct * this.audio.duration;
      }
    });
    
    // Share Panel Option Buttons
    $('shareWhatsapp')?.addEventListener('click', () => this.shareTrack('whatsapp'));
    $('shareTelegram')?.addEventListener('click', () => this.shareTrack('telegram'));
    $('shareTwitter')?.addEventListener('click', () => this.shareTrack('twitter'));
    $('shareCopy')?.addEventListener('click', () => this.shareTrack('copy'));
    
    // Autoplay switch
    const autotoggle = $('autoplayToggle');
    if (autotoggle) {
      autotoggle.checked = this.autoplay;
      autotoggle.addEventListener('change', () => {
        this.autoplay = autotoggle.checked;
        Toast.info(this.autoplay ? 'Autoplay enabled.' : 'Autoplay disabled.');
      });
    }
    
    // Audio ended
    this.audio.addEventListener('ended', () => {
      if (this.repeat === 'one') {
        this.audio.currentTime = 0;
        this.audio.play().catch(e => console.warn(e));
      } else {
        this.nextTrack();
      }
    });
    
    // Search indexer bindings
    const sInput = $('musicSearchInput');
    const sBtn = $('musicSearchBtn');
    
    const triggerSearch = () => {
      const q = sInput?.value?.trim();
      if (q) this.searchMusic(q);
    };
    
    sBtn?.addEventListener('click', triggerSearch);
    sInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') triggerSearch();
    });
    
    sInput?.addEventListener('input', () => {
      $('musicSearchClearBtn').style.display = sInput.value ? 'flex' : 'none';
    });
    
    const clearSearch = () => {
      if (sInput) sInput.value = '';
      const sClearBtn = $('musicSearchClearBtn');
      if (sClearBtn) sClearBtn.style.display = 'none';
      const clearResultsBtn = $('clearSearchResultsBtn');
      if (clearResultsBtn) clearResultsBtn.style.display = 'none';
      
      const titleText = $('musicListTitleText');
      if (titleText) titleText.textContent = 'Trending Hits';
      const titleIcon = $('musicListTitleIcon');
      if (titleIcon) titleIcon.textContent = 'trending_up';
      
      this.songs = [...this.trendingSongs];
      this.renderMusicGrid(this.songs);
      this.syncActiveTracks();
    };

    $('musicSearchClearBtn')?.addEventListener('click', clearSearch);
    $('clearSearchResultsBtn')?.addEventListener('click', () => {
      clearSearch();
      Toast.info('Search results cleared.');
    });
    
    // Genre tags click bindings
    qsa('#genresContainer .music-tag').forEach(tag => {
      tag.addEventListener('click', () => {
        qsa('#genresContainer .music-tag').forEach(t => t.classList.remove('active'));
        tag.classList.add('active');
        const genre = tag.dataset.genre;
        if (genre) {
          if (sInput) sInput.value = tag.textContent;
          if ($('musicSearchClearBtn')) $('musicSearchClearBtn').style.display = 'flex';
          this.searchMusic(tag.textContent);
        }
      });
    });
    
    // Keyboard Space play pause bind
    document.addEventListener('keydown', (e) => {
      const el = document.activeElement.tagName;
      if (e.code === 'Space' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(el)) {
        e.preventDefault();
        this.togglePlay();
      }
    });
  },
  
  async loadTrendingHits() {
    const grid = $('unifiedMusicGrid');
    if (grid) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1; padding: 40px 20px;">
          <span class="fa-solid fa-circle-notch fa-spin empty-state-icon" style="color: var(--accent-color);"></span>
          <div class="empty-state-title">Fetching Daily Trending Hits...</div>
          <div class="empty-state-desc">Connecting to YouTube Music trending list...</div>
        </div>`;
    }
    
    try {
      const res = await apiFetch('/api/music/trending');
      if (!res.success) throw new Error(res.error || 'Failed to load trending music.');
      
      const mapped = res.data.map(song => ({
        id: song.id,
        name: song.title,
        artist: song.author,
        cover: song.thumbnail,
        url: `https://www.youtube.com/watch?v=${song.id}`,
        duration: song.duration,
        isStatic: false,
        country: song.country
      }));
      
      this.trendingSongs = mapped;
      
      const sInput = $('musicSearchInput');
      if (!sInput || !sInput.value.trim()) {
        this.songs = [...this.trendingSongs];
        this.renderMusicGrid(this.songs);
        // Auto-prime player UI with first track if nothing is playing yet
        if (!this.currentTrack && this.songs.length > 0) {
          this.primePlayerUI(this.songs[0]);
        }
      }
    } catch (err) {
      console.warn('Trending music load failed, falling back to static songs:', err.message);
      const mappedStatic = this.defaultSongs.map(song => ({
        ...song,
        isStatic: true
      }));
      this.trendingSongs = mappedStatic;
      const sInput = $('musicSearchInput');
      if (!sInput || !sInput.value.trim()) {
        this.songs = [...this.trendingSongs];
        this.renderMusicGrid(this.songs);
      }
    }
  },

  // Timer ID for auto-rotating trending song
  _autoRotateTimer: null,

  // Update player card & footer bar with track info WITHOUT starting playback
  // Also starts a 3-hour auto-rotation through trending songs if nothing is playing
  primePlayerUI(track) {
    if (!track) return;
    const fallbackCover = 'https://github.com/ecemgo/mini-samples-great-tricks/assets/13468728/398875d0-9b9e-494a-8906-210aa3f777e0';
    $('playerTitle').textContent = track.name;
    $('playerArtist').textContent = track.artist;
    $('playerArtwork').src = track.cover || fallbackCover;
    $('footerTitle').textContent = track.name;
    $('footerArtist').textContent = track.artist;
    $('footerArt').src = track.cover || fallbackCover;
    this.currentIndex = this.songs.findIndex(s => s.id === track.id);
    if (this.currentIndex === -1) this.currentIndex = 0;
    this.currentTrack = track;
    this.syncActiveTracks();

    // Start 3-hour auto-rotation: pick a new random trending song every 3h
    // Rotation is cancelled as soon as the user manually plays/selects a track
    if (this._autoRotateTimer) clearInterval(this._autoRotateTimer);
    this._autoRotateTimer = setInterval(() => {
      // Only rotate if nothing has actually started playing (audio paused/at 0)
      const audio = $('song');
      const isIdle = !audio || (audio.paused && audio.currentTime === 0);
      if (isIdle && this.trendingSongs && this.trendingSongs.length > 0) {
        const randomTrack = this.trendingSongs[Math.floor(Math.random() * this.trendingSongs.length)];
        this.primePlayerUI(randomTrack);
      }
    }, 3 * 60 * 60 * 1000); // 3 hours
  },

  renderMusicGrid(songsList) {
    const grid = $('unifiedMusicGrid');
    if (!grid) return;
    grid.innerHTML = '';
    
    if (songsList.length === 0) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1; padding: 40px 20px;">
          <span class="material-symbols-outlined empty-state-icon">library_music</span>
          <div class="empty-state-title">No Tracks Found</div>
          <div class="empty-state-desc">Try another search query or check your connection.</div>
        </div>`;
      return;
    }
    
    const fragment = document.createDocumentFragment();
    songsList.forEach((song, idx) => {
      fragment.appendChild(this.createSongCard(song, () => {
        this.currentIndex = idx;
        this.songs = [...songsList];
        this.play(song);
      }));
    });
    grid.appendChild(fragment);
  },

  async searchMusic(query) {
    const grid = $('unifiedMusicGrid');
    const btn = $('musicSearchBtn');
    
    if (grid) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1; padding: 40px 20px;">
          <span class="fa-solid fa-circle-notch fa-spin empty-state-icon" style="color: var(--accent-color);"></span>
          <div class="empty-state-title">Indexing YouTube Music...</div>
          <div class="empty-state-desc">Searching the YT harvesters for matches.</div>
        </div>`;
    }
    
    if (btn) btn.disabled = true;
    
    try {
      const res = await apiFetch(`${API.MUSIC_SEARCH}?q=${encodeURIComponent(query)}`);
      if (!res.success) throw new Error(res.error || 'Search index error.');
      
      const titleText = $('musicListTitleText');
      if (titleText) titleText.textContent = `Search Results for "${query.slice(0, 15)}${query.length > 15 ? '...' : ''}"`;
      const titleIcon = $('musicListTitleIcon');
      if (titleIcon) titleIcon.textContent = 'search';
      
      const sClearBtn = $('musicSearchClearBtn');
      if (sClearBtn) sClearBtn.style.display = 'flex';
      const clearResultsBtn = $('clearSearchResultsBtn');
      if (clearResultsBtn) clearResultsBtn.style.display = 'block';
      
      if (!res.data || res.data.length === 0) {
        if (grid) {
          grid.innerHTML = `
            <div class="empty-state" style="grid-column: 1 / -1;">
              <span class="material-symbols-outlined empty-state-icon">search_off</span>
              <div class="empty-state-title">No Matches Detected</div>
              <div class="empty-state-desc">Try searching other keywords.</div>
            </div>`;
        }
        return;
      }
      
      const mapped = res.data.map(song => ({
        id: song.id,
        name: song.title,
        artist: song.author,
        cover: song.thumbnail,
        url: `https://www.youtube.com/watch?v=${song.id}`,
        duration: song.duration,
        isStatic: false
      }));
      
      this.songs = [...mapped];
      this.renderMusicGrid(mapped);
      this.syncActiveTracks();
      
    } catch (e) {
      Toast.error(e.message);
      if (grid) grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;color:var(--color-error);">${e.message}</div>`;
    } finally {
      if (btn) btn.disabled = false;
    }
  },
  
  createSongCard(track, onPlayClick) {
    const card = document.createElement('div');
    card.className = 'music-song-card';
    card.id = `music-card-${track.id}`;
    
    const countryBadge = track.country ? `<span class="music-country-badge">${track.country}</span>` : '';
    // Estimate 320kbps MP3 size from duration (320000 bits/sec ÷ 8 = 40000 bytes/sec)
    // If this track has been analyzed via the downloader, use exact duration from cache
    const cachedDuration = (Harvester.exactSizeCache || {})[track.id];
    const effectiveDuration = cachedDuration || (track.duration && track.duration > 0 ? track.duration : 0);
    const isExact = !!cachedDuration;
    const estSizeStr = effectiveDuration > 0 ? formatBytes(Math.round(effectiveDuration * 40000)) : null;
    const durationStr = track.duration && track.duration > 0 ? formatDuration(track.duration) : null;
    
    card.innerHTML = `
      <div class="music-song-card-thumb">
        <img src="${track.cover || 'https://github.com/ecemgo/mini-samples-great-tricks/assets/13468728/398875d0-9b9e-494a-8906-210aa3f777e0'}" alt="" loading="lazy" onerror="this.src='https://github.com/ecemgo/mini-samples-great-tricks/assets/13468728/398875d0-9b9e-494a-8906-210aa3f777e0';" />
        ${countryBadge}
        <div class="music-song-card-overlay">
          <div class="spotify-play-btn-circle">
            <span class="material-symbols-outlined">play_arrow</span>
          </div>
          <div class="spotify-equalizer-bars">
            <div class="eq-bar"></div>
            <div class="eq-bar"></div>
            <div class="eq-bar"></div>
            <div class="eq-bar"></div>
          </div>
        </div>
      </div>
      <div class="music-song-title" title="${track.name}">${track.name}</div>
      <div class="music-song-artist" title="${track.artist}">${track.artist}</div>
      <div class="music-song-meta">
        ${durationStr ? `<span class="music-meta-chip"><span class="material-symbols-outlined" style="font-size:12px;">schedule</span>${durationStr}</span>` : ''}
        ${estSizeStr ? `<span class="music-meta-chip music-meta-size-chip${isExact ? ' exact' : ''}" title="${isExact ? 'Exact' : 'Estimated'} 320kbps MP3 size"><span class="material-symbols-outlined" style="font-size:12px;">audio_file</span>${isExact ? '' : '~'}${estSizeStr}</span>` : ''}
      </div>
      <div class="music-song-card-actions">
        <button class="btn-circle fav-btn" style="width: 32px; height: 32px;" title="Favorite Track"><span class="material-symbols-outlined" style="font-size: 16px;">favorite</span></button>
        <button class="btn-circle download-shortcut-btn" style="width: 32px; height: 32px;" title="Harvest File"><span class="material-symbols-outlined" style="font-size: 16px;">download</span></button>
      </div>
    `;
    
    // Hover-prefetch: start fetching the stream URL as soon as the mouse enters the card.
    // If the user clicks, the in-flight promise is reused — no duplicate request.
    let hoverTimer = null;
    card.addEventListener('mouseenter', () => {
      if (track.isStatic || this._streamCacheGet(track.id)) return;
      hoverTimer = setTimeout(() => this._prefetchStream(track), 250);
    });
    card.addEventListener('mouseleave', () => clearTimeout(hoverTimer));

    card.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      onPlayClick();
    });
    
    // Add logic to fav
    card.querySelector('.fav-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      const span = e.currentTarget.querySelector('span');
      span.classList.toggle('fill-icon');
      if (span.classList.contains('fill-icon')) {
        span.style.color = '#ff5722';
        span.style.fontVariationSettings = "'FILL' 1";
        Toast.success(`Added to favorites: "${track.name}"`);
      } else {
        span.style.color = '';
        span.style.fontVariationSettings = "'FILL' 0";
      }
    });
    
    // Download shortcut
    card.querySelector('.download-shortcut-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      window.quickSearch(track.url);
      Toast.success(`Transferred "${track.name}" to Downloader`);
    });
    
    return card;
  },
  
  async play(track) {
    if (!track) return;

    // Close share panel
    $('sharePanel')?.classList.add('hidden');

    // Cancel auto-rotate timer
    if (this._autoRotateTimer) {
      clearInterval(this._autoRotateTimer);
      this._autoRotateTimer = null;
    }

    // Abort any previous pending play — prevents race when user clicks fast
    this._playToken = (this._playToken || 0) + 1;
    const myToken = this._playToken;

    // Pause current audio immediately
    this.audio.pause();
    this.isPlaying = false;

    this.currentTrack = track;

    // Update all UI instantly — artwork, title, player card, footer
    const fallback = 'https://github.com/ecemgo/mini-samples-great-tricks/assets/13468728/398875d0-9b9e-494a-8906-210aa3f777e0';
    $('playerTitle').textContent  = track.name;
    $('playerArtist').textContent = track.artist;
    $('playerArtwork').src        = track.cover || fallback;
    $('footerTitle').textContent  = track.name;
    $('footerArtist').textContent = track.artist;
    $('footerArt').src            = track.cover || fallback;
    this.syncActiveTracks();
    this.updateUIPlayState();

    // ── Static track ──────────────────────────────────────────────────────────
    if (track.isStatic) {
      this.audio.src = track.src;
      this.isPlaying = true;
      this.updateUIPlayState();
      this.audio.play().catch(e => {
        console.warn('Audio blocked:', e.message);
        this.isPlaying = false;
        this.updateUIPlayState();
      });
      this.fetchSimilarTracks(track);
      this.prefetchNextTrack();
      return;
    }

    // ── Cached URL — instant play ─────────────────────────────────────────────
    const cachedUrl = this._streamCacheGet(track.id);
    if (cachedUrl) {
      this.audio.src = cachedUrl;
      this.isPlaying = true;
      this.updateUIPlayState();
      this.audio.play().catch(e => {
        console.warn('Audio blocked:', e.message);
        this.isPlaying = false;
        this.updateUIPlayState();
      });
      // Non-blocking background work
      this.fetchSimilarTracks(track);
      this.prefetchNextTrack();
      return;
    }

    // ── Cold track — fetch URL, show spinner on card only ────────────────────
    const activeCard = $(`music-card-${track.id}`);
    if (activeCard) activeCard.classList.add('loading');

    let playUrl;
    try {
      playUrl = await this._prefetchStream(track);
    } catch (e) {
      playUrl = null;
    }

    // If user clicked a different track while we were waiting — bail silently
    if (myToken !== this._playToken) return;

    if (activeCard) activeCard.classList.remove('loading');

    if (!playUrl) {
      Toast.error('Stream extraction failed. Opening in Downloader.');
      window.quickSearch(track.url);
      return;
    }

    // Set src and play — do NOT call audio.load(), it resets the buffer
    this.audio.src = playUrl;
    this.isPlaying = true;
    this.updateUIPlayState();
    this.audio.play().catch(e => {
      console.warn('Audio blocked:', e.message);
      this.isPlaying = false;
      this.updateUIPlayState();
    });

    // Non-blocking background work after audio starts
    this.fetchSimilarTracks(track);
    this.prefetchNextTrack();
  },
  
  syncActiveTracks() {
    qsa('.music-song-card').forEach(card => {
      card.classList.remove('selected');
      card.classList.remove('playing');
    });
    if (this.currentTrack) {
      const activeCard = $(`music-card-${this.currentTrack.id}`);
      if (activeCard) {
        activeCard.classList.add('selected');
        if (this.isPlaying) {
          activeCard.classList.add('playing');
        }
      }
    }
  },
  
  togglePlay() {
    if (!this.currentTrack && this.songs.length > 0) {
      this.currentIndex = 0;
      this.play(this.songs[0]);
      return;
    }
    if (!this.currentTrack) return;
    
    if (this.isPlaying) {
      this.audio.pause();
      this.isPlaying = false;
    } else {
      this.audio.play().catch(e => console.warn(e));
      this.isPlaying = true;
    }
    this.updateUIPlayState();
  },
  
  updateUIPlayState() {
    const playIcon = $('playerPlayPause');
    const fPlayIcon = $('footerPlayPause');
    const art = $('playerArtwork');
    
    const iconName = this.isPlaying ? 'pause' : 'play_arrow';
    
    if (playIcon) playIcon.textContent = iconName;
    if (fPlayIcon) fPlayIcon.textContent = iconName;
    
    if (art) {
      if (this.isPlaying) art.classList.add('playing');
      else art.classList.remove('playing');
    }
    this.syncActiveTracks();
  },
  
  nextTrack() {
    if (this.autoplay && this.similarSongs.length > 0) {
      const next = this.similarSongs.shift();
      this.renderSimilarTracks();

      // Never push into this.songs — that causes extra cards in the grid.
      // Just update currentIndex if the track already exists there.
      const idx = this.songs.findIndex(s => s.id === next.id);
      if (idx !== -1) {
        this.currentIndex = idx;
      }
      // Play without touching the grid at all
      this.play(next);
      return;
    }
    
    if (this.songs.length === 0) return;
    
    let nextIdx = this.currentIndex + 1;
    if (this.shuffle) {
      nextIdx = Math.floor(Math.random() * this.songs.length);
    } else if (nextIdx >= this.songs.length) {
      nextIdx = this.repeat === 'all' ? 0 : -1;
    }
    
    if (nextIdx !== -1) {
      this.currentIndex = nextIdx;
      this.play(this.songs[nextIdx]);
    } else {
      Toast.info('Queue finished.');
      this.isPlaying = false;
      this.updateUIPlayState();
    }
  },
  
  prevTrack() {
    if (this.currentIndex > 0) {
      this.currentIndex--;
      this.play(this.songs[this.currentIndex]);
    } else if (this.songs.length > 0 && this.repeat === 'all') {
      this.currentIndex = this.songs.length - 1;
      this.play(this.songs[this.currentIndex]);
    }
  },
  
  toggleShuffle() {
    this.shuffle = !this.shuffle;
    const btn = $('playerShuffle');
    const fBtn = $('footerShuffle');
    
    if (btn) btn.classList.toggle('active', this.shuffle);
    if (fBtn) fBtn.classList.toggle('active', this.shuffle);
    Toast.info(this.shuffle ? 'Shuffle enabled.' : 'Shuffle disabled.');
  },
  
  toggleRepeat() {
    const btn = $('playerRepeat');
    const fBtn = $('footerRepeat');
    
    if (this.repeat === 'all') {
      this.repeat = 'one';
      if (btn) btn.textContent = 'repeat_one';
      if (fBtn) fBtn.textContent = 'repeat_one';
      if (btn) btn.classList.add('active');
      if (fBtn) fBtn.classList.add('active');
      Toast.info('Repeating current track.');
    } else if (this.repeat === 'one') {
      this.repeat = 'none';
      if (btn) btn.textContent = 'repeat';
      if (fBtn) fBtn.textContent = 'repeat';
      if (btn) btn.classList.remove('active');
      if (fBtn) fBtn.classList.remove('active');
      Toast.info('Repeat disabled.');
    } else {
      this.repeat = 'all';
      if (btn) btn.textContent = 'repeat';
      if (fBtn) fBtn.textContent = 'repeat';
      if (btn) btn.classList.add('active');
      if (fBtn) fBtn.classList.add('active');
      Toast.info('Repeating all queue tracks.');
    }
  },
  
  async fetchSimilarTracks(track) {
    const container = $('similarSongsList');
    if (!container) return;

    $('similarTracksPanel').style.display = 'block';
    // Show skeleton rows immediately — panel size is already reserved
    this._showSimilarSkeleton();

    try {
      const params = new URLSearchParams({
        title:    track.name,
        artist:   track.artist || '',
        id:       track.id    || '',
        duration: track.duration || 0
      });

      const res = await apiFetch(`${API.MUSIC_SIMILAR}?${params.toString()}`);
      if (!res.success || !res.data || res.data.length === 0) {
        container.innerHTML = '<div style="height:72px;display:flex;align-items:center;padding:0 12px;font-size:0.8rem;color:var(--text-muted);font-weight:600;">No recommendations matched.</div>';
        return;
      }

      this.similarSongs = res.data.map(item => ({
        id:       item.id,
        name:     item.title,
        artist:   item.author,
        cover:    item.thumbnail,
        url:      `https://www.youtube.com/watch?v=${item.id}`,
        duration: item.duration,
        isStatic: false
      })).filter(t => t.id !== track.id);

      this.renderSimilarTracks();
    } catch (err) {
      console.warn(err.message);
      container.innerHTML = '<div style="height:72px;display:flex;align-items:center;padding:0 12px;font-size:0.8rem;color:var(--text-muted);font-weight:600;">Recommendations search aborted.</div>';
    }
  },
  
  // Show 4 skeleton cards immediately while fetch is in-flight
  _showSimilarSkeleton() {
    const container = $('similarSongsList');
    if (!container) return;
    container.innerHTML = '';
    const frag = document.createDocumentFragment();
    for (let i = 0; i < 4; i++) {
      const card = document.createElement('div');
      card.className = 'music-song-card skeleton-card';
      card.innerHTML = `
        <div class="music-song-card-thumb skel-thumb"></div>
        <div class="skel-line long" style="margin-bottom:8px;"></div>
        <div class="skel-line short"></div>
      `;
      frag.appendChild(card);
    }
    container.appendChild(frag);
  },

  renderSimilarTracks() {
    const container = $('similarSongsList');
    if (!container) return;
    container.innerHTML = '';

    if (this.similarSongs.length === 0) {
      container.innerHTML = `
        <div class="empty-state" style="grid-column:1/-1;padding:32px 20px;">
          <span class="material-symbols-outlined empty-state-icon">auto_awesome</span>
          <div class="empty-state-title">End of Recommendations</div>
        </div>`;
      return;
    }

    const frag = document.createDocumentFragment();
    this.similarSongs.slice(0, 8).forEach((song, idx) => {
      // Reuse the same card component as the main grid
      const card = this.createSongCard(song, () => {
        const played = this.similarSongs.splice(idx, 1)[0];
        this.similarSongs.push(played);
        this.play(song);
      });
      if (this.currentTrack?.id === song.id) {
        card.classList.add('selected');
        if (this.isPlaying) card.classList.add('playing');
      }
      frag.appendChild(card);
    });
    container.appendChild(frag);
  },
  
  prefetchNextTrack() {
    // Fire at 2s — gives yt-dlp enough time to resolve before user skips
    setTimeout(() => {
      const candidates = [];

      // Next in queue
      if (this.songs.length > 0 && this.currentIndex + 1 < this.songs.length) {
        candidates.push(this.songs[this.currentIndex + 1]);
      }
      // Second next
      if (this.songs.length > 0 && this.currentIndex + 2 < this.songs.length) {
        candidates.push(this.songs[this.currentIndex + 2]);
      }
      // Similar / autoplay
      if (this.autoplay && this.similarSongs.length > 0) {
        candidates.push(this.similarSongs[0]);
        if (this.similarSongs.length > 1) candidates.push(this.similarSongs[1]);
      }

      // Deduplicate and prefetch all candidates silently
      const seen = new Set();
      for (const track of candidates) {
        if (!track || track.isStatic || seen.has(track.id)) continue;
        seen.add(track.id);
        this._prefetchStream(track).then(url => {
          if (url) console.log(`[Prefetch] Warmed stream for: "${track.name}"`);
        });
      }
    }, 2000);
  },
  
  toggleSharePanel() {
    $('sharePanel')?.classList.toggle('hidden');
  },
  
  shareTrack(medium) {
    if (!this.currentTrack) return;
    const link = `${window.location.origin}/?play=${this.currentTrack.id}`;
    const text = `Take a listen to "${this.currentTrack.name}" by ${this.currentTrack.artist}! Stream it here:`;
    
    if (medium === 'whatsapp') {
      window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(text + ' ' + link)}`, '_blank');
    } else if (medium === 'telegram') {
      window.open(`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`, '_blank');
    } else if (medium === 'twitter') {
      window.open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(link)}`, '_blank');
    } else if (medium === 'copy') {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(link).then(() => {
          Toast.success('Track URL copied to clipboard.');
        }).catch(() => this.fallbackCopy(link));
      } else {
        this.fallbackCopy(link);
      }
    }
    $('sharePanel')?.classList.add('hidden');
  },
  
  fallbackCopy(text) {
    const input = document.createElement('input');
    input.value = text;
    document.body.appendChild(input);
    input.select();
    try {
      document.execCommand('copy');
      Toast.success('Track URL copied to clipboard.');
    } catch {
      Toast.error('Wipe target copy failure.');
    }
    document.body.removeChild(input);
  },
  
  downloadCurrentTrack() {
    if (this.currentTrack) {
      window.quickSearch(this.currentTrack.url);
      Toast.success(`Transferred "${this.currentTrack.name}" to Downloader`);
    }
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
          ${row.file_type === 'audio' ? `<button class="btn-circle play-history-btn" title="Play Track"><span class="material-symbols-outlined">play_arrow</span></button>` : ''}
          <button class="btn-circle btn-circle-danger delete-history-btn" title="Delete record & files"><span class="material-symbols-outlined">delete</span></button>
        </div>
      `;
      
      // Play Audio event
      el.querySelector('.play-history-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        window.quickPlayLive(row.id, row.title, row.author, row.thumbnail);
        Nav.navigate('music');
      });
      
      // Delete event
      el.querySelector('.delete-history-btn').addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!confirm('Wipe this history log and unlink the finished media file?')) return;
        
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
  triggerResetWizard() {
    const warnModal = $('warningModal');
    if (!warnModal) return;
    
    // Show warn modal
    warnModal.classList.add('active');
    
    const cancelBtn = $('warningCancelBtn');
    const confirmBtn = $('warningConfirmBtn');
    
    const cleanup = () => {
      warnModal.classList.remove('active');
      cancelBtn.removeEventListener('click', onCancel);
      confirmBtn.removeEventListener('click', onConfirm);
    };
    
    const onCancel = () => {
      cleanup();
      Toast.info('Wipe sequence aborted.');
    };
    
    const onConfirm = () => {
      cleanup();
      // Proceed to secondary destruction step
      this.triggerDestructiveConfirm();
    };
    
    cancelBtn.addEventListener('click', onCancel);
    confirmBtn.addEventListener('click', onConfirm);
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
  const playId = params.get('play');
  const analyzeUrl = params.get('v') || params.get('url');
  
  if (playId) {
    Nav.navigate('music');
    window.quickPlayLive(playId, 'Shared Track', 'YouTube Music', `https://i.ytimg.com/vi/${playId}/mqdefault.jpg`);
    window.history.replaceState({}, document.title, window.location.pathname);
  } else if (analyzeUrl) {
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

// ─── Global Helper Functions (Exposed on window) ──────────────────────────
window.quickPlayLive = function(videoId, title, author, cover) {
  if (!videoId) return;
  const track = {
    id: videoId,
    name: title,
    artist: author || 'Unknown Artist',
    cover: cover || `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
    url: `https://www.youtube.com/watch?v=${videoId}`,
    isStatic: false
  };
  
  const existingIdx = MusicPlayer.songs.findIndex(s => s.id === videoId);
  if (existingIdx !== -1) {
    MusicPlayer.currentIndex = existingIdx;
  } else {
    // Add to internal list but do NOT re-render the grid (would add a 5th card)
    MusicPlayer.songs.unshift(track);
    MusicPlayer.currentIndex = 0;
  }
  MusicPlayer.play(track);
};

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
  MusicPlayer.init();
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
