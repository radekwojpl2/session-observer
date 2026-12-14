// Session names repository: the names the model gave sessions, kept in DATA_DIR/session-names.json and in memory.
// Each is kept under its session's log key (the name of its log file), so removing a day's log files can remove their
// names without knowing the session ids: { "<log key>": { id, name, model, at } }.
'use strict';
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('../../building-blocks/config');
const { sessionLogKey } = require('../../building-blocks/session-logs');

const file = path.join(DATA_DIR, 'session-names.json');
let names = null; // log key → { id, name, model, at }, read from disk once

function loaded() {
  if (names) return names;
  names = new Map();
  let saved;
  try {
    saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('session-observer: could not load the session names:', error.message);
    return names;
  }
  for (const [key, entry] of Object.entries(saved && typeof saved === 'object' ? saved : {})) {
    if (/^[a-f0-9]{64}$/.test(key) && typeof entry?.id === 'string' && typeof entry.name === 'string' && entry.name) names.set(key, entry);
  }
  return names;
}

function save() {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(Object.fromEntries(loaded())) + '\n', { mode: 0o600 });
  fs.renameSync(temporary, file);
}

// the name the model gave the session, or null
const nameOf = sessionId => loaded().get(sessionLogKey(sessionId))?.name || null;
// the model that gave it, or null
const namedBy = sessionId => loaded().get(sessionLogKey(sessionId))?.model || null;

function saveNames(entries) {
  if (!entries.length) return;
  for (const { id, name, model } of entries) loaded().set(sessionLogKey(id), { id, name, model, at: new Date().toISOString() });
  save();
}

function removeNameOf(sessionId) {
  if (loaded().delete(sessionLogKey(sessionId))) save();
}

// the names under these log keys (the log files removed with old days)
function removeNamesOfKeys(keys) {
  let removed = false;
  for (const key of keys) removed = loaded().delete(key) || removed;
  if (removed) save();
}

function clearNames() {
  names = new Map();
  try { fs.unlinkSync(file); } catch { /* none */ }
}

module.exports = { nameOf, namedBy, saveNames, removeNameOf, removeNamesOfKeys, clearNames };
