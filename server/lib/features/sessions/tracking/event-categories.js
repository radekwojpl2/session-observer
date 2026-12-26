// The category of each event: what the dashboard colours and counts it as.
'use strict';
/**
 * @import { SessionEvent } from '../session-types'
 * @import { EventSpec } from '../../../building-blocks/event-types'
 */
const { EVENTS } = require('../../../building-blocks/event-contract');
const { str } = require('../../../building-blocks/json-guards');
const { toolsWithRole } = require('../../../agents/registry');

// every agent's tools by role (agents/<agent>/tools.js)
const QUESTION_TOOLS = toolsWithRole('question');
const SUBAGENT_TOOLS = toolsWithRole('subagent');
const TASK_TOOLS = toolsWithRole('task');

// each event's category, from the contract; tool events (category null there) take theirs from the tool
/** @type {[name: string, spec: EventSpec][]} */
const SPECS = Object.entries(EVENTS);
/** @type {Map<string, string>} */
const CATEGORY_BY_EVENT = new Map(SPECS.flatMap(([name, { category }]) => (category ? [[name, category]] : [])));
const TOOL_EVENTS = new Set(SPECS.filter(([, spec]) => !spec.category).map(([name]) => name));

/** @type {(toolName: string) => string} */
function toolCategory(toolName) {
  if (toolName === 'Skill') return 'skill';
  if (QUESTION_TOOLS.has(toolName)) return 'question';
  if (SUBAGENT_TOOLS.has(toolName)) return 'subagent';
  if (TASK_TOOLS.has(toolName)) return 'task';
  if (toolName.startsWith('mcp__')) return 'mcp';
  return 'tool';
}

/** @type {(event: SessionEvent) => string} */
function categoryOf(event) {
  if (TOOL_EVENTS.has(event.event)) return toolCategory(str((event.data || {}).tool_name) || '');
  // everything else (ConfigChange, CwdChanged, FileChanged, Worktree*, model switches…) is the environment
  return CATEGORY_BY_EVENT.get(event.event) || 'env';
}

module.exports = { QUESTION_TOOLS, categoryOf, SUBAGENT_TOOLS };
