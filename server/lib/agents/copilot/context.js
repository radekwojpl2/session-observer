// A Copilot CLI session's whole context, for the Context view, from its session file (session-steps.js says more of it):
//   system.message              the system prompt; the instruction files and, in some versions, the skills are in it
//   instruction.update          a note to the model: its skills, its subagent types, the tools it can load, …
//   session.tool_baseline       the names of its tools
//   user.message                your prompt, and the same with what Copilot adds to it (transformedContent)
//   session.usage_record, assistant.message, tool.execution_complete   a step, what the model wrote, a call's result
//   session.compaction_complete, session.context_cleared, session.snapshot_rewind   what left the context
// A subagent's rows are in the same file, with its agentId.
'use strict';
/** @import { AttachmentItem, ContextItem, DeferredTools, Fields, InstructionFile, Listed, MeasuredSize, NoContext, Prelude, Session, SessionContext, SubagentContext } from '../kit/agent-types' */
const { list, num, record, str } = require('../../building-blocks/json-guards');
const { readTranscriptRows, clipText, clipDeep, textLength } = require('../../building-blocks/transcript-rows');
const { availableSkillsOf } = require('../kit/listing-lines');
const { toolNameOf, toolInputOf } = require('./calls');

const PLAUSIBLE_CHARS_PER_TOKEN = [1.5, 8];
const GITHUB_SERVER = 'github-mcp-server'; // Copilot's own MCP server: the file names it only with a call
const LISTING_NOTES = new Set(['skills', 'agents', 'deferred-tools']); // the notes shown as a list above the conversation

// ---- the rows that still count, and whose they are

// a rewind takes the rows it lists out of the conversation, or a row and all after it
/** @type {(rows: Fields[]) => Fields[]} */
function withoutRewound(rows) {
  /** @type {Fields[]} */
  let kept = [];
  for (const row of rows) {
    if (row.type !== 'session.snapshot_rewind') { kept.push(row); continue; }
    const { eventIds, upToEventId } = record(row.data), removed = new Set(list(eventIds)), first = kept.findIndex(each => each.id === upToEventId);
    if (removed.size) kept = kept.filter(each => !removed.has(each.id));
    else if (first >= 0) kept = kept.slice(0, first);
  }
  return kept;
}

/** @type {(rows: Fields[]) => Map<string, Fields[]>} */
function rowsByAgent(rows) {
  /** @type {Map<string, Fields[]>} */
  const byAgent = new Map([['', []]]); // '': the main agent
  for (const row of rows) {
    const agentId = str(row.agentId) ?? '', own = byAgent.get(agentId);
    if (own) own.push(row);
    else byAgent.set(agentId, [row]);
  }
  return byAgent;
}

// ---- what the model is given before the conversation

/** @type {(text: string) => Listed[]} */
const agentLines = text => [...text.matchAll(/^- \*\*(?<name>[^*]+)\*\*: (?<description>.*)$/gm)].map(([, name, description]) => ({ name, description: clipText(description) }));
/** @type {(text: string) => Listed[]} */
const skillsIn = text => availableSkillsOf(text.slice(text.lastIndexOf('<available_skills>'))).map(({ name, description }) => ({ name, description: clipText(description) }));

// the instruction files are blocks of the system prompt with no name; a file that one imports has its path
/** @type {(system: string) => InstructionFile[]} */
function instructionFiles(system) {
  /** @type {InstructionFile[]} */
  const files = [];
  for (const [, block] of system.matchAll(/<custom_instruction>\n?([\s\S]*?)\n?<\/custom_instruction>/g)) {
    const own = block.replace(/<imported_custom_instruction source="([^"]+)">\n?([\s\S]*?)\n?<\/imported_custom_instruction>/g, (_, file, content) => {
      files.push({ path: file, type: null, content: clipText(content) });
      return '';
    });
    if (own.trim()) files.push({ path: 'custom instructions', type: null, content: clipText(own.trim()) });
  }
  return files;
}

// the names of the MCP servers that the rows show
/** @type {(rows: Fields[]) => Set<string>} */
function mcpServers(rows) {
  const servers = new Set([GITHUB_SERVER]);
  for (const row of rows) for (const call of list(record(row.data).toolRequests)) {
    const server = str(record(call).mcpServerName);
    if (server) servers.add(server);
  }
  return servers;
}
/** @type {(name: string, servers: Set<string>) => string} */
function listedToolName(name, servers) {
  const server = [...servers].find(each => name.startsWith(each + '-'));
  return toolNameOf(name, server === undefined ? null : { mcpServerName: server, mcpToolName: name.slice(server.length + 1) });
}

