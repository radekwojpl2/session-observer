// Events endpoints (HTTP). The dashboard loads events from here (server/dashboard/app/data.js, features/compare).
//   GET /api/events?session=<id>|all[&since=<ISO time>]
'use strict';
/** @import { Endpoint } from '../web/web-types' */
const { sendJson, sendError } = require('../web/http');
const service = require('./events-service');

/** @type {Endpoint} */
function getEvents(request, response, url) {
  const sessionId = url.searchParams.get('session');
  const since = url.searchParams.get('since') || null;
  const events = service.eventsOf(sessionId, since);
  if (!events) return sendError(response, 404, 'unknown session');
  sendJson(response, 200, events);
}

module.exports = { getEvents };
