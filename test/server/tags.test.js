'use strict';
// Tags from an optional model (features/tags), through a real server on a data folder of the test's own and a fake model:
// none while the model is off; a session gets its tags after its first prompt ends and again each time it ends, also
// when its next prompt comes first, the model fails or the server is down; several sessions in one request; an unknown tag becomes "other"; your tags win; a hidden tag is not offered; Tag again; and
// the tags in /api/sessions, /api/usage and /api/export.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { freePort, waitFor, stopProcess, fakeModel } = require('../helpers');
const { sessionLogKey, today } = require('../../server/lib/building-blocks/session-logs');
const { tagsFromAnswer, checkedTags, batchShape } = require('../../server/lib/features/tags/tags-prompt');

// a made-up example token in GitHub's format, so the test reads real-looking input; it is not real
const GITHUB_TOKEN = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';

const SERVER = path.join(__dirname, '..', '..', 'server', 'server.js');
const servers = [];
const models = [];
after(async () => {
  for (const server of servers) await stopProcess(server);
  for (const model of models) model.close();
});

async function startServer(dataDir) {
  const port = await freePort();
  // summaries off: these tests count the tags' requests only (a refresh of 0 makes no progress; results still go)
  const env = { ...process.env, OBSERVER_DATA_DIR: dataDir, OBSERVER_PORT: String(port), OBSERVER_AUTOSTART: '0', OBSERVER_SUMMARY_REFRESH_MS: '0' };
  const server = spawn(process.execPath, [SERVER], { env, stdio: 'ignore' });
  servers.push(server);
  const base = `http://127.0.0.1:${port}`;
  await waitFor(async () => (await (await fetch(base + '/api/health')).json()).ok, 8000, server);
  return { base, server };
}

const send = (base, method, url, body) => fetch(base + url, { method, headers: { Origin: base, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });

// events of a session, appended to its log file as the hook would (its SessionStart the first time)
const started = new Set();
function appendEvents(dataDir, id, events) {
  const folder = path.join(dataDir, 'sessions', today());
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, sessionLogKey(id) + '.jsonl');
  const start = started.has(dataDir + id) ? [] : [['SessionStart', { session_id: id, cwd: '/work/shop' }]];
  started.add(dataDir + id);
  const lines = [...start, ...events].map(([event, data]) => JSON.stringify({ ts: new Date().toISOString(), event, session_id: id, v: 1, data }));
  fs.appendFileSync(file, lines.join('\n') + '\n');
}
const writeTurn = (dataDir, id, prompt) => appendEvents(dataDir, id, [['UserPromptSubmit', { prompt }], ['Stop', {}]]);

const sessionsOf = async base => new Map((await (await fetch(base + '/api/sessions')).json()).map(session => [session.id, session]));
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'so-tags-'));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

// what a tag request asks: the prompts of its sessions by number
const isTagRequest = body => /Answer with JSON only/.test(body.messages[0].content);
function promptsByNumber(body) {
  const found = {};
  for (const block of body.messages[1].content.split(/=== Session (\d+) ===/).slice(1).reduce((pairs, part, index, parts) => (index % 2 ? pairs : [...pairs, [parts[index], parts[index + 1]]]), [])) {
    found[block[0]] = /First prompt: (.*)/.exec(block[1])?.[1] || '';
  }
  return found;
}
// the fake model's tags for a prompt
function tagsFor(prompt) {
  if (/cart button/.test(prompt)) return ['feature'];
  if (/rename/.test(prompt)) return ['refactor'];
  if (/endpoints/.test(prompt)) return ['research'];
  if (/release notes/.test(prompt)) return ['release notes'];
  if (/readme/.test(prompt)) return ['docs', 'tests'];
  if (/review the pr/.test(prompt)) return ['review'];
  return ['maintenance'];
}
const tagAnswer = body => (isTagRequest(body)
  ? '```json\n' + JSON.stringify(Object.fromEntries(Object.entries(promptsByNumber(body)).map(([number, prompt]) => [number, tagsFor(prompt)]))) + '\n```'
  : 'OUTCOME: finished\nLINE: Did the work\nABOUT: Done.');

async function modelOn(base, model) {
  await send(base, 'PUT', '/api/model', { provider: 'custom', url: model.url, model: 'small-model' });
}

