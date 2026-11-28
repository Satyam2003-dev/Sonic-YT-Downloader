'use strict';
// Runs during the Vercel build: downloads the standalone Linux yt-dlp binary into ./bin
// so it can be bundled with the serverless function. Safe to run locally too.
const fs = require('fs');
const path = require('path');

const URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux';
const dir = path.join(__dirname, '..', 'bin');
const target = path.join(dir, 'yt-dlp_linux');

(async () => {
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(target) && fs.statSync(target).size > 1e6) {
    console.log('[fetch-yt-dlp] already present, skipping');
    return;
  }
  console.log('[fetch-yt-dlp] downloading', URL);
  const res = await fetch(URL, { redirect: 'follow' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  fs.writeFileSync(target, Buffer.from(await res.arrayBuffer()));
  fs.chmodSync(target, 0o755);
  console.log('[fetch-yt-dlp] saved', target, fs.statSync(target).size, 'bytes');
})().catch(err => {
  // Do not fail the whole deploy: the UI and non-download routes still work.
  console.error('[fetch-yt-dlp] FAILED:', err.message);
});
