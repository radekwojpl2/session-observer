'use strict';
// Session Observer dashboard — what a session is doing now, shared by the sessions list, the header and Home:
//   needsYou — waiting on you: a permission, a question, an MCP server asking (the server tracks these). It counts
//              for as long as its agent is open. With no open agent known (always so on Linux) it counts for
//              LIVE_SESSION_MS, as a session closed mid-wait sends no end; after that Home says it may still wait.
//   working  — a turn is running, or its subagents still are after it. It stays working however quiet it is while its
//              agent is known to be open: Home says for how long nothing happened (mission-control/activity-card.js)
//   yourTurn — the turn is done and the session is still open: it waits for your next prompt
//   idle     — nothing happened for LIVE_SESSION_MS, no turn or subagent runs, and its agent is open (the server knows its process: agentOpen)
//   inactive — its agent is known to be closed (agentGone), or nothing happened for LIVE_SESSION_MS and no open agent is known
//   ended    — the session ended
// A session in any of the first four is running.
const LIVE_SESSION_MS = 30 * 60000; // a session with an event this recent counts as live
const MAYBE_WAITING_MS = 12 * 3600e3; // how long Home says that a quiet session may still wait on you
const SESSION_ACTIVITY_ORDER = ['needsYou', 'working', 'yourTurn', 'idle', 'inactive', 'ended']; // most urgent first

// the time a session is judged at: now, or when you froze the page for one that is held as it was then. One that asks you
// something is always judged now, as what needs you stays live.
/** @param {DashboardSession} session */
const activityClock = session => (state.frozenAt && !session.needsYou?.length && state.frozenSessions?.get(session.id) === session ? state.frozenAt : Date.now());
/** @param {DashboardSession} session */
const isLive = session => activityClock(session) - Date.parse(/** @type {string} */ (session.last)) < LIVE_SESSION_MS;
/** @param {DashboardSession} session */
const waitsOf = session => (session.ended || session.agentGone || !(isLive(session) || session.agentOpen) ? [] : session.needsYou || []);

// it asked you something and went quiet, and nobody knows whether its agent is still open
/** @param {DashboardSession} session */
const isMaybeWaiting = session => !session.ended && !isLive(session) && !session.agentOpen && !session.agentGone
  && !!session.needsYou?.length && Date.now() - Date.parse(session.last || '') < MAYBE_WAITING_MS;

// its subagents that still run, also those in the background after its turn ended
/** @param {DashboardSession} session */
const runningSubagentsOf = session => (session.subagentList || []).filter(subagent => subagent.started && !subagent.ended).length;

/** @type {(session: DashboardSession) => SessionActivity} */
function sessionActivity(session) {
  if (session.ended) return 'ended';
  if (waitsOf(session).length) return 'needsYou';
  // A closed CLI can miss its Stop/answer hook, leaving busy or needsYou set in the log.
  if (session.agentGone) return 'inactive';
  // Only recent activity, or an open agent, should keep a session in the live sections of Home.
  if (!isLive(session) && !session.agentOpen) return 'inactive';
  if (session.busy || runningSubagentsOf(session)) return 'working';
  return isLive(session) ? 'yourTurn' : 'idle';
}

// the one definition of a running agent: the header of Home and its Running section both count these
/** @param {DashboardSession} session */
const isSessionRunning = session => !['inactive', 'ended'].includes(sessionActivity(session));
/** @param {DashboardSession} session */
const isQuietSession = session => sessionActivity(session) === 'idle' || !isSessionRunning(session);

// the sessions waiting on you, longest-waiting first
/** @param {DashboardSession[]} sessions */
const sessionsNeedingYou = sessions => sessions
  .filter(session => sessionActivity(session) === 'needsYou')
  .sort((a, b) => (waitsOf(a)[0].since || '').localeCompare(waitsOf(b)[0].since || ''));

// Home → Running: what needs you first, then in the order they started. Not by the newest event: two agents that work
// would change places all the time, under the pointer.
/**
 * @param {DashboardSession} a
 * @param {DashboardSession} b
 */
const byNeedsYouThenStart = (a, b) =>
  Number(sessionActivity(b) === 'needsYou') - Number(sessionActivity(a) === 'needsYou') || (a.started || '').localeCompare(b.started || '');

/**
 * @param {DashboardSession} a
 * @param {DashboardSession} b
 */
const byActivityThenRecent = (a, b) =>
  SESSION_ACTIVITY_ORDER.indexOf(sessionActivity(a)) - SESSION_ACTIVITY_ORDER.indexOf(sessionActivity(b))
  || (b.last || '').localeCompare(a.last || '');
