// Pins repository: the pinned sessions' ids, kept in DATA_DIR/pins.json and in memory.
'use strict';
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('../../building-blocks/config');

const file = path.join(DATA_DIR, 'pins.json');
/** @type {Set<string>} */
let pins = new Set();

function loadPins() {
  let saved;
  try {
    saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    const { code, message } = /** @type {NodeJS.ErrnoException} */ (error);
    if (code !== 'ENOENT') console.error('session-observer: could not load pins:', message);
    return;
  }
  if (Array.isArray(saved) && saved.every(id => typeof id === 'string' && id)) pins = new Set(saved);
  else console.error('session-observer: could not load pins:', 'expected session IDs');
}

/** @type {(next: Set<string>) => void} */
function savePins(next) {
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify([...next]) + '\n', { mode: 0o600 });
  fs.renameSync(temporary, file);
  pins = next;
}

/** @type {(id: string, pinned: boolean) => void} */
function setPin(id, pinned) {
  if (pins.has(id) === pinned) return;
  const next = new Set(pins);
  if (pinned) next.add(id);
  else next.delete(id);
  savePins(next);
}

function clearPins() {
  if (pins.size) savePins(new Set());
}

/** @type {(id: string) => boolean} */
const isPinned = id => pins.has(id);

module.exports = { loadPins, setPin, clearPins, isPinned, pinnedIds: () => [...pins] };
