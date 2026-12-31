// The usage limits of the account Codex uses, from the token_count rows of its session file (the "rollout"): Codex
// writes one after each model request. Any field can be null, and all are with an API key. The format is not
// documented: codex-rs/protocol/src/protocol.rs, RateLimitSnapshot.
'use strict';
/** @import { Fields, Limit } from '../kit/agent-types' */
const { num, record, str } = require('../../building-blocks/json-guards');
const { isoOfSeconds, noteLimit, windowName } = require('../kit/limits');

/** @type {Map<string, Limit>} */
const unsaved = new Map(); // limit id → its newest reading in the rows read since the last save

// a limit beside the account's main one has a name ("GPT-5-Codex-Spark"), which keeps the two apart
/** @type {(id: string, limits: Fields) => string} */
const idOf = (id, limits) => (str(limits.limit_name) ? `${id}:${str(limits.limit_name)}` : id);

// the limits of one report (a rollout row's, or app-server's in the same names). Codex says why it stopped, not at
// which limit: that is the fullest one.
/** @type {(limits: Fields, source: Limit['source'], readAt: string) => Limit[]} */
function codexLimits(limits, source, readAt) {
  const base = { agent: 'codex', provider: 'openai', reached: false, source, readAt };
  /** @type {Limit[]} */
  const found = [];
  for (const name of ['primary', 'secondary']) {
    const window = record(limits[name]), usedPercent = num(window.used_percent), minutes = num(window.window_minutes) ?? null;
    if (usedPercent === undefined) continue;
    found.push({ ...base, id: idOf(windowName(minutes) ?? name, limits), windowMinutes: minutes, usedPercent, resetsAt: isoOfSeconds(window.resets_at) });
  }
  const spend = record(limits.individual_limit), remaining = num(spend.remaining_percent);
  if (remaining !== undefined) {
    found.push({ ...base, id: idOf('spend', limits), windowMinutes: null, usedPercent: 100 - remaining, resetsAt: isoOfSeconds(spend.resets_at) });
  }
  if (limits.rate_limit_reached_type && found.length) {
    found.reduce((fullest, limit) => ((limit.usedPercent ?? 0) > (fullest.usedPercent ?? 0) ? limit : fullest)).reached = true;
  }
  return found;
}

// one row of the rollout. Its limits are saved once the whole file was read (saveCodexLimits): a long session has
// hundreds of these rows, and only the last ones say something about now.
/** @type {(line: unknown) => void} */
function readCodexLimits(line) {
  const row = record(line), payload = record(row.payload), readAt = str(row.timestamp);
  if (row.type !== 'event_msg' || payload.type !== 'token_count' || !readAt) return;
  for (const limit of codexLimits(record(payload.rate_limits), 'rollout', readAt)) unsaved.set(limit.id, limit);
}

function saveCodexLimits() {
  for (const limit of unsaved.values()) noteLimit(limit);
  unsaved.clear();
}

module.exports = { codexLimits, readCodexLimits, saveCodexLimits };
