# 🎵 Sonic Downloader

Download video and audio from almost any site — YouTube, Instagram, TikTok, X, Facebook, Bilibili, Vimeo, Twitch, Reddit, SoundCloud and the 1000+ others that [yt-dlp](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md) supports — straight to your computer, in a matte interface with real 3D depth.

## Screenshots

| Dark | Light |
|---|---|
| ![Downloader page in dark mode](docs/screenshots/dark.jpg) | ![Downloader page in light mode](docs/screenshots/light.jpg) |

Files found on a page, ready to pick and download:

![A page analyzed into a checklist of its files](docs/screenshots/files.jpg)

## Features

- **Any site**: paste a link to a video, post, playlist, channel or album; the app works out what it is
- **Any file**: images, GIFs, PDFs, e-books, archives and documents, from a direct link or collected from a page (galleries, comics, articles). Any page can also be saved as HTML
- **Original file**: save the site's own stream untouched (no re-encode, original container)
- **Video formats**: MP4, MKV, WebM and MOV without quality loss, plus AVI, 3GP and an H.264 "MP4 for old devices" for old phones, TVs and players
- **Audio**: keep the original audio, or convert to MP3, M4A, AAC, OGG, Opus, FLAC or WAV
- **Cut**: keep only the part between a start and an end time
- **Subtitles and transcripts**: save captions as `.srt` next to a video, or on their own as `.srt` / plain-text `.txt`
- **Second method**: a failed download is retried once in a slower, simpler way before an error is shown
- **About page**: which sites are supported (with a search over every yt-dlp extractor), what each format is for, and the limits
- **Live queue**: pause, resume, cancel and track downloads in real time
- **History**: finished, failed and cancelled downloads stay listed under the queue, with *Show in folder*, *Save to this device* and *Try again*
- **Paste anywhere**: press Cmd/Ctrl + V on the page and the link is looked up straight away
- **3D interface**: a real rotating earth (NASA Blue Marble imagery, public domain) rendered on a small canvas, pointer-tilt surfaces, pressable controls, genie transitions and micro-animations, with no 3D library to download
- **Fast**: icon font cut down to the glyphs in use, no blur filters on large surfaces, cached link analysis, WebSocket-first live updates
- **6 accent colors**, dark / light / automatic modes, desktop and mobile layouts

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

## A site asks you to sign in

Some sites only show a video, or its full quality, to a signed-in account (bot checks, age-restricted, members-only or subscriber content).
Open **Settings → Signed-in browser** and choose the browser where you are signed in, or export a Netscape-format `cookies.txt` and set `YTDLP_COOKIES_FILE` in `server/.env`.

This uses your own account's access. It does not get around paywalls, and DRM-protected streams cannot be downloaded.

## A site stopped working

Sites change often. Update yt-dlp (`brew upgrade yt-dlp`, or delete `client/bin/yt-dlp` so the app fetches the latest one).

---

For personal use only. Only download what you have the right to, and respect each site's terms and copyright.
