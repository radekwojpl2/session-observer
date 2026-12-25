'use strict';
// Session Observer dashboard — the agents a session can come from, as the server lists them (/api/agents, from
// server/lib/features/agents/): each one's name, colour and tool map. Every event says which agent sent it (the server
// stamps it); a session's agent is its events' agent.
const DEFAULT_AGENT = 'claude';
/** @type {Map<string, DashboardAgent>} */
let AGENTS = new Map(); // id → { id, name, shortName, color, tools }

// every agent's tools, by what the dashboard does with them; filled by setAgents()
/** @type {Set<string>} */
const FILE_TOOLS = new Set();          // work on files: the Files group of the map
/** @type {Set<string>} */
const SHELL_TOOLS = new Set();         // run or watch shell commands: the Shell group
/** @type {Set<string>} */
const COMMAND_TOOLS = new Set();       // run input.command in a shell
/** @type {Set<string>} */
const SUBAGENT_CALL_TOOLS = new Set(); // start a subagent
/** @type {Set<string>} */
const PATCH_TOOLS = new Set();         // edit files with a patch in their input (Codex's apply_patch)
/** @type {Set<string>} */
const READ_TOOLS = new Set();          // read the file they name
/** @type {Set<string>} */
const EDIT_TOOLS = new Set();          // change the file they name (the other file tools search: Glob, Grep, LS…)
/** @type {Set<string>} */
const QUESTION_TOOLS = new Set();      // ask you something and wait for your answer
/** @type {string[]} */
const PATH_FIELDS = [];                // where a file tool's input names its file

/** @param {unknown} list */
function setAgents(list) {
  AGENTS = new Map((Array.isArray(list) ? list : []).map(agent => [agent.id, agent]));
  for (const set of [FILE_TOOLS, SHELL_TOOLS, COMMAND_TOOLS, SUBAGENT_CALL_TOOLS, PATCH_TOOLS, READ_TOOLS, EDIT_TOOLS, QUESTION_TOOLS]) set.clear();
  PATH_FIELDS.length = 0;
  for (const { tools } of AGENTS.values()) {
    /**
     * @param {Set<string>} set
     * @param {string[] | undefined} names
     */
    const add = (set, names) => (names || []).forEach(name => set.add(name));
    add(FILE_TOOLS, tools?.groups?.files);
    add(SHELL_TOOLS, tools?.groups?.shell);
    add(COMMAND_TOOLS, tools?.roles?.command);
    add(SUBAGENT_CALL_TOOLS, tools?.roles?.subagentCall);
    add(PATCH_TOOLS, tools?.roles?.patch);
    add(READ_TOOLS, tools?.roles?.read);
    add(EDIT_TOOLS, tools?.roles?.edit);
    add(QUESTION_TOOLS, tools?.roles?.question);
    add(QUESTION_TOOLS, tools?.roles?.asyncQuestion);
    for (const field of tools?.pathFields || []) if (!PATH_FIELDS.includes(field)) PATH_FIELDS.push(field);
  }
}

const knownAgents = () => [...AGENTS.values()];
// a known agent's key (an unknown or missing one counts as the default), safe to use in a class name
/** @param {string | null | undefined} agent */
const agentKey = agent => (AGENTS.has(agent) ? /** @type {string} */ (agent) : DEFAULT_AGENT);
/** @param {string | null | undefined} agent */
const agentName = agent => AGENTS.get(agentKey(agent))?.name || agentKey(agent);
/** @param {string | null | undefined} agent */
const agentShortName = agent => AGENTS.get(agentKey(agent))?.shortName || agentName(agent);
// the agent reports its context window itself (Codex), instead of it being inferred from the model
/** @param {string | null | undefined} agent */
const agentReportsContextWindow = agent => !!AGENTS.get(agentKey(agent))?.reportsContextWindow;
// the agent keeps a buffer free for compaction, which the Context view shows (Claude Code)
/** @param {string | null | undefined} agent */
const agentKeepsAutocompactBuffer = agent => AGENTS.get(agentKey(agent))?.autocompactBuffer !== false;
// a note the agent's manifest names by TEXT key (contextNoteKey, noSystemNoteKey), in the chosen language, or null. A
// note that is a function gets the agent's name (one text for pi and omp).
/**
 * @param {string | null | undefined} agent
 * @param {AgentNoteField} field
 */
const agentNote = (agent, field) => {
  const key = AGENTS.get(agentKey(agent))?.[field];
  const text = key && TEXT[/** @type {'codexContextNote' | 'harnessNoSystem'} */ (key)];
  return typeof text === 'function' ? text(agentName(agent)) : text || null;
};
// a note over the agent's Context view
/** @param {string | null | undefined} agent */
const agentContextNote = agent => agentNote(agent, 'contextNoteKey');
// the agent puts its instruction files (AGENTS.md…) inside the system prompt, so none listed apart is no news (pi)
/** @param {string | null | undefined} agent */
const agentKeepsInstructionsInPrompt = agent => !!AGENTS.get(agentKey(agent))?.instructionsInSystemPrompt;
// the agent sends this event (the contract's list, from /api/agents): a number made from an event it never sends is
// n/a for it, not 0. An agent the server did not describe is taken to send everything.
/**
 * @param {string | null | undefined} agent
 * @param {string} event
 */
const agentSends = (agent, event) => { const events = AGENTS.get(agentKey(agent))?.events; return !Array.isArray(events) || events.includes(event); };
/** @param {string} sessionId */
const agentOfSession = sessionId => state.sessions.get(sessionId)?.agent || DEFAULT_AGENT;
/** @param {DashboardEvent} event */
const agentOfEvent = event => event.agent || agentOfSession(event.session_id);
// a class naming the agent an event comes from ("agent-codex"), for what is labelled or colored by agent
/** @param {DashboardEvent} event */
const agentClass = event => 'agent-' + agentKey(agentOfEvent(event));
// the agent filter: an empty choice shows every agent
/** @param {string | null | undefined} agent */
const isAgentShown = agent => !state.agent || agent === state.agent;
// only once sessions from more than one agent are loaded do the agent badges and the agent filter show
const seesSeveralAgents = () => new Set([...state.sessions.values()].map(session => session.agent || DEFAULT_AGENT)).size > 1;
