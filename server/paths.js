'use strict';

const path = require('path');

const PROJECT_ROOT = path.resolve(__dirname, '..');

/** Resolve a configured path against the project folder, whatever folder the server was started from */
function fromRoot(p) {
  return path.resolve(PROJECT_ROOT, p);
}

module.exports = { PROJECT_ROOT, fromRoot };
