// Context endpoints (HTTP).
//   GET /api/context?session=<id>     one session's whole context, for the Context view
'use strict';
/** @import { Endpoint } from '../web/web-types' */
const { sendAnswer, sendError, sendServerError } = require('../web/http');
const { findSession } = require('../sessions/sessions-service');
const service = require('./context-service');

/** @type {Endpoint} */
function getContext(request, response, url) {
  const session = findSession(url.searchParams.get('session'));
  if (!session) return sendError(response, 404, 'unknown session');
  try {
    sendAnswer(response, 'GET /api/context', service.sessionContext(session));
  } catch (error) {
    sendServerError(response, error);
  }
}

module.exports = { getContext };
