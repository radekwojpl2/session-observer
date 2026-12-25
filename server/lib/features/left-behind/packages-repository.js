// The package installs in the log, of every session on disk, also of days that are not loaded; and the packages you chose
// to keep, in DATA_DIR/kept-packages.json. A log file is read again only after it changed; only its installs stay in memory.
'use strict';
/** @import { LoggedPackageCall } from './left-behind-types' */
const fs = require('fs');
const path = require('path');
const { DATA_DIR, SESSION_LOG_DIR } = require('../../building-blocks/config');
const { listDays, sessionFilesInDay, filesOfSession } = require('../../building-blocks/session-logs');
const { record, str } = require('../../building-blocks/json-guards');
const { redactSecrets } = require('../../building-blocks/redact');
const { shellCommandOf, DEFAULT_AGENT } = require('../../agents/registry');
const { packageCallsIn, MANAGER_IDS } = require('./install-commands');

const COMMAND_MAX = 300; // characters
const TITLE_MAX = 100;
// They look at the line of the log as it is, before it is parsed: a new line in a command is \n there, so the word after
// it follows an n.
const NAMES_A_MANAGER = new RegExp(`(?:\\b|\\\\[nrt])(?:${MANAGER_IDS.join('|')})\\d?\\b`), NAMES_AN_ACTION = /(?:\b|\\[nrt])(?:(?:un|re)?install|i|in|add|a|un|remove|rm)\b/;
/** @type {Map<string, { size: number, changed: number, calls: LoggedPackageCall[] }>} */
const read = new Map(); // name of a log file → { size, changed, calls }

// the calls of one session's log: [{ action, manager, name, command, from, to (ms), session, agent, title }]
/** @type {(text: string) => LoggedPackageCall[]} */
function callsOfLog(text) {
  /** @type {Omit<LoggedPackageCall, 'title'>[]} */
  const calls = [];
  /** @type {Map<unknown, unknown>} */
  const started = new Map();
  /** @type {string | null} */
  let title = null;
  for (const line of text.split('\n')) {
    const isPrompt = !title && line.includes('"UserPromptSubmit"');
    if (!isPrompt && !(line.includes('ToolUse"') && NAMES_A_MANAGER.test(line) && NAMES_AN_ACTION.test(line))) continue;
    let event;
    try { event = record(JSON.parse(line)); } catch { continue; } // half a line: it is still being written
    const data = record(event.data);
    if (isPrompt && event.event === 'UserPromptSubmit') title = String(data.prompt || '').replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX) || null;
    if (event.event === 'PreToolUse') started.set(data.tool_use_id, event.ts);
    if (event.event !== 'PostToolUse') continue; // (one that failed is PostToolUseFailure)
    const command = shellCommandOf(data.tool_name, data.tool_input);
    if (!command) continue;
    for (const call of packageCallsIn(command)) {
      calls.push({ ...call, command: redactSecrets(call.command).slice(0, COMMAND_MAX), from: Date.parse(String(started.get(data.tool_use_id) || event.ts)), to: Date.parse(String(event.ts)), session: str(event.session_id) ?? '', agent: str(event.agent) || DEFAULT_AGENT });
    }
  }
  return calls.map(call => ({ ...call, title }));
}

/** @type {(file: string) => Promise<LoggedPackageCall[]>} */
async function callsOfFile(file) {
  /** @type {import('fs').promises.FileHandle | undefined} */
  let handle;
  try {
    handle = await fs.promises.open(file);
    const { size, mtimeMs: changed } = await handle.stat(), name = path.basename(file), before = read.get(name);
    if (before?.size === size && before.changed === changed) return before.calls;
    const calls = callsOfLog(await handle.readFile('utf8'));
    read.set(name, { size, changed, calls });
    return calls;
  } catch {
    return []; // moved to the next day, or deleted, since it was listed
  } finally {
    await handle?.close();
  }
}

// of every session, the oldest call first
/** @type {() => Promise<LoggedPackageCall[]>} */
async function allPackageCalls() {
  const calls = [];
  for (const day of listDays(SESSION_LOG_DIR)) for (const name of sessionFilesInDay(SESSION_LOG_DIR, day)) calls.push(...await callsOfFile(path.join(SESSION_LOG_DIR, day, name))); // (one at a time: the server answers others in between)
  return calls.sort((a, b) => a.to - b.to);
}

/** @type {(sessionId: string) => Promise<boolean>} */
async function hasPackageCalls(sessionId) {
  for (const file of filesOfSession(SESSION_LOG_DIR, sessionId)) if ((await callsOfFile(file)).length) return true;
  return false;
}

// ---- the packages to keep: their ids ("npm:typescript")
const keptFile = path.join(DATA_DIR, 'kept-packages.json');

/** @type {() => Set<string>} */
function keptPackages() {
  try {
    const saved = JSON.parse(fs.readFileSync(keptFile, 'utf8'));
    return new Set(Array.isArray(saved) ? saved.filter(id => typeof id === 'string') : []);
  } catch (error) {
    const { code, message } = /** @type {NodeJS.ErrnoException} */ (error);
    if (code !== 'ENOENT') console.error('session-observer: could not load the kept packages:', message);
    return new Set();
  }
}

/** @type {(id: string, isKept: boolean) => void} */
function setKept(id, isKept) {
  const kept = keptPackages();
  if (kept.has(id) === isKept) return;
  if (isKept) kept.add(id); else kept.delete(id);
  const temporary = `${keptFile}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify([...kept]) + '\n', { mode: 0o600 });
  fs.renameSync(temporary, keptFile);
}

module.exports = { allPackageCalls, hasPackageCalls, callsOfLog, keptPackages, setKept };
