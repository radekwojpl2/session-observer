// The usage limits of the accounts pi and omp use, from the headers of a provider's response (after_provider_response).
// The event does not name the provider: the names of the headers tell it. Only the headers named here are read; the
// others can hold ids and secrets, and go nowhere. The providers do not document these.
'use strict';
/** @import { Fields, Limit } from '../kit/agent-types' */
const { num, record } = require('../../building-blocks/json-guards');
const { isoOfSeconds, windowName } = require('../kit/limits');

const RATE_LIMITED = 429;
const ANTHROPIC_WINDOWS = [{ id: '5h', windowMinutes: 300 }, { id: '7d', windowMinutes: 10080 }];

// a header's number, or undefined when it is absent or no number
/** @type {(headers: Fields, name: string) => number | undefined} */
function numberIn(headers, name) {
  const value = headers[name], number = typeof value === 'string' && value.trim() ? Number(value) : num(value);
  return Number.isFinite(number) ? number : undefined;
}

// a Claude subscription: the used part is 0 to 1
/** @type {(headers: Fields, base: Omit<Limit, 'provider' | 'id' | 'windowMinutes' | 'usedPercent' | 'resetsAt'>) => Limit[]} */
const anthropicLimits = (headers, base) => ANTHROPIC_WINDOWS.flatMap(({ id, windowMinutes }) => {
  const used = numberIn(headers, `anthropic-ratelimit-unified-${id}-utilization`);
  if (used === undefined) return [];
  const usedPercent = Math.round(used * 10000) / 100; // 0.57 * 100 is 56.99999999999999
  return [{ ...base, provider: 'anthropic', id, windowMinutes, usedPercent, resetsAt: isoOfSeconds(numberIn(headers, `anthropic-ratelimit-unified-${id}-reset`)) }];
});

// a ChatGPT account: the used part is 0 to 100, and the length of each window is given
/** @type {typeof anthropicLimits} */
const codexLimits = (headers, base) => ['primary', 'secondary'].flatMap(place => {
  const usedPercent = numberIn(headers, `x-codex-${place}-used-percent`);
  const windowMinutes = numberIn(headers, `x-codex-${place}-window-minutes`) || null;
  if (usedPercent === undefined || !windowMinutes) return []; // (a plan without that window sends 0 for both)
  return [{ ...base, provider: 'openai', id: windowName(windowMinutes) ?? place, windowMinutes, usedPercent, resetsAt: isoOfSeconds(numberIn(headers, `x-codex-${place}-reset-at`)) }];
});

// the limits one response gives; none for a provider that sends no limit headers. A refused request (429) was stopped
// by the fullest one, when that is full: a provider also refuses too many requests at once.
/** @type {(agent: string, event: Fields, readAt?: string) => Limit[]} */
function responseLimits(agent, event, readAt = new Date().toISOString()) {
  const headers = Object.fromEntries(Object.entries(record(event.headers)).map(([name, value]) => [name.toLowerCase(), value]));
  /** @type {Pick<Limit, 'agent' | 'reached' | 'source' | 'readAt'>} */
  const base = { agent, reached: false, source: 'headers', readAt };
  return [...anthropicLimits(headers, base), ...codexLimits(headers, base)]
    .map(limit => ({ ...limit, reached: event.status === RATE_LIMITED && (limit.usedPercent ?? 0) >= 100 }));
}

module.exports = { responseLimits };
