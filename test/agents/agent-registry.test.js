// The agents registry (server/lib/agents/): each agent's folder has a manifest and a tool map, the server's
// tool roles come from them, and the tool maps give the same sets the server and dashboard used to spell out.
// Zero dependencies — run with `node --test test/agents/agent-registry.test.js`.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { AGENT_IDS, DEFAULT_AGENT, agentById, isKnownAgent, toolsWithRole, publicAgents, agentServer, agentInstaller } = require('../../server/lib/agents/registry');

const ROLES = ['command', 'subagentCall', 'subagent', 'question', 'asyncQuestion', 'task', 'patch', 'read', 'edit'];
const sorted = set => [...set].sort();

test('Claude Code, Codex, OpenCode, pi, omp and Copilot CLI are registered, Claude Code first and the default', () => {
  assert.deepEqual(AGENT_IDS, ['claude', 'codex', 'opencode', 'pi', 'omp', 'copilot']);
  assert.equal(DEFAULT_AGENT, 'claude');
  assert.ok(isKnownAgent('codex'));
  assert.equal(isKnownAgent('nobody'), false);
  assert.equal(agentById('nobody'), null);
});

test('every manifest says where commands it runs see its session id', () => {
  assert.deepEqual(agentById('claude').parentEnv, { session: ['CLAUDE_CODE_SESSION_ID'] });
  assert.deepEqual(agentById('codex').parentEnv, { session: ['CODEX_SESSION_ID', 'CODEX_THREAD_ID'], toolCall: 'CODEX_TOOL_CALL_ID' });
});

test('every manifest names the agent, its colours, its command and how its events are captured', () => {
  for (const id of AGENT_IDS) {
    const agent = agentById(id);
    assert.equal(agent.id, id);
    for (const key of ['name', 'shortName', 'command', 'capture', 'runtime']) assert.equal(typeof agent[key], 'string', `${id}.${key}`);
    assert.match(agent.color.light, /^#[0-9a-f]{6}$/i);
    assert.match(agent.color.dark, /^#[0-9a-f]{6}$/i);
    assert.equal(typeof agent.reportsContextWindow, 'boolean');
  }
});

test('every tool map has its groups, all roles, its path fields and its shell output fields', () => {
  for (const id of AGENT_IDS) {
    const { tools } = agentById(id);
    assert.ok(Array.isArray(tools.groups.files) && Array.isArray(tools.groups.shell), `${id}: groups`);
    for (const role of ROLES) assert.ok(Array.isArray(tools.roles[role]), `${id}: roles.${role}`);
    assert.ok(Array.isArray(tools.pathFields), `${id}: pathFields`);
    assert.ok(Array.isArray(tools.shellOutputFields), `${id}: shellOutputFields`);
    for (const name of tools.roles.command) assert.ok(tools.groups.shell.includes(name), `${id}: ${name} runs commands, so it is a shell tool`);
    for (const name of [...tools.roles.read, ...tools.roles.edit]) assert.ok(tools.groups.files.includes(name), `${id}: ${name} reads or changes a file, so it is a file tool`);
    assert.ok(!tools.roles.read.some(name => tools.roles.edit.includes(name)), `${id}: a tool reads or changes a file, not both`);
  }
});

test("Claude Code's and Codex's roles add up to the sets the server spelled out before", () => {
  const toolsWithRole = role => new Set(['claude', 'codex'].flatMap(id => agentById(id).tools.roles[role]));
  assert.deepEqual(sorted(toolsWithRole('question')), ['AskUserQuestion', 'request_user_input', 'request_user_input_async']);
  assert.deepEqual(sorted(toolsWithRole('subagent')), ['Agent', 'SendMessage', 'Task', 'spawn_agent']);
  assert.deepEqual(sorted(toolsWithRole('task')), ['TaskCreate', 'TaskGet', 'TaskList', 'TaskStop', 'TaskUpdate', 'TodoWrite', 'update_plan']);
  assert.deepEqual(sorted(toolsWithRole('command')), ['Bash', 'PowerShell', 'exec_command', 'local_shell', 'shell']);
  assert.deepEqual(sorted(toolsWithRole('subagentCall')), ['Agent', 'Task', 'spawn_agent']);
  assert.deepEqual(sorted(toolsWithRole('patch')), ['apply_patch']);
  assert.deepEqual(sorted(toolsWithRole('asyncQuestion')), ['request_user_input_async']);
});

test('the dashboard gets names, colours, tools, the events each sends and how the context differs, but not server-side behaviour', () => {
  const [claude, codex] = publicAgents();
  assert.deepEqual(Object.keys(claude).sort(), ['autocompactBuffer', 'color', 'contextNoteKey', 'events', 'id', 'instructionsInSystemPrompt', 'limitsNoteKey', 'name', 'noSystemNoteKey', 'reportsContextWindow', 'shortName', 'tools']);
  assert.ok(claude.events.includes('InstructionsLoaded') && !codex.events.includes('InstructionsLoaded'), 'the contract says who sends what');
  assert.ok(codex.events.includes('ModelStep'), 'the events the server makes count for every agent');
  assert.equal(claude.name, 'Claude Code');
  assert.deepEqual([claude.reportsContextWindow, claude.autocompactBuffer, claude.contextNoteKey], [false, true, null]);
  assert.deepEqual([codex.reportsContextWindow, codex.autocompactBuffer, codex.contextNoteKey], [true, false, 'codexContextNote']);
});

test('each agent has server hooks for its session files and Context view; an unknown agent has none', () => {
  for (const id of AGENT_IDS) assert.equal(typeof agentServer(id).sessionContext, 'function', `${id}.sessionContext`);
  // the agents with a session file of their own read it; OpenCode's plugin reports everything instead
  for (const id of ['claude', 'codex']) {
    for (const hook of ['sessionFiles', 'readSessionFileRow']) assert.equal(typeof agentServer(id)[hook], 'function', `${id}.${hook}`);
  }
  assert.equal(agentServer('opencode').sessionFiles, undefined);
  assert.equal(typeof agentServer('opencode').modelStepFrom, 'function', 'OpenCode reports its model steps');
  const codex = agentServer('codex');
  for (const hook of ['noteEvent', 'modelStepFrom', 'addStepUsage', 'reset', 'clearSession']) assert.equal(typeof codex[hook], 'function', hook);
  assert.deepEqual(codex.sessionFiles({ transcript_path: 'rollout.jsonl' }), [{ file: 'rollout.jsonl', isSubagent: false }]);
  assert.equal(agentServer('claude').readBeforeSubagentStart, true);
  assert.equal(agentServer('nobody'), null);
  const request = { event: 'PostModelRequest', agent: 'codex', session_id: 's', ts: '2026-11-27T10:00:00.000Z', data: { token_usage: { input_tokens: 10, output_tokens: 2 } } };
  assert.equal(codex.modelStepFrom(request), true);
  assert.equal(request.event, 'ModelStep');
  assert.equal(codex.modelStepFrom({ event: 'Stop', agent: 'codex', data: {} }), false);
});

test('each agent but Claude Code has an installer for the npx command; Claude Code and an unknown agent have none', () => {
  for (const id of AGENT_IDS.filter(agent => agent !== 'claude')) {
    const installer = agentInstaller(id);
    for (const part of ['isSetUp', 'installed', 'install']) assert.equal(typeof installer[part], 'function', `${id}.${part}`);
    assert.equal(typeof installer.next, 'string', `${id}.next`);
  }
  assert.equal(agentInstaller('claude'), null, 'Claude Code installs as a plugin');
  assert.equal(agentInstaller('nobody'), null);
});
