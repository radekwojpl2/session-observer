// An OpenCode session's whole context, for the Context view, read from OpenCode's own database (opencode.db, SQLite):
// its messages and their parts (text, reasoning, tool calls with their full input and output, steps with their
// tokens, compactions), and its subagents, which are sessions of their own. It answers in the same shape as a Claude
// Code session's context, so the view shows both the same way.
//
// The database is OpenCode's own record, not a stable interface: parts this reader doesn't know are skipped. It is
// opened read-only, with Node's built-in node:sqlite (Node 22.5 or later). The system prompt isn't stored there: it
// comes from the InstructionsLoaded event the plugin recorded (cut at OBSERVER_MAX_FIELD characters like any field).
'use strict';
/** @import { ContextItem, Fields, InstructionFile, Listed, NoContext, Prelude, Session, SessionContext, StepItem, SubagentContext } from '../kit/agent-types' */
const os = require('os');
const path = require('path');
const fs = require('fs');
const { list, num, record, str } = require('../../building-blocks/json-guards');
const { clipText, clipDeep } = require('../../building-blocks/transcript-rows');

/** @typedef {import('node:sqlite').DatabaseSync} DatabaseSync */
/** @typedef {Fields & { data: Fields }} Row a row whose data is parsed */

// where OpenCode keeps its database: the path its plugin recorded (OpenCode's own XDG_DATA_HOME), an explicit
// OBSERVER_OPENCODE_DB, or OpenCode's default
/** @type {(session: Session, env?: NodeJS.ProcessEnv) => string} */
function databasePathOf(session, env = process.env) {
  const recorded = record((session.events || []).find(event => event.event === 'SessionStart' && record(event.data).opencode_db)?.data).opencode_db;
  return env.OBSERVER_OPENCODE_DB || str(recorded) || path.join(env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'opencode', 'opencode.db');
}

/** @type {(file: string) => { db: DatabaseSync } | { error: string, missing?: boolean }} */
function openDatabase(file) {
  let sqlite;
  try { sqlite = require('node:sqlite'); } catch { return { error: "OpenCode's Context view needs Node 22.5 or later (node:sqlite)" }; }
  if (!fs.existsSync(file)) return { error: 'OpenCode database not found', missing: true };
  try { return { db: new sqlite.DatabaseSync(file, { readOnly: true }) }; } catch (error) { return { error: `OpenCode database could not be read (${/** @type {Error} */ (error).message})` }; }
}

// (a row whose data is not JSON is left out)
/** @type {(rows: Fields[]) => Row[]} */
const parsedRows = rows => rows.flatMap(row => { try { return [{ ...row, data: record(JSON.parse(String(row.data))) }]; } catch { return []; } });
/** @type {(ms: unknown) => string | null} */
const iso = ms => (typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString() : null);
/** @type {(value: unknown) => number} */
const count = value => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

// a message's parts, in order (their ids sort by creation)
/** @type {(db: DatabaseSync, messageId: unknown) => Row[]} */
const partsOf = (db, messageId) => parsedRows(db.prepare('SELECT id, data FROM part WHERE message_id = ? ORDER BY id').all(messageId));
/** @type {(db: DatabaseSync, sessionId: string) => Row[]} */
const messagesOf = (db, sessionId) => parsedRows(db.prepare('SELECT id, time_created, data FROM message WHERE session_id = ? ORDER BY time_created, id').all(sessionId));

/** @type {(parts: Row[], ts: string | null) => ContextItem[]} */
function userItems(parts, ts) {
  /** @type {ContextItem[]} */
  const items = [];
  for (const { data: part } of parts) {
    if (part.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
      items.push(part.synthetic
        ? { kind: 'attachment', ts, type: 'synthetic', role: 'sent', rendered: false, label: 'OpenCode', text: clipText(part.text) }
        : { kind: 'user', ts, text: clipText(part.text.trim()) });
    } else if (part.type === 'file') {
      items.push({ kind: 'attachment', ts, type: 'file', role: 'sent', rendered: false, label: str(part.filename) || str(part.url) || 'file', text: clipText(str(part.url) || '') });
    }
  }
  return items;
}

