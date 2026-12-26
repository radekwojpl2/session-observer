// Server-Sent Events: the open dashboard pages, and the messages pushed to them.
'use strict';
/** @import { IncomingMessage, ServerResponse } from 'http' */

const RECONNECT_DELAY_MS = 2000; // how long a page waits before reconnecting after the stream drops
/** @type {Set<ServerResponse>} */
const clients = new Set(); // open /api/stream responses
let started = false;       // nothing is pushed while the server is still loading the log at start-up
let muted = false;         // nothing is pushed while older days are read: the pages reload them in one go

/** @type {(type: string, payload: unknown) => string} */
const sseMessage = (type, payload) => `event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`;

/** @type {(type: string, payload: unknown) => void} */
function broadcast(type, payload) {
  if (!started || muted) return;
  const message = sseMessage(type, payload);
  for (const response of clients) response.write(message);
}

/** @type {(request: IncomingMessage, response: ServerResponse, helloPayload: unknown) => void} */
function addClient(request, response, helloPayload) {
  response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  response.write(`retry: ${RECONNECT_DELAY_MS}\n\n`);
  response.write(sseMessage('hello', helloPayload)); // on every (re)connect, so a restarted server shows its own version
  clients.add(response);
  request.on('close', () => clients.delete(response));
}

const pingClients = () => { for (const response of clients) response.write(': ping\n\n'); };
const startBroadcasting = () => { started = true; };
const isBroadcasting = () => started;
// whether the events read now are new ones: not those read at start, nor older days read on request
const isLive = () => started && !muted;
/** @type {<Result>(work: () => Result) => Result} */
function withoutBroadcasting(work) {
  muted = true;
  try { return work(); } finally { muted = false; }
}

module.exports = { broadcast, addClient, pingClients, startBroadcasting, isBroadcasting, isLive, withoutBroadcasting };
