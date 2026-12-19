// Explanations endpoints (HTTP): Explain in Details and Chat (features/explanations).
//   POST /api/sessions/<id>/explain   { kind: turn | step | text, seq, text?, language? } → the answer, as it is written:
//                                     one JSON object a line (application/x-ndjson):
//                                       { type: 'start', model, cut }   cut: part of the input was left out to fit
//                                       { type: 'text', text }          the answer so far, instead of the text before
//                                       { type: 'done' } or { type: 'error', kind, message }
// Closing the request (Stop on the page) ends the model's answer. A request that is not right gets a JSON error first.
'use strict';
const { sendError, sendServerError, readBody } = require('../web/http');
const { isLoopbackPeer } = require('../web/request-guard');
const service = require('./explanations-service');

const EXPLAIN_PATH = /^\/api\/sessions\/([^/]+)\/explain$/;
const MAX_BODY_BYTES = 128 * 1024; // a selection of up to 20000 characters, as JSON

async function postExplanation(request, response, sessionId) {
  const text = await readBody(request, MAX_BODY_BYTES);
  if (text === null) return sendError(response, 413, 'the body is too long');
  let ask;
  try { ask = JSON.parse(text || '{}'); } catch { return sendError(response, 400, 'the body is JSON'); }
  const ended = new AbortController();
  response.on('close', () => { if (!response.writableFinished) ended.abort(); });
  const started = service.startExplanation(sessionId, ask, ended.signal);
  if (started.error) return sendError(response, started.status, started.error);
  response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
  const send = line => { if (!response.writableEnded) response.write(JSON.stringify(line) + '\n'); };
  send({ type: 'start', model: started.model, cut: started.cut });
  try {
    await started.answer(text => send({ type: 'text', text }));
    send({ type: 'done' });
  } catch (error) {
    if (!ended.signal.aborted) send({ type: 'error', kind: error.kind || 'error', message: String(error.message || '').slice(0, 300) });
  }
  response.end();
}

// POST /api/sessions/<id>/explain. Returns false when the request is not one.
function handleExplanations(request, response, url) {
  const match = EXPLAIN_PATH.exec(url.pathname);
  if (!match) return false;
  if (request.method !== 'POST') { sendError(response, 405, 'POST only'); return true; }
  // it sends session text to the model: only the dashboard on this machine (as features/tags)
  if (!isLoopbackPeer(request)) { sendError(response, 403, 'only from this machine'); return true; }
  let sessionId;
  try { sessionId = decodeURIComponent(match[1]); } catch { sendError(response, 400, 'bad session id'); return true; }
  postExplanation(request, response, sessionId).catch(error => {
    if (response.headersSent) response.end();
    else sendServerError(response, error);
  });
  return true;
}

module.exports = { handleExplanations };
