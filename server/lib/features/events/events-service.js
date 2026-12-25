// Events service: which events a request for events gets.
'use strict';
/** @import { SessionEvent } from '../sessions/session-types' */
const repository = require('./events-repository');

const ALL_SESSIONS = 'all'; // the session id that asks for every session's events

// the events of one session, or of every session (ALL_SESSIONS), since a time (ISO string, or null for all);
// null when the session is unknown
/** @type {(sessionId: string | null, since: string | null) => SessionEvent[] | null} */
function eventsOf(sessionId, since) {
  if (sessionId === ALL_SESSIONS) return repository.findEventsOfAllSessions(since);
  return repository.findEventsOfSession(sessionId, since);
}

module.exports = { ALL_SESSIONS, eventsOf };
