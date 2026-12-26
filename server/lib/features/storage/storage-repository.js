// Storage repository: what Session Observer keeps on disk, measured. The session logs per day folder (and per agent,
// from the first line of each file), the reports, and every other entry of the data folder, by name: files older
// versions left (events.sqlite, backups) show there.
'use strict';
/** @import { EntrySize, LogDay, Size } from './storage-types' */
const fs = require('fs');
const path = require('path');
const { DATA_DIR, SESSION_LOG_DIR, ANALYSES_DIR } = require('../../building-blocks/config');
const { listDays, sessionFilesInDay } = require('../../building-blocks/session-logs');

const FIRST_LINE_BYTES = 4096; // the agent is a top-level field, written before the event's data
const AGENT_FIELD = /^\{[^{]*?"agent"\s*:\s*"([\w-]+)"/;

/** @type {(file: string) => import('fs').Stats | null} */
const statOf = file => { try { return fs.statSync(file); } catch { return null; } };
/** @type {(directory: string) => string[]} */
const readNames = directory => { try { return fs.readdirSync(directory); } catch { return []; } };

// bytes and files under a path, folders included
/** @type {(target: string) => Size} */
function sizeOf(target) {
  const stat = statOf(target);
  if (!stat) return { bytes: 0, files: 0 };
  if (!stat.isDirectory()) return { bytes: stat.size, files: 1 };
  const total = { bytes: 0, files: 0 };
  for (const name of readNames(target)) {
    const inner = sizeOf(path.join(target, name));
    total.bytes += inner.bytes;
    total.files += inner.files;
  }
  return total;
}

// the agent a session file is from, as its first event says; null when it doesn't say (Claude Code before agents
// were named)
/** @type {(file: string) => string | null} */
function agentOfFile(file) {
  let descriptor;
  try {
    descriptor = fs.openSync(file, 'r');
    const buffer = Buffer.alloc(FIRST_LINE_BYTES);
    const read = fs.readSync(descriptor, buffer, 0, FIRST_LINE_BYTES, 0);
    return AGENT_FIELD.exec(buffer.toString('utf8', 0, read))?.[1] || null;
  } catch {
    return null;
  } finally {
    if (descriptor !== undefined) try { fs.closeSync(descriptor); } catch { /* ignore */ }
  }
}

// every day folder: [{ day, bytes, files: [{ name, bytes, agent }] }], oldest first
/** @type {() => LogDay[]} */
function sessionLogDays() {
  return listDays(SESSION_LOG_DIR).map(day => {
    const files = sessionFilesInDay(SESSION_LOG_DIR, day).map(name => {
      const file = path.join(SESSION_LOG_DIR, day, name);
      return { name, bytes: statOf(file)?.size || 0, agent: agentOfFile(file) };
    });
    return { day, bytes: files.reduce((sum, file) => sum + file.bytes, 0), files };
  });
}

// the data folder's other entries, by name: [{ name, bytes, files }], the largest first
/** @type {() => EntrySize[]} */
function otherEntries() {
  const known = new Set([path.basename(SESSION_LOG_DIR), path.basename(ANALYSES_DIR)]);
  return readNames(DATA_DIR).filter(name => !known.has(name))
    .map(name => ({ name, ...sizeOf(path.join(DATA_DIR, name)) }))
    .sort((a, b) => b.bytes - a.bytes);
}

const reportsSize = () => sizeOf(ANALYSES_DIR);

module.exports = { sessionLogDays, otherEntries, reportsSize };
