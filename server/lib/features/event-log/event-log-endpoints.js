// Event log endpoints (HTTP): which days of the log are loaded, loading older ones, and clearing the log.
//   GET  /api/history          { loadedFrom, olderDays, loadDays }
//   POST /api/history/older    load the next older days; answers as GET /api/history
//   POST /api/clear            delete every session and its files
'use strict';
/** @import { Endpoint, Handler, Response } from '../web/web-types' */
const { sendAnswer, sendServerError } = require('../web/http');
const service = require('./event-log-service');

/** @type {Endpoint} */
function getHistory(request, response) {
  sendAnswer(response, 'GET /api/history', service.logHistory());
}

/** @type {(response: Response) => void} */
function loadOlderDays(response) {
  try { return sendAnswer(response, 'POST /api/history/older', service.loadOlderDays()); } catch (error) { return sendServerError(response, error); }
}

/** @type {(response: Response) => void} */
function clearLog(response) {
  try { service.clearLog(); } catch (error) { return sendServerError(response, error); }
  sendAnswer(response, 'POST /api/clear', { ok: true });
}

// the POSTs. Returns false when the request is not one of them.
/** @type {Handler} */
function handleLogChanges(request, response, url) {
  if (request.method !== 'POST') return false;
  if (url.pathname === '/api/clear') clearLog(response);
  else if (url.pathname === '/api/history/older') loadOlderDays(response);
  else return false;
  return true;
}

module.exports = { getHistory, handleLogChanges };
