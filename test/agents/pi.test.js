// pi and omp (oh-my-pi) support: the extension (server/lib/agents/pi/capture/) translates their events into
// contract events, written to the same log in the agent's own process; the server serves them as pi / omp sessions, with model steps and tokens from
// the extension, and an omp subagent nested under its orchestrator; setup-pi.js installs and removes the extension.
// The harnesses are faked: the test calls the handlers the extension subscribes, with events shaped as pi's and omp's
// docs and type definitions give them. Zero dependencies — run with `node --test test/agents/pi.test.js`.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { freePort, waitFor: waitUntil, stopProcess } = require('../helpers');
const { responseLimits } = require('../../server/lib/agents/pi/limits');

const ROOT = path.join(__dirname, '..', '..');
const EXTENSION = path.join(ROOT, 'server', 'lib', 'agents', 'pi', 'capture', 'extension.js');
const SETUP = path.join(ROOT, 'scripts', 'setup-pi.js');
const SERVER = path.join(ROOT, 'server', 'server.js');
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'so-pi-'));
const AGENT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'so-pi-home-'));
let port, server;

// the extension writes through scripts/hook.js in this process, which reads where to when it is first loaded
process.env.OBSERVER_DATA_DIR = DATA_DIR;
process.env.OBSERVER_AUTOSTART = '0';
delete process.env.OBSERVER_PARENT_AGENT;
delete process.env.OBSERVER_PARENT_SESSION;

// a fake harness: the extension subscribes to it, and fire() calls the handlers of one event, returning their results
// `apiMethods`: what else the fake extension API offers (getAllTools, getThinkingLevel, …)
function fakeHarness(agent, apiMethods = {}) {
  const handlers = new Map();
  const api = { ...apiMethods, on: (name, handler) => handlers.set(name, [...(handlers.get(name) || []), handler]) };
  require(EXTENSION).forAgent(agent)(api);
  require(EXTENSION).forAgent(agent)(api); // a second load in the same process subscribes nothing more
  return { handlers, fire: (name, event, ctx) => (handlers.get(name) || []).map(handler => handler({ type: name, ...event }, ctx)) };
}
const MODEL = { provider: 'anthropic', id: 'claude-sonnet-4-5', contextWindow: 200000 };
const ctxOf = (sessionId, { file = `/sessions/2026-11-24_${sessionId}.jsonl`, header = { type: 'session', id: sessionId } } = {}) => ({
  cwd: '/work/app', model: MODEL,
  sessionManager: { getSessionId: () => sessionId, getSessionFile: () => file, getHeader: () => header },
});
const reply = (fields = {}) => ({
  role: 'assistant', model: 'claude-sonnet-4-5', provider: 'anthropic', stopReason: 'toolUse', responseId: 'resp-1', timestamp: Date.now(),
  content: [
    { type: 'thinking', thinking: 'List the folder first.' },
    { type: 'text', text: 'Looking around.' },
    { type: 'toolCall', id: 'call-1', name: 'bash', arguments: { command: 'ls' } },
  ],
  usage: { input: 1000, output: 50, cacheRead: 9000, cacheWrite: 0, totalTokens: 10050, cost: { total: 0.01 } },
  ...fields,
});

// polls check() until it passes, failing early if the server has exited
const waitFor = (check, ms = 8000) => waitUntil(check, ms, server);
// the loader as a .mjs copy to import: Node before 20.19 takes no ES syntax from a .js file outside a "type": "module"
// package (pi's jiti and omp's Bun do)
function asModuleUrl(file) {
  const copy = file.replace(/\.js$/, '.mjs');
  fs.copyFileSync(file, copy);
  return pathToFileURL(copy).href;
}
// a translator writing through a recorder that reads `env`, as the extension's writes through one that reads
// process.env: what each session's events end up with, parents included
function recordedTranslator(agent, env) {
  const { createPiTranslator } = require(path.join(ROOT, 'server', 'lib', 'agents', 'pi', 'translate.js'));
  const { createRecorder } = require(path.join(ROOT, 'server', 'lib', 'building-blocks', 'event-recorder.js'));
  const events = [];
  const recorder = createRecorder({ agent, logDir: 'unused', env, append: (dir, id, ts, line) => events.push(JSON.parse(line)) });
  const handlers = createPiTranslator({
    agent, env,
    emit: (name, sessionId, data, { native, parents }) => recorder.record(name, { ...data, session_id: sessionId, hook_event_name: name }, { sessionId, native, parents }),
  });
  return {
    fire: (name, event, ctx, api) => handlers[name]({ type: name, ...event }, ctx, api),
    eventsOf: (sessionId, name) => events.filter(event => event.session_id === sessionId && (!name || event.event === name)),
  };
}
const getJson = async apiPath => (await fetch(`http://127.0.0.1:${port}${apiPath}`)).json();
const sessionById = async id => waitFor(async () => (await getJson('/api/sessions')).find(session => session.id === id));

