// The event log on disk: one JSONL file per session, named by a hash of the session id, in the folder of the UTC day
// the session was last active.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const FILE_PATTERN = /^[a-f0-9]{64}[.]jsonl$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/** @typedef {string | null | undefined} SessionId none: `unknown` */
/** @type {(sessionId: SessionId) => string} */
const sessionLogKey = sessionId => crypto.createHash('sha256').update(String(sessionId || 'unknown')).digest('hex');
/** @type {(sessionId: SessionId) => string} */
const sessionLogName = sessionId => sessionLogKey(sessionId) + '.jsonl';
const today = () => new Date().toISOString().slice(0, 10);
/** @type {(ts: string | null | undefined) => string} */
const dayOf = ts => {
  const day = String(ts || '').slice(0, 10);
  return DAY_PATTERN.test(day) ? day : today();
};
/** @type {(day: string, days: number) => string} */
const addDays = (day, days) => new Date(Date.parse(day + 'T00:00:00Z') + days * DAY_MS).toISOString().slice(0, 10);
/** @type {(directory: string, sessionId: SessionId, ts: string | null | undefined) => string} */
const sessionLogPath = (directory, sessionId, ts) => path.join(directory, dayOf(ts), sessionLogName(sessionId));

/** @type {(directory: string) => string[]} */
const readNames = directory => { try { return fs.readdirSync(directory); } catch { return []; } };

// the day folders, oldest first
/** @type {(directory: string) => string[]} */
const listDays = directory => readNames(directory).filter(name => DAY_PATTERN.test(name)).sort();
/** @type {(directory: string, day: string) => string[]} */
const sessionFilesInDay = (directory, day) => readNames(path.join(directory, day)).filter(name => FILE_PATTERN.test(name));

// every file with this name, oldest day first: one, unless two hooks of a new session created it on both sides of midnight
/** @type {(directory: string, name: string, days?: string[]) => string[]} */
const filesNamed = (directory, name, days = listDays(directory)) =>
  days.map(day => path.join(directory, day, name)).filter(file => fs.existsSync(file));
/** @type {(directory: string, sessionId: SessionId) => string[]} */
const filesOfSession = (directory, sessionId) => filesNamed(directory, sessionLogName(sessionId));

// The file to append a session's event to. A session lives in one file, in the folder of the day it was last active:
// its first event of a new day moves the file from the earlier day's folder into today's.
/** @type {(directory: string, sessionId: SessionId, ts: string | null | undefined) => string} */
function sessionLogForAppend(directory, sessionId, ts) {
  const name = sessionLogName(sessionId);
  const targetDay = dayOf(ts);
  const target = path.join(directory, targetDay, name);
  if (fs.existsSync(target)) return target;
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  for (const day of listDays(directory).reverse()) {
    const earlier = path.join(directory, day, name);
    if (earlier === target || !fs.existsSync(earlier)) continue;
    if (day > targetDay) return earlier; // a hook with a later ts already moved it on (around midnight): append there
    try {
      fs.renameSync(earlier, target);
    } catch {
      // another hook moved it first (then it is at target), or the move is refused for now: append where it is
      return fs.existsSync(target) || !fs.existsSync(earlier) ? target : earlier;
    }
    try { fs.rmdirSync(path.dirname(earlier)); } catch { /* the day still holds other sessions */ }
    return target;
  }
  return target;
}

// Appends one hook event to its session's file. An existing file is opened without creating it: a hook whose file
// another hook moved meanwhile (the session's first event of a new day) looks it up again instead of starting a stray
// copy in the old folder. An open file follows a move, so a line written after one lands in the moved file.
/** @type {(directory: string, sessionId: SessionId, ts: string | null | undefined, text: string) => void} */
function appendSessionEvent(directory, sessionId, ts, text) {
  let fd = null;
  for (let attempt = 0; attempt < 3 && fd == null; attempt++) {
    const file = sessionLogForAppend(directory, sessionId, ts);
    try {
      fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_APPEND);
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') throw error;
      if (!filesOfSession(directory, sessionId).length) fd = fs.openSync(file, 'a', 0o600); // the session's first event
    }
  }
  if (fd == null) fd = fs.openSync(sessionLogForAppend(directory, sessionId, ts), 'a', 0o600);
  try { fs.writeSync(fd, text); } finally { fs.closeSync(fd); }
}

module.exports = {
  sessionLogKey, sessionLogName, sessionLogPath, sessionLogForAppend, appendSessionEvent, today, dayOf, addDays, listDays,
  sessionFilesInDay, filesNamed, filesOfSession,
};
