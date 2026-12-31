// The limits of Codex on request: `codex app-server` answers account/rateLimits/read over stdio, with Codex's own login
// (developers.openai.com/codex/app-server). It gives the fields of the session file in other names.
'use strict';
/** @import { Fields } from '../kit/agent-types' */
const { isRecord, record, str } = require('../../building-blocks/json-guards');
const { LimitsReadError, limitsReader, runProgram } = require('../kit/read-limits');
const { codexLimits } = require('./limits');

const READ_ID = 2;
const REQUESTS = [
  { id: 1, method: 'initialize', params: { clientInfo: { name: 'session-observer', version: '1' } } },
  { method: 'initialized' },
  { id: READ_ID, method: 'account/rateLimits/read' },
].map(request => JSON.stringify(request) + '\n').join('');

// the answer to the read among the whole lines printed so far
/** @type {(output: string) => Fields | null} */
function answerIn(output) {
  for (const line of output.split('\n').slice(0, -1)) {
    try {
      const message = record(JSON.parse(line));
      if (message.id === READ_ID) return message;
    } catch { /* not a message */ }
  }
  return null;
}

/** @type {(snapshot: Fields) => Fields} */
function asInSessionFile(snapshot) {
  /** @type {(value: unknown) => Fields | null} */
  const window = value => (isRecord(value) ? { used_percent: value.usedPercent, window_minutes: value.windowDurationMins, resets_at: value.resetsAt } : null);
  const spend = record(snapshot.individualLimit);
  return {
    limit_id: snapshot.limitId, limit_name: snapshot.limitName, primary: window(snapshot.primary), secondary: window(snapshot.secondary),
    individual_limit: { remaining_percent: spend.remainingPercent, resets_at: spend.resetsAt }, rate_limit_reached_type: snapshot.rateLimitReachedType,
  };
}

const codexLimitsReader = limitsReader({
  kind: 'program',
  target: 'codex app-server',
  async read() {
    const answer = answerIn(await runProgram('codex', ['app-server'], { input: REQUESTS, isDone: output => answerIn(output) !== null }));
    const failure = str(record(answer?.error).message);
    if (failure) throw new LimitsReadError(/authentication required|not logged in/i.test(failure) ? 'notLoggedIn' : 'failed', failure);
    const result = record(answer?.result), byId = Object.values(record(result.rateLimitsByLimitId)), readAt = new Date().toISOString();
    return (byId.length ? byId : [result.rateLimits]).flatMap(snapshot => codexLimits(asInSessionFile(record(snapshot)), 'command', readAt));
  },
});

module.exports = { codexLimitsReader };
