// Processes service: the programs a session runs now, or left running after its agent stopped. The processes are read
// only when it is asked, once for all who ask at the same time, and only the last reading is kept, to tell the CPU use
// since then.
'use strict';
const { canReadProcesses, readProcesses } = require('../../building-blocks/process-table');
const { programName, sameStart } = require('../../building-blocks/agent-window');
const { redactSecrets } = require('../../building-blocks/redact');
const { sessionVariables } = require('../../agents/registry');
const { sessions, isAgentOpen } = require('../sessions/sessions');
const { programTree, programsOfSession, agentProgramOf, countedPrograms } = require('./session-programs');

const ARGUMENTS_MAX = 400; // characters of a command line sent
const CPU_BETWEEN = { min: 800, max: 60000 }; // ms between two readings that tell the CPU use

let reading = null; // the read that runs: a promise of { tree, at, cpuOf }
let previous = null; // { at, programs: pid → program } of the reading before

async function read() {
  const programs = await readProcesses([...sessionVariables(), 'OBSERVER_PORT']); // the port tells the main dashboard from a dev one
  const at = Date.now(), before = previous, passed = before ? at - before.at : 0;
  const byPid = new Map(programs.map(program => [program.pid, program]));
  if (!before || passed >= CPU_BETWEEN.min) previous = { at, programs: byPid };
  // % of one core since the reading before; null: there is none to compare with
  const cpuOf = program => {
    const earlier = passed >= CPU_BETWEEN.min && passed <= CPU_BETWEEN.max ? before.programs.get(program.pid) : null;
    return earlier && sameStart(earlier.started, program.started) ? Math.max(0, Math.round(100 * (program.cpuMs - earlier.cpuMs) / passed)) : null;
  };
  return { tree: programTree(programs), cpuOf };
}

function readNow() {
  reading ||= read().finally(() => { reading = null; });
  return reading;
}

// the ids of the other sessions that are open in the same agent's process
const othersInProcess = session => new Set([...sessions.values()]
  .filter(other => other !== session && other.pid === session.pid && sameStart(other.pidStarted, session.pidStarted) && isAgentOpen(other)).map(other => other.id));

// what a reading has of the session: { state, rows } (session-programs.js). state: "running", its agent runs; "stopped",
// it does not; "unknown", its process was not recorded, and the session has not ended
function programsIn(tree, session) {
  const isOpen = isAgentOpen(session) && !!agentProgramOf(session, tree);
  const isUnknown = !session.pid && !session.ended;
  const rows = programsOfSession(session, tree, { isOpen: isOpen || isUnknown, others: isOpen ? othersInProcess(session) : undefined, ownPid: process.pid });
  return { state: isOpen ? 'running' : isUnknown ? 'unknown' : 'stopped', rows };
}

// { state, count, programs: [{ pid, depth, isAgent, name, args, cpu (% of one core, or null), memory, started }] };
// state "unsupported" on a system whose processes it cannot read. count: the programs without the shells around them.
async function sessionProcesses(session) {
  if (!canReadProcesses) return { state: 'unsupported', count: 0, programs: [] };
  const { tree, cpuOf } = await readNow();
  const { state, rows } = programsIn(tree, session);
  return {
    state, count: countedPrograms(rows).length,
    programs: rows.map(({ program, depth, isAgent }) => ({
      pid: program.pid, depth, isAgent, name: programName(program.name), args: redactSecrets(program.args).slice(0, ARGUMENTS_MAX),
      cpu: cpuOf(program), memory: program.memory, started: program.started ? new Date(program.started).toISOString() : null,
    })),
  };
}

module.exports = { sessionProcesses };
