// Analyses endpoints (HTTP): the reports agents send back (features/analyses).
//   GET    /api/analyses                           every session's reports, for Home
//   GET    /api/sessions/<id>/analyses             one session's reports
//   GET    /api/sessions/<id>/analyses/<kind>      one report, as HTML, in its sandbox
//   PUT    /api/sessions/<id>/analyses/<kind>      save one: the body is the HTML page (the agent's curl)
//   DELETE /api/sessions/<id>/analyses/<kind>      remove one
// <kind> is "session", "context", "compaction-<n>" or "turn-<n>". Open pages hear of each change.
'use strict';
/** @import { Endpoint, Handler, Request, Response } from '../web/web-types' */
const { sendAnswer, sendError, sendServerError, readBody, originOf } = require('../web/http');
const service = require('./analyses-service');

const SESSION_REPORTS_PATH = /^\/api\/sessions\/([^/]+)\/analyses(?:\/([^/]+))?$/;

/** @type {Endpoint} */
function getAllReports(request, response) {
  sendAnswer(response, 'GET /api/analyses', service.listAllReports());
}

/** @type {(response: Response, sessionId: string, kind: string) => void} */
function getReport(response, sessionId, kind) {
  const html = service.readReport(sessionId, kind);
  if (html === null) return sendError(response, 404, 'no such report');
  response.setHeader('X-Frame-Options', 'SAMEORIGIN'); // the dashboard shows it in a frame
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': service.REPORT_POLICY });
  response.end(service.reportAsShown(html));
}

/** @type {(response: Response, sessionId: string, kind: string) => void} */
function deleteReport(response, sessionId, kind) {
  if (!service.removeReport(sessionId, kind)) return sendError(response, 404, 'no such report');
  sendAnswer(response, 'DELETE /api/sessions/<id>/analyses/<kind>', { ok: true });
}

/** @type {(request: Request, response: Response, sessionId: string, kind: string) => Promise<void>} */
async function putReport(request, response, sessionId, kind) {
  if (!service.isKnownSession(sessionId)) return sendError(response, 404, 'unknown session');
  const html = await readBody(request, service.MAX_REPORT_BYTES);
  if (html === null) return sendError(response, 413, `a report is at most ${service.MAX_REPORT_BYTES} bytes`);
  if (!html.trim()) return sendError(response, 400, 'the body is the report: one HTML page');
  service.saveReport(sessionId, kind, html);
  const view = `${originOf(request)}/?layout=analyze#session=${encodeURIComponent(sessionId)}&report=${kind}`;
  sendAnswer(response, 'PUT /api/sessions/<id>/analyses/<kind>', { ok: true, kind, view }, 201);
}

/** @type {(request: Request, response: Response, sessionId: string, kind: string | undefined) => Promise<void>} */
async function serveSessionReports(request, response, sessionId, kind) {
  if (kind === undefined) {
    if (request.method !== 'GET') return sendError(response, 405, 'GET the list; PUT or DELETE one report');
    return sendAnswer(response, 'GET /api/sessions/<id>/analyses', service.listReports(sessionId));
  }
  if (!service.isReportKind(kind)) return sendError(response, 400, 'a report is about "session", "compaction-<n>" or "turn-<n>"');
  if (request.method === 'GET') return getReport(response, sessionId, kind);
  if (request.method === 'DELETE') return deleteReport(response, sessionId, kind);
  if (request.method !== 'PUT') return sendError(response, 405, 'PUT the report as the request body');
  return putReport(request, response, sessionId, kind);
}

// /api/sessions/<id>/analyses[/<kind>], any method. Returns false when the path is not one of these.
/** @type {Handler} */
function handleSessionReports(request, response, url) {
  const match = SESSION_REPORTS_PATH.exec(url.pathname);
  if (!match) return false;
  let sessionId;
  try { sessionId = decodeURIComponent(match[1]); } catch { sendError(response, 400, 'bad session id'); return true; }
  serveSessionReports(request, response, sessionId, match[2]).catch(error => sendServerError(response, error));
  return true;
}

module.exports = { getAllReports, handleSessionReports };
