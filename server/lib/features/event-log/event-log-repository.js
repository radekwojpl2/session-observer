// Event log repository: the hook's log files on disk, sessions/<day>/<session hash>.jsonl, in the folder of the day the
// session was last active. Only the last LOAD_DAYS day folders are read at start, so every session active in those
// days, and older folders when the dashboard asks. Each file is tailed: a read returns only the lines added since.
'use strict';
const fs = require('fs');
const path = require('path');
const { DATA_DIR, LOG_FILE, SESSION_LOG_DIR, DELETED_SESSIONS_FILE, LOAD_DAYS } = require('../../building-blocks/config');
const {
  MIGRATED_FIELD, sessionLogName, today, addDays, listDays, sessionFilesInDay, filesNamed, filesOfSession, readDeletedSessions, recordDeletedSession,
  migrateLegacyLog,
} = require('../../building-blocks/session-logs');
const { FileTail } = require('../../building-blocks/file-tail');

const ALL_DAYS = '0000-00-00';
const firstLoadedDay = () => (LOAD_DAYS ? addDays(today(), 1 - LOAD_DAYS) : ALL_DAYS);
const COPY_FIELDS = [MIGRATED_FIELD, '_session_observer_legacy_offset'];
const logTails = new Map(); // session file name → FileTail
let loadedFrom = firstLoadedDay();
let deletedSessions = new Map();
let lastReadError = '';

function parseEvent(line) {
  if (!line.trim()) return null;
  let event;
  try { event = JSON.parse(line); } catch { return null; }
  if (!event || typeof event !== 'object' || Array.isArray(event)) return null;
  for (const field of COPY_FIELDS) delete event[field];
  return event;
}

function readTail(tail, fresh) {
  for (const { line } of tail.readNewRecords()) {
    const event = parseEvent(line);
    if (!event) continue;
    fresh.push(event);
  }
}

// One session file: the hook moves it to the day the session was last active, so a known file found in a newer
// folder is the same bytes, and its tail keeps its offset. Should a session be split over days (the first two events of
// a new session, sent at once on both sides of midnight, each create a file), its earlier files are read first.
function readSessionFile(days, name, file, fresh) {
  let tail = logTails.get(name);
  if (!tail) {
    for (const earlier of filesNamed(SESSION_LOG_DIR, name, days)) if (earlier !== file) readTail(new FileTail(earlier), fresh);
    tail = new FileTail(file);
    logTails.set(name, tail);
  } else if (tail.file !== file) {
    if (fs.existsSync(tail.file)) { // split: finish the earlier file, then read the newer one from its start
      readTail(tail, fresh);
      tail = new FileTail(file);
      logTails.set(name, tail);
    } else {
      tail.file = file; // moved
    }
  }
  readTail(tail, fresh);
}

// The events added to the loaded day folders' session files since the last read, in time order. olderSessionIds:
// sessions (the pinned ones) whose files are read even from a day folder older than the loaded ones.
function readNewEvents(olderSessionIds = []) {
  const fresh = [];
  try {
    const days = listDays(SESSION_LOG_DIR);
    const newest = new Map(); // session file name → its path in the newest loaded day folder
    for (const day of days) {
      if (day < loadedFrom) continue;
      for (const name of sessionFilesInDay(SESSION_LOG_DIR, day)) newest.set(name, path.join(SESSION_LOG_DIR, day, name));
    }
    for (const id of olderSessionIds) {
      const name = sessionLogName(id);
      if (newest.has(name)) continue;
      const file = filesNamed(SESSION_LOG_DIR, name, days).at(-1);
      if (file) newest.set(name, file);
    }
    for (const [name, file] of newest) readSessionFile(days, name, file, fresh);
    lastReadError = '';
  } catch (error) {
    // a polling error must not stop the server: report it once, and try again on the next tick
    const message = String(error?.message || error);
    if (message !== lastReadError) console.error('session-observer: reading the event log failed:', message);
    lastReadError = message;
  }
  // in time order: a session's lines imported from the former combined log can sit after its newer ones
  fresh.sort((a, b) => String(a.ts || '').localeCompare(String(b.ts || '')));
  return fresh;
}

// the day folders older than the loaded ones
const olderDays = () => listDays(SESSION_LOG_DIR).filter(day => day < loadedFrom);
// the first loaded day, or null when every day is loaded
const loadedFromDay = () => (loadedFrom === ALL_DAYS ? null : loadedFrom);
// from now on, read the next LOAD_DAYS of the older day folders (olderDays()) too
function loadOlderDayFolders(older) {
  loadedFrom = LOAD_DAYS ? older[Math.max(0, older.length - LOAD_DAYS)] : ALL_DAYS;
}

