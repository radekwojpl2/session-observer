// pi's and omp's extension events, as contract events. What maps, what passes through and what is dropped is in
// FIDELITY.md. No I/O here: `emit(eventName, sessionId, data, { native, parents })` writes each event
// (capture/extension.js passes the recorder), so tests feed it what pi and omp send.
//
// Both load extensions that subscribe to events in the agent's own process (`api.on(name, (event, ctx) => …)`); the
// session comes from `ctx.sessionManager`. The model's replies come as they finish, so each becomes a ModelStep
// (tokens, tool calls) and its text ModelText events.
'use strict';
/**
 * @import { Fields, NativeEvent, ParentSession } from '../kit/agent-types'
 * @import { ActiveTool, PiHandlers, PiTranslatorOptions } from './translate-types'
 */
const path = require('path');
const { list, record, str } = require('../../building-blocks/json-guards');
const { responseLimits } = require('./limits');

const TEXT_MAX = 2000;     // characters kept of one reply or thinking block (as the server keeps from transcripts)
const SUMMARY_MAX = 4000;  // characters kept of a tool's output or the last reply
const PROMPT_PART = 7000;  // characters per part of a recorded system prompt (the recorder cuts any field at 8000)
// the instruction files inside a system prompt: pi wraps each in <project_instructions path=…>, omp in <file path=…>
const INSTRUCTION_FILE = /<(?:project_instructions|file) path="(?<path>[^"]+)">/g;
// omp keeps a subagent started without a session file under /tmp/omp-task-*/ (no header names its parent)
const TASK_FILE = /[\\/]omp-task-[^\\/]+[\\/][^\\/]+\.jsonl$/;
// the subagents an omp task call started, by name: its result says "Spawned agent `<name>`" (omp 19.3, where the call
// returns at once and a wait call waits), its input names them in tasks[].name (earlier versions)
const SPAWNED = /Spawned agent `(?<name>[^`]+)`/g;
/** @type {(input: unknown, resultText?: string) => unknown[]} */
const taskNamesOf = (input, resultText) => [
  ...list(record(input).tasks).map(task => record(task).name).filter(Boolean),
  ...[...String(resultText || '').matchAll(SPAWNED)].map(([, name]) => name),
];

/** @type {(object: unknown, method: string) => unknown} */
const call = (object, method) => {
  const holder = /** @type {Fields | null | undefined} */ (object); // (an object or a function of the agent's)
  try { return holder && typeof holder[method] === 'function' ? holder[method]() : undefined; } catch { return undefined; }
};
/** @type {(text: string, max: number) => string} */
const clip = (text, max) => (text.length > max ? text.slice(0, max) + '…' : text);
/** @type {(value: unknown) => number} */
const count = value => (Number.isFinite(Number(value)) ? Number(value) : 0);
// a number the agent reported, 0 included, or null when it reported none
/** @type {(value: unknown) => number | null} */
const reported = value => (typeof value === 'number' && Number.isFinite(value) ? value : null);
// "provider/id", or '' when there is none yet (pi names its model "unknown" until one is picked)
/** @type {(model: unknown) => string} */
function modelName(model) {
  const { id, provider } = record(model);
  return id && id !== 'unknown' ? [provider, id].filter(Boolean).join('/') : '';
}

// the plain text of a prompt, message or tool result: a string, { content }, or an array of content blocks
/** @type {(value: unknown, max?: number) => string} */
function textOf(value, max = SUMMARY_MAX) {
  if (typeof value === 'string') return clip(value, max);
  if (!value || typeof value !== 'object') return '';
  const content = Array.isArray(value) ? value : record(value).content ?? record(value).text;
  if (typeof content === 'string') return clip(content, max);
  if (!Array.isArray(content)) return '';
  const parts = content.map(record).map(block => (block.type === 'text' ? String(block.text ?? '') : block.type === 'image' ? '[image]' : ''));
  return clip(parts.filter(Boolean).join('\n'), max);
}

// The session that started this process (OpenCode, another pi or omp, by OBSERVER_PARENT_*), as the environment named
// it before a session here named itself there: read once per environment, by the first translator that sees it.
/** @type {WeakMap<object, ParentSession | null>} */
const startedFrom = new WeakMap();
/** @type {(env: NodeJS.ProcessEnv) => ParentSession | null} */
function inheritedParentOf(env) {
  if (!startedFrom.has(env)) {
    const agent = env.OBSERVER_PARENT_AGENT, sessionId = env.OBSERVER_PARENT_SESSION;
    startedFrom.set(env, agent && sessionId ? { agent: String(agent), session_id: String(sessionId) } : null);
  }
  return startedFrom.get(env) ?? null;
}

// "<time>_<id>.jsonl" → "<id>"
/** @type {(file: unknown) => string} */
function idFromSessionFile(file) {
  const name = path.basename(String(file), '.jsonl');
  const cut = name.lastIndexOf('_');
  return cut >= 0 ? name.slice(cut + 1) : name;
}

// the system prompt as text: pi's before_agent_start has it as a string, omp's as a list of parts
/** @type {(event: Fields, ctx: Fields) => string} */
function systemPromptOf(event, ctx) {
  let prompt = event?.systemPrompt;
  if (prompt == null && typeof ctx?.getSystemPrompt === 'function') prompt = ctx.getSystemPrompt();
  if (Array.isArray(prompt)) prompt = prompt.filter(part => typeof part === 'string').join('\n\n');
  return typeof prompt === 'string' ? prompt : '';
}

// a short, stable digest of a text, to record the system prompt only when it changes
/** @type {(text: string) => string} */
function digestOf(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return (hash >>> 0).toString(16) + ':' + text.length;
}

// a tool's parameters as JSON Schema. pi gives a plain object; omp an arktype type, a function JSON would drop, which
// converts itself (toJsonSchema). null when there is none or it can't be written as JSON.
/** @type {(parameters: unknown) => unknown} */
function jsonSchemaOf(parameters) {
  if (parameters == null) return null;
  /** @type {unknown} */
  let schema = parameters;
  if (typeof /** @type {Fields} */ (parameters).toJsonSchema === 'function') schema = call(parameters, 'toJsonSchema'); // (undefined when it fails)
  try { return JSON.parse(JSON.stringify(schema)) ?? null; } catch { return null; }
}

// the tools the model is given, as the agent's extension API lists them: [{ name, description, schema, mcp_server }].
// getAllTools() has every registered tool; getActiveTools() names the ones sent to the model. null: no such API.
/** @type {(api: unknown) => ActiveTool[] | null} */
function activeToolsOf(api) {
  const all = call(api, 'getAllTools');
  if (!Array.isArray(all)) return null;
  const active = call(api, 'getActiveTools');
  const names = Array.isArray(active) ? new Set(active) : null;
  return all.map(record).filter(tool => tool.name && (!names || names.has(tool.name))).map(tool => ({
    name: String(tool.name), description: String(tool.description || ''), schema: jsonSchemaOf(tool.parameters),
    mcp_server: str(tool.mcpServerName) || null, // omp names the MCP server a tool fronts
  }));
}

// the MCP servers: pi lists those its extensions registered (getMcpServers), omp names each MCP tool's server.
// [{ name, tools }]; null when the agent says nothing about MCP
/** @type {(api: unknown, tools: ActiveTool[] | null) => { name: string, tools: string[] }[] | null} */
function mcpServersOf(api, tools) {
  /** @type {Map<string, string[]>} */
  const byName = new Map();
  const registered = call(api, 'getMcpServers');
  for (const server of list(registered).map(record)) if (server.name) byName.set(String(server.name), []);
  for (const tool of tools || []) if (tool.mcp_server) byName.set(tool.mcp_server, [...(byName.get(tool.mcp_server) || []), tool.name]);
  if (!byName.size) return Array.isArray(registered) || tools ? [] : null;
  return [...byName].map(([name, names]) => ({ name, tools: names }));
}

// the skills pi offers this turn (before_agent_start's systemPromptOptions): [{ name, description, location }], or
// null when the event doesn't say (omp lists them only in the prompt, which the Context view reads)
/** @type {(event: Fields) => { name: string, description: string, location: unknown }[] | null} */
function skillsOf(event) {
  const skills = record(event.systemPromptOptions).skills;
  if (!Array.isArray(skills)) return null;
  return skills.map(record).filter(skill => skill.name).map(skill => ({ name: String(skill.name), description: String(skill.description || ''), location: skill.filePath || null }));
}

// what an assistant message says about itself, without its content (that becomes ModelText events)
/** @type {(message: Fields) => Fields} */
const messageSummary = message => ({
  role: message.role, model: message.model, provider: message.provider, stopReason: message.stopReason,
  responseId: message.responseId, usage: message.usage, errorMessage: message.errorMessage,
});

// `agent`: 'pi' or 'omp'; `api`: the extension API to ask (its tools, thinking level, MCP servers) when an event comes
// without one. Each handler takes the API of the session it came from as a third argument (omp gives a subagent's
// session its own), while one translator keeps the state its sessions share (the task call that started a subagent);
// `env`: where a main session names itself for what it runs (OBSERVER_PARENT_*); `noteLimit`: keeps a usage limit
/** @type {(options: PiTranslatorOptions) => PiHandlers} */
function createPiTranslator({ agent, emit, api = null, onSessionStart = () => {}, noteLimit = () => {}, env = process.env }) {
  const isOmp = agent === 'omp';
  const inherited = inheritedParentOf(env); // what started this process: each main session's parent
  let rootSession = '';                 // omp: the latest main session in this process, a subagent's fallback parent
  /** @type {Map<string, unknown>} */
  const toolInputs = new Map();         // tool call id → its input, until its result
  /** @type {Map<string, string>} */
  const lastReplies = new Map();        // session id → the main agent's last reply, for its Stop
  /** @type {Map<string, string>} */
  const promptDigests = new Map();      // session id → the digest of the system prompt last recorded
  let currentApi = api;                 // the API of the session the event being handled came from
  /** @type {Map<string, string>} */
  const openTaskCalls = new Map();      // omp: session id → its task call still running, which a new subagent came from
  /** @type {Map<string, string>} */
  const taskCallByName = new Map();     // omp: "<session id>/<subagent name>" → the task call that started it
  /** @type {Map<string, string>} */
  const sessionByFile = new Map();      // omp: a session's file → its id, from its session_start

  // the session a file belongs to: as its session_start named it (an omp subagent's file is named after its task, not
  // its id), else as a main session's file name says
  /** @type {(file: string) => string} */
  const sessionOfFile = file => sessionByFile.get(path.resolve(file)) || idFromSessionFile(file);

  // the thinking level the agent runs at now ('off', 'low', 'high', …), or undefined when it can't say
  function effortNow() {
    const level = call(currentApi, 'getThinkingLevel');
    return typeof level === 'string' && level ? level : undefined;
  }
  /** @type {(fields: Fields) => Fields} */
  const withEffort = fields => { const effort = effortNow(); return effort ? { ...fields, effort } : fields; };

  /** @type {(ctx: Fields) => string} */
  function sessionOf(ctx) {
    const id = call(ctx?.sessionManager, 'getSessionId');
    return id ? String(id) : `${agent}-pid-${process.pid}`;
  }

  // an omp subagent (its task tool runs them in this process, each in its own session): the session it was started
  // from, and its name. Its file sits in a folder named after its parent's file (<parent>/<name>.jsonl), or under
  // /tmp/omp-task-*/ when it has none. A header's parentSession alone is no subagent: omp also sets it on a /fork, a
  // branch, or a session continued in a new file. pi has no subagents.
  /** @type {(ctx: Fields) => { parent: string, name: string } | null} */
  function subagentOf(ctx) {
    if (!isOmp) return null;
    const file = String(call(ctx?.sessionManager, 'getSessionFile') || '');
    if (!file) return null;
    const name = path.basename(file, '.jsonl');
    if (TASK_FILE.test(file)) return { parent: rootSession, name };
    const parentFile = str(record(call(ctx?.sessionManager, 'getHeader')).parentSession) ?? '';
    const folder = path.basename(path.dirname(file));
    return parentFile && folder === path.basename(parentFile, '.jsonl') ? { parent: sessionOfFile(parentFile), name } : null;
  }

  // writes one contract event for the session in `ctx`; `native`: pi's own event as { event, data }
  /** @type {(eventName: string, ctx: Fields, fields: Fields, native: NativeEvent) => string} */
  function send(eventName, ctx, fields, native) {
    const sessionId = sessionOf(ctx);
    const cwd = typeof ctx?.cwd === 'string' && ctx.cwd ? ctx.cwd : process.cwd();
    const subagent = subagentOf(ctx);
    const taskCall = subagent?.parent && (taskCallByName.get(`${subagent.parent}/${subagent.name}`) || openTaskCalls.get(subagent.parent));
    /** @type {ParentSession[]} */
    const parents = subagent?.parent ? [taskCall ? { agent, session_id: subagent.parent, tool_call_id: taskCall } : { agent, session_id: subagent.parent }]
      : inherited ? [inherited] : [];
    emit(eventName, sessionId, { cwd, ...fields }, { native, parents });
    return sessionId;
  }

  /** @type {(event: Fields, ctx: Fields) => void} */
  function sessionStart(event, ctx) {
    const subagent = subagentOf(ctx);
    const sessionId = sessionOf(ctx);
    const file = call(ctx?.sessionManager, 'getSessionFile');
    if (file) sessionByFile.set(path.resolve(String(file)), sessionId); // a subagent it starts names this file as its parent
    if (!subagent) {
      if (isOmp) rootSession = sessionId; // a new main session (/new, /resume) takes over
      // what this session runs (claude, codex, another pi) names it as its parent; the session that started this
      // process was read before (inherited), so it stays this session's parent
      env.OBSERVER_PARENT_AGENT = agent;
      env.OBSERVER_PARENT_SESSION = sessionId;
    }
    send('SessionStart', ctx, {
      source: event?.reason || 'startup',
      model: modelName(ctx?.model) || null,
      transcript_path: file || null,
      agent_type: subagent?.name || null,
    }, { event: 'session_start', data: event });
    onSessionStart();
  }

  // The system prompt each turn is sent with, and the tools, skills and MCP servers given with it, recorded when any
  // of them changes. omp keeps only a digest of the prompt and the tools' names in its session file, so the Context
  // view reads them from here; pi keeps them, but this marks when they changed. Instruction files (AGENTS.md…) are
  // inside the prompt, and are named in `files`.
  /** @type {(event: Fields, ctx: Fields) => void} */
  function systemPrompt(event, ctx) {
    const text = systemPromptOf(event, ctx);
    if (!text) return;
    const sessionId = sessionOf(ctx);
    const tools = activeToolsOf(currentApi);
    const skills = skillsOf(event);
    const mcp = mcpServersOf(currentApi, tools);
    const digest = digestOf(text + JSON.stringify([tools?.map(tool => tool.name), skills?.map(skill => skill.name), mcp?.map(server => server.name)]));
    if (promptDigests.get(sessionId) === digest) return;
    promptDigests.set(sessionId, digest);
    const files = [...new Set([...text.matchAll(INSTRUCTION_FILE)].map(([, file]) => file))];
    /** @type {string[]} */
    const parts = [];
    for (let start = 0; start < text.length; start += PROMPT_PART) parts.push(text.slice(start, start + PROMPT_PART));
    send('InstructionsLoaded', ctx, {
      file_path: 'system prompt', files, digest, system_prompt_chars: text.length, system_prompt_parts: parts,
      ...(tools && { tools }), ...(skills && { skills }), ...(mcp && { mcp_servers: mcp }),
    }, { event: 'before_agent_start', data: { systemPrompt: `${text.length} chars` } });
  }

  /** @type {(event: Fields, ctx: Fields) => void} */
  function prompt(event, ctx) {
    if (event?.reason === 'revive') return; // omp waking a parked subagent: no new prompt
    systemPrompt(event, ctx);
    const { systemPrompt: _system, ...rest } = event || {};
    const { systemPromptOptions: _options, ...withoutOptions } = rest;
    // an omp subagent's level is set after its prompt: asked here, the API still answers the level it had before (omp's
    // default, whatever its parent runs at), so its model steps alone say the level it runs at
    const fields = { prompt: textOf(event?.prompt ?? event?.message) };
    send('UserPromptSubmit', ctx, subagentOf(ctx) ? fields : withEffort(fields), { event: 'before_agent_start', data: withoutOptions });
  }

  /** @type {(event: Fields, ctx: Fields) => void} */
  function toolStart(event, ctx) {
    const input = event?.args ?? event?.input ?? {};
    const id = str(event?.toolCallId);
    if (id) toolInputs.set(id, input);
    if (isOmp && event?.toolName === 'task' && id) {
      openTaskCalls.set(sessionOf(ctx), id);
      for (const name of taskNamesOf(input)) taskCallByName.set(`${sessionOf(ctx)}/${name}`, id);
    }
    send('PreToolUse', ctx, {
      tool_name: String(event?.toolName || '?'), tool_input: input, tool_use_id: event?.toolCallId || null,
      parent_tool_use_id: event?.parentToolCallId || null,
    }, { event: 'tool_execution_start', data: event });
  }

  // every finished call ends here, including one blocked, refused or with bad arguments
  /** @type {(event: Fields, ctx: Fields) => void} */
  function toolEnd(event, ctx) {
    const id = str(event?.toolCallId) || null;
    const input = (id && toolInputs.get(id)) || event?.args || {};
    if (id) toolInputs.delete(id);
    if (id && openTaskCalls.get(sessionOf(ctx)) === id) openTaskCalls.delete(sessionOf(ctx));
    const text = textOf(event?.result);
    if (isOmp && id && event?.toolName === 'task') for (const name of taskNamesOf(null, text)) taskCallByName.set(`${sessionOf(ctx)}/${name}`, id);
    const base = { tool_name: String(event?.toolName || '?'), tool_input: input, tool_use_id: id, duration_ms: event?.durationMs ?? null };
    const native = { event: 'tool_execution_end', data: event };
    if (event?.isError) send('PostToolUseFailure', ctx, { ...base, error: text || 'failed' }, native);
    else send('PostToolUse', ctx, { ...base, tool_response: text }, native);
  }

  // a finished assistant message: one model request
  /** @type {(event: Fields, ctx: Fields) => void} */
  function messageEnd(event, ctx) {
    const message = record(event?.message);
    if (message.role !== 'assistant') return; // user and tool result messages: the prompt and tool events say it
    const blocks = list(message.content).map(record);
    const calls = blocks.filter(block => block.type === 'toolCall' || block.type === 'tool_use');
    const usage = record(message.usage);
    const counted = { input: count(usage.input), output: count(usage.output), cache_read: count(usage.cacheRead), cache_write: count(usage.cacheWrite) };
    const tokens = { ...counted, context: counted.input + counted.cache_read + counted.cache_write };
    const msgId = message.responseId || `${sessionOf(ctx)}:${message.timestamp || Date.now()}`;
    const native = { event: 'message_end', data: messageSummary(message) };
    const sessionId = send('ModelStep', ctx, withEffort({
      model: message.model || modelName(ctx?.model) || null, provider: message.provider || null,
      stop_reason: message.stopReason || null, subagent: false, agent_id: null, msg_id: msgId,
      tools: calls.map(block => String(block.name || '?')), tool_ids: calls.map(block => block.id || null),
      tokens, model_context_window: count(record(ctx?.model).contextWindow) || null, cost: reported(record(usage.cost).total),
      error: message.errorMessage || null,
    }), native);
    for (const block of blocks) {
      const raw = block.type === 'text' ? block.text : block.type === 'thinking' ? block.thinking : null;
      const text = raw ? String(raw).trim() : '';
      if (text) send('ModelText', ctx, { kind: block.type, text: clip(text, TEXT_MAX), msg_id: msgId, subagent: false, agent_id: null }, native);
    }
    const reply = textOf(message);
    if (reply) lastReplies.set(sessionId, reply);
  }

  /** @type {(ctx: Fields, fields: Fields, native: NativeEvent) => void} */
  function stop(ctx, fields, native) {
    const sessionId = sessionOf(ctx);
    send('Stop', ctx, { last_assistant_message: lastReplies.get(sessionId) || null, ...fields }, native);
    lastReplies.delete(sessionId);
  }

  // the extension events, by the name the agent sends them under
  /** @type {Record<string, (event: Fields, ctx: Fields) => unknown>} */
  const handlers = {
    session_start: sessionStart,
    before_agent_start: prompt,
    tool_execution_start: toolStart,
    tool_execution_end: toolEnd,
    message_end: messageEnd,
    // each response of a provider: its usage limits only. No event: its headers never go to the log
    after_provider_response: event => { for (const limit of responseLimits(agent, event)) noteLimit(limit); },
    // the turn is over: pi's agent_settled (agent_end may still retry or continue); omp's session_stop for the main
    // session, and agent_end without willContinue for a subagent (omp sends it no session_stop)
    agent_settled: (event, ctx) => stop(ctx, { aborted: !!event?.aborted }, { event: 'agent_settled', data: event }),
    session_stop: (event, ctx) => stop(ctx, {}, { event: 'session_stop', data: event }),
    agent_end: (event, ctx) => {
      if (subagentOf(ctx) && !event?.willContinue) stop(ctx, {}, { event: 'agent_end', data: { willContinue: event?.willContinue } });
    },
    session_before_compact: (event, ctx) => send('PreCompact', ctx, { trigger: event?.reason || null }, { event: 'session_before_compact', data: event }),
    session_compact: (event, ctx) => send('PostCompact', ctx, { trigger: event?.reason || null, tokens_before: record(event?.compactionEntry).tokensBefore ?? null },
      { event: 'session_compact', data: { reason: event?.reason, tokensBefore: record(event?.compactionEntry).tokensBefore } }),
    // no contract event for a thinking level switch (pi): kept as it came, with the level, which the server takes
    thinking_level_select: (event, ctx) => send('AgentEvent', ctx, { native_event: 'thinking_level_select', ...(event?.level ? { effort: String(event.level) } : {}) },
      { event: 'thinking_level_select', data: { level: event?.level, previousLevel: event?.previousLevel } }),
    // no contract event for a model switch: kept as it came, with the new model, which the server takes
    model_select: (event, ctx) => send('AgentEvent', ctx, { native_event: 'model_select', to_model: modelName(event?.model) || null, from_model: modelName(event?.previousModel) || null },
      { event: 'model_select', data: { model: modelName(event?.model), previousModel: modelName(event?.previousModel) } }),
    session_shutdown: (event, ctx) => send('SessionEnd', ctx, { reason: event?.reason || 'exit' }, { event: 'session_shutdown', data: event }),
  };
  // each handler takes (event, ctx, api): the API is asked for what the event doesn't carry
  return Object.fromEntries(Object.entries(handlers).map(([name, handle]) => [name, (/** @type {unknown} */ event, /** @type {unknown} */ ctx, /** @type {unknown} */ eventApi) => {
    currentApi = eventApi || api;
    return handle(record(event), record(ctx));
  }]));
}

module.exports = { createPiTranslator, textOf, idFromSessionFile };
