// Tags endpoints (HTTP): what kind of work each session is (features/tags).
//   GET  /api/tags                  the built-in tags and what the model reads for each, whether the model tags sessions,
//                                   the hidden tags: { on, hidden, tags: [{ id, definition }], other, waiting }
//   PUT  /api/tags                  Settings → Model: { on?, hidden? } → the same as GET (this machine only)
//   POST /api/tags/again            tag the sessions of the last days again: { days? } → { queued } (this machine only)
//   PUT  /api/sessions/<id>/tags    set a session's tags yourself: { tags: [<id>] } → { tags }. The model never changes
//                                   them. 409 while tags are off (the model off, or Tag sessions off). Each session's tags are in GET /api/sessions (tags, tagInfo).
'use strict';
/** @import { Endpoint, Handler, Request, Response } from '../web/web-types' */
const { sendAnswer, sendError, sendServerError, readBody } = require('../web/http');
const { isLoopbackPeer } = require('../web/request-guard');
const service = require('./tags-service');

const MAX_BODY_BYTES = 4 * 1024;
const SESSION_TAGS = /^\/api\/sessions\/([^/]+)\/tags$/;

/** @type {Endpoint} */
function getTags(request, response) {
  sendAnswer(response, 'GET /api/tags', service.publicState());
}

/** @type {(request: Request) => Promise<{ body?: unknown, error?: string }>} */
async function readJson(request) {
  const text = await readBody(request, MAX_BODY_BYTES);
  if (text === null) return { error: 'the body is too long' };
  try { return { body: JSON.parse(text || '{}') }; } catch { return { error: 'the body is JSON' }; }
}

/** @type {(request: Request, response: Response) => Promise<void>} */
async function putSettings(request, response) {
  const { body, error } = await readJson(request);
  if (error) return sendError(response, 400, error);
  const result = service.updateSettings(body);
  if (result.error !== undefined) return sendError(response, 400, result.error);
  sendAnswer(response, 'PUT /api/tags', result.state);
}

/** @type {(request: Request, response: Response) => Promise<void>} */
async function postAgain(request, response) {
  const { body, error } = await readJson(request);
  if (error) return sendError(response, 400, error);
  const result = service.tagAgain(body);
  if (result.error !== undefined) return sendError(response, 400, result.error);
  sendAnswer(response, 'POST /api/tags/again', result);
}

/** @type {(request: Request, response: Response, sessionId: string) => Promise<void>} */
async function putSessionTags(request, response, sessionId) {
  const { body, error } = await readJson(request);
  if (error) return sendError(response, 400, error);
  const result = service.setTags(sessionId, body);
  if (result.error !== undefined) return sendError(response, result.status, result.error);
  sendAnswer(response, 'PUT /api/sessions/<id>/tags', result);
}

/** @type {Record<string, (request: Request, response: Response) => Promise<void>>} */
const CHANGES = { 'PUT /api/tags': putSettings, 'POST /api/tags/again': postAgain };

// a change of the settings, Tag again, or a session's tags. Returns false when the request is none of them.
/** @type {Handler} */
function handleTagChanges(request, response, url) {
  const change = CHANGES[`${request.method} ${url.pathname}`];
  if (change) {
    // they send session text to the model: only the dashboard on this machine
    if (!isLoopbackPeer(request)) { sendError(response, 403, 'only from this machine'); return true; }
    change(request, response).catch(error => sendServerError(response, error));
    return true;
  }
  const match = SESSION_TAGS.exec(url.pathname);
  if (!match || request.method !== 'PUT') return false;
  let sessionId;
  try { sessionId = decodeURIComponent(match[1]); } catch { sendError(response, 400, 'bad session id'); return true; }
  putSessionTags(request, response, sessionId).catch(error => sendServerError(response, error));
  return true;
}

module.exports = { getTags, handleTagChanges };
