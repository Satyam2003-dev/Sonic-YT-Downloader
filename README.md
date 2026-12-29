# 🎵 Sonic YT Downloader

Download YouTube videos, playlists and audio from your own PC, in a wooden interface with ice lettering.

- Video as MP4 or WebM, audio as MP3, with a preview before you download
- Whole playlists, a queue you can pause and resume, and a searchable history
- Black wood and light wood themes, on desktop and phone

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

yt-dlp is set up automatically on first run. FFmpeg comes with `npm install`; if the
server says it was not found, run `npm rebuild ffmpeg-static` or install FFmpeg yourself.

## YouTube asks to "confirm you're not a bot"

Open **Settings → YouTube sign-in** and choose the browser where you are signed in to YouTube.
Or export a Netscape-format `cookies.txt` and set `YTDLP_COOKIES_FILE` in `server/.env`
(copy `server/.env.example` to `server/.env` first).

The ice letters are fonts drawn by code. To change them, edit `tools/make-ice-font.mjs` and run
`node tools/make-ice-font.mjs`.

---

For personal use only. Respect YouTube's Terms of Service and copyright.
