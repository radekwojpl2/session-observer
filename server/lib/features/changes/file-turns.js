// Which call of a session changed a file: the last edit call that names it, or else the last shell command that names
// its path ("likely": the command can also only have read it). A subagent's calls count too; those of a subagent with a
// session of its own (OpenCode, omp) stand for the call that started it. A call is named by its event's seq, from which
// the dashboard knows the turn.
'use strict';
/**
 * @import { Session } from '../sessions/session-types'
 * @import { CallOf, ChangingCall } from './change-types'
 */
const path = require('path');
const { shellCommandOf, editedFilesOf } = require('../../agents/registry');
const { sessions } = require('../sessions/sessions');
const { pathWordsOf, movedWordsOf, foldersGoneTo } = require('./shell-paths');

const IS_WINDOWS = process.platform === 'win32';
const IGNORES_CASE = IS_WINDOWS || process.platform === 'darwin';
const DENIED = 'PermissionDenied', FAILED = 'PostToolUseFailure';
const MAX_NAMES_IN_PATTERN = 300; // with more files, looking for their names first takes longer than reading the command

/** @type {(file: string) => string} */
const slashed = file => (IS_WINDOWS ? file.replace(/\\/g, '/') : file);
// one spelling for each file: / only, and lower case where the system does not tell cases apart
/** @type {(file: string) => string} */
const keyOf = file => (IGNORES_CASE ? slashed(file).toLowerCase() : slashed(file));
// Git Bash writes D:\a as /d/a
/** @type {(file: string) => string} */
const nativePath = file => (IS_WINDOWS ? file.replace(/^\/(?<drive>[A-Za-z])(?=\/|$)/, '$<drive>:') : file);
/** @type {(key: string) => string} */
const lastPartOf = key => key.slice(key.lastIndexOf('/') + 1);

// the sessions of the subagents this one started, each with the seq of the call that started it
/** @type {(session: Session) => { session: Session, seq: number }[]} */
function subagentSessionsOf(session) {
  if (!session.subagentCalls.size) return [];
  const found = [];
  for (const other of sessions.values()) {
    const started = other !== session && (other.parentCandidates || []).find(parent => parent.id === session.id && parent.callId !== null && session.subagentCalls.has(parent.callId));
    const call = started && session.events.find(event => event.event === 'PreToolUse' && event.data?.tool_use_id === started.callId);
    if (call) found.push({ session: other, seq: call.seq });
  }
  return found;
}

// the calls of one session that can have changed a file, kept until it has another event: who changed the files of a
// folder is asked of every session
/** @type {WeakMap<Session, { version: string, calls: ChangingCall[] }>} */
const keptCalls = new WeakMap(); // session → { version, calls }
/** @type {(session: Session) => ChangingCall[]} */
function ownCallsOf(session) {
  const version = `${session.events.length} ${session.events.at(-1)?.seq}`;
  const known = keptCalls.get(session);
  if (known?.version === version) return known.calls;
  /** @type {ChangingCall[]} */
  const calls = [];
  /** @type {(name: string) => Set<unknown>} */
  const answeredWith = name => new Set(session.events.filter(event => event.event === name).map(event => event.data?.tool_use_id).filter(Boolean));
  const denied = answeredWith(DENIED), failed = answeredWith(FAILED);
  for (const event of session.events) {
    if (event.event !== 'PreToolUse' || denied.has(event.data?.tool_use_id)) continue;
    const { tool_name: tool, tool_input: input, tool_use_id: id, cwd } = event.data || {};
    const call = { ts: event.ts, seq: event.seq, folder: cwd || session.cwd };
    const files = editedFilesOf(tool, input), command = shellCommandOf(tool, input);
    if (files.length && !failed.has(id)) calls.push({ ...call, files });
    else if (command) calls.push({ ...call, command }); // (one that failed can have changed files before it did)
  }
  keptCalls.set(session, { version, calls });
  return calls;
}

// The calls that can have changed a file, oldest first: { ts, seq, folder, files } of an edit call, { ts, seq, folder,
// command } of a shell call. seq: the call they all stand for (a subagent's session), or null: each its own.
/** @type {(session: Session, seq?: number | null, visited?: Set<Session>) => ChangingCall[]} */
function changingCallsOf(session, seq = null, visited = new Set()) {
  if (visited.has(session)) return [];
  visited.add(session);
  const calls = ownCallsOf(session).map(call => (seq === null ? call : { ...call, seq }));
  for (const child of subagentSessionsOf(session)) calls.push(...changingCallsOf(child.session, seq ?? child.seq, visited));
  return calls.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
}

