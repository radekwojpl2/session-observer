// The agents Session Observer knows: each one's folder holds its manifest (name, colour, command…), its tool map and
// its recorded sessions. Other features look an agent up here instead of naming one; the dashboard gets the same
// through /api/agents. Adding an agent: its folder, and one line in AGENT_IDS.
'use strict';
/** @import { Agent, AgentInstaller, AgentServerHooks, PublicAgent, ToolRole, TranslateHook } from './kit/agent-types' */
const { EVENTS } = require('../building-blocks/event-contract');
const { isRecord, record } = require('../building-blocks/json-guards');
const { patchedFiles, isHashlinePatch } = require('./kit/patch-files');

const AGENT_IDS = ['claude', 'codex', 'opencode', 'pi', 'omp', 'copilot']; // in the order the dashboard lists them
const DEFAULT_AGENT = 'claude'; // events logged before the hook named its agent came from Claude Code

/** @type {Agent[]} */
const AGENTS = AGENT_IDS.map(id => ({ ...require(`./${id}/manifest`), tools: require(`./${id}/tools`) }));
const AGENT_BY_ID = new Map(AGENTS.map(agent => [agent.id, agent]));

/** @type {(id: string) => Agent | null} */
const agentById = id => AGENT_BY_ID.get(id) || null;
/** @type {(id: string) => boolean} */
const isKnownAgent = id => AGENT_BY_ID.has(id);

// whether loading this module failed because the agent has none (not because a module it needs is missing)
/** @type {(error: unknown, module: string) => boolean} */
const isMissing = (error, module) => error instanceof Error && 'code' in error && error.code === 'MODULE_NOT_FOUND' && error.message.includes(module);

// an agent's server hooks (<agent>/server.js): how its model steps, session file and Context view differ from the
// default, Claude Code's. Loaded when first asked for: agents/kit/ uses the features, which use this registry. null: none.
/** @type {Map<string, AgentServerHooks | null>} */
const serverHooks = new Map();
/** @type {(id: string) => AgentServerHooks | null} */
function agentServer(id) {
  if (!serverHooks.has(id)) {
    /** @type {AgentServerHooks | null} */
    let hooks = null;
    if (isKnownAgent(id)) {
      try { hooks = require(`./${id}/server`); } catch (error) { if (!isMissing(error, `${id}/server`)) throw error; }
    }
    serverHooks.set(id, hooks);
  }
  return serverHooks.get(id) ?? null;
}
const allAgentServers = () => AGENT_IDS.map(agentServer).filter(hooks => hooks !== null);

// every agent's tools with a role ('command', 'subagent', 'subagentCall', 'question', 'task', 'patch'), as one set:
// tool names don't clash between agents, and an event's role shouldn't depend on guessing its agent
/** @type {(role: ToolRole) => Set<unknown>} */
const toolsWithRole = role => new Set(AGENTS.flatMap(agent => agent.tools.roles[role] || []));

// the command a tool call runs in a shell (its tool has the 'command' role), or null
const SHELL_TOOLS = toolsWithRole('command');
/** @type {(toolName: unknown, input: unknown) => string | null} */
function shellCommandOf(toolName, input) {
  if (!SHELL_TOOLS.has(toolName)) return null;
  const { command } = record(input);
  return typeof command === 'string' && command.trim() ? command : null;
}

// the text a shell call printed: its result when that is a string, or else the fields where its agent's result holds
// the text (<agent>/tools.js shellOutputFields)
const SHELL_OUTPUT_FIELDS = [...new Set(AGENTS.flatMap(agent => agent.tools.shellOutputFields))];
/** @type {(response: unknown) => string} */
function shellOutputOf(response) {
  if (typeof response === 'string') return response;
  if (!isRecord(response)) return '';
  return SHELL_OUTPUT_FIELDS.map(field => response[field]).filter(part => typeof part === 'string').join('\n');
}

