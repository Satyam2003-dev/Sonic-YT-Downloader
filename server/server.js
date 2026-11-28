'use strict';

require('dotenv').config({ path: require('path').join(__dirname, '.env') });

const express = require('express');
const http    = require('http');
const { Server } = require('socket.io');
const helmet  = require('helmet');
const cors    = require('cors');
const compression = require('compression');
const path    = require('path');

const { generalLimiter } = require('./middlewares/rateLimiter');
const { errorHandler, notFound } = require('./middlewares/errorHandler');
const { initSocketHandler }     = require('./sockets/socketHandler');
const { ensureBinary }          = require('./services/ytdlpService');
const { ensureFfmpeg }          = require('./services/ffmpegService');

// Routes
const analyzeRouter  = require('./routes/analyze');
const downloadRouter = require('./routes/download');
const historyRouter  = require('./routes/history');
const statsRouter    = require('./routes/stats');
const systemRouter   = require('./routes/system');
const musicRouter    = require('./routes/music');

const PORT = parseInt(process.env.PORT || '3000', 10);
const IS_VERCEL = !!process.env.VERCEL;
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || `http://localhost:${PORT}`)
  .split(',').map(s => s.trim()).filter(Boolean);
// Vercel sets these automatically — allow the deployment's own domains
for (const host of [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL]) {
  if (host && !ALLOWED_ORIGINS.includes(`https://${host}`)) ALLOWED_ORIGINS.push(`https://${host}`);
}

const app    = express();
// Behind Vercel's proxy: lets express-rate-limit read the real client IP from X-Forwarded-For
if (IS_VERCEL) app.set('trust proxy', 1);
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
      scriptSrc:   ["'self'", "'unsafe-inline'", 'cdn.jsdelivr.net'],
      styleSrc:    ["'self'", "'unsafe-inline'", 'fonts.googleapis.com', 'cdnjs.cloudflare.com', 'cdn.jsdelivr.net'],
      fontSrc:     ["'self'", 'data:', 'fonts.gstatic.com', 'cdnjs.cloudflare.com'],
      imgSrc:      ["'self'", 'data:', 'https:', 'blob:', 'i.ytimg.com', 'github.com'],
      connectSrc:  ["'self'", 'ws:', 'wss:', 'https:'],
      mediaSrc:    ["'self'", 'blob:', 'https:', 'http:'],
      workerSrc:   ["'self'", 'blob:']
    }
  },
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' }
}));

app.use(cors({ origin: ALLOWED_ORIGINS, methods: ['GET', 'POST', 'DELETE', 'OPTIONS'] }));
app.use(compression());
app.use(express.json({ limit: '10kb' }));
app.use(express.urlencoded({ extended: true, limit: '10kb' }));

// ─── Rate Limiting ────────────────────────────────────────────────────────────
app.use('/api/', generalLimiter);

// ─── Static Files (Client) ───────────────────────────────────────────────────
app.use(express.static(path.join(__dirname, '../client'), {
  maxAge: '1d',
  setHeaders: (res, filepath) => {
    // app.js / styles.css are not fingerprinted, so they must be revalidated or updates never reach the browser
    if (/\.(html|js|css)$/i.test(filepath)) {
      res.setHeader('Cache-Control', 'no-cache');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
    }
  }
}));

// ─── API Routes ───────────────────────────────────────────────────────────────
app.use('/api/analyze',  analyzeRouter);
app.use('/api/download', downloadRouter);
app.use('/api/history',  historyRouter);
app.use('/api/stats',    statsRouter);
app.use('/api/system',   systemRouter);
app.use('/api/music',    musicRouter);

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString(), version: '1.0.0' });
});

// Unknown API routes → JSON 404 (instead of the HTML page)
app.use('/api', notFound);

// ─── SPA Fallback ─────────────────────────────────────────────────────────────
app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, '../client/index.html'));
});

// ─── Error Handler (must be last) ────────────────────────────────────────────
app.use(errorHandler);

// ─── Startup ──────────────────────────────────────────────────────────────────
// Prepares yt-dlp + FFmpeg once per process (on Vercel: once per cold start)
let readyPromise = null;
function ready() {
  if (!readyPromise) {
    readyPromise = (async () => {
      // Ensure yt-dlp binary available (auto-downloads if missing)
      await ensureBinary();
      // Ensure FFmpeg binaries are available (auto-downloads if missing)
      await ensureFfmpeg();
    })();
  }
  return readyPromise;
}

async function start() {
  console.log('\n🚀 Starting YTDownload Premium...\n');

  await ready();

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`\n✅  Server ready at → http://localhost:${PORT}\n`);
    console.log(`📁  Downloads folder : ${path.resolve(process.env.DOWNLOAD_DIR || './server/downloads')}`);
    console.log(`🔌  Socket.io        : enabled`);
    console.log(`🗄️   Database         : node:sqlite (built-in)`);
    console.log('\n─────────────────────────────────────────────\n');
  });
}

// ─── Graceful Shutdown ────────────────────────────────────────────────────────
function shutdown(signal) {
  console.log(`\n${signal} received — shutting down gracefully...`);
  server.close(() => {
    console.log('Server closed.');
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000);
}

// On Vercel the platform owns the process and the HTTP server: api/index.js
// imports the app instead, so nothing listens or installs process handlers here.
if (!IS_VERCEL) {
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT',  () => shutdown('SIGINT'));
  process.on('uncaughtException', (err) => {
    console.error('[FATAL] Uncaught exception:', err);
    shutdown('uncaughtException');
  });

  start().catch(err => {
    console.error('[FATAL] Failed to start:', err);
    process.exit(1);
  });
}

module.exports = app;
module.exports.ready = ready;
