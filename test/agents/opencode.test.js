// OpenCode support: its plugin hooks and bus events become contract events (translate.js), and setup-opencode.js
// adds and removes the plugin loader. The recorded sessions run through a real server in test/agents/agents.test.js.
// Zero dependencies — run with `node --test test/agents/opencode.test.js`.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createOpencodeTranslator } = require('../../server/lib/agents/opencode/translate');
const { eventProblems } = require('../../server/lib/building-blocks/event-contract');
const { ingest, sessionSummary } = require('../../server/lib/features/sessions/sessions');
const { createOpencodePlugin } = require('../../server/lib/agents/opencode/capture/plugin');

const SETUP = path.join(__dirname, '..', '..', 'scripts', 'setup-opencode.js');

// a translator whose events land in a list, as the recorder would write them
function translator() {
  const events = [];
  let started = 0;
  const translate = createOpencodeTranslator({
    emit: (event, sessionId, data, options = {}) => {
      const line = { ts: options.ts || '2026-11-27T10:00:00.000Z', event, session_id: sessionId, agent: 'opencode', data: { ...data, session_id: sessionId }, ...(options.native ? { native: options.native } : {}), ...(options.parents?.length ? { parents: options.parents } : {}) };
      events.push(line);
      return line;
    },
    onFirstSession: () => { started++; },
  });
  return { translate, events, started: () => started };
}

const session = (id, extra = {}) => ({ type: 'session.created', properties: { info: { id, directory: '/work', title: 'New session - 2026-11-27T10:00:00.000Z', version: '1.17.8', ...extra } } });
const part = props => ({ type: 'message.part.updated', properties: { part: { sessionID: 's1', messageID: 'm1', ...props } } });

