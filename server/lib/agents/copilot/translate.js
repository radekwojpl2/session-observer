// Copilot CLI's hook events, as contract events (docs/events.md). No I/O: scripts/hook.js gives it what a hook command
// got, and writes what it returns. The fields are Copilot's own, in camelCase (sessionId, toolName, toolArgs, …).
// What has a real equivalent is mapped; the rest goes through as AgentEvent. What is left out is in FIDELITY.md.
'use strict';
/** @import { Fields, TranslateHook } from '../kit/agent-types' */
const os = require('os');
const path = require('path');
const { num, record, str } = require('../../building-blocks/json-guards');

/** @type {(env: NodeJS.ProcessEnv) => string} */
const copilotHome = env => env.COPILOT_HOME || path.join(os.homedir(), '.copilot');

// the session an event belongs to. A hook that runs inside a subagent has the subagent's id as its sessionId too, and
// the session's as parentAgentId; the events about a subagent (subagentStart) have the session's own.
/** @type {(payload: Fields) => string | undefined} */
const sessionOf = ({ sessionId, agentId, parentAgentId }) =>
  (str(agentId) && agentId === sessionId && str(parentAgentId)) || str(sessionId);

// a call's arguments: an object, or its JSON as text. Any other text is a patch: in `input`, where patches are read
/** @type {(args: unknown) => unknown} */
function toolInput(args) {
  if (typeof args !== 'string') return args ?? {};
  try { return JSON.parse(args); } catch { return { input: args }; }
}

/** @type {(payload: Fields) => Fields} */
const callOf = ({ toolName, toolArgs, toolCallId }) =>
  ({ tool_name: str(toolName) || '?', tool_input: toolInput(toolArgs), tool_use_id: str(toolCallId) || null });

// Copilot's event → the contract event's name, and its own fields
/** @type {Record<string, [name: string, fields: (payload: Fields, env: NodeJS.ProcessEnv) => Fields]>} */
const MAPPED = {
  // (its session file is not in the payload until the turn ends: it is where Copilot keeps it)
  sessionStart: ['SessionStart', ({ sessionId, source }, env) => ({
    source: source === 'new' ? 'startup' : str(source) || null,
    transcript_path: path.join(copilotHome(env), 'session-state', str(sessionId) || '', 'events.jsonl'),
  })],
  sessionEnd: ['SessionEnd', ({ reason }) => ({ reason: str(reason) || null })],
  userPromptSubmitted: ['UserPromptSubmit', ({ prompt }) => ({ prompt: str(prompt) || '' })],
  preToolUse: ['PreToolUse', callOf],
  postToolUse: ['PostToolUse', payload => ({ ...callOf(payload), tool_response: record(payload.toolResult).textResultForLlm ?? payload.toolResult ?? null })],
  postToolUseFailure: ['PostToolUseFailure', payload => ({ ...callOf(payload), error: payload.error ?? null })],
  subagentStart: ['SubagentStart', () => ({})],
  subagentStop: ['SubagentStop', ({ response }) => ({ last_assistant_message: str(response) || null })],
  preCompact: ['PreCompact', ({ trigger }) => ({ trigger: str(trigger) || null })],
  agentStop: ['Stop', payload => ({ stop_hook_active: payload.stop_hook_active === true })],
  notification: ['Notification', ({ message, notification_type: type }) => ({ message: str(message) || null, notification_type: str(type) || null })],
};
// of a subagent these are its own, not the session's: its prompt is not yours, and its end does not end your turn
const OF_MAIN_AGENT_ONLY = new Set(['sessionStart', 'sessionEnd', 'userPromptSubmitted', 'agentStop']);

/** @type {TranslateHook} */
function translateHook(nativeEvent, payload, env) {
  const sessionId = sessionOf(payload);
  if (!sessionId) return null;
  const agentId = str(payload.agentId), at = num(payload.timestamp);
  const mapped = agentId && OF_MAIN_AGENT_ONLY.has(nativeEvent) ? undefined : MAPPED[nativeEvent];
  // (a subagent event of a version that sends no agentId has no one to be about)
  const isMapped = mapped && (agentId || !mapped[0].startsWith('Subagent'));
  const [event, fields] = isMapped ? [mapped[0], mapped[1](payload, env)] : ['AgentEvent', { native_event: nativeEvent }];
  /** @type {Fields} */
  const data = { session_id: sessionId, hook_event_name: event, cwd: str(payload.cwd) || null, ...fields };
  if (str(payload.transcriptPath)) data.transcript_path = payload.transcriptPath;
  if (agentId) { data.agent_id = agentId; data.agent_type = str(payload.agentType) || str(payload.agentName) || null; }
  return { event, data, native: { event: nativeEvent, data: payload }, ts: isTime(at) ? new Date(at).toISOString() : null };
}

/**
 * @param {number | undefined} at
 * @returns {at is number}
 */
const isTime = at => at !== undefined && at > 0 && at < 8.64e15;

module.exports = { translateHook, copilotHome };
