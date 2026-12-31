// OpenCode's plugin hooks and bus events, as contract events. What maps, what passes through and what is dropped is
// in FIDELITY.md. No I/O here: `emit(eventName, sessionId, data, { native, parents, ts })` writes each event
// (capture/plugin.js passes the recorder), so tests feed it what OpenCode sends.
'use strict';
/** @import { Emit, EmitOptions, Fields, Limit, NativeEvent, ParentSession, ToolDefinition } from '../kit/agent-types' */
const { list, num, record, str } = require('../../building-blocks/json-guards');
const { availableSkillsOf } = require('../kit/listing-lines');
const { reachedLimit, endedLimit } = require('./limits');

const AGENT = 'opencode';
// bus events that say nothing about a session's work, or repeat what a hook already said
const DROPPED = new Set([
  'server.connected', 'server.instance.disposed', 'installation.updated', 'installation.update-available',
  'plugin.added', 'catalog.updated', 'integration.updated', 'reference.updated',
  'lsp.client.diagnostics', 'lsp.updated', 'file.watcher.updated', 'vcs.branch.updated',
  'tui.prompt.append', 'tui.command.execute', 'tui.toast.show', 'pty.created', 'pty.updated', 'pty.exited', 'pty.deleted',
  'message.part.delta', // streaming text: the finished text comes in experimental.text.complete
  'message.updated', 'message.removed', 'message.part.removed', // the parts and steps carry what the dashboard shows
  'session.status', 'session.diff', // repeats of the session and its file changes (a retry gives a usage limit: limits.js)
  'session.next.agent.switched', 'session.next.model.switched',
  'permission.updated', 'permission.asked', // the permission.ask hook records the ask
]);

/** @type {(parts: unknown) => string} */
const textOfParts = parts => list(parts).map(record)
  .filter(part => part.type === 'text' && !part.synthetic && typeof part.text === 'string')
  .map(part => part.text).join('\n').trim();

// The instruction files OpenCode put in a system prompt (AGENTS.md, CLAUDE.md, its config's instructions): each is a
// block "Instructions from: <path>", a new line, then the file's content (session/instruction.ts), followed by the
// next block or by the skills
// listing. Recorded one by one, so each keeps its own field limit and the Context view can list them.
const INSTRUCTIONS_FROM = 'Instructions from: ';
const AFTER_INSTRUCTIONS = /^(?:Instructions from: |Skills provide specialized instructions|<available_skills>)/;
/** @type {(system: string) => { path: string, content: string }[]} */
function instructionFilesOf(system) {
  /** @type {{ path: string, lines: string[] }[]} */
  const files = [];
  /** @type {{ path: string, lines: string[] } | null} */
  let current = null;
  for (const line of system.split(/\r?\n/)) {
    if (line.startsWith(INSTRUCTIONS_FROM)) {
      if (current) files.push(current);
      current = { path: line.slice(INSTRUCTIONS_FROM.length).trim(), lines: [] };
    } else if (current && AFTER_INSTRUCTIONS.test(line)) {
      files.push(current);
      current = null;
    } else if (current) current.lines.push(line);
  }
  if (current) files.push(current);
  return files.map(file => ({ path: file.path, content: file.lines.join('\n').trim() }));
}

// the skills OpenCode lists in a system prompt (<available_skills>, read by agents/kit/listing-lines.js)
const skillsOf = availableSkillsOf;

// the subagent types the task tool offers: its description lists "- <name>: <what it does>" lines
/** @type {(taskDescription: unknown) => { name: string, description: string }[]} */
function agentTypesOf(taskDescription) {
  return String(taskDescription || '').split(/\r?\n/)
    .flatMap(line => {
      const [, name, description] = /^- (?<name>[\w.-]+): (?<description>.+)$/.exec(line.trim()) || [];
      return name ? [{ name, description: description.trim() }] : [];
    });
}

// a long text in parts the log keeps whole (the recorder cuts any one field at OBSERVER_MAX_FIELD, 8000 by default)
const PROMPT_PART = 7000;
/** @type {(text: string) => string[]} */
const partsOf = text => Array.from({ length: Math.ceil(text.length / PROMPT_PART) }, (_, i) => text.slice(i * PROMPT_PART, (i + 1) * PROMPT_PART));