test('a session, its prompt, a tool call and its result become contract events', () => {
  const { translate, events, started } = translator();
  translate.event(session('s1'));
  translate.chatMessage({ sessionID: 's1', agent: 'build', model: { modelID: 'm' } }, { message: {}, parts: [{ type: 'text', text: 'run echo' }] });
  translate.toolBefore({ tool: 'bash', sessionID: 's1', callID: 'c1' }, { args: { command: 'echo hi' } });
  translate.toolAfter({ tool: 'bash', sessionID: 's1', callID: 'c1', args: { command: 'echo hi' } }, { title: 'Echo', output: 'hi\n', metadata: { exit: 0 } });
  translate.event({ type: 'session.idle', properties: { sessionID: 's1' } });
  assert.deepEqual(events.map(event => event.event), ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop']);
  assert.equal(events[1].data.prompt, 'run echo');
  assert.deepEqual([events[2].data.tool_name, events[2].data.tool_input, events[2].data.tool_use_id], ['bash', { command: 'echo hi' }, 'c1']);
  assert.equal(events[3].data.tool_response, 'hi\n');
  assert.equal(started(), 1, 'the dashboard server is started with the first session');
  for (const event of events) {
    assert.deepEqual(eventProblems(event), [], event.event);
    assert.ok(event.native?.event, `${event.event} keeps OpenCode's own event`);
  }
});

test('the name OpenCode gives a session becomes a SessionTitle, once per name; its default name does not', () => {
  const { translate, events } = translator();
  translate.event(session('s1', { title: 'New session - 2026-12-15T10:00:00.000Z' }));
  const updated = title => translate.event({ type: 'session.updated', properties: { info: { id: 's1', directory: '/work', title } } });
  updated('New session - 2026-12-15T10:00:00.000Z');
  updated('Fix login redirect');
  updated('Fix login redirect');
  updated('Fix login redirect loop');
  const titles = events.filter(event => event.event === 'SessionTitle');
  assert.deepEqual(titles.map(event => event.data.title), ['Fix login redirect', 'Fix login redirect loop']);
  for (const event of titles) assert.deepEqual(eventProblems(event), []);
  assert.equal(titles[0].native.event, 'session.updated');
  // a session OpenCode created with a name of its own (a subagent's, from its task) has it from the start
  translate.event(session('s2', { title: 'Child run (@general subagent)' }));
  assert.deepEqual(events.slice(-2).map(event => [event.event, event.data.title]), [['SessionStart', 'Child run (@general subagent)'], ['SessionTitle', 'Child run (@general subagent)']]);
});

test('a model step carries its tokens, the window from chat.params and the calls it asked for, placed at its start', () => {
  const { translate, events } = translator();
  translate.chatParams({ sessionID: 's1', agent: 'build', model: { id: 'gemma', limit: { context: 64000 } } });
  translate.event(part({ id: 'p0', type: 'step-start' }));
  translate.event(part({ id: 'p1', type: 'tool', tool: 'read', callID: 'c1', state: { status: 'pending' } }));
  translate.event(part({ id: 'p1', type: 'tool', tool: 'read', callID: 'c1', state: { status: 'running' } }));
  const finish = part({ id: 'p2', type: 'step-finish', reason: 'tool-calls', cost: 0, tokens: { input: 1000, output: 30, reasoning: 5, cache: { read: 200, write: 10 } } });
  translate.event(finish);
  translate.event(finish); // OpenCode can send a part again: one step
  const steps = events.filter(event => event.event === 'ModelStep');
  assert.equal(steps.length, 1);
  assert.deepEqual(steps[0].data.tokens, { input: 1000, output: 35, cache_read: 200, cache_write: 10, context: 1210 });
  assert.deepEqual([steps[0].data.tools, steps[0].data.tool_ids, steps[0].data.model_context_window, steps[0].data.model], [['read'], ['c1'], 64000, 'gemma']);
  assert.notEqual(steps[0].ts, '2026-11-27T10:00:00.000Z', 'placed at its step-start');
  assert.deepEqual(eventProblems(steps[0]), []);
});

test('the model variant you picked is the thinking level of the prompt and of its model steps', () => {
  const { translate, events } = translator();
  translate.chatMessage({ sessionID: 's1', agent: 'build', model: { modelID: 'gpt' }, variant: 'high' }, { message: {}, parts: [{ type: 'text', text: 'think' }] });
  translate.chatMessage({ sessionID: 's2', agent: 'build', model: { modelID: 'gpt' } }, { message: { model: { modelID: 'gpt', variant: 'max' } }, parts: [{ type: 'text', text: 'v2 message' }] });
  translate.chatMessage({ sessionID: 's3', agent: 'build', model: { modelID: 'gpt' } }, { message: {}, parts: [{ type: 'text', text: 'no variant' }] });
  translate.chatParams({ sessionID: 's1', agent: 'build', model: { id: 'gpt', limit: { context: 64000 } }, message: { model: { variant: 'high' } } }, { options: {} });
  translate.event(part({ id: 'p1', type: 'step-finish', tokens: { input: 10, output: 1 } }));
  translate.chatParams({ sessionID: 's2', agent: 'build', model: { id: 'gpt', limit: { context: 64000 } }, message: {} }, { options: { reasoningEffort: 'low' } });
  translate.event(part({ id: 'p2', sessionID: 's2', type: 'step-finish', tokens: { input: 10, output: 1 } }));
  const prompts = events.filter(event => event.event === 'UserPromptSubmit');
  assert.deepEqual(prompts.map(event => event.data.effort), ['high', 'max', undefined]);
  const steps = events.filter(event => event.event === 'ModelStep');
  assert.deepEqual(steps.map(event => event.data.effort), ['high', 'low'], "from the variant, or the provider's reasoningEffort option");
  for (const event of events) assert.deepEqual(eventProblems(event), [], event.event);
});

test("a step with no variant runs at the model's default: the session goes back to it, and a prompt without one says nothing", () => {
  const { translate, events } = translator();
  const params = variant => translate.chatParams({ sessionID: 's1', agent: 'build', model: { id: 'gpt', limit: { context: 64000 } }, message: { model: { variant } } }, { options: {} });
  const prompt = variant => translate.chatMessage({ sessionID: 's1', agent: 'build', model: { modelID: 'gpt' }, ...(variant && { variant }) }, { message: {}, parts: [{ type: 'text', text: 'go' }] });
  prompt('high');
  params('high');
  translate.event(part({ id: 'p1', messageID: 'm1', type: 'step-finish', tokens: { input: 10, output: 1 } }));
  prompt();
  params();
  translate.event(part({ id: 'p2', messageID: 'm2', type: 'step-finish', tokens: { input: 10, output: 1 } }));
  const steps = events.filter(event => event.event === 'ModelStep');
  assert.deepEqual(steps.map(event => event.data.effort), ['high', null], "the step says it ran at the default");
  for (const event of events) assert.deepEqual(eventProblems(event), [], event.event);

  let second = 0;
  const ts = () => new Date(Date.parse('2026-11-29T10:00:00Z') + 1000 * second++).toISOString();
  const take = event => ingest({ ...event, session_id: 'oc-default', ts: ts(), data: { ...event.data, session_id: 'oc-default' } });
  for (const event of events) take(event);
  const session = sessionSummary(take({ event: 'Stop', agent: 'opencode', data: {} }));
  assert.deepEqual([session.effort, session.efforts], [null, ['high', null]]);

  // Claude Code names its level on its tool calls and Stop, never on a prompt: a prompt without one changes nothing
  const claude = data => ingest({ ts: ts(), event: data.event, session_id: 'cc-level', agent: 'claude', data });
  claude({ event: 'PreToolUse', tool_name: 'Read', effort: { level: 'high' } });
  const after = sessionSummary(claude({ event: 'UserPromptSubmit', prompt: 'next' }));
  assert.deepEqual([after.effort, after.efforts], ['high', ['high']]);
});

test('a failed tool part is a failure, unless its result already came', () => {
  const { translate, events } = translator();
  translate.event(part({ id: 'p1', type: 'tool', tool: 'read', callID: 'c1', state: { status: 'error', input: { filePath: 'x' }, error: 'File not found' } }));
  translate.toolAfter({ tool: 'bash', sessionID: 's1', callID: 'c2', args: {} }, { output: 'ok' });
  translate.event(part({ id: 'p2', type: 'tool', tool: 'bash', callID: 'c2', state: { status: 'error', error: 'late' } }));
  assert.deepEqual(events.map(event => [event.event, event.data.tool_use_id]), [['PostToolUseFailure', 'c1'], ['PostToolUse', 'c2']]);
  assert.equal(events[0].data.error, 'File not found');
});

test("a subagent's session links to the task call that started it", () => {
  const { translate, events } = translator();
  translate.event(session('parent'));
  translate.toolBefore({ tool: 'task', sessionID: 'parent', callID: 'call_task' }, { args: { description: 'Child run', subagent_type: 'general' } });
  translate.event(session('child', { parentID: 'parent', title: 'Child run (@general subagent)' }));
  const child = events.find(event => event.session_id === 'child');
  assert.deepEqual(child.parents, [{ agent: 'opencode', session_id: 'parent', tool_call_id: 'call_task' }]);
});

test("the title generator's call is left out, and the system prompt is recorded once until it changes", () => {
  const { translate, events } = translator();
  translate.systemTransform({ sessionID: 's1' }, { system: ['You are a title generator.'] });
  translate.chatParams({ sessionID: 's1', agent: 'title', model: { id: 'm', limit: { context: 1000 } } });
  translate.systemTransform({ sessionID: 's1' }, { system: ['You are opencode.', 'Always be brief.'] });
  translate.chatParams({ sessionID: 's1', agent: 'build', model: { id: 'm', limit: { context: 64000 } } });
  translate.chatParams({ sessionID: 's1', agent: 'build', model: { id: 'm', limit: { context: 64000 } } });
  const loaded = events.filter(event => event.event === 'InstructionsLoaded');
  assert.equal(loaded.length, 1);
  assert.match(loaded[0].data.system_prompt_parts.join(''), /Always be brief/, 'the whole prompt, in parts the log keeps whole');
});

test('noise is dropped, other session events pass through, and commands see their session', () => {
  const { translate, events } = translator();
  for (const type of ['plugin.added', 'catalog.updated', 'message.part.delta', 'session.status', 'session.diff']) translate.event({ type, properties: { sessionID: 's1' } });
  translate.event({ type: 'todo.updated', properties: { sessionID: 's1', todos: [] } });
  translate.event({ type: 'lsp.updated', properties: {} });
  assert.deepEqual(events.map(event => [event.event, event.data.native_event]), [['AgentEvent', 'todo.updated']]);
  assert.deepEqual(eventProblems(events[0]), []);
  const output = { env: {} };
  translate.shellEnv({ sessionID: 's1', cwd: '/work' }, output);
  assert.deepEqual(output.env, { OBSERVER_PARENT_AGENT: 'opencode', OBSERVER_PARENT_SESSION: 's1' });
});

test('closing OpenCode ends every session it ran', () => {
  const { translate, events } = translator();
  translate.event(session('a'));
  translate.event(session('b'));
  translate.dispose();
  assert.deepEqual(events.filter(event => event.event === 'SessionEnd').map(event => event.session_id), ['a', 'b']);
});

test('the plugin answers every hook OpenCode calls, and an error never reaches OpenCode', async () => {
  const hooks = await createOpencodePlugin()({});
  for (const name of ['event', 'chat.message', 'chat.params', 'tool.execute.before', 'tool.execute.after', 'permission.ask', 'shell.env', 'dispose']) {
    assert.equal(typeof hooks[name], 'function', name);
  }
  await hooks['tool.execute.before'](null, null); // malformed input: swallowed
  await hooks.event({ event: null });
});

test('the plugin loader imports, and does nothing instead of failing when this copy has moved', async () => {
  const { loaderSource } = require('../../server/lib/agents/opencode/setup');
  const { pathToFileURL } = require('node:url');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'so-opencode-loader-'));
  try {
    const write = (name, source) => { const file = path.join(dir, name); fs.writeFileSync(file, source); return pathToFileURL(file).href; };
    const real = await import(write('real.mjs', loaderSource()));
    assert.equal(typeof real.SessionObserver, 'function');
    const moved = await import(write('moved.mjs', loaderSource(path.join(dir, 'gone', 'plugin.js'))));
    assert.deepEqual(await moved.SessionObserver({}), {}, 'a plugin with no hooks');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('setup-opencode.js adds the plugin loader, keeps a file it did not write, and removes its own', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'so-opencode-'));
  const env = { ...process.env, XDG_CONFIG_HOME: home };
  const run = (...args) => spawnSync(process.execPath, [SETUP, ...args], { env, encoding: 'utf8' });
  const loader = path.join(home, 'opencode', 'plugin', 'session-observer.js');
  try {
    assert.equal(run().status, 0);
    const source = fs.readFileSync(loader, 'utf8');
    assert.match(source, /createRequire\(import\.meta\.url\)/);
    assert.match(source, /SessionObserver = createOpencodePlugin\(\);/);
    assert.match(source, /export \{ SessionObserver \};/);
    assert.equal(run('--remove').status, 0);
    assert.throws(() => fs.readFileSync(loader), { code: 'ENOENT' }, 'removed');
    fs.writeFileSync(loader, '// my own plugin', { flag: 'wx' });
    assert.notEqual(run().status, 0, 'a file it did not write is not replaced');
    assert.notEqual(run('--remove').status, 0, 'nor removed');
    assert.equal(fs.readFileSync(loader, 'utf8'), '// my own plugin');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// ---- the Context view, from OpenCode's database (a copy built from fixtures/context-db.json)
const { opencodeSessionContext, databasePathOf } = require('../../server/lib/agents/opencode/context');
const DB_ROWS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'server', 'lib', 'agents', 'opencode', 'fixtures', 'context-db.json'), 'utf8'));
const PARENT = 'ses_de33d44e3ffeQJYNIZqP65DOAN', CHILD = 'ses_de33d4169ffeqrU9f7TyfNv5hk';
// node:sqlite is in Node 22.5 and later; on an older Node these tests are skipped and the view says why instead
const hasSqlite = (() => { try { require('node:sqlite'); return true; } catch { return false; } })();
const NEEDS_SQLITE = { skip: !hasSqlite && 'node:sqlite needs Node 22.5 or later' };

