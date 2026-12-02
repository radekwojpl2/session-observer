// Runs export-from-log.js for one session: its export made from its log files, in a process of its own (see there
// why). Resolves { status, body, error }: 200 with the document, or the status and error to answer with.
'use strict';
const { execFile } = require('child_process');
const path = require('path');
const { EXIT } = require('./export-from-log');

const SCRIPT = path.join(__dirname, 'export-from-log.js');
const TIMEOUT_MS = 120000;
const MAX_OUTPUT = 512 * 1024 * 1024;
const ALL_EVENTS = '1000000000'; // OBSERVER_MAX_EVENTS for the export: keep every event

function exportFromLogProcess(sessionId, query) {
  return new Promise(resolve => {
    const env = { ...process.env, OBSERVER_MAX_EVENTS: ALL_EVENTS };
    execFile(process.execPath, [SCRIPT, sessionId, query], { env, timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT, windowsHide: true }, (error, stdout, stderr) => {
      const exit = error ? error.code : 0;
      if (exit === 0) return resolve({ status: 200, document: JSON.parse(stdout) });
      if (exit === EXIT.noLog) return resolve({ status: 404, error: 'unknown session' });
      if (exit === EXIT.noCompaction) return resolve({ status: 404, error: 'no such compaction' });
      if (exit === EXIT.badUse) return resolve({ status: 400, error: String(stderr).trim() || 'bad request' });
      resolve({ status: 500, error: 'the export from the log failed: ' + String(stderr || error?.message || error).trim().slice(0, 300) });
    });
  });
}

module.exports = { exportFromLogProcess };
