// Tags repository: the tags of each session and the tag settings, kept in DATA_DIR/tags.json and in memory:
//   { on,                       whether the model tags sessions (Settings → Model → Tag sessions)
//     hidden: [<tag id>],       built-in tags cleared in Settings: not offered to the model, not a spoke of the radar
//     sessions: { "<log key>": { id, tags: [<tag id>], by: "model" | "you", turn, stage: "first" | "end", at, model } } }
// A session's entry is kept under its log key (the name of its log file), so removing a day's log files can remove
// its tags without knowing the session ids. turn is the turn the tags were made at; stage says whether the model has
// read the ended session ("end") or only its first turns ("first"). Tags you set (by "you") are never changed by the model.
'use strict';
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('../../building-blocks/config');
const { sessionLogKey } = require('../../building-blocks/session-logs');

const file = path.join(DATA_DIR, 'tags.json');
let stored = null; // { on, hidden, sessions: Map(log key → entry) }, read from disk once

const isEntry = entry => typeof entry?.id === 'string' && Array.isArray(entry.tags) && (entry.by === 'model' || entry.by === 'you');

function loaded() {
  if (stored) return stored;
  stored = { on: true, hidden: [], sessions: new Map() };
  let saved;
  try {
    saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('session-observer: could not load the tags:', error.message);
    return stored;
  }
  if (!saved || typeof saved !== 'object') return stored;
  if (typeof saved.on === 'boolean') stored.on = saved.on;
  if (Array.isArray(saved.hidden)) stored.hidden = saved.hidden.filter(id => typeof id === 'string');
  for (const [key, entry] of Object.entries(saved.sessions && typeof saved.sessions === 'object' ? saved.sessions : {})) {
    if (/^[a-f0-9]{64}$/.test(key) && isEntry(entry)) stored.sessions.set(key, entry);
  }
  return stored;
}

function save() {
  const now = loaded();
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify({ on: now.on, hidden: now.hidden, sessions: Object.fromEntries(now.sessions) }) + '\n', { mode: 0o600 });
  fs.renameSync(temporary, file);
}

// { on, hidden }
const tagSettings = () => ({ on: loaded().on, hidden: [...loaded().hidden] });

function saveTagSettings({ on, hidden }) {
  Object.assign(loaded(), { on, hidden: [...hidden] });
  save();
}

// the session's entry, or null
const tagsOf = sessionId => loaded().sessions.get(sessionLogKey(sessionId)) || null;

// entry: { tags, by, turn, stage, model }
function saveTags(sessionId, entry) {
  loaded().sessions.set(sessionLogKey(sessionId), { id: sessionId, ...entry, at: new Date().toISOString() });
  save();
}

function removeTagsOf(sessionId) {
  if (loaded().sessions.delete(sessionLogKey(sessionId))) save();
}

// the tags under these log keys (the log files removed with old days)
function removeTagsOfKeys(keys) {
  let removed = false;
  for (const key of keys) removed = loaded().sessions.delete(key) || removed;
  if (removed) save();
}

// every session's tags go; the settings stay
function clearTags() {
  loaded().sessions.clear();
  save();
}

module.exports = { tagSettings, saveTagSettings, tagsOf, saveTags, removeTagsOf, removeTagsOfKeys, clearTags };
