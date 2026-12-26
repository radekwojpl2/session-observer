// What the model is told before the conversation: the system prompt and tool definitions (when this Claude Code
// version records the request shape in the transcript), the instruction files, and the lists of what it can use.
'use strict';
/** @import { DeferredTools, Fields, InstructionFile, Listed, Prelude } from '../kit/agent-types' */
const { isRecord, list, record, str } = require('../../building-blocks/json-guards');
const { clipText } = require('../../building-blocks/transcript-rows');
const { readListingLines } = require('../kit/listing-lines');

/** @type {(value: unknown) => string[]} */
const strings = value => list(value).filter(item => typeof item === 'string');
/** @type {<Value>(map: Map<string, Value>, names: unknown, value: Value) => void} */
const addMissing = (map, names, value) => { for (const name of strings(names)) if (!map.has(name)) map.set(name, value); };
/** @type {(map: Map<string, unknown>, names: unknown) => void} */
const deleteAll = (map, names) => { for (const name of strings(names)) map.delete(name); };

// What the model knows it can use, beyond the tool definitions, as attachments that set or change a list:
// skill_listing (skills by name and description; a skill's SKILL.md arrives only when it is invoked),
// agent_listing_delta (subagent types), deferred_tools_delta (tools known by name only, loaded through ToolSearch;
// also which MCP servers failed to connect) and mcp_instructions_delta (each MCP server's own instructions).
// An initial listing replaces the list; a delta adds and removes.
/** @type {(rows: Fields[]) => Pick<Prelude, 'skills' | 'agents' | 'mcp' | 'deferred'>} */
function readListings(rows) {
  /** @type {Map<string, string>} */
  const skills = new Map();
  /** @type {Map<string, string>} */
  const agents = new Map();
  /** @type {Map<string, boolean>} */
  const deferredTools = new Map();
  /** @type {Map<string, string>} */
  const mcpInstructions = new Map();
  /** @type {unknown[] | null} */
  let failedMcpServers = null;

  for (const row of rows) {
    const attachment = record(row.attachment);
    switch (attachment.type) {
      case 'mcp_instructions_delta':
        deleteAll(mcpInstructions, attachment.removedNames);
        list(attachment.addedNames).forEach((name, index) => mcpInstructions.set(String(name), String(list(attachment.addedBlocks)[index] ?? '')));
        break;
      case 'skill_listing':
        if (attachment.isInitial !== false) skills.clear();
        if (typeof attachment.content === 'string') readListingLines(attachment.content.split('\n'), skills);
        addMissing(skills, attachment.names, '');
        break;
      case 'agent_listing_delta':
        if (attachment.isInitial) agents.clear();
        deleteAll(agents, attachment.removedTypes);
        if (Array.isArray(attachment.addedLines)) readListingLines(attachment.addedLines.map(String), agents);
        addMissing(agents, attachment.addedTypes, '');
        break;
      case 'deferred_tools_delta':
        deleteAll(deferredTools, attachment.removedNames);
        addMissing(deferredTools, [...list(attachment.addedNames), ...list(attachment.readdedNames)], false);
        for (const name of strings(attachment.surfacedNames)) deferredTools.set(name, true); // loaded through ToolSearch
        if (Array.isArray(attachment.failedMcpServers)) failedMcpServers = attachment.failedMcpServers;
        break;
    }
  }

  /** @type {(map: Map<string, string>) => Listed[]} */
  const asList = map => [...map].map(([name, description]) => ({ name, description: clipText(description) }));
  const hasDeferred = deferredTools.size || failedMcpServers?.length;
  return {
    skills: skills.size ? asList(skills) : null,
    agents: agents.size ? asList(agents) : null,
    mcp: mcpInstructions.size ? asList(mcpInstructions) : null,
    deferred: hasDeferred ? {
      tools: [...deferredTools].map(([name, loaded]) => ({ name, loaded })),
      failedMcp: (failedMcpServers || []).map(record).map(server => ({
        name: String(server.name || '?'),
        error: clipText(String(server.error || server.errorCode || '')),
      })),
    } : null,
  };
}

// the instruction files (CLAUDE.md, AGENTS.md, rules, auto-memory), newest copy of each
/** @type {(rows: Fields[]) => InstructionFile[]} */
function readInstructionFiles(rows) {
  /** @type {Map<string, InstructionFile>} */
  const files = new Map();
  for (const row of rows) {
    const attachment = record(row.attachment);
    if (attachment.type !== 'instructions') continue;
    for (const file of list(attachment.files).map(record)) {
      const path = str(file.path);
      if (path) files.set(path, { path, type: str(file.type) || null, content: clipText(String(file.content ?? '')) });
    }
  }
  return [...files.values()];
}

// the latest request shape the transcript recorded (system prompt and tool definitions)
/** @type {(rows: Fields[]) => Fields | null} */
function latestRequestShape(rows) {
  /** @type {Fields | null} */
  let shape = null;
  for (const row of rows) if (row.type === 'api-request-shape' && isRecord(row.shape)) shape = row.shape;
  return shape;
}

// the first one, which matches the first model step it is measured against (later requests carry more tools)
/** @type {(rows: Fields[]) => Fields | null} */
function firstRequestShape(rows) {
  const shape = rows.find(row => row.type === 'api-request-shape' && row.shape)?.shape;
  return isRecord(shape) ? shape : null;
}

/** @type {(rows: Fields[]) => Prelude} */
function systemPromptOf(rows) {
  const shape = latestRequestShape(rows);
  return {
    system: shape && Array.isArray(shape.system) ? clipText(shape.system.map(block => record(block).text || '').join('\n\n')) : null,
    tools: shape && Array.isArray(shape.tools)
      ? shape.tools.map(record).map(tool => ({ name: String(tool.name || tool.type || '?'), description: clipText(String(tool.description || '')), schema: tool.input_schema || null }))
      : null,
    instructions: readInstructionFiles(rows),
    ...readListings(rows),
  };
}

module.exports = { systemPromptOf, firstRequestShape };
