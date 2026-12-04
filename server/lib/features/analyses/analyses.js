// The reports agents send back after analysing a session (the Analyze view's prompts ask for one HTML page each).
// One report per session and kind: the whole session, one compaction or one turn; a new one replaces the last.
// They are kept in ANALYSES_DIR/<session log key>/<kind>.html, so a session id never becomes part of a path.
'use strict';
const fs = require('fs');
const path = require('path');
const { ANALYSES_DIR } = require('../../building-blocks/config');
const { sessionLogKey } = require('../../building-blocks/session-logs');

// what a report is about, as the prompts name it: "session", "context" (when to compact), "compaction-<n>" or "turn-<n>"
const REPORT_KIND = /^(?:session|context|compaction-\d{1,5}|turn-\d{1,6})$/;
const MAX_REPORT_BYTES = 2 * 1024 * 1024; // a report is a page of tables: far smaller
const HTML_EXTENSION = '.html';

const isReportKind = kind => REPORT_KIND.test(String(kind || ''));
const keyDir = key => path.join(ANALYSES_DIR, key);
const sessionDir = sessionId => keyDir(sessionLogKey(sessionId));
const reportFile = (sessionId, kind) => path.join(sessionDir(sessionId), kind + HTML_EXTENSION);
const readNames = directory => { try { return fs.readdirSync(directory); } catch { return []; } };

// newest first: { kind, savedAt, bytes }
function reportsIn(directory) {
  return readNames(directory)
    .filter(name => name.endsWith(HTML_EXTENSION) && isReportKind(name.slice(0, -HTML_EXTENSION.length)))
    .map(name => {
      try {
        const stat = fs.statSync(path.join(directory, name));
        return { kind: name.slice(0, -HTML_EXTENSION.length), savedAt: stat.mtime.toISOString(), bytes: stat.size };
      } catch { return null; }
    })
    .filter(Boolean)
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}
const listReports = sessionId => reportsIn(sessionDir(sessionId));

// The folder's name is a hash of the session id: this file beside the reports names the session, so Home can list
// every session's reports
const SESSION_ID_FILE = 'session-id';

// every session's reports, newest first: { sessionId, kind, savedAt, bytes }
function listAllReports() {
  return readNames(ANALYSES_DIR).flatMap(key => {
    let sessionId;
    try { sessionId = fs.readFileSync(path.join(keyDir(key), SESSION_ID_FILE), 'utf8'); } catch { return []; }
    return reportsIn(keyDir(key)).map(report => ({ sessionId, ...report }));
  }).sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

function saveReport(sessionId, kind, html) {
  fs.mkdirSync(sessionDir(sessionId), { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(sessionDir(sessionId), SESSION_ID_FILE), String(sessionId), { mode: 0o600 });
  const file = reportFile(sessionId, kind);
  fs.writeFileSync(file + '.tmp', html, { mode: 0o600 });
  fs.renameSync(file + '.tmp', file);
}

function readReport(sessionId, kind) {
  try { return fs.readFileSync(reportFile(sessionId, kind), 'utf8'); } catch { return null; }
}

// true when there was one to remove; the session's folder goes with its last report
function removeReport(sessionId, kind) {
  try { fs.unlinkSync(reportFile(sessionId, kind)); } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  if (!listReports(sessionId).length) removeReportsOf(sessionId);
  return true;
}

// a deleted session takes its reports with it
function removeReportsOf(sessionId) {
  fs.rmSync(sessionDir(sessionId), { recursive: true, force: true });
}

// a cleared log takes every report with it
function removeAllReports() {
  fs.rmSync(ANALYSES_DIR, { recursive: true, force: true });
}

// The report is the agent's page, shown in the dashboard: it runs in a sandbox (no scripts, an origin of its own, so
// it can't use the API), loads nothing from outside, and its links open in the dashboard's window, not in the frame.
const REPORT_POLICY = [
  'sandbox allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation',
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  'img-src data:',
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'",
].join('; ');

// A link to a dashboard on this machine (the export's inspect links: http://127.0.0.1:<port>/?layout=…#session=…),
// whatever its port: the agent wrote the address of the dashboard it reached, which may not be the one showing it.
const LOCAL_DASHBOARD_LINK = /(\bhref\s*=\s*["']?)https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\/(?=[?#"'\s>]|$)/gi;

// The report as the dashboard serves it. Its links to a dashboard on this machine become links to this one (relative to
// the report's own address, which this server serves), and <base target="_top">, as the head's first element (the
// first base counts), opens them in the dashboard's window, not in the frame.
function reportAsShown(html) {
  const here = html.replace(LOCAL_DASHBOARD_LINK, '$1/');
  const base = '<base target="_top">';
  const head = /<head\b[^>]*>/i.exec(here);
  if (head) return here.slice(0, head.index + head[0].length) + base + here.slice(head.index + head[0].length);
  const doctype = /^\s*<!doctype[^>]*>/i.exec(here);
  return doctype ? doctype[0] + base + here.slice(doctype[0].length) : base + here;
}

module.exports = {
  MAX_REPORT_BYTES, REPORT_POLICY,
  isReportKind, listReports, listAllReports, saveReport, readReport, removeReport, removeReportsOf, removeAllReports, reportAsShown,
};
