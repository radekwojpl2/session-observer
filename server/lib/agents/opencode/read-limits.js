// The limits of OpenCode Go on request: its documented usage address (opencode.ai/docs/go). The key comes only from the
// environment variable the user names, and goes only to that address: it is not saved, logged or sent to the page.
'use strict';
/** @import { Limit } from '../kit/agent-types' */
const { num, record, str } = require('../../building-blocks/json-guards');
const { WINDOW_MINUTES } = require('../kit/limits');
const { TIMEOUT_MS, LimitsReadError, limitsReader } = require('../kit/read-limits');

const USAGE_URL = 'https://opencode.ai/inference/go/v1/usage';
/** @type {[meter: string, id: string, windowMinutes: number | null][]} */
const METERS = [['rolling', '5h', WINDOW_MINUTES['5h']], ['weekly', '7d', WINDOW_MINUTES['7d']], ['monthly', 'month', null]];

/** @type {(answer: unknown, readAt: string) => Limit[]} */
const goLimits = (answer, readAt) => METERS.flatMap(([name, id, windowMinutes]) => {
  const meter = record(record(answer)[name]), usedPercent = num(meter.percent), reset = new Date(str(meter.resetsAt) ?? NaN);
  if (usedPercent === undefined) return [];
  return [{
    agent: 'opencode', provider: 'opencode-go', id, windowMinutes, usedPercent, resetsAt: Number.isNaN(reset.getTime()) ? null : reset.toISOString(),
    reached: meter.status === 'rate-limited', source: 'command', readAt,
  }];
});

const opencodeLimitsReader = limitsReader({
  kind: 'address',
  target: USAGE_URL,
  keyVariableExample: 'OPENCODE_API_KEY',
  async read(keyVariable) {
    const key = keyVariable ? process.env[keyVariable]?.trim() : '';
    if (!key) throw new LimitsReadError('noKey');
    let response;
    try {
      // no redirect: the key must not go to another address
      response = await fetch(USAGE_URL, { headers: { Authorization: `Bearer ${key}` }, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (error) { // (its message is not passed on: a key that is no valid header is in it)
      throw new LimitsReadError(error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'failed', 'no answer from opencode.ai');
    }
    if (response.status === 401 || response.status === 403) throw new LimitsReadError('keyRefused');
    if (!response.ok) throw new LimitsReadError('failed', `HTTP ${response.status}`);
    return goLimits(await response.json().catch(() => null), new Date().toISOString());
  },
});

module.exports = { opencodeLimitsReader };