// OpenCode's tables, with only the columns the reader uses
function fixtureDatabase() {
  const { DatabaseSync } = require('node:sqlite');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'so-opencode-db-'));
  const file = path.join(dir, 'opencode.db');
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE session (id TEXT PRIMARY KEY, parent_id TEXT, title TEXT, time_created INTEGER);'
    + 'CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER, data TEXT);'
    + 'CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, data TEXT);');
  for (const row of DB_ROWS.session) db.prepare('INSERT INTO session VALUES (?, ?, ?, ?)').run(row.id, row.parent_id, row.title, row.time_created);
  for (const row of DB_ROWS.message) db.prepare('INSERT INTO message VALUES (?, ?, ?, ?)').run(row.id, row.session_id, row.time_created, row.data);
  for (const row of DB_ROWS.part) db.prepare('INSERT INTO part VALUES (?, ?, ?, ?)').run(row.id, row.message_id, row.session_id, row.data);
  db.close();
  return { dir, file };
}

const recordedSession = (id, file) => ({
  id, model: 'fake-model', context: { tokens: 1200, window: 64000 },
  events: [
    { event: 'SessionStart', data: { opencode_db: file } },
    { event: 'InstructionsLoaded', data: { file_path: 'system prompt', system_prompt_parts: ['You are opencode. ', 'Always be brief.'],
      tools: [{ name: 'bash', description: 'Runs a command.', schema: { type: 'object' } }], skills: [{ name: 'aspire', description: 'Router.' }],
      agents: [{ name: 'general', description: 'General agent' }] } },
  ],
});

