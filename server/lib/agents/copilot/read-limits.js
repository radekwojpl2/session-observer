// The limits of Copilot CLI on request: `copilot --headless --stdio`, the interface of GitHub's own Copilot SDK, answers
// account.getQuota with Copilot's own login (checked with 1.0.129). It is JSON-RPC, each message after its length.
'use strict';
/** @import { Fields, Limit } from '../kit/agent-types' */
const { isRecord, num, record, str } = require('../../building-blocks/json-guards');
const { LimitsReadError, limitsReader, runProgram } = require('../kit/read-limits');

const REQUEST_ID = 1;
const REQUEST = JSON.stringify({ jsonrpc: '2.0', id: REQUEST_ID, method: 'account.getQuota', params: {} });
// the amounts the CLI uses; `completions` are an editor's
/** @type {Record<string, string>} */
const LIMIT_IDS = { chat: 'month', premium_interactions: 'month:premium' };

// the answer to the request among what was printed so far
/** @type {(output: string) => Fields | null} */
function answerIn(output) {
  for (const text of output.split(/Content-Length: \d+\r\n\r\n/)) {
    try {
      const message = record(JSON.parse(text));
      if (message.id === REQUEST_ID && !message.method) return message;
    } catch { /* not all of it is there yet */ }
  }
  return null;
}

/** @type {(snapshots: Fields, readAt: string) => Limit[]} */
const copilotLimits = (snapshots, readAt) => Object.entries(LIMIT_IDS).flatMap(([name, id]) => {
  const quota = record(snapshots[name]), remaining = num(quota.remainingPercentage);
  // (a plan without this amount says it has 0% left of it)
  if (!isRecord(snapshots[name]) || remaining === undefined || quota.isUnlimitedEntitlement === true || quota.hasQuota === false) return [];
  const goesOn = quota.usageAllowedWithExhaustedQuota === true || quota.overageAllowedWithExhaustedQuota === true;
  const resetsAt = Date.parse(str(quota.resetDate) ?? '');
  return [{
    agent: 'copilot', provider: 'github', id, windowMinutes: null, usedPercent: Math.round((100 - remaining) * 100) / 100,
    resetsAt: Number.isNaN(resetsAt) ? null : new Date(resetsAt).toISOString(), reached: remaining <= 0 && !goesOn, source: 'command', readAt,
  }];
});

const copilotLimitsReader = limitsReader({
  kind: 'program',
  target: 'copilot --headless --stdio',
  async read() {
    const output = await runProgram('copilot', ['--headless', '--no-auto-update', '--stdio'],
      { input: `Content-Length: ${Buffer.byteLength(REQUEST)}\r\n\r\n${REQUEST}`, isDone: text => answerIn(text) !== null });
    const answer = answerIn(output), failure = str(record(answer?.error).message);
    if (failure) throw new LimitsReadError(/not authenticated/i.test(failure) ? 'notLoggedIn' : 'failed', failure);
    return copilotLimits(record(record(answer?.result).quotaSnapshots), new Date().toISOString());
  },
});

module.exports = { copilotLimits, copilotLimitsReader };
