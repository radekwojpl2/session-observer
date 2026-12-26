// A pi or omp (oh-my-pi) session's whole context, for the Context view, read from the agent's own session file (the
// extension names it in every SessionStart as transcript_path). It answers in the same shape as a Claude Code session's
// context, so the view shows all of them the same way.
//
// The file is JSONL: a header, then entries linked by id / parentId into a tree (/tree in pi starts a branch in the
// same file). The view follows the active branch: from the last entry back to the root.
//   message        user, assistant (text, thinking, toolCall blocks, usage), toolResult, and in pi system messages
//                  that set or patch the system prompt's sections and the tool definitions
//   compaction     a summary that replaced the earlier conversation (pi also stores the prompt as it was then)
//   branch_summary what an abandoned branch did
//   custom_message context an extension added (pi); omp's custom entries with a `reminder` are text it prefixes
//   session_init   omp: a subagent's system prompt and tools (the main session keeps only a digest of its prompt)
// omp keeps a subagent's file in a folder named after its parent's file: <parent>/<task name>.jsonl.
// Entries this reader doesn't know are skipped: the format is the agent's own and can change.
'use strict';
/** @import { AttachmentItem, ContextItem, Fields, InstructionFile, Listed, MeasuredSize, NoContext, Prelude, Session, SessionContext, SubagentContext, ToolDefinition } from '../kit/agent-types' */
const fs = require('fs');
const path = require('path');
const { isRecord, list, num, record, str } = require('../../building-blocks/json-guards');
const { readTranscriptRows, clipText, clipDeep, contentText, textLength } = require('../../building-blocks/transcript-rows');
const { availableSkillsOf, skillLinesOf } = require('../kit/listing-lines');

/** @typedef {{ sections: Map<string, string>, tools: Map<unknown, ToolDefinition> }} PromptState */
/** @typedef {{ system: string | null, tools: ToolDefinition[] | null }} PromptAndTools */
/** @typedef {PromptAndTools & { skills: Listed[] | null, mcp: Listed[] | null }} RecordedPrompt */

const PLAUSIBLE_CHARS_PER_TOKEN = [1.5, 8];

/** @type {(file: string) => Fields[] | null} */
const rowsOf = file => readTranscriptRows(file)?.map(record) ?? null;

// the entries of the active branch, root first. A file without ids (pi's first format) is linear: all of it.
/** @type {(rows: Fields[]) => Fields[]} */
function activeBranch(rows) {
  /** @type {Map<unknown, Fields>} */
  const byId = new Map();
  /** @type {Fields | null} */
  let leaf = null;
  for (const row of rows) {
    if (typeof row.id !== 'string' || row.type === 'session') continue;
    byId.set(row.id, row);
    leaf = row;
  }
  if (!leaf) return rows.filter(row => row.type !== 'session' && row.type !== 'title');
  /** @type {Fields[]} */
  const branch = [];
  const seen = new Set();
  /** @type {Fields | null | undefined} */
  let row = leaf;
  while (row && !seen.has(row.id)) {
    seen.add(row.id);
    branch.push(row);
    row = row.parentId ? byId.get(row.parentId) : null;
  }
  return branch.reverse();
}

/** @type {(value: unknown) => number} */
const count = value => (Number.isFinite(Number(value)) ? Number(value) : 0);
/** @type {(usage: Fields) => number} */
const contextTokens = usage => count(usage.input) + count(usage.cacheRead) + count(usage.cacheWrite);

// ---- the system prompt and tools
/** @type {(tool: Fields) => ToolDefinition} */
const toolDefinition = tool => ({
  name: String(tool.name || '?'),
  description: clipText(String(tool.description || '')),
  schema: tool.parameters || tool.inputSchema || null,
});

// pi: a system message sets sections by name (null removes one) and adds or removes tools; replayed in order they
// give the prompt and tools now. A compaction carries the whole prompt as it was, and starts the replay again.
/** @type {(state: PromptState, message: Fields) => void} */
function replaySystemMessage(state, message) {
  if (message.role !== 'system') return;
  for (const [name, text] of Object.entries(record(message.sections))) {
    if (text == null) state.sections.delete(name);
    else state.sections.set(name, String(text));
  }
  if (typeof message.content === 'string' && message.content.trim()) state.sections.set('content', message.content);
  for (const tool of list(message.toolsAdded).map(record)) if (tool.name) state.tools.set(tool.name, toolDefinition(tool));
  for (const tool of list(message.toolsRemoved).map(record)) if (tool.name) state.tools.delete(tool.name);
}

