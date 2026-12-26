// Left behind endpoints (HTTP).
//   GET /api/sessions/<id>/left-behind   what the session left on disk: { scratchpad, worktrees, untracked }
//     scratchpad: { path, files, bytes, lastChange, largest: [{ name, bytes }] }, with moreFiles: true past the most it
//       counts; null: no folder
//     worktrees: [{ folder, branch, head, madeAt, changed, notPushed, sessions }], or error for the two counts
//     untracked: { count, files: [{ folder, path, bytes }] }, the files it wrote in a repository that git does not track
//   GET /api/storage/left-behind         what all loaded sessions left: { scratchpads: [{ session, open, last, path, files,
//                                        bytes }], worktrees }
//   GET /api/sessions/<id>/left-behind/packages   the global packages the session installed that are still installed
//   GET /api/storage/left-behind/packages         those of every session in the log (packages-service.js)
//   PUT|DELETE /api/storage/left-behind/packages/<package id>/keep   hide a package from the lists, or show it again
'use strict';
/** @import { Handler, Request, Response } from '../web/web-types' */
const { sendJson, sendError, sendServerError } = require('../web/http');
const { findSession } = require('../sessions/sessions-service');
const service = require('./left-behind-service');
const packages = require('./packages-service');

const ALL_PATH = '/api/storage/left-behind';
const ALL_PACKAGES_PATH = ALL_PATH + '/packages';
const KEEP_PATH = /^\/api\/storage\/left-behind\/packages\/(?<id>[^/]+)\/keep$/;
const LEFT_BEHIND_PATH = /^\/api\/sessions\/(?<id>[^/]+)\/left-behind(?<packages>\/packages)?$/;

/** @type {(response: Response, found: Promise<unknown>) => boolean} */
const answer = (response, found) => { found.then(leftBehind => sendJson(response, 200, leftBehind)).catch(error => sendServerError(response, error)); return true; };

/** @type {(request: Request, response: Response, encodedId: string) => void} */
function keepPackage(request, response, encodedId) {
  if (request.method !== 'PUT' && request.method !== 'DELETE') return sendError(response, 405, 'PUT to keep the package, DELETE to list it again');
  const isKept = request.method === 'PUT';
  try {
    if (!packages.keepPackage(decodeURIComponent(encodedId), isKept)) return sendError(response, 400, 'bad package id');
    sendJson(response, 200, { kept: isKept });
  } catch (error) {
    if (error instanceof URIError) sendError(response, 400, 'bad package id');
    else sendServerError(response, error);
  }
}

// Returns false when the path is not one of these.
/** @type {Handler} */
function handleLeftBehind(request, response, url) {
  const keep = KEEP_PATH.exec(url.pathname);
  if (keep) { keepPackage(request, response, keep[1]); return true; }
  if (url.pathname === ALL_PATH || url.pathname === ALL_PACKAGES_PATH) {
    if (request.method !== 'GET') { sendError(response, 405, 'GET what the sessions left behind'); return true; }
    return answer(response, url.pathname === ALL_PATH ? service.allLeftBehind() : packages.leftPackages());
  }
  const match = LEFT_BEHIND_PATH.exec(url.pathname);
  if (!match) return false;
  if (request.method !== 'GET') { sendError(response, 405, 'GET what the session left behind'); return true; }
  let sessionId;
  try { sessionId = decodeURIComponent(match[1]); } catch { sendError(response, 400, 'bad session id'); return true; }
  const session = findSession(sessionId);
  if (!session) { sendError(response, 404, 'unknown session'); return true; }
  return answer(response, match[2] ? packages.sessionPackages(session) : service.sessionLeftBehind(session));
}

module.exports = { handleLeftBehind };
