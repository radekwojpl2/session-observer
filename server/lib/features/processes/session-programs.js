// Which of the programs that run now are a session's: those under its agent's process, and those that carry the
// session's id in their environment (building-blocks/process-table.js), also when the shell or the agent that started
// them is gone. No file, no clock: the service gives it a reading.
'use strict';
/**
 * @import { Session } from '../sessions/session-types'
 * @import { RunningProgram } from '../../building-blocks/process-types'
 * @import { ProgramRow, ProgramTree } from './session-program-types'
 */
const { MAIN_PORT } = require('../../building-blocks/config');
const { sameStart, programName, isShell } = require('../../building-blocks/agent-window');

const HIDDEN_PROGRAMS = new Set(['conhost']); // Windows gives each console program one of these

// a reading, with what is asked of it: { byPid, parentOf(program), childrenOf(program) }. A parent that started after
// its child is another program that got the parent's id.
/** @type {(programs: RunningProgram[]) => ProgramTree} */
function programTree(programs) {
  const byPid = new Map(programs.map(program => [program.pid, program]));
  /** @type {(program: RunningProgram) => RunningProgram | null} */
  const parentOf = program => {
    const parent = byPid.get(program.ppid);
    if (!parent || parent === program) return null;
    return (parent.started ?? 0) <= (program.started ?? 0) || sameStart(parent.started, program.started) ? parent : null;
  };
  /** @type {Map<RunningProgram, RunningProgram[]>} */
  const children = new Map();
  for (const program of programs) {
    const parent = parentOf(program);
    if (parent) children.set(parent, [...(children.get(parent) || []), program]);
  }
  return { byPid, parentOf, childrenOf: program => children.get(program) || [] };
}

// the program and every one below it
/** @type {(tree: ProgramTree, root: RunningProgram) => Set<RunningProgram>} */
function withDescendants(tree, root) {
  const found = new Set([root]);
  for (const program of found) for (const child of tree.childrenOf(program)) found.add(child);
  return found;
}

// the agent's process of a session, when it still runs, or null
/** @type {(session: Session, tree: ProgramTree) => RunningProgram | null} */
function agentProgramOf(session, tree) {
  const program = session.pid ? tree.byPid.get(session.pid) : null;
  return program && sameStart(program.started, session.pidStarted) ? program : null;
}

// the main dashboard's server: a hook starts it from a session, and it is meant to stay when that session ends. A server on
// another port is a dev dashboard, a program like any other. Its port is in its environment (OBSERVER_PORT); with none
// there it is on the main port, and its path has to say that it is Session Observer's.
/** @type {(program: RunningProgram) => boolean} */
function isMainDashboard({ args, variables }) {
  if (!/(?:^|[\\/\s"])server[\\/]server\.js"?$/.test(args)) return false;
  return variables.OBSERVER_PORT ? Number(variables.OBSERVER_PORT) === MAIN_PORT : /session-observer/i.test(args);
}

// what is never listed: the main dashboard and what runs under it, and what this server (ownPid) runs to read the list
/** @type {(tree: ProgramTree, ownPid: number | null) => Set<RunningProgram>} */
function hiddenPrograms(tree, ownPid) {
  /** @type {Set<RunningProgram>} */
  const hidden = new Set();
  for (const program of tree.byPid.values()) {
    if (HIDDEN_PROGRAMS.has(programName(program.name))) hidden.add(program);
    if (isMainDashboard(program)) for (const each of withDescendants(tree, program)) hidden.add(each);
  }
  const own = ownPid === null ? undefined : tree.byPid.get(ownPid);
  if (own) for (const each of withDescendants(tree, own)) if (each !== own) hidden.add(each);
  return hidden;
}

// The session's programs, each after its parent: [{ program, depth, isAgent }].
//   isOpen: its agent is open. Then all of its agent's programs count, but not those of another session that is open in
// the same process (the Codex app runs several): `others` are the ids of those.
//   Not open: what is left. Programs under an agent's process that still runs are not: after /clear a new session goes on in it.
/** @type {(session: Session, tree: ProgramTree, options: { isOpen: boolean, others?: Set<string> | undefined, ownPid?: number | null }) => ProgramRow[]} */
function programsOfSession(session, tree, { isOpen, others = new Set(), ownPid = null }) {
  const agent = agentProgramOf(session, tree);
  const underAgent = agent ? withDescendants(tree, agent) : new Set();
  const hidden = hiddenPrograms(tree, ownPid);
  /** @type {(program: RunningProgram, ids: Set<string>) => boolean} */
  const carries = (program, ids) => Object.values(program.variables).some(id => ids.has(id));
  const isItsOwn = new Set([session.id]);
  /** @type {Set<RunningProgram>} */
  const members = new Set();
  for (const program of tree.byPid.values()) {
    if (hidden.has(program)) continue;
    const hasId = carries(program, isItsOwn);
    const isMember = isOpen ? hasId || (underAgent.has(program) && !carries(program, others)) : hasId && !underAgent.has(program);
    if (isMember) members.add(program);
  }
  /** @type {ProgramRow[]} */
  const rows = [];
  /** @type {(a: RunningProgram, b: RunningProgram) => number} */
  const byStart = (a, b) => (a.started || 0) - (b.started || 0) || a.pid - b.pid;
  /** @type {(program: RunningProgram, depth: number) => void} */
  const add = (program, depth) => {
    rows.push({ program, depth, isAgent: program === agent });
    for (const child of tree.childrenOf(program).filter(each => members.has(each)).sort(byStart)) add(child, depth + 1);
  };
  const roots = [...members].filter(program => {
    const parent = tree.parentOf(program);
    return !parent || !members.has(parent);
  }).sort(byStart);
  for (const program of roots.sort((a, b) => Number(b === agent) - Number(a === agent))) add(program, 0);
  return rows;
}

// the programs to count of what is left: a shell only started the program under it, so it counts when nothing else is left
/** @type {(rows: ProgramRow[]) => RunningProgram[]} */
function countedPrograms(rows) {
  const programs = rows.map(row => row.program), others = programs.filter(program => !isShell(program.name));
  return others.length ? others : programs;
}

module.exports = { programTree, programsOfSession, agentProgramOf, countedPrograms };
