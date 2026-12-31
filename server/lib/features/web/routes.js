// HTTP: every URL the server answers, and the endpoints file that answers it. Each feature keeps its endpoints
// (<feature>-endpoints.js), the rules behind them (<feature>-service.js) and its storage (<feature>-repository.js)
// together in its folder. A request passes the checks in request-guard.js first.
'use strict';
/** @import { Endpoint, Handler, Request, Response } from './web-types' */
const guard = require('./request-guard');
const { sendError } = require('./http');
const dashboard = require('./dashboard-endpoints');
const server = require('./server-endpoints');
const sessions = require('../sessions/sessions-endpoints');
const events = require('../events/events-endpoints');
const eventLog = require('../event-log/event-log-endpoints');
const context = require('../context/context-endpoints');
const changes = require('../changes/changes-endpoints');
const exportEndpoints = require('../export/export-endpoints');
const analyses = require('../analyses/analyses-endpoints');
const usage = require('../usage/usage-endpoints');
const limits = require('../limits/limits-endpoints');
const storage = require('../storage/storage-endpoints');
const updates = require('../updates/updates-endpoints');
const model = require('../model/model-endpoints');
const tags = require('../tags/tags-endpoints');
const explanations = require('../explanations/explanations-endpoints');
const leftBehind = require('../left-behind/left-behind-endpoints');
const processes = require('../processes/processes-endpoints');

// one path, any method: path → endpoint(request, response, url)
/** @type {Record<string, Endpoint>} */
const ROUTES = {
  '/': dashboard.getDashboardPage,
  '/index.html': dashboard.getDashboardPage,
  '/favicon.ico': dashboard.getFavicon,
  '/api/health': server.getHealth,
  '/api/agents': server.getAgents,
  '/api/stream': server.openStream,
  '/api/sessions': sessions.getSessions,
  '/api/events': events.getEvents,
  '/api/history': eventLog.getHistory,
  '/api/context': context.getContext,
  '/api/changes': changes.getChanges, // what a session changed, from git
  '/api/changes/diff': changes.getDiff, // one file of it
  '/api/export': exportEndpoints.getExport,
  '/api/analyses': analyses.getAllReports, // every session's reports, for Home
  '/api/usage': usage.getUsage,
  '/api/limits': limits.getLimits, // the usage limits the agents reported
  '/api/limits/agents': limits.getLimitsAgents, // for the Limits view
  '/api/storage': storage.getStorage,
  '/api/update': updates.getUpdate, // a newer dev build, on the dev channel
  '/api/model': model.getModel, // Settings → Model: the model connection, without its key
  '/api/tags': tags.getTags, // the built-in tags, and whether the model tags sessions
};

// Paths with an id in them, and requests answered for one method only. Each returns false when the request is not
// its own, and they are asked in this order before ROUTES:
//   /dashboard/<file>                                   dashboard-endpoints.js
//   POST /api/clear, POST /api/history/older            event-log-endpoints.js
//   POST /api/storage/delete-before                     storage-endpoints.js
//   PUT /api/model, POST /api/model/models, POST /api/model/test   model-endpoints.js
//   PUT /api/tags, POST /api/tags/again, PUT /api/sessions/<id>/tags   tags-endpoints.js
//   PUT|POST /api/limits/read-now                       limits-endpoints.js
//   POST /api/sessions/<id>/explain                     explanations-endpoints.js
//   /api/sessions/<id>/analyses[/<kind>]                analyses-endpoints.js
//   GET /api/sessions/<id>/left-behind[/packages], GET /api/storage/left-behind[/packages],
//   PUT|DELETE /api/storage/left-behind/packages/<id>/keep   left-behind-endpoints.js
//   GET /api/sessions/<id>/processes, GET /api/processes/left-running   processes-endpoints.js
//   PUT|DELETE /api/sessions/<id>/pin, DELETE …/<id>,
//   POST /api/sessions/<id>/focus, GET …/<id>/picture, …/<id>/text   sessions-endpoints.js
/** @type {Handler[]} */
const HANDLERS = [
  dashboard.handleDashboardAsset,
  eventLog.handleLogChanges,
  storage.handleStorageChanges,
  model.handleModelChanges,
  limits.handleReadNow,
  tags.handleTagChanges,
  explanations.handleExplanations,
  analyses.handleSessionReports,
  leftBehind.handleLeftBehind,
  processes.handleProcesses,
  sessions.handleSessionChanges,
];

/** @type {(request: Request, response: Response) => void | Promise<void>} */
function handleRequest(request, response) {
  for (const [header, value] of Object.entries(guard.SECURITY_HEADERS)) response.setHeader(header, value);
  const refusal = guard.foreignRequestRefusal(request);
  if (refusal) return sendError(response, 403, refusal);
  // a fixed base: the Host header is never parsed as part of the URL (a malformed one used to crash the server)
  let url;
  try { url = new URL(String(request.url), 'http://localhost'); } catch { return sendError(response, 400, 'bad request'); }
  if (guard.answeredPeerWithoutToken(request, response, url)) return;

  for (const handle of HANDLERS) if (handle(request, response, url)) return;
  const route = Object.hasOwn(ROUTES, url.pathname) ? ROUTES[url.pathname] : null;
  if (route) return route(request, response, url);
  sendError(response, 404, 'not found');
}

module.exports = { handleRequest };
