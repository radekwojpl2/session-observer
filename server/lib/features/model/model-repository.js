// Model repository: the settings of the model connection, kept in DATA_DIR/model.json. The file holds the
// key, so only its owner may read it (mode 0o600), and it is replaced whole, never half written.
'use strict';
/** @import { ModelSettings } from './model-types' */
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('../../building-blocks/config');
const { isRecord } = require('../../building-blocks/json-guards');

const file = path.join(DATA_DIR, 'model.json');

// the saved settings, or null when there are none (a new install: the model is off)
/** @type {() => Record<string, unknown> | null} */
function loadSettings() {
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    return isRecord(saved) ? saved : null;
  } catch (error) {
    const { code, message } = /** @type {NodeJS.ErrnoException} */ (error);
    if (code !== 'ENOENT') console.error('session-observer: could not load the model settings:', message);
    return null;
  }
}

/** @type {(settings: ModelSettings) => void} */
function saveSettings(settings) {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(settings, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(temporary, file);
  try { fs.chmodSync(file, 0o600); } catch { /* Windows: the mode is not kept */ }
}

module.exports = { loadSettings, saveSettings };
