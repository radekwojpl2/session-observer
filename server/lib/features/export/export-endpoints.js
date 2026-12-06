// Export endpoints (HTTP).
//   GET /api/export?session=<id>[&turns=4|3-5|3-][&compaction=<n>][&output=none]
//       one session as one JSON document, for an agent to read (docs/export.md)
'use strict';
const { sendError, sendServerError, originOf } = require('../web/http');
const { withInspectLinks } = require('./session-export');
const service = require('./export-service');

// compact, not indented: an agent reads it, and pays for every space. Its inspect links use the address the request
// came to, so they open the dashboard the agent reached.
const sendExport = (request, response, document) => {
  response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(withInspectLinks(document, originOf(request))));
};

function getExport(request, response, url) {
  service.exportSession(url.searchParams).then(result => {
    if (result.status !== 200) return sendError(response, result.status, result.error);
    sendExport(request, response, result.document);
  }, error => sendServerError(response, error));
}

module.exports = { getExport };
