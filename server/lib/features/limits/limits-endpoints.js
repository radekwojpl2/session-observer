// Limits endpoint (HTTP).
//   GET /api/limits   the newest reading of each usage limit the agents reported (limit-types.d.ts)
//   GET /api/limits/agents   the agents on this machine, and the command for one that needs a setup to give its limits
//   PUT /api/limits/read-now   turn Read now on or off for an agent: { agent, on?, keyVariable? } → { agents }
//   POST /api/limits/read-now   ask that agent for its limits now: { agent } → { limits, failure }
// The last two start a program or send a request, so they are for this machine only.
'use strict';
/** @import { Endpoint, Handler, Request, Response } from '../web/web-types' */
const { isRecord } = require('../../building-blocks/json-guards');
const { sendAnswer, sendError, sendServerError, readBody } = require('../web/http');
const { isLoopbackPeer } = require('../web/request-guard');
const service = require('./limits-service');
const { changeReadNow, readNow } = require('./read-now-service');

const MAX_BODY_BYTES = 4 * 1024;

/** @type {Endpoint} */
function getLimits(request, response) {
  try {
    sendAnswer(response, 'GET /api/limits', service.currentLimits());
  } catch (error) {
    sendServerError(response, error);
  }
}

/** @type {Endpoint} */
function getLimitsAgents(request, response) {
  try {
    sendAnswer(response, 'GET /api/limits/agents', service.limitsAgents());
  } catch (error) {
    sendServerError(response, error);
  }
}

/** @type {(request: Request, response: Response) => Promise<void>} */
async function answerReadNow(request, response) {
  /** @type {unknown} */
  let body;
  try { body = JSON.parse(await readBody(request, MAX_BODY_BYTES) ?? ''); } catch { return sendError(response, 400, 'the body is JSON'); }
  if (request.method === 'PUT') {
    const refusal = changeReadNow(body);
    if (refusal) return sendError(response, 400, refusal);
    return sendAnswer(response, 'PUT /api/limits/read-now', { agents: service.limitsAgents() });
  }
  if (!isRecord(body) || typeof body.agent !== 'string') return sendError(response, 400, 'agent is an agent id');
  const failure = await readNow(body.agent);
  sendAnswer(response, 'POST /api/limits/read-now', { limits: service.currentLimits(), failure });
}

// Returns false when the request is not for Read now
/** @type {Handler} */
function handleReadNow(request, response, url) {
  if (url.pathname !== '/api/limits/read-now' || (request.method !== 'PUT' && request.method !== 'POST')) return false;
  if (!isLoopbackPeer(request)) { sendError(response, 403, 'only from this machine'); return true; }
  answerReadNow(request, response).catch(error => sendServerError(response, error));
  return true;
}

module.exports = { getLimits, getLimitsAgents, handleReadNow };
