// Limits repository: the newest reading of each usage limit, one small file per agent, provider and limit in
// DATA_DIR/limits/. An agent's status line script can write them too, outside the server, so this file loads nothing but
// building blocks. Apart from the event log: a new reading never marks a session active.
'use strict';
/** @import { Limit, LimitSource } from './limit-types' */
const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { DATA_DIR } = require('../../building-blocks/config');
const { record, str, num } = require('../../building-blocks/json-guards');

const SAME_RESET_MS = 60000;
const directory = path.join(DATA_DIR, 'limits');
/** @type {LimitSource[]} */
const SOURCES = ['statusLine', 'transcript', 'rollout', 'headers', 'error', 'command'];

// always written the same way, so two times compare as text; null when it is not a time
/** @type {(value: unknown) => string | null} */
function isoTime(value) {
  const ms = Date.parse(str(value) ?? '');
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

// a reading with the known fields only (an account id or an email never gets to the disk), or null when it is not one
/** @type {(reading: unknown) => Limit | null} */
function limitIn(reading) {
  const fields = record(reading);
  const agent = str(fields.agent), provider = str(fields.provider), id = str(fields.id);
  const source = SOURCES.find(name => name === fields.source), readAt = isoTime(fields.readAt);
  if (!agent || !provider || !id || !source || !readAt) return null;
  const windowMinutes = num(fields.windowMinutes), usedPercent = num(fields.usedPercent);
  return {
    agent, provider, id,
    windowMinutes: windowMinutes !== undefined && Number.isFinite(windowMinutes) && windowMinutes > 0 ? windowMinutes : null,
    usedPercent: usedPercent !== undefined && Number.isFinite(usedPercent) && usedPercent >= 0 ? usedPercent : null,
    resetsAt: isoTime(fields.resetsAt),
    reached: fields.reached === true,
    source, readAt,
  };
}

/** @type {(limit: Limit) => string} */
const fileOf = ({ agent, provider, id }) =>
  path.join(directory, createHash('sha256').update(JSON.stringify([agent, provider, id])).digest('hex') + '.json');

/** @type {(file: string) => Limit | null} */
function readLimit(file) {
  try { return limitIn(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { return null; }
}

// whether a reading is of the window that resets then: an agent can work the reset time out again for each reading, a
// second off, or leave it out
/** @type {(resetsAt: string, limit: Limit) => boolean} */
const isSameWindow = (resetsAt, limit) => (limit.resetsAt
  ? Math.abs(Date.parse(limit.resetsAt) - Date.parse(resetsAt)) < SAME_RESET_MS
  : resetsAt > limit.readAt);

// A status line gives the last values its session got each time it runs, so the time of its reading is not the time of
// the values: a session that is idle for an hour gives those of an hour ago. Used only goes up in one window, so a lower
// value is an older one; and it cannot say that a reached limit is over.
/** @type {(limit: Limit) => boolean} */
const isOfUnknownAge = limit => limit.source === 'statusLine';
/** @type {(prior: Limit, limit: Limit) => boolean} */
const isLowerInSameWindow = (prior, limit) => prior.resetsAt !== null && isSameWindow(prior.resetsAt, limit)
  && limit.usedPercent !== null && limit.usedPercent < (prior.usedPercent ?? 0);

// a limit was reached a moment before a status line ran, and its transcript is read after it
/** @type {(prior: Limit, limit: Limit) => boolean} */
const isReachedBefore = (prior, limit) => limit.reached && !prior.reached && isOfUnknownAge(prior)
  && prior.resetsAt !== null && limit.resetsAt !== null && isSameWindow(prior.resetsAt, limit);

// A new reading of the same window keeps what only the prior one knew: a reached limit comes without a percentage.
/** @type {(prior: Limit | null, limit: Limit) => Limit} */
function withPrior(prior, limit) {
  if (!prior?.resetsAt || !isSameWindow(prior.resetsAt, limit)) return limit;
  return {
    ...limit, usedPercent: limit.usedPercent ?? prior.usedPercent, resetsAt: limit.resetsAt ?? prior.resetsAt,
    reached: limit.reached || (prior.reached && isOfUnknownAge(limit)),
  };
}

// keeps a reading, unless the one it has is as new or newer
/** @type {(reading: unknown) => void} */
function recordLimit(reading) {
  const limit = limitIn(reading);
  if (!limit) return;
  const file = fileOf(limit), prior = readLimit(file);
  if (prior && prior.readAt >= limit.readAt) {
    if (isReachedBefore(prior, limit)) save(file, { ...prior, reached: true });
    return;
  }
  if (prior && isOfUnknownAge(limit) && isLowerInSameWindow(prior, limit)) return;
  save(file, withPrior(prior, limit));
}

/** @type {(file: string, limit: Limit) => void} */
function save(file, limit) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(limit), { mode: 0o600 });
    fs.renameSync(temporary, file);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

// every limit, as it was last read
/** @type {() => Limit[]} */
function readLimits() {
  /** @type {string[]} */
  let names;
  try { names = fs.readdirSync(directory); } catch { return []; }
  return names.filter(name => name.endsWith('.json')).map(name => readLimit(path.join(directory, name))).filter(limit => limit !== null);
}

module.exports = { recordLimit, readLimits };
