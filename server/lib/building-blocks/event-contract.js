// The event contract: every event the log holds, the fields the server and the dashboard read from it, and which
// agents send it. The one source for docs/events.md (written by scripts/events-doc.js), the event categories and
// the tests. An agent's own events are translated into these; anything else it sends is kept, never fatal.
'use strict';
/** @import { EventSpec, FieldSpec, FieldValues, LoggedEvent } from './event-types' */
const { isRecord, str } = require('./json-guards');

// bumped when a field or event is renamed or removed (adding one is free); stored on each event as `v`
const CONTRACT_VERSION = 1;

// a field: its type ('string' | 'number' | 'boolean' | 'object' | 'array' | 'any'), whether every event of its kind
// has it, and what it holds
/**
 * @template {keyof FieldValues} Type
 * @template {boolean} [Required=false]
 * @param {Type} type
 * @param {string} about
 * @param {Required} [required]
 */
const field = (type, about, required = /** @type {Required} */ (false)) => ({ type, required, about });

// a thinking level as the agents send it (a name, or Claude Code's `{ level }`) → its name, or null
/** @type {(effort: unknown) => string | null} */
const effortLevel = effort => (typeof effort === 'string' ? effort || null : isRecord(effort) ? str(effort.level) || null : null);

// the line the log holds for one event
const ENVELOPE = {
  ts: field('string', 'When it happened, ISO 8601 UTC.', true),
  event: field('string', 'The event name: one of the events below, or any other the agent sends.', true),
  session_id: field('string', 'The session it belongs to (`unknown` when the agent sent none).', true),
  agent: field('string', 'The agent that sent it: `claude`, `codex`, …', true),
  data: field('object', 'The fields below, as the agent sent them, long strings and arrays cut short.', true),
  parents: field('array', 'The agent sessions this one was started from, nearest last: `[{ agent, session_id, tool_call_id? }]`.'),
  v: field('number', 'The contract version the event was written with (none: version 1).'),
  native: field('object', 'For agents whose own events are translated: the event as the agent sent it, `{ event, data }`.'),
  synthetic: field('boolean', 'Made by the server (from a transcript or a rollout file), not sent by the agent.'),
  pid: field('number', "The agent's process id, on a SessionStart where the hook could find it (Windows, macOS): the dashboard's Focus button brings its window to the front."),
  pidStarted: field('number', "When the agent's process started, in ms since 1970. Process ids are reused: a process with that pid that started at another time is not the agent."),
  pidMissing: field('string', "On a SessionStart without `pid`: why the hook found no agent process, with the parent processes it saw (`name pid < name pid …`), or the error."),
};

// fields many events carry
const COMMON = {
  cwd: field('string', 'The working directory.'),
  transcript_path: field('string', "The agent's own session file (Claude Code's transcript, Codex's rollout, pi's and Copilot CLI's session file)."),
  permission_mode: field('string', 'The permission mode the agent runs in.'),
  model: field('any', 'The model: a name, or `{ id, display_name }`.'),
  effort: field('any', "The model's thinking level: a name (`low`, `medium`, `high`, …; OpenCode's model variant; pi's and omp's thinking level, `off` included), or `{ level }` (Claude Code)."),
  agent_id: field('string', 'Set when a subagent sent it: the subagent.'),
  agent_type: field('string', "The subagent's type."),
};

const BOTH = ['claude', 'codex'];
const ALL = ['claude', 'codex', 'opencode']; // hook commands, and OpenCode's plugin
const PI = ['pi', 'omp']; // pi's extension, which omp loads too
const CLAUDE = ['claude'];
const COPILOT = ['copilot']; // hook commands, in its own shape
const SERVER = ['server'];
const TRANSLATED = ['translated']; // any agent whose own events are translated

