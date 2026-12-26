// The lines of a session's log file, as events. The hook wrote them, but it keeps what the agent sent as it came, so a
// line is checked against the event contract before anything reads it: one bad line must not stop the server.
'use strict';
/** @import { SessionEvent } from '../sessions/session-types' */
const { isRecord } = require('../../building-blocks/json-guards');
const { dropWrongFields, isLoggedEvent } = require('../../building-blocks/event-contract');

// tags that earlier versions left on the lines they imported from the former combined log
const COPY_FIELDS = ['_observer_migrated', '_session_observer_legacy_offset'];

// the event of a line; null for a line that holds none. An optional field of a wrong type is left out of its event.
/** @type {(line: string) => SessionEvent | null} */
function parseLogLine(line) {
  if (!line.trim()) return null;
  let event;
  try { event = JSON.parse(line); } catch { return null; }
  if (!isRecord(event)) return null;
  for (const field of COPY_FIELDS) delete event[field];
  dropWrongFields(event);
  return isLoggedEvent(event) ? /** @type {SessionEvent} */ (event) : null; // (sessions.js sets its seq and category)
}

module.exports = { parseLogLine };