// an assistant message: each step's items, with the step itself placed before what it produced
/** @type {(message: Row, parts: Row[], ts: string | null) => ContextItem[]} */
function assistantItems(message, parts, ts) {
  /** @type {ContextItem[]} */
  const items = [];
  /** @type {number | null} */
  let stepStart = null;
  for (const { data: part } of parts) {
    const at = iso(record(part.time).start) || ts, text = str(part.text);
    switch (part.type) {
      case 'step-start': stepStart = items.length; break;
      case 'reasoning': if (text?.trim()) items.push({ kind: 'thinking', ts: at, text: clipText(text) }); break;
      case 'text': if (text?.trim()) items.push({ kind: 'text', ts: at, text: clipText(text) }); break;
      case 'tool': {
        const state = record(part.state), time = record(state.time), id = str(part.callID) || str(part.id);
        items.push({ kind: 'call', ts: iso(time.start) || ts, id, name: str(part.tool), input: clipDeep(state.input || {}) });
        if (state.status === 'completed' || state.status === 'error') {
          items.push({ kind: 'result', ts: iso(time.end) || ts, id, error: state.status === 'error', text: clipText(String(state.status === 'error' ? state.error ?? '' : state.output ?? '')), agentId: null });
        }
        break;
      }
      case 'step-finish': {
        const tokens = record(part.tokens), cache = record(tokens.cache);
        /** @type {StepItem} */
        const step = { kind: 'step', ts, model: str(message.data.modelID) || null, out: count(tokens.output) + count(tokens.reasoning), ctx: count(tokens.input) + count(cache.read) + count(cache.write) };
        items.splice(stepStart ?? items.length, 0, step);
        stepStart = null;
        break;
      }
      case 'compaction': items.push({ kind: 'compact', ts, trigger: part.auto ? 'auto' : 'manual', preTokens: null }); break;
      default: break; // patch, snapshot, agent, … : not part of what the model saw
    }
  }
  return items;
}

/** @type {(db: DatabaseSync, sessionId: string) => ContextItem[]} */
function conversationItems(db, sessionId) {
  /** @type {ContextItem[]} */
  const items = [];
  for (const message of messagesOf(db, sessionId)) {
    const ts = iso(record(message.data.time).created ?? message.time_created);
    const parts = partsOf(db, message.id);
    if (message.data.role === 'user') items.push(...userItems(parts, ts));
    else if (message.data.summary === true) {
      const text = parts.map(({ data: part }) => (part.type === 'text' ? part.text : '')).join('\n').trim();
      if (text) items.push({ kind: 'summary', ts, text: clipText(text) });
    } else items.push(...assistantItems(message, parts, ts));
  }
  return items;
}

// the task call that started a child session: its part names the child (state.metadata.sessionId)
/** @type {(db: DatabaseSync, parentId: string, childId: unknown) => { id: string | null, type: string | null, description: string | null }} */
function taskCallOf(db, parentId, childId) {
  for (const { data: part } of parsedRows(db.prepare("SELECT data FROM part WHERE session_id = ? AND data LIKE '%\"tool\":\"task\"%'").all(parentId))) {
    const state = record(part.state), input = record(state.input);
    if (record(state.metadata).sessionId === childId) return { id: str(part.callID) || null, type: str(input.subagent_type) || null, description: str(input.description) || null };
  }
  return { id: null, type: null, description: null };
}

// `sessionById`: the sessions the server holds, so a subagent's own recorded prompt and tools can be shown
/** @type {(db: DatabaseSync, sessionId: string, sessionById: (id: string) => Session | undefined) => Record<string, SubagentContext>} */
function subagentContexts(db, sessionId, sessionById) {
  /** @type {Record<string, SubagentContext>} */
  const subagents = {};
  for (const child of db.prepare('SELECT id, title FROM session WHERE parent_id = ? ORDER BY time_created').all(sessionId)) {
    const childId = String(child.id), call = taskCallOf(db, sessionId, childId);
    const recorded = sessionById(childId);
    const prompt = recorded ? recordedPrompt(recorded) : { system: null, tools: null };
    subagents[childId] = {
      type: call.type, description: call.description || str(child.title) || null, toolUseId: call.id,
      system: prompt.system, tools: prompt.tools, instructions: recorded ? recordedInstructionFiles(recorded) : [],
      items: conversationItems(db, childId),
    };
  }
  return subagents;
}

