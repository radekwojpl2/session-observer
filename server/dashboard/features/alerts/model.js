'use strict';
// Session Observer dashboard — alerts: which sessions newly need you, newly finished a turn, or newly filled their context
// past 50%, 75% or 90% of its window, since the last look.
//   off      — no alerts
//   needsYou — a session starts waiting on you (a permission, a question, an MCP server asking), or its context fills
//              past a threshold
//   alsoDone — that, and a running turn ends (the session waits for your next prompt)
// The sessions seen at the first look are only recorded, so opening the page does not alert for old waits. A context
// crossing (kept by the server: server/lib/features/sessions/tracking/context-thresholds.js) alerts once, and only while it is
// recent, so a load of older days does not bring old ones back. A usage limit (features/limits) alerts when it passes 90%
// and when it is reached, once in each of its windows, in both modes.
/** @type {AlertMode[]} */
const ALERT_MODES = ['off', 'needsYou', 'alsoDone'];
const TURN_RUNNING = ['working', 'needsYou']; // a wait answered and a turn ended between two looks is still a finished turn
const CONTEXT_ALERT_FRESH_MS = 10 * 60000;
const SAME_RESET_MS = 60000; // an agent can give the reset time of one window a second off

let alertMode = ALERT_MODES.includes(/** @type {AlertMode} */ (storage.get(SETTING_KEYS.alerts))) ? /** @type {AlertMode} */ (storage.get(SETTING_KEYS.alerts)) : 'off';
let alertsPrimed = false;
/** @type {Set<string>} */
let alertedWaitKeys = new Set();     // the waits already seen, so each one alerts once
/** @type {Map<string, SessionActivity>} */
const lastAlertActivity = new Map(); // session id → its activity at the last look
/** @type {Set<string>} */
const alertedCrossingKeys = new Set(); // the context crossings already seen

/**
 * @param {DashboardSession} session
 * @param {SessionWait} wait
 */
const alertWaitKey = (session, wait) => [session.id, wait.kind, wait.tool || '', wait.agentId ?? '', wait.since || ''].join('|');
// (by time, not seq: a restarted server numbers the events again)
/**
 * @param {DashboardSession} session
 * @param {ContextCrossing} crossing
 */
const alertCrossingKey = (session, crossing) => [session.id, crossing.threshold, crossing.ts].join('|');

// the context crossings of a session not seen before that are still recent
/**
 * @param {DashboardSession} session
 * @param {number} now
 */
function freshContextCrossings(session, now) {
  /** @type {ContextCrossing[]} */
  const fresh = [];
  for (const crossing of session.contextCrossings || []) {
    const key = alertCrossingKey(session, crossing);
    if (alertedCrossingKeys.has(key)) continue;
    alertedCrossingKeys.add(key);
    if (now - Date.parse(crossing.ts) <= CONTEXT_ALERT_FRESH_MS) fresh.push(crossing);
  }
  return fresh;
}

// the alerts due now: [{ session, kind: 'needsYou', waits } | { session, kind: 'done' } | { session, kind: 'context', crossing }]
/**
 * @param {DashboardSession[]} sessions
 * @param {number} [now]
 */
function newAlerts(sessions, now = Date.now()) {
  /** @type {DashboardAlert[]} */
  const due = [];
  /** @type {Set<string>} */
  const waitKeys = new Set();
  for (const session of sessions) {
    const activity = sessionActivity(session);
    const waits = waitsOf(session);
    const fresh = waits.filter(wait => !alertedWaitKeys.has(alertWaitKey(session, wait)));
    for (const wait of waits) waitKeys.add(alertWaitKey(session, wait));
    if (fresh.length) due.push({ session, kind: 'needsYou', waits: fresh });
    else if (TURN_RUNNING.includes(/** @type {string} */ (lastAlertActivity.get(session.id))) && activity === 'yourTurn') due.push({ session, kind: 'done' });
    lastAlertActivity.set(session.id, activity);
    for (const crossing of freshContextCrossings(session, now)) due.push({ session, kind: 'context', crossing });
  }
  // only the waits still open are kept, so the set stays small
  alertedWaitKeys = waitKeys;
  if (!alertsPrimed) {
    alertsPrimed = true;
    return [];
  }
  return due.filter(alert => alert.kind !== 'done' || alertMode === 'alsoDone');
}

// ---- usage limits
/** @type {Map<string, string | null>} */
let alertedLimits = new Map(); // "<limit> <kind>" → the reset time of the window it alerted in
let limitAlertsPrimed = false;

/** @type {(a: string | null, b: string | null) => boolean} */
const isSameReset = (a, b) => a === null || b === null || Math.abs(Date.parse(a) - Date.parse(b)) < SAME_RESET_MS;

// what a limit has to tell: reached, or nearly
/** @type {(limit: UsageLimit) => LimitAlert['kind'] | null} */
function limitAlertKind(limit) {
  if (limit.reached) return 'reached';
  return (limit.usedPercent ?? 0) >= LIMIT_ALMOST_OUT ? 'almostOut' : null;
}

// the limits to alert for now. The first look only records, so opening the page tells of no old ones
/**
 * @param {UsageLimit[]} limits
 * @param {number} [now]
 * @returns {LimitAlert[]}
 */
function newLimitAlerts(limits, now = Date.now()) {
  /** @type {LimitAlert[]} */
  const due = [];
  /** @type {Map<string, string | null>} */
  const alerted = new Map();
  for (const limit of limits) {
    if (limit.resetsAt !== null && Date.parse(limit.resetsAt) <= now) continue; // reset: the next window can alert again
    const current = limitAlertKind(limit), id = [limit.agent, limit.provider, limit.id].join('|');
    for (const kind of /** @type {const} */ (['almostOut', 'reached'])) {
      const key = `${id} ${kind}`, before = alertedLimits.get(key);
      const isKnown = before !== undefined && isSameReset(before, limit.resetsAt);
      if (isKnown) alerted.set(key, limit.resetsAt ?? before);
      else if (current === kind || (current === 'reached' && kind === 'almostOut')) { // a limit that was reached is not nearly reached any more
        alerted.set(key, limit.resetsAt);
        if (current === kind && now - Date.parse(limit.readAt) <= CONTEXT_ALERT_FRESH_MS) due.push({ limit, kind });
      }
    }
  }
  alertedLimits = alerted;
  if (!limitAlertsPrimed) {
    limitAlertsPrimed = true;
    return [];
  }
  return due;
}
