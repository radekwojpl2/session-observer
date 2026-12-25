// How the page asks the server and reads its answers (server/dashboard/building-blocks/server-answers.js), with fetch
// recorded.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE = ['json-guards.js', 'server-answers.js'].map(file => fs.readFileSync(path.join(__dirname, '..', '..', 'server', 'dashboard', 'building-blocks', file), 'utf8')).join('\n');

// respond: what fetch answers
function page(respond = () => ({ ok: true, status: 200, json: async () => [] })) {
  const requests = [];
  const run = vm.compileFunction(`${SOURCE}\nreturn { serverUrl, askServer, answerOrThrow, onLiveMessage };`, ['fetch']);
  return { requests, ...run(async (url, init) => { requests.push({ url, ...init }); return respond(); }) };
}
const refused = (status, body) => () => ({ ok: false, status, json: async () => { if (body === undefined) throw new SyntaxError('not JSON'); return body; } });

test('a route becomes its URL: the names in its path are filled, the other params go in the query', () => {
  const { serverUrl } = page();
  assert.equal(serverUrl('GET /api/sessions', {}), '/api/sessions');
  assert.equal(serverUrl('PUT /api/sessions/<id>/analyses/<kind>', { id: 'a/b c', kind: 'turn-1' }), '/api/sessions/a%2Fb%20c/analyses/turn-1');
  assert.equal(serverUrl('GET /api/sessions/<id>/picture', { id: 's1', width: '640' }), '/api/sessions/s1/picture?width=640');
  assert.equal(new URL(serverUrl('GET /api/changes/diff', { session: 's1', file: 'a b&c+d.js' }), 'http://x').searchParams.get('file'), 'a b&c+d.js');
});

test('it is asked with the method of the route, and a body only when there is one', async () => {
  const { askServer, requests } = page();
  await askServer('DELETE /api/sessions/<id>', { id: 's1' });
  await askServer('PUT /api/tags', {}, { on: true });
  assert.deepEqual(requests.map(({ url, method, body }) => ({ url, method, body })), [
    { url: '/api/sessions/s1', method: 'DELETE', body: undefined },
    { url: '/api/tags', method: 'PUT', body: '{"on":true}' },
  ]);
});

test('an error is never an answer: its message, or the HTTP status without one', async () => {
  const same = result => JSON.parse(JSON.stringify(result));
  assert.deepEqual(same(await page(refused(404, { error: 'unknown session' })).askServer('GET /api/context', {})), { answer: null, error: 'unknown session', status: 404 });
  assert.deepEqual(same(await page(refused(502)).askServer('GET /api/sessions', {})), { answer: null, error: 'HTTP 502', status: 502 });
  for (const body of [null, [], { error: { code: 5 } }]) assert.equal((await page(refused(500, body)).askServer('GET /api/sessions', {})).error, 'HTTP 500', JSON.stringify(body));
  await assert.rejects(page(refused(500, { error: 'it broke' })).answerOrThrow('GET /api/sessions', {}), { message: 'it broke' });
});

test('an answer of another kind than the route has is an error: a list for an object, an object for a list', async () => {
  const ask = (route, body) => page(() => ({ ok: true, status: 200, json: async () => body })).askServer(route, {});
  for (const [route, right, wrong] of [['GET /api/sessions', [], {}], ['GET /api/storage', {}, []], ['GET /api/storage', {}, null]]) {
    assert.equal((await ask(route, right)).error, null, route);
    const { answer, error } = await ask(route, wrong);
    assert.equal(answer, null, route);
    assert.match(error, /unexpected answer/, route);
  }
});

test('a live message is read as JSON, and one that is no object is left out', () => {
  const listeners = {}, taken = [];
  page().onLiveMessage({ addEventListener: (name, listener) => { listeners[name] = listener; } }, 'session-deleted', message => taken.push(message.id));
  listeners['session-deleted']({ data: '{"id":"s1"}' });
  listeners['session-deleted']({ data: '["s2"]' });
  listeners['session-deleted']({ data: 'null' });
  assert.deepEqual(taken, ['s1']);
});
