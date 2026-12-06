// HTTP helpers every endpoint uses: JSON answers, errors, the request body and the address the request came to.
'use strict';
const { PORT } = require('../../building-blocks/config');

function sendJson(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
}

const sendError = (response, status, message) => sendJson(response, status, { error: message });
// an unexpected failure: the details (file paths, say) go to the server's log, not to the client
function sendServerError(response, error) {
  console.error(error);
  sendError(response, 500, 'server error, see the server log');
}

// a request's body as text, or null past maxBytes: the rest is read and dropped, so the client still gets the answer
function readBody(request, maxBytes) {
  return new Promise((resolve, reject) => {
    let chunks = [];
    let bytes = 0;
    request.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > maxBytes) chunks = null;
      else chunks?.push(chunk);
    });
    request.on('end', () => resolve(chunks && Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

// the address the request came to (request-guard.js has checked its Host): links made with it open the dashboard the
// client reached
const originOf = request => 'http://' + (request.headers.host || '127.0.0.1:' + PORT);

module.exports = { sendJson, sendError, sendServerError, readBody, originOf };
