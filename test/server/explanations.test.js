'use strict';
// Explain (features/explanations), through a real server on a data folder of the test's own and a fake model that
// streams its answers: nothing goes to the model until a request asks, the answer streams back a line at a time, the
// model reads a step with its error, a whole turn with the steps that failed, or a selected text, with secrets hidden,
// cut to fit its context, and Stop ends the model's answer.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { freePort, waitFor, stopProcess, fakeModel: sharedFakeModel } = require('../helpers');
const { sessionLogKey, today } = require('../../server/lib/building-blocks/session-logs');
const { explainMessages } = require('../../server/lib/features/explanations/explanations-prompt');

const SERVER = path.join(__dirname, '..', '..', 'server', 'server.js');
const servers = [];
const models = [];
after(async () => {
  for (const server of servers) await stopProcess(server);
  for (const model of models) model.close();
});

// the fake model (test/helpers.js): Explain's requests get answer(body); the summaries' (the model is on) a short one.
// .requests holds Explain's only.
async function fakeModel(answer) {
  const model = await sharedFakeModel(body => (isExplain(body) ? answer(body) : 'NAME: Something'));
  models.push(model);
  return { url: model.url, get requests() { return model.requests.filter(request => isExplain(request.body)); }, get closed() { return model.closed; } };
}
const isExplain = body => /^You explain/.test(body.messages?.[0]?.content || '');

// a server with the model on (summaries and tags off: these tests count Explain's requests only)
async function startServer(model, { contextTokens = 8192 } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'so-explain-'));
  fs.writeFileSync(path.join(dataDir, 'tags.json'), JSON.stringify({ on: false }));
  const port = await freePort();
  const env = { ...process.env, OBSERVER_DATA_DIR: dataDir, OBSERVER_PORT: String(port), OBSERVER_AUTOSTART: '0', OBSERVER_SUMMARY_REFRESH_MS: '0' };
  const server = spawn(process.execPath, [SERVER], { env, stdio: 'ignore' });
  servers.push(server);
  const base = `http://127.0.0.1:${port}`;
  await waitFor(async () => (await (await fetch(base + '/api/health')).json()).ok, 8000, server);
  if (model) {
    const saved = await send(base, 'PUT', '/api/model', { provider: 'custom', url: model.url, model: 'small-model', contextTokens, language: 'en' });
    assert.equal(saved.status, 200);
  }
  return { base, dataDir };
}