// `category`: what the dashboard colours and counts it as (tool events take theirs from the tool, see
// features/sessions/tracking/event-categories.js); `agents`: who sends it ('server' = made by the server)
const EVENTS = {
  SessionStart: {
    category: 'lifecycle', agents: [...ALL, ...PI, ...COPILOT], about: 'A session starts or resumes.',
    fields: { source: field('string', 'Why: `startup`, `resume`, `clear`, `compact`.'), model: COMMON.model, cwd: COMMON.cwd, transcript_path: COMMON.transcript_path },
  },
  Setup: { category: 'lifecycle', agents: CLAUDE, about: 'The agent sets itself up before a session.', fields: {} },
  UserPromptSubmit: {
    category: 'prompt', agents: [...ALL, ...PI, ...COPILOT], about: 'You send a prompt.',
    fields: { prompt: field('string', 'What you wrote.', true), permission_mode: COMMON.permission_mode, effort: COMMON.effort },
  },
  UserPromptExpansion: {
    category: 'prompt', agents: CLAUDE, about: 'A slash command or reference expands your prompt.',
    fields: { expanded_prompt: field('string', 'The prompt after expansion.') },
  },
  PreToolUse: {
    category: null, agents: [...ALL, ...PI, ...COPILOT], about: 'A tool call starts.',
    fields: {
      tool_name: field('string', "The tool's name as the agent calls it (`Read`, `Bash`, `apply_patch`, `mcp__server__tool`).", true),
      tool_input: field('any', "The call's arguments."),
      tool_use_id: field('string', 'The call id; pairs the call with its result.'),
      agent_id: COMMON.agent_id,
      effort: COMMON.effort,
    },
  },
  PostToolUse: {
    category: null, agents: [...ALL, ...PI, ...COPILOT], about: 'A tool call finishes.',
    fields: {
      tool_name: field('string', "The tool's name.", true),
      tool_input: field('any', "The call's arguments."),
      tool_response: field('any', 'What the tool returned.'),
      tool_use_id: field('string', 'The call id.'),
      duration_ms: field('number', 'How long it took, when the agent says.'),
    },
  },
  PostToolUseFailure: {
    category: 'error', agents: ['claude', 'opencode', ...PI, ...COPILOT], about: 'A tool call fails.',
    fields: {
      tool_name: field('string', "The tool's name.", true),
      tool_input: field('any', "The call's arguments."),
      tool_use_id: field('string', 'The call id.'),
      error: field('any', 'Why it failed.'),
      is_interrupt: field('boolean', 'You stopped it.'),
    },
  },
  PostToolBatch: {
    category: null, agents: CLAUDE, about: 'A batch of parallel tool calls finishes (repeats the tool rows; hidden in Details).',
    fields: { tool_calls: field('array', 'The calls of the batch.') },
  },
  PermissionRequest: {
    category: 'permission', agents: ALL, about: 'The agent asks you to allow a tool call.',
    fields: { tool_name: field('string', 'The tool.'), tool_input: field('any', "The call's arguments."), permission_suggestions: field('array', 'The rules it offers.') },
  },
  PermissionDenied: { category: 'permission', agents: [...CLAUDE, ...COPILOT], about: "A tool call is denied. (Copilot CLI's comes from its session file.)", fields: { tool_name: field('string', 'The tool.'), reason: field('string', 'Why.') } },
  Notification: {
    category: 'notification', agents: [...CLAUDE, ...COPILOT], about: 'The agent notifies you (waiting for input, finished, …).',
    fields: { message: field('string', 'The text.'), notification_type: field('string', 'What kind.') },
  },
  MessageDisplay: { category: 'notification', agents: CLAUDE, about: "The agent's reply as it is shown (repeats ModelText; hidden in Details).", fields: { delta: field('string', 'Text shown.') } },
  Elicitation: { category: 'question', agents: CLAUDE, about: 'An MCP server asks you for input.', fields: { server_name: field('string', 'The MCP server.') } },
  ElicitationResult: { category: 'question', agents: CLAUDE, about: 'You answer an MCP server.', fields: { action: field('string', 'What you did.') } },
  SubagentStart: {
    category: 'subagent', agents: [...BOTH, ...COPILOT], about: 'A subagent starts, inside this session.',
    fields: { agent_id: field('string', 'The subagent.', true), agent_type: COMMON.agent_type },
  },
  SubagentStop: {
    category: 'subagent', agents: [...BOTH, ...COPILOT], about: 'A subagent finishes.',
    fields: { agent_id: field('string', 'The subagent.', true), agent_type: COMMON.agent_type, agent_transcript_path: field('string', "The subagent's transcript."), last_assistant_message: field('string', 'Its last reply.') },
  },
  TeammateIdle: { category: 'subagent', agents: CLAUDE, about: 'A teammate waits for work.', fields: { teammate_name: field('string', 'The teammate.'), team_name: field('string', 'The team.') } },
  TaskCreated: { category: 'task', agents: CLAUDE, about: 'A background task starts.', fields: { subject: field('string', 'What it does.') } },
  TaskCompleted: { category: 'task', agents: CLAUDE, about: 'A background task finishes.', fields: { subject: field('string', 'What it did.') } },
  PreCompact: { category: 'compact', agents: [...ALL, ...PI, ...COPILOT], about: 'The context is about to be compacted.', fields: { trigger: field('string', '`manual` or `auto`.') } },
  PostCompact: { category: 'compact', agents: [...ALL, ...PI, ...COPILOT], about: "The context was compacted. (Copilot CLI's comes from its session file.)", fields: { trigger: field('string', '`manual` or `auto`.') } },
  InstructionsLoaded: {
    category: 'context', agents: ['claude', 'opencode', ...PI], about: 'An instruction file (CLAUDE.md, AGENTS.md, rules, memory) is loaded, or the system prompt changes.',
    fields: { file_path: field('string', 'The file.') },
  },
  Stop: {
    category: 'lifecycle', agents: [...ALL, ...PI, ...COPILOT], about: 'The agent finishes its turn.',
    fields: { last_assistant_message: field('string', 'Its last reply.'), stop_hook_active: field('boolean', 'A Stop hook made it continue.'), effort: COMMON.effort },
  },
  StopFailure: { category: 'error', agents: ['claude', 'opencode', ...COPILOT], about: 'The turn ends with an error, or a subagent does (`agent_id`).', fields: { error: field('any', 'Why.') } },
  Interrupt: { category: 'lifecycle', agents: [...BOTH, 'server'], about: 'You stop the agent mid-turn.', fields: {} },
  SessionEnd: { category: 'lifecycle', agents: [...ALL, ...PI, ...COPILOT], about: 'The session ends.', fields: { reason: field('string', 'Why: `exit`, `clear`, `logout`, …') } },
  SessionTitle: {
    category: 'lifecycle', agents: ['opencode'], about: "The agent names the session, or gives it a new name. The dashboard shows this name before the first prompt. (Claude Code, Codex, pi, omp and Copilot CLI keep their names in their own files, which the server reads.)",
    fields: { title: field('string', 'The name.', true) },
  },
  PreModelRequest: {
    category: 'env', agents: ['codex'], about: 'Codex sends a request to the model.',
    fields: { request_id: field('string', 'The request.'), turn_id: field('string', 'The turn.') },
  },
  PostModelRequest: {
    category: 'env', agents: ['codex'], about: "Codex gets the model's answer. The server turns it into a ModelStep.",
    fields: { status: field('string', 'How it ended.'), token_usage: field('object', 'Token counts, OpenAI names.'), response_id: field('string', 'The response.'), error: field('any', 'Why it failed.') },
  },
  AgentEvent: {
    category: 'env', agents: TRANSLATED, about: "An agent's own event with no match here, kept as it came (in `native`).",
    fields: { native_event: field('string', "The agent's name for it.", true) },
  },
  ModelStep: {
    category: 'model', agents: [...SERVER, 'opencode', ...PI], about: "One model response: from Claude Code's transcript, Copilot CLI's session file, a Codex PostModelRequest, OpenCode's plugin or pi's extension.",
    fields: {
      tokens: field('object', '`{ input, output, cache_read, cache_write, context }`, and `cache_write_1h` when the agent says how much of cache_write was cached for an hour.', true),
      cost: field('number', 'What it cost in USD, when the agent says (OpenCode, pi, Copilot CLI). Otherwise the server estimates it from the tokens.'),
      model: field('string', 'The model.'),
      effort: field('string', "The thinking level it ran at, when the agent says (OpenCode, pi, omp; for Codex the server adds it from the session file). `null`: the model's default (OpenCode)."),
      stop_reason: field('string', 'Why the response ended.'),
      tools: field('array', 'The tools it called.'),
      tool_ids: field('array', 'Their call ids, in the same order.'),
      msg_id: field('string', 'The response id.'),
      subagent: field('boolean', 'A subagent made it.'),
      agent_id: COMMON.agent_id,
    },
  },
  ModelText: {
    category: 'model', agents: [...SERVER, 'opencode', ...PI], about: 'A block of text or thinking the model wrote.',
    fields: {
      kind: field('string', '`text` or `thinking`.', true),
      text: field('string', 'The text, cut short.', true),
      msg_id: field('string', 'The response it is part of.'),
      subagent: field('boolean', 'A subagent wrote it.'),
      agent_id: COMMON.agent_id,
    },
  },
};

