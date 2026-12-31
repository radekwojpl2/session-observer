// How an agent gives its usage limits (features/limits). The agent's folder converts them first: the used part to a
// percentage (0 to 100, or more), times to ISO. Works in the server and in a script outside it (a status line filter).
'use strict';
/** @import { Limit } from './agent-types' */
const { num } = require('../../building-blocks/json-guards');

/** @type {(seconds: unknown) => string | null} */
function isoOfSeconds(seconds) {
  const date = new Date((num(seconds) ?? NaN) * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

// the usual windows: the id of the limit, and its length
const WINDOW_MINUTES = { '5h': 300, '7d': 10080 };

// the id of a limit whose window is that long, or null when it is none of the usual ones
/** @type {(minutes: number | null) => string | null} */
function windowName(minutes) {
  for (const [id, length] of Object.entries(WINDOW_MINUTES)) if (minutes === length) return id;
  return minutes !== null && minutes >= 28 * 1440 && minutes <= 31 * 1440 ? 'month' : null;
}

// keeps a reading when it is the newest of its limit. A limit that cannot be saved must not stop what read it.
/** @type {(limit: Limit) => void} */
function noteLimit(limit) {
  try { require('../../features/limits/limits-repository').recordLimit(limit); } catch { /* the next reading tries again */ }
}

// the last readings of an agent's limits
/** @type {(agent: string) => Limit[]} */
function knownLimits(agent) {
  try { return require('../../features/limits/limits-repository').readLimits().filter(limit => limit.agent === agent); } catch { return []; }
}

module.exports = { WINDOW_MINUTES, isoOfSeconds, knownLimits, noteLimit, windowName };