// a short, stable digest of a text, to record the system prompt only when it changes
/** @type {(text: string) => string} */
function digestOf(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return (hash >>> 0).toString(16) + ':' + text.length;
}

// the thinking level a prompt runs at: the model variant you picked (`high`, `max`, …), which OpenCode names on the
// chat.message input, on your message (`variant`, or its model's since the v2 messages) or on chat.params' message
/** @type {(holder: unknown) => string | null} */
const variantOf = holder => {
  const variant = record(holder).variant ?? record(record(holder).model).variant;
  return typeof variant === 'string' && variant ? variant : null;
};

// the name OpenCode gives a session until its title agent names it: "New session - <ISO time>" ("Child session - …" for
// a subagent's), as OpenCode's Session.isDefaultTitle tells it
const DEFAULT_TITLE = /^(?:New session - |Child session - )\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
/** @type {(info: Fields) => string | null} */
const ownTitleOf = info => (typeof info.title === 'string' && info.title.trim() && !DEFAULT_TITLE.test(info.title) ? info.title : null);

// a failed request as the log keeps it: without the response's headers, which can hold ids and secrets
/** @type {(properties: Fields) => Fields} */
function withoutHeaders(properties) {
  const error = record(properties.error), { responseHeaders: _headers, ...data } = record(error.data);
  return _headers === undefined ? properties : { ...properties, error: { ...error, data } };
}

