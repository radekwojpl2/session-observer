// Where Copilot CLI keeps its sessions ($COPILOT_HOME/session-state/<session id>/), and what a hook has to look up there:
// its payload does not name the session of a subagent's subagent, nor the server of an MCP tool.
'use strict';
/** @import { Fields, Session } from '../kit/agent-types' */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { list, record, str } = require('../../building-blocks/json-guards');
const { setAgentTitle } = require('../kit/sessions');

const EVENTS_FILE = 'events.jsonl';
const TAIL_BYTES = 1024 * 1024; // how much of a file's end a hook reads
const RECENT_SESSIONS_MAX = 10;

/** @type {(env: NodeJS.ProcessEnv) => string} */
const copilotHome = env => env.COPILOT_HOME || path.join(os.homedir(), '.copilot');
/** @type {(env: NodeJS.ProcessEnv) => string} */
const sessionsFolder = env => path.join(copilotHome(env), 'session-state');
/** @type {(env: NodeJS.ProcessEnv, sessionId: string) => string} */
const eventsFile = (env, sessionId) => path.join(sessionsFolder(env), sessionId, EVENTS_FILE);

/** @type {(file: string) => string} */
function endOf(file) {
  let descriptor;
  try {
    descriptor = fs.openSync(file, 'r');
    const { size } = fs.fstatSync(descriptor), buffer = Buffer.alloc(Math.min(size, TAIL_BYTES));
    return buffer.toString('utf8', 0, fs.readSync(descriptor, buffer, 0, buffer.length, size - buffer.length));
  } catch { return ''; } finally { if (descriptor !== undefined) fs.closeSync(descriptor); }
}

/** @type {(file: string) => number} */
function writtenAt(file) {
  try { return fs.statSync(file).mtimeMs; } catch { return 0; }
}

// the session an agent works in: itself, when it is a session. A subagent has no folder; its id is in the file of the
// session that runs it, which is one of those written last. Not found: the id as it is.
/** @type {(env: NodeJS.ProcessEnv, agentId: string) => string} */
function sessionOfAgent(env, agentId) {
  const folder = sessionsFolder(env);
  if (fs.existsSync(path.join(folder, agentId))) return agentId;
  /** @type {string[]} */
  let ids = [];
  try { ids = fs.readdirSync(folder); } catch { return agentId; }
  const recent = ids.map(id => ({ id, at: writtenAt(eventsFile(env, id)) })).filter(({ at }) => at > 0).sort((a, b) => b.at - a.at).slice(0, RECENT_SESSIONS_MAX);
  return recent.find(({ id }) => endOf(eventsFile(env, id)).includes(`"agentId":"${agentId}"`))?.id ?? agentId;
}

// what the session file says of a call: its request in the model's answer, which Copilot writes before it runs the call
/** @type {(env: NodeJS.ProcessEnv, sessionId: string, callId: string) => Fields | null} */
function callInFile(env, sessionId, callId) {
  for (const line of endOf(eventsFile(env, sessionId)).split('\n').reverse()) {
    if (!line.includes(callId) || !line.includes('"toolRequests"')) continue;
    try {
      const call = list(record(record(JSON.parse(line)).data).toolRequests).map(record).find(request => request.toolCallId === callId);
      if (call) return call;
    } catch { /* a line cut by the start of the part that was read */ }
  }
  return null;
}

// ---- the name Copilot gives a session: `name` in workspace.yaml, beside its session file

// a YAML value on one line: plain, or in quotes
/** @type {(value: string) => string} */
function yamlText(value) {
  const text = value.trim();
  if (/^'.*'$/.test(text)) return text.slice(1, -1).replaceAll("''", "'");
  if (/^".*"$/.test(text)) try { return str(JSON.parse(text)) ?? ''; } catch { return ''; }
  return text;
}

// a longer name can be a block (`name: |-`): its first line counts
/** @type {(yaml: string) => string} */
function nameIn(yaml) {
  const { value = '', next = '' } = /^name:[ \t]*(?<value>[^\r\n]*)(?:\r?\n[ \t]+(?<next>[^\r\n]*))?/m.exec(yaml)?.groups ?? {};
  return /^[|>][+-]?\d?$/.test(value.trim()) ? next.trim() : yamlText(value);
}

/** @type {(session: Session) => void} */
function readCopilotSessionName(session) {
  if (!session.transcript_path) return;
  let yaml;
  try { yaml = fs.readFileSync(path.join(path.dirname(session.transcript_path), 'workspace.yaml'), 'utf8'); } catch { return; }
  setAgentTitle(session, nameIn(yaml));
}

module.exports = { copilotHome, eventsFile, sessionOfAgent, callInFile, nameIn, readCopilotSessionName };
