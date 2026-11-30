// pi's and omp's extension events, as contract events. What maps, what passes through and what is dropped is in
// FIDELITY.md. No I/O here: `emit(eventName, sessionId, data, { native, parents })` writes each event
// (capture/extension.js passes the recorder), so tests feed it what pi and omp send.
//
// Both load extensions that subscribe to events in the agent's own process (`api.on(name, (event, ctx) => …)`); the
// session comes from `ctx.sessionManager`. The model's replies come as they finish, so each becomes a ModelStep
// (tokens, tool calls) and its text ModelText events.
'use strict';
const path = require('path');

const TEXT_MAX = 2000;     // characters kept of one reply or thinking block (as the server keeps from transcripts)
const SUMMARY_MAX = 4000;  // characters kept of a tool's output or the last reply
const PROMPT_PART = 7000;  // characters per part of a recorded system prompt (the recorder cuts any field at 8000)
// the instruction files inside a system prompt: pi wraps each in <project_instructions path=…>, omp in <file path=…>
const INSTRUCTION_FILE = /<(?:project_instructions|file) path="(?<path>[^"]+)">/g;
// omp keeps a subagent started without a session file under /tmp/omp-task-*/ (no header names its parent)
const TASK_FILE = /[\\/]omp-task-[^\\/]+[\\/][^\\/]+\.jsonl$/;

const call = (object, method) => {
  try { return object && typeof object[method] === 'function' ? object[method]() : undefined; } catch { return undefined; }
};
const clip = (text, max) => (text.length > max ? text.slice(0, max) + '…' : text);
const count = value => (Number.isFinite(Number(value)) ? Number(value) : 0);
const modelName = model => (model && typeof model === 'object' ? [model.provider, model.id].filter(Boolean).join('/') : '');

// the plain text of a prompt, message or tool result: a string, { content }, or an array of content blocks
function textOf(value, max = SUMMARY_MAX) {
  if (typeof value === 'string') return clip(value, max);
  if (!value || typeof value !== 'object') return '';
  const content = Array.isArray(value) ? value : value.content ?? value.text;
  if (typeof content === 'string') return clip(content, max);
  if (!Array.isArray(content)) return '';
  const parts = content.map(block => (block?.type === 'text' ? String(block.text ?? '') : block?.type === 'image' ? '[image]' : ''));
  return clip(parts.filter(Boolean).join('\n'), max);
}

// "<time>_<id>.jsonl" → "<id>"
function idFromSessionFile(file) {
  const name = path.basename(String(file), '.jsonl');
  const cut = name.lastIndexOf('_');
  return cut >= 0 ? name.slice(cut + 1) : name;
}

// the system prompt as text: pi's before_agent_start has it as a string, omp's as a list of parts
function systemPromptOf(event, ctx) {
  let prompt = event?.systemPrompt;
  if (prompt == null && typeof ctx?.getSystemPrompt === 'function') prompt = ctx.getSystemPrompt();
  if (Array.isArray(prompt)) prompt = prompt.filter(part => typeof part === 'string').join('\n\n');
  return typeof prompt === 'string' ? prompt : '';
}

// a short, stable digest of a text, to record the system prompt only when it changes
function digestOf(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return (hash >>> 0).toString(16) + ':' + text.length;
}

// what an assistant message says about itself, without its content (that becomes ModelText events)
const messageSummary = message => ({
  role: message.role, model: message.model, provider: message.provider, stopReason: message.stopReason,
  responseId: message.responseId, usage: message.usage, errorMessage: message.errorMessage,
});

