// Sessions service: the sessions the server holds in memory (sessions.js builds them from the events), as the API
// lists and changes them. Pins are kept on disk by pins-repository.js; a deleted session's files go through the
// event log (features/event-log).
'use strict';
const { broadcast } = require('../../building-blocks/live-updates');
const { sessions, sessionSummary } = require('./sessions');
const { setPin } = require('./pins-repository');
const eventLog = require('../event-log/event-log-service');
const { focusAgentWindow } = require('../../building-blocks/agent-window');
const { parentOf } = require('./tracking/session-links');

// the session the server holds, or undefined
const findSession = sessionId => sessions.get(sessionId);
const sessionCount = () => sessions.size;

function sessionsNewestFirst() {
  return [...sessions.values()].map(sessionSummary).sort((a, b) => (b.last || '').localeCompare(a.last || ''));
}

// pins or unpins a session; open pages hear of it. Its new summary, or null when the server holds no such session.
function setPinned(sessionId, pinned) {
  const session = sessions.get(sessionId);
  if (!session) return null;
  setPin(sessionId, pinned);
  const summary = sessionSummary(session);
  broadcast('session', summary);
  return summary;
}

// false when the server holds no such session
const deleteSession = sessionId => eventLog.deleteSession(sessionId);

// brings the window the session's agent runs in to the front → { ok, reason? } (building-blocks/agent-window.js);
// null when the server holds no such session
async function focusSession(sessionId) {
  const session = sessions.get(sessionId);
  if (!session) return null;
  if (session.ended) return { ok: false, reason: 'ended' };
  if (!session.pid || !session.pidStarted) return { ok: false, reason: 'unknown' };
  const result = await focusAgentWindow(session.pid, session.pidStarted);
  if (result.reason === 'gone') markProcessGone(session);
  return result;
}

function markProcessGone(session) {
  if (session.processGone) return;
  session.processGone = true;
  broadcast('session', sessionSummary(session));
}

// whether a process with this id runs (another program may have been given it: the Focus itself checks when it started)
function processRuns(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code !== 'ESRCH'; }
}

// a session whose agent's process ended without a SessionEnd (its terminal closed, it crashed) loses its Focus button,
// and so does one whose process a newer session took over (one process runs one session at a time; a subagent's session
// that runs in its parent's process takes nothing). Open pages hear of it. On a timer (server.js), and at the start.
function checkAgentProcesses() {
  const key = session => `${session.pid} ${session.pidStarted}`;
  const newest = new Map(); // process → the newest top-level session started in it
  for (const session of sessions.values()) {
    if (!session.pid || session.processGone || parentOf(session, sessions)) continue;
    const other = newest.get(key(session));
    if (!other || (session.pidAt || '') > (other.pidAt || '')) newest.set(key(session), session);
  }
  for (const session of sessions.values()) {
    if (!session.pid || session.processGone || session.ended) continue;
    const takenOver = newest.has(key(session)) && newest.get(key(session)) !== session && !parentOf(session, sessions);
    if (takenOver || !processRuns(session.pid)) markProcessGone(session);
  }
}

module.exports = { findSession, sessionCount, sessionsNewestFirst, setPinned, deleteSession, focusSession, checkAgentProcesses };