// a deleted session's log files, and its tail; its lines in the former combined log are skipped when that log is imported
function removeSessionFiles(sessionId) {
  for (const file of filesOfSession(SESSION_LOG_DIR, sessionId)) {
    try { fs.unlinkSync(file); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  logTails.delete(sessionLogName(sessionId));
  recordDeletedSession(DELETED_SESSIONS_FILE, deletedSessions, sessionId);
}

// The session files in day folders before `day` (YYYY-MM-DD, a UTC day folder), but those named in keepNames (the
// pinned sessions'); a folder left empty goes too. Returns { days, names, bytes, keptPinned, failed }: the folders
// emptied; the names of the sessions now gone, with no file left in any folder; the bytes deleted; the pinned
// sessions kept there; and the files that could not be deleted (held open, say), which stay and are tried next time.
// A file the hook moved meanwhile (its session resumed) is not deleted, and a session split over days whose later
// file is in a kept folder is not gone: neither is in names.
function removeDaysBefore(day, keepNames = new Set()) {
  const removed = { days: [], names: [], bytes: 0, keptPinned: 0, failed: [] };
  const deleted = new Set(), keptPinned = new Set();
  for (const folder of listDays(SESSION_LOG_DIR).filter(name => name < day)) {
    const directory = path.join(SESSION_LOG_DIR, folder);
    for (const name of sessionFilesInDay(SESSION_LOG_DIR, folder)) {
      if (keepNames.has(name)) { keptPinned.add(name); continue; }
      const file = path.join(directory, name);
      let bytes = 0;
      try {
        bytes = fs.statSync(file).size;
        fs.unlinkSync(file);
      } catch (error) {
        if (error.code !== 'ENOENT') removed.failed.push(file);
        continue;
      }
      deleted.add(name);
      removed.bytes += bytes;
    }
    // (a folder with a pinned session's file, or anything else in it, stays)
    try { fs.rmdirSync(directory); removed.days.push(folder); } catch { /* not empty */ }
  }
  for (const name of deleted) {
    if (filesNamed(SESSION_LOG_DIR, name).length) continue; // its later file is kept: the session stays, read on
    logTails.delete(name);
    removed.names.push(name);
  }
  removed.keptPinned = keptPinned.size;
  return removed;
}

// every log file, and what was read of them
function removeAllFiles() {
  try { fs.writeFileSync(LOG_FILE, ''); } catch { /* ignore */ }
  let names = [];
  try { names = fs.readdirSync(SESSION_LOG_DIR); } catch { /* no sessions folder: nothing to remove */ }
  for (const name of names) {
    try { fs.rmSync(path.join(SESSION_LOG_DIR, name), { recursive: true, force: true }); } catch { /* ignore */ }
  }
  try { fs.writeFileSync(DELETED_SESSIONS_FILE, ''); } catch { /* ignore */ }
  // an interrupted import's leftovers, or the next start brings the cleared events back
  let dataNames = [];
  try { dataNames = fs.readdirSync(DATA_DIR); } catch { /* no data folder */ }
  for (const name of dataNames) {
    if (/^events[.][0-9]+[.]migrating$/.test(name)) try { fs.unlinkSync(path.join(DATA_DIR, name)); } catch { /* ignore */ }
  }
  deletedSessions = new Map();
  logTails.clear();
  loadedFrom = firstLoadedDay();
}

// the log holds prompts, file contents and command output: readable by its owner only (no effect on Windows ACLs)
function protectDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(DATA_DIR, 0o700); } catch { /* ignore */ }
  try { fs.chmodSync(LOG_FILE, 0o600); } catch { /* not there yet */ }
  fs.mkdirSync(SESSION_LOG_DIR, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(SESSION_LOG_DIR, 0o700); } catch { /* ignore */ }
  deletedSessions = readDeletedSessions(DELETED_SESSIONS_FILE);
  migrateLegacyLog({ legacyFile: LOG_FILE, sessionDirectory: SESSION_LOG_DIR, deleted: deletedSessions });
}

module.exports = {
  readNewEvents, olderDays, loadedFromDay, loadOlderDayFolders, removeSessionFiles, removeDaysBefore, removeAllFiles, protectDataDir,
};
