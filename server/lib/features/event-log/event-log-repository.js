// Event log repository: the hook's log files on disk, sessions/<day>/<session hash>.jsonl, in the folder of the day the
// session was last active. Only the last LOAD_DAYS day folders are read at start, so every session active in those
// days, and older folders when the dashboard asks. Each file is tailed: a read returns only the lines added since.
'use strict';
/**
 * @import { SessionEvent } from '../sessions/session-types'
 * @import { RemovedFiles } from './event-log-types'
 */
const fs = require('fs');
const path = require('path');
const { DATA_DIR, LOG_FILE, SESSION_LOG_DIR, LOAD_DAYS } = require('../../building-blocks/config');
const {
  sessionLogName, today, addDays, listDays, sessionFilesInDay, filesNamed, filesOfSession,
} = require('../../building-blocks/session-logs');
const { FileTail } = require('../../building-blocks/file-tail');
const { isRecord } = require('../../building-blocks/json-guards');

const ALL_DAYS = '0000-00-00';
const firstLoadedDay = () => (LOAD_DAYS ? addDays(today(), 1 - LOAD_DAYS) : ALL_DAYS);
// tags that earlier versions left on the lines they imported from the former combined log
const COPY_FIELDS = ['_observer_migrated', '_session_observer_legacy_offset'];
const LAST_IMPORTING_VERSION = '0.34.0'; // the last release that imports the former combined log
/** @typedef {InstanceType<typeof FileTail>} Tail */
/** @type {Map<string, Tail>} */
const logTails = new Map(); // session file name → FileTail
let loadedFrom = firstLoadedDay();
let lastReadError = '';

/** @type {(line: string) => SessionEvent | null} */
function parseEvent(line) {
  if (!line.trim()) return null;
  let event;
  try { event = JSON.parse(line); } catch { return null; }
  if (!isRecord(event)) return null;
  for (const field of COPY_FIELDS) delete event[field];
  return /** @type {SessionEvent} */ (event); // a line the hook wrote (building-blocks/event-recorder.js)
}

/** @type {(tail: Tail, fresh: SessionEvent[]) => void} */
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
/** @type {(days: string[], name: string, file: string, fresh: SessionEvent[]) => void} */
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
/** @type {(olderSessionIds?: string[]) => SessionEvent[]} */
function readNewEvents(olderSessionIds = []) {
  /** @type {SessionEvent[]} */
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
    const message = String(/** @type {Error | undefined} */ (error)?.message || error);
    if (message !== lastReadError) console.error('session-observer: reading the event log failed:', message);
    lastReadError = message;
  }
  // in time order: a session's lines that an earlier version imported from the former combined log can sit after its newer ones
  fresh.sort((a, b) => String(a.ts || '').localeCompare(String(b.ts || '')));
  return fresh;
}

// the day folders older than the loaded ones
const olderDays = () => listDays(SESSION_LOG_DIR).filter(day => day < loadedFrom);
// the first loaded day, or null when every day is loaded
const loadedFromDay = () => (loadedFrom === ALL_DAYS ? null : loadedFrom);
// from now on, read the next LOAD_DAYS of the older day folders (olderDays()) too
/** @type {(older: string[]) => void} */
function loadOlderDayFolders(older) {
  loadedFrom = LOAD_DAYS ? older[Math.max(0, older.length - LOAD_DAYS)] : ALL_DAYS;
}

// a deleted session's log files, and its tail
/** @type {(sessionId: string) => void} */
function removeSessionFiles(sessionId) {
  for (const file of filesOfSession(SESSION_LOG_DIR, sessionId)) {
    try { fs.unlinkSync(file); } catch (error) { if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') throw error; }
  }
  logTails.delete(sessionLogName(sessionId));
}

// The session files in day folders before `day` (YYYY-MM-DD, a UTC day folder), but those named in keepNames (the
// pinned sessions'); a folder left empty goes too. Returns { days, names, bytes, keptPinned, failed }: the folders
// emptied; the names of the sessions now gone, with no file left in any folder; the bytes deleted; the pinned
// sessions kept there; and the files that could not be deleted (held open, say), which stay and are tried next time.
// A file the hook moved meanwhile (its session resumed) is not deleted, and a session split over days whose later
// file is in a kept folder is not gone: neither is in names.
/** @type {(day: string, keepNames?: Set<string>) => RemovedFiles} */
function removeDaysBefore(day, keepNames = new Set()) {
  /** @type {RemovedFiles} */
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
        if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') removed.failed.push(file);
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
  try { fs.rmSync(LOG_FILE, { force: true }); } catch { /* ignore */ }
  /** @type {string[]} */
  let names = [];
  try { names = fs.readdirSync(SESSION_LOG_DIR); } catch { /* no sessions folder: nothing to remove */ }
  for (const name of names) {
    try { fs.rmSync(path.join(SESSION_LOG_DIR, name), { recursive: true, force: true }); } catch { /* ignore */ }
  }
  logTails.clear();
  loadedFrom = firstLoadedDay();
}

// the former combined log is left where it is: say how to keep its history
function warnAboutFormerLog() {
  try { if (!fs.statSync(LOG_FILE).size) return; } catch { return; /* none, as usual */ }
  console.warn(`session-observer: this version no longer imports the former ${LOG_FILE}; install version ${LAST_IMPORTING_VERSION} first to keep that history.`);
}

// the log holds prompts, file contents and command output: readable by its owner only (no effect on Windows ACLs)
function protectDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(DATA_DIR, 0o700); } catch { /* ignore */ }
  try { fs.chmodSync(LOG_FILE, 0o600); } catch { /* not there yet */ }
  fs.mkdirSync(SESSION_LOG_DIR, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(SESSION_LOG_DIR, 0o700); } catch { /* ignore */ }
  warnAboutFormerLog();
}

module.exports = {
  readNewEvents, olderDays, loadedFromDay, loadOlderDayFolders, removeSessionFiles, removeDaysBefore, removeAllFiles, protectDataDir,
};
