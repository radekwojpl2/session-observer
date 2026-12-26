// Settings from the environment, and the files the server reads.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { record, str } = require('./json-guards');

const SERVER_DIR = path.join(__dirname, '..', '..');

const MAIN_PORT = 4777; // the port of the main dashboard, the one the hooks start; a dev dashboard runs on another
const PORT = Number(process.env.OBSERVER_PORT || MAIN_PORT);
const HOST = process.env.OBSERVER_HOST || '127.0.0.1'; // local only by default
const DATA_DIR = process.env.OBSERVER_DATA_DIR || path.join(os.homedir(), '.claude', 'session-observer');
const LOG_FILE = path.join(DATA_DIR, 'events.jsonl'); // the former combined log, no longer read
const SESSION_LOG_DIR = path.join(DATA_DIR, 'sessions');
const ANALYSES_DIR = path.join(DATA_DIR, 'analyses'); // the reports agents send back (features/analyses)
// days of session folders read at start, today included; the dashboard can load older ones (0: every day)
const LOAD_DAYS = (days => (Number.isFinite(days) && days >= 0 ? Math.floor(days) : 7))(Number(process.env.OBSERVER_LOAD_DAYS || 7));
// days of session folders kept, today included: older ones are deleted at start and once a day, but for pinned
// sessions (features/event-log). 0, the default: every day is kept.
const KEEP_DAYS = (days => (Number.isFinite(days) && days >= 0 ? Math.floor(days) : 0))(Number(process.env.OBSERVER_KEEP_DAYS || 0));

// the least time between two summaries of a session while a turn runs: a new one is made once the agent did something
// (features/summaries). A small local model takes seconds to answer, so this keeps busy sessions from filling its queue.
// 0: only when a turn ends
const SUMMARY_REFRESH_MS = (ms => (Number.isFinite(ms) && ms >= 0 ? Math.floor(ms) : 15000))(Number(process.env.OBSERVER_SUMMARY_REFRESH_MS ?? 15000));

const MAX_EVENTS_PER_SESSION = Number(process.env.OBSERVER_MAX_EVENTS || 5000);
const MAX_ALL_EVENTS = Number(process.env.OBSERVER_MAX_ALL_EVENTS || 10000);
const CONTEXT_WINDOW = Number(process.env.OBSERVER_CONTEXT_WINDOW || 200000);
// characters kept per text in the Context view, so one huge output can't stall the page
const CONTEXT_FIELD_MAX = Number(process.env.OBSERVER_CONTEXT_FIELD || 100000);
// a peer that isn't this machine needs this token (see request-guard.js)
const TOKEN = String(process.env.OBSERVER_TOKEN || '');
const EXTRA_ALLOWED_HOSTS = String(process.env.OBSERVER_ALLOWED_HOSTS || '')
  .split(',').map(host => host.trim().toLowerCase()).filter(Boolean);

const DASHBOARD_PAGE = path.join(SERVER_DIR, 'dashboard.html');
const DASHBOARD_ASSETS_DIR = path.join(SERVER_DIR, 'dashboard'); // the page's stylesheet and scripts

// this server's version, shown in the dashboard header: the server outlives plugin updates until it is restarted
function readPluginVersion() {
  try {
    const manifest = path.join(SERVER_DIR, '..', '.claude-plugin', 'plugin.json');
    return str(record(JSON.parse(fs.readFileSync(manifest, 'utf8'))).version) || null;
  } catch {
    return null;
  }
}
const VERSION = readPluginVersion();

module.exports = {
  PORT, MAIN_PORT, HOST, DATA_DIR, LOG_FILE, SESSION_LOG_DIR, ANALYSES_DIR, LOAD_DAYS, KEEP_DAYS, SUMMARY_REFRESH_MS,
  MAX_EVENTS_PER_SESSION, MAX_ALL_EVENTS, CONTEXT_WINDOW, CONTEXT_FIELD_MAX,
  TOKEN, EXTRA_ALLOWED_HOSTS, DASHBOARD_PAGE, DASHBOARD_ASSETS_DIR, VERSION,
};
