#!/usr/bin/env node
// session-observer dashboard server. Zero dependencies.
// Tails ~/.claude/session-observer/sessions/<day>/*.jsonl, keeps sessions in memory, reads model steps and token usage from
// each session's transcript, serves the dashboard and pushes live updates over Server-Sent Events.
// This file only starts it. The parts live in server/lib: features/web/routes.js lists every URL and the feature
// folder that answers it; features/event-log/ reads the log into the sessions in memory (features/sessions/).
'use strict';
const http = require('http');
const { PORT, HOST, TOKEN } = require('./lib/building-blocks/config');
const { pingClients } = require('./lib/building-blocks/live-updates');
const { LOOPBACK_NAMES, WILDCARD_ADDRESSES } = require('./lib/features/web/request-guard');
const { handleRequest } = require('./lib/features/web/routes');
const eventLog = require('./lib/features/event-log/event-log-service');
const { checkAgentProcesses } = require('./lib/features/sessions/sessions-service');
const { checkLeftRunning } = require('./lib/features/processes/processes-service');
const { sendChangedLimits } = require('./lib/features/limits/limits-service');
const summaries = require('./lib/features/summaries/summaries-service');

const LOG_POLL_MS = 400;
const PING_MS = 15000;
const BUSY_TRANSCRIPT_POLL_MS = 2000;
const LIMITS_POLL_MS = 2000;
const AGENT_PROCESS_CHECK_MS = 10000; // how soon a closed terminal's session loses its Focus button
const RETENTION_MS = 24 * 60 * 60 * 1000; // OBSERVER_KEEP_DAYS: old days are removed once a day

function warnIfReachableFromOtherMachines() {
  if (LOOPBACK_NAMES.has(HOST.toLowerCase())) return;
  const where = WILDCARD_ADDRESSES.has(HOST) ? `every network interface (${HOST || '0.0.0.0'})` : HOST;
  console.warn(`Listening on ${where}:${PORT}, not only this machine.`);
  console.warn(TOKEN
    ? 'Other machines need OBSERVER_TOKEN; the token travels over plain HTTP, so use a trusted network.'
    : 'Other machines are refused until OBSERVER_TOKEN is set.');
}

// ---------- start ----------
const server = http.createServer(handleRequest);
server.on('error', (/** @type {NodeJS.ErrnoException} */ error) => {
  if (error.code === 'EADDRINUSE') process.exit(0); // another instance already serves the dashboard
  console.error(error);
  process.exit(1);
});
// Only the instance that holds the port reads the day folders: a second start exits on EADDRINUSE before it touches any file.
server.listen(PORT, HOST, () => {
  eventLog.protectDataDir();
  eventLog.loadExistingEvents();
  checkAgentProcesses();
  setInterval(eventLog.applyRetention, RETENTION_MS);
  setInterval(eventLog.readNewLogEvents, LOG_POLL_MS);
  setInterval(pingClients, PING_MS);
  setInterval(eventLog.pollBusyTranscripts, BUSY_TRANSCRIPT_POLL_MS);
  setInterval(sendChangedLimits, LIMITS_POLL_MS);
  setInterval(() => { checkAgentProcesses(); void checkLeftRunning(); }, AGENT_PROCESS_CHECK_MS);
  setInterval(summaries.refreshBusySessions, summaries.REFRESH_CHECK_MS); // the summary of a long turn, as it runs
  console.log(`Session Observer → http://localhost:${PORT}`);
  warnIfReachableFromOtherMachines();
});
