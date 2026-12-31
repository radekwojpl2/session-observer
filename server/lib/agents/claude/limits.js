// The usage limits of Claude Code: from the input of its status line, and from the transcript when one is reached.
'use strict';
const { num, record, str } = require('../../building-blocks/json-guards');
const { WINDOW_MINUTES, isoOfSeconds, noteLimit } = require('../kit/limits');

// Claude Code's name of a limit → its id and length here
/** @type {Map<string, { id: string, windowMinutes: number | null }>} */
const WINDOWS = new Map([
  ['five_hour', { id: '5h', windowMinutes: WINDOW_MINUTES['5h'] }],
  ['seven_day', { id: '7d', windowMinutes: WINDOW_MINUTES['7d'] }],
  ['spend_limit', { id: 'spend', windowMinutes: null }],
]);

// the status line's input: each window can be absent, and all are with an API key, Bedrock or Vertex. It does not say
// that a limit stopped the agent, which can go on past 100% with extra usage: the transcript says that. An idle session
// gives its old values again, also of a window that is over: those say nothing about now.
/** @type {(input: unknown) => void} */
function noteStatusLineLimits(input) {
  const limits = record(record(input).rate_limits), readAt = new Date().toISOString();
  for (const [name, window] of WINDOWS) {
    const { used_percentage: used, resets_at: resetsAt } = record(limits[name]);
    const usedPercent = num(used);
    const reset = isoOfSeconds(resetsAt);
    if (usedPercent === undefined || (reset !== null && reset <= readAt)) continue;
    noteLimit({
      agent: 'claude', provider: 'anthropic', ...window, usedPercent, resetsAt: reset,
      reached: false, source: 'statusLine', readAt,
    });
  }
}

// a transcript row of a 429 error names the limit that was reached, without a percentage (quotaLimits: not documented,
// seen in 2.1.347 and 2.1.351). A limit with no name here keeps Claude Code's own.
/** @type {(row: Record<string, unknown>) => void} */
function noteReachedLimit(row) {
  const quota = record(row.quotaLimits), name = str(quota.rateLimitType), readAt = str(row.timestamp);
  if (quota.status !== 'rejected' || !name || !readAt) return;
  noteLimit({
    agent: 'claude', provider: 'anthropic', ...(WINDOWS.get(name) ?? { id: name, windowMinutes: null }), usedPercent: null,
    resetsAt: isoOfSeconds(quota.resetsAt), reached: true, source: 'transcript', readAt,
  });
}

module.exports = { noteStatusLineLimits, noteReachedLimit };
