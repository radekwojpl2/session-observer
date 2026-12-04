// HTTP: the request checks, the dashboard page and its files, and the JSON API.
'use strict';
const fs = require('fs');
const path = require('path');
const { PORT, SESSION_LOG_DIR, TOKEN, VERSION, DASHBOARD_PAGE, DASHBOARD_ASSETS_DIR } = require('../../building-blocks/config');
const guard = require('./request-guard');
const { sessions, sessionSummary, eventsOfAllSessions } = require('../sessions/sessions');
const { setPin } = require('../sessions/pins');
const { sessionContext } = require('../context/session-context');
const { sessionExport, exportOptions, withInspectLinks } = require('../export/session-export');
const { exportFromLogProcess } = require('../export/log-export');
const reports = require('../analyses/analyses');
const { filesOfSession } = require('../../building-blocks/session-logs');
const { publicAgents } = require('../../agents/registry');
const { addClient, broadcast } = require('../../building-blocks/live-updates');

const ALL_SESSIONS = 'all'; // the session id in /api/events?session= that asks for every session's events
const ASSET_CONTENT_TYPES = { '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png' };
// a file in the dashboard folder or its subfolders: every part of the path is a plain name (letters, digits, - and _,
// never a dot), and the file has a known extension, so a request can't leave the folder
const ASSET_PATH = /^\/dashboard\/((?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+)([.]css|[.]js|[.]png)$/;

function sendJson(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
}

const sendError = (response, status, message) => sendJson(response, status, { error: message });
// an unexpected failure: the details (file paths, say) go to the server's log, not to the client
function sendServerError(response, error) {
  console.error(error);
  sendError(response, 500, 'server error, see the server log');
}

// Why a request that isn't from this server's own pages is refused, or null when it is fine.
function foreignRequestRefusal(request) {
  if (!guard.isAllowedHost(request.headers.host)) return 'forbidden host';
  const origin = request.headers.origin;
  if (origin !== undefined && !guard.isAllowedOrigin(origin)) return 'forbidden origin';
  if (request.method !== 'GET' && request.method !== 'HEAD' && !origin) return 'origin required';
  // a browser marks a request another site's page makes; a link from another site (a navigation) may still open the page
  if (request.headers['sec-fetch-site'] === 'cross-site' && request.headers['sec-fetch-mode'] !== 'navigate') return 'cross-site request';
  return null;
}

// Another machine needs the token. Returns true when the request was answered here (refused, or redirected).
function answeredPeerWithoutToken(request, response, url) {
  if (guard.isLoopbackPeer(request)) return false;
  if (!TOKEN) {
    sendError(response, 403, 'access from another machine needs OBSERVER_TOKEN');
    return true;
  }
  const tokenInUrl = url.searchParams.get('token');
  if (tokenInUrl != null && guard.isValidToken(tokenInUrl)) {
    // trade the URL token for a cookie, and drop it from the address bar
    response.writeHead(302, { Location: '/', 'Set-Cookie': guard.tokenCookieHeader() });
    response.end();
    return true;
  }
  if (!guard.isValidToken(guard.tokenFromRequest(request))) {
    sendError(response, 401, 'token required');
    return true;
  }
  return false;
}

function serveDashboardPage(response) {
  let html;
  try { html = fs.readFileSync(DASHBOARD_PAGE, 'utf8'); } catch { return sendError(response, 500, 'dashboard missing'); }
  response.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': guard.contentSecurityPolicy(html),
  });
  response.end(html);
}

function serveDashboardAsset(response, [, relativePath, extension]) {
  fs.readFile(path.join(DASHBOARD_ASSETS_DIR, ...relativePath.split('/')) + extension, (error, body) => {
    if (error) return sendError(response, 404, 'not found');
    // the browser itself fetches a notification's icon, outside the page, so same-origin would block it;
    // an image here is only the app logo, safe for anyone to load
    if (extension === '.png') response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    response.writeHead(200, { 'Content-Type': ASSET_CONTENT_TYPES[extension], 'Cache-Control': 'no-store' });
    response.end(body);
  });
}

function sessionsNewestFirst() {
  return [...sessions.values()].map(sessionSummary).sort((a, b) => (b.last || '').localeCompare(a.last || ''));
}

function serveEvents(response, url) {
  const sessionId = url.searchParams.get('session');
  const since = url.searchParams.get('since') || null;
  if (sessionId === ALL_SESSIONS) return sendJson(response, 200, eventsOfAllSessions(since));
  const session = sessions.get(sessionId);
  if (!session) return sendError(response, 404, 'unknown session');
  sendJson(response, 200, since ? session.events.filter(event => event.ts >= since) : session.events);
}

