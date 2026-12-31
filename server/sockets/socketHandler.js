'use strict';

const queue = require('../services/queueService');

const EVENTS = [
  'download-started',
  'download-progress',
  'download-paused',
  'download-resumed',
  'download-completed',
  'download-failed',
  'download-cancelled',
  'queue-updated'
];

function initSocketHandler(io) {
  // Single set of listeners on the queue — broadcast to all clients
  EVENTS.forEach(event => {
    queue.on(event, (data) => {
      io.emit(event, data);
    });
  });

  io.on('connection', (socket) => {
    console.log(`[Socket] Client connected: ${socket.id}`);

    // Send current queue state immediately on connect
    try {
      socket.emit('queue-updated', queue.getQueueStatus());
    } catch (e) {
      console.error('[Socket] Error sending initial queue:', e.message);
    }

    // Client requests a fresh queue snapshot
    socket.on('request-queue', () => {
      try {
        socket.emit('queue-updated', queue.getQueueStatus());
      } catch (e) { /* ignore */ }
    });

    socket.on('disconnect', (reason) => {
      console.log(`[Socket] Client disconnected: ${socket.id} (${reason})`);
    });

    socket.on('error', (err) => {
      console.error(`[Socket] Error from ${socket.id}:`, err.message);
    });
  });
}

module.exports = { initSocketHandler };
