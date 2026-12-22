// Left behind endpoints (HTTP).
//   GET /api/sessions/<id>/left-behind   what the session left on disk: { scratchpad, worktrees, untracked }
//     scratchpad: { path, files, bytes, lastChange, largest: [{ name, bytes }] }, with moreFiles: true past the most it
//       counts; null: no folder
//     worktrees: [{ folder, branch, head, madeAt, changed, notPushed, sessions }], or error for the two counts
//     untracked: { count, files: [{ folder, path, bytes }] }, the files it wrote in a repository that git does not track
//   GET /api/storage/left-behind         what all loaded sessions left: { scratchpads: [{ session, open, last, path, files,
//                                        bytes }], worktrees }
'use strict';
const { sendJson, sendError, sendServerError } = require('../web/http');
const { findSession } = require('../sessions/sessions-service');
const service = require('./left-behind-service');

const ALL_PATH = '/api/storage/left-behind';
const LEFT_BEHIND_PATH = /^\/api\/sessions\/(?<id>[^/]+)\/left-behind$/;

const answer = (response, found) => { found.then(leftBehind => sendJson(response, 200, leftBehind)).catch(error => sendServerError(response, error)); return true; };

// Returns false when the path is not one of these.
function handleLeftBehind(request, response, url) {
  if (url.pathname === ALL_PATH) {
    if (request.method !== 'GET') { sendError(response, 405, 'GET what the sessions left behind'); return true; }
    return answer(response, service.allLeftBehind());
  }
  const match = LEFT_BEHIND_PATH.exec(url.pathname);
  if (!match) return false;
  if (request.method !== 'GET') { sendError(response, 405, 'GET what the session left behind'); return true; }
  let sessionId;
  try { sessionId = decodeURIComponent(match.groups.id); } catch { sendError(response, 400, 'bad session id'); return true; }
  const session = findSession(sessionId);
  if (!session) { sendError(response, 404, 'unknown session'); return true; }
  return answer(response, service.sessionLeftBehind(session));
}

module.exports = { handleLeftBehind };