// the address the request came to (request-guard.js has checked its Host): links made with it open the dashboard the
// client reached
const originOf = request => 'http://' + (request.headers.host || '127.0.0.1:' + PORT);

// compact, not indented: an agent reads it, and pays for every space. Its inspect links use the address the request
// came to, so they open the dashboard the agent reached.
const sendExport = (request, response, document) => {
  response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(withInspectLinks(document, originOf(request))));
};

// one session as JSON, for an agent to analyse, whole or some of its turns (features/export/session-export.js).
// A session held whole is exported from memory; one the server has not loaded (older than its days) or has dropped
// events of (OBSERVER_MAX_EVENTS) is read from its log files on disk, in a process of its own (log-export.js). One
// with no log files starts no process: any page may send this GET, as a navigation, with any id.
function serveExport(request, response, url) {
  const sessionId = url.searchParams.get('session');
  if (!sessionId) return sendError(response, 400, 'session: its id');
  const options = exportOptions(url.searchParams);
  if (options.error) return sendError(response, 400, options.error);
  const session = sessions.get(sessionId);
  if (!session && !filesOfSession(SESSION_LOG_DIR, sessionId).length) return sendError(response, 404, 'unknown session');
  if (session && !session.droppedEvents) {
    let document;
    try { document = sessionExport(session, options); } catch (error) { return sendServerError(response, error); }
    if (!document) return sendError(response, 404, 'the session has no compaction ' + options.compaction);
    return sendExport(request, response, document);
  }
  const query = new URLSearchParams([...url.searchParams].filter(([key]) => key !== 'session')).toString();
  const version = session ? `${session.droppedEvents}:${session.events.length}:${session.last}` : null;
  exportFromLogProcess(sessionId, query, version).then(result => {
    if (result.status !== 200) return result.status === 500 ? sendServerError(response, new Error(result.error)) : sendError(response, result.status, result.error);
    // the session that started it is known only to this server, which holds the others
    const parent = session && sessionSummary(session).parent;
    if (parent?.id && parent.agent && !result.document.parentSession) result.document.parentSession = { agent: parent.agent, id: parent.id };
    sendExport(request, response, result.document);
  }, error => sendServerError(response, error));
}