/** @type {(name: string) => boolean} */
const isElsewhere = name => path.isAbsolute(name) || name.startsWith('..');

// The places on disk a call is about: the files it edits; or the folder a command ran in, or those it goes to, and the
// paths it names outside its folder. Kept with the call, as every session's are asked for.
/** @type {(call: ChangingCall) => string[]} */
function placesOf(call) {
  /** @type {(name: string) => string} */
  const at = name => path.resolve(call.folder || '.', nativePath(name));
  if (call.files) return call.files.map(at);
  if (call.places) return call.places;
  const goneTo = foldersGoneTo(call.command), named = [...pathWordsOf(call.command)].filter(word => isElsewhere(nativePath(word)));
  return call.places = [...(goneTo.length ? goneTo.map(at) : (call.folder ? [call.folder] : [])), ...named.map(at)];
}

// The calls that name each of the files (paths in a repository), whose top folder can be any of the roots.
// → callOf(file, { after, until, seq, changedAt, isDeleted }): { seq, likely, ts, moved? }, or null. Only calls after
// `after` and up to `until` count (ISO times, null: no limit), and the call `seq` itself; and only shell commands up to
// `changedAt`: a later one did not change the file. For a deleted file, a command that moves or deletes it (moved) is
// before one that only names it.
/** @type {(calls: ChangingCall[], roots: string[], files: string[]) => CallOf} */
function callsByFile(calls, roots, files) {
  const wanted = new Set(files.map(keyOf));
  const names = new Set([...wanted].map(lastPartOf));
  const anyName = names.size > MAX_NAMES_IN_PATTERN ? /(?:)/ : names.size ? new RegExp([...names].map(name => name.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('|'), IGNORES_CASE ? 'i' : '') : /(?!)/;
  const rootKeys = [...new Set(roots.map(root => keyOf(path.resolve(root)).replace(/\/$/, '') + '/'))];
  /** @type {Map<string, ChangingCall[]>} */
  const edits = new Map();
  /** @type {Map<string, ChangingCall[]>} */
  const shells = new Map();
  /** @type {Map<string, ChangingCall[]>} */
  const moves = new Map();

  // the file, as the repository names it, that a path in the log means; null: none of these
  /** @type {(full: string) => string | null} */
  const fileAt = full => {
    const key = keyOf(full);
    for (const root of rootKeys) if (key.startsWith(root) && wanted.has(key.slice(root.length))) return key.slice(root.length);
    return null;
  };
  /** @type {(found: Map<string, ChangingCall[]>, name: string, folders: (string | null)[], call: ChangingCall) => void} */
  const note = (found, name, folders, call) => {
    if (!names.has(lastPartOf(keyOf(name)))) return; // most words of a command name no file of these
    for (const folder of folders) {
      const file = folder && fileAt(path.resolve(folder, nativePath(name)));
      if (!file) continue;
      const known = found.get(file);
      if (!known) found.set(file, [call]);
      else if (known.at(-1) !== call) known.push(call);
    }
  };
  for (const call of calls) {
    for (const name of call.files || []) note(edits, name, [call.folder], call);
    // a command can go to another folder first: its paths are also taken from the repository's top
    if (!call.command || !anyName.test(call.command)) continue;
    for (const word of pathWordsOf(call.command)) note(shells, word, [call.folder, ...roots], call);
    for (const word of movedWordsOf(call.command)) note(moves, word, [call.folder, ...roots], call);
  }
  return (file, { after = null, until = null, seq = null, changedAt = null, isDeleted = false } = {}) => {
    /** @type {(call: ChangingCall) => boolean} */
    const isInRange = call => call.seq === seq || ((after === null || call.ts > after) && (until === null || call.ts <= until));
    /** @type {(found: Map<string, ChangingCall[]>) => ChangingCall[]} */
    const callsIn = found => (found.get(keyOf(file)) || []).filter(isInRange);
    /** @type {(found: Map<string, ChangingCall[]>) => ChangingCall | undefined} */
    const commandIn = found => callsIn(found).filter(({ ts }) => changedAt === null || ts <= changedAt).at(-1);
    const edit = callsIn(edits).at(-1), move = isDeleted ? commandIn(moves) : null;
    if (move && !(edit && edit.ts > move.ts)) return { seq: move.seq, likely: true, ts: move.ts, moved: true };
    const call = edit || commandIn(shells);
    return call ? { seq: call.seq, likely: !edit, ts: call.ts } : null;
  };
}

module.exports = { changingCallsOf, placesOf, callsByFile, keyOf };
