// Sessions service: the sessions the server holds in memory (sessions.js builds them from the events), as the API
// lists and changes them. Pins are kept on disk by pins-repository.js; a deleted session's files go through the
// event log (features/event-log).
'use strict';
const { broadcast } = require('../../building-blocks/live-updates');
const { sessions, sessionSummary } = require('./sessions');
const { setPin } = require('./pins-repository');
const eventLog = require('../event-log/event-log-service');
const { focusAgentWindow } = require('../../building-blocks/agent-window');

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
  return focusAgentWindow(session.pid, session.pidStarted);
}

module.exports = { findSession, sessionCount, sessionsNewestFirst, setPinned, deleteSession, focusSession };