const handlerResults = [];
let parentAfterOmp = null; // what the environment names once the omp scenario has run
before(async () => {
  port = await freePort();

  // a pi session: a prompt, a command that works, a read that fails, one reply, the end of the run and of the session
  const pi = fakeHarness('pi');
  const piCtx = ctxOf('pi-sess-1');
  pi.fire('session_start', { reason: 'startup' }, piCtx);
  pi.fire('before_agent_start', { messageType: 'user', prompt: 'fix the bug' }, piCtx);
  pi.fire('message_end', { message: reply() }, piCtx);
  handlerResults.push(...pi.fire('tool_execution_start', { toolCallId: 'call-1', toolName: 'bash', args: { command: 'ls' } }, piCtx));
  pi.fire('tool_execution_end', { toolCallId: 'call-1', toolName: 'bash', result: { content: [{ type: 'text', text: 'src\ntest' }] }, isError: false }, piCtx);
  pi.fire('tool_execution_start', { toolCallId: 'call-2', toolName: 'read', args: { path: 'missing.ts' } }, piCtx);
  pi.fire('tool_execution_end', { toolCallId: 'call-2', toolName: 'read', result: { content: [{ type: 'text', text: 'ENOENT: missing.ts' }] }, isError: true }, piCtx);
  pi.fire('message_end', { message: reply({ responseId: 'resp-2', stopReason: 'stop', content: [{ type: 'text', text: 'Fixed.' }] }) }, piCtx);
  pi.fire('agent_end', { messages: [] }, piCtx); // not the end of the turn: pi may still retry or continue
  pi.fire('agent_settled', { aborted: false }, piCtx);
  pi.fire('session_shutdown', { reason: 'quit' }, piCtx);
  // a broken context must not throw into pi
  assert.doesNotThrow(() => pi.fire('tool_execution_start', null, { sessionManager: { getSessionId: () => { throw new Error('x'); } } }));

  // an omp session that runs a subagent (omp's task tool, in the same process, with a session of its own)
  const omp = fakeHarness('omp');
  const mainCtx = ctxOf('omp-main');
  const subCtx = ctxOf('omp-sub', { file: '/sessions/2026-11-24_omp-main/Explorer.jsonl', header: { type: 'session', id: 'omp-sub', parentSession: '/sessions/2026-11-24_omp-main.jsonl' } });
  omp.fire('session_start', {}, mainCtx);
  omp.fire('before_agent_start', { reason: 'prompt', prompt: 'map the repo', systemPrompt: [] }, mainCtx);
  omp.fire('tool_execution_start', { toolCallId: 'task-1', toolName: 'task', args: { agent: 'Explorer' } }, mainCtx);
  omp.fire('session_start', {}, subCtx);
  omp.fire('before_agent_start', { reason: 'prompt', prompt: 'list the modules', systemPrompt: [] }, subCtx);
  omp.fire('message_end', { message: reply({ responseId: 'sub-1', stopReason: 'stop', content: [{ type: 'text', text: 'Three modules.' }] }) }, subCtx);
  omp.fire('agent_end', { messages: [], willContinue: false }, subCtx);
  omp.fire('tool_execution_end', { toolCallId: 'task-1', toolName: 'task', result: { content: [{ type: 'text', text: 'Three modules.' }] }, isError: false }, mainCtx);
  omp.fire('agent_end', { messages: [], willContinue: false }, mainCtx); // the main session's turn ends with session_stop
  omp.fire('session_stop', { messages: [], turn_id: 1, session_id: 'omp-main', stop_hook_active: false }, mainCtx);
  parentAfterOmp = [process.env.OBSERVER_PARENT_AGENT, process.env.OBSERVER_PARENT_SESSION];

  server = spawn(process.execPath, [SERVER], { env: { ...process.env, OBSERVER_PORT: String(port) }, stdio: 'ignore' });
  await waitFor(async () => (await getJson('/api/health')).ok);
});

after(async () => {
  await stopProcess(server);
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.rmSync(AGENT_HOME, { recursive: true, force: true });
});

test('the extension subscribes once per harness and never blocks a tool', () => {
  assert.deepEqual(handlerResults, [undefined], 'one handler, returning nothing');
});

test('a pi session is served as pi, with its prompt, tools, failure and end', async () => {
  const session = await sessionById('pi-sess-1');
  assert.equal(session.agent, 'pi');
  assert.equal(session.title, 'fix the bug');
  assert.equal(session.cwd, '/work/app');
  assert.equal(session.model, 'claude-sonnet-4-5');
  assert.equal(session.toolCalls, 2);
  assert.equal(session.failures, 1);
  assert.equal(session.busy, false);
  assert.equal(session.ended, true);
  assert.equal(session.endReason, 'quit');
  assert.equal(session.parent, null);
  const events = await getJson('/api/events?session=pi-sess-1');
  assert.ok(events.every(event => event.agent === 'pi'));
  assert.equal(events.filter(event => event.event === 'Stop').length, 1, 'agent_end is not the end of the turn');
  const result = events.find(event => event.event === 'PostToolUse');
  assert.deepEqual([result.data.tool_name, result.data.tool_input, result.data.tool_response], ['bash', { command: 'ls' }, 'src\ntest']);
  assert.ok(result.duration_ms >= 0, 'timed from its PreToolUse');
  assert.equal(events.find(event => event.event === 'PostToolUseFailure').data.error, 'ENOENT: missing.ts');
});

test("a pi session's start keeps the agent's process, the one the extension runs in, for Focus", async () => {
  const { canFindAgents, sameStart } = require(path.join(ROOT, 'server', 'lib', 'building-blocks', 'agent-window.js'));
  const start = (await getJson('/api/events?session=pi-sess-1')).find(event => event.event === 'SessionStart');
  if (canFindAgents) {
    assert.equal(start.pid, process.pid);
    assert.ok(sameStart(start.pidStarted, Date.now() - process.uptime() * 1000), 'when this process started');
  } else assert.deepEqual([start.pid, start.pidMissing], [undefined, 'unsupported']);
  const others = (await getJson('/api/events?session=pi-sess-1')).filter(event => event.event !== 'SessionStart');
  assert.ok(others.every(event => event.pid === undefined && event.pidMissing === undefined), 'only on SessionStart');
});

test("pi's replies become model steps, with their tokens, tool calls and text", async () => {
  const events = await getJson('/api/events?session=pi-sess-1');
  const steps = events.filter(event => event.event === 'ModelStep');
  assert.equal(steps.length, 2);
  assert.equal(steps[0].category, 'model');
  assert.deepEqual(steps[0].data.tokens, { input: 1000, output: 50, cache_read: 9000, cache_write: 0, context: 10000 });
  assert.deepEqual([steps[0].data.tools, steps[0].data.tool_ids], [['bash'], ['call-1']]);
  assert.deepEqual(events.filter(event => event.event === 'ModelText').map(event => [event.data.kind, event.data.text]),
    [['thinking', 'List the folder first.'], ['text', 'Looking around.'], ['text', 'Fixed.']]);
  assert.equal(events.find(event => event.event === 'Stop').data.last_assistant_message, 'Fixed.');

  const session = await sessionById('pi-sess-1');
  assert.deepEqual([session.usage.input, session.usage.output, session.usage.cache_read, session.usage.turns], [2000, 100, 18000, 2]);
  assert.deepEqual([session.context.tokens, session.context.window], [10000, 200000], "the model's own context window");
  assert.equal(session.modelSteps, 2);
});