// the tools the model knows by name only, until it searches for them: lists of ids, each under its MCP server or none
/** @type {(note: string, loadedNames: Set<string>, servers: Set<string>) => DeferredTools | null} */
function deferredTools(note, loadedNames, servers) {
  /** @type {DeferredTools['tools']} */
  const tools = [];
  let server = '', prefix = '';
  for (const line of note.split('\n')) {
    const { key, value, id } = /^(?:(?<key>mcp_server_id|tool_name_prefix|other_tool_ids):(?: "(?<value>.*)")?|- "(?<id>.+)")$/.exec(line.trim())?.groups ?? {};
    if (key === 'mcp_server_id') server = value ?? '';
    else if (key === 'tool_name_prefix') prefix = value ?? '';
    else if (key) server = prefix = '';
    else if (id) tools.push({ name: server ? `mcp__${server}__${id}` : listedToolName(id, servers), loaded: loadedNames.has(prefix + id) });
  }
  return tools.length ? { tools, failedMcp: [] } : null;
}

/** @type {(rows: Fields[], servers: Set<string>) => Prelude} */
function preludeOf(rows, servers) {
  /** @type {string | null} */
  let system = null;
  /** @type {Fields[] | null} */
  let baseline = null;
  let toolTokens = 0;
  /** @type {Map<string, string>} */
  const notes = new Map(); // the newest of each name
  /** @type {Set<string>} */
  const loaded = new Set();
  for (const row of rows) {
    const data = record(row.data);
    if (row.type === 'system.message') system = str(data.content) ?? system;
    else if (row.type === 'session.tool_baseline') baseline = list(data.tools).map(record);
    else if (row.type === 'instruction.update') notes.set(str(data.name) ?? '', str(data.content) ?? '');
    else if (row.type === 'tool_search.activated') for (const name of list(data.toolNames)) loaded.add(String(name));
    else if (row.type === 'session.usage_record') toolTokens = num(record(data.usage).toolTokenCount) ?? toolTokens;
  }
  const prompt = system ?? '', skills = skillsIn(notes.get('skills') || prompt), agents = agentLines(notes.get('agents') ?? '');
  return {
    // (without what has a card of its own, so that it is counted once)
    system: system === null ? null : clipText(prompt.replace(/<custom_instruction>[\s\S]*?<\/custom_instruction>\s*/g, '').replace(/<available_skills>\s*<skill>[\s\S]*?<\/available_skills>/, '')),
    tools: baseline && baseline.filter(tool => tool.deferred !== true).map(tool => ({ name: listedToolName(str(tool.name) ?? '?', servers), description: '', schema: null })),
    toolTokens: toolTokens || undefined,
    instructions: instructionFiles(prompt),
    skills: skills.length ? skills : null, agents: agents.length ? agents : null, mcp: null,
    deferred: deferredTools(notes.get('deferred-tools') ?? '', loaded, servers),
  };
}

// ---- the conversation

/** @type {(ts: string | null, label: string, text: string) => AttachmentItem} */
const sentItem = (ts, label, text) => ({ kind: 'attachment', ts, type: label, role: 'sent', rendered: false, label, text: clipText(text) });

/** @type {(data: Fields, ts: string | null) => ContextItem[]} */
function userItems(data, ts) {
  const text = str(data.content) ?? '', sent = str(data.transformedContent) ?? '', source = str(data.source);
  if (source && source !== 'user') return [sentItem(ts, source, sent || text)]; // a skill, or a message of another agent
  const added = text && sent.includes(text) ? sent.replace(text, () => '').trim() : '';
  const files = list(data.attachments).map(record).map(file => sentItem(ts, str(file.displayName) ?? str(file.path) ?? str(file.type) ?? 'attachment', str(file.path) ?? ''));
  return [{ kind: 'user', ts, text: clipText(text) }, ...files, ...(added ? [sentItem(ts, 'added to your prompt', added)] : [])];
}

/** @type {(data: Fields, ts: string | null) => ContextItem[]} */
function assistantItems(data, ts) {
  const thinking = str(data.reasoningText), text = str(data.content);
  /** @type {ContextItem[]} */
  const items = [];
  if (thinking?.trim()) items.push({ kind: 'thinking', ts, text: clipText(thinking) });
  if (text?.trim()) items.push({ kind: 'text', ts, text: clipText(text) });
  for (const call of list(data.toolRequests).map(record)) {
    items.push({ kind: 'call', ts, id: str(call.toolCallId) ?? null, name: toolNameOf(call.name, call), input: clipDeep(toolInputOf(call.name, call.arguments)) });
  }
  return items;
}

