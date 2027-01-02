'use strict';

require('dotenv').config({ path: require('path').join(__dirname, '.env'), quiet: true });

const express = require('express');
const http    = require('http');
const { Server } = require('socket.io');
const helmet  = require('helmet');
const cors    = require('cors');
const compression = require('compression');
const path    = require('path');
const fs      = require('fs');

const { generalLimiter } = require('./middlewares/rateLimiter');
const { errorHandler, notFound } = require('./middlewares/errorHandler');
const { initSocketHandler }     = require('./sockets/socketHandler');
const { ensureBinary, DOWNLOAD_DIR } = require('./services/ytdlpService');
const { sameOriginOnly }        = require('./middlewares/validator');
const queue                     = require('./services/queueService');
const { ensureFfmpeg }          = require('./services/ffmpegService');

// Routes
const analyzeRouter  = require('./routes/analyze');
const downloadRouter = require('./routes/download');
const statsRouter    = require('./routes/stats');
const systemRouter   = require('./routes/system');
const musicRouter    = require('./routes/music');

const PORT = parseInt(process.env.PORT || '3000', 10);
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || `http://localhost:${PORT},http://127.0.0.1:${PORT}`)
  .split(',').map(s => s.trim());

const app    = express();
const server = http.createServer(app);

// ─── Socket.io ────────────────────────────────────────────────────────────────
const io = new Server(server, {
  cors:        { origin: ALLOWED_ORIGINS, methods: ['GET', 'POST'] },
  pingTimeout: 60000,
  pingInterval: 25000
});

initSocketHandler(io);

// ─── Security Middleware ──────────────────────────────────────────────────────
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc:  ["'self'"],
      scriptSrc:   ["'self'"],
      styleSrc:    ["'self'", "'unsafe-inline'"],
      fontSrc:     ["'self'", 'data:'],
      imgSrc:      ["'self'", 'data:', 'https:', 'http:', 'blob:'],
      connectSrc:  ["'self'", 'ws:', 'wss:', 'https:'],
      mediaSrc:    ["'self'", 'blob:', 'https:', 'http:'],
      workerSrc:   ["'self'", 'blob:'],
      // The app runs on plain http; Safari would otherwise try https://localhost
      upgradeInsecureRequests: null
    }
  },
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' }
}));

app.use(cors({ origin: ALLOWED_ORIGINS, methods: ['GET', 'POST', 'DELETE', 'OPTIONS'] }));
app.use(compression());
app.use('/api/', sameOriginOnly(ALLOWED_ORIGINS));
app.use('/api/download/batch', express.json({ limit: '300kb' })); // a whole playlist
app.use(express.json({ limit: '10kb' }));

// ─── Rate Limiting ────────────────────────────────────────────────────────────
app.use('/api/', generalLimiter);

// ─── Static Files (Client) ───────────────────────────────────────────────────
app.use('/bin', notFound); // yt-dlp / ffmpeg live in client/bin but are not web content
const CLIENT_DIR = path.join(__dirname, '../client');
const VERSIONED = ['styles.css', 'app.js', 'theme.js', 'earth.jpg'];
let page = { key: '', html: '' };

/**
 * The page, with a version stamp on each asset address (styles.css?v=...). A stamped file
 * never changes, so the browser keeps it for a year and a repeat visit downloads nothing
 * but this small page. Edit a file and its stamp (and so its address) changes.
 */
function renderPage() {
  const stamps = VERSIONED.map((f) => {
    const st = fs.statSync(path.join(CLIENT_DIR, f), { throwIfNoEntry: false });
    return st ? `${Math.round(st.mtimeMs).toString(36)}${st.size.toString(36)}` : '0';
  });
  const index = fs.statSync(path.join(CLIENT_DIR, 'index.html'));
  const key = `${index.mtimeMs}|${stamps.join('|')}`;
  if (page.key !== key) {
    let html = fs.readFileSync(path.join(CLIENT_DIR, 'index.html'), 'utf8');
    VERSIONED.forEach((f, i) => { html = html.split(`="${f}"`).join(`="${f}?v=${stamps[i]}"`); });
    page = { key, html };
  }
  return page.html;
}

function sendPage(_req, res) {
  res.setHeader('Cache-Control', 'no-cache'); // revalidated with its ETag: a 304 when nothing changed
  res.type('html').send(renderPage());
}

app.get(['/', '/index.html'], sendPage);
app.use(express.static(CLIENT_DIR, {
  index: false,
  setHeaders: (res, filepath) => {
    if (res.req.query.v) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else if (/\.(html|js|css)$/i.test(filepath)) {
      // requested without a stamp: must be revalidated, or updates never reach the browser
      res.setHeader('Cache-Control', 'no-cache');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=604800');
    }
  }
}));

// ─── API Routes ───────────────────────────────────────────────────────────────
app.use('/api/analyze',  analyzeRouter);
app.use('/api/download', downloadRouter);
app.use('/api/stats',    statsRouter);
app.use('/api/system',   systemRouter);
app.use('/api/music',    musicRouter);

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString(), version: require('../package.json').version });
});

app.use('/api', notFound);

// ─── SPA Fallback ─────────────────────────────────────────────────────────────
app.get('/{*any}', sendPage); // Express 5 spelling of "every other path"

// ─── Error Handler (must be last) ────────────────────────────────────────────
app.use(errorHandler);

// ─── Startup ──────────────────────────────────────────────────────────────────
async function start() {
  console.log('\n🚀 Starting Sonic Downloader...\n');

  // Ensure yt-dlp binary available (auto-downloads if missing)
  // (the two checks don't depend on each other, so they run side by side)
  await Promise.all([ensureBinary(), ensureFfmpeg()]);

  server.once('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`\n❌  Port ${PORT} is already in use. Close the other copy, or set another PORT in server/.env.\n`);
    } else {
      console.error('[FATAL]', err.message);
    }
    process.exit(1);
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`\n✅  Server ready at → http://localhost:${PORT}\n`);
    console.log(`📁  Downloads folder : ${DOWNLOAD_DIR}`);
    console.log(`🔌  Socket.io        : enabled`);
    console.log(`🗄️   Database         : node:sqlite (built-in)`);
    console.log('\n─────────────────────────────────────────────\n');
  });
}

// ─── Graceful Shutdown ────────────────────────────────────────────────────────
let stopping = false;
function shutdown(signal, exitCode = 0) {
  if (stopping) return;
  stopping = true;
  console.log(`\n${signal} received — shutting down gracefully...`);
  queue.shutdown();
  // Closes the open sockets too; server.close() alone would wait for every browser tab
  io.close(() => process.exit(exitCode));
  server.closeAllConnections();
  setTimeout(() => process.exit(exitCode), 3000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT',  () => shutdown('SIGINT'));
process.on('uncaughtException', (err) => {
  console.error('[FATAL] Uncaught exception:', err);
  shutdown('uncaughtException', 1);
});

start().catch(err => {
  console.error('[FATAL] Failed to start:', err);
  process.exit(1);
});

module.exports = app;
