// Limits endpoint (HTTP).
//   GET /api/limits   the newest reading of each usage limit the agents reported (limit-types.d.ts)
//   GET /api/limits/agents   the agents on this machine, and the command for one that needs a setup to give its limits
'use strict';
/** @import { Endpoint } from '../web/web-types' */
const { sendAnswer, sendServerError } = require('../web/http');
const service = require('./limits-service');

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

module.exports = { getLimits, getLimitsAgents };
