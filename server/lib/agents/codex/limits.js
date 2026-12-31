// The usage limits of the account Codex uses, from the token_count rows of its session file (the "rollout"): Codex
// writes one after each model request. Any field can be null, and all are with an API key. The format is not
// documented: codex-rs/protocol/src/protocol.rs, RateLimitSnapshot.
'use strict';
/** @import { Fields, Limit } from '../kit/agent-types' */
const { isRecord, num, record, str } = require('../../building-blocks/json-guards');
const { isoOfSeconds, knownLimits, noteLimit, windowName } = require('../kit/limits');

const MAIN_LIMIT = 'codex';
/** @type {Map<string, Limit>} */
const unsaved = new Map(); // limit id → its newest reading in the rows read since the last save
/** @type {{ readAt: string, isReached: boolean } | null} */
let lastWithoutWindows = null; // the newest of those rows, when it has no percentages: it still says whether Codex works

// a limit beside the account's main one has a name ("GPT-5-Codex-Spark") or only an id, which keeps the two apart
/** @type {(id: string, limits: Fields) => string} */
function idOf(id, limits) {
  const limitId = str(limits.limit_id), name = str(limits.limit_name) ?? (limitId === MAIN_LIMIT ? undefined : limitId);
  return name ? `${id}:${name}` : id;
}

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
  if (!isRecord(payload.rate_limits)) return;
  const limits = codexLimits(payload.rate_limits, 'rollout', readAt);
  lastWithoutWindows = limits.length ? null : { readAt, isReached: Boolean(payload.rate_limits.rate_limit_reached_type) };
  for (const limit of limits) {
    // a field that is null here does not remove what the row before knew
    const knownReset = unsaved.get(limit.id)?.resetsAt ?? null;
    unsaved.set(limit.id, { ...limit, resetsAt: limit.resetsAt ?? (knownReset && knownReset > readAt ? knownReset : null) });
  }
}

// a row with no percentages: Codex stopped, which is at the fullest limit known, or it works again
/** @type {(row: { readAt: string, isReached: boolean }) => void} */
function noteWithoutWindows({ readAt, isReached }) {
  const current = knownLimits('codex').filter(limit => limit.resetsAt === null || limit.resetsAt > readAt);
  const changed = isReached ? current.sort((a, b) => (b.usedPercent ?? 0) - (a.usedPercent ?? 0)).slice(0, 1) : current.filter(limit => limit.reached);
  for (const limit of changed) noteLimit({ ...limit, reached: isReached, source: 'rollout', readAt });
}

function saveCodexLimits() {
  for (const limit of unsaved.values()) noteLimit(limit);
  unsaved.clear();
  if (lastWithoutWindows) noteWithoutWindows(lastWithoutWindows);
  lastWithoutWindows = null;
}

module.exports = { codexLimits, readCodexLimits, saveCodexLimits };
