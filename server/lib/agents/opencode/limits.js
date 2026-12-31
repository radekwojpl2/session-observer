// The usage limits OpenCode ran into. It gives no percentages, only that a provider refused a request: it then waits and
// tries again by itself (session.status, type retry), or gives up (session.error). Seen in 1.19.6 with a provider that
// answers 429: the retry has the provider's message and the time of the next try in Unix milliseconds, no status code.
'use strict';
/** @import { Fields, Limit } from '../kit/agent-types' */
const { num, record, str } = require('../../building-blocks/json-guards');

const RATE_LIMITED = 429;
// what providers and OpenCode say of a limit. A retry has other causes too: an overloaded server, a lost connection
const LIMIT_MESSAGE = /\b(?:usage|rate|spending|quota) limit|limit (?:was )?(?:reached|exceeded)|rate.limited|too many requests|quota exceeded|free usage exceeded/i;
// OpenCode's own waits are up to 30 s. A longer one comes from the provider, which says when it answers again
const OWN_WAIT_MAX_MS = 60000;

/** @type {(ms: number) => string | null} */
const isoOfMs = ms => (Number.isFinite(ms) && Math.abs(ms) < 8.64e15 ? new Date(ms).toISOString() : null);

// the time of a retry-after header: seconds, or a date
/** @type {(headers: Fields, now: number) => string | null} */
function retryAfter(headers, now) {
  const value = str(headers['retry-after']);
  if (!value) return null;
  return isoOfMs(/^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value));
}

/** @type {(provider: string, reached: boolean, resetsAt: string | null, now: number) => Limit} */
const opencodeLimit = (provider, reached, resetsAt, now) => ({
  agent: 'opencode', provider, id: 'usage', windowMinutes: null, usedPercent: null, resetsAt, reached, source: 'error', readAt: new Date(now).toISOString(),
});

// the limit a bus event tells of, or null when it is about something else
/** @type {(type: string, properties: Fields, provider: string, now?: number) => Limit | null} */
function reachedLimit(type, properties, provider, now = Date.now()) {
  if (type === 'session.status') {
    const status = record(properties.status), next = num(status.next) ?? 0;
    if (status.type !== 'retry' || !LIMIT_MESSAGE.test(str(status.message) ?? '')) return null;
    return opencodeLimit(provider, true, next - now > OWN_WAIT_MAX_MS ? isoOfMs(next) : null, now);
  }
  const data = record(record(properties.error).data);
  if (type !== 'session.error' || data.statusCode !== RATE_LIMITED) return null;
  return opencodeLimit(provider, true, retryAfter(record(data.responseHeaders), now), now);
}

// the provider answers again: the limit ended, whatever time it gave
/** @type {(provider: string, now?: number) => Limit} */
const endedLimit = (provider, now = Date.now()) => opencodeLimit(provider, false, new Date(now).toISOString(), now);

module.exports = { reachedLimit, endedLimit };