/** @type {Record<keyof FieldValues, (value: unknown) => boolean>} */
const TYPE_CHECKS = {
  string: value => typeof value === 'string',
  number: value => typeof value === 'number' && Number.isFinite(value),
  boolean: value => typeof value === 'boolean',
  object: isRecord,
  array: value => Array.isArray(value),
  any: () => true,
};

/** @type {(fields: Record<string, FieldSpec>, values: Record<string, unknown>, at: string) => string[]} */
function fieldProblems(fields, values, at) {
  /** @type {string[]} */
  const problems = [];
  for (const [name, spec] of Object.entries(fields)) {
    const value = values[name];
    if (value === undefined || value === null) {
      if (spec.required) problems.push(`${at}${name} is missing`);
    } else if (!TYPE_CHECKS[spec.type](value)) problems.push(`${at}${name} should be a ${spec.type}`);
  }
  return problems;
}

// what is wrong with an event, as a list of sentences (empty: it follows the contract). Events the contract doesn't
// know only need a valid envelope: agents add events, and they are kept.
/** @type {(event: unknown) => string[]} */
function eventProblems(event) {
  if (!isRecord(event)) return ['the event is not an object'];
  const problems = fieldProblems(ENVELOPE, event, '');
  if (typeof event.ts === 'string' && Number.isNaN(Date.parse(event.ts))) problems.push('ts is not a date');
  const known = /** @type {Record<string, EventSpec>} */ (EVENTS)[String(event.event)];
  if (known && isRecord(event.data)) problems.push(...fieldProblems(known.fields, event.data, 'data.'));
  return problems;
}

