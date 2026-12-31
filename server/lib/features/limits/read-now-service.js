// Read now: asks an agent for its limits when the user clicks, and only for an agent the user turned it on for. There
// is no timer. What fails changes no saved reading.
'use strict';
/** @import { LimitsReader, LimitsReadFailure, ReadNow } from './limit-types' */
const { AGENT_IDS, agentServer } = require('../../agents/registry');
const { isRecord, str } = require('../../building-blocks/json-guards');
const { recordLimit } = require('./limits-repository');
const { readNowSetting, saveReadNowSetting } = require('./read-now-repository');

const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

/** @type {(agent: string) => LimitsReader | null} */
const readerOf = agent => (AGENT_IDS.includes(agent) ? agentServer(agent)?.limitsReader ?? null : null);

// what the page shows of it, or null for an agent that has no way to ask
/** @type {(agent: string) => ReadNow | null} */
function readNowOf(agent) {
  const reader = readerOf(agent);
  return reader && { ...readNowSetting(agent), kind: reader.kind, target: reader.target, keyVariableExample: reader.keyVariableExample ?? '' };
}

// → why the setting was not saved, or null
/** @type {(body: unknown) => string | null} */
function changeReadNow(body) {
  const agent = isRecord(body) ? str(body.agent) : undefined;
  if (!isRecord(body) || !agent || !readerOf(agent)) return 'agent is one that can be read';
  const before = readNowSetting(agent), on = body.on ?? before.on, keyVariable = body.keyVariable ?? before.keyVariable;
  if (typeof on !== 'boolean') return 'on is true or false';
  if (typeof keyVariable !== 'string' || (keyVariable && !VARIABLE_NAME.test(keyVariable))) return 'keyVariable is the name of an environment variable';
  saveReadNowSetting(agent, { on, keyVariable });
  return null;
}

/** @type {Map<string, Promise<LimitsReadFailure | null>>} */
const running = new Map(); // agent → its read: a second click waits for the same one

/** @type {(agent: string) => Promise<LimitsReadFailure | null>} */
async function read(agent) {
  const reader = readerOf(agent), { on, keyVariable } = readNowSetting(agent);
  if (!reader || !on) return { kind: 'off', message: '' };
  const { limits, failure } = await reader.read(keyVariable);
  limits.forEach(recordLimit);
  return failure;
}

// → why there are no new values, or null
/** @type {(agent: string) => Promise<LimitsReadFailure | null>} */
function readNow(agent) {
  const current = running.get(agent) ?? read(agent).finally(() => running.delete(agent));
  running.set(agent, current);
  return current;
}

module.exports = { changeReadNow, readNow, readNowOf };
