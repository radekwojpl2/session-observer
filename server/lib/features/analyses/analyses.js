// The reports agents send back after analysing a session (the Analyze view's prompts ask for one HTML page each).
// One report per session and kind: the whole session, one compaction or one turn; a new one replaces the last.
// They are kept in ANALYSES_DIR/<session log key>/<kind>.html, so a session id never becomes part of a path.
'use strict';
const fs = require('fs');
const path = require('path');
const { ANALYSES_DIR } = require('../../building-blocks/config');
const { sessionLogKey } = require('../../building-blocks/session-logs');

// what a report is about, as the prompts name it: "session", "compaction-<n>" or "turn-<n>"
const REPORT_KIND = /^(?:session|compaction-\d{1,5}|turn-\d{1,6})$/;
const MAX_REPORT_BYTES = 2 * 1024 * 1024; // a report is a page of tables: far smaller
const HTML_EXTENSION = '.html';

const isReportKind = kind => REPORT_KIND.test(String(kind || ''));
const sessionDir = sessionId => path.join(ANALYSES_DIR, sessionLogKey(sessionId));
const reportFile = (sessionId, kind) => path.join(sessionDir(sessionId), kind + HTML_EXTENSION);

// newest first: { kind, savedAt, bytes }
function listReports(sessionId) {
  let names;
  try { names = fs.readdirSync(sessionDir(sessionId)); } catch { return []; }
  return names
    .filter(name => name.endsWith(HTML_EXTENSION) && isReportKind(name.slice(0, -HTML_EXTENSION.length)))
    .map(name => {
      const kind = name.slice(0, -HTML_EXTENSION.length);
      try {
        const stat = fs.statSync(reportFile(sessionId, kind));
        return { kind, savedAt: stat.mtime.toISOString(), bytes: stat.size };
      } catch { return null; }
    })
    .filter(Boolean)
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

function saveReport(sessionId, kind, html) {
  fs.mkdirSync(sessionDir(sessionId), { recursive: true, mode: 0o700 });
  const file = reportFile(sessionId, kind);
  fs.writeFileSync(file + '.tmp', html, { mode: 0o600 });
  fs.renameSync(file + '.tmp', file);
}

function readReport(sessionId, kind) {
  try { return fs.readFileSync(reportFile(sessionId, kind), 'utf8'); } catch { return null; }
}

// true when there was one to remove
function removeReport(sessionId, kind) {
  try { fs.unlinkSync(reportFile(sessionId, kind)); } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  try { fs.rmdirSync(sessionDir(sessionId)); } catch { /* other reports are left */ }
  return true;
}

// a deleted session takes its reports with it
function removeReportsOf(sessionId) {
  fs.rmSync(sessionDir(sessionId), { recursive: true, force: true });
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

// <base target="_top"> as the head's first element, before any base the page has: the first one counts
function withLinksToTop(html) {
  const base = '<base target="_top">';
  const head = /<head\b[^>]*>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + base + html.slice(head.index + head[0].length);
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  return doctype ? doctype[0] + base + html.slice(doctype[0].length) : base + html;
}

module.exports = {
  MAX_REPORT_BYTES, REPORT_POLICY,
  isReportKind, listReports, saveReport, readReport, removeReport, removeReportsOf, withLinksToTop,
};
