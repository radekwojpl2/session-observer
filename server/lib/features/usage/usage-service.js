// Usage service: what the sessions in memory cost and used, day by day in the reader's time zone. Each session keeps
// its usage per 15 minutes (sessions/tracking/usage-slots.js); this adds those slots up into the reader's days. The
// days come back per session, and the dashboard groups them by agent, model or project itself.
'use strict';
/**
 * @import { ModelUsage, Session } from '../sessions/session-types'
 * @import { DayRange, UsageDay, UsageOfDays } from './usage-types'
 */
const { sessions } = require('../sessions/sessions');
const { SLOT_MS } = require('../sessions/tracking/usage-slots');
const { tagsOf } = require('../tags/tags-repository');

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 3600000;
const ZONE_OFFSET_MAX_MS = 14 * 3600000; // no time zone is further than this from UTC
const DAYS_MAX = 366;
/** @type {(keyof ModelUsage)[]} */
const USAGE_FIELDS = ['usd', 'unpriced', 'steps', 'input', 'output', 'cache_read', 'cache_write'];

// the time zone the reader asked for, as Intl knows it; UTC for one it doesn't know
/** @type {(timeZone: string | null) => string} */
function knownTimeZone(timeZone) {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: timeZone || 'UTC' }).resolvedOptions().timeZone;
  } catch {
    return 'UTC';
  }
}

// a function giving the day a time (ms) falls on in that time zone: "YYYY-MM-DD"
/** @type {(timeZone: string) => (time: number) => string} */
function dayFormatter(timeZone) {
  const format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  return time => {
    const parts = Object.fromEntries(format.formatToParts(time).map(part => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
}

// the days asked for, checked: { from, to } with from ≤ to and at most DAYS_MAX days; null when they don't make sense
/** @type {(from: string | null, to: string | null) => DayRange | null} */
function checkedDays(from, to) {
  if (!from || !to || !DAY_PATTERN.test(from) || !DAY_PATTERN.test(to)) return null;
  const fromTime = Date.parse(from + 'T00:00:00Z'), toTime = Date.parse(to + 'T00:00:00Z');
  if (!Number.isFinite(fromTime) || !Number.isFinite(toTime) || fromTime > toTime) return null;
  if ((toTime - fromTime) / DAY_MS >= DAYS_MAX) return null;
  return { from, to, fromTime, toTime };
}

/** @type {(total: Partial<ModelUsage>, usage: ModelUsage) => void} */
function addUsage(total, usage) {
  for (const field of USAGE_FIELDS) total[field] = (total[field] || 0) + (usage[field] || 0);
}

// one session's days in the range: [{ day, session, prompts, models: { model → usage } }]
/** @type {(session: Session, range: DayRange, dayOf: (time: number) => string) => UsageDay[]} */
function sessionDays(session, range, dayOf) {
  // a slot outside these times can't fall on a day in the range, in any time zone
  const earliest = range.fromTime - ZONE_OFFSET_MAX_MS, latest = range.toTime + DAY_MS + ZONE_OFFSET_MAX_MS;
  /** @type {Map<string, UsageDay>} */
  const byDay = new Map();
  const tags = tagsOf(session.id)?.tags || []; // the kind of work it is (features/tags): Usage → Topic splits by it
  for (const [start, slot] of Object.entries(session.usageSlots || {})) {
    const time = Number(start);
    if (time + SLOT_MS <= earliest || time >= latest) continue;
    const day = dayOf(time);
    if (day < range.from || day > range.to) continue;
    let row = byDay.get(day);
    if (!row) byDay.set(day, row = { day, session: session.id, tags, prompts: 0, models: {} });
    row.prompts += slot.prompts;
    for (const [model, usage] of Object.entries(slot.models)) addUsage(row.models[model] ||= {}, usage);
  }
  return [...byDay.values()];
}

// the usage of every session in memory on the days from–to (each "YYYY-MM-DD", both included) in the time zone given.
// null when the days don't make sense.
/** @type {(asked: { from: string | null, to: string | null, timeZone: string | null }) => UsageOfDays | null} */
function usageByDay({ from, to, timeZone }) {
  const range = checkedDays(from, to);
  if (!range) return null;
  const zone = knownTimeZone(timeZone);
  const dayOf = dayFormatter(zone);
  /** @type {UsageDay[]} */
  const days = [];
  for (const session of sessions.values()) days.push(...sessionDays(session, range, dayOf));
  days.sort((a, b) => a.day.localeCompare(b.day) || a.session.localeCompare(b.session));
  return { from: range.from, to: range.to, timeZone: zone, days };
}

module.exports = { usageByDay, DAYS_MAX };
