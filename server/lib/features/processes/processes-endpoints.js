// Processes endpoints (HTTP).
//   GET /api/sessions/<id>/processes   the programs the session runs now, or left running: { state, count, programs }
//                                      (processes-service.js). Each request reads the machine's processes.
'use strict';
const { sendJson, sendError, sendServerError } = require('../web/http');
const { findSession } = require('../sessions/sessions-service');
const service = require('./processes-service');

const PROCESSES_PATH = /^\/api\/sessions\/(?<id>[^/]+)\/processes$/;

// Returns false when the path is not this one.
function handleProcesses(request, response, url) {
  const match = PROCESSES_PATH.exec(url.pathname);
  if (!match) return false;
  if (request.method !== 'GET') { sendError(response, 405, 'GET the programs of the session'); return true; }
  let sessionId;
  try { sessionId = decodeURIComponent(match.groups.id); } catch { sendError(response, 400, 'bad session id'); return true; }
  const session = findSession(sessionId);
  if (!session) { sendError(response, 404, 'unknown session'); return true; }
  service.sessionProcesses(session).then(processes => sendJson(response, 200, processes)).catch(error => sendServerError(response, error));
  return true;
}

module.exports = { handleProcesses };
