// Model endpoints (HTTP): Settings → Model, the optional model connection.
//   GET  /api/model           the settings (never the key: hasKey says whether one is saved) and how the last request went
//   PUT  /api/model           save them: { provider, url, model, contextTokens, language, key?, removeKey? } → the same as GET
//   POST /api/model/models    the models a provider serves: { provider, key? } → { models } or { failed: { kind, message } }
//                             (a custom provider's saved URL: the server calls no address a request names)
//   POST /api/model/test      ask the saved model one short question → { ok, reply, ms } or { ok: false, kind, message }
// The changes and the calls the server makes for them are for this machine only: a dashboard opened from another one
// can't send session text to an address of its choice.
'use strict';
/** @import { Endpoint, Handler, Request, Response } from '../web/web-types' */
const { sendAnswer, sendError, sendServerError, readBody } = require('../web/http');
const { isLoopbackPeer } = require('../web/request-guard');
const service = require('./model-service');

const MAX_BODY_BYTES = 16 * 1024;

/** @type {Endpoint} */
function getModel(request, response) {
  sendAnswer(response, 'GET /api/model', service.publicState());
}

/** @type {(request: Request) => Promise<{ body?: unknown, error?: string }>} */
async function readJson(request) {
  const text = await readBody(request, MAX_BODY_BYTES);
  if (text === null) return { error: 'the body is too long' };
  try { return { body: JSON.parse(text || '{}') }; } catch { return { error: 'the body is JSON' }; }
}

/** @type {(request: Request, response: Response) => Promise<void>} */
async function putModel(request, response) {
  const { body, error } = await readJson(request);
  if (error) return sendError(response, 400, error);
  const result = service.updateSettings(body);
  if (result.error !== undefined) return sendError(response, 400, result.error);
  sendAnswer(response, 'PUT /api/model', result.state);
}

/** @type {(request: Request, response: Response) => Promise<void>} */
async function postModels(request, response) {
  const { body, error } = await readJson(request);
  if (error) return sendError(response, 400, error);
  const result = await service.modelsAt(body);
  if (result.error !== undefined) return sendError(response, 400, result.error);
  sendAnswer(response, 'POST /api/model/models', result);
}

/** @type {(request: Request, response: Response) => Promise<void>} */
async function postTest(request, response) {
  sendAnswer(response, 'POST /api/model/test', await service.testModel());
}

/** @type {Record<string, (request: Request, response: Response) => Promise<void>>} */
const CHANGES = {
  'PUT /api/model': putModel,
  'POST /api/model/models': postModels,
  'POST /api/model/test': postTest,
};

// a change or a call. Returns false when the request is none of them.
/** @type {Handler} */
function handleModelChanges(request, response, url) {
  const change = CHANGES[`${request.method} ${url.pathname}`];
  if (!change) return false;
  if (!isLoopbackPeer(request)) { sendError(response, 403, 'only from this machine'); return true; }
  change(request, response).catch(error => sendServerError(response, error));
  return true;
}

module.exports = { getModel, handleModelChanges };
