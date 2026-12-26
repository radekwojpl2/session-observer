// Storage service: what the data folder holds and where each agent keeps its own sessions, for the dashboard's Storage
// dialog; and removing the day folders before a day, through the event log (features/event-log), which holds them.
'use strict';
/**
 * @import { DeletedDays } from '../event-log/event-log-types'
 * @import { AgentLocation, AgentSize, StorageUse } from './storage-types'
 */
const path = require('path');
const { DATA_DIR, SESSION_LOG_DIR, KEEP_DAYS } = require('../../building-blocks/config');
const { sessionLogName, today } = require('../../building-blocks/session-logs');
const { DEFAULT_AGENT, AGENT_IDS, agentServer } = require('../../agents/registry');
const { sessions } = require('../sessions/sessions');
const { pinnedIds } = require('../sessions/pins-repository');
const eventLog = require('../event-log/event-log-service');
const repository = require('./storage-repository');

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// a path as the agent named it, without the Windows long-path prefix (\\?\) some agents add
/** @type {(file: string) => string} */
const plainPath = file => path.resolve(String(file).replace(/^[\\/]{2}[?.][\\/]/, ''));
/** @type {(a: string, b: string) => boolean} */
const samePart = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

// the folder every path shares (the folder of the one file, when there is one)
/** @type {(files: string[]) => string | null} */
function sharedFolder(files) {
  const parts = files.map(file => plainPath(file).split(path.sep));
  if (!parts.length) return null;
  if (parts.length === 1) return parts[0].slice(0, -1).join(path.sep);
  /** @type {string[]} */
  const shared = [];
  for (let index = 0; index < parts[0].length - 1; index++) {
    if (!parts.every(segments => segments[index] !== undefined && samePart(segments[index], parts[0][index]))) break;
    shared.push(parts[0][index]);
  }
  while (shared.length > 1 && /^\d+$/.test(shared[shared.length - 1])) shared.pop(); // date folders (Codex: YYYY/MM/DD)
  return shared.length ? shared.join(path.sep) || path.sep : null;
}

// Where each agent keeps its own sessions (its transcripts, rollouts or database), as the loaded sessions name them:
// [{ agent, sessions, folder }]. Session Observer reads them and never changes them.
/** @type {() => AgentLocation[]} */
function agentLocations() {
  /** @type {Map<string, Set<string>>} */
  const filesByAgent = new Map();
  /** @type {Map<string, number>} */
  const sessionsByAgent = new Map();
  for (const session of sessions.values()) {
    const agent = session.agent || DEFAULT_AGENT;
    const own = agentServer(agent)?.ownSessionFile?.(session) || session.transcript_path;
    if (!own) continue;
    let files = filesByAgent.get(agent);
    if (!files) filesByAgent.set(agent, files = new Set());
    files.add(plainPath(own));
    sessionsByAgent.set(agent, (sessionsByAgent.get(agent) || 0) + 1); // sessions, not files: OpenCode's share one database
  }
  return AGENT_IDS.filter(agent => filesByAgent.has(agent)).map(agent => {
    const files = [...(filesByAgent.get(agent) || [])];
    // a single shared file (OpenCode's database) is named itself, not its folder
    return { agent, sessions: sessionsByAgent.get(agent) || 0, folder: files.length === 1 && agent === 'opencode' ? files[0] : sharedFolder(files) };
  });
}

// what the data folder holds: { dataDir, logDir, keepDays, keptFrom, today, days: [{ day, bytes, sessions, pinned }],
// agents: [{ agent, bytes, sessions }], reports: { bytes, files }, other: [{ name, bytes, files }], locations }
/** @type {() => StorageUse} */
function storageUse() {
  const pinned = new Set(pinnedIds().map(sessionLogName));
  /** @type {Map<string, AgentSize>} */
  const byAgent = new Map();
  const days = repository.sessionLogDays().map(({ day, bytes, files }) => {
    for (const file of files) {
      const agent = file.agent || DEFAULT_AGENT;
      const total = byAgent.get(agent) || { agent, bytes: 0, sessions: 0 };
      total.bytes += file.bytes;
      total.sessions++;
      byAgent.set(agent, total);
    }
    return { day, bytes, sessions: files.length, pinned: files.filter(file => pinned.has(file.name)).length };
  });
  return {
    dataDir: DATA_DIR, logDir: SESSION_LOG_DIR, keepDays: KEEP_DAYS, keptFrom: eventLog.keptFromDay(), today: today(),
    days, agents: [...byAgent.values()].sort((a, b) => b.bytes - a.bytes),
    reports: repository.reportsSize(), other: repository.otherEntries(), locations: agentLocations(),
  };
}

// removes the day folders before `day`, but the pinned sessions; null when the day is no day, or after today
/** @type {(day: string | null) => DeletedDays | null} */
function deleteDaysBefore(day) {
  if (!day || !DAY_PATTERN.test(day) || !Number.isFinite(Date.parse(day + 'T00:00:00Z')) || day > today()) return null;
  return eventLog.deleteDaysBefore(day);
}

module.exports = { storageUse, deleteDaysBefore };