// a request's body as text, or null past maxBytes: the rest is read and dropped, so the client still gets the answer
function readBody(request, maxBytes) {
  return new Promise((resolve, reject) => {
    let chunks = [];
    let bytes = 0;
    request.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > maxBytes) chunks = null;
      else chunks?.push(chunk);
    });
    request.on('end', () => resolve(chunks && Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

// a report came or went: open pages hear of the session's reports (the Analyze view, Home's reports)
const announceReports = sessionId => broadcast('analyses', { id: sessionId, reports: reports.listReports(sessionId) });

// /api/sessions/<id>/analyses[/<kind>]: the reports agents send back (features/analyses). GET lists them or serves
// one, in its sandbox; PUT, from the agent's curl, saves one; DELETE removes one. Open pages hear of each change.
async function serveReports(request, response, sessionId, kind) {
  if (kind === undefined) {
    if (request.method !== 'GET') return sendError(response, 405, 'GET the list; PUT or DELETE one report');
    return sendJson(response, 200, reports.listReports(sessionId));
  }
  if (!reports.isReportKind(kind)) return sendError(response, 400, 'a report is about "session", "compaction-<n>" or "turn-<n>"');
  if (request.method === 'GET') {
    const html = reports.readReport(sessionId, kind);
    if (html === null) return sendError(response, 404, 'no such report');
    response.setHeader('X-Frame-Options', 'SAMEORIGIN'); // the dashboard shows it in a frame
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': reports.REPORT_POLICY });
    return response.end(reports.reportAsShown(html));
  }
  if (request.method === 'DELETE') {
    if (!reports.removeReport(sessionId, kind)) return sendError(response, 404, 'no such report');
    announceReports(sessionId);
    return sendJson(response, 200, { ok: true });
  }
  if (request.method !== 'PUT') return sendError(response, 405, 'PUT the report as the request body');
  if (!sessions.has(sessionId) && !filesOfSession(SESSION_LOG_DIR, sessionId).length) return sendError(response, 404, 'unknown session');
  const html = await readBody(request, reports.MAX_REPORT_BYTES);
  if (html === null) return sendError(response, 413, `a report is at most ${reports.MAX_REPORT_BYTES} bytes`);
  if (!html.trim()) return sendError(response, 400, 'the body is the report: one HTML page');
  reports.saveReport(sessionId, kind, html);
  announceReports(sessionId);
  const view = `${originOf(request)}/?layout=analyze#session=${encodeURIComponent(sessionId)}&report=${kind}`;
  sendJson(response, 201, { ok: true, kind, view });
}

function serveContext(response, url) {
  const session = sessions.get(url.searchParams.get('session'));
  if (!session) return sendError(response, 404, 'unknown session');
  try {
    sendJson(response, 200, sessionContext(session));
  } catch (error) {
    sendServerError(response, error);
  }
}

// Session mutations and the clear-log and load-older POSTs are handled before the read routes.
function createRequestHandler({ clearLog, deleteSession, logHistory, loadOlderDays }) {
  const routes = {
    '/': (request, response) => serveDashboardPage(response),
    '/index.html': (request, response) => serveDashboardPage(response),
    '/favicon.ico': (request, response) => { response.writeHead(204); response.end(); },
    '/api/health': (request, response) => sendJson(response, 200, { ok: true, version: VERSION, port: PORT, log: SESSION_LOG_DIR, sessions: sessions.size }),
    '/api/sessions': (request, response) => sendJson(response, 200, sessionsNewestFirst()),
    '/api/events': (request, response, url) => serveEvents(response, url),
    '/api/history': (request, response) => sendJson(response, 200, logHistory()),
    '/api/agents': (request, response) => sendJson(response, 200, publicAgents()),
    '/api/context': (request, response, url) => serveContext(response, url),
    '/api/export': (request, response, url) => serveExport(request, response, url),
    '/api/analyses': (request, response) => sendJson(response, 200, reports.listAllReports()), // every session's reports, for Home
    '/api/stream': (request, response) => addClient(request, response, { version: VERSION }),
  };

  return (request, response) => {
    for (const [header, value] of Object.entries(guard.SECURITY_HEADERS)) response.setHeader(header, value);
    const refusal = foreignRequestRefusal(request);
    if (refusal) return sendError(response, 403, refusal);
    // a fixed base: the Host header is never parsed as part of the URL (a malformed one used to crash the server)
    let url;
    try { url = new URL(request.url, 'http://localhost'); } catch { return sendError(response, 400, 'bad request'); }
    if (answeredPeerWithoutToken(request, response, url)) return;

    const asset = ASSET_PATH.exec(url.pathname);
    if (asset) return serveDashboardAsset(response, asset);
    if (url.pathname === '/api/clear' && request.method === 'POST') {
      try { clearLog(); } catch (error) { return sendServerError(response, error); }
      broadcast('reset', {});
      return sendJson(response, 200, { ok: true });
    }
    if (url.pathname === '/api/history/older' && request.method === 'POST') {
      try { return sendJson(response, 200, loadOlderDays()); } catch (error) { return sendServerError(response, error); }
    }
    const reportMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)\/analyses(?:\/([^/]+))?$/);
    if (reportMatch) {
      let sessionId;
      try { sessionId = decodeURIComponent(reportMatch[1]); } catch { return sendError(response, 400, 'bad session id'); }
      return serveReports(request, response, sessionId, reportMatch[2]).catch(error => sendServerError(response, error));
    }
    const sessionMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)(\/pin)?$/);
    const pinChange = sessionMatch?.[2] && (request.method === 'PUT' || request.method === 'DELETE');
    const sessionDelete = sessionMatch && !sessionMatch[2] && request.method === 'DELETE';
    if (pinChange || sessionDelete) {
      let sessionId;
      try { sessionId = decodeURIComponent(sessionMatch[1]); } catch { return sendError(response, 400, 'bad session id'); }
      try {
        if (pinChange) {
          const session = sessions.get(sessionId);
          if (!session) return sendError(response, 404, 'unknown session');
          setPin(sessionId, request.method === 'PUT');
          const summary = sessionSummary(session);
          broadcast('session', summary);
          return sendJson(response, 200, { pinned: summary.pinned });
        }
        if (!deleteSession(sessionId)) return sendError(response, 404, 'unknown session');
        return sendJson(response, 200, { ok: true });
      } catch (error) {
        return sendServerError(response, error);
      }
    }
    const route = Object.hasOwn(routes, url.pathname) ? routes[url.pathname] : null;
    if (route) return route(request, response, url);
    sendError(response, 404, 'not found');
  };
}

module.exports = { createRequestHandler };
