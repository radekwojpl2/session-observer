// Events repository: where the events are read from. features/event-log tails the session logs on disk
// (~/.claude/session-observer/sessions/<UTC day>/<session hash>.jsonl) into the in-memory sessions of
// features/sessions/sessions.js; this file reads the events from there, not from the files.
'use strict';
/** @import { SessionEvent } from '../sessions/session-types' */
const { MAX_ALL_EVENTS } = require('../../building-blocks/config');
const { sessions } = require('../sessions/sessions');

/** @type {(a: SessionEvent, b: SessionEvent) => number} */
const byTimeThenSeq = (a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.seq - b.seq);

// the session's events since a time (ISO string, or null for all), or null when the server holds no such session
/** @type {(sessionId: string | null, since: string | null) => SessionEvent[] | null} */
function findEventsOfSession(sessionId, since) {
  const session = sessionId === null ? undefined : sessions.get(sessionId);
  if (!session) return null;
  return since ? session.events.filter(event => event.ts >= since) : session.events;
}

// every session's events since a time (ISO string, or null for all), oldest first, at most MAX_ALL_EVENTS
/** @type {(since: string | null) => SessionEvent[]} */
function findEventsOfAllSessions(since) {
  /** @type {SessionEvent[]} */
  const events = [];
  for (const session of sessions.values()) {
    for (const event of session.events) if (!since || event.ts >= since) events.push(event);
  }
  events.sort(byTimeThenSeq);
  return events.length > MAX_ALL_EVENTS ? events.slice(events.length - MAX_ALL_EVENTS) : events;
}

module.exports = { findEventsOfSession, findEventsOfAllSessions };