test('an omp subagent is a session of its own, nested under the session that ran it', async () => {
  const main = await sessionById('omp-main');
  const sub = await sessionById('omp-sub');
  assert.equal(main.agent, 'omp');
  assert.equal(sub.agent, 'omp');
  assert.equal(main.parent, null);
  assert.deepEqual([sub.parent?.id, sub.parent?.agent], ['omp-main', 'omp']);
  assert.equal(sub.title, 'list the modules');
  assert.equal(sub.agentType, 'Explorer', 'the name it was started under');
  assert.equal(main.subagents, 1, 'the session its task call started is a subagent');
  assert.equal(sub.busy, false, "agent_end ends a subagent's turn");
  const mainEvents = await getJson('/api/events?session=omp-main');
  assert.equal(mainEvents.filter(event => event.event === 'Stop').length, 1, "the main session's turn ends at session_stop only");
  assert.equal(main.busy, false);
  // the subagent runs in its parent's process: that process is its parent's, and Focus and its tile on Home are its parent's
  const { canFindAgents } = require(path.join(ROOT, 'server', 'lib', 'building-blocks', 'agent-window.js'));
  const startOf = async id => (await getJson(`/api/events?session=${id}`)).find(event => event.event === 'SessionStart');
  assert.equal((await startOf('omp-main')).pid, canFindAgents ? process.pid : undefined);
  assert.equal((await startOf('omp-sub')).pid, undefined);
  assert.equal(sub.canFocus, false);
});

// ---- the Context view, from the agent's own session file (shaped as pi's docs and omp's real files give it)
const writeJsonl = (file, rows) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
};
const entry = (id, parentId, fields) => ({ id, parentId, timestamp: '2026-11-24T10:00:00.000Z', ...fields });
const usage = (input, output) => ({ input, output, cacheRead: 0, cacheWrite: 0, totalTokens: input + output });

test("a pi session's Context comes from its session file: the active branch, prompt, tools and changes", async () => {
  const file = path.join(DATA_DIR, 'pi-agent', 'sessions', '--work--', '2026-11-24T10-00-00-000Z_pi-ctx.jsonl');
  writeJsonl(file, [
    { type: 'session', version: 3, id: 'pi-ctx', timestamp: '2026-11-24T10:00:00.000Z', cwd: '/work' },
    entry('s1', null, { type: 'message', message: { role: 'system', content: '', sections: { preamble: 'You are pi.', rules: 'Be brief.',
      project_context: '<project_instructions path="/work/AGENTS.md">\nUse tabs.\n</project_instructions>' },
      toolsAdded: [{ name: 'read', description: 'Read a file', parameters: { type: 'object' } }, { name: 'bash', description: 'Run a command', parameters: {} }] } }),
    entry('u1', 's1', { type: 'message', message: { role: 'user', content: [{ type: 'text', text: 'first try' }] } }),
    entry('a1', 'u1', { type: 'message', message: { role: 'assistant', content: [{ type: 'text', text: 'abandoned answer' }], model: 'm1', usage: usage(900, 5) } }),
    // /tree: a new branch from the system message, which is the active one
    entry('u2', 's1', { type: 'message', message: { role: 'user', content: [{ type: 'text', text: 'second try' }] } }),
    entry('a2', 'u2', { type: 'message', message: { role: 'assistant', model: 'm1', usage: { ...usage(1000, 40), cacheRead: 3000 },
      content: [{ type: 'thinking', thinking: 'Look first.' }, { type: 'toolCall', id: 'c1', name: 'bash', arguments: { command: 'ls' } }] } }),
    entry('r1', 'a2', { type: 'message', message: { role: 'toolResult', toolCallId: 'c1', toolName: 'bash', content: [{ type: 'text', text: 'src' }], isError: false } }),
    entry('s2', 'r1', { type: 'message', message: { role: 'system', content: '', sections: { rules: null, skills: '<skills>x</skills>' }, toolsRemoved: [{ name: 'read' }] } }),
    entry('k1', 's2', { type: 'compaction', summary: 'Listed src.', firstKeptEntryId: 'r1', tokensBefore: 4000 }),
    entry('a3', 'k1', { type: 'message', message: { role: 'assistant', content: [{ type: 'text', text: 'Done.' }], model: 'm1', usage: usage(500, 3) } }),
  ]);
  const pi = fakeHarness('pi');
  pi.fire('session_start', { reason: 'startup' }, ctxOf('pi-ctx', { file }));
  await sessionById('pi-ctx');
  const context = await getJson('/api/context?session=pi-ctx');
  assert.equal(context.error, undefined, context.error);
  assert.equal(context.agent, 'pi');
  assert.equal(context.system, 'You are pi.\n\n<project_instructions path="/work/AGENTS.md">\nUse tabs.\n</project_instructions>\n\n<skills>x</skills>',
    'the sections as patched: rules removed, skills added');
  assert.deepEqual(context.instructions, [{ path: '/work/AGENTS.md', type: null, content: 'Use tabs.' }]);
  assert.deepEqual(context.tools.map(tool => tool.name), ['bash']);
  assert.deepEqual(context.tools[0], { name: 'bash', description: 'Run a command', schema: {} });
  const items = context.items.map(item => [item.kind, item.text ?? item.name ?? item.ctx]);
  assert.deepEqual(items, [
    ['user', 'second try'], ['step', 4000], ['thinking', 'Look first.'], ['call', 'bash'], ['result', 'src'],
    ['attachment', '[rules removed]\n\n[skills]\n<skills>x</skills>\n\n[tools removed] read'],
    ['compact', undefined], ['summary', 'Listed src.'], ['step', 500], ['text', 'Done.'],
  ], 'the abandoned branch stays out');
  assert.equal(context.items.find(item => item.kind === 'call').id, context.items.find(item => item.kind === 'result').id);
  assert.equal(context.items.find(item => item.kind === 'compact').preTokens, 4000);
  assert.deepEqual(context.subagents, {});
});

