// The channel `session-observer install --dev | --stable` keeps (scripts/cli.js): "dev", "stable", or null when the
// file is missing. It is in the home folder, not OBSERVER_DATA_DIR: the command knows no data folder.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const channelFile = () => path.join(os.homedir(), '.claude', 'session-observer', 'channel');

function readChannel() {
  try { return fs.readFileSync(channelFile(), 'utf8').trim() === 'dev' ? 'dev' : 'stable'; } catch { return null; }
}

module.exports = { readChannel };
