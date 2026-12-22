// The agents Session Observer knows: each one's folder holds its manifest (name, colour, command…), its tool map and
// its recorded sessions. Other features look an agent up here instead of naming one; the dashboard gets the same
// through /api/agents. Adding an agent: its folder, and one line in AGENT_IDS.
'use strict';
const { EVENTS } = require('../building-blocks/event-contract');
const { patchedFiles, isHashlinePatch } = require('./kit/patch-files');

const AGENT_IDS = ['claude', 'codex', 'opencode', 'pi', 'omp']; // in the order the dashboard lists them
const DEFAULT_AGENT = 'claude'; // events logged before the hook named its agent came from Claude Code

const AGENTS = AGENT_IDS.map(id => ({ ...require(`./${id}/manifest`), tools: require(`./${id}/tools`) }));
const AGENT_BY_ID = new Map(AGENTS.map(agent => [agent.id, agent]));

const agentById = id => AGENT_BY_ID.get(id) || null;
const isKnownAgent = id => AGENT_BY_ID.has(id);

// an agent's server hooks (<agent>/server.js): how its model steps, session file and Context view differ from the
// default, Claude Code's. Loaded when first asked for: agents/kit/ uses the features, which use this registry. null: none.
const serverHooks = new Map();
function agentServer(id) {
  if (!serverHooks.has(id)) {
    let hooks = null;
    if (isKnownAgent(id)) {
      try { hooks = require(`./${id}/server`); } catch (error) { if (error.code !== 'MODULE_NOT_FOUND' || !String(error.message).includes(`${id}/server`)) throw error; }
    }
    serverHooks.set(id, hooks);
  }
  return serverHooks.get(id);
}
const allAgentServers = () => AGENT_IDS.map(agentServer).filter(Boolean);

// every agent's tools with a role ('command', 'subagent', 'subagentCall', 'question', 'task', 'patch'), as one set:
// tool names don't clash between agents, and an event's role shouldn't depend on guessing its agent
const toolsWithRole = role => new Set(AGENTS.flatMap(agent => agent.tools.roles[role] || []));

// the command a tool call runs in a shell (its tool has the 'command' role), or null
const SHELL_TOOLS = toolsWithRole('command');
function shellCommandOf(toolName, input) {
  if (!SHELL_TOOLS.has(toolName)) return null;
  const command = input?.command;
  return typeof command === 'string' && command.trim() ? command : null;
}

// the text a shell call printed: its result when that is a string, or else the fields where its agent's result holds
// the text (<agent>/tools.js shellOutputFields)
const SHELL_OUTPUT_FIELDS = [...new Set(AGENTS.flatMap(agent => agent.tools.shellOutputFields))];
function shellOutputOf(response) {
  if (typeof response === 'string') return response;
  if (!response || typeof response !== 'object') return '';
  return SHELL_OUTPUT_FIELDS.map(field => response[field]).filter(part => typeof part === 'string').join('\n');
}

// the files a tool call changes, as its input names them: the ones its patch lists, or the ones its path fields hold. []
// for a call that changes no file, names none, or names them by a pattern (omp's ast_edit takes "src/**/*.ts" too).
const EDIT_TOOLS = toolsWithRole('edit');
const PATCH_TOOLS = toolsWithRole('patch');
const PATH_FIELDS = [...new Set(AGENTS.flatMap(agent => agent.tools.pathFields))];
const isFileName = value => typeof value === 'string' && value.trim() !== '' && !/[*?{]/.test(value);
function editedFilesOf(toolName, input) {
  if (!EDIT_TOOLS.has(toolName) || !input || typeof input !== 'object') return [];
  if (PATCH_TOOLS.has(toolName) || isHashlinePatch(input)) return patchedFiles(input);
  return PATH_FIELDS.flatMap(field => input[field] ?? []).filter(isFileName);
}

// the environment variables that hold the session's id in what an agent runs: each agent's own (its manifest's parentEnv),
// and the one the plugins set (building-blocks/event-recorder.js)
const sessionVariables = () => [...new Set([...AGENTS.flatMap(agent => agent.parentEnv?.session || []), 'OBSERVER_PARENT_SESSION'])];

// the contract's events an agent's sessions can have: its own, and those the server makes for every agent
const eventsOf = id => Object.keys(EVENTS).filter(name => EVENTS[name].agents.includes(id) || EVENTS[name].agents.includes('server'));

// what the dashboard gets: names, colours, tools, the events it sends (so a number it can't have shows as n/a, not 0),
// and how its context window and Context view differ
const publicAgents = () => AGENTS.map(({ id, name, shortName, color, tools, reportsContextWindow, autocompactBuffer, contextNoteKey, noSystemNoteKey, instructionsInSystemPrompt }) =>
  ({ id, name, shortName, color, tools, events: eventsOf(id), reportsContextWindow, autocompactBuffer, contextNoteKey, noSystemNoteKey: noSystemNoteKey || null, instructionsInSystemPrompt: !!instructionsInSystemPrompt }));

// how `session-observer install` and `update` (scripts/cli.js) put an agent's capture in place: its setup.js `installer`,
// with isSetUp(env), installed(env) (the copy it loads, { root }, or null), install(env, options) and next. null for
// Claude Code, which installs as a plugin, and for an agent with no setup.js.
function agentInstaller(id) {
  if (!isKnownAgent(id)) return null;
  try { return require(`./${id}/setup`).installer || null; } catch (error) {
    if (error.code === 'MODULE_NOT_FOUND' && String(error.message).includes(`${id}/setup`)) return null;
    throw error;
  }
}

module.exports = { AGENT_IDS, DEFAULT_AGENT, agentById, isKnownAgent, toolsWithRole, shellCommandOf, shellOutputOf, editedFilesOf, sessionVariables, publicAgents, agentServer, allAgentServers, agentInstaller };