test("an omp session's Context lists its tools by name and nests each subagent under the call that started it", async () => {
  const file = path.join(DATA_DIR, 'omp-agent', 'sessions', '-work', '2026-11-24T10-00-00-000Z_omp-ctx.jsonl');
  writeJsonl(file, [
    { type: 'title', v: 1, title: '' },
    { type: 'session', version: 3, id: 'omp-ctx', timestamp: '2026-11-24T10:00:00.000Z', cwd: '/work' },
    entry('m0', null, { type: 'model_change', model: 'anthropic/claude-opus-5-5' }),
    entry('d0', 'm0', { type: 'custom', customType: 'date-cwd-reminder', data: { reminder: '<system-reminder>Today: 2026-11-24</system-reminder>' } }),
    entry('u1', 'd0', { type: 'message', message: { role: 'user', content: [{ type: 'text', text: 'map the repo' }] } }),
    entry('x1', 'u1', { type: 'custom', customType: 'system-prompt-digest', data: 'abc123' }),
    entry('a1', 'x1', { type: 'message', message: { role: 'assistant', model: 'claude-opus-5-5', usage: usage(17000, 60),
      requestControls: { tools: { active: ['read', 'bash', 'task'] } },
      content: [{ type: 'toolCall', id: 'call-task', name: 'task', arguments: { tasks: [{ name: 'Scout', agent: 'explore', task: 'list modules' }] } }] } }),
    entry('r1', 'a1', { type: 'message', message: { role: 'toolResult', toolCallId: 'call-task', toolName: 'task', content: [{ type: 'text', text: 'Spawned agent `Scout`.' }], isError: false } }),
    entry('e1', 'r1', { type: 'custom', customType: 'tool_execution_start', data: { toolCallId: 'x' } }),
  ]);
  writeJsonl(path.join(path.dirname(file), '2026-11-24T10-00-00-000Z_omp-ctx', 'Scout.jsonl'), [
    { type: 'session', version: 3, id: 'omp-ctx-sub', timestamp: '2026-11-24T10:00:01.000Z', cwd: '/work', parentSession: file },
    entry('i1', null, { type: 'session_init', systemPrompt: ['You are a scout.', 'Read only.'], tools: ['read', 'grep'], agent: 'explore' }),
    entry('su', 'i1', { type: 'message', message: { role: 'user', content: [{ type: 'text', text: 'list modules' }] } }),
    entry('sa', 'su', { type: 'message', message: { role: 'assistant', content: [{ type: 'text', text: 'Three modules.' }], model: 'claude-haiku-5-5',
      usage: usage(11000, 5), requestControls: { tools: { active: ['read', 'grep'] } } } }),
  ]);
  const omp = fakeHarness('omp');
  omp.fire('session_start', {}, ctxOf('omp-ctx', { file }));
  await sessionById('omp-ctx');
  const context = await getJson('/api/context?session=omp-ctx');
  assert.equal(context.error, undefined, context.error);
  assert.equal(context.system, null, 'omp keeps only a digest of the main prompt');
  assert.deepEqual(context.tools, ['read', 'bash', 'task'].map(name => ({ name, description: '', schema: null })));
  assert.equal(context.measured, null, 'nothing to measure without the prompt');
  assert.deepEqual(context.items.map(item => item.kind), ['attachment', 'user', 'step', 'call', 'result']);
  assert.equal(context.items[0].label, 'date-cwd-reminder');
  const scout = context.subagents.Scout;
  assert.deepEqual([scout.type, scout.toolUseId, scout.system], ['explore', 'call-task', 'You are a scout.\n\nRead only.']);
  assert.deepEqual(scout.tools.map(tool => tool.name), ['read', 'grep']);
  assert.deepEqual(scout.items.map(item => [item.kind, item.text ?? item.ctx]), [['user', 'list modules'], ['step', 11000], ['text', 'Three modules.']]);
});

test("omp's system prompt, which its file keeps only as a digest, comes from the extension, with its AGENTS.md", async () => {
  const file = path.join(DATA_DIR, 'omp-agent', 'sessions', '-proj', '2026-11-24T11-00-00-000Z_omp-prompt.jsonl');
  writeJsonl(file, [
    { type: 'session', version: 3, id: 'omp-prompt', timestamp: '2026-11-24T11:00:00.000Z', cwd: '/proj' },
    entry('u1', null, { type: 'message', message: { role: 'user', content: [{ type: 'text', text: 'codeword?' }] } }),
    entry('x1', 'u1', { type: 'custom', customType: 'system-prompt-digest', data: 'c39a34b9' }),
    entry('a1', 'x1', { type: 'message', message: { role: 'assistant', content: [{ type: 'text', text: 'BLUE-HERON' }], model: 'm', usage: usage(9000, 4) } }),
  ]);
  const long = 'x'.repeat(9000); // longer than one field of the log: kept in parts
  const systemPrompt = ['You are omp.', '<skills>\n- aspire: Aspire router.\n- deploy: Ship it.\n</skills>',
    '<project-context>\n<file path="/proj/AGENTS.md">\nThe codeword is BLUE-HERON.\n</file>\n</project-context>', long];
  const omp = fakeHarness('omp');
  const ctx = ctxOf('omp-prompt', { file });
  omp.fire('session_start', {}, ctx);
  omp.fire('before_agent_start', { reason: 'prompt', prompt: 'codeword?', systemPrompt }, ctx);
  omp.fire('before_agent_start', { reason: 'prompt', prompt: 'again?', systemPrompt }, ctx); // the same prompt: not again
  await waitFor(async () => (await getJson('/api/events?session=omp-prompt')).filter(event => event.event === 'UserPromptSubmit').length === 2);
  const loads = (await getJson('/api/events?session=omp-prompt')).filter(event => event.event === 'InstructionsLoaded');
  assert.equal(loads.length, 1, 'recorded when it changes');
  assert.deepEqual(loads[0].data.files, ['/proj/AGENTS.md']);
  assert.equal(loads[0].category, 'context');
  const context = await getJson('/api/context?session=omp-prompt');
  assert.equal(context.system, systemPrompt.join('\n\n'), 'whole, from its parts');
  assert.deepEqual(context.instructions, [{ path: '/proj/AGENTS.md', type: null, content: 'The codeword is BLUE-HERON.' }]);
  assert.deepEqual(context.skills, [{ name: 'aspire', description: 'Aspire router.' }, { name: 'deploy', description: 'Ship it.' }], 'from the list in its prompt');
});

