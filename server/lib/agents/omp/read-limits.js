// The limits of omp on request: `omp usage --json --redact` gives those of all its accounts, with omp's own logins
// (checked with 19.3.0). The accounts' ids and names stay out: a second account of a provider is only "2".
'use strict';
/** @import { Fields, Limit } from '../kit/agent-types' */
const { list, num, record, str } = require('../../building-blocks/json-guards');
const { isoOfSeconds, windowName } = require('../kit/limits');
const { LimitsReadError, limitsReader, runProgram } = require('../kit/read-limits');

/** @type {Record<string, string>} */
const PROVIDERS = { 'openai-codex': 'openai' }; // as the response headers name it (pi/limits.js)

/** @type {(amount: Fields) => number | null} */
function usedPercentOf(amount) {
  const remaining = num(amount.remainingFraction), used = num(amount.usedFraction) ?? (remaining === undefined ? undefined : 1 - remaining);
  return used === undefined ? null : Math.round(used * 10000) / 100;
}

/** @type {(value: unknown, provider: string, account: number, readAt: string) => Limit[]} */
function limitOf(value, provider, account, readAt) {
  const limit = record(value), window = record(limit.window), scope = record(limit.scope), amount = record(limit.amount);
  const usedPercent = usedPercentOf(amount), reached = limit.status === 'exhausted';
  if (usedPercent === null && !reached) return []; // an amount with no limit to compare it with
  const ms = num(window.durationMs), windowMinutes = ms ? ms / 60000 : null, resetsAt = num(window.resetsAt);
  const id = windowName(windowMinutes) ?? str(window.id) ?? 'usage';
  const only = scope.shared === true ? undefined : str(scope.modelId) ?? str(scope.tier); // for one model or kind of model
  return [{
    agent: 'omp', provider, id: [id, only, account > 1 ? String(account) : undefined].filter(Boolean).join(':'), windowMinutes, usedPercent,
    resetsAt: resetsAt === undefined ? null : isoOfSeconds(resetsAt / 1000), reached, source: 'command', readAt,
  }];
}

const ompLimitsReader = limitsReader({
  kind: 'program',
  target: 'omp usage --json --redact',
  async read() {
    const output = await runProgram('omp', ['usage', '--json', '--redact']);
    let answer;
    try { answer = record(JSON.parse(output)); } catch { throw new LimitsReadError('failed', 'omp gave no JSON'); }
    const reports = list(answer.reports).map(record), readAt = new Date().toISOString();
    if (!reports.length && !list(answer.accountsWithoutUsage).length) throw new LimitsReadError('notLoggedIn');
    /** @type {Map<string, number>} */
    const accounts = new Map(); // provider → its accounts so far
    return reports.flatMap(report => {
      const name = str(report.provider) ?? 'unknown', provider = PROVIDERS[name] ?? name, account = (accounts.get(provider) ?? 0) + 1;
      accounts.set(provider, account);
      return list(report.limits).flatMap(limit => limitOf(limit, provider, account, readAt));
    });
  },
});

module.exports = { ompLimitsReader };
