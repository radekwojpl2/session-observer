// Export service: one session as JSON, for an agent to analyse, whole or some of its turns (session-export.js builds
// the document). A session held whole is exported from memory; one the server has not loaded (older than its days) or
// has dropped events of (OBSERVER_MAX_EVENTS) is read from its log files on disk, in a process of its own
// (log-export.js). One with no log files starts no process: any page may send this GET, as a navigation, with any id.
'use strict';
/** @import { ExportResult } from './export-types' */
const { SESSION_LOG_DIR } = require('../../building-blocks/config');
const { filesOfSession } = require('../../building-blocks/session-logs');
const { sessionSummary } = require('../sessions/sessions');
const { findSession } = require('../sessions/sessions-service');
const { sessionExport, exportOptions } = require('./session-export');
const { exportFromLogProcess } = require('./log-export');

// params: the request's query (?session=…&turns=…&compaction=…&output=…). Resolves { status: 200, document } or
// { status, error } to answer with; rejects on a failure of the server's.
/** @type {(params: URLSearchParams) => Promise<ExportResult>} */
async function exportSession(params) {
  const sessionId = params.get('session');
  if (!sessionId) return { status: 400, error: 'session: its id' };
  const options = exportOptions(params);
  if (options.error) return { status: 400, error: options.error };
  const session = findSession(sessionId);
  if (!session && !filesOfSession(SESSION_LOG_DIR, sessionId).length) return { status: 404, error: 'unknown session' };
  if (session && !session.droppedEvents) {
    const document = sessionExport(session, options);
    if (!document) return { status: 404, error: 'the session has no compaction ' + options.compaction };
    return { status: 200, document };
  }
  const query = new URLSearchParams([...params].filter(([key]) => key !== 'session')).toString();
  const version = session ? `${session.droppedEvents}:${session.events.length}:${session.last}` : null;
  const result = await exportFromLogProcess(sessionId, query, version);
  if (result.status === 500) throw new Error(result.error);
  if (result.status !== 200) return result;
  // the session that started it is known only to this server, which holds the others
  const parent = session && sessionSummary(session).parent;
  if (parent?.id && parent.agent && !result.document.parentSession) result.document.parentSession = { agent: parent.agent, id: parent.id };
  return result;
}

module.exports = { exportSession };
