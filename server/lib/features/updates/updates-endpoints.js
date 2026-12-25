// Updates endpoint (HTTP).
//   GET /api/update   { version, channel, dev, newer, command }: this server's version and channel ("dev" or
//                     "stable"), whether the version is a dev build, the newer version to update to (only the dev
//                     channel looks; null when there is none) and the command that updates
'use strict';
/** @import { Endpoint } from '../web/web-types' */
const { sendAnswer, sendServerError } = require('../web/http');
const service = require('./updates-service');

/** @type {Endpoint} */
async function getUpdate(request, response) {
  try {
    sendAnswer(response, 'GET /api/update', await service.updateStatus());
  } catch (error) {
    sendServerError(response, error);
  }
}

module.exports = { getUpdate };