test("the extension records the thinking level, the model's tools, pi's skills and the MCP servers, and the Context view shows them", async () => {
  const api = {
    getThinkingLevel: () => 'high',
    getActiveTools: () => ['read', 'mcp__docs_search'],
    getAllTools: () => [
      { name: 'read', description: 'Read a file', parameters: { type: 'object' } },
      { name: 'bash', description: 'Run a command', parameters: {} }, // registered, but not given to the model
      // omp's schemas are arktype types: functions that convert themselves to JSON Schema
      { name: 'mcp__docs_search', description: 'Search the docs', mcpServerName: 'docs',
        parameters: Object.assign(() => true, { toJsonSchema: () => ({ type: 'object', properties: { query: { type: 'string' } } }) }) },
    ],
    getMcpServers: () => [{ name: 'idle', config: {} }],
  };
  const file = path.join(DATA_DIR, 'pi-agent', 'sessions', '--work-app--', '2026-11-30T10-00-00-000Z_pi-api.jsonl');
  writeJsonl(file, [
    { type: 'session', version: 3, id: 'pi-api', timestamp: '2026-11-30T10:00:00.000Z', cwd: '/work/app' },
    entry('u1', null, { type: 'message', message: { role: 'user', content: [{ type: 'text', text: 'hi' }] } }),
    entry('a1', 'u1', { type: 'message', message: { role: 'assistant', content: [{ type: 'text', text: 'Hi.' }], model: 'm', usage: usage(3000, 2) } }),
  ]);
  const pi = fakeHarness('pi', api);
  const ctx = ctxOf('pi-api', { file });
  pi.fire('session_start', { reason: 'startup' }, { ...ctx, model: { provider: 'unknown', id: 'unknown' } }); // no model picked yet
  pi.fire('before_agent_start', {
    messageType: 'user', prompt: 'hi',
    systemPrompt: 'You are pi.\n<project_instructions path="/work/app/AGENTS.md">\nUse tabs.\n</project_instructions>',
    systemPromptOptions: { skills: [{ name: 'deploy', description: 'Ship it', filePath: '/skills/deploy/SKILL.md' }] },
  }, ctx);
  pi.fire('message_end', { message: reply({ responseId: 'api-1', stopReason: 'stop', content: [{ type: 'text', text: 'Hi.' }] }) }, ctx);
  pi.fire('thinking_level_select', { level: 'low', previousLevel: 'high' }, ctx);
  await waitFor(async () => (await getJson('/api/events?session=pi-api')).some(event => event.native?.event === 'thinking_level_select'));

  const events = await getJson('/api/events?session=pi-api');
  const byName = name => events.find(event => event.event === name);
  assert.equal(byName('SessionStart').data.model, null, 'pi\'s "unknown" placeholder is no model');
  const loaded = byName('InstructionsLoaded').data;
  assert.deepEqual(loaded.tools.map(tool => tool.name), ['read', 'mcp__docs_search'], 'the tools the model gets');
  assert.deepEqual(loaded.tools[1].schema, { type: 'object', properties: { query: { type: 'string' } } }, 'a callable schema, as JSON Schema');
  assert.deepEqual(loaded.skills, [{ name: 'deploy', description: 'Ship it', location: '/skills/deploy/SKILL.md' }]);
  assert.deepEqual(loaded.mcp_servers, [{ name: 'idle', tools: [] }, { name: 'docs', tools: ['mcp__docs_search'] }]);
  assert.equal(byName('UserPromptSubmit').data.effort, 'high');
  assert.equal(byName('ModelStep').data.effort, 'high');
  assert.equal((await sessionById('pi-api')).effort, 'low', 'a thinking level switch');

  const context = await getJson('/api/context?session=pi-api');
  assert.equal(context.error, undefined, context.error);
  assert.deepEqual(context.instructions, [{ path: '/work/app/AGENTS.md', type: 'Project', content: 'Use tabs.' }], "a file in the session's folder is the project's");
  assert.deepEqual(context.skills, [{ name: 'deploy', description: 'Ship it' }]);
  assert.deepEqual(context.mcp, [{ name: 'idle', description: '' }, { name: 'docs', description: 'mcp__docs_search' }]);
  assert.deepEqual(context.tools.map(tool => [tool.name, tool.description]), [['read', 'Read a file'], ['mcp__docs_search', 'Search the docs']],
    'from the extension, as the file has none');
});

test('an omp subagent is linked to the task call that started it, though the call returned first and its session has an API of its own', async () => {
  const observer = require(EXTENSION).forAgent('omp'); // what omp loads once, and calls with each session's API
  const harness = () => {
    const handlers = new Map();
    observer({ on: (name, handler) => handlers.set(name, [...(handlers.get(name) || []), handler]) });
    return (name, event, ctx) => (handlers.get(name) || []).forEach(handler => handler({ type: name, ...event }, ctx));
  };
  const main = harness(), sub = harness();
  const mainCtx = ctxOf('omp-async-main');
  const subCtx = ctxOf('omp-async-sub', {
    file: '/sessions/2026-11-30_omp-async-main/Pigeon.jsonl',
    header: { type: 'session', id: 'omp-async-sub', parentSession: '/sessions/2026-11-30_omp-async-main.jsonl' },
  });
  main('session_start', {}, mainCtx);
  main('before_agent_start', { reason: 'prompt', prompt: 'spawn one', systemPrompt: [] }, mainCtx);
  // omp 19.3: the call returns at once, naming the subagent; a wait call waits for it
  main('tool_execution_start', { toolCallId: 'task-async', toolName: 'task', args: { tasks: [{ agent: 'task', task: 'ls' }] } }, mainCtx);
  main('tool_execution_end', { toolCallId: 'task-async', toolName: 'task', result: { content: [{ type: 'text', text: 'Spawned agent `Pigeon` (job `Pigeon`).' }] }, isError: false }, mainCtx);
  sub('session_start', {}, subCtx);
  sub('before_agent_start', { reason: 'prompt', prompt: 'ls', systemPrompt: [] }, subCtx);
  const subagent = await sessionById('omp-async-sub');
  assert.deepEqual([subagent.parent?.id, subagent.parent?.callId], ['omp-async-main', 'task-async']);
});

