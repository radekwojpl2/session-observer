// Analyses repository: the report files on disk. The reports are the HTML pages agents send back after analysing a
// session. One report per session and kind; a new one replaces the last.
// They are kept in ANALYSES_DIR/<session log key>/<kind>.html, so a session id never becomes part of a path.
'use strict';
/** @import { Report, SessionReport } from './analysis-types' */
const fs = require('fs');
const path = require('path');
const { ANALYSES_DIR } = require('../../building-blocks/config');
const { sessionLogKey } = require('../../building-blocks/session-logs');

// what a report is about, as the prompts name it: "session", "context" (when to compact), "compaction-<n>" or "turn-<n>".
// The kind is the file's name, so only these names are read or written.
const REPORT_KIND = /^(?:session|context|compaction-\d{1,5}|turn-\d{1,6})$/;
const HTML_EXTENSION = '.html';

/** @type {(kind: unknown) => boolean} */
const isReportKind = kind => REPORT_KIND.test(String(kind || ''));
/** @type {(key: string) => string} */
const keyDir = key => path.join(ANALYSES_DIR, key);
/** @type {(sessionId: string) => string} */
const sessionDir = sessionId => keyDir(sessionLogKey(sessionId));
/** @type {(sessionId: string, kind: string) => string} */
const reportFile = (sessionId, kind) => path.join(sessionDir(sessionId), kind + HTML_EXTENSION);
/** @type {(directory: string) => string[]} */
const readNames = directory => { try { return fs.readdirSync(directory); } catch { return []; } };

// newest first: { kind, savedAt, bytes }
/** @type {(directory: string) => Report[]} */
function reportsIn(directory) {
  return readNames(directory)
    .filter(name => name.endsWith(HTML_EXTENSION) && isReportKind(name.slice(0, -HTML_EXTENSION.length)))
    .map(name => {
      try {
        const stat = fs.statSync(path.join(directory, name));
        return { kind: name.slice(0, -HTML_EXTENSION.length), savedAt: stat.mtime.toISOString(), bytes: stat.size };
      } catch { return null; }
    })
    .filter(report => report !== null)
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}
/** @type {(sessionId: string) => Report[]} */
const listReports = sessionId => reportsIn(sessionDir(sessionId));

// The folder's name is a hash of the session id: this file beside the reports names the session, so Home can list
// every session's reports
const SESSION_ID_FILE = 'session-id';

// every session's reports, newest first: { sessionId, kind, savedAt, bytes }
/** @type {() => SessionReport[]} */
function listAllReports() {
  return readNames(ANALYSES_DIR).flatMap(key => {
    /** @type {string} */
    let sessionId;
    try { sessionId = fs.readFileSync(path.join(keyDir(key), SESSION_ID_FILE), 'utf8'); } catch { return []; }
    return reportsIn(keyDir(key)).map(report => ({ sessionId, ...report }));
  }).sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

/** @type {(sessionId: string, kind: string, html: string) => void} */
function saveReport(sessionId, kind, html) {
  fs.mkdirSync(sessionDir(sessionId), { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(sessionDir(sessionId), SESSION_ID_FILE), String(sessionId), { mode: 0o600 });
  const file = reportFile(sessionId, kind);
  fs.writeFileSync(file + '.tmp', html, { mode: 0o600 });
  fs.renameSync(file + '.tmp', file);
}

/** @type {(sessionId: string, kind: string) => string | null} */
function readReport(sessionId, kind) {
  try { return fs.readFileSync(reportFile(sessionId, kind), 'utf8'); } catch { return null; }
}

// true when there was one to remove; the session's folder goes with its last report
/** @type {(sessionId: string, kind: string) => boolean} */
function removeReport(sessionId, kind) {
  try { fs.unlinkSync(reportFile(sessionId, kind)); } catch (error) { if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return false; throw error; }
  if (!listReports(sessionId).length) removeReportsOf(sessionId);
  return true;
}

// the reports kept under a session's log key (the name of its log file): true when there were any
/** @type {(key: string) => boolean} */
function removeReportsOfKey(key) {
  if (!/^[a-f0-9]{64}$/.test(key) || !fs.existsSync(keyDir(key))) return false;
  fs.rmSync(keyDir(key), { recursive: true, force: true });
  return true;
}

// a deleted session takes its reports with it
/** @type {(sessionId: string) => void} */
function removeReportsOf(sessionId) {
  fs.rmSync(sessionDir(sessionId), { recursive: true, force: true });
}

// a cleared log takes every report with it
function removeAllReports() {
  fs.rmSync(ANALYSES_DIR, { recursive: true, force: true });
}

module.exports = {
  isReportKind, listReports, listAllReports, saveReport, readReport, removeReport, removeReportsOf, removeReportsOfKey, removeAllReports,
};
