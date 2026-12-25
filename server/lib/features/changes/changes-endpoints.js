// Changes endpoints (HTTP), for the Changes view. They only read, and git runs only when one of them is asked.
//   GET /api/changes?session=<id>                                   the session's commits, and the files not committed
//   GET /api/changes/diff?session=<id>&file=<path>[&commit=<sha>]   one file's diff; no commit: a file not committed,
//                                   in the session's folder, or with &worktree=<folder> in another one it worked in
'use strict';
/** @import { Endpoint } from '../web/web-types' */
const { sendAnswer, sendError, sendServerError } = require('../web/http');
const { findSession } = require('../sessions/sessions-service');
const service = require('./changes-service');

/** @type {Endpoint} */
function getChanges(request, response, url) {
  const session = findSession(url.searchParams.get('session'));
  if (!session) return sendError(response, 404, 'unknown session');
  service.sessionChanges(session).then(changes => sendAnswer(response, 'GET /api/changes', changes)).catch(error => sendServerError(response, error));
}

/** @type {Endpoint} */
function getDiff(request, response, url) {
  const session = findSession(url.searchParams.get('session'));
  if (!session) return sendError(response, 404, 'unknown session');
  service.fileDiff(session, url.searchParams.get('commit'), url.searchParams.get('file'), url.searchParams.get('worktree'))
    .then(diff => (diff ? sendAnswer(response, 'GET /api/changes/diff', diff) : sendError(response, 404, 'the session has no such change')))
    .catch(error => sendServerError(response, error));
}

module.exports = { getChanges, getDiff };
