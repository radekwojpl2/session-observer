'use strict';
// Session Observer dashboard — alerts, the usage limits (features/limits): one when a limit passes 90% and one when it is
// reached, once in each of its windows, in both modes of Notify.
const SAME_RESET_MS = 60000; // an agent can give the reset time of one window a second off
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
        if (current === kind && now - Date.parse(limit.readAt) <= ALERT_FRESH_MS) due.push({ limit, kind });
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