/** @type {(branch: Fields[]) => PromptAndTools} */
function preludeOf(branch) {
  /** @type {PromptState} */
  const state = { sections: new Map(), tools: new Map() };
  let seenSystem = false;
  /** @type {string | null} */
  let ompSystem = null;
  /** @type {unknown[] | null} */
  let ompTools = null;
  /** @type {unknown[] | null} */
  let latestToolNames = null;
  for (const row of branch) {
    const message = record(row.message);
    if (row.type === 'compaction' && row.systemMessage) {
      state.sections.clear();
      state.tools.clear();
      replaySystemMessage(state, record(row.systemMessage));
      seenSystem = true;
    }
    if (row.type === 'message' && message.role === 'system') {
      replaySystemMessage(state, message);
      seenSystem = true;
    }
    if (row.type === 'session_init') {
      if (Array.isArray(row.systemPrompt)) ompSystem = row.systemPrompt.join('\n\n');
      else if (typeof row.systemPrompt === 'string') ompSystem = row.systemPrompt;
      if (Array.isArray(row.tools)) ompTools = row.tools;
    }
    const active = record(record(message.requestControls).tools).active;
    if (Array.isArray(active)) latestToolNames = active;
  }
  // tools named only (omp): no description or schema in the file
  /** @type {(names: unknown[]) => ToolDefinition[]} */
  const named = names => names.map(name => (typeof name === 'string' ? { name, description: '', schema: null } : toolDefinition(record(name))));
  /** @type {string | null} */
  let system = null;
  /** @type {ToolDefinition[] | null} */
  let tools = null;
  if (seenSystem) {
    system = [...state.sections.values()].join('\n\n');
    tools = [...state.tools.values()];
  } else if (ompSystem != null) {
    system = ompSystem;
    tools = named(latestToolNames || ompTools || []);
  } else if (latestToolNames) {
    tools = named(latestToolNames);
  }
  return { system, tools };
}

