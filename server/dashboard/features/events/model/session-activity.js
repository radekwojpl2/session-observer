'use strict';
// Session Observer dashboard — what a session is doing now, shared by the sessions list, the header and Home:
//   needsYou — waiting on you: a permission, a question, an MCP server asking (the server tracks these). A wait in a
//              session silent for LIVE_SESSION_MS no longer counts: a session closed mid-wait sends no end.
//   working  — a turn is running
//   yourTurn — the turn is done and the session is still open: it waits for your next prompt
//   idle     — nothing happened for LIVE_SESSION_MS, but its agent is open (the server knows its process: agentOpen)
//   inactive — nothing happened for LIVE_SESSION_MS, and no open agent is known
//   ended    — the session ended
// A session in any of the first four is running.
const LIVE_SESSION_MS = 30 * 60000; // a session with an event this recent counts as live
const SESSION_ACTIVITY_ORDER = ['needsYou', 'working', 'yourTurn', 'idle', 'inactive', 'ended']; // most urgent first

const isLive = session => Date.now() - Date.parse(session.last) < LIVE_SESSION_MS;
const waitsOf = session => (session.ended || !isLive(session) ? [] : session.needsYou || []);

function sessionActivity(session) {
  if (session.ended) return 'ended';
  // A closed CLI can miss its Stop/answer hook, leaving busy or needsYou set in the log.
  // Only recent activity should keep a session in the live sections of Home.
  if (!isLive(session)) return session.agentOpen ? 'idle' : 'inactive';
  if (waitsOf(session).length) return 'needsYou';
  if (session.busy) return 'working';
  return 'yourTurn';
}

// the one definition of a running agent: the header of Home and its Running section both count these
const isSessionRunning = session => !['inactive', 'ended'].includes(sessionActivity(session));
const isQuietSession = session => sessionActivity(session) === 'idle' || !isSessionRunning(session);

// the sessions waiting on you, longest-waiting first
const sessionsNeedingYou = sessions => sessions
  .filter(session => sessionActivity(session) === 'needsYou')
  .sort((a, b) => (waitsOf(a)[0].since || '').localeCompare(waitsOf(b)[0].since || ''));

// Home → Running: what needs you first, then in the order they started. Not by the newest event: two agents that work
// would change places all the time, under the pointer.
const byNeedsYouThenStart = (a, b) =>
  (sessionActivity(b) === 'needsYou') - (sessionActivity(a) === 'needsYou') || (a.started || '').localeCompare(b.started || '');

const byActivityThenRecent = (a, b) =>
  SESSION_ACTIVITY_ORDER.indexOf(sessionActivity(a)) - SESSION_ACTIVITY_ORDER.indexOf(sessionActivity(b))
  || (b.last || '').localeCompare(a.last || '');
