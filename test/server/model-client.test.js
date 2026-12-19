// The client of a model (features/model/model-client.js), called directly against a small HTTP server: an answer streamed
// in pieces that cut lines, characters and tags in two, thinking left out, a provider that refuses reasoning_effort, and
// the kind of each failure (stopped, unreachable, limited, key, error).
// Run with `node --test test/server/model-client.test.js`.
'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { stream, complete, listModels } = require('../../server/lib/features/model/model-client');

const servers = [];
after(() => servers.forEach(server => { server.closeAllConnections(); server.close(); }));

// a provider: answer(body, response) answers each request; resolves with the request the client takes
async function provider(answer) {
  const server = http.createServer(async (request, response) => {
    let text = '';
    for await (const chunk of request) text += chunk;
    answer(text ? JSON.parse(text) : null, response);
  });
  servers.push(server);
  await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve); });
  return { url: `http://127.0.0.1:${server.address().port}/v1`, key: '', model: 'small', messages: [{ role: 'user', content: 'hi' }], maxTokens: 50, timeoutMs: 5000 };
}

const event = content => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
const pause = ms => new Promise(resolve => { setTimeout(resolve, ms); });

// sends the bytes a few at a time, so that lines and characters come cut in two
async function sendCut(response, text, size) {
  response.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const bytes = Buffer.from(text);
  for (let at = 0; at < bytes.length; at += size) { response.write(bytes.subarray(at, at + size)); await pause(1); }
  response.end();
}

test('a streamed answer comes whole, however its bytes are cut', async () => {
  const request = await provider((body, response) => sendCut(response, event('- Dlaczego: ') + ': a comment\n\n' + event('zażółć ') + 'data: not JSON\n\n' + event('gęślą') + 'data: [DONE]\n\n', 7));
  const parts = [];
  const { text } = await stream(request, part => parts.push(part));
  assert.equal(text, '- Dlaczego: zażółć gęślą');
  assert.equal(parts.at(-1), text, 'each time the text so far');
  assert.ok(parts.length > 1, 'as it is written');
});

test('thinking never shows, also when its tags come in pieces', async () => {
  const pieces = ['<thi', 'nk>the person ', 'asks</th', 'ink>', '- What: ', 'a file is missing'];
  const request = await provider((body, response) => sendCut(response, pieces.map(event).join(''), 4000));
  const parts = [];
  const { text } = await stream(request, part => parts.push(part));
  assert.equal(text, '- What: a file is missing');
  assert.equal(parts.at(-1), text);
  assert.ok(parts.every(part => text.startsWith(part)), parts.join(' | '));
});

test('thinking with only its closing tag goes away once that tag comes', async () => {
  const pieces = ['the person asks', ' about a file', '</think>', '- What: ', 'a file is missing'];
  const request = await provider((body, response) => sendCut(response, pieces.map(event).join(''), 4000));
  const parts = [];
  const { text } = await stream(request, part => parts.push(part));
  assert.equal(text, '- What: a file is missing');
  assert.equal(parts.at(-1), text, 'the page shows the last text, without the thinking before it');
});

test('a streamed answer with no text is a failure, not an empty answer', async () => {
  const thinking = JSON.stringify({ choices: [{ delta: { reasoning_content: 'the person asks' } }] });
  for (const text of [`data: ${thinking}\n\ndata: [DONE]\n\n`, event('<think>only this</think>'), '']) {
    const request = await provider((body, response) => sendCut(response, text, 4000));
    await assert.rejects(stream(request, () => {}), { kind: 'error', message: 'the answer has no text' });
  }
});

test('a provider that refuses reasoning_effort is asked again without it, and not sent it after that', async () => {
  const efforts = [];
  const request = await provider((body, response) => {
    efforts.push(body.reasoning_effort);
    response.writeHead(body.reasoning_effort ? 400 : 200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(body.reasoning_effort ? { error: { message: 'Unrecognized field: reasoning_effort' } } : { choices: [{ message: { content: ' yes ' } }] }));
  });
  assert.deepEqual(await complete(request), { text: 'yes', tokens: null });
  await complete(request);
  assert.deepEqual(efforts, ['none', undefined, undefined]);
});

test('the caller ends an answer: before it is sent, and while it streams', async () => {
  const started = [];
  const request = await provider((body, response) => { started.push(1); response.writeHead(200); response.write(event('- What')); });
  await assert.rejects(stream({ ...request, signal: AbortSignal.abort() }, () => {}), { kind: 'stopped' });
  assert.equal(started.length, 0);
  const controller = new AbortController();
  await assert.rejects(stream({ ...request, signal: controller.signal }, () => controller.abort()), { kind: 'stopped' });
});

test('each failure says its kind', async () => {
  const silent = await provider(() => {});
  await assert.rejects(complete({ ...silent, timeoutMs: 80 }), { kind: 'unreachable', message: /^no answer in/ });
  const stuck = await provider((body, response) => { response.writeHead(200); response.write(event('- What')); });
  await assert.rejects(stream({ ...stuck, timeoutMs: 150 }, () => {}), { kind: 'unreachable' });
  await assert.rejects(complete({ ...silent, url: 'http://127.0.0.1:1/v1' }), { kind: 'unreachable' });
  for (const [status, kind] of [[429, 'limited'], [401, 'key'], [403, 'key'], [500, 'error']]) {
    const request = await provider((body, response) => { response.writeHead(status); response.end('{"error":{"message":"no"}}'); });
    await assert.rejects(complete(request), { kind, message: `HTTP ${status}: no` });
  }
  const page = await provider((body, response) => response.end('<html>'));
  await assert.rejects(complete(page), { kind: 'error', message: 'the answer is not JSON' });
});

test('the list of models: A–Z, once each, without the embedding ones', async () => {
  const request = await provider((body, response) => response.end(JSON.stringify({ data: [{ id: 'qwen' }, { id: 'gemma' }, { id: 'text-embedding-nomic' }, { id: 'qwen' }] })));
  assert.deepEqual(await listModels(request.url, ''), ['gemma', 'qwen']);
});
