// Who may use the server, and the security headers every response carries.
//
// The dashboard shows prompts, file contents and command output, so only pages served by this server may use it.
// Host: a web page that points its own domain at 127.0.0.1 (DNS rebinding) sends that domain as Host, and is refused.
// Origin: a page on another site can still send a simple POST without a preflight; a request with a foreign Origin is
// refused, and a POST must carry this server's own Origin.
// Loopback names are always allowed; OBSERVER_HOST (when it names one address) and OBSERVER_ALLOWED_HOSTS add more.
'use strict';
/** @import { Request, Response } from './web-types' */
const crypto = require('crypto');
const { PORT, HOST, TOKEN, EXTRA_ALLOWED_HOSTS } = require('../../building-blocks/config');
const { sendError } = require('./http');

const LOOPBACK_NAMES = new Set(['localhost', '127.0.0.1', '::1']);
const WILDCARD_ADDRESSES = new Set(['0.0.0.0', '::', '']);
const ALLOWED_HOST_NAMES = new Set([
  ...LOOPBACK_NAMES,
  ...(WILDCARD_ADDRESSES.has(HOST) ? [] : [HOST.toLowerCase()]),
  ...EXTRA_ALLOWED_HOSTS,
]);

// "name", "name:port" or "[ipv6]:port"
const HOST_HEADER_PATTERN = /^(?:\[([0-9a-f:.]+)]|([^:[\]]+))(?::(\d+))?$/i;

/** @type {(hostHeader: string | undefined) => boolean} */
function isAllowedHost(hostHeader) {
  const match = HOST_HEADER_PATTERN.exec(String(hostHeader || ''));
  if (!match) return false;
  const name = (match[1] || match[2]).toLowerCase();
  const port = match[3] ? Number(match[3]) : 80;
  return ALLOWED_HOST_NAMES.has(name) && port === PORT;
}

/** @type {(origin: string) => boolean} */
function isAllowedOrigin(origin) {
  try {
    const url = new URL(origin);
    return url.protocol === 'http:' && isAllowedHost(url.host);
  } catch {
    return false;
  }
}

// Another machine (possible only when OBSERVER_HOST is not loopback) can send any Host it likes, so the Host check
// doesn't stop it: a peer that isn't this machine needs OBSERVER_TOKEN, and is refused while no token is set.
// The token comes as "Authorization: Bearer <token>" or as the cookie that opening /?token=<token> once sets.
const TOKEN_COOKIE = 'so_token';

/** @type {(request: Request) => boolean} */
const isLoopbackPeer = request => /^(?:::ffff:)?127\.|^::1$/.test(request.socket.remoteAddress || '');

/** @type {(text: string) => Buffer} */
const sha256 = text => crypto.createHash('sha256').update(String(text)).digest();

// compared in constant time
/** @type {(candidate: string | null | undefined) => boolean} */
function isValidToken(candidate) {
  return !!TOKEN && candidate != null && crypto.timingSafeEqual(sha256(candidate), sha256(TOKEN));
}

/** @type {(request: Request) => string | null} */
function tokenFromRequest(request) {
  const bearer = /^Bearer (.+)$/.exec(request.headers.authorization || '');
  if (bearer) return bearer[1];
  const cookie = new RegExp(`(?:^|;\\s*)${TOKEN_COOKIE}=([^;]+)`).exec(request.headers.cookie || '');
  try {
    return cookie ? decodeURIComponent(cookie[1]) : null;
  } catch {
    return null;
  }
}

const tokenCookieHeader = () => `${TOKEN_COOKIE}=${encodeURIComponent(TOKEN)}; HttpOnly; SameSite=Strict; Path=/`;

// sent with every response: no MIME sniffing, no framing (clickjacking), no referrer, no cross-site embedding
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

// The page's Content-Security-Policy: scripts only from this server, plus the page's own inline scripts by hash.
// The HTML parser turns CRLF into LF before the browser hashes a script, so the hash is taken over LF text.
/** @type {(html: string) => string} */
function contentSecurityPolicy(html) {
  const inlineScriptHashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => {
    const hash = crypto.createHash('sha256').update(match[1].replace(/\r\n?/g, '\n'), 'utf8').digest('base64');
    return `'sha256-${hash}'`;
  });
  return [
    "default-src 'none'",
    `script-src 'self' ${inlineScriptHashes.join(' ')}`.trim(),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:", // blob: the window pictures on Home, fetched by the page itself
    "connect-src 'self'",
    "frame-src 'self'", // the reports agents send back (features/analyses), each in its own sandbox
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

// Why a request that isn't from this server's own pages is refused, or null when it is fine.
/** @type {(request: Request) => string | null} */
function foreignRequestRefusal(request) {
  if (!isAllowedHost(request.headers.host)) return 'forbidden host';
  const origin = request.headers.origin;
  if (origin !== undefined && !isAllowedOrigin(origin)) return 'forbidden origin';
  if (request.method !== 'GET' && request.method !== 'HEAD' && !origin) return 'origin required';
  // a browser marks a request another site's page makes; a link from another site (a navigation) may still open the page
  if (request.headers['sec-fetch-site'] === 'cross-site' && request.headers['sec-fetch-mode'] !== 'navigate') return 'cross-site request';
  return null;
}

// Another machine needs the token. Returns true when the request was answered here (refused, or redirected).
/** @type {(request: Request, response: Response, url: URL) => boolean} */
function answeredPeerWithoutToken(request, response, url) {
  if (isLoopbackPeer(request)) return false;
  if (!TOKEN) {
    sendError(response, 403, 'access from another machine needs OBSERVER_TOKEN');
    return true;
  }
  const tokenInUrl = url.searchParams.get('token');
  if (tokenInUrl != null && isValidToken(tokenInUrl)) {
    // trade the URL token for a cookie, and drop it from the address bar
    response.writeHead(302, { Location: '/', 'Set-Cookie': tokenCookieHeader() });
    response.end();
    return true;
  }
  if (!isValidToken(tokenFromRequest(request))) {
    sendError(response, 401, 'token required');
    return true;
  }
  return false;
}

module.exports = {
  LOOPBACK_NAMES, WILDCARD_ADDRESSES, SECURITY_HEADERS,
  isAllowedHost, isAllowedOrigin, isLoopbackPeer, isValidToken, tokenFromRequest, tokenCookieHeader, contentSecurityPolicy,
  foreignRequestRefusal, answeredPeerWithoutToken,
};
