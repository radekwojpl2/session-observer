// Copilot CLI's hook events, as contract events (docs/events.md): scripts/hook.js gives it what a hook command got, and
// writes what it returns. It reads Copilot's session files only for what a payload does not say (session-files.js). The fields are Copilot's own, in camelCase (sessionId, toolName, toolArgs, …).
// What has a real equivalent is mapped; the rest goes through as AgentEvent. What is left out is in FIDELITY.md.
'use strict';
/** @import { Fields, TranslateHook } from '../kit/agent-types' */
const { num, record, str } = require('../../building-blocks/json-guards');
const { toolInputOf, toolNameOf } = require('./calls');
const { callInFile, eventsFile, sessionOfAgent } = require('./session-files');

// the session an event belongs to. A hook that runs inside a subagent has the subagent's id as its sessionId too, and
// the one that started it as parentAgentId: the session, or another subagent. The events about a subagent (subagentStart)
// have the session's own, or an id that is nobody's when a subagent started it.
/** @type {(payload: Fields, env: NodeJS.ProcessEnv) => string | undefined} */
function sessionOf({ sessionId, agentId, parentAgentId }, env) {
  const parent = str(agentId) && str(parentAgentId);
  return parent ? sessionOfAgent(env, parent) : str(sessionId);
}

// (only a tool of an MCP server has a "-" in its name: <server>-<tool>)
/** @type {(payload: Fields, env: NodeJS.ProcessEnv, sessionId: string) => Fields} */
function callOf({ toolName, toolArgs, toolCallId }, env, sessionId) {
  const name = str(toolName), id = str(toolCallId);
  const inFile = name?.includes('-') && id ? callInFile(env, sessionId, id) : null;
  return { tool_name: toolNameOf(name, inFile), tool_input: toolInputOf(name, toolArgs), tool_use_id: id || null };
}

// Copilot's event → the contract event's name, and its own fields
/** @type {Record<string, [name: string, fields: (payload: Fields, env: NodeJS.ProcessEnv, sessionId: string) => Fields]>} */
const MAPPED = {
  // (its session file is not in the payload until the turn ends: it is where Copilot keeps it)
  sessionStart: ['SessionStart', ({ source }, env, sessionId) => ({
    source: source === 'new' ? 'startup' : str(source) || null,
    transcript_path: eventsFile(env, sessionId),
  })],
  sessionEnd: ['SessionEnd', ({ reason }) => ({ reason: str(reason) || null })],
  userPromptSubmitted: ['UserPromptSubmit', ({ prompt }) => ({ prompt: str(prompt) || '' })],
  preToolUse: ['PreToolUse', callOf],
  postToolUse: ['PostToolUse', (payload, env, sessionId) => ({ ...callOf(payload, env, sessionId), tool_response: record(payload.toolResult).textResultForLlm ?? payload.toolResult ?? null })],
  postToolUseFailure: ['PostToolUseFailure', (payload, env, sessionId) => ({ ...callOf(payload, env, sessionId), error: payload.error ?? null })],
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
  const sessionId = sessionOf(payload, env);
  if (!sessionId) return null;
  const agentId = str(payload.agentId), at = num(payload.timestamp);
  const mapped = agentId && OF_MAIN_AGENT_ONLY.has(nativeEvent) ? undefined : MAPPED[nativeEvent];
  // (a subagent event of a version that sends no agentId has no one to be about)
  const isMapped = mapped && (agentId || !mapped[0].startsWith('Subagent'));
  const [event, fields] = isMapped ? [mapped[0], mapped[1](payload, env, sessionId)] : ['AgentEvent', { native_event: nativeEvent }];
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

module.exports = { translateHook };