test('an omp subagent that starts before its task call is recorded is linked to the call by its later events, and counted', async () => {
  const observer = require(EXTENSION).forAgent('omp');
  const harness = () => {
    const handlers = new Map();
    observer({ on: (name, handler) => handlers.set(name, [...(handlers.get(name) || []), handler]) });
    return (name, event, ctx) => (handlers.get(name) || []).forEach(handler => handler({ type: name, ...event }, ctx));
  };
  const main = harness(), sub = harness();
  const mainCtx = ctxOf('omp-early-main');
  const subCtx = ctxOf('omp-early-sub', {
    file: '/sessions/2026-12-01_omp-early-main/Early.jsonl',
    header: { type: 'session', id: 'omp-early-sub', parentSession: '/sessions/2026-12-01_omp-early-main.jsonl' },
  });
  main('session_start', {}, mainCtx);
  main('before_agent_start', { reason: 'prompt', prompt: 'spawn two', systemPrompt: [] }, mainCtx);
  sub('session_start', {}, subCtx); // omp 19.3 with parallel tasks: the subagent's first events come first
  main('tool_execution_start', { toolCallId: 'task-early', toolName: 'task', args: { tasks: [{ name: 'Early', agent: 'task', task: 'ls' }] } }, mainCtx);
  sub('before_agent_start', { reason: 'prompt', prompt: 'ls', systemPrompt: [] }, subCtx);
  const subagent = await waitFor(async () => { const session = await sessionById('omp-early-sub'); return session.parent?.callId && session; });
  assert.equal(subagent.parent.callId, 'task-early');
  assert.equal(subagent.agentType, 'Early');
  const parent = await waitFor(async () => { const session = await sessionById('omp-early-main'); return session.subagents === 1 && session; });
  assert.equal(parent.subagents, 1);
});

test("an omp subagent's prompt doesn't take the stale thinking level omp still answers then: its model steps give the one it runs at", () => {
  const omp = recordedTranslator('omp', {});
  let level = 'high';
  const api = { getThinkingLevel: () => level };
  const mainCtx = ctxOf('omp-level-main');
  const subCtx = ctxOf('omp-level-sub', {
    file: '/sessions/2026-12-01_omp-level-main/Scout.jsonl',
    header: { type: 'session', id: 'omp-level-sub', parentSession: '/sessions/2026-12-01_omp-level-main.jsonl' },
  });
  omp.fire('session_start', {}, mainCtx, api);
  omp.fire('before_agent_start', { reason: 'prompt', prompt: 'spawn one', systemPrompt: [] }, mainCtx, api);
  omp.fire('session_start', {}, subCtx, api);
  omp.fire('before_agent_start', { reason: 'prompt', prompt: 'ls', systemPrompt: [] }, subCtx, api); // omp still says 'high' here
  level = 'low';
  omp.fire('message_end', { message: reply({ responseId: 'level-1', stopReason: 'stop', content: [{ type: 'text', text: 'done' }] }) }, subCtx, api);
  assert.equal(omp.eventsOf('omp-level-main', 'UserPromptSubmit')[0].data.effort, 'high');
  assert.equal(omp.eventsOf('omp-level-sub', 'UserPromptSubmit')[0].data.effort, undefined);
  assert.equal(omp.eventsOf('omp-level-sub', 'ModelStep')[0].data.effort, 'low');
});

test('a pi or omp session started from another agent stays linked to it, though it names itself for what it runs', () => {
  const env = { OBSERVER_PARENT_AGENT: 'opencode', OBSERVER_PARENT_SESSION: 'oc-1' }; // as OpenCode's bash tool passes them
  const pi = recordedTranslator('pi', env);
  pi.fire('session_start', { reason: 'startup' }, ctxOf('pi-child'));
  pi.fire('before_agent_start', { prompt: 'hi' }, ctxOf('pi-child'));
  assert.deepEqual([env.OBSERVER_PARENT_AGENT, env.OBSERVER_PARENT_SESSION], ['pi', 'pi-child'], 'what it runs is linked to it');
  for (const event of pi.eventsOf('pi-child')) assert.deepEqual(event.parents, [{ agent: 'opencode', session_id: 'oc-1' }], event.event);
  pi.fire('session_start', { reason: 'new' }, ctxOf('pi-child-2')); // /new: the same process, still started from OpenCode
  assert.deepEqual(pi.eventsOf('pi-child-2', 'SessionStart')[0].parents, [{ agent: 'opencode', session_id: 'oc-1' }]);
});

test('a step pi reports as free costs 0, and only one with no cost is left to be estimated', () => {
  const pi = recordedTranslator('pi', {});
  pi.fire('session_start', {}, ctxOf('pi-free'));
  pi.fire('message_end', { message: reply({ responseId: 'free', usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } } }) }, ctxOf('pi-free'));
  pi.fire('message_end', { message: reply({ responseId: 'unpriced', usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 } }) }, ctxOf('pi-free'));
  assert.deepEqual(pi.eventsOf('pi-free', 'ModelStep').map(step => step.data.cost), [0, null]);
});

test('an omp /fork is a session of its own, not a subagent of the session it was forked from', () => {
  const omp = recordedTranslator('omp', {});
  const forkCtx = ctxOf('omp-fork', {
    file: '/sessions/2026-11-30T10-00-00-000Z_omp-fork.jsonl',
    header: { type: 'session', id: 'omp-fork', parentSession: '/sessions/2026-11-30T09-00-00-000Z_omp-orig.jsonl' },
  });
  omp.fire('session_start', { reason: 'fork' }, forkCtx);
  omp.fire('before_agent_start', { prompt: 'go on', systemPrompt: [] }, forkCtx);
  omp.fire('agent_end', { messages: [], willContinue: false }, forkCtx);
  omp.fire('session_stop', { messages: [] }, forkCtx);
  const [start] = omp.eventsOf('omp-fork', 'SessionStart');
  assert.equal(start.data.agent_type, null);
  assert.equal(start.parents, undefined);
  assert.equal(omp.eventsOf('omp-fork', 'Stop').length, 1, 'one Stop per turn: session_stop, as for any main session');
});

