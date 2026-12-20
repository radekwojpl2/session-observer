// Helpers the end-to-end tests share: a free port, polling until a check passes, stopping a server process, and a fake
// model that serves the OpenAI-compatible API.
'use strict';
const net = require('node:net');
const http = require('node:http');

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
    probe.on('error', reject);
  });
}

// polls check() until it returns something truthy; fails early if `child` (a server process) has exited
async function waitFor(check, ms = 8000, child = null) {
  const end = Date.now() + ms;
  let lastError;
  while (Date.now() < end) {
    if (child && child.exitCode != null) throw new Error(`the server exited (${child.exitCode})`);
    try { const value = await check(); if (value) return value; } catch (error) { lastError = error; }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw lastError || new Error('timed out');
}

// kills a child process and resolves once it has exited
async function stopProcess(child) {
  if (!child) return;
  const running = child.exitCode == null && child.signalCode == null;
  const exited = running ? new Promise(resolve => child.once('exit', resolve)) : null;
  child.kill();
  if (exited) await exited;
}

// A model that serves GET /v1/models and POST /v1/chat/completions (features/model). answer(body) → { status, body },
// { parts, delayMs } (a streamed reply written slowly) or the text of a reply; a request with stream: true gets the
// text as server-sent events, a word at a time. Each request it got is in .requests ({ body, headers }); .closed counts
// the streams the client ended before their end. Close it when the test ends.
async function fakeModel(answer) {
  const requests = [];
  const listed = { count: 0 }, closed = { count: 0 };
  const streamed = async (response, parts, delayMs) => {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    let gone = false;
    response.on('close', () => { if (!response.writableFinished) { gone = true; closed.count++; } });
    for (const part of parts) {
      if (gone) return;
      response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: part } }] })}\n\n`);
      if (delayMs) await new Promise(resolve => setTimeout(resolve, delayMs));
    }
    if (!gone) response.end('data: [DONE]\n\n');
  };
  const server = http.createServer((request, response) => {
    let text = '';
    request.on('data', chunk => { text += chunk; });
    request.on('end', async () => {
      if (request.url === '/v1/models') {
        listed.count++;
        response.writeHead(200, { 'Content-Type': 'application/json' });
        return response.end(JSON.stringify({ data: [{ id: 'small-model' }, { id: 'text-embedding-x' }] }));
      }
      const body = JSON.parse(text || '{}');
      requests.push({ body, headers: request.headers });
      const reply = await answer(body);
      if (body.stream && typeof reply === 'string') return streamed(response, reply.split(/(?<= )/), 0);
      if (reply?.parts) return streamed(response, reply.parts, reply.delayMs || 0);
      const { status = 200, payload } = typeof reply === 'string'
        ? { payload: { choices: [{ message: { role: 'assistant', content: reply } }], usage: { prompt_tokens: 10, completion_tokens: 5 } } }
        : { status: reply.status, payload: reply.body };
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(payload));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}/v1`, requests, get listed() { return listed.count; }, get closed() { return closed.count; }, close: () => { server.closeAllConnections?.(); server.close(); } };
}

module.exports = { freePort, waitFor, stopProcess, fakeModel };
