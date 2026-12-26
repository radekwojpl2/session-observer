// Server endpoints (HTTP): about this server, and its live updates.
//   GET /api/health     { ok, version, port, log, sessions }
//   GET /api/agents     the agents it knows (agents/registry.js)
//   GET /api/stream     Server-Sent Events: the live updates (building-blocks/live-updates.js)
'use strict';
/** @import { Endpoint } from './web-types' */
const { PORT, SESSION_LOG_DIR, VERSION } = require('../../building-blocks/config');
const { addClient } = require('../../building-blocks/live-updates');
const { canPictureWindows } = require('../../building-blocks/agent-window');
const { publicAgents } = require('../../agents/registry');
const { sessionCount } = require('../sessions/sessions-service');
const { sendJson } = require('./http');

const STARTED_AT = Date.now(); // tells an open page that another process answers: it numbers the events anew

/** @type {Endpoint} */
function getHealth(request, response) {
  sendJson(response, 200, { ok: true, version: VERSION, port: PORT, log: SESSION_LOG_DIR, sessions: sessionCount() });
}

/** @type {Endpoint} */
function getAgents(request, response) {
  sendJson(response, 200, publicAgents());
}

/** @type {Endpoint} */
function openStream(request, response) {
  addClient(request, response, { version: VERSION, canPictureWindows, startedAt: STARTED_AT });
}

module.exports = { getHealth, getAgents, openStream };
