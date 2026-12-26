// Analyses service: the rules for the reports agents send back (the Analyze view's prompts ask for one HTML page each).
// It checks a report before the repository stores it, tells open pages when a report comes or goes, and prepares a
// report to be shown in the dashboard.
'use strict';
const { SESSION_LOG_DIR } = require('../../building-blocks/config');
const { filesOfSession } = require('../../building-blocks/session-logs');
const { broadcast } = require('../../building-blocks/live-updates');
const { sessions } = require('../sessions/sessions');
const repository = require('./analyses-repository');

const MAX_REPORT_BYTES = 2 * 1024 * 1024; // a report is a page of tables: far smaller

const { isReportKind, listReports, listAllReports, readReport } = repository;

// a report can be sent for a session the server holds, or one with log files on disk
/** @type {(sessionId: string) => boolean} */
const isKnownSession = sessionId => sessions.has(sessionId) || filesOfSession(SESSION_LOG_DIR, sessionId).length > 0;

// a report came or went: open pages hear of the session's reports (the Analyze view, Home's reports)
/** @type {(sessionId: string) => void} */
const announceReports = sessionId => broadcast('analyses', { id: sessionId, reports: listReports(sessionId) });

/** @type {(sessionId: string, kind: string, html: string) => void} */
function saveReport(sessionId, kind, html) {
  repository.saveReport(sessionId, kind, html);
  announceReports(sessionId);
}

// true when there was one to remove
/** @type {(sessionId: string, kind: string) => boolean} */
function removeReport(sessionId, kind) {
  if (!repository.removeReport(sessionId, kind)) return false;
  announceReports(sessionId);
  return true;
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
/** @type {(html: string) => string} */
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
  isReportKind, isKnownSession, listReports, listAllReports, readReport, saveReport, removeReport, reportAsShown,
  removeReportsOf: repository.removeReportsOf, removeReportsOfKey: repository.removeReportsOfKey, removeAllReports: repository.removeAllReports,
};