test('after /new, an omp subagent without a session file nests under the new session and its task call', () => {
  const omp = recordedTranslator('omp', {});
  omp.fire('session_start', {}, ctxOf('omp-first'));
  omp.fire('session_start', { reason: 'new' }, ctxOf('omp-second'));
  omp.fire('tool_execution_start', { toolCallId: 'task-2', toolName: 'task', args: { tasks: [{ name: 'Worker', task: 'ls' }] } }, ctxOf('omp-second'));
  const subCtx = ctxOf('omp-tmp-sub', { file: '/tmp/omp-task-abc/Worker.jsonl', header: { type: 'session', id: 'omp-tmp-sub' } });
  omp.fire('session_start', {}, subCtx);
  assert.deepEqual(omp.eventsOf('omp-tmp-sub', 'SessionStart')[0].parents, [{ agent: 'omp', session_id: 'omp-second', tool_call_id: 'task-2' }]);
});

test('an omp subagent started by another subagent nests under that subagent and its task call', () => {
  // omp names a subagent's file after its task, not its session id: <parent file without .jsonl>/<task name>.jsonl
  const omp = recordedTranslator('omp', {});
  const mainFile = '/sessions/2026-11-30T09-00-00-000Z_omp-nest-main.jsonl';
  const childFile = '/sessions/2026-11-30T09-00-00-000Z_omp-nest-main/Orca.jsonl';
  const mainCtx = ctxOf('omp-nest-main', { file: mainFile });
  const childCtx = ctxOf('omp-nest-child', { file: childFile, header: { type: 'session', id: 'omp-nest-child', parentSession: mainFile } });
  const grandchildCtx = ctxOf('omp-nest-grandchild', {
    file: '/sessions/2026-11-30T09-00-00-000Z_omp-nest-main/Orca/Heron.jsonl',
    header: { type: 'session', id: 'omp-nest-grandchild', parentSession: childFile },
  });
  omp.fire('session_start', {}, mainCtx);
  omp.fire('tool_execution_start', { toolCallId: 'task-main', toolName: 'task', args: { tasks: [{ name: 'Orca', task: 'look' }] } }, mainCtx);
  omp.fire('session_start', {}, childCtx);
  omp.fire('tool_execution_start', { toolCallId: 'task-child', toolName: 'task', args: { tasks: [{ name: 'Heron', task: 'look closer' }] } }, childCtx);
  omp.fire('session_start', {}, grandchildCtx);
  assert.deepEqual(omp.eventsOf('omp-nest-child', 'SessionStart')[0].parents, [{ agent: 'omp', session_id: 'omp-nest-main', tool_call_id: 'task-main' }]);
  // (the main session, which the environment names too, started first: the server takes the subagent as the direct parent)
  assert.deepEqual(omp.eventsOf('omp-nest-grandchild', 'SessionStart')[0].parents.at(-1), { agent: 'omp', session_id: 'omp-nest-child', tool_call_id: 'task-child' });
});

test('in a long omp session, the system prompt recorded once at the start outlives the older events the server trims', () => {
  const { ingest, sessions } = require(path.join(ROOT, 'server', 'lib', 'features', 'sessions', 'sessions.js'));
  const { MAX_EVENTS_PER_SESSION } = require(path.join(ROOT, 'server', 'lib', 'building-blocks', 'config.js'));
  const { piSessionContext } = require(path.join(ROOT, 'server', 'lib', 'agents', 'pi', 'context.js'));
  const file = path.join(DATA_DIR, 'omp-agent', 'sessions', '-proj', '2026-11-24T12-00-00-000Z_omp-long.jsonl');
  writeJsonl(file, [
    { type: 'session', version: 3, id: 'omp-long', timestamp: '2026-11-24T12:00:00.000Z', cwd: '/proj' },
    entry('u1', null, { type: 'message', message: { role: 'user', content: [{ type: 'text', text: 'go' }] } }),
    entry('x1', 'u1', { type: 'custom', customType: 'system-prompt-digest', data: 'c39a34b9' }),
    entry('a1', 'x1', { type: 'message', message: { role: 'assistant', content: [{ type: 'text', text: 'done' }], model: 'm', usage: usage(9000, 4) } }),
  ]);
  let clock = Date.parse('2026-11-24T12:00:00.000Z');
  const send = (name, data) => ingest({ ts: new Date((clock += 1000)).toISOString(), event: name, session_id: 'omp-long', agent: 'omp', data: { hook_event_name: name, cwd: '/proj', ...data } });
  send('SessionStart', { transcript_path: file });
  send('InstructionsLoaded', { file_path: 'system prompt', system_prompt_parts: ['You are ', 'omp.'], tools: [{ name: 'read', description: 'Reads a file.' }] });
  for (let index = 0; index <= MAX_EVENTS_PER_SESSION; index++) send('ModelText', { kind: 'text', text: `step ${index}` });
  const session = sessions.get('omp-long');
  assert.ok(!session.events.some(event => event.event === 'InstructionsLoaded'), 'trimmed from its events');
  const context = piSessionContext(session);
  assert.equal(context.system, 'You are omp.');
  assert.deepEqual(context.tools.map(tool => [tool.name, tool.description]), [['read', 'Reads a file.']]);
});

test("a missing session file says so instead of failing", async () => {
  const context = await getJson('/api/context?session=pi-sess-1'); // its fake file doesn't exist
  assert.match(context.error, /pi session file not found/);
});

test('what a pi session runs names it as its parent', () => {
  assert.deepEqual(parentAfterOmp, ['omp', 'omp-main'], 'the latest main session in this process, not its subagent');
  const hook = require(path.join(ROOT, 'scripts', 'hook.js'));
  assert.deepEqual(hook.parentSessions('claude-child', { OBSERVER_PARENT_AGENT: 'pi', OBSERVER_PARENT_SESSION: 'pi-sess-1' }),
    [{ agent: 'pi', session_id: 'pi-sess-1' }]);
});