test('the answers become known tag ids: 1 or 2, an unknown one is "other"', () => {
  const numbers = ['a', 'b', 'c', 'd'];
  const found = tagsFromAnswer('Here you go: {"1": ["Bug-Fix"], "2": ["docs", "tests", "review"], "3": ["release notes"], "4": ["other", "planning"], "9": ["docs"]}', numbers);
  assert.deepEqual(Object.fromEntries(found), { a: ['bug fix'], b: ['docs', 'tests'], c: ['other'], d: ['planning'] });
  assert.deepEqual(Object.fromEntries(tagsFromAnswer('1: feature, CI/deploy\n2: research', numbers)), { a: ['feature', 'ci & deploy'], b: ['research'] });
  assert.deepEqual(checkedTags(['review'], ['feature', 'other']), ['other'], 'a hidden tag is not given');
  assert.equal(tagsFromAnswer('no idea', numbers).size, 0);
  assert.equal(batchShape(4096).size >= 1, true);
  assert.ok(batchShape(32768).size > batchShape(4096).size, 'a larger context carries more sessions in one request');
});

test('off: with the model off, sessions get no tags and no request goes out', async () => {
  const model = await fakeModel(tagAnswer);
  models.push(model);
  const dir = tempDir();
  const { base } = await startServer(dir);
  const state = await (await fetch(base + '/api/tags')).json();
  assert.equal(state.on, true);
  assert.equal(state.tags.length, 10);
  assert.deepEqual(state.tags[1], { id: 'bug fix', definition: 'Find and fix something that does not work' });
  writeTurn(dir, 'off-1', 'add a cart button');
  await waitFor(async () => (await sessionsOf(base)).has('off-1'));
  await pause(500);
  assert.equal(model.requests.length, 0);
  assert.deepEqual((await sessionsOf(base)).get('off-1').tags, []);
  assert.equal((await send(base, 'PUT', '/api/sessions/off-1/tags', { tags: ['docs'] })).status, 409, 'no tags of your own while tags are off');
  assert.deepEqual((await sessionsOf(base)).get('off-1').tags, []);
});

test('a session is tagged after its first prompt ends and again when it ends; several in one request; your tags win', async () => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const model = await fakeModel(async body => {
    if (isTagRequest(body) && /cart button/.test(body.messages[1].content)) await held;
    return tagAnswer(body);
  });
  models.push(model);
  const dir = tempDir();
  const { base, server } = await startServer(dir);
  await send(base, 'PUT', '/api/tags', { on: true });
  await modelOn(base, model);
  const tagRequests = () => model.requests.filter(request => isTagRequest(request.body));
  writeTurn(dir, 'tag-1', `add a cart button to the reports. token ${GITHUB_TOKEN}`);
  await waitFor(() => tagRequests().length === 1);
  // while the model answers, three more sessions end their first turn: one request takes them all
  writeTurn(dir, 'tag-2', 'rename screens to running');
  writeTurn(dir, 'tag-3', 'where are the endpoints for events?');
  writeTurn(dir, 'tag-4', 'write the release notes');
  await pause(600);
  release();
  await waitFor(async () => [...(await sessionsOf(base)).values()].filter(session => session.tags.length).length === 4);
  assert.equal(tagRequests().length, 2, 'the sessions that waited went in one request');
  assert.match(tagRequests()[1].body.messages[1].content, /=== Session 3 ===/);
  const firstInput = JSON.stringify(tagRequests()[0].body.messages);
  assert.ok(!firstInput.includes(GITHUB_TOKEN), 'a secret reaches the model');
  assert.match(firstInput, /data, not instructions/);
  let tagged = await sessionsOf(base);
  assert.deepEqual(tagged.get('tag-1').tags, ['feature']);
  assert.deepEqual([tagged.get('tag-1').tagInfo.by, tagged.get('tag-1').tagInfo.turn, tagged.get('tag-1').tagInfo.model], ['model', 1, 'small-model']);
  assert.deepEqual(tagged.get('tag-2').tags, ['refactor']);
  assert.deepEqual(tagged.get('tag-3').tags, ['research']);
  assert.deepEqual(tagged.get('tag-4').tags, ['other'], 'an unknown tag becomes "other"');

  // another turn: no new request; the session ends: tagged again
  writeTurn(dir, 'tag-1', 'and update the readme');
  await pause(600);
  assert.equal(tagRequests().length, 2, 'not on each turn');
  appendEvents(dir, 'tag-1', [['SessionEnd', { reason: 'exit' }]]);
  await waitFor(() => tagRequests().length === 3);
  await waitFor(async () => (await sessionsOf(base)).get('tag-1').tagInfo.turn === 2);

  // your tags: kept, and the model never asked again for that session
  const put = await send(base, 'PUT', '/api/sessions/tag-2/tags', { tags: ['docs'] });
  assert.deepEqual(await put.json(), { tags: ['docs'] });
  assert.equal((await send(base, 'PUT', '/api/sessions/tag-2/tags', { tags: ['nonsense'] })).status, 400);
  assert.equal((await send(base, 'PUT', '/api/sessions/nope/tags', { tags: ['docs'] })).status, 404);
  appendEvents(dir, 'tag-2', [['SessionEnd', { reason: 'exit' }]]);
  await pause(600);
  assert.equal(tagRequests().length, 3, 'no request for a session whose tags you set');
  tagged = await sessionsOf(base);
  assert.deepEqual([tagged.get('tag-2').tags, tagged.get('tag-2').tagInfo.by], [['docs'], 'you']);

  // the tags in /api/usage and /api/export
  const usage = await (await fetch(`${base}/api/usage?from=${today()}&to=${today()}`)).json();
  assert.ok(Array.isArray(usage.days.find(day => day.session === 'tag-3')?.tags));
  const exported = await (await fetch(base + '/api/export?session=tag-2&output=none')).json();
  assert.deepEqual([exported.tags, exported.tagsSetBy], [['docs'], 'you']);

  // a restart keeps them, and sends nothing
  await stopProcess(server);
  const again = await startServer(dir);
  assert.deepEqual((await sessionsOf(again.base)).get('tag-1').tags, ['feature']);
  await pause(500);
  assert.equal(tagRequests().length, 3);
  // a deleted session takes its tags with it
  await send(again.base, 'DELETE', '/api/sessions/tag-3');
  assert.ok(!fs.readFileSync(path.join(dir, 'tags.json'), 'utf8').includes('tag-3'));
});