// `databasePath`: where this OpenCode keeps its sessions (opencode.db), recorded so the Context view can read them;
// `noteLimit`: keeps a usage limit; `knownLimits`: those kept
/** @param {{ emit: Emit, onFirstSession?: () => void, noteLimit?: (limit: Limit) => void, knownLimits?: () => Limit[], databasePath?: string | null }} options */
function createOpencodeTranslator({ emit, onFirstSession = () => {}, noteLimit = () => {}, knownLimits = () => [], databasePath = null }) {
  /** @type {Map<unknown, { window: number | null, model: unknown, effort: string | null }>} */
  const windows = new Map();       // session id → { window, model, effort }, from chat.params
  /** @type {Map<unknown, string>} */
  const providers = new Map();     // session id → the provider of its latest call, from chat.params
  /** @type {Map<unknown, string>} */
  const systemPrompts = new Map(); // session id → the system prompt last sent (experimental.chat.system.transform)
  /** @type {Map<unknown, string>} */
  const recordedPrompts = new Map(); // session id → digest of the system prompt last recorded
  /** @type {Map<unknown, { tools: unknown[], ids: unknown[] }>} */
  const stepCalls = new Map();     // message id → { tools, ids }: the tool calls a step asked for
  /** @type {Map<unknown, string>} */
  const stepStarts = new Map();    // message id → when its step started (ISO)
  /** @type {Set<unknown>} */
  const seenParts = new Set();     // step-finish and failed tool parts already turned into events
  /** @type {Set<unknown>} */
  const answeredCalls = new Set(); // call ids whose result is recorded
  /** @type {Map<unknown, unknown>} */
  const taskCalls = new Map();     // session id → its latest task call id, which the next child session comes from
  /** @type {Map<unknown, string>} */
  const lastReplies = new Map();   // session id → the text the model wrote last
  /** @type {Set<unknown>} */
  const sessionsSeen = new Set();
  /** @type {Map<unknown, string>} */
  const titles = new Map();         // session id → the name last recorded (SessionTitle)
  /** @type {Map<string, ToolDefinition>} */
  const toolDefinitions = new Map(); // tool id → { name, description, schema }, as sent to the model (tool.definition)

  /** @type {(eventName: string, sessionId: unknown, data: Fields, options?: EmitOptions) => unknown} */
  const send = (eventName, sessionId, data, options = {}) => {
    if (!sessionId) return null;
    return emit(eventName, String(sessionId), data, options);
  };

  /** @type {(info: Fields, native: NativeEvent) => void} */
  function sessionCreated(info, native) {
    if (!info.id) return;
    if (!sessionsSeen.size) onFirstSession();
    sessionsSeen.add(info.id);
    const taskCall = str(taskCalls.get(info.parentID));
    /** @type {ParentSession[]} */
    const parents = info.parentID ? [{ agent: AGENT, session_id: String(info.parentID), ...(taskCall && { tool_call_id: taskCall }) }] : [];
    send('SessionStart', info.id, { source: 'startup', cwd: info.directory || null, title: info.title || null, opencode_version: info.version || null, opencode_db: databasePath }, { native, parents });
    sessionTitle(info, native);
  }

  // the name OpenCode gave the session: once it has one of its own, and again each time it changes (session.updated
  // comes on every change of the session, mostly with the same name)
  /** @type {(info: Fields, native: NativeEvent) => void} */
  function sessionTitle(info, native) {
    const title = ownTitleOf(info);
    if (!title || titles.get(info.id) === title) return;
    titles.set(info.id, title);
    send('SessionTitle', info.id, { title }, { native });
  }

  // a tool part as it changes: remember which step asked for the call, and record a failure no hook reports
  /** @type {(part: Fields, native: NativeEvent) => void} */
  function toolPart(part, native) {
    const callId = part.callID;
    if (part.messageID && callId) {
      const calls = stepCalls.get(part.messageID) || { tools: [], ids: [] };
      stepCalls.set(part.messageID, calls);
      if (!calls.ids.includes(callId)) { calls.tools.push(part.tool); calls.ids.push(callId); }
    }
    const state = record(part.state);
    if (state.status !== 'error' || answeredCalls.has(callId) || seenParts.has(part.id)) return;
    seenParts.add(part.id);
    answeredCalls.add(callId);
    send('PostToolUseFailure', part.sessionID, { tool_name: part.tool, tool_input: state.input || {}, tool_use_id: callId, error: state.error || 'failed' }, { native });
  }

  // a provider refused a request for a usage limit
  /** @type {(type: string, properties: Fields) => void} */
  function limitReached(type, properties) {
    const provider = providers.get(properties.sessionID), limit = provider && reachedLimit(type, properties, provider);
    if (limit) noteLimit(limit);
  }

  // a finished model call: its tokens, the window it ran in, and the tool calls it asked for
  /** @type {(part: Fields, native: NativeEvent) => void} */
  function stepFinish(part, native) {
    if (seenParts.has(part.id)) return;
    seenParts.add(part.id);
    const provider = providers.get(part.sessionID);
    // (asked each time: another OpenCode, or this one before a restart, can have run into the limit)
    if (provider && knownLimits().some(limit => limit.provider === provider && limit.reached)) noteLimit(endedLimit(provider));
    const tokens = record(part.tokens);
    const cache = record(tokens.cache);
    const known = windows.get(part.sessionID);
    const calls = stepCalls.get(part.messageID) || { tools: [], ids: [] };
    stepCalls.delete(part.messageID);
    /** @type {(value: unknown) => number} */
    const count = value => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
    send('ModelStep', part.sessionID, {
      model: known?.model || null,
      // (when its chat.params came: null for a call with no variant and no reasoningEffort, the model's default)
      ...(known && { effort: known.effort }),
      stop_reason: part.reason || null,
      subagent: false, // a subagent is a session of its own
      agent_id: null,
      msg_id: part.messageID || null,
      tools: calls.tools,
      tool_ids: calls.ids,
      tokens: {
        input: count(tokens.input), output: count(tokens.output) + count(tokens.reasoning),
        cache_read: count(cache.read), cache_write: count(cache.write),
        context: count(tokens.input) + count(cache.read) + count(cache.write),
      },
      model_context_window: known?.window || null,
      cost: Number.isFinite(part.cost) ? part.cost : null,
    }, { native, ts: stepStarts.get(part.messageID) || null });
    stepStarts.delete(part.messageID);
  }

  /** @type {(properties: Fields, native: NativeEvent) => void} */
  function partUpdated(properties, native) {
    const part = record(properties.part);
    if (part.type === 'tool') toolPart(part, native);
    else if (part.type === 'step-start' && part.messageID && !stepStarts.has(part.messageID)) stepStarts.set(part.messageID, new Date().toISOString());
    else if (part.type === 'step-finish') stepFinish(part, native);
    else if (part.type === 'reasoning') reasoningPart(part, native);
  }

  // a finished block of reasoning, as the model's thinking (once, when its end time is set)
  /** @type {(part: Fields, native: NativeEvent) => void} */
  function reasoningPart(part, native) {
    const text = typeof part.text === 'string' ? part.text.trim() : '';
    if (!text || !record(part.time).end || seenParts.has(part.id)) return;
    seenParts.add(part.id);
    send('ModelText', part.sessionID, { kind: 'thinking', text: text.length > 2000 ? text.slice(0, 2000) + '…' : text, msg_id: part.messageID || null, subagent: false, agent_id: null }, { native });
  }

  /** @type {(value: unknown) => unknown} */
  function busEvent(value) {
    const event = record(value), type = str(event.type), properties = record(event.properties), info = record(properties.info);
    if (type) limitReached(type, properties);
    if (!type || DROPPED.has(type)) return;
    const native = { event: type, data: type === 'session.error' ? withoutHeaders(properties) : properties };
    const sessionId = properties.sessionID || info.id || record(properties.part).sessionID;
    switch (type) {
      case 'session.created': return sessionCreated(info, native);
      case 'session.updated': return sessionTitle(info, native);
      case 'message.part.updated': return partUpdated(properties, native);
      case 'session.idle': return send('Stop', sessionId, { last_assistant_message: lastReplies.get(sessionId) || null }, { native });
      case 'session.error': {
        const error = record(properties.error);
        return send('StopFailure', sessionId, { error: record(error.data).message || error.name || 'error' }, { native });
      }
      case 'session.compacted': return send('PostCompact', sessionId, { trigger: 'auto' }, { native });
      case 'session.deleted': return send('SessionEnd', sessionId, { reason: 'deleted' }, { native });
      default: return sessionId ? send('AgentEvent', sessionId, { native_event: type }, { native }) : null;
    }
  }

  return {
    event: busEvent,

    // your prompt (a child session's comes from the task call that started it)
    /**
     * @param {Fields | undefined} input
     * @param {Fields | undefined} output
     */
    chatMessage(input, output) {
      const prompt = textOfParts(output?.parts);
      const effort = variantOf(input) || variantOf(output?.message);
      send('UserPromptSubmit', input?.sessionID, { prompt, model: record(input?.model).modelID || null, opencode_agent: input?.agent || null, ...(effort && { effort }) },
        { native: { event: 'chat.message', data: { input, output: { message: output?.message } } } });
    },

    // the model, window and thinking level of the call about to be made; its system prompt, recorded when it changes.
    // The title generator's call (agent "title") is OpenCode's own housekeeping and is left out.
    /**
     * @param {Fields | undefined} input
     * @param {Fields | undefined} output
     */
    chatParams(input, output) {
      if (!input?.sessionID || input.agent === 'title') return;
      const limit = num(record(record(input.model).limit).context), provider = str(record(input.model).providerID);
      if (provider) providers.set(input.sessionID, provider);
      const { reasoningEffort } = record(output?.options);
      const effort = variantOf(input.message) || (str(reasoningEffort) ?? null);
      windows.set(input.sessionID, { window: limit !== undefined && Number.isFinite(limit) && limit > 0 ? limit : null, model: record(input.model).id || null, effort: effort || null });
      const system = systemPrompts.get(input.sessionID);
      if (!system) return;
      const tools = [...toolDefinitions.values()];
      const digest = digestOf(system + '\u0000' + tools.map(tool => tool.name).join(','));
      if (recordedPrompts.get(input.sessionID) === digest) return;
      recordedPrompts.set(input.sessionID, digest);
      // the whole prompt in parts, and what the Context view lists from it: tools, skills, subagent types
      send('InstructionsLoaded', input.sessionID, {
        file_path: 'system prompt', system_prompt_parts: partsOf(system), system_prompt_chars: system.length, digest,
        tools, skills: skillsOf(system), agents: agentTypesOf(toolDefinitions.get('task')?.description),
      }, { native: { event: 'experimental.chat.system.transform', data: { parts: 1 } } });
      for (const file of instructionFilesOf(system)) {
        send('InstructionsLoaded', input.sessionID, { file_path: file.path, content: file.content, from: 'system prompt' },
          { native: { event: 'experimental.chat.system.transform', data: { instructions_from: file.path } } });
      }
    },

    // a tool as it is described to the model (its id, description and parameters)
    /**
     * @param {Fields | undefined} input
     * @param {Fields | undefined} output
     */
    toolDefinition(input, output) {
      if (!input?.toolID) return;
      // (OpenCode 1.17.8 hands over its own schema objects, not JSON Schema: only a JSON Schema is kept)
      const parameters = output?.parameters;
      const isJsonSchema = typeof record(parameters).type === 'string' || record(parameters).properties;
      toolDefinitions.set(String(input.toolID), { name: String(input.toolID), description: String(output?.description || ''), schema: isJsonSchema ? parameters : null });
    },

    /**
     * @param {Fields | undefined} input
     * @param {Fields | undefined} output
     */
    systemTransform(input, output) {
      if (input?.sessionID && Array.isArray(output?.system)) systemPrompts.set(input.sessionID, output.system.join('\n\n'));
    },

    /**
     * @param {Fields | undefined} input
     * @param {Fields | undefined} output
     */
    toolBefore(input, output) {
      if (input?.tool === 'task' && input.sessionID) taskCalls.set(input.sessionID, input.callID);
      send('PreToolUse', input?.sessionID, { tool_name: input?.tool, tool_input: output?.args ?? {}, tool_use_id: input?.callID || null },
        { native: { event: 'tool.execute.before', data: { input, output } } });
    },

    /**
     * @param {Fields | undefined} input
     * @param {Fields | undefined} output
     */
    toolAfter(input, output) {
      if (input?.callID) answeredCalls.add(input.callID);
      send('PostToolUse', input?.sessionID, {
        tool_name: input?.tool, tool_input: input?.args ?? {}, tool_use_id: input?.callID || null,
        tool_response: output?.output ?? null, title: output?.title || null,
        child_session_id: record(output?.metadata).sessionId || null, // a task call's subagent session
      }, { native: { event: 'tool.execute.after', data: { input, output } } });
    },

    /** @param {Fields | undefined} input */
    permissionAsk(input) {
      send('PermissionRequest', input?.sessionID, { tool_name: input?.type || null, tool_input: input?.metadata || {}, title: input?.title || null, tool_use_id: input?.callID || null },
        { native: { event: 'permission.ask', data: input } });
    },

    /**
     * @param {Fields | undefined} input
     * @param {Fields | undefined} output
     */
    textComplete(input, output) {
      const text = typeof output?.text === 'string' ? output.text.trim() : '';
      if (!text || !input?.sessionID) return;
      lastReplies.set(input.sessionID, text);
      send('ModelText', input.sessionID, { kind: 'text', text: text.length > 2000 ? text.slice(0, 2000) + '…' : text, msg_id: input.messageID || null, subagent: false, agent_id: null },
        { native: { event: 'experimental.text.complete', data: { input } } });
    },

    /** @param {Fields | undefined} input */
    compacting(input) {
      send('PreCompact', input?.sessionID, { trigger: 'auto' }, { native: { event: 'experimental.session.compacting', data: input } });
    },

    // commands OpenCode runs see the session they run in: a session they start (claude -p, codex exec) links to it
    /**
     * @param {Fields | undefined} input
     * @param {Fields | undefined} output
     */
    shellEnv(input, output) {
      if (!input?.sessionID || !output?.env) return;
      Object.assign(output.env, { OBSERVER_PARENT_AGENT: AGENT, OBSERVER_PARENT_SESSION: input.sessionID });
    },

    // OpenCode is closing: every session it ran ends
    dispose() {
      for (const sessionId of sessionsSeen) send('SessionEnd', sessionId, { reason: 'exit' });
      sessionsSeen.clear();
    },
  };
}

module.exports = { createOpencodeTranslator, instructionFilesOf, skillsOf, agentTypesOf, DROPPED };
