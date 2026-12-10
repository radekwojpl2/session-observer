// Sessions service: the sessions the server holds in memory (sessions.js builds them from the events), as the API
// lists and changes them. Pins are kept on disk by pins-repository.js; a deleted session's files go through the
// event log (features/event-log).
'use strict';
const { broadcast } = require('../../building-blocks/live-updates');
const { sessions, sessionSummary } = require('./sessions');
const { setPin } = require('./pins-repository');
const eventLog = require('../event-log/event-log-service');
const { focusAgentWindow, pictureOfAgentWindow, textOfAgentWindow } = require('../../building-blocks/agent-window');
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
  return markIfGone(session, focusAgentWindow(session.pid, session.pidStarted));
}

// A picture of the window the session's agent runs in → { ok, image?, reason? } (building-blocks/agent-window.js); null
// when the server holds no such session. Dashboards open in several tabs ask for the same window at once: one picture,
// taken at most every PICTURE_REUSE_MS, answers them all.
const PICTURE_REUSE_MS = 700;
const recentPictures = new Map(); // "<pid> <started> <width>" → { at, picture: Promise }

function pictureOfSession(sessionId, width) {
  const session = sessions.get(sessionId);
  if (!session) return null;
  if (session.ended) return { ok: false, reason: 'ended' };
  if (!session.pid || !session.pidStarted) return { ok: false, reason: 'unknown' };
  const key = `${session.pid} ${session.pidStarted} ${width}`, now = Date.now();
  for (const [each, taken] of recentPictures) if (now - taken.at > PICTURE_REUSE_MS) recentPictures.delete(each);
  if (!recentPictures.has(key)) recentPictures.set(key, { at: now, picture: markIfGone(session, pictureOfAgentWindow(session.pid, session.pidStarted, width)) });
  return recentPictures.get(key).picture;
}

// the text the console of the session's agent shows → { ok, window?, cols?, rows?, cursor?, lines?, reason? }
// (building-blocks/agent-window.js); null when the server holds no such session. Shared as pictures are.
const recentTexts = new Map(); // "<pid> <started>" → { at, text: Promise }

function textOfSession(sessionId) {
  const session = sessions.get(sessionId);
  if (!session) return null;
  if (session.ended) return { ok: false, reason: 'ended' };
  if (!session.pid || !session.pidStarted) return { ok: false, reason: 'unknown' };
  const key = `${session.pid} ${session.pidStarted}`, now = Date.now();
  for (const [each, taken] of recentTexts) if (now - taken.at > PICTURE_REUSE_MS) recentTexts.delete(each);
  if (!recentTexts.has(key)) recentTexts.set(key, { at: now, text: markIfGone(session, textOfAgentWindow(session.pid, session.pidStarted)) });
  return recentTexts.get(key).text;
}

function markProcessGone(session) {
  if (session.processGone) return;
  session.processGone = true;
  broadcast('session', sessionSummary(session));
}

// an answer about the agent's window → the same answer; one that found its process gone marks the session at once
const markIfGone = (session, answer) => answer.then(result => {
  if (result.reason === 'gone') markProcessGone(session);
  return result;
});

// whether a process with this id runs (another program may have been given it: the Focus itself checks when it started)
function processRuns(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code !== 'ESRCH'; }
}

// a session whose agent's process ended without a SessionEnd (its terminal closed, it crashed) loses its Focus button
// and its Mission Control tile. So does one whose process a newer session started in, while it has had no event since: Claude
// Code runs one session at a time (/resume, /clear), but the Codex app runs several, and one that goes on gets them
// back. A subagent's session that runs in its parent's process takes nothing. Open pages hear of it. On a timer
// (server.js), and at the start.
function checkAgentProcesses() {
  const key = session => `${session.pid} ${session.pidStarted}`;
  const newestStart = new Map(); // process → when the newest top-level session started in it
  for (const session of sessions.values()) {
    if (!session.pid || session.processGone || parentOf(session, sessions)) continue;
    if ((session.pidAt || '') > (newestStart.get(key(session)) || '')) newestStart.set(key(session), session.pidAt);
  }
  for (const session of sessions.values()) {
    if (!session.pid || session.processGone || session.ended) continue;
    if (!processRuns(session.pid)) { markProcessGone(session); continue; }
    const newer = newestStart.get(key(session)) || '';
    const takenOver = newer > (session.pidAt || '') && (session.last || '') < newer && !parentOf(session, sessions);
    if (takenOver !== session.processTakenOver) {
      session.processTakenOver = takenOver;
      broadcast('session', sessionSummary(session));
    }
  }
}

module.exports = { findSession, sessionCount, sessionsNewestFirst, setPinned, deleteSession, focusSession, pictureOfSession, textOfSession, checkAgentProcesses };