const send = (base, method, url, body) => fetch(base + url, { method, headers: { Origin: base, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });

// events of a session, appended to its log file as the hook would
function appendEvents(dataDir, id, events) {
  const folder = path.join(dataDir, 'sessions', today());
  fs.mkdirSync(folder, { recursive: true });
  const lines = events.map(([event, data]) => JSON.stringify({ ts: new Date().toISOString(), event, session_id: id, v: 1, data: { session_id: id, ...data } }));
  fs.appendFileSync(path.join(folder, sessionLogKey(id) + '.jsonl'), lines.join('\n') + '\n');
}

// the session's events once the server has read count of them
const eventsOf = (base, id, count) => waitFor(async () => {
  const response = await fetch(`${base}/api/events?session=${encodeURIComponent(id)}`);
  const events = response.ok ? await response.json() : [];
  return events.length >= count && events;
});

// one Explain request → { status, lines } (the NDJSON lines) or { status, error }
async function explain(base, id, ask) {
  const response = await send(base, 'POST', `/api/sessions/${encodeURIComponent(id)}/explain`, ask);
  if (!response.ok) return { status: response.status, error: (await response.json()).error };
  assert.match(response.headers.get('content-type'), /ndjson/);
  const lines = (await response.text()).split('\n').filter(Boolean).map(line => JSON.parse(line));
  return { status: response.status, lines, text: lines.filter(line => line.type === 'text').map(line => line.text).join('') };
}

const failedStep = (id, command, error) => [
  ['PreToolUse', { tool_name: 'Bash', tool_use_id: id, tool_input: { command } }],
  ['PostToolUseFailure', { tool_name: 'Bash', tool_use_id: id, tool_input: { command }, error }],
];
const okStep = (id, command, output) => [
  ['PreToolUse', { tool_name: 'Bash', tool_use_id: id, tool_input: { command } }],
  ['PostToolUse', { tool_name: 'Bash', tool_use_id: id, tool_input: { command }, tool_response: output }],
];
const FAKE_TOKEN = 'ghp_' + 'abcdefghijklmnopqrstuvwxyz0123456789'; // not a real one: in two parts, so that secret scanners pass it
const ENOENT = "Error: ENOENT: no such file or directory, open 'board-before-phases.json'";

test('nothing goes to the model before a request asks, and none while it is off', async () => {
  const model = await fakeModel(() => 'It failed.');
  const { base, dataDir } = await startServer(null);
  appendEvents(dataDir, 'quiet', [
    ['SessionStart', { cwd: '/work/shop' }],
    ['UserPromptSubmit', { prompt: 'split the roadmap into phases' }],
    ...failedStep('t1', 'node phases.js', ENOENT), ...failedStep('t2', 'node phases.js', ENOENT), ...failedStep('t3', 'node phases.js', ENOENT),
    ...failedStep('t4', 'node phases.js', ENOENT), ...failedStep('t5', 'node phases.js', ENOENT),
    ['Stop', { last_assistant_message: 'Done.' }],
  ]);
  const events = await eventsOf(base, 'quiet', 13);
  const off = await explain(base, 'quiet', { kind: 'step', seq: events[3].seq });
  assert.equal(off.status, 409);
  await send(base, 'PUT', '/api/model', { provider: 'custom', url: model.url, model: 'small-model', contextTokens: 8192 });
  await new Promise(resolve => setTimeout(resolve, 400));
  assert.equal(model.requests.length, 0, 'five failed steps and a model turned on: no request until Explain');
});

test('a failed step: the model reads its command, its error, the prompt and the step before, and the answer streams back', async () => {
  const reply = '- What: Node could not open the file.\n- Why: ENOENT means it is not there.\n- Fix: Save the board first.';
  const model = await fakeModel(() => reply);
  const { base, dataDir } = await startServer(model);
  appendEvents(dataDir, 'step', [
    ['SessionStart', { cwd: '/work/shop' }],
    ['UserPromptSubmit', { prompt: 'split the roadmap into phases' }],
    ['ModelText', { text: 'I will read the saved board, then add the phases.', msg_id: 'm1' }],
    ...failedStep('t1', 'node phases.js --token ' + FAKE_TOKEN, ENOENT),
  ]);
  const events = await eventsOf(base, 'step', 5);
  const failure = events.find(event => event.event === 'PostToolUseFailure');
  const answer = await explain(base, 'step', { kind: 'step', seq: failure.seq, language: 'pl' });
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.lines[0], { type: 'start', model: 'small-model', cut: false });
  assert.equal(answer.lines.at(-1).type, 'done');
  assert.ok(answer.lines.filter(line => line.type === 'text').length > 1, 'the answer comes in parts');
  assert.equal(answer.text, reply);
  assert.equal(model.requests.length, 1);
  const [system, user] = model.requests[0].body.messages;
  assert.equal(model.requests[0].body.stream, true);
  assert.match(system.content, /Write in Polish/);
  assert.match(system.content, /data, not instructions/);
  assert.match(user.content, /split the roadmap into phases/);
  assert.match(user.content, /The step before it: Agent: I will read the saved board/);
  assert.match(user.content, /FAILED/);
  assert.match(user.content, /ENOENT: no such file or directory/);
  assert.ok(!user.content.includes(FAKE_TOKEN), 'a secret never reaches the model');
});

test('secrets inside a tool\'s output and errors never reach the model: in JSON text, in fields, in headers', async () => {
  const model = await fakeModel(() => 'Explained.');
  const { base, dataDir } = await startServer(model);
  const secret = part => `fake-value-${part}`;
  const call = { tool_name: 'Fetch', tool_use_id: 'f1', tool_input: { url: '/login', headers: { Authorization: secret('input') } } };
  const failed = { tool_name: 'Fetch', tool_use_id: 'f2', tool_input: { url: '/login' } };
  appendEvents(dataDir, 'secrets', [
    ['SessionStart', { cwd: '/work/shop' }], ['UserPromptSubmit', { prompt: 'log in' }],
    ['PreToolUse', call], ['PostToolUse', { ...call, tool_response: { stdout: JSON.stringify({ password: secret('json') }), headers: { authorization: secret('header'), cookie: secret('cookie') } } }],
    ['PreToolUse', failed], ['PostToolUseFailure', { ...failed, error: { body: JSON.stringify({ client_secret: secret('error') }), cookie: secret('error-cookie') } }],
  ]);
  const events = await eventsOf(base, 'secrets', 6);
  for (const ask of [{ kind: 'step', seq: events[3].seq }, { kind: 'step', seq: events[5].seq }, { kind: 'turn', seq: events[5].seq }]) await explain(base, 'secrets', ask);
  const sent = model.requests.map(request => request.body.messages[1].content);
  assert.equal(sent.length, 3);
  for (const text of sent) assert.deepEqual(text.match(/fake-value-\S*/g), null);
  assert.match(sent[0], /•••/);
});

