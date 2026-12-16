// Summaries repository: the summary the model made of each session, kept in DATA_DIR/summaries.json and in memory.
// Each is kept under its session's log key (the name of its log file), so removing a day's log files can remove their
// summaries without knowing the session ids:
// { "<log key>": { id, turn, upTo, midTurn, now, goal, done, open, model, language, at } }. turn is the turn it was made
// for, upTo the time of the last event it read, midTurn whether that turn still ran: a session that did nothing since
// gets no new one.
'use strict';
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('../../building-blocks/config');
const { sessionLogKey } = require('../../building-blocks/session-logs');

const file = path.join(DATA_DIR, 'summaries.json');
let summaries = null; // log key → summary, read from disk once

const isSummary = entry => typeof entry?.id === 'string' && Number.isInteger(entry.turn) && typeof entry.now === 'string' && !!entry.now;

function loaded() {
  if (summaries) return summaries;
  summaries = new Map();
  let saved;
  try {
    saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('session-observer: could not load the summaries:', error.message);
    return summaries;
  }
  for (const [key, entry] of Object.entries(saved && typeof saved === 'object' ? saved : {})) {
    if (/^[a-f0-9]{64}$/.test(key) && isSummary(entry)) summaries.set(key, entry);
  }
  return summaries;
}

function save() {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(Object.fromEntries(loaded())) + '\n', { mode: 0o600 });
  fs.renameSync(temporary, file);
}

// the session's summary, or null
const summaryOf = sessionId => loaded().get(sessionLogKey(sessionId)) || null;

function saveSummary(sessionId, summary) {
  loaded().set(sessionLogKey(sessionId), { id: sessionId, ...summary, at: new Date().toISOString() });
  save();
}

function removeSummaryOf(sessionId) {
  if (loaded().delete(sessionLogKey(sessionId))) save();
}

// the summaries under these log keys (the log files removed with old days)
function removeSummariesOfKeys(keys) {
  let removed = false;
  for (const key of keys) removed = loaded().delete(key) || removed;
  if (removed) save();
}

function clearSummaries() {
  summaries = new Map();
  try { fs.unlinkSync(file); } catch { /* none */ }
}

module.exports = { summaryOf, saveSummary, removeSummaryOf, removeSummariesOfKeys, clearSummaries };
