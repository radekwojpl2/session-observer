// Summaries repository: what the model said of each session, kept in DATA_DIR/summaries.json and in memory. Each is
// kept under its session's log key (the name of its log file), so removing a day's log files can remove their
// summaries without knowing the session ids:
//   { "<log key>": { id, model, language,
//       result:   { turn, upTo, at, outcome, line, about }       made when a turn ended
//       progress: { turn, upTo, at, headline, task, steps }      made while a turn ran
//       turns:    [{ turn, promptAt, name }] } }                  each turn's name, made when it ended
// turn is the turn a part was made for, upTo the time of the last event it read: a session that did nothing since
// gets no new one. A turn's promptAt (the time of its prompt) lets the page find the turn its name is for.
'use strict';
/** @import { SummaryEntry, SummaryProgress, SummaryResult, TurnName, WrittenBy } from './summary-types' */
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('../../building-blocks/config');
const { sessionLogKey } = require('../../building-blocks/session-logs');
const { isRecord, record } = require('../../building-blocks/json-guards');

const MAX_TURN_NAMES = 300; // the newest, for a session that runs for days
const file = path.join(DATA_DIR, 'summaries.json');
/** @type {Map<string, SummaryEntry> | null} */
let summaries = null; // log key → entry, read from disk once

/**
 * @param {unknown} entry
 * @returns {entry is SummaryEntry}
 */
const isEntry = entry => isRecord(entry) && typeof entry.id === 'string' && (!!entry.result || !!entry.progress || Array.isArray(entry.turns));

/** @type {() => Map<string, SummaryEntry>} */
function loaded() {
  if (summaries) return summaries;
  summaries = new Map();
  let saved;
  try {
    saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    const { code, message } = /** @type {NodeJS.ErrnoException} */ (error);
    if (code !== 'ENOENT') console.error('session-observer: could not load the summaries:', message);
    return summaries;
  }
  for (const [key, entry] of Object.entries(record(saved))) {
    if (/^[a-f0-9]{64}$/.test(key) && isEntry(entry)) summaries.set(key, entry);
  }
  return summaries;
}

function save() {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(Object.fromEntries(loaded())) + '\n', { mode: 0o600 });
  fs.renameSync(temporary, file);
}

// the session's entry, or null
/** @type {(sessionId: string) => SummaryEntry | null} */
const summaryOf = sessionId => loaded().get(sessionLogKey(sessionId)) || null;

/** @type {(sessionId: string, by: WrittenBy) => SummaryEntry} */
function entryFor(sessionId, { model, language }) {
  const key = sessionLogKey(sessionId);
  const entry = loaded().get(key) || { id: sessionId };
  Object.assign(entry, { model, language });
  loaded().set(key, entry);
  return entry;
}

// what the model said when a turn ended: { turn, upTo, outcome, line, about }
/** @type {(sessionId: string, result: Omit<SummaryResult, 'at'>, by: WrittenBy) => void} */
function saveResult(sessionId, result, by) {
  entryFor(sessionId, by).result = { ...result, at: new Date().toISOString() };
  save();
}

// what the model said while a turn ran: { turn, upTo, headline, task, steps }
/** @type {(sessionId: string, progress: Omit<SummaryProgress, 'at'>, by: WrittenBy) => void} */
function saveProgress(sessionId, progress, by) {
  entryFor(sessionId, by).progress = { ...progress, at: new Date().toISOString() };
  save();
}

// a turn's name: { turn, promptAt, name }
/** @type {(sessionId: string, turnName: TurnName, by: WrittenBy) => void} */
function saveTurnName(sessionId, turnName, by) {
  const entry = entryFor(sessionId, by);
  entry.turns = [...(entry.turns || []).filter(known => known.turn !== turnName.turn), turnName].sort((a, b) => a.turn - b.turn).slice(-MAX_TURN_NAMES);
  save();
}

/** @type {(sessionId: string) => void} */
function removeSummaryOf(sessionId) {
  if (loaded().delete(sessionLogKey(sessionId))) save();
}

// the summaries under these log keys (the log files removed with old days)
/** @type {(keys: string[]) => void} */
function removeSummariesOfKeys(keys) {
  let removed = false;
  for (const key of keys) removed = loaded().delete(key) || removed;
  if (removed) save();
}

function clearSummaries() {
  summaries = new Map();
  try { fs.unlinkSync(file); } catch { /* none */ }
}

module.exports = { summaryOf, saveResult, saveProgress, saveTurnName, removeSummaryOf, removeSummariesOfKeys, clearSummaries };
