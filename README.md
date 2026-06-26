<div align="center">

# 🎵 YT-Sonic
### YT-Downloader

[![Node.js](https://img.shields.io/badge/Node.js-≥22.5.0-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org)
[![Express](https://img.shields.io/badge/Express-4.x-000000?style=flat-square&logo=express&logoColor=white)](https://expressjs.com)
[![Socket.io](https://img.shields.io/badge/Socket.io-4.x-010101?style=flat-square&logo=socket.io&logoColor=white)](https://socket.io)
[![yt-dlp](https://img.shields.io/badge/yt--dlp-auto--managed-FF0000?style=flat-square&logo=youtube&logoColor=white)](https://github.com/yt-dlp/yt-dlp)
[![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](LICENSE)

*A self-hosted, beautifully designed web app to extract, convert, and download YouTube videos & audio — with a built-in Music Explorer and real-time download queue.*

</div>

---

## ⚡ Quick Start

> Two commands. That's it. No manual binary setup, no native compilation.

```bash
# 1. Clone the repo
git clone https://github.com/your-username/yt-sonic.git
cd yt-sonic

# 2. Install dependencies
npm install

# 3. Start the server
npm run dev
```

Then open **[http://localhost:3000](http://localhost:3000)** in your browser.

On first launch, YT-Sonic automatically sets up `ffmpeg`, `ffprobe`, and `yt-dlp` — no manual downloads needed.

---

## 🔧 Requirements

| Requirement | Version | Notes |
|---|---|---|
| [Node.js](https://nodejs.org) | **≥ 22.5.0** | Required for built-in `node:sqlite` |
| npm | Any recent | Comes with Node.js |
| ffmpeg | Auto-managed | Bundled via `ffmpeg-static` npm package |
| yt-dlp | Auto-managed | Auto-downloaded from GitHub on first run |

> **Windows, macOS, and Linux** are all supported.

---

## ✨ Features

### 🎬 Downloader
- Paste any YouTube URL — video, playlist, short, or album link
- Choose from all available resolutions up to **4K / 8K with HDR**
- Auto-select best quality with one click
- Output formats: **MP4, WebM, MKV**

### 🎵 Audio Extraction
- Extract audio in **MP3** (128 / 192 / 256 / 320 kbps), **FLAC**, **WAV**, **Opus**, **M4A**
- Accurate estimated file-size shown before downloading
- Lossless studio quality with FLAC and WAV options

### 📋 Queue & Download Manager
- Up to **3 concurrent downloads** (configurable)
- **Pause, resume, cancel** individual or all downloads
- Real-time progress — speed, ETA, and percent via WebSockets
- Priority ordering for the queue

### 🎧 Music Explorer
- Search YouTube Music directly from the app
- Stream tracks **in-browser** with a full-featured player (seek, volume, skip, repeat, shuffle)
- Curated daily trending recommendations
- Similar / recommended tracks for any playing song
- Browse by genre tags
- One-click harvest (download) from the player

### 🕑 Download History
- Paginated log of all downloads
- Filter by media type, sort by date / title / size
- Export full history as **CSV**
- Delete individual entries or clear all

### 📁 Save Anywhere
- Native OS **folder picker dialog** on every download — choose exactly where files go
- Falls back to `server/downloads/` if no folder selected

---

## 🗂️ Project Structure

```
yt-sonic/
├── client/                     # Frontend — served as static files
│   ├── index.html              # Single-page app shell
│   ├── app.js                  # All client-side JS (vanilla, no framework)
│   ├── styles.css              # Neumorphic CSS design system
│   └── bin/                    # Auto-populated binaries (gitignored)
│                               #   ffmpeg.exe / ffprobe.exe / yt-dlp.exe
│
├── server/
│   ├── server.js               # App entry point (Express + Socket.io)
│   ├── .env                    # Your local config (gitignored)
│   ├── .env.example            # Config template — copy this to .env
│   │
│   ├── controllers/            # Request handlers
│   │   ├── analyzeController.js
│   │   ├── downloadController.js
│   │   ├── historyController.js
│   │   ├── musicController.js
│   │   ├── statsController.js
│   │   └── systemController.js
│   │
│   ├── services/               # Core logic
│   │   ├── ytdlpService.js     # yt-dlp: analyze, download, search, stream
│   │   ├── ffmpegService.js    # FFmpeg: binary setup, audio conversion
│   │   ├── queueService.js     # Concurrent download queue
│   │   ├── dbService.js        # SQLite via node:sqlite (Node 22+ built-in)
│   │   └── cacheService.js     # In-memory TTL cache
│   │
│   ├── routes/                 # Express route definitions
│   ├── middlewares/            # Rate limiter, URL validator, error handler
│   ├── sockets/                # Socket.io event wiring
│   │
│   ├── downloads/              # ← Downloaded files land here (gitignored)
│   ├── temp/                   # ← Partial/temp files (gitignored)
│   └── database/               # ← SQLite DB auto-created here (gitignored)
│
└── package.json
```

---

## ⚙️ Configuration

Copy the example file and edit as needed:

```bash
cp server/.env.example server/.env
```

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | Port the server listens on |
| `NODE_ENV` | `development` | `development` or `production` |
| `DOWNLOAD_DIR` | `./server/downloads` | Default folder for saved files |
| `TEMP_DIR` | `./server/temp` | Temp folder for partial downloads |
| `MAX_CONCURRENT_DOWNLOADS` | `3` | Max parallel downloads |
| `MAX_QUEUE_SIZE` | `50` | Max items in the queue |
| `RATE_LIMIT_WINDOW_MS` | `900000` | Rate limit window (15 min) |
| `RATE_LIMIT_MAX` | `100` | Max requests per window |
| `ANALYZE_RATE_LIMIT_MAX` | `30` | Max analyze requests per window |
| `DB_PATH` | `./server/database/ytdownload.db` | SQLite database path |
| `ALLOWED_ORIGINS` | `http://localhost:3000` | Comma-separated CORS origins |
| `YTDLP_PATH` | *(empty)* | Custom yt-dlp binary path — leave empty to auto-manage |
| `FFMPEG_PATH` | *(empty)* | Custom ffmpeg binary path — leave empty to auto-manage |

---

## 🔌 API Overview

<details>
<summary><strong>Analyze</strong></summary>

```
POST /api/analyze
Body: { "url": "https://youtube.com/watch?v=...", "browser": "chrome" }
```
Returns full metadata and available video/audio formats.
</details>

<details>
<summary><strong>Download</strong></summary>

```
POST   /api/download              — Add to queue
GET    /api/download/queue        — Queue status
POST   /api/download/pause/:id    — Pause
POST   /api/download/resume/:id   — Resume
POST   /api/download/cancel/:id   — Cancel
GET    /api/download/file/:id     — Serve completed file
```
</details>

<details>
<summary><strong>Music Explorer</strong></summary>

```
GET /api/music/search?q=...           — Search YouTube Music
GET /api/music/trending               — Daily recommendations
GET /api/music/stream?id=...          — Audio stream URL
GET /api/music/video-stream?id=...    — Video stream URL
GET /api/music/similar?title=...      — Similar track suggestions
```
</details>

<details>
<summary><strong>History & Stats</strong></summary>

```
GET    /api/history               — Paginated history
DELETE /api/history/:id           — Delete one entry
DELETE /api/history/clear         — Clear all
GET    /api/history/export        — Export as CSV
GET    /api/stats                 — Aggregate statistics
```
</details>

<details>
<summary><strong>System</strong></summary>

```
GET  /api/health                  — Health check
GET  /api/system/dialog/folder    — Open OS folder picker (localhost only)
POST /api/system/reset            — Full reset (localhost only)
```
</details>

---

## 📡 Real-time Events (Socket.io)

The client connects via WebSocket and receives live updates:

| Event | Payload |
|---|---|
| `download-started` | `{ id, title }` |
| `download-progress` | `{ id, percent, speed, eta, status }` |
| `download-completed` | `{ id, filePath, title }` |
| `download-failed` | `{ id, error, title }` |
| `download-paused` | `{ id }` |
| `download-resumed` | `{ id }` |
| `queue-updated` | `{ active, queued, paused, items }` |

---

## 🛡️ Security Notes

- **YouTube only** — URL validator rejects all non-YouTube domains at the server level
- **Helmet CSP** — strict Content Security Policy on every HTTP response
- **Rate limiting** — all routes protected with configurable per-window limits
- **Path traversal protection** — custom download paths are resolved and validated before use
- **Localhost-only admin routes** — `/api/system/reset` and the folder dialog are blocked for any remote IP
- **Input size caps** — request bodies limited to 10 KB

---

## 📦 How Binaries Work

You never need to install `ffmpeg` or `yt-dlp` manually:

| Binary | How it's provided |
|---|---|
| `ffmpeg` | Copied from the `ffmpeg-static` npm package into `client/bin/` on startup |
| `ffprobe` | Copied from the `ffprobe-static` npm package into `client/bin/` on startup |
| `yt-dlp` | Auto-downloaded from GitHub releases by `yt-dlp-wrap` if not found |

All three are listed in `package.json` dependencies, so `npm install` pulls them in. The server wires everything up automatically when you run it.

---

## ⚠️ Disclaimer

This project is intended for **personal, non-commercial use only**. Downloading copyrighted content without authorization may violate [YouTube's Terms of Service](https://www.youtube.com/t/terms) and applicable copyright law. Only download content you own or have the right to access.

---

<div align="center">

Powered by [yt-dlp](https://github.com/yt-dlp/yt-dlp) · [FFmpeg](https://ffmpeg.org) · [Node.js](https://nodejs.org)

</div>
