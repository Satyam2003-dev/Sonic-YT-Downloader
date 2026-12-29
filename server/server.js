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
const { ensureBinary, DOWNLOAD_DIR } = require('./services/ytdlpService');
const { sameOriginOnly }        = require('./middlewares/validator');
const queue                     = require('./services/queueService');
const { ensureFfmpeg }          = require('./services/ffmpegService');

// Routes
const analyzeRouter  = require('./routes/analyze');
const downloadRouter = require('./routes/download');
const historyRouter  = require('./routes/history');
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
      styleSrc:    ["'self'", "'unsafe-inline'", 'fonts.googleapis.com'],
      fontSrc:     ["'self'", 'data:', 'fonts.gstatic.com'],
      imgSrc:      ["'self'", 'data:', 'https:', 'blob:', 'i.ytimg.com', 'github.com'],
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

app.use('/api', notFound);

// ─── SPA Fallback ─────────────────────────────────────────────────────────────
app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, '../client/index.html'));
});

// ─── Error Handler (must be last) ────────────────────────────────────────────
app.use(errorHandler);

// ─── Startup ──────────────────────────────────────────────────────────────────
async function start() {
  console.log('\n🚀 Starting Sonic YT Downloader...\n');

  // Ensure yt-dlp binary available (auto-downloads if missing)
  await ensureBinary();

  // Ensure FFmpeg binaries are available (auto-downloads if missing)
  await ensureFfmpeg();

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
