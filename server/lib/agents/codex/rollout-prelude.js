// What a Codex model is given before the conversation, from Codex's session file (its "rollout"): the system prompt,
// the tool definitions, the instructions, and the lists of skills and deferred tools.
//
// Codex labels each part of a message with what it is (content_item_kinds: "model.base_instructions",
// "host_skills.instructions", …). The file is Codex's own record, not a stable interface: anything this reader does
// not recognize is left out, never an error.
'use strict';
/** @import { DeferredTools, Fields, InstructionFile, Listed, Prelude, ToolDefinition } from '../kit/agent-types' */
const { list, record, str } = require('../../building-blocks/json-guards');
const { clipText } = require('../../building-blocks/transcript-rows');
const { readListingLines } = require('../kit/listing-lines');

const KIND = {
  system: 'model.base_instructions',
  skills: 'host_skills.instructions',
  deferredTools: 'tools.deferred_namespaces',
  environment: 'environments.environment_context',
  prompt: 'user.text',
};
// parts sent along the way (the time, the environment), not instructions
/** @type {(kind: string) => boolean} */
const isSentAlongTheWay = kind => kind === KIND.environment || kind.startsWith('additional_content.');
// AGENTS.md reaches the model as a user message: "# AGENTS.md instructions for <folder>"
const AGENTS_FILE = /^# (?<file>AGENTS(?:\.override)?\.md) instructions for (?<folder>.+)$/m;

/** @type {(row: unknown) => Fields} */
const payloadOf = row => record(record(row).payload);
/** @type {(row: Fields) => boolean} */
const isMessage = row => row.type === 'response_item' && payloadOf(row).type === 'message';

// a content part as text: text as it is, an image as a marker, anything else as JSON
/** @type {(part: unknown) => string} */
function partText(part) {
  if (typeof part === 'string') return part;
  const { text, type } = record(part);
  if (typeof text === 'string') return text;
  if (/image/.test(String(type || ''))) return '[image]';
  return JSON.stringify(part);
}

// every part of a message with what it is: [{ kind, text }]. A user part with no label is the prompt; an
// assistant part is its reply.
/** @type {(payload: Fields) => { kind: string, text: string }[]} */
function messageParts(payload) {
  const kinds = list(record(payload.internal_chat_message_metadata_passthrough).content_item_kinds);
  return list(payload.content).map((part, index) => {
    const text = partText(part);
    let kind = str(kinds[index]) ?? '';
    if (kind === 'unknown') kind = '';
    if (payload.role !== 'assistant' && AGENTS_FILE.test(text)) kind = 'agents_md';
    if (!kind) kind = payload.role === 'user' ? KIND.prompt : str(payload.role) || '?';
    return { kind, text };
  });
}

// what a part is for the view: 'system', 'skills', 'deferred', 'instructions' (pinned on top), 'sent' (an
// attachment along the way), 'prompt', or 'reply'
/** @type {(role: unknown, kind: string) => string} */
function partRole(role, kind) {
  if (role === 'assistant') return 'reply';
  if (kind === KIND.prompt) return 'prompt';
  if (kind === KIND.system) return 'system';
  if (kind === KIND.skills) return 'skills';
  if (kind === KIND.deferredTools) return 'deferred';
  if (kind === 'agents_md' || (role === 'developer' && !isSentAlongTheWay(kind))) return 'instructions';
  return 'sent';
}

// "permissions.instructions" → "permissions instructions", for a card title
/** @type {(kind: string) => string} */
const kindLabel = kind => kind.replace(/[._]/g, ' ');

// Tools come in namespaces. MCP tools keep the "mcp__server__tool" form the view groups by server; the default
// "functions" namespace is plain names; any other is "namespace.tool".
/** @type {(namespace: string, name: string) => string} */
function toolName(namespace, name) {
  if (!namespace || namespace === 'functions') return name;
  return namespace.startsWith('mcp__') ? `${namespace}__${name}` : `${namespace}.${name}`;
}

