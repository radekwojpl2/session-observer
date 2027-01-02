#!/usr/bin/env node
// session-observer hook: receives any Claude Code, Codex or Copilot CLI hook event on stdin and
// appends it as one JSON line to the local event log. Never blocks the agent:
// it runs as an async hook, always exits 0, and swallows every error.
// Usage: hook.js <EventName> [--agent <id>]   (no --agent: Claude Code)
'use strict';
/**
 * @import { HookScript } from '../server/lib/agents/kit/agent-types'
 * @import { ParentSession } from '../server/lib/building-blocks/event-types'
 * @import { AgentProcess } from '../server/lib/building-blocks/process-types'
 * @import { Environment, ParentSource } from '../server/lib/building-blocks/recorder-types'
 */
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const net = require('net');

const DATA_DIR = process.env.OBSERVER_DATA_DIR || path.join(os.homedir(), '.claude', 'session-observer');
const SESSION_LOG_DIR = path.join(DATA_DIR, 'sessions');
const PORT = Number(process.env.OBSERVER_PORT || 4777);
const DEFAULT_AGENT = 'claude';
// which agent sent the event: each agent's hook commands pass --agent <id>, Claude Code's pass nothing. Only an agent the
// registry knows counts (loaded here, not at the top: a missing or broken module must not make the hook fail).
/** @type {(args: string[]) => string} */
function agentFromArguments(args) {
  const flag = args.indexOf('--agent');
  const named = flag >= 0 ? args[flag + 1] : null;
  try {
    const { isKnownAgent } = require('../server/lib/agents/registry');
    return named && isKnownAgent(named) ? named : DEFAULT_AGENT;
  } catch { return DEFAULT_AGENT; }
}

// loaded when needed, not at the top: a missing or broken module must not make the hook fail
const recorderModule = () => require('../server/lib/building-blocks/event-recorder');
/** @type {() => AgentProcess} */
function agentProcess() {
  try {
    const { agentProcess: findAgentProcess } = require('../server/lib/building-blocks/agent-window');
    return findAgentProcess();
  } catch (error) { return { missing: `failed: ${error && /** @type {Error} */ (error).message}` }; }
}

// where each agent puts its session id in the commands it runs (its manifest's parentEnv)
/** @type {() => ParentSource[]} */
function parentSources() {
  const { AGENT_IDS, agentById } = require('../server/lib/agents/registry');
  return AGENT_IDS.map(id => ({ agent: id, ...agentById(id)?.parentEnv })).filter(source => source.session);
}

// the agent sessions this one was started from, as its environment shows (see event-recorder.js)
/** @type {(ownId: string, env?: Environment) => ParentSession[]} */
function parentSessions(ownId, env = process.env) {
  return recorderModule().parentsFromEnvironment(ownId, env, null, parentSources());
}

// Appends one event to its session's log and returns it. Hook commands call it with the agent's payload; an agent's
// in-process plugin calls it with an event it translated. `extraParents`: sessions known to have started this one.
// owner-only: the log holds prompts, file contents and command output (mode applies when created; no-op on Windows)
// one file per session, in the folder of the UTC day it was last active (moved there by its first event of the day)
// `ts`: when it happened, when not now (a model step placed where its request began); `agentProcess`: the agent's
// process, { pid, started }, or { missing: why it was not found }
/** @type {HookScript['recordEvent']} */
function recordEvent(payload, eventName, agent, extraParents = [], native = null, ts = null, agentProcess = null) {
  const recorder = recorderModule().createRecorder({ agent: agent || DEFAULT_AGENT, logDir: SESSION_LOG_DIR, parentSources: parentSources() });
  const { pid = null, started = null, missing = null } = agentProcess || {};
  return recorder.record(eventName, payload, { parents: extraParents, native, ts, pid, pidStarted: started, pidMissing: missing });
}

/** @type {(port: number) => Promise<boolean>} */
function isPortInUse(port) {
  return new Promise(resolve => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    socket.setTimeout(300);
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('timeout', () => { socket.destroy(); resolve(false); });
    socket.once('error', () => resolve(false));
  });
}

// starts the dashboard server in the background unless it already runs (or autostart is off). `node`: the Node to
// run it with: this process's own, unless an in-process plugin runs on another runtime (Bun) and passes 'node'
/** @type {(node?: string) => Promise<void>} */
async function ensureServer(node = process.execPath) {
  if (process.env.OBSERVER_AUTOSTART === '0') return;
  if (await isPortInUse(PORT)) return;
  const serverScript = path.join(__dirname, '..', 'server', 'server.js');
  const child = spawn(node, [serverScript], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: { ...process.env, OBSERVER_PORT: String(PORT), OBSERVER_DATA_DIR: DATA_DIR },
  });
  child.on('error', () => {}); // no Node there: no dashboard, but never a crash
  child.unref();
}

async function readStdin() {
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  return input;
}

async function main() {
  const input = await readStdin();
  /** @type {unknown} */
  let payload;
  try { payload = JSON.parse(input); } catch { payload = { raw: input }; }

  if (payload === null) return; // nothing to record

  const { record, str } = require('../server/lib/building-blocks/json-guards');
  const fields = record(payload);
  const { hookTranslator, hookRunner } = require('../server/lib/agents/registry');
  const agentId = agentFromArguments(process.argv.slice(2));
  // an agent can also run the hooks of another one's settings (Copilot CLI reads .claude/settings.json): its own hooks
  // record the session, so these would show it a second time
  const runner = hookRunner(process.env);
  if (runner && runner !== agentId) return;
  const translate = hookTranslator(agentId);
  const translated = translate ? translate(process.argv[2] || 'Unknown', fields, process.env) : null;
  if (translate && !translated) return;
  const eventName = translated?.event || str(fields.hook_event_name) || process.argv[2] || 'Unknown';
  // once a session: the agent's process, for the dashboard's Focus button (under a second on Windows; the hook runs
  // async). Meanwhile the agent goes on, and the hooks of its next events may write first: the event keeps the time it
  // came, and the server puts it in its place. The server starts first, so the lookup does not hold it up.
  const isStart = eventName === 'SessionStart';
  const ts = translated?.ts || (isStart ? new Date().toISOString() : null);
  if (isStart) await ensureServer();
  const agent = isStart ? agentProcess() : null;
  recordEvent(translated?.data || fields, eventName, agentId, [], translated?.native || null, ts, agent);
}

if (require.main === module) main().catch(() => {}).finally(() => process.exit(0));

module.exports = { parentSessions, recordEvent, ensureServer };
