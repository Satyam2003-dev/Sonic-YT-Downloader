'use strict';

/**
 * Vercel entry point.
 *
 * Vercel does not run `npm start` or keep a server listening. It serves the
 * static frontend (client/) from its CDN and sends every /api/* request to this
 * serverless function (see vercel.json). The Express app from server/server.js
 * is reused as-is; server.js skips listen() when process.env.VERCEL is set.
 */

const app = require('../server/server');

module.exports = async (req, res) => {
  try {
    // First request on a cold instance downloads yt-dlp and links FFmpeg into /tmp
    await app.ready();
  } catch (err) {
    console.error('[Vercel] Binary setup failed:', err);
  }
  return app(req, res);
};
