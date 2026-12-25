// Server endpoints (HTTP): about this server, and its live updates.
//   GET /api/health     { ok, version, port, log, sessions }
//   GET /api/agents     the agents it knows (agents/registry.js)
//   GET /api/stream     Server-Sent Events: the live updates (building-blocks/live-updates.js)
'use strict';
/**
 * @import { LiveMessages } from './api-types'
 * @import { Endpoint } from './web-types'
 */
const { PORT, SESSION_LOG_DIR, VERSION } = require('../../building-blocks/config');
const { addClient } = require('../../building-blocks/live-updates');
const { canPictureWindows } = require('../../building-blocks/agent-window');
const { publicAgents } = require('../../agents/registry');
const { sessionCount } = require('../sessions/sessions-service');
const { sendAnswer } = require('./http');

const STARTED_AT = Date.now(); // tells an open page that another process answers: it numbers the events anew

/** @type {Endpoint} */
function getHealth(request, response) {
  sendAnswer(response, 'GET /api/health', { ok: true, version: VERSION, port: PORT, log: SESSION_LOG_DIR, sessions: sessionCount() });
}

/** @type {Endpoint} */
function getAgents(request, response) {
  sendAnswer(response, 'GET /api/agents', publicAgents());
}

/** @type {Endpoint} */
function openStream(request, response) {
  /** @type {LiveMessages['hello']} */
  const hello = { version: VERSION, canPictureWindows, startedAt: STARTED_AT };
  addClient(request, response, hello);
}

module.exports = { getHealth, getAgents, openStream };
