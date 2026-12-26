// Dashboard endpoints (HTTP): the page and its files, from server/dashboard.html and server/dashboard/.
//   GET /  and  /index.html                  the page
//   GET /favicon.ico                         nothing (204)
//   GET /dashboard/<path>.css|.js|.png       one of its files
'use strict';
/** @import { Endpoint, Handler, Response } from './web-types' */
const fs = require('fs');
const path = require('path');
const { DASHBOARD_PAGE, DASHBOARD_ASSETS_DIR } = require('../../building-blocks/config');
const guard = require('./request-guard');
const { sendError } = require('./http');

/** @type {Record<string, string>} */
const ASSET_CONTENT_TYPES = { '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png' };
// a file in the dashboard folder or its subfolders: every part of the path is a plain name (letters, digits, - and _,
// never a dot), and the file has a known extension, so a request can't leave the folder
const ASSET_PATH = /^\/dashboard\/((?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+)([.]css|[.]js|[.]png)$/;

/** @type {Endpoint} */
function getDashboardPage(request, response) {
  let html;
  try { html = fs.readFileSync(DASHBOARD_PAGE, 'utf8'); } catch { return sendError(response, 500, 'dashboard missing'); }
  response.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': guard.contentSecurityPolicy(html),
  });
  response.end(html);
}

/** @type {Endpoint} */
function getFavicon(request, response) {
  response.writeHead(204);
  response.end();
}

/** @type {(response: Response, asset: string[]) => void} */
function serveDashboardAsset(response, [, relativePath, extension]) {
  fs.readFile(path.join(DASHBOARD_ASSETS_DIR, ...relativePath.split('/')) + extension, (error, body) => {
    if (error) return sendError(response, 404, 'not found');
    // the browser itself fetches a notification's icon, outside the page, so same-origin would block it;
    // an image here is only the app logo, safe for anyone to load
    if (extension === '.png') response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    response.writeHead(200, { 'Content-Type': ASSET_CONTENT_TYPES[extension], 'Cache-Control': 'no-store' });
    response.end(body);
  });
}

// a file of the dashboard's. Returns false when the path is not one.
/** @type {Handler} */
function handleDashboardAsset(request, response, url) {
  const asset = ASSET_PATH.exec(url.pathname);
  if (!asset) return false;
  serveDashboardAsset(response, asset);
  return true;
}

module.exports = { getDashboardPage, getFavicon, handleDashboardAsset };
