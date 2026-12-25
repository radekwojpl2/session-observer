#!/usr/bin/env node
// One session's export made from its log files on disk, in a process of its own, for a session the server
// does not hold whole: one older than the days it loaded (OBSERVER_LOAD_DAYS), or one that has dropped its oldest
// events (OBSERVER_MAX_EVENTS). This process reads the session's day files and its agent's own session files (the
// transcript) as the server does at start, keeping every event, and writes the document to stdout. Its own process,
// so the server's sessions and the agents' readers are left as they are.
//   node export-from-log.js <session id> <export query, as ?turns=…&compaction=…>
// Exit codes: 0 the document; 3 no log for the session; 4 the query names a compaction it does not have; 2 bad use.
'use strict';
/**
 * @import { SessionEvent } from '../sessions/session-types'
 * @import { ExportDocument } from './export-types'
 */
const fs = require('fs');
const { SESSION_LOG_DIR } = require('../../building-blocks/config');
const { isRecord } = require('../../building-blocks/json-guards');
const { filesOfSession } = require('../../building-blocks/session-logs');
const { sessions } = require('../sessions/sessions');
const { refreshObservedContexts } = require('../sessions/tracking/observed-context');
const transcripts = require('../sessions/transcript-reader');
const { resolveGitWork } = require('../git/git-service');
const { sessionExport, exportOptions } = require('./session-export');

const EXIT = { badUse: 2, noLog: 3, noCompaction: 4 };
const COPY_FIELDS = ['_observer_migrated', '_session_observer_legacy_offset']; // (as event-log-repository.js drops them)

/** @type {(sessionId: string) => SessionEvent[]} */
function logEvents(sessionId) {
  /** @type {SessionEvent[]} */
  const events = [];
  for (const file of filesOfSession(SESSION_LOG_DIR, sessionId)) { // oldest day first
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let event;
      try { event = JSON.parse(line); } catch { continue; }
      if (!isRecord(event) || event.session_id !== sessionId) continue;
      for (const field of COPY_FIELDS) delete event[field];
      events.push(/** @type {SessionEvent} */ (/** @type {unknown} */ (event)));
    }
  }
  return events.sort((a, b) => String(a.ts || '').localeCompare(String(b.ts || '')));
}

/** @type {(sessionId: string, query: string) => Promise<{ exit: number, message?: string, document?: ExportDocument }>} */
async function exportFromLog(sessionId, query) {
  const options = exportOptions(new URLSearchParams(query));
  if (options.error) return { exit: EXIT.badUse, message: options.error };
  const events = logEvents(sessionId);
  if (!events.length) return { exit: EXIT.noLog };
  for (const event of events) transcripts.ingestEvent(event);
  const session = sessions.get(sessionId);
  if (!session) return { exit: EXIT.noLog };
  refreshObservedContexts([session]);
  try { transcripts.readTranscripts(session); } catch { /* its transcript is gone: the hook events alone */ }
  // (after the read: a session that waits on you schedules its transcript to be read again, every 1.5 s, and that
  // timer would keep this process alive until the server's timeout kills it)
  transcripts.cancelScheduledReads();
  await resolveGitWork(); // its commits, from their repositories
  const document = sessionExport(session, options);
  return document ? { exit: 0, document } : { exit: EXIT.noCompaction };
}

if (require.main === module) {
  const [sessionId, query = ''] = process.argv.slice(2);
  if (!sessionId) {
    process.stderr.write('usage: export-from-log.js <session id> [query]\n');
    process.exit(EXIT.badUse);
  }
  exportFromLog(sessionId, query).then(result => {
    if (result.message) process.stderr.write(result.message + '\n');
    // (it ends once its answer is written, so nothing left running can hold it open)
    process.stdout.write(result.document ? JSON.stringify(result.document) : '', () => process.exit(result.exit));
  });
}

module.exports = { EXIT };
