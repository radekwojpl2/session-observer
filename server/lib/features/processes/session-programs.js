// Which of the programs that run now are a session's: those under its agent's process, and those that carry the
// session's id in their environment (building-blocks/process-table.js), also when the shell or the agent that started
// them is gone. No file, no clock: the service gives it a reading.
'use strict';
const { sameStart, programName, isShell } = require('../../building-blocks/agent-window');

const HIDDEN_PROGRAMS = new Set(['conhost']); // Windows gives each console program one of these

// a reading, with what is asked of it: { byPid, parentOf(program), childrenOf(program) }. A parent that started after
// its child is another program that got the parent's id.
function programTree(programs) {
  const byPid = new Map(programs.map(program => [program.pid, program]));
  const parentOf = program => {
    const parent = byPid.get(program.ppid);
    if (!parent || parent === program) return null;
    return parent.started <= program.started || sameStart(parent.started, program.started) ? parent : null;
  };
  const children = new Map();
  for (const program of programs) {
    const parent = parentOf(program);
    if (parent) children.set(parent, [...(children.get(parent) || []), program]);
  }
  return { byPid, parentOf, childrenOf: program => children.get(program) || [] };
}

// the program and every one below it
function withDescendants(tree, root) {
  const found = new Set([root]);
  for (const program of found) for (const child of tree.childrenOf(program)) found.add(child);
  return found;
}

// the agent's process of a session, when it still runs, or null
function agentProgramOf(session, tree) {
  const program = session.pid ? tree.byPid.get(session.pid) : null;
  return program && sameStart(program.started, session.pidStarted) ? program : null;
}

// The session's programs, each after its parent: [{ program, depth, isAgent }].
//   isOpen: its agent is open. Then all of its agent's programs count, but not those of another session that is open in
// the same process (the Codex app runs several): `others` are the ids of those.
//   Not open: what is left. Programs under an agent's process that still runs are not: after /clear a new session goes on in it.
function programsOfSession(session, tree, { isOpen, others = new Set(), ownPid = null }) {
  const agent = agentProgramOf(session, tree);
  const underAgent = agent ? withDescendants(tree, agent) : new Set();
  const observer = tree.byPid.get(ownPid), own = observer ? withDescendants(tree, observer) : new Set(); // a hook can have started this server
  const carries = (program, ids) => Object.values(program.variables).some(id => ids.has(id));
  const isItsOwn = new Set([session.id]), members = new Set();
  for (const program of tree.byPid.values()) {
    if (own.has(program) || HIDDEN_PROGRAMS.has(programName(program.name))) continue;
    const hasId = carries(program, isItsOwn);
    const isMember = isOpen ? hasId || (underAgent.has(program) && !carries(program, others)) : hasId && !underAgent.has(program);
    if (isMember) members.add(program);
  }
  const rows = [], byStart = (a, b) => (a.started || 0) - (b.started || 0) || a.pid - b.pid;
  const add = (program, depth) => {
    rows.push({ program, depth, isAgent: program === agent });
    for (const child of tree.childrenOf(program).filter(each => members.has(each)).sort(byStart)) add(child, depth + 1);
  };
  const roots = [...members].filter(program => !members.has(tree.parentOf(program))).sort(byStart);
  for (const program of roots.sort((a, b) => (b === agent) - (a === agent))) add(program, 0);
  return rows;
}

// the programs to count of what is left: a shell only started the program under it, so it counts when nothing else is left
function countedPrograms(rows) {
  const programs = rows.map(row => row.program), others = programs.filter(program => !isShell(program.name));
  return others.length ? others : programs;
}

module.exports = { programTree, programsOfSession, agentProgramOf, countedPrograms };
