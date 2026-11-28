<div align="center">

# 🎵 Sonic YT Downloader

[![Node.js](https://img.shields.io/badge/Node.js-≥22.13.0-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org)
[![Express](https://img.shields.io/badge/Express-4.x-000000?style=flat-square&logo=express&logoColor=white)](https://expressjs.com)
[![Socket.io](https://img.shields.io/badge/Socket.io-4.x-010101?style=flat-square&logo=socket.io&logoColor=white)](https://socket.io)
[![yt-dlp](https://img.shields.io/badge/yt--dlp-auto--managed-FF0000?style=flat-square&logo=youtube&logoColor=white)](https://github.com/yt-dlp/yt-dlp)
[![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](LICENSE)

*A self-hosted, beautifully designed web app to extract, convert, and download YouTube videos & audio — with real-time download queue management.*

### 🌐 Live demo: **[sonic-yt-downloader.vercel.app](https://sonic-yt-downloader.vercel.app)**

<sub>Hosted on Vercel (serverless), so some features are limited. See [Deploying to Vercel](#-deploying-to-vercel).</sub>

</div>

---

## ⚡ Quick Start

> Two commands. That's it. No manual binary setup, no native compilation.

```bash
# 1. Clone the repo
git clone https://github.com/Satyam2003-dev/Sonic-YT-Downloader.git
cd Sonic-YT-Downloader

# 2. Install dependencies
npm install

# 3. Start the server
npm run dev
```

Then open **[http://localhost:3000](http://localhost:3000)** in your browser.

On first launch, the app automatically sets up `ffmpeg`, `ffprobe`, and `yt-dlp` — no manual downloads needed.

---

## 🔧 Requirements

| Requirement | Version | Notes |
|---|---|---|
| [Node.js](https://nodejs.org) | **≥ 22.13.0** | Required for built-in `node:sqlite` |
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
Sonic-YT-Downloader/
├── client/                     # Frontend — served as static files
│   ├── index.html              # Single-page app shell
│   ├── app.js                  # All client-side JS (vanilla, no framework)
│   ├── styles.css              # CSS design system
│   └── bin/                    # Auto-populated binaries (gitignored)
│                               #   ffmpeg.exe / ffprobe.exe / yt-dlp.exe
│
├── UI/                         # Standalone HTML pages
│   ├── downloader.html         # Downloader UI page
│   └── queue.html              # Queue manager UI page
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
│   │   ├── analyze.js
│   │   ├── download.js
│   │   ├── history.js
│   │   ├── stats.js
│   │   └── system.js
│   │
│   ├── middlewares/            # Rate limiter, URL validator, error handler
│   │   ├── errorHandler.js
│   │   ├── rateLimiter.js
│   │   └── validator.js
│   │
│   ├── sockets/                # Socket.io event wiring
│   │   └── socketHandler.js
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
| `RATE_LIMIT_MAX` | `1000` | Max requests per window |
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
| `ffmpeg` | Bundled via `ffmpeg-static` npm package, path resolved at startup |
| `ffprobe` | Bundled via `ffprobe-static` npm package, path resolved at startup |
| `yt-dlp` | Auto-downloaded from GitHub releases by `yt-dlp-wrap` if not found |

All three are listed in `package.json` dependencies, so `npm install` pulls them in. The server wires everything up automatically when you run it.

---

## ▲ Deploying to Vercel

The repo is set up for Vercel with no extra configuration:

- `vercel.json` serves `client/` as the static site and sends every `/api/*` request to `api/index.js`.
- `api/index.js` reuses the Express app from `server/server.js`, which skips `listen()` when `VERCEL` is set.
- On Vercel, writable data (downloads, temp files, SQLite DB, binaries) goes to `/tmp/sonic`.
- The standalone Linux `yt-dlp_linux` build is downloaded on each cold start. FFmpeg and ffprobe come from `ffmpeg-static` and `ffprobe-static` (Linux x64 binaries only).
- Without Socket.io, the client polls `/api/download/queue` instead.

**Steps:** push to GitHub → Vercel → *Add New Project* → import the repo → leave Framework Preset as **Other** and the Root Directory as `./` (the build, output and install settings come from `vercel.json`) → add any env vars from `server/.env.example` you want to override → **Deploy**.

**Limits on Vercel (serverless):**

| Area | What happens on Vercel |
|---|---|
| Real-time updates | No WebSockets. Socket.io is replaced by polling every 2.5 s. |
| Download length | Each download must finish within the function's `maxDuration`: 300 s on Hobby, up to 800 s on Pro. |
| Queue / history / stats | Kept in memory and in `/tmp` SQLite for each instance. Data is lost when the instance shuts down, and different instances do not share it. |
| Fetching a finished file | `/api/download/file/:id` works only if the request reaches the same instance that downloaded the file. |
| Folder picker, custom save path, `/api/system/reset` | Disabled. Files are saved to `/tmp`. |
| `cookies-from-browser` | Not available, because there is no browser on the server. |
| YouTube blocking | YouTube often answers requests from cloud IPs with *"Sign in to confirm you're not a bot"*. Fix it with cookies (see below). |

**Getting past YouTube's bot check (cookies):**

> ⚠️ Use a **spare** Google account. YouTube can flag or ban the account whose cookies a server uses.

1. In a private/incognito window, log in to youtube.com with the spare account.
2. Export cookies for youtube.com in **Netscape `cookies.txt` format**, for example with the "Get cookies.txt LOCALLY" browser extension. Then close the private window without logging out, so the cookies stay valid.
3. In Vercel, go to **Project → Settings → Environment Variables** and add `YTDLP_COOKIES` with the full file contents. Base64 of the file also works.
4. Redeploy. The logs should show `[yt-dlp] YouTube cookies loaded`.

Locally, you can set `YTDLP_COOKIES_FILE=/path/to/cookies.txt` in `server/.env` instead. If you choose a browser in the app's settings, that browser's cookies take priority over the cookie file. Cookies expire after a while, so re-export them if the bot check comes back.

For the full experience (live queue, persistent history, large or long downloads), run it on a long-lived Node host instead, for example a VPS, Railway, Render, Fly.io, or Docker: `npm install && npm start`.

---

## ⚠️ Disclaimer

This project is intended for **personal, non-commercial use only**. Downloading copyrighted content without authorization may violate [YouTube's Terms of Service](https://www.youtube.com/t/terms) and applicable copyright law. Only download content you own or have the right to access.

---

<div align="center">

Powered by [yt-dlp](https://github.com/yt-dlp/yt-dlp) · [FFmpeg](https://ffmpeg.org) · [Node.js](https://nodejs.org)

</div>