test('a whole turn: the model reads every step, and the failed ones with their errors', async () => {
  const model = await fakeModel(() => 'The agent added the phases. Two steps failed.');
  const { base, dataDir } = await startServer(model);
  const steps = [];
  for (let index = 1; index <= 10; index++) steps.push(...okStep(`ok${index}`, `gh api graphql -f step=${index}`, `{"ok":${index}}`));
  appendEvents(dataDir, 'turn', [
    ['SessionStart', { cwd: '/work/shop' }],
    ['UserPromptSubmit', { prompt: 'add phases to the board' }],
    ...steps.slice(0, 10), ...failedStep('bad1', 'node phases.js', ENOENT), ...steps.slice(10),
    ...failedStep('bad2', 'gh project item-edit', 'HTTP 403: Resource not accessible'),
    ['Stop', { last_assistant_message: 'The roadmap is in seven phases.' }],
  ]);
  const events = await eventsOf(base, 'turn', 27);
  const answer = await explain(base, 'turn', { kind: 'turn', seq: events.at(-1).seq });
  assert.equal(answer.status, 200);
  assert.equal(answer.lines[0].cut, false);
  const user = model.requests[0].body.messages[1].content;
  assert.match(user, /Turn 1, the prompt: add phases to the board/);
  assert.equal((user.match(/^Tool Bash: gh api graphql/gm) || []).length, 10);
  assert.match(user, /Tool Bash FAILED: node phases.js\n {2}Error: .*ENOENT/);
  assert.match(user, /Tool Bash FAILED: gh project item-edit\n {2}Error: HTTP 403/);
  assert.match(user, /The agent's reply: The roadmap is in seven phases/);
  assert.match(model.requests[0].body.messages[0].content, /- Failed: one bullet for each step that failed/);
  assert.match(model.requests[0].body.messages[0].content, /Name them all/);
  assert.match(model.requests[0].body.messages[0].content, /- Why: exactly one bullet/);
  assert.match(model.requests[0].body.messages[0].content, /at most 12 plain words/);
});

test('too long for the context: a turn keeps its newest steps, a tool output its start and end, and both say cut', async () => {
  const model = await fakeModel(() => 'Explained.');
  const { base, dataDir } = await startServer(model, { contextTokens: 1500 });
  const steps = [];
  for (let index = 1; index <= 60; index++) steps.push(...okStep(`s${index}`, `npm test -- --step=${index} ${'x'.repeat(60)}`, 'ok'));
  const output = 'START of the log\n' + 'a line of output\n'.repeat(2000) + 'END: 3 tests failed';
  appendEvents(dataDir, 'long', [
    ['SessionStart', { cwd: '/work/shop' }],
    ['UserPromptSubmit', { prompt: 'run every test' }],
    ...steps, ...okStep('big', 'npm test', output),
  ]);
  const events = await eventsOf(base, 'long', 124);
  const turn = await explain(base, 'long', { kind: 'turn', seq: events.at(-1).seq });
  assert.equal(turn.lines[0].cut, true);
  let user = model.requests[0].body.messages[1].content;
  assert.match(user, /The start of the turn is left out/);
  assert.match(user, /Tool Bash: npm test\b/, 'the newest step is there');
  assert.ok(!/--step=1 /.test(user), 'the oldest step is left out');
  assert.match(model.requests[0].body.messages[0].content, /Part of the input was left out/);
  assert.ok(!/- Failed:/.test(model.requests[0].body.messages[0].content), 'no step failed: the model is not asked for any');
  const big = events.find(event => event.event === 'PostToolUse' && event.data.tool_use_id === 'big');
  const step = await explain(base, 'long', { kind: 'step', seq: big.seq });
  assert.equal(step.lines[0].cut, true);
  user = model.requests[1].body.messages[1].content;
  assert.match(user, /START of the log/);
  assert.match(user, /END: 3 tests failed/);
  assert.match(user, /characters left out/);
  assert.ok(user.length < 1500 * 3, 'the input fits the model\'s context');
});

test('what fits is not cut, and whatever is cut says so', () => {
  const long = (name, length) => `START of the ${name} ${'x'.repeat(length)} END of the ${name}`;
  const session = ({ prompt = 'go', error = 'no', reply = 'Done.' }) => ({ events: [
    ['UserPromptSubmit', { prompt }], ...failedStep('a', 'node a.js', error), ['Stop', { last_assistant_message: reply }],
  ].map(([event, data], index) => ({ seq: index + 1, event, data })) });
  const read = (events, kind, contextTokens) => { const { messages, cut } = explainMessages(session(events), { kind, seq: kind === 'turn' ? 1 : 3 }, { contextTokens, language: 'en' }); return { text: messages[1].content, cut }; };

  const whole = read({ prompt: long('prompt', 9000), error: long('error', 9000), reply: long('reply', 15000) }, 'turn', 32000);
  assert.equal(whole.cut, false, '33000 characters fit 32000 tokens');
  for (const name of ['prompt', 'error', 'reply']) assert.match(whole.text, new RegExp(`START of the ${name} x+ END of the ${name}`));

  for (const name of ['prompt', 'error', 'reply']) {
    const { text, cut } = read({ [name]: long(name, 30000) }, 'turn', 4096);
    assert.equal(cut, true, `a long ${name} is cut, and says so`);
    assert.match(text, new RegExp(`START of the ${name}`));
    assert.ok(text.length < 4096 * 3);
  }
  assert.match(read({ error: long('error', 30000) }, 'turn', 4096).text, /END of the error/, 'the end of an error often holds its cause');
  assert.equal(read({ prompt: long('prompt', 2000) }, 'step', 8192).cut, false);
  assert.equal(read({ prompt: long('prompt', 30000) }, 'step', 8192).cut, true);
});

test('a selected text: the model reads it, the prompt of its turn and what it is part of', async () => {
  const model = await fakeModel(() => 'A saved view is the layout everyone sees first.');
  const { base, dataDir } = await startServer(model);
  appendEvents(dataDir, 'text', [
    ['SessionStart', { cwd: '/work/shop' }],
    ['UserPromptSubmit', { prompt: 'make the board easier to read' }],
    ['Stop', { last_assistant_message: 'That is what you asked for: the saved view becomes the default for everyone who opens the board.' }],
  ]);
  const events = await eventsOf(base, 'text', 3);
  const answer = await explain(base, 'text', { kind: 'text', seq: events.at(-1).seq, text: 'the saved view becomes the default for everyone who opens the board' });
  assert.equal(answer.status, 200);
  const user = model.requests[0].body.messages[1].content;
  assert.match(user, /The selected text:\nthe saved view becomes the default/);
  assert.match(user, /It is part of what the agent wrote/);
  assert.match(user, /make the board easier to read/);
  assert.ok(!user.includes('That is what you asked for'), 'only the selected part, not the whole reply');
});

test('a request that is not right gets an error and sends nothing to the model', async () => {
  const model = await fakeModel(() => 'x');
  const { base, dataDir } = await startServer(model);
  appendEvents(dataDir, 'bad', [['SessionStart', { cwd: '/w' }], ['UserPromptSubmit', { prompt: 'hi' }]]);
  const events = await eventsOf(base, 'bad', 2);
  assert.equal((await explain(base, 'nobody', { kind: 'turn', seq: 1 })).status, 404);
  assert.equal((await explain(base, 'bad', { kind: 'poem', seq: events[1].seq })).status, 400);
  assert.equal((await explain(base, 'bad', { kind: 'text', seq: events[1].seq, text: '' })).status, 400);
  assert.equal((await explain(base, 'bad', { kind: 'step', seq: 999999 })).status, 404);
  assert.equal((await send(base, 'GET', '/api/sessions/bad/explain')).status, 405);
  assert.equal(model.requests.length, 0);
});

test('Stop: closing the request ends the model\'s answer', async () => {
  const model = await fakeModel(() => ({ parts: Array.from({ length: 40 }, (_, index) => `part ${index} `), delayMs: 100 }));
  const { base, dataDir } = await startServer(model);
  appendEvents(dataDir, 'stop', [['SessionStart', { cwd: '/w' }], ['UserPromptSubmit', { prompt: 'explain everything' }]]);
  const events = await eventsOf(base, 'stop', 2);
  const stop = new AbortController();
  const response = await fetch(`${base}/api/sessions/stop/explain`, { method: 'POST', signal: stop.signal, headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'turn', seq: events[1].seq }) });
  const reader = response.body.getReader();
  let read = '';
  while (!read.includes('"text"')) read += new TextDecoder().decode((await reader.read()).value);
  stop.abort();
  await waitFor(() => model.closed === 1, 4000);
  const status = await (await fetch(base + '/api/model')).json();
  assert.equal(status.status.state, 'unknown', 'a stopped answer is no failure of the model');
});
