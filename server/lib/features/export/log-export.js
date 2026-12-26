// Runs export-from-log.js for one session: its export made from its log files, in a process of its own (see there
// why). Resolves { status, document, error }: 200 with the document, or the status and error to answer with.
// One process per session and query at a time: a request that comes while it runs (another tab, an agent) gets its
// answer. A small answer is kept for the session as it was (`version`), so asking again before anything happened
// starts no process.
'use strict';
/** @import { ExportDocument, ExportResult } from './export-types' */
const { execFile } = require('child_process');
const path = require('path');
const { EXIT } = require('./export-from-log');

const SCRIPT = path.join(__dirname, 'export-from-log.js');
const TIMEOUT_MS = 120000;
const MAX_OUTPUT = 512 * 1024 * 1024;
const ALL_EVENTS = '1000000000'; // OBSERVER_MAX_EVENTS for the export: keep every event
const KEPT_MAX = 8; // answers kept, the newest
const KEPT_MAX_CHARS = 1024 * 1024; // only small answers (a summary, a turn): a whole session's may be hundreds of MB

/** @type {Map<string, Promise<ExportResult>>} */
const running = new Map(); // session + query → the answer's promise
/** @type {Map<string, { version: string, result: ExportResult }>} */
const kept = new Map(); // session + query → { version, result }, oldest first

/** @type {(key: string, version: string, result: ExportResult) => void} */
function keep(key, version, result) {
  kept.delete(key);
  kept.set(key, { version, result });
  if (kept.size > KEPT_MAX) kept.delete(kept.keys().next().value ?? '');
}

// version: what the server holds of the session (the events it dropped and holds, and its last), or null for one
// it has not loaded, whose answer is not kept
/** @type {(sessionId: string, query: string, version?: string | null) => Promise<ExportResult>} */
function exportFromLogProcess(sessionId, query, version = null) {
  const key = sessionId + '?' + query;
  const known = kept.get(key);
  if (version !== null && known?.version === version) return Promise.resolve(known.result);
  const started = running.get(key);
  if (started) return started;
  const answer = runExport(sessionId, query).then(({ result, chars }) => {
    running.delete(key);
    if (version !== null && result.status === 200 && chars <= KEPT_MAX_CHARS) keep(key, version, result);
    return result;
  });
  running.set(key, answer);
  return answer;
}

// resolves { result, chars }: the answer, and the length of the document's text
/** @type {(sessionId: string, query: string) => Promise<{ result: ExportResult, chars: number }>} */
function runExport(sessionId, query) {
  return new Promise(resolve => {
    const env = { ...process.env, OBSERVER_MAX_EVENTS: ALL_EVENTS };
    execFile(process.execPath, [SCRIPT, sessionId, query], { env, timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT, windowsHide: true }, (error, stdout, stderr) => {
      const exit = error ? error.code : 0;
      /** @type {(reason: unknown) => ExportResult} */
      const failed = reason => ({ status: 500, error: 'the export from the log failed: ' + String(reason).trim().slice(0, 300) });
      /** @type {(result: ExportResult) => void} */
      const answer = result => resolve({ result, chars: String(stdout || '').length });
      if (exit === 0) {
        // (in this callback a throw would not reject the promise: it would stop the server)
        try { return answer({ status: 200, document: /** @type {ExportDocument} */ (JSON.parse(stdout)) }); } catch (parseError) { return answer(failed(/** @type {Error} */ (parseError).message)); }
      }
      if (exit === EXIT.noLog) return answer({ status: 404, error: 'unknown session' });
      if (exit === EXIT.noCompaction) return answer({ status: 404, error: 'no such compaction' });
      if (exit === EXIT.badUse) return answer({ status: 400, error: String(stderr).trim() || 'bad request' });
      answer(failed(stderr || error?.message || error));
    });
  });
}

module.exports = { exportFromLogProcess };
