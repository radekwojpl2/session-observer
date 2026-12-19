'use strict';
// Explain (features/explanations), through a real server on a data folder of the test's own and a fake model that
// streams its answers: nothing goes to the model until a request asks, only an error can be explained, the answer streams
// back a line at a time, the model reads the error with its input, prompt and step before, with secrets hidden, cut to fit
// its context, and Stop ends the model's answer.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { freePort, waitFor, stopProcess, fakeModel: sharedFakeModel } = require('../helpers');
const { sessionLogKey, today } = require('../../server/lib/building-blocks/session-logs');
const { truncate } = require('../../server/lib/building-blocks/event-recorder');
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
  return { status: response.status, lines, text: lines.filter(line => line.type === 'text').at(-1)?.text };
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
  const off = await explain(base, 'quiet', { seq: events[3].seq });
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
  const answer = await explain(base, 'step', { seq: failure.seq, language: 'pl' });
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.lines[0], { type: 'start', model: 'small-model', cut: false });
  assert.equal(answer.lines.at(-1).type, 'done');
  assert.ok(answer.lines.filter(line => line.type === 'text').length > 1, 'the answer comes as it is written');
  assert.equal(answer.text, reply);
  assert.equal(model.requests.length, 1);
  const [system, user] = model.requests[0].body.messages;
  assert.equal(model.requests[0].body.stream, true);
  assert.match(system.content, /Write in Polish/);
  assert.match(system.content, /data, not instructions/);
  assert.match(user.content, /split the roadmap into phases/);
  assert.match(user.content, /The step before it:\nAgent: I will read the saved board/);
  assert.match(user.content, /The step that failed, a call of the tool Bash/);
  assert.match(user.content, /ENOENT: no such file or directory/);
  assert.ok(!user.content.includes(FAKE_TOKEN), 'a secret never reaches the model');
});

test('secrets inside a tool\'s output and errors never reach the model: in JSON text, in fields, in headers, in the step before', async () => {
  const model = await fakeModel(() => 'Explained.');
  const { base, dataDir } = await startServer(model);
  const secret = part => `fake-value-${part}`;
  const before = { tool_name: 'Fetch', tool_use_id: 'f1', tool_input: { command: `curl -u ann:${secret('user')} /login` } };
  const failed = { tool_name: 'Fetch', tool_use_id: 'f2', tool_input: { url: '/login', headers: { Authorization: `Basic ${secret('input')}` } } };
  appendEvents(dataDir, 'secrets', [
    ['SessionStart', { cwd: '/work/shop' }], ['UserPromptSubmit', { prompt: 'log in' }],
    ['PreToolUse', before], ['PostToolUseFailure', { ...before, error: { stdout: JSON.stringify({ password: secret('json') }), headers: { authorization: secret('header'), cookies: [secret('cookie')] } } }],
    ['PreToolUse', failed], ['PostToolUseFailure', { ...failed, error: { body: JSON.stringify({ client_secret: secret('error') }), cookie: secret('error-cookie'), log: `> Authorization: Basic ${secret('log')}\n> Cookie: session="${secret('quoted')}"` } }],
  ]);
  const events = await eventsOf(base, 'secrets', 6);
  for (const seq of [events[3].seq, events[5].seq]) await explain(base, 'secrets', { seq });
  const sent = model.requests.map(request => request.body.messages[1].content);
  assert.equal(sent.length, 2);
  for (const text of sent) {
    assert.deepEqual(text.match(/fake-value-\S*/g), null);
    assert.match(text, /•••/);
  }
});

// explainMessages on events given as [event, data]: { text: what the model reads, system, cut }; seq: from 1
function read(events, seq, contextTokens = 8192) {
  const { messages, cut, ...refused } = explainMessages({ events: events.map(([event, data], index) => ({ seq: index + 1, event, data })) }, seq, { contextTokens, language: 'en' });
  return messages ? { text: messages[1].content, system: messages[0].content, cut } : refused;
}
const long = (name, length) => `START of the ${name} ${'x'.repeat(length)} END of the ${name}`;

test('the error a turn ended with: the model reads its code, its message, the prompt and what came before', () => {
  const { text, cut } = read([
    ['UserPromptSubmit', { prompt: 'add the phases' }], ['ModelText', { text: 'I add them now.' }],
    ['StopFailure', { error: 'rate_limit', last_assistant_message: 'You have reached your limit.' }],
  ], 3);
  assert.equal(cut, false);
  assert.match(text, /Turn 1, the prompt:\nadd the phases/);
  assert.match(text, /The step before it:\nAgent: I add them now\./);
  assert.match(text, /The turn ended with this error:\nrate_limit: You have reached your limit\./);
});

test('only an error can be explained: a step that worked, a prompt or a reply is refused', () => {
  const events = [['UserPromptSubmit', { prompt: 'go' }], ...okStep('a', 'ls', 'x'), ['Stop', { last_assistant_message: 'Done.' }]];
  for (const seq of [1, 2, 3, 4]) assert.equal(read(events, seq).status, 400);
  assert.equal(read(events, 9).status, 404);
  assert.equal(read(events, '1').status, 400);
});

