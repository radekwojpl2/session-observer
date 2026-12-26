// Processes service: the programs a session runs now, or left running after its agent stopped. The processes are read
// when it is asked, and for the badge (checkLeftRunning), once for all who ask at the same time, and only the last reading is kept, to tell the CPU use
// since then.
'use strict';
/**
 * @import { LeftRunning, Session } from '../sessions/session-types'
 * @import { RunningProgram } from '../../building-blocks/process-types'
 * @import { CpuOf, ProgramRow, ProgramTree, Reading, ShownPrograms } from './session-program-types'
 */
const { canReadProcesses, readProcesses } = require('../../building-blocks/process-table');
const { programName, sameStart } = require('../../building-blocks/agent-window');
const { redactSecrets } = require('../../building-blocks/redact');
const { sessionVariables } = require('../../agents/registry');
const { broadcast } = require('../../building-blocks/live-updates');
const { sessions, isAgentOpen, sessionSummary } = require('../sessions/sessions');
const { programTree, programsOfSession, agentProgramOf, countedPrograms } = require('./session-programs');

const ARGUMENTS_MAX = 400; // characters of a command line sent
const CPU_BETWEEN = { min: 800, max: 60000 }; // ms between two readings that tell the CPU use

/** @type {Promise<Reading> | null} */
let reading = null; // the read that runs: a promise of { tree, at, cpuOf }
/** @type {{ at: number, programs: Map<number, RunningProgram> } | null} */
let previous = null; // { at, programs: pid → program } of the reading before

/** @type {() => Promise<Reading>} */
async function read() {
  const programs = await readProcesses([...sessionVariables(), 'OBSERVER_PORT']); // the port tells the main dashboard from a dev one
  const at = Date.now(), before = previous, passed = before ? at - before.at : 0;
  const byPid = new Map(programs.map(program => [program.pid, program]));
  if (!before || passed >= CPU_BETWEEN.min) previous = { at, programs: byPid };
  // % of one core since the reading before; null: there is none to compare with
  /** @type {CpuOf} */
  const cpuOf = program => {
    const earlier = before && passed >= CPU_BETWEEN.min && passed <= CPU_BETWEEN.max ? before.programs.get(program.pid) : null;
    return earlier && sameStart(earlier.started, program.started) ? Math.max(0, Math.round(100 * (program.cpuMs - earlier.cpuMs) / passed)) : null;
  };
  return { tree: programTree(programs), cpuOf };
}

/** @type {() => Promise<Reading>} */
function readNow() {
  reading ||= read().finally(() => { reading = null; });
  return reading;
}

// the ids of the other sessions that are open in the same agent's process
/** @type {(session: Session) => Set<string>} */
const othersInProcess = session => new Set([...sessions.values()]
  .filter(other => other !== session && other.pid === session.pid && sameStart(other.pidStarted, session.pidStarted) && isAgentOpen(other)).map(other => other.id));

// what a reading has of the session: { state, rows } (session-programs.js). state: "running", its agent runs; "stopped",
// it does not; "unknown", its process was not recorded, and the session has not ended
/** @type {(tree: ProgramTree, session: Session) => { state: 'running' | 'unknown' | 'stopped', rows: ProgramRow[] }} */
function programsIn(tree, session) {
  const isOpen = isAgentOpen(session) && !!agentProgramOf(session, tree);
  const isUnknown = !session.pid && !session.ended;
  const rows = programsOfSession(session, tree, { isOpen: isOpen || isUnknown, others: isOpen ? othersInProcess(session) : undefined, ownPid: process.pid });
  return { state: isOpen ? 'running' : isUnknown ? 'unknown' : 'stopped', rows };
}

// { state, count, programs: [{ pid, depth, isAgent, name, args, cpu (% of one core, or null), memory, started }] };
// state "unsupported" on a system whose processes it cannot read. count: the programs without the shells around them.
/** @type {(session: Session) => Promise<ShownPrograms & { state: string }>} */
async function sessionProcesses(session) {
  if (!canReadProcesses) return { state: 'unsupported', count: 0, programs: [] };
  const { tree, cpuOf } = await readNow();
  const { state, rows } = programsIn(tree, session);
  if (state === 'stopped') setLeftRunning(session, countedPrograms(rows));
  return { state, ...programsToSend(rows, cpuOf) };
}

