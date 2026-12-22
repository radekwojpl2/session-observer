// Left behind endpoints (HTTP).
//   GET /api/sessions/<id>/left-behind   the session's scratchpad folder: { path, files, bytes, lastChange, largest:
//                                        [{ name, bytes }] }, with moreFiles: true past the most it counts; {}: no folder
'use strict';
const { sendJson, sendError, sendServerError } = require('../web/http');
const { findSession } = require('../sessions/sessions-service');
const service = require('./left-behind-service');

const LEFT_BEHIND_PATH = /^\/api\/sessions\/(?<id>[^/]+)\/left-behind$/;

// Returns false when the path is not this one.
function handleLeftBehind(request, response, url) {
  const match = LEFT_BEHIND_PATH.exec(url.pathname);
  if (!match) return false;
  if (request.method !== 'GET') { sendError(response, 405, 'GET what the session left behind'); return true; }
  let sessionId;
  try { sessionId = decodeURIComponent(match.groups.id); } catch { sendError(response, 400, 'bad session id'); return true; }
  const session = findSession(sessionId);
  if (!session) { sendError(response, 404, 'unknown session'); return true; }
  service.sessionLeftBehind(session).then(leftBehind => sendJson(response, 200, leftBehind)).catch(error => sendServerError(response, error));
  return true;
}

module.exports = { handleLeftBehind };