/** @type {(row: Fields, subagentOfCall: Map<string, string>) => ContextItem[]} */
function itemsOfRow(row, subagentOfCall) {
  const data = record(row.data), ts = str(row.timestamp) ?? null;
  switch (row.type) {
    case 'user.message': return userItems(data, ts);
    case 'assistant.message': return assistantItems(data, ts);
    case 'session.usage_record': {
      const usage = record(data.usage);
      return [{ kind: 'step', ts, model: str(usage.model) ?? null, out: num(usage.outputTokens) ?? 0, ctx: num(usage.inputTokens) ?? 0 }];
    }
    case 'tool.execution_complete': {
      const id = str(data.toolCallId) ?? null, text = str(record(data.result).content) ?? str(record(data.error).message) ?? '';
      return [{ kind: 'result', ts, id, error: data.success === false, text: clipText(text), agentId: (id && subagentOfCall.get(id)) ?? null }];
    }
    case 'skill.invoked': return [sentItem(ts, `skill: ${str(data.name) ?? '?'}`, str(data.content) ?? '')];
    case 'system.notification': return [sentItem(ts, 'system notification', str(data.content) ?? '')];
    case 'instruction.update': {
      const name = str(data.name) ?? 'instructions';
      return LISTING_NOTES.has(name) ? [] : [sentItem(ts, name, str(data.content) ?? '')];
    }
    case 'session.error': return [{ kind: 'text', ts, text: clipText(`[error] ${str(data.message) ?? ''}`) }];
    case 'session.context_cleared': return [{ kind: 'compact', ts, trigger: 'clear', preTokens: null }];
    case 'session.compaction_complete': {
      if (data.success !== true) return [];
      const summary = str(data.summaryContent);
      return [{ kind: 'compact', ts, trigger: str(data.trigger) ?? null, preTokens: num(data.preCompactionTokens) ?? null, postTokens: num(data.postCompactionTokens) ?? null },
        ...(summary ? [/** @type {const} */ ({ kind: 'summary', ts, text: clipText(summary) })] : [])];
    }
    default: return [];
  }
}

// Measured size: the first step's context without the tools, whose tokens Copilot counts itself, with the characters of
// what came before it, is this session's characters per token.
/** @type {(prelude: Prelude, items: ContextItem[]) => MeasuredSize | null} */
function measuredSize(prelude, items) {
  const step = items.find(item => item.kind === 'step');
  if (!step?.ctx || prelude.system === null) return null;
  /** @type {(listed: Listed[] | null) => number} */
  const listing = listed => (listed ?? []).reduce((sum, { name, description }) => sum + name.length + description.length, 0);
  let chars = prelude.system.length + listing(prelude.skills) + listing(prelude.agents) + prelude.instructions.reduce((sum, file) => sum + file.content.length, 0);
  for (const item of items.slice(0, items.indexOf(step))) chars += textLength('text' in item ? item.text : '');
  const charsPerToken = chars / Math.max(1, step.ctx - (prelude.toolTokens ?? 0)), [lowest, highest] = PLAUSIBLE_CHARS_PER_TOKEN;
  return { firstCtx: step.ctx, chars, cpt: charsPerToken >= lowest && charsPerToken <= highest ? charsPerToken : null };
}

/** @type {(session: Session) => SessionContext | NoContext} */
function copilotSessionContext(session) {
  const file = session.transcript_path || null, all = file && readTranscriptRows(file);
  if (!file || !all) return { error: 'Copilot session file not found', missing: true, transcript: file, session: session.id };
  const rows = withoutRewound(all.map(record)), byAgent = rowsByAgent(rows), servers = mcpServers(rows);
  /** @type {Map<string, string>} */
  const subagentOfCall = new Map();
  for (const row of rows) {
    const callId = str(record(row.data).toolCallId), agentId = str(row.agentId);
    if (row.type === 'subagent.started' && callId && agentId) subagentOfCall.set(callId, agentId);
  }
  /** @type {(own: Fields[]) => ContextItem[]} */
  const conversation = own => own.flatMap(row => itemsOfRow(row, subagentOfCall));
  /** @type {Record<string, SubagentContext>} */
  const subagents = {};
  for (const [id, own] of byAgent) {
    if (!id) continue;
    const started = record(own.find(row => row.type === 'subagent.started')?.data);
    subagents[id] = {
      type: str(started.agentName) ?? null, description: str(started.agentDescription) ?? null, toolUseId: str(started.toolCallId) ?? null,
      ...preludeOf(own, servers), items: conversation(own),
    };
  }
  const main = byAgent.get('') ?? [], prelude = preludeOf(main, servers), items = conversation(main);
  return {
    session: session.id, agent: session.agent, transcript: file, model: session.model, context: session.context, window: session.context?.window || null,
    ...prelude, items, subagents, wire: null, measured: measuredSize(prelude, items),
  };
}

module.exports = { copilotSessionContext };
