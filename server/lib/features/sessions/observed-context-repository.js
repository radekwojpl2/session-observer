// Observed context repository: the context window Claude Code's status line reported for each session, one small
// file per session in DATA_DIR/context-windows/ ({ model, window }). scripts/claude-statusline.js writes them, outside
// the server, so this file loads nothing but building blocks. A sidecar, apart from the event log: a status refresh
// never marks a session active.
'use strict';
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('../../building-blocks/config');
const { sessionLogName } = require('../../building-blocks/session-logs');

const directory = path.join(DATA_DIR, 'context-windows');
const nameOf = id => sessionLogName(id).replace(/\.jsonl$/, '.json');
const fileOf = id => path.join(directory, nameOf(id));
const valid = sample => typeof sample?.model === 'string' && sample.model.length > 0
  && Number.isSafeInteger(sample.window) && sample.window > 0;

function readObservedContext(id) {
  try {
    const sample = JSON.parse(fs.readFileSync(fileOf(id), 'utf8'));
    return valid(sample) ? sample : null;
  } catch {
    return null;
  }
}

// reads many sessions' samples with one listing of the folder: id → { model, window }, or null when it has none
function observedContextReader() {
  let names;
  try { names = new Set(fs.readdirSync(directory)); } catch { names = new Set(); }
  return id => (names.size && names.has(nameOf(id)) ? readObservedContext(id) : null);
}

// the status line's input: written when its model or window changed
function recordStatuslineContext(payload) {
  const id = payload?.session_id;
  const sample = { model: payload?.model?.id, window: payload?.context_window?.context_window_size };
  if (typeof id !== 'string' || !id || !valid(sample)) return;
  const prior = readObservedContext(id);
  if (prior?.model === sample.model && prior?.window === sample.window) return;

  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = fileOf(id);
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(sample), { mode: 0o600 });
    fs.renameSync(temporary, file);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

const removeObservedContext = id => fs.rmSync(fileOf(id), { force: true });
// by the session's log key (the name of its log file), for a session the server never loaded
const removeObservedContextOfKey = key => { if (/^[a-f0-9]{64}$/.test(key)) fs.rmSync(path.join(directory, key + '.json'), { force: true }); };
const clearObservedContext = () => fs.rmSync(directory, { recursive: true, force: true });

module.exports = { observedContextReader, recordStatuslineContext, removeObservedContext, removeObservedContextOfKey, clearObservedContext };