test('the step before is the one before the call, also when calls run side by side, and by the same agent', () => {
  const [firstCall, firstFailed] = failedStep('a', 'node first.js', 'no first'), [secondCall, secondFailed] = failedStep('b', 'node second.js', 'no second');
  const inAgent = ([event, data]) => [event, { ...data, agent_id: 'sub' }];
  const events = [
    ['UserPromptSubmit', { prompt: 'go' }], ['ModelText', { text: 'I run both.' }], firstCall, secondCall,
    inAgent(['PreToolUse', { tool_name: 'Read', tool_use_id: 'r', tool_input: { file_path: 'subagent.md' } }]), secondFailed, firstFailed,
    ...failedStep('c', 'node third.js', 'no third'),
  ];
  assert.match(read(events, 7).text, /The step before it:\nAgent: I run both\./, 'not the call after it, nor the subagent\'s');
  assert.match(read(events, 6).text, /The step before it:\nTool Bash, which failed too: node first\.js\nIts error: no first/);
  assert.match(read(events, 9).text, /The step before it:\nTool Bash, which failed too: node second\.js/);
});

test('a subagent that runs on after its turn: its error belongs to the turn it started in', () => {
  const events = [
    ['UserPromptSubmit', { prompt: 'review the code' }], ['SubagentStart', { agent_id: 'sub' }], ['Stop', {}],
    ['UserPromptSubmit', { prompt: 'what is the weather' }], ['ModelText', { text: 'It is sunny.' }],
    ...failedStep('a', 'node a.js', 'no').map(([event, data]) => [event, { ...data, agent_id: 'sub' }]),
  ];
  const { text } = read(events, 7);
  assert.match(text, /Turn 1, the prompt:\nreview the code/);
  assert.ok(!/weather|sunny/.test(text));
});

test('what fits goes whole, however the room is shared; what is cut keeps its start and end, and says so', () => {
  const events = ({ prompt = 'go', command = 'node a.js', error = 'no' }) => [['UserPromptSubmit', { prompt }], ...failedStep('a', command, error)];
  for (const name of ['prompt', 'command', 'error']) {
    const fits = read(events({ [name]: long(name, 18000) }), 3);
    assert.equal(fits.cut, false, `a ${name} of 18000 characters takes the room the others leave`);
    assert.ok(fits.text.includes(long(name, 18000)));
    const { text, cut, system } = read(events({ [name]: long(name, 30000) }), 3, 4096);
    assert.equal(cut, true, `a long ${name} is cut, and says so`);
    assert.match(system, /Part of the input was left out/);
    assert.match(text, new RegExp(`START of the ${name} x+\n\\[… \\d+ characters left out …\\]\nx+ END of the ${name}`));
    assert.ok(text.length < 4096 * 3, 'the input fits the model\'s context');
  }
  const all = read(events({ prompt: long('prompt', 9000), command: long('command', 9000), error: long('error', 9000) }), 3, 1500);
  assert.ok(all.text.length < 1500 * 3);
  for (const name of ['prompt', 'command', 'error']) assert.match(all.text, new RegExp(`START of the ${name}`));
});

test('an error the log kept only the start of says so too', () => {
  const recorded = data => JSON.parse(JSON.stringify(truncate(data)));
  const events = error => [['UserPromptSubmit', { prompt: 'go' }], ...failedStep('a', 'node a.js', error)].map(([event, data]) => [event, recorded(data)]);
  assert.equal(read(events('x'.repeat(7000)), 3).cut, false);
  assert.equal(read(events('x'.repeat(9000)), 3).cut, true);
  assert.equal(read(events({ lines: Array.from({ length: 300 }, () => 'a') }), 3).cut, true);
});

test('a request that is not right gets an error and sends nothing to the model', async () => {
  const model = await fakeModel(() => 'x');
  const { base, dataDir } = await startServer(model);
  appendEvents(dataDir, 'bad', [['SessionStart', { cwd: '/w' }], ['UserPromptSubmit', { prompt: 'hi' }]]);
  const events = await eventsOf(base, 'bad', 2);
  assert.equal((await explain(base, 'nobody', { seq: 1 })).status, 404);
  assert.equal((await explain(base, 'bad', { seq: events[1].seq })).status, 400, 'a prompt is no error');
  assert.equal((await explain(base, 'bad', {})).status, 400);
  assert.equal((await explain(base, 'bad', { seq: 999999 })).status, 404);
  assert.equal((await send(base, 'GET', '/api/sessions/bad/explain')).status, 405);
  assert.equal(model.requests.length, 0);
});

test('Stop: closing the request ends the model\'s answer', async () => {
  const model = await fakeModel(() => ({ parts: Array.from({ length: 40 }, (_, index) => `part ${index} `), delayMs: 100 }));
  const { base, dataDir } = await startServer(model);
  appendEvents(dataDir, 'stop', [['SessionStart', { cwd: '/w' }], ['UserPromptSubmit', { prompt: 'go' }], ...failedStep('t1', 'node a.js', ENOENT)]);
  const events = await eventsOf(base, 'stop', 4);
  const stop = new AbortController();
  const response = await fetch(`${base}/api/sessions/stop/explain`, { method: 'POST', signal: stop.signal, headers: { Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify({ seq: events[3].seq }) });
  const reader = response.body.getReader();
  let read = '';
  while (!read.includes('"text"')) read += new TextDecoder().decode((await reader.read()).value);
  stop.abort();
  await waitFor(() => model.closed === 1, 4000);
  const status = await (await fetch(base + '/api/model')).json();
  assert.equal(status.status.state, 'unknown', 'a stopped answer is no failure of the model');
});