// The instruction files inside a system prompt (AGENTS.md…): pi wraps each in <project_instructions path=…>, omp in
// <file path=…>. They stay in the prompt too, as the model got them. A file inside the session's folder is the
// project's.
const INSTRUCTION_FILE = /<(?<tag>project_instructions|file) path="(?<path>[^"]+)">\n?(?<content>[\s\S]*?)\n?<\/\k<tag>>/g;
/** @type {(file: string, folder: string | null) => boolean} */
const inFolder = (file, folder) => {
  /** @type {(value: string) => string} */
  const norm = value => String(value || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  return !!folder && norm(file).startsWith(norm(folder) + '/');
};
/** @type {(system: string | null, cwd: string | null) => InstructionFile[]} */
const instructionFilesOf = (system, cwd) => [...String(system || '').matchAll(INSTRUCTION_FILE)]
  .map(([, , file, content]) => ({ path: file, type: inFolder(file, cwd) ? 'Project' : null, content: clipText(content) }));

// the skills a system prompt lists: pi as <available_skills>, omp as "- name: description" lines in <skills>
/** @type {(system: string | null) => Listed[] | null} */
const skillsInPrompt = system => {
  const skills = [...availableSkillsOf(system), ...skillLinesOf(system)];
  return skills.length ? skills.map(skill => ({ name: skill.name, description: clipText(skill.description || '') })) : null;
};

// What the extension recorded with the latest system prompt (InstructionsLoaded): the prompt itself, in its parts
// (omp's main session file keeps only a digest of it), the tools as the agent's API listed them (omp's file names
// them only), pi's skills and the MCP servers. Fields it didn't record are null. The session keeps that event apart
// from its other events, which are trimmed in a long session.
/** @type {(session: Session) => RecordedPrompt} */
function recordedPrompt(session) {
  const data = record(session.latestInstructions?.data);
  if (!Array.isArray(data.system_prompt_parts)) return { system: null, tools: null, skills: null, mcp: null };
  /** @type {(value: unknown) => Fields[] | null} */
  const recordsIn = value => (Array.isArray(value) ? value.map(record) : null);
  return {
    system: data.system_prompt_parts.join(''),
    tools: recordsIn(data.tools)?.map(tool => ({ name: String(tool.name), description: clipText(String(tool.description || '')), schema: tool.schema ?? null })) || null,
    skills: recordsIn(data.skills)?.map(skill => ({ name: String(skill.name), description: clipText(String(skill.description || '')) })) || null,
    mcp: recordsIn(data.mcp_servers)?.map(server => ({ name: String(server.name), description: list(server.tools).join(', ') })) || null,
  };
}

// the prelude as the view takes it: the prompt clipped for the page, the instruction files and skills found in it,
// and what the extension recorded where the session file has less (a prompt, tools with their definitions)
/** @type {(prompt: PromptAndTools, recorded?: Partial<RecordedPrompt>, cwd?: string | null) => Prelude} */
function finishPrelude({ system, tools }, recorded = {}, cwd = null) {
  const text = system ?? recorded.system ?? null;
  /** @type {(list: ToolDefinition[] | null) => boolean} */
  const described = list => Array.isArray(list) && list.some(tool => !!tool.description);
  return {
    system: text != null ? clipText(text) : null,
    tools: described(tools) || !recorded.tools?.length ? tools : recorded.tools,
    instructions: instructionFilesOf(text, cwd),
    skills: recorded.skills?.length ? recorded.skills : skillsInPrompt(text),
    agents: null,
    mcp: recorded.mcp?.length ? recorded.mcp : null,
    deferred: null,
  };
}

// ---- the conversation
/** @type {(message: Fields, ts: string | null) => ContextItem[]} */
function userItems(message, ts) {
  if (typeof message.content === 'string') return [{ kind: 'user', ts, text: clipText(message.content) }];
  /** @type {ContextItem[]} */
  const items = [];
  for (const block of list(message.content).map(record)) {
    if (block.type === 'text') items.push({ kind: 'user', ts, text: clipText(str(block.text) || '') });
    else if (block.type === 'image') items.push({ kind: 'user', ts, text: '[image]' });
  }
  return items;
}

/** @type {(message: Fields, ts: string | null) => ContextItem[]} */
function assistantItems(message, ts) {
  /** @type {ContextItem[]} */
  const items = [];
  if (isRecord(message.usage)) items.push({ kind: 'step', ts, model: str(message.model) || null, out: count(message.usage.output), ctx: contextTokens(message.usage) });
  for (const block of list(message.content).map(record)) {
    const text = str(block.text), thinking = str(block.thinking);
    if (block.type === 'text' && text?.trim()) items.push({ kind: 'text', ts, text: clipText(text) });
    else if (block.type === 'thinking' && thinking?.trim()) items.push({ kind: 'thinking', ts, text: clipText(thinking) });
    else if (block.type === 'toolCall') items.push({ kind: 'call', ts, id: str(block.id) || null, name: str(block.name) || '?', input: clipDeep(block.arguments ?? {}) });
  }
  if (message.stopReason === 'error' && message.errorMessage) items.push({ kind: 'text', ts, text: clipText(`[error] ${message.errorMessage}`) });
  return items;
}

/** @type {(ts: string | null, label: string, text: string) => AttachmentItem} */
const sentItem = (ts, label, text) => ({ kind: 'attachment', ts, type: label, role: 'sent', rendered: false, label, text: clipText(text) });

// a system message after the first: the parts of the prompt it changed
/** @type {(message: Fields, ts: string | null) => AttachmentItem | null} */
function systemChangeItem(message, ts) {
  /** @type {string[]} */
  const parts = [];
  for (const [name, text] of Object.entries(record(message.sections))) parts.push(text == null ? `[${name} removed]` : `[${name}]\n${text}`);
  const added = list(message.toolsAdded).map(tool => record(tool).name).filter(Boolean);
  const removed = list(message.toolsRemoved).map(tool => record(tool).name).filter(Boolean);
  if (added.length) parts.push(`[tools added] ${added.join(', ')}`);
  if (removed.length) parts.push(`[tools removed] ${removed.join(', ')}`);
  return parts.length ? { kind: 'attachment', ts, type: 'system', role: 'pinned', rendered: false, label: 'system prompt change', text: clipText(parts.join('\n\n')) } : null;
}

/** @type {(branch: Fields[]) => ContextItem[]} */
function conversationItems(branch) {
  /** @type {ContextItem[]} */
  const items = [];
  let seenSystem = false;
  for (const row of branch) {
    const ts = str(row.timestamp) || null;
    switch (row.type) {
      case 'message': {
        const message = record(row.message);
        if (message.role === 'user') items.push(...userItems(message, ts));
        else if (message.role === 'assistant') items.push(...assistantItems(message, ts));
        else if (message.role === 'toolResult') {
          items.push({ kind: 'result', ts, id: str(message.toolCallId) || null, error: !!message.isError, text: clipText(contentText(message.content)), agentId: null });
        } else if (message.role === 'system') {
          if (seenSystem) { const item = systemChangeItem(message, ts); if (item) items.push(item); }
          seenSystem = true;
        }
        break;
      }
      case 'compaction':
        items.push({ kind: 'compact', ts, trigger: null, preTokens: num(row.tokensBefore) || null });
        if (row.summary) items.push({ kind: 'summary', ts, text: clipText(String(row.summary)) });
        break;
      case 'branch_summary':
        if (row.summary) items.push({ kind: 'summary', ts, text: clipText(String(row.summary)) });
        break;
      case 'custom_message':
        items.push(sentItem(ts, str(row.customType) || 'extension', contentText(row.content)));
        break;
      case 'custom': {
        const { reminder } = record(row.data);
        if (typeof reminder === 'string') items.push(sentItem(ts, str(row.customType) || 'reminder', reminder));
        break;
      }
    }
  }
  return items;
}

// Measured size: the first step's context is everything the model was given up front; with the characters of what
// came before it, that is this session's characters per token.
/** @type {(prelude: Prelude, items: ContextItem[]) => MeasuredSize | null} */
function measuredSize(prelude, items) {
  const step = items.find(item => item.kind === 'step');
  if (!step?.ctx || prelude.system == null) return null; // without the prompt, nothing to measure
  let chars = textLength(prelude.system) + JSON.stringify(prelude.tools || []).length;
  for (const item of items.slice(0, items.indexOf(step))) chars += textLength('text' in item ? item.text : '');
  const charsPerToken = chars / step.ctx;
  const [lowest, highest] = PLAUSIBLE_CHARS_PER_TOKEN;
  return { firstCtx: step.ctx, chars, cpt: charsPerToken >= lowest && charsPerToken <= highest ? charsPerToken : null };
}

// ---- omp's subagents: <file without .jsonl>/<task name>.jsonl, each started by a task call that names it
/** @type {(file: string, items: ContextItem[], cwd: string | null) => Record<string, SubagentContext>} */
function subagentContexts(file, items, cwd) {
  const folder = path.join(path.dirname(file), path.basename(file, '.jsonl'));
  /** @type {string[]} */
  let names = [];
  try { names = fs.readdirSync(folder).filter(name => name.endsWith('.jsonl')); } catch { return {}; }
  // the task call that started each one, by name: its input's tasks[].name (earlier omp), or its result's
  // "Spawned agent `<name>`" (omp 19.3, where the call returns at once)
  /** @type {Map<unknown, string | null | undefined>} */
  const callByTaskName = new Map();
  for (const item of items) {
    if (item.kind === 'call') for (const task of list(record(item.input).tasks).map(record)) if (task.name) callByTaskName.set(task.name, item.id);
    if (item.kind === 'result') for (const match of String(item.text || '').matchAll(/Spawned agent `(?<name>[^`]+)`/g)) callByTaskName.set(match[1], item.id);
  }
  /** @type {Record<string, SubagentContext>} */
  const subagents = {};
  for (const name of names) {
    const rows = rowsOf(path.join(folder, name));
    if (!rows) continue;
    const branch = activeBranch(rows);
    const id = path.basename(name, '.jsonl');
    const init = branch.find(row => row.type === 'session_init');
    subagents[id] = {
      type: str(init?.agent) || null, description: id, toolUseId: callByTaskName.get(id) || null,
      ...finishPrelude(preludeOf(branch), {}, cwd), items: conversationItems(branch),
    };
  }
  return subagents;
}

// the agent's session file: as the server took it from SessionStart, or as older recordings name it (session_file)
/** @type {(session: Session) => string | null} */
function sessionFileOf(session) {
  if (session.transcript_path) return session.transcript_path;
  for (const event of session.events || []) {
    const file = str(record(event.data).session_file);
    if (event.event === 'SessionStart' && file !== undefined) return file;
  }
  return null;
}

/** @type {(session: Session) => SessionContext | NoContext} */
function piSessionContext(session) {
  const file = sessionFileOf(session);
  const rows = file && rowsOf(file);
  if (!file || !rows) return { error: `${session.agent} session file not found`, missing: true, transcript: file || null };
  const branch = activeBranch(rows);
  const prelude = finishPrelude(preludeOf(branch), recordedPrompt(session), session.cwd);
  const items = conversationItems(branch);
  return {
    session: session.id, agent: session.agent, transcript: file, model: session.model, context: session.context,
    window: session.context?.window || null,
    ...prelude,
    items,
    subagents: subagentContexts(file, items, session.cwd),
    wire: null,
    measured: measuredSize(prelude, items),
  };
}

module.exports = { piSessionContext, activeBranch, preludeOf, conversationItems };