test('the Context view reads the conversation from OpenCode\'s database, in the shape the view shows', NEEDS_SQLITE, () => {
  const { dir, file } = fixtureDatabase();
  try {
    const context = opencodeSessionContext(recordedSession(PARENT, file));
    assert.equal(context.error, undefined);
    assert.equal(context.agent, 'opencode');
    assert.equal(context.window, 64000);
    assert.equal(context.system, 'You are opencode. Always be brief.', 'the system prompt the plugin recorded');
    assert.deepEqual(context.tools, [{ name: 'bash', description: 'Runs a command.', schema: { type: 'object' } }], 'as sent to the model (tool.definition)');
    assert.deepEqual([context.skills, context.agents], [[{ name: 'aspire', description: 'Router.' }], [{ name: 'general', description: 'General agent' }]]);
    const kinds = context.items.map(item => item.kind);
    assert.deepEqual(kinds, ['user', 'step', 'call', 'result', 'step', 'text'], 'each step before what it produced');
    const call = context.items.find(item => item.kind === 'call');
    assert.deepEqual([call.name, call.id, call.input.subagent_type], ['task', 'call_task', 'general']);
    assert.deepEqual(context.items.find(item => item.kind === 'step'), { kind: 'step', ts: context.items[1].ts, model: 'fake-model', out: 30, ctx: 1200 });
    assert.match(context.items.at(-1).text, /spike-ok/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a subagent session shows under its parent, linked to the task call that started it', NEEDS_SQLITE, () => {
  const { dir, file } = fixtureDatabase();
  try {
    const { subagents } = opencodeSessionContext(recordedSession(PARENT, file));
    assert.deepEqual(Object.keys(subagents), [CHILD]);
    assert.deepEqual([subagents[CHILD].toolUseId, subagents[CHILD].type, subagents[CHILD].description], ['call_task', 'general', 'Child run']);
    const bash = subagents[CHILD].items.find(item => item.kind === 'call');
    assert.deepEqual([bash.name, bash.input.command], ['bash', 'echo spike-ok']);
    assert.match(subagents[CHILD].items.find(item => item.kind === 'result').text, /spike-ok/, 'the full tool output');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a missing database or session says so instead of failing', NEEDS_SQLITE, () => {
  assert.match(opencodeSessionContext(recordedSession(PARENT, path.join(os.tmpdir(), 'no-such-dir', 'opencode.db'))).error, /not found/);
  const { dir, file } = fixtureDatabase();
  try {
    assert.match(opencodeSessionContext(recordedSession('ses_unknown', file)).error, /not in the OpenCode database/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('on a Node without node:sqlite, the Context view says which Node it needs', { skip: hasSqlite && 'this Node has node:sqlite' }, () => {
  assert.match(opencodeSessionContext(recordedSession(PARENT, path.join(os.tmpdir(), 'opencode.db'))).error, /needs Node 22\.5 or later/);
});

test("the database is the one the plugin recorded, unless OBSERVER_OPENCODE_DB says otherwise", () => {
  const session = recordedSession(PARENT, '/data/opencode/opencode.db');
  assert.equal(databasePathOf(session, {}), '/data/opencode/opencode.db');
  assert.equal(databasePathOf(session, { OBSERVER_OPENCODE_DB: '/elsewhere.db' }), '/elsewhere.db');
  assert.equal(databasePathOf({ events: [] }, { XDG_DATA_HOME: '/xdg' }), path.join('/xdg', 'opencode', 'opencode.db'));
});

// ---- instruction files (AGENTS.md, CLAUDE.md, …), which OpenCode puts in the system prompt
const { instructionFilesOf } = require('../../server/lib/agents/opencode/translate');
const SYSTEM_WITH_FILES = [
  'You are opencode.', '<env>', '  Working directory: /work/app', '</env>',
  'Instructions from: /work/app/AGENTS.md', '# App', 'Always be brief.', '',
  'Instructions from: /home/me/.config/opencode/AGENTS.md', 'Use tabs.',
  'Skills provide specialized instructions and workflows for specific tasks.', '<available_skills>', '</available_skills>',
].join('\n');

test("the instruction files in OpenCode's system prompt are found, each with its own content", () => {
  assert.deepEqual(instructionFilesOf(SYSTEM_WITH_FILES), [
    { path: '/work/app/AGENTS.md', content: '# App\nAlways be brief.' },
    { path: '/home/me/.config/opencode/AGENTS.md', content: 'Use tabs.' },
  ]);
  assert.deepEqual(instructionFilesOf('You are opencode.\nNo files here.'), []);
});

test('each instruction file is recorded on its own, and the Context view lists them', NEEDS_SQLITE, () => {
  const { translate, events } = translator();
  translate.systemTransform({ sessionID: 's1' }, { system: [SYSTEM_WITH_FILES] });
  translate.chatParams({ sessionID: 's1', agent: 'build', model: { id: 'm', limit: { context: 64000 } } });
  const files = events.filter(event => event.event === 'InstructionsLoaded' && event.data.from === 'system prompt');
  assert.deepEqual(files.map(event => event.data.file_path), ['/work/app/AGENTS.md', '/home/me/.config/opencode/AGENTS.md']);
  for (const event of files) assert.deepEqual(eventProblems(event), []);

  const { dir, file } = fixtureDatabase();
  try {
    const context = opencodeSessionContext({ ...recordedSession(PARENT, file), cwd: '/work/app', events: [{ event: 'SessionStart', data: { opencode_db: file } }, ...events] });
    assert.deepEqual(context.instructions, [
      { path: '/work/app/AGENTS.md', type: 'Project', content: '# App\nAlways be brief.' },
      { path: '/home/me/.config/opencode/AGENTS.md', type: null, content: 'Use tabs.' },
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('tool definitions, skills and subagent types are recorded with the system prompt, and older recordings still read', NEEDS_SQLITE, () => {
  const { translate, events } = translator();
  translate.toolDefinition({ toolID: 'bash' }, { description: 'Runs a command.', parameters: { type: 'object' } });
  const taskDescription = ['Launch a subagent.', 'Available agent types:', '- general: General agent', '- explore: Fast search'].join('\n');
  translate.toolDefinition({ toolID: 'task' }, { description: taskDescription, parameters: {} });
  const system = ['You are opencode.', '<available_skills>', '<skill>', '<name>aspire</name>', '<description>Router.</description>', '</skill>', '</available_skills>'].join('\n');
  translate.systemTransform({ sessionID: 's1' }, { system: [system] });
  translate.chatParams({ sessionID: 's1', agent: 'build', model: { id: 'm', limit: { context: 64000 } } });
  const prompt = events.find(event => event.data.file_path === 'system prompt');
  assert.deepEqual(prompt.data.tools.map(tool => tool.name), ['bash', 'task']);
  assert.deepEqual(prompt.data.skills, [{ name: 'aspire', description: 'Router.', location: null }]);
  assert.deepEqual(prompt.data.agents.map(agent => agent.name), ['general', 'explore']);
  assert.deepEqual(eventProblems(prompt), []);

  const { dir, file } = fixtureDatabase();
  try {
    const old = opencodeSessionContext({ id: PARENT, events: [{ event: 'SessionStart', data: { opencode_db: file } }, { event: 'InstructionsLoaded', data: { file_path: 'system prompt', system_prompt: 'Recorded in one field.' } }] }, () => null);
    assert.equal(old.system, 'Recorded in one field.');
    assert.deepEqual(old.tools, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a reasoning part becomes the model's thinking, once, when it ends", () => {
  const { translate, events } = translator();
  translate.event(part({ id: 'r1', type: 'reasoning', text: 'Let me think.', time: { start: 1 } }));
  translate.event(part({ id: 'r1', type: 'reasoning', text: 'Let me think.', time: { start: 1, end: 2 } }));
  translate.event(part({ id: 'r1', type: 'reasoning', text: 'Let me think.', time: { start: 1, end: 2 } }));
  assert.deepEqual(events.map(event => [event.event, event.data.kind, event.data.text]), [['ModelText', 'thinking', 'Let me think.']]);
});

test("a subagent's own recorded prompt and tools show under it", NEEDS_SQLITE, () => {
  const { dir, file } = fixtureDatabase();
  try {
    const child = { id: CHILD, events: [{ event: 'InstructionsLoaded', data: { file_path: 'system prompt', system_prompt_parts: ['Child prompt.'], tools: [{ name: 'bash', description: '', schema: null }] } }] };
    const { subagents } = opencodeSessionContext(recordedSession(PARENT, file), id => (id === CHILD ? child : null));
    assert.equal(subagents[CHILD].system, 'Child prompt.');
    assert.deepEqual(subagents[CHILD].tools.map(tool => tool.name), ['bash']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---- usage limits. The retry and the error are as OpenCode 1.19.6 sent them for a provider that answers 429
const retry = (message, next = Date.now() + 5000) => ({ type: 'session.status', properties: { sessionID: 's1', status: { type: 'retry', attempt: 1, message, next } } });
const apiError = (statusCode, responseHeaders = {}) => ({ type: 'session.error', properties: { sessionID: 's1', error: { name: 'APIError', data: { message: 'boom', statusCode, isRetryable: false, responseHeaders } } } });
function limitsPage(before = []) {
  const limits = [], events = [];
  const translate = createOpencodeTranslator({ emit: (event, id, data, options) => events.push({ event, data, ...options }), noteLimit: limit => limits.push(limit), knownLimits: () => [...before, ...limits].slice(-1) });
  translate.chatParams({ sessionID: 's1', agent: 'build', model: { id: 'glm-5', providerID: 'opencode-go' } }, {});
  return { limits, events, translate };
}

test('a 429 error shows the limit of its provider as reached; another error does not', () => {
  const { limits, events, translate } = limitsPage();
  for (const status of [500, 400, undefined]) translate.event(apiError(status));
  assert.deepEqual(limits, []);
  translate.event(apiError(429, { 'retry-after': '7200', 'x-request-id': 'req-secret' }));
  const [{ readAt, resetsAt, ...limit }] = limits;
  assert.deepEqual(limit, { agent: 'opencode', provider: 'opencode-go', id: 'usage', windowMinutes: null, usedPercent: null, reached: true, source: 'error' });
  assert.equal(Date.parse(resetsAt) - Date.parse(readAt), 7200000);
  assert.deepEqual(events.map(event => event.event), Array(4).fill('StopFailure'));
  assert.doesNotMatch(JSON.stringify(events), /req-secret|responseHeaders/, 'the headers do not go to the log');
  assert.equal(events[3].native.data.error.data.statusCode, 429);
});

test('a retry that waits for a limit shows it as reached; a retry for another cause does not', () => {
  const { limits, events, translate } = limitsPage();
  for (const message of ['Provider is overloaded', 'Internal server error', 'The socket connection was closed']) translate.event(retry(message));
  assert.deepEqual(limits, []);
  translate.event(retry('Usage limit reached for this 5-hour window'));
  assert.deepEqual([limits[0].reached, limits[0].resetsAt], [true, null], 'the next try is not the end of the limit');
  const next = Date.now() + 3 * 3600000;
  translate.event(retry('Too Many Requests', next));
  assert.equal(limits[1].resetsAt, new Date(next).toISOString(), 'a long wait is what the provider asked for');
  assert.deepEqual(events, [], 'the log stays as it was');
});

test('the next answer of the provider ends its limit, once; with no limit reached nothing is noted', () => {
  const { limits, translate } = limitsPage();
  const answer = id => translate.event({ type: 'message.part.updated', properties: { part: { type: 'step-finish', id, sessionID: 's1', messageID: id, tokens: {} } } });
  answer('one');
  assert.deepEqual(limits, []);
  translate.event(retry('Rate limited'));
  answer('two');
  answer('three');
  assert.equal(limits.length, 2);
  assert.deepEqual([limits[1].reached, limits[1].resetsAt], [false, limits[1].readAt]);
});

test('an answer after a restart of OpenCode ends the limit from before it, and not one of another provider', () => {
  const before = { agent: 'opencode', provider: 'opencode-go', id: 'usage', resetsAt: null, reached: true };
  const answer = { type: 'message.part.updated', properties: { part: { type: 'step-finish', id: 'one', sessionID: 's1', messageID: 'one', tokens: {} } } };
  const restarted = limitsPage([before]);
  restarted.translate.event(answer);
  assert.deepEqual(restarted.limits.map(limit => [limit.provider, limit.reached]), [['opencode-go', false]]);
  const other = limitsPage([{ ...before, provider: 'anthropic' }]);
  other.translate.event(answer);
  assert.deepEqual(other.limits, []);
});

test('an answer ends a limit that Read now read as reached: it keeps its percentage and age, and no other row appears', () => {
  const readAt = new Date(Date.now() - 600000).toISOString(), resetsAt = new Date(Date.now() + 3600000).toISOString();
  const fiveHour = { agent: 'opencode', provider: 'opencode-go', id: '5h', windowMinutes: 300, usedPercent: 100, resetsAt, reached: true, source: 'command', readAt };
  const { limits, translate } = limitsPage([fiveHour]);
  for (const id of ['one', 'two']) translate.event({ type: 'message.part.updated', properties: { part: { type: 'step-finish', id, sessionID: 's1', messageID: id, tokens: {} } } });
  assert.deepEqual(limits, [{ ...fiveHour, reached: false, readAt: new Date(Date.parse(readAt) + 1).toISOString() }]);
});
