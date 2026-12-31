# 🎵 Sonic YT Downloader

Download YouTube videos, playlists, and audio straight to your computer in a modern **matte macOS 27 Golden Gate** interface with a fine sand texture and dynamic theme colors.

## Features

- **Video & Audio Downloads**: Save videos as MP4 or WebM, or extract audio as MP3, M4A, Opus, FLAC, or WAV with built-in preview playback
- **Playlist & Album Support**: Analyze full playlists and download selected tracks in bulk
- **Live Download Queue**: Pause, resume, cancel, and track active downloads in real time via Socket.io
- **6 Accent Theme Colors**: Golden Gate, Pacific Blue, Sierra Pine, Sonoma Violet, Mojave Rose, and Solar Yellow — with dynamic headings, sidebar text, icons, ambient glow, and browser favicon
- **Dark & Light Modes**: Matte sand-textured finish with warm sand-ivory typography in Dark Mode, plus Automatic system sync
- **Responsive Design**: Desktop floating sidebar and mobile floating bottom tab bar

## Requirements

- [Node.js](https://nodejs.org) **22.13 or newer**

## Install

```bash
git clone https://github.com/Satyam2003-dev/Sonic-YT-Downloader.git
cd Sonic-YT-Downloader
npm install
```

## Run

```bash
npm start
```

Then open **http://localhost:3000** in your browser.

`yt-dlp` is configured automatically on first run (or uses your system install). FFmpeg is bundled with `npm install` or picked up from your system `PATH`; if the server says it was not found, run `npm rebuild ffmpeg-static` or install FFmpeg via Homebrew (`brew install ffmpeg yt-dlp`).

## YouTube asks to "confirm you're not a bot"

Open **Settings → YouTube sign-in** and choose the browser where you are signed in to YouTube.
Or export a Netscape-format `cookies.txt` and set `YTDLP_COOKIES_FILE` in `server/.env`.

---

For personal use only. Respect YouTube's Terms of Service and copyright.
