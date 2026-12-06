// Sessions endpoints (HTTP).
//   GET    /api/sessions              every session's summary, newest first
//   DELETE /api/sessions/<id>         delete a session and its files
//   PUT    /api/sessions/<id>/pin     pin it      → { pinned }
//   DELETE /api/sessions/<id>/pin     unpin it    → { pinned }
'use strict';
const { sendJson, sendError, sendServerError } = require('../web/http');
const service = require('./sessions-service');

const SESSION_PATH = /^\/api\/sessions\/([^/]+)(\/pin)?$/;

function getSessions(request, response) {
  sendJson(response, 200, service.sessionsNewestFirst());
}

function changePin(request, response, sessionId) {
  const summary = service.setPinned(sessionId, request.method === 'PUT');
  if (!summary) return sendError(response, 404, 'unknown session');
  sendJson(response, 200, { pinned: summary.pinned });
}

function deleteSession(response, sessionId) {
  if (!service.deleteSession(sessionId)) return sendError(response, 404, 'unknown session');
  sendJson(response, 200, { ok: true });
}

// a pin change or a session's delete. Returns false when the request is neither.
function handleSessionChanges(request, response, url) {
  const match = SESSION_PATH.exec(url.pathname);
  const pinChange = match?.[2] && (request.method === 'PUT' || request.method === 'DELETE');
  const sessionDelete = match && !match[2] && request.method === 'DELETE';
  if (!pinChange && !sessionDelete) return false;
  let sessionId;
  try { sessionId = decodeURIComponent(match[1]); } catch { sendError(response, 400, 'bad session id'); return true; }
  try {
    if (pinChange) changePin(request, response, sessionId);
    else deleteSession(response, sessionId);
  } catch (error) {
    sendServerError(response, error);
  }
  return true;
}

module.exports = { getSessions, handleSessionChanges };