/** @type {(rows: ProgramRow[], cpuOf: CpuOf) => ShownPrograms} */
const programsToSend = (rows, cpuOf) => ({
  count: countedPrograms(rows).length,
  programs: rows.map(({ program, depth, isAgent }) => ({
    pid: program.pid, depth, isAgent, name: programName(program.name), args: redactSecrets(program.args).slice(0, ARGUMENTS_MAX),
    cpu: cpuOf(program), memory: program.memory, started: program.started ? new Date(program.started).toISOString() : null,
  })),
});

// what every loaded session whose agent stopped left running, from one reading: { supported, sessions: [{ session (its id),
// count, programs }] }, the last active session first
/** @type {() => Promise<{ supported: boolean, sessions: (ShownPrograms & { session: string })[] }>} */
async function allLeftRunning() {
  if (!canReadProcesses) return { supported: false, sessions: [] };
  const { tree, cpuOf } = await readNow();
  /** @type {(ShownPrograms & { session: string })[]} */
  const left = [];
  for (const session of [...sessions.values()].sort((a, b) => ((a.last ?? '') < (b.last ?? '') ? 1 : -1))) {
    const { state, rows } = programsIn(tree, session);
    if (state !== 'stopped') continue;
    setLeftRunning(session, countedPrograms(rows));
    if (rows.length) left.push({ session: session.id, ...programsToSend(rows, cpuOf) });
  }
  return { supported: true, sessions: left };
}

// ---- the badge of a session that left programs running
// a session's summary has how many; open pages hear of a change
/** @type {(session: Session, programs: LeftRunning[]) => void} */
function setLeftRunning(session, programs) {
  const isChanged = programs.length !== session.leftRunning.length;
  session.leftRunning = programs.map(({ pid, started }) => ({ pid, started }));
  if (isChanged) broadcast('session', sessionSummary(session));
}

const READ_AGAIN_MS = 10 * 60000; // while a badge shows: a process id that is used again by another program looks like it still runs

// a process with this id runs: enough between two readings, as a used id is given out again only after a while
/** @type {(pid: number) => boolean} */
function processRuns(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return /** @type {NodeJS.ErrnoException} */ (error).code !== 'ESRCH'; }
}

/** @type {(session: Session) => boolean} */
const isStopped = session => (session.pid ? !isAgentOpen(session) : session.ended);
/** @type {Set<string>} */
const seenStopped = new Set(); // the sessions whose agent was stopped at the last check
/** @type {Map<string, number>} */
const readStopped = new Map(); // those whose programs were read since → when, in ms

// On a timer (server.js). A session whose agent stopped has its programs read once, at the check after the one that saw
// it stopped: by then those that stop with the agent are gone. One reading does for all of them. After that, only
// whether the programs found still run is checked, which reads nothing; those with a badge are read again now and then.
/** @type {(now?: number) => Promise<void>} */
async function checkLeftRunning(now = Date.now()) {
  /** @type {Session[]} */
  const due = [];
  for (const session of sessions.values()) {
    if (!isStopped(session)) {
      seenStopped.delete(session.id);
      readStopped.delete(session.id);
      if (session.leftRunning.length) setLeftRunning(session, []);
    } else if (readStopped.has(session.id)) {
      if (session.leftRunning.length) setLeftRunning(session, session.leftRunning.filter(program => processRuns(program.pid)));
      if (session.leftRunning.length && now - (readStopped.get(session.id) ?? 0) >= READ_AGAIN_MS) due.push(session);
    } else if (seenStopped.has(session.id)) due.push(session);
    else seenStopped.add(session.id);
  }
  if (!due.length || !canReadProcesses) return;
  for (const session of due) readStopped.set(session.id, now);
  try {
    const { tree } = await readNow();
    for (const session of due) if (isStopped(session)) setLeftRunning(session, countedPrograms(programsIn(tree, session).rows));
  } catch { /* the processes could not be read: no badge, or the one before */ }
}

module.exports = { sessionProcesses, allLeftRunning, checkLeftRunning };
