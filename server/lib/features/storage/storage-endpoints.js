// Storage endpoints (HTTP).
//   GET  /api/storage                            what the data folder holds, and where each agent keeps its sessions
//   POST /api/storage/delete-before?day=<day>    remove the day folders before that UTC day (YYYY-MM-DD, at most today),
//                                                but the pinned sessions → { days, sessions, bytes, keptPinned, failed }
'use strict';
/** @import { Endpoint, Handler } from '../web/web-types' */
const { sendAnswer, sendError, sendServerError } = require('../web/http');
const service = require('./storage-service');

/** @type {Endpoint} */
function getStorage(request, response) {
  try { sendAnswer(response, 'GET /api/storage', service.storageUse()); } catch (error) { sendServerError(response, error); }
}

// the POST. Returns false when the request is not it.
/** @type {Handler} */
function handleStorageChanges(request, response, url) {
  if (request.method !== 'POST' || url.pathname !== '/api/storage/delete-before') return false;
  try {
    const result = service.deleteDaysBefore(url.searchParams.get('day'));
    if (!result) sendError(response, 400, 'day is a day (YYYY-MM-DD), at most today');
    else sendAnswer(response, 'POST /api/storage/delete-before', result);
  } catch (error) {
    sendServerError(response, error);
  }
  return true;
}

module.exports = { getStorage, handleStorageChanges };