// `agent`: 'pi' or 'omp'; `env`: where a main session names itself for what it runs (OBSERVER_PARENT_*)
function createPiTranslator({ agent, emit, onSessionStart = () => {}, env = process.env }) {
  const isOmp = agent === 'omp';
  let rootSession = '';                 // omp: the first main session in this process, a subagent's fallback parent
  const toolInputs = new Map();         // tool call id → its input, until its result
  const lastReplies = new Map();        // session id → the main agent's last reply, for its Stop
  const promptDigests = new Map();      // session id → the digest of the system prompt last recorded
  const openTaskCalls = new Map();      // omp: session id → its task call still running, which a new subagent came from

  function sessionOf(ctx) {
    const id = call(ctx?.sessionManager, 'getSessionId');
    return id ? String(id) : `${agent}-pid-${process.pid}`;
  }

  // an omp subagent (its task tool runs them in this process, each in its own session): the session it was started
  // from, and its name. pi has no subagents (a pi header's parentSession is a /fork).
  function subagentOf(ctx) {
    if (!isOmp) return null;
    const header = call(ctx?.sessionManager, 'getHeader');
    const file = String(call(ctx?.sessionManager, 'getSessionFile') || '');
    const parentFile = typeof header?.parentSession === 'string' ? header.parentSession : '';
    if (!parentFile && !TASK_FILE.test(file)) return null;
    return { parent: parentFile ? idFromSessionFile(parentFile) : rootSession, name: file ? path.basename(file, '.jsonl') : '' };
  }

  // writes one contract event for the session in `ctx`; `native`: pi's own event as { event, data }
  function send(eventName, ctx, fields, native) {
    const sessionId = sessionOf(ctx);
    const cwd = typeof ctx?.cwd === 'string' && ctx.cwd ? ctx.cwd : process.cwd();
    const subagent = subagentOf(ctx);
    const taskCall = subagent?.parent && openTaskCalls.get(subagent.parent);
    const parents = subagent?.parent ? [taskCall ? { agent, session_id: subagent.parent, tool_call_id: taskCall } : { agent, session_id: subagent.parent }] : [];
    emit(eventName, sessionId, { cwd, ...fields }, { native, parents });
    return sessionId;
  }

  function sessionStart(event, ctx) {
    const subagent = subagentOf(ctx);
    const sessionId = sessionOf(ctx);
    if (!subagent) {
      if (isOmp && !rootSession) rootSession = sessionId;
      // what this session runs (claude, codex, another pi) names it as its parent
      env.OBSERVER_PARENT_AGENT = agent;
      env.OBSERVER_PARENT_SESSION = sessionId;
    }
    send('SessionStart', ctx, {
      source: event?.reason || 'startup',
      model: modelName(ctx?.model) || null,
      transcript_path: call(ctx?.sessionManager, 'getSessionFile') || null,
      agent_type: subagent?.name || null,
    }, { event: 'session_start', data: event });
    onSessionStart();
  }

  // The system prompt each turn is sent with, recorded when it changes. omp keeps only a digest of it in its session
  // file, so the Context view reads it from here; pi keeps it, but this marks when it changed. Instruction files
  // (AGENTS.md…) are inside it, and are named in `files`.
  function systemPrompt(event, ctx) {
    const text = systemPromptOf(event, ctx);
    if (!text) return;
    const sessionId = sessionOf(ctx);
    const digest = digestOf(text);
    if (promptDigests.get(sessionId) === digest) return;
    promptDigests.set(sessionId, digest);
    const files = [...new Set([...text.matchAll(INSTRUCTION_FILE)].map(match => match.groups.path))];
    const parts = [];
    for (let start = 0; start < text.length; start += PROMPT_PART) parts.push(text.slice(start, start + PROMPT_PART));
    send('InstructionsLoaded', ctx, {
      file_path: 'system prompt', files, digest, system_prompt_chars: text.length, system_prompt_parts: parts,
    }, { event: 'before_agent_start', data: { systemPrompt: `${text.length} chars` } });
  }

  function prompt(event, ctx) {
    if (event?.reason === 'revive') return; // omp waking a parked subagent: no new prompt
    systemPrompt(event, ctx);
    const { systemPrompt: _system, ...rest } = event || {};
    send('UserPromptSubmit', ctx, { prompt: textOf(event?.prompt ?? event?.message) }, { event: 'before_agent_start', data: rest });
  }

  function toolStart(event, ctx) {
    const input = event?.args ?? event?.input ?? {};
    if (event?.toolCallId) toolInputs.set(event.toolCallId, input);
    if (isOmp && event?.toolName === 'task' && event?.toolCallId) openTaskCalls.set(sessionOf(ctx), event.toolCallId);
    send('PreToolUse', ctx, {
      tool_name: String(event?.toolName || '?'), tool_input: input, tool_use_id: event?.toolCallId || null,
      parent_tool_use_id: event?.parentToolCallId || null,
    }, { event: 'tool_execution_start', data: event });
  }

  // every finished call ends here, including one blocked, refused or with bad arguments
  function toolEnd(event, ctx) {
    const id = event?.toolCallId || null;
    const input = (id && toolInputs.get(id)) || event?.args || {};
    if (id) toolInputs.delete(id);
    if (id && openTaskCalls.get(sessionOf(ctx)) === id) openTaskCalls.delete(sessionOf(ctx));
    const text = textOf(event?.result);
    const base = { tool_name: String(event?.toolName || '?'), tool_input: input, tool_use_id: id, duration_ms: event?.durationMs ?? null };
    const native = { event: 'tool_execution_end', data: event };
    if (event?.isError) send('PostToolUseFailure', ctx, { ...base, error: text || 'failed' }, native);
    else send('PostToolUse', ctx, { ...base, tool_response: text }, native);
  }

  // a finished assistant message: one model request
  function messageEnd(event, ctx) {
    const message = event?.message;
    if (message?.role !== 'assistant') return; // user and tool result messages: the prompt and tool events say it
    const blocks = Array.isArray(message.content) ? message.content : [];
    const calls = blocks.filter(block => block?.type === 'toolCall' || block?.type === 'tool_use');
    const usage = message.usage || {};
    const tokens = { input: count(usage.input), output: count(usage.output), cache_read: count(usage.cacheRead), cache_write: count(usage.cacheWrite) };
    tokens.context = tokens.input + tokens.cache_read + tokens.cache_write;
    const msgId = message.responseId || `${sessionOf(ctx)}:${message.timestamp || Date.now()}`;
    const native = { event: 'message_end', data: messageSummary(message) };
    const sessionId = send('ModelStep', ctx, {
      model: message.model || modelName(ctx?.model) || null, provider: message.provider || null,
      stop_reason: message.stopReason || null, subagent: false, agent_id: null, msg_id: msgId,
      tools: calls.map(block => String(block.name || '?')), tool_ids: calls.map(block => block.id || null),
      tokens, model_context_window: count(ctx?.model?.contextWindow) || null, cost: count(usage.cost?.total) || null,
      error: message.errorMessage || null,
    }, native);
    for (const block of blocks) {
      const raw = block?.type === 'text' ? block.text : block?.type === 'thinking' ? block.thinking : null;
      const text = raw ? String(raw).trim() : '';
      if (text) send('ModelText', ctx, { kind: block.type, text: clip(text, TEXT_MAX), msg_id: msgId, subagent: false, agent_id: null }, native);
    }
    const reply = textOf(message);
    if (reply) lastReplies.set(sessionId, reply);
  }

  function stop(ctx, fields, native) {
    const sessionId = sessionOf(ctx);
    send('Stop', ctx, { last_assistant_message: lastReplies.get(sessionId) || null, ...fields }, native);
    lastReplies.delete(sessionId);
  }

  // the extension events, by the name the agent sends them under
  return {
    session_start: sessionStart,
    before_agent_start: prompt,
    tool_execution_start: toolStart,
    tool_execution_end: toolEnd,
    message_end: messageEnd,
    // the turn is over: pi's agent_settled (agent_end may still retry or continue); omp's session_stop for the main
    // session, and agent_end without willContinue for a subagent (omp sends it no session_stop)
    agent_settled: (event, ctx) => stop(ctx, { aborted: !!event?.aborted }, { event: 'agent_settled', data: event }),
    session_stop: (event, ctx) => stop(ctx, {}, { event: 'session_stop', data: event }),
    agent_end: (event, ctx) => {
      if (subagentOf(ctx) && !event?.willContinue) stop(ctx, {}, { event: 'agent_end', data: { willContinue: event?.willContinue } });
    },
    session_before_compact: (event, ctx) => send('PreCompact', ctx, { trigger: event?.reason || null }, { event: 'session_before_compact', data: event }),
    session_compact: (event, ctx) => send('PostCompact', ctx, { trigger: event?.reason || null, tokens_before: event?.compactionEntry?.tokensBefore ?? null },
      { event: 'session_compact', data: { reason: event?.reason, tokensBefore: event?.compactionEntry?.tokensBefore } }),
    // no contract event for a model switch: kept as it came, with the new model, which the server takes
    model_select: (event, ctx) => send('AgentEvent', ctx, { native_event: 'model_select', to_model: modelName(event?.model) || null, from_model: modelName(event?.previousModel) || null },
      { event: 'model_select', data: { model: modelName(event?.model), previousModel: modelName(event?.previousModel) } }),
    session_shutdown: (event, ctx) => send('SessionEnd', ctx, { reason: event?.reason || 'exit' }, { event: 'session_shutdown', data: event }),
  };
}

module.exports = { createPiTranslator, textOf, idFromSessionFile };