// the contract's fields of an event's data; the common ones only, for an event the contract doesn't know
/** @type {(name: unknown) => Record<string, FieldSpec>} */
const dataFields = name => ({ ...COMMON, .../** @type {Record<string, EventSpec>} */ (EVENTS)[String(name)]?.fields });

/** @type {(spec: FieldSpec, value: unknown) => boolean} */
const hasWrongType = (spec, value) => value !== undefined && value !== null && !TYPE_CHECKS[spec.type](value);

// takes the optional fields of a wrong type out of an event, so an agent that changes one loses that field, not the event
/** @type {(event: Record<string, unknown>) => void} */
function dropWrongFields(event) {
  /** @type {(fields: Record<string, FieldSpec>, values: Record<string, unknown>) => void} */
  const dropFrom = (fields, values) => {
    for (const [name, spec] of Object.entries(fields)) if (!spec.required && hasWrongType(spec, values[name])) delete values[name];
  };
  dropFrom(ENVELOPE, event);
  if (isRecord(event.data)) dropFrom(dataFields(event.event), event.data);
}

// Can the server read it as an event of the log? It has its time, name, session and data, and no field of a wrong type.
// Less strict than eventProblems, which is for what we write: a line of an earlier version may lack a newer field.
/**
 * @param {Record<string, unknown>} event
 * @returns {event is LoggedEvent}
 */
function isLoggedEvent(event) {
  const { ts, event: name, session_id: sessionId, data } = event;
  if (typeof ts !== 'string' || Number.isNaN(Date.parse(ts)) || typeof name !== 'string' || typeof sessionId !== 'string' || !isRecord(data)) return false;
  /** @type {(fields: Record<string, FieldSpec>, values: Record<string, unknown>) => boolean} */
  const allRight = (fields, values) => Object.entries(fields).every(([field, spec]) => !hasWrongType(spec, values[field]));
  return allRight(ENVELOPE, event) && allRight(dataFields(name), data);
}

module.exports = { CONTRACT_VERSION, ENVELOPE, COMMON, EVENTS, eventProblems, dropWrongFields, isLoggedEvent, effortLevel };
