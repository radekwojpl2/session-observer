// Export endpoints (HTTP).
//   GET /api/export?session=<id>[&turns=4|3-5|3-][&compaction=<n>][&output=none]
//       one session as one JSON document, for an agent to read (docs/export.md)
'use strict';
/**
 * @import { ApiAnswers } from '../web/api-types'
 * @import { Endpoint, Request, Response } from '../web/web-types'
 * @import { ExportDocument } from './export-types'
 */
const { sendError, sendServerError, originOf } = require('../web/http');
const { withInspectLinks } = require('./session-export');
const service = require('./export-service');

// compact, not indented: an agent reads it, and pays for every space. Its inspect links use the address the request
// came to, so they open the dashboard the agent reached.
/** @type {(request: Request, response: Response, document: ExportDocument) => void} */
const sendExport = (request, response, document) => {
  /** @type {ApiAnswers['GET /api/export']} */
  const answer = withInspectLinks(document, originOf(request));
  response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(answer));
};

/** @type {Endpoint} */
function getExport(request, response, url) {
  service.exportSession(url.searchParams).then(result => {
    if (result.status !== 200) return sendError(response, result.status, result.error);
    sendExport(request, response, result.document);
  }, error => sendServerError(response, error));
}

module.exports = { getExport };