// the files a tool call changes, as its input names them: the ones its patch lists, or the ones its path fields hold. []
// for a call that changes no file, names none, or names them by a pattern (omp's ast_edit takes "src/**/*.ts" too).
const EDIT_TOOLS = toolsWithRole('edit');
const PATCH_TOOLS = toolsWithRole('patch');
const PATH_FIELDS = [...new Set(AGENTS.flatMap(agent => agent.tools.pathFields))];
/**
 * @param {unknown} value
 * @returns {value is string}
 */
const isFileName = value => typeof value === 'string' && value.trim() !== '' && !/[*?{]/.test(value);
/** @type {(toolName: unknown, input: unknown) => string[]} */
function editedFilesOf(toolName, input) {
  if (!EDIT_TOOLS.has(toolName) || !isRecord(input)) return [];
  if (PATCH_TOOLS.has(toolName) || isHashlinePatch(input)) return patchedFiles(input);
  return PATH_FIELDS.flatMap(field => input[field] ?? []).filter(isFileName);
}

// the environment variables that hold the session's id in what an agent runs: each agent's own (its manifest's parentEnv),
// and the one the plugins set (building-blocks/event-recorder.js)
const sessionVariables = () => [...new Set([...AGENTS.flatMap(agent => agent.parentEnv?.session || []), 'OBSERVER_PARENT_SESSION'])];

// the contract's events an agent's sessions can have: its own, and those the server makes for every agent
/** @type {(id: string) => string[]} */
const eventsOf = id => Object.entries(EVENTS).filter(([, { agents }]) => agents.includes(id) || agents.includes('server')).map(([name]) => name);

// what the dashboard gets: names, colours, tools, the events it sends (so a number it can't have shows as n/a, not 0),
// and how its context window and Context view differ
/** @type {() => PublicAgent[]} */
const publicAgents = () => AGENTS.map(({ id, name, shortName, color, tools, reportsContextWindow, autocompactBuffer, contextNoteKey, noSystemNoteKey, instructionsInSystemPrompt, limitsNoteKey }) =>
  ({ id, name, shortName, color, tools, events: eventsOf(id), reportsContextWindow, autocompactBuffer, contextNoteKey, limitsNoteKey, noSystemNoteKey: noSystemNoteKey || null, instructionsInSystemPrompt: !!instructionsInSystemPrompt }));

// how the events of an agent's hook commands become contract events: its translate.js `translateHook`. null for an agent
// whose hooks send contract events as they are (Claude Code, Codex), and for one with a plugin.
/** @type {(id: string) => TranslateHook | null} */
function hookTranslator(id) {
  if (!isKnownAgent(id)) return null;
  try { return require(`./${id}/translate`).translateHook || null; } catch (error) {
    if (isMissing(error, `${id}/translate`)) return null;
    throw error;
  }
}

// the agent that runs this hook command, when its environment says so (its manifest's hookEnv), or null
/** @type {(env: NodeJS.ProcessEnv) => string | null} */
const hookRunner = env => AGENTS.find(agent => agent.hookEnv && env[agent.hookEnv])?.id ?? null;

// how `session-observer install` and `update` (scripts/cli.js) put an agent's capture in place: its setup.js `installer`,
// with isSetUp(env), installed(env) (the copy it loads, { root }, or null), install(env, options) and next. null for
// Claude Code, which installs as a plugin, and for an agent with no setup.js.
/** @type {(id: string) => AgentInstaller | null} */
function agentInstaller(id) {
  if (!isKnownAgent(id)) return null;
  try { return require(`./${id}/setup`).installer || null; } catch (error) {
    if (isMissing(error, `${id}/setup`)) return null;
    throw error;
  }
}

module.exports = { AGENT_IDS, DEFAULT_AGENT, agentById, isKnownAgent, toolsWithRole, shellCommandOf, shellOutputOf, editedFilesOf, sessionVariables, publicAgents, agentServer, allAgentServers, hookTranslator, hookRunner, agentInstaller };