/** @type {(tools: unknown, namespace?: string) => ToolDefinition[]} */
function flattenTools(tools, namespace = '') {
  /** @type {ToolDefinition[]} */
  const found = [];
  for (const tool of list(tools).map(record)) {
    if (tool.type === 'namespace' && Array.isArray(tool.tools)) {
      found.push(...flattenTools(tool.tools, str(tool.name)));
      continue;
    }
    if (!tool.name) continue;
    found.push({
      name: toolName(namespace, String(tool.name)),
      description: clipText(String(tool.description || '')),
      schema: tool.parameters || tool.format || null, // a function's JSON schema, or a custom tool's grammar
    });
  }
  return found;
}

// the "- name: description" lines under a heading, up to the next heading
/** @type {(text: string, heading: string) => string[]} */
function listingUnder(text, heading) {
  const start = text.indexOf(heading);
  if (start < 0) return [];
  /** @type {string[]} */
  const lines = [];
  for (const line of text.slice(start + heading.length).split('\n')) {
    if (/^#{1,6} /.test(line) || /^<\//.test(line)) break;
    lines.push(line);
  }
  return lines;
}

// The first skills message lists them all ("### Available skills"); a later one only what changed ("### Added or
// updated skills:", "### Removed skills:").
/** @type {(text: string, skills: Map<string, string>) => void} */
function readSkills(text, skills) {
  if (text.includes('### Available skills')) {
    skills.clear();
    readListingLines(listingUnder(text, '### Available skills'), skills);
  }
  readListingLines(listingUnder(text, '### Added or updated skills:'), skills);
  const removed = new Map();
  readListingLines(listingUnder(text, '### Removed skills:'), removed);
  for (const name of removed.keys()) skills.delete(name);
}

/** @type {(skills: Map<string, string>) => Listed[]} */
const skillList = skills => [...skills].map(([name, description]) => ({
  name,
  description: clipText(description.replace(/\s*\(file: [^)]*\)\s*$/, '')), // where the SKILL.md is
}));

/** @type {(text: string) => DeferredTools['tools']} */
function deferredToolsOf(text) {
  const tools = new Map();
  readListingLines(listingUnder(text, 'Deferred tool namespaces:'), tools);
  return [...tools.keys()].map(name => ({ name, loaded: false }));
}

// The prelude: the latest copy of each part (Codex sends a part again when it changes).
/** @type {(rows: Fields[]) => Prelude} */
function codexPreludeOf(rows) {
  /** @type {string | null} */
  let system = null;
  /** @type {ToolDefinition[] | null} */
  let tools = null;
  /** @type {DeferredTools['tools'] | null} */
  let deferred = null;
  const skills = new Map();
  /** @type {Map<string, InstructionFile>} */
  const instructions = new Map();
  for (const row of rows) {
    const payload = payloadOf(row);
    if (row.type === 'session_meta') system = str(record(payload.base_instructions).text) ?? system;
    if (row.type === 'response_item' && payload.type === 'additional_tools') tools = flattenTools(payload.tools);
    if (!isMessage(row)) continue;
    for (const { kind, text } of messageParts(payload)) {
      switch (partRole(payload.role, kind)) {
        case 'system': system = text; break;
        case 'skills': readSkills(text, skills); break;
        case 'deferred': deferred = deferredToolsOf(text); break;
        case 'instructions': {
          const [, agentsFile, folderText = ''] = AGENTS_FILE.exec(text) || [];
          const folder = folderText.trim();
          const separator = folder.includes('\\') ? '\\' : '/'; // the folder's own: a Windows path keeps backslashes
          const path = agentsFile ? `${folder.replace(/[\\/]$/, '')}${separator}${agentsFile}` : kindLabel(kind);
          instructions.set(path, { path, type: agentsFile ? 'Project' : 'Codex', content: clipText(text) });
          break;
        }
      }
    }
  }
  return {
    system: system != null ? clipText(system) : null,
    tools: system != null ? tools || [] : tools,
    instructions: [...instructions.values()],
    skills: skills.size ? skillList(skills) : null,
    agents: null,
    mcp: null,
    deferred: deferred?.length ? { tools: deferred, failedMcp: [] } : null,
  };
}

module.exports = { codexPreludeOf, messageParts, partRole, kindLabel, payloadOf, isMessage };
