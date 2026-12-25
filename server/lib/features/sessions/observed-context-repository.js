// Observed context repository: the context window Claude Code's status line reported for each session, one small
// file per session in DATA_DIR/context-windows/ ({ model, window }). scripts/claude-statusline.js writes them, outside
// the server, so this file loads nothing but building blocks. A sidecar, apart from the event log: a status refresh
// never marks a session active.
'use strict';
/** @import { ObservedContext } from './session-types' */
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('../../building-blocks/config');
const { sessionLogName } = require('../../building-blocks/session-logs');
const { record, str, num } = require('../../building-blocks/json-guards');

const directory = path.join(DATA_DIR, 'context-windows');
/** @type {(id: string) => string} */
const nameOf = id => sessionLogName(id).replace(/\.jsonl$/, '.json');
/** @type {(id: string) => string} */
const fileOf = id => path.join(directory, nameOf(id));
// a sample as the file holds it, or null when it is not one
/** @type {(sample: unknown) => ObservedContext | null} */
const observedIn = sample => {
  const model = str(record(sample).model), window = num(record(sample).window);
  return model && window && Number.isSafeInteger(window) && window > 0 ? { model, window } : null;
};

/** @type {(id: string) => ObservedContext | null} */
function readObservedContext(id) {
  try {
    return observedIn(JSON.parse(fs.readFileSync(fileOf(id), 'utf8')));
  } catch {
    return null;
  }
}

// reads many sessions' samples with one listing of the folder: id → { model, window }, or null when it has none
/** @type {() => (id: string) => ObservedContext | null} */
function observedContextReader() {
  /** @type {Set<string>} */
  let names;
  try { names = new Set(fs.readdirSync(directory)); } catch { names = new Set(); }
  return id => (names.size && names.has(nameOf(id)) ? readObservedContext(id) : null);
}

// the status line's input: written when its model or window changed
/** @type {(payload: unknown) => void} */
function recordStatuslineContext(payload) {
  const { session_id: id, model, context_window: contextWindow } = record(payload);
  const sample = observedIn({ model: record(model).id, window: record(contextWindow).context_window_size });
  if (typeof id !== 'string' || !id || !sample) return;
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

/** @type {(id: string) => void} */
const removeObservedContext = id => fs.rmSync(fileOf(id), { force: true });
// by the session's log key (the name of its log file), for a session the server never loaded
/** @type {(key: string) => void} */
const removeObservedContextOfKey = key => { if (/^[a-f0-9]{64}$/.test(key)) fs.rmSync(path.join(directory, key + '.json'), { force: true }); };
const clearObservedContext = () => fs.rmSync(directory, { recursive: true, force: true });

module.exports = { observedContextReader, recordStatuslineContext, removeObservedContext, removeObservedContextOfKey, clearObservedContext };
