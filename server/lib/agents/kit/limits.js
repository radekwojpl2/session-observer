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

// the id of a limit whose window is that long, or null when it is none of the usual ones
/** @type {(minutes: number | null) => string | null} */
function windowName(minutes) {
  if (minutes === 300) return '5h';
  if (minutes === 10080) return '7d';
  return minutes !== null && minutes >= 28 * 1440 && minutes <= 31 * 1440 ? 'month' : null;
}

// keeps a reading when it is the newest of its limit. A limit that cannot be saved must not stop what read it.
/** @type {(limit: Limit) => void} */
function noteLimit(limit) {
  try { require('../../features/limits/limits-repository').recordLimit(limit); } catch { /* the next reading tries again */ }
}

module.exports = { isoOfSeconds, noteLimit, windowName };