// the instruction files the plugin found in the system prompt (AGENTS.md, CLAUDE.md, …), the latest of each. A file
// in the session's folder is the project's; OpenCode's global ones get no label (the view's "global" means ~/.claude).
/** @type {(session: Session) => InstructionFile[]} */
function recordedInstructionFiles(session) {
  /** @type {Map<string, InstructionFile>} */
  const files = new Map();
  const cwd = (session.cwd || '').replace(/\\/g, '/').toLowerCase();
  for (const event of session.events || []) {
    const data = record(event.data), file = String(data.file_path);
    if (event.event !== 'InstructionsLoaded' || data.from !== 'system prompt' || typeof data.content !== 'string') continue;
    const inProject = cwd && file.replace(/\\/g, '/').toLowerCase().startsWith(cwd + '/');
    files.set(file, { path: file, type: inProject ? 'Project' : null, content: clipText(data.content) });
  }
  return [...files.values()];
}

// what the plugin recorded last of this session's prompt: the whole system prompt (in parts, so the log keeps it
// whole; older recordings have it in one field, cut short), the tools as sent to the model, the skills and subagent
// types it offered
/** @type {(session: Session) => Pick<Prelude, 'system' | 'tools' | 'skills' | 'agents'>} */
function recordedPrompt(session) {
  const events = (session.events || []).filter(event => event.event === 'InstructionsLoaded' && record(event.data).file_path === 'system prompt');
  const data = record(events.at(-1)?.data);
  const text = Array.isArray(data.system_prompt_parts) ? data.system_prompt_parts.join('') : data.system_prompt;
  /** @type {(value: unknown) => Listed[] | null} */
  const listing = value => (list(value).length ? list(value).map(record).map(item => ({ name: String(item.name), description: clipText(String(item.description || '')) })) : null);
  return {
    system: typeof text === 'string' && text ? clipText(text) : null,
    // (a list beside a system prompt, as the view counts tool sizes from it)
    tools: list(data.tools).map(record).map(tool => ({ name: String(tool.name), description: clipText(String(tool.description || '')), schema: tool.schema ?? null })),
    skills: listing(data.skills),
    agents: listing(data.agents),
  };
}

// `sessionById`: how to find another session the server holds (a subagent's); the server's sessions by default
/** @type {(session: Session, sessionById?: (id: string) => Session | undefined) => SessionContext | NoContext} */
function opencodeSessionContext(session, sessionById = require('../kit/sessions').sessionById) {
  const file = databasePathOf(session);
  const opened = openDatabase(file);
  if ('error' in opened) return { ...opened, transcript: file };
  const { db } = opened;
  try {
    if (!db.prepare('SELECT id FROM session WHERE id = ?').get(session.id)) return { error: 'session not in the OpenCode database', missing: true, transcript: file };
    const prompt = recordedPrompt(session);
    return {
      session: session.id, agent: 'opencode', transcript: file, model: session.model, context: session.context,
      window: session.context?.window || null,
      system: prompt.system, tools: prompt.tools, instructions: recordedInstructionFiles(session),
      skills: prompt.skills, agents: prompt.agents, mcp: null,
      items: conversationItems(db, session.id),
      subagents: subagentContexts(db, session.id, sessionById),
      wire: null,
      measured: null,
    };
  } catch (readError) {
    return { error: `OpenCode database could not be read (${/** @type {Error} */ (readError).message})`, transcript: file };
  } finally {
    db.close();
  }
}

module.exports = { opencodeSessionContext, databasePathOf };
