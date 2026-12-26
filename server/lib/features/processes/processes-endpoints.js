// Processes endpoints (HTTP).
//   GET /api/sessions/<id>/processes   the programs the session runs now, or left running: { state, count, programs }
//                                      (processes-service.js). Each request reads the machine's processes.
//   GET /api/processes/left-running    what the sessions whose agent stopped left running: { supported, sessions }
'use strict';
/** @import { Handler } from '../web/web-types' */
const { sendAnswer, sendError, sendServerError } = require('../web/http');
const { findSession } = require('../sessions/sessions-service');
const service = require('./processes-service');

const PROCESSES_PATH = /^\/api\/sessions\/(?<id>[^/]+)\/processes$/;
const LEFT_RUNNING_PATH = '/api/processes/left-running';

// Returns false when the path is not one of these.
/** @type {Handler} */
function handleProcesses(request, response, url) {
  const match = PROCESSES_PATH.exec(url.pathname), isAll = url.pathname === LEFT_RUNNING_PATH;
  if (!match && !isAll) return false;
  if (request.method !== 'GET') { sendError(response, 405, 'GET the programs of the session'); return true; }
  if (!match) { service.allLeftRunning().then(left => sendAnswer(response, 'GET /api/processes/left-running', left)).catch(error => sendServerError(response, error)); return true; }
  let sessionId;
  try { sessionId = decodeURIComponent(match[1]); } catch { sendError(response, 400, 'bad session id'); return true; }
  const session = findSession(sessionId);
  if (!session) { sendError(response, 404, 'unknown session'); return true; }
  service.sessionProcesses(session).then(processes => sendAnswer(response, 'GET /api/sessions/<id>/processes', processes)).catch(error => sendServerError(response, error));
  return true;
}

module.exports = { handleProcesses };