test('setup-pi.js installs a one-line loader for pi and omp, and removes only its own', async () => {
  const env = { ...process.env, PI_CODING_AGENT_DIR: path.join(AGENT_HOME, 'pi'), OMP_AGENT_DIR: path.join(AGENT_HOME, 'omp') };
  const run = (...args) => spawnSync(process.execPath, [SETUP, ...args], { env, encoding: 'utf8', timeout: 10000 });
  const piFile = path.join(AGENT_HOME, 'pi', 'extensions', 'session-observer.js');
  const ompFile = path.join(AGENT_HOME, 'omp', 'extensions', 'session-observer.js');

  assert.equal(run('pi', 'omp').status, 0);
  assert.match(fs.readFileSync(ompFile, 'utf8'), /\.forAgent\("omp"\);/);
  const loaded = await import(asModuleUrl(piFile));
  assert.equal(typeof loaded.default, 'function', "an ES module's default export: what pi and omp take as the extension");
  assert.equal(run('pi', 'omp').status, 0, 'running it again replaces its own files');

  assert.equal(run('--remove', 'pi').status, 0);
  assert.ok(fs.existsSync(ompFile));

  fs.writeFileSync(piFile, 'module.exports = () => {};\n', { flag: 'wx' }); // fails if --remove left the loader
  assert.equal(run('pi').status, 1, "someone else's file is not overwritten");
  assert.equal(run('--remove', 'pi').status, 1);
  assert.equal(fs.readFileSync(piFile, 'utf8'), 'module.exports = () => {};\n');
  assert.equal(run('nope').status, 1);
});

test('a loader whose copy of Session Observer has gone loads as an extension that does nothing', async () => {
  const { loaderSource } = require(path.join(ROOT, 'server', 'lib', 'agents', 'pi', 'setup.js'));
  const file = path.join(AGENT_HOME, 'moved', 'session-observer.js');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, loaderSource('omp', null, 'test', path.join(AGENT_HOME, 'gone', 'extension.js')));
  const loaded = await import(asModuleUrl(file)); // an update deleted the folder it names: no import error
  assert.equal(typeof loaded.default, 'function');
  assert.doesNotThrow(() => loaded.default({ on: () => { throw new Error('subscribed'); } }));
});

test('setup-pi.js --data-dir makes the extension log there, unless OBSERVER_DATA_DIR says otherwise', () => {
  const env = { ...process.env, OMP_AGENT_DIR: path.join(AGENT_HOME, 'omp-data') };
  delete env.OBSERVER_DATA_DIR;
  const logDir = path.join(AGENT_HOME, 'logs');
  const installed = spawnSync(process.execPath, [SETUP, 'omp', '--data-dir', logDir], { env, encoding: 'utf8', timeout: 10000 });
  assert.equal(installed.status, 0, installed.stderr);
  const file = path.join(AGENT_HOME, 'omp-data', 'extensions', 'session-observer.js');
  // what the agent's process sees once the extension is loaded
  const dataDirAfterLoad = extraEnv => spawnSync(process.execPath, ['--input-type=module', '-e',
    `await import(${JSON.stringify(asModuleUrl(file))}); console.log(process.env.OBSERVER_DATA_DIR);`],
    { env: { ...env, ...extraEnv }, encoding: 'utf8', timeout: 10000 }).stdout.trim();
  assert.equal(dataDirAfterLoad({}), logDir);
  assert.equal(dataDirAfterLoad({ OBSERVER_DATA_DIR: '/elsewhere' }), '/elsewhere');
  assert.equal(spawnSync(process.execPath, [SETUP, 'omp', '--data-dir'], { env, encoding: 'utf8', timeout: 10000 }).status, 1);
});

// ---- usage limits

const inAnHour = Math.floor(Date.now() / 1000) + 3600;
const claudeHeaders = { 'anthropic-ratelimit-unified-5h-utilization': '0.42', 'anthropic-ratelimit-unified-5h-reset': String(inAnHour) };

test('a provider\'s response headers give the limits of pi and of omp, and no other header is kept', async () => {
  for (const agent of ['pi', 'omp']) {
    const { fire } = fakeHarness(agent);
    const secrets = { 'request-id': 'req-secret-1', 'set-cookie': 'session=secret-2', 'anthropic-organization-id': 'org-secret-3' };
    fire('after_provider_response', { status: 200, headers: { ...claudeHeaders, ...secrets } }, ctxOf(`${agent}-limits`));
    const limit = (await getJson('/api/limits')).find(each => each.agent === agent);
    assert.deepEqual([limit.provider, limit.id, limit.usedPercent, limit.resetsAt, limit.source, limit.reached],
      ['anthropic', '5h', 42, new Date(inAnHour * 1000).toISOString(), 'headers', false]);
  }
  const files = fs.readdirSync(DATA_DIR, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile());
  const written = files.map(entry => fs.readFileSync(path.join(entry.parentPath ?? entry.path, entry.name), 'utf8')).join('\n');
  assert.doesNotMatch(written, /secret-[123]/);
  assert.doesNotMatch(written, /anthropic-ratelimit|after_provider_response/, 'and the event is not in the log');
});

test('the headers of a ChatGPT account give its windows by their length', () => {
  const headers = { 'X-Codex-Primary-Used-Percent': '42', 'x-codex-primary-window-minutes': '300', 'x-codex-primary-reset-at': String(inAnHour),
    'x-codex-secondary-used-percent': '7', 'x-codex-secondary-window-minutes': '10080' };
  assert.deepEqual(responseLimits('pi', { status: 200, headers }).map(limit => [limit.provider, limit.id, limit.usedPercent, limit.resetsAt]),
    [['openai', '5h', 42, new Date(inAnHour * 1000).toISOString()], ['openai', '7d', 7, null]]);
  assert.deepEqual(responseLimits('pi', { status: 200, headers: { 'x-codex-secondary-used-percent': '0', 'x-codex-secondary-window-minutes': '0' } }), []);
});

test('a provider with no limit headers gives no limit, and nothing breaks', () => {
  for (const event of [{ status: 200, headers: { 'content-type': 'text/event-stream' } }, { status: 200, headers: {} }, { status: 200 }, {},
    { status: 200, headers: { 'anthropic-ratelimit-unified-5h-utilization': 'soon' } }]) assert.deepEqual(responseLimits('pi', event), []);
});

test('a refused request shows the full limit as reached, and not one with room left', () => {
  const headers = { ...claudeHeaders, 'anthropic-ratelimit-unified-5h-utilization': '1.02', 'anthropic-ratelimit-unified-7d-utilization': '0.57' };
  const of = status => responseLimits('omp', { status, headers }).map(limit => [limit.id, limit.usedPercent, limit.reached]);
  assert.deepEqual(of(429), [['5h', 102, true], ['7d', 57, false]]);
  assert.deepEqual(of(200), [['5h', 102, false], ['7d', 57, false]]);
});