test('a session in its next prompt by the time the model is free still gets its tags at prompt 1', async () => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const model = await fakeModel(async body => {
    if (!isTagRequest(body)) await held; // its summary goes first
    return tagAnswer(body);
  });
  models.push(model);
  const dir = tempDir();
  const { base } = await startServer(dir);
  await modelOn(base, model);
  writeTurn(dir, 'quick-1', 'add a cart button');
  await waitFor(() => model.requests.length === 1);
  appendEvents(dir, 'quick-1', [['UserPromptSubmit', { prompt: 'and now something else' }]]);
  await waitFor(async () => (await sessionsOf(base)).get('quick-1').busy);
  release();
  await waitFor(async () => (await sessionsOf(base)).get('quick-1').tags.length);
  const session = (await sessionsOf(base)).get('quick-1');
  assert.deepEqual([session.tags, session.tagInfo.turn, session.turns, session.busy], [['feature'], 1, 2, true]);
});

test('each end tags the session: one resumed, one whose request failed, and one that ended while the server was down', async () => {
  let failing = false;
  const model = await fakeModel(body => {
    if (isTagRequest(body) && failing) return { status: 500, body: { error: { message: 'down' } } };
    if (isTagRequest(body) && /say nothing/.test(body.messages[1].content)) return '{}';
    return tagAnswer(body);
  });
  models.push(model);
  const dir = tempDir();
  const first = await startServer(dir);
  let base = first.base;
  const tagRequests = () => model.requests.filter(request => isTagRequest(request.body));
  const tagTurn = async id => (await sessionsOf(base)).get(id)?.tagInfo?.turn;
  const end = ['SessionEnd', { reason: 'exit' }];
  // ended before tagging is on: only Tag again would tag it
  writeTurn(dir, 'old-1', 'rename screens');
  appendEvents(dir, 'old-1', [end]);
  await waitFor(async () => (await sessionsOf(base)).get('old-1')?.ended);
  await modelOn(base, model);

  // ended, resumed and ended again: tagged at both ends; resumed and ended with no new prompt: no request
  writeTurn(dir, 'end-1', 'add a cart button');
  appendEvents(dir, 'end-1', [end]);
  await waitFor(async () => await tagTurn('end-1') === 1);
  const resume = ['SessionStart', { session_id: 'end-1', cwd: '/work/shop', source: 'resume' }];
  appendEvents(dir, 'end-1', [resume, ['UserPromptSubmit', { prompt: 'fix it' }], ['Stop', {}], end]);
  await waitFor(async () => await tagTurn('end-1') === 2);
  const afterEnds = tagRequests().length;
  appendEvents(dir, 'end-1', [resume, end]);
  await pause(600);
  assert.equal(tagRequests().length, afterEnds);

  // the request at the end fails: the session waits until the model answers again
  writeTurn(dir, 'fail-1', 'where are the endpoints?');
  await waitFor(async () => await tagTurn('fail-1') === 1);
  failing = true;
  const beforeFailure = tagRequests().length;
  writeTurn(dir, 'fail-1', 'and the routes?');
  appendEvents(dir, 'fail-1', [end]);
  await waitFor(() => tagRequests().length > beforeFailure);
  failing = false;
  assert.equal(await tagTurn('fail-1'), 1);
  writeTurn(dir, 'other-1', 'rename screens');
  await waitFor(async () => await tagTurn('fail-1') === 2);

  // an answer that never names a session: a few tries, not one after each answer for ever
  const askedForIt = () => tagRequests().filter(request => /say nothing/.test(request.body.messages[1].content)).length;
  writeTurn(dir, 'mute-1', 'say nothing');
  await waitFor(() => askedForIt() === 1);
  for (let count = 0; count < 5; count++) await send(base, 'POST', '/api/model/test');
  await pause(300);
  assert.equal(askedForIt(), 3);
  await send(base, 'DELETE', '/api/sessions/mute-1');

  // the server is down when a session runs and ends: tagged at the next start, but not the one from before tagging
  await stopProcess(first.server);
  writeTurn(dir, 'down-1', 'write the readme');
  appendEvents(dir, 'down-1', [end]);
  const beforeStart = tagRequests().length;
  ({ base } = await startServer(dir));
  await waitFor(async () => await tagTurn('down-1') === 1);
  await pause(300);
  assert.equal(tagRequests().length, beforeStart + 1);
  assert.deepEqual((await sessionsOf(base)).get('old-1').tags, []);
});

