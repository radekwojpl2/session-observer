// Sessions endpoints (HTTP).
//   GET    /api/sessions              every session's summary, newest first
//   DELETE /api/sessions/<id>         delete a session and its files
//   PUT    /api/sessions/<id>/pin     pin it      → { pinned }
//   DELETE /api/sessions/<id>/pin     unpin it    → { pinned }
//   POST   /api/sessions/<id>/focus   bring its agent's window to the front → { ok, reason? } (this machine only)
//   GET    /api/sessions/<id>/picture?width=<px>   a picture of that window, a JPEG; or { ok: false, reason } (the same)
//   GET    /api/sessions/<id>/text    the text its agent's console shows → { ok, window, cols, rows, cursor, lines } or
//                                     { ok: false, reason } (the same)
'use strict';
const { sendJson, sendError, sendServerError } = require('../web/http');
const { isLoopbackPeer } = require('../web/request-guard');
const service = require('./sessions-service');

const SESSION_PATH = /^\/api\/sessions\/([^/]+)(\/pin|\/focus|\/picture|\/text)?$/;
const PICTURE_WIDTH = { min: 160, max: 1600, default: 640 };

function getSessions(request, response) {
  sendJson(response, 200, service.sessionsNewestFirst());
}

function changePin(request, response, sessionId) {
  const summary = service.setPinned(sessionId, request.method === 'PUT');
  if (!summary) return sendError(response, 404, 'unknown session');
  sendJson(response, 200, { pinned: summary.pinned });
}

function deleteSession(response, sessionId) {
  if (!service.deleteSession(sessionId)) return sendError(response, 404, 'unknown session');
  sendJson(response, 200, { ok: true });
}

// a window on this machine: a dashboard opened from another one can't move it
async function focusSession(request, response, sessionId) {
  if (!isLoopbackPeer(request)) return sendError(response, 403, 'only from this machine');
  const result = await service.focusSession(sessionId);
  if (!result) return sendError(response, 404, 'unknown session');
  sendJson(response, 200, result);
}

// what its agent's window shows: it can show anything on your screen, so only to this machine
async function getPicture(request, response, url, sessionId) {
  if (!isLoopbackPeer(request)) return sendError(response, 403, 'only from this machine');
  const asked = Number(url.searchParams.get('width')) || PICTURE_WIDTH.default;
  const width = Math.round(Math.min(PICTURE_WIDTH.max, Math.max(PICTURE_WIDTH.min, asked)));
  const result = await service.pictureOfSession(sessionId, width);
  if (!result) return sendError(response, 404, 'unknown session');
  if (!result.ok) return sendJson(response, 200, result);
  // X-Agent-Window: which window it is, so the view can tell sessions in the tabs of one window apart; X-Agent-In-Front:
  // 0 when another tab of it shows, so the picture is of that tab; 1 when this one does; empty when it can't tell
  response.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': result.image.length, 'Cache-Control': 'no-store',
    'X-Agent-Window': result.window || '', 'X-Agent-In-Front': result.inFront === true ? '1' : result.inFront === false ? '0' : '' });
  response.end(result.image);
}

// what its agent's console shows, as text: each tab of a window has its own, minimized or not. Only to this machine.
async function getText(request, response, sessionId) {
  if (!isLoopbackPeer(request)) return sendError(response, 403, 'only from this machine');
  const result = await service.textOfSession(sessionId);
  if (!result) return sendError(response, 404, 'unknown session');
  sendJson(response, 200, result);
}

// a pin change, a session's delete, its window's focus, picture or text. Returns false when the request is none of them.
function handleSessionChanges(request, response, url) {
  const match = SESSION_PATH.exec(url.pathname);
  const pinChange = match?.[2] === '/pin' && (request.method === 'PUT' || request.method === 'DELETE');
  const sessionDelete = match && !match[2] && request.method === 'DELETE';
  const focus = match?.[2] === '/focus' && request.method === 'POST';
  const picture = match?.[2] === '/picture' && request.method === 'GET';
  const text = match?.[2] === '/text' && request.method === 'GET';
  if (!pinChange && !sessionDelete && !focus && !picture && !text) return false;
  let sessionId;
  try { sessionId = decodeURIComponent(match[1]); } catch { sendError(response, 400, 'bad session id'); return true; }
  try {
    if (focus) focusSession(request, response, sessionId).catch(error => sendServerError(response, error));
    else if (picture) getPicture(request, response, url, sessionId).catch(error => sendServerError(response, error));
    else if (text) getText(request, response, sessionId).catch(error => sendServerError(response, error));
    else if (pinChange) changePin(request, response, sessionId);
    else deleteSession(response, sessionId);
  } catch (error) {
    sendServerError(response, error);
  }
  return true;
}

module.exports = { getSessions, handleSessionChanges };