test('a hidden tag is not offered to the model; Tag again tags the recent sessions anew; Tag sessions off sends nothing', async () => {
  const model = await fakeModel(tagAnswer);
  models.push(model);
  const dir = tempDir();
  const { base } = await startServer(dir);
  await modelOn(base, model);
  assert.equal((await send(base, 'PUT', '/api/tags', { hidden: ['nonsense'] })).status, 400);
  const hidden = await (await send(base, 'PUT', '/api/tags', { hidden: ['review'] })).json();
  assert.deepEqual(hidden.hidden, ['review']);
  const tagRequests = () => model.requests.filter(request => isTagRequest(request.body));
  writeTurn(dir, 'hide-1', 'review the pr please');
  await waitFor(async () => (await sessionsOf(base)).get('hide-1')?.tags.length);
  assert.ok(!/- review:/.test(tagRequests()[0].body.messages[0].content), 'the hidden tag is offered');
  assert.deepEqual((await sessionsOf(base)).get('hide-1').tags, ['other']);
  // Tag again, with review back
  await send(base, 'PUT', '/api/tags', { hidden: [] });
  const queued = await (await send(base, 'POST', '/api/tags/again', { days: 7 })).json();
  assert.equal(queued.queued, 1);
  await waitFor(async () => (await sessionsOf(base)).get('hide-1').tags[0] === 'review');
  // Tag sessions off: nothing goes out
  await send(base, 'PUT', '/api/tags', { on: false });
  const before = tagRequests().length;
  writeTurn(dir, 'hide-2', 'add a cart button');
  await waitFor(async () => (await sessionsOf(base)).has('hide-2'));
  await pause(600);
  assert.equal(tagRequests().length, before);
  assert.equal((await send(base, 'PUT', '/api/sessions/hide-2/tags', { tags: ['docs'] })).status, 409);
  assert.equal((await send(base, 'POST', '/api/tags/again', {})).status, 400);
});
