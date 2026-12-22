// The git worktrees that sessions left on disk, and the files they wrote in a repository that git does not track. Git
// says which worktrees there are and when it made each; the log says which session it was. It only reads.
'use strict';
const fs = require('fs');
const path = require('path');
const git = require('../changes/changes-repository');
const { changingCallsOf, placesOf, keyOf } = require('../changes/file-turns');
const { foldersGoneTo } = require('../changes/shell-paths');
const { shellCommandOf } = require('../../agents/registry');

const ADDS_WORKTREE = /\bgit(?:\.exe)?\b[^\n;|&]*\sworktree\s+add\b/;
const ANSWERS_A_CALL = new Set(['PostToolUse', 'PostToolUseFailure']);
const LATE_MS = 1000; // how late a call's event can be: the hook does not hold up the call, and some disks keep whole seconds
const NO_ANSWER_MS = 10 * 60000; // how long a call with no answer in the log can have run
const READS_AT_ONCE = 4; // repositories or worktrees git reads at the same time
const MAX_REPOSITORIES = 10; // of one session, looked at for untracked files
const MAX_FILES_SENT = 50;

const isIn = (key, folderKey) => key === folderKey || key.startsWith(folderKey + '/');
// one spelling for each folder: the log, or a worktree itself, can name it through a link or by a short Windows name
const folderKey = folder => keyOf(git.realPath(folder)).replace(/\/$/, '');

// like Promise.all(list.map(work)), a few at a time
async function mapFew(list, work) {
  const results = new Array(list.length);
  let next = 0;
  const worker = async () => { while (next < list.length) { const index = next++; results[index] = await work(list[index]); } };
  await Promise.all(Array.from({ length: Math.min(READS_AT_ONCE, list.length) }, worker));
  return results;
}

// ---- what the log says of a session

// { folders: the folders it worked in, keys: theirs, adds: [{ from, to, folders }] }: when each of its `git worktree add` calls ran
// (ms), and the folders the command goes to. Kept until the session has another event.
const kept = new WeakMap(); // session → { version, work }
function workOf(session) {
  const version = `${session.eventCount} ${session.events.length} ${session.events.at(-1)?.seq}`;
  if (kept.get(session)?.version === version) return kept.get(session).work;
  const folders = new Set([session.cwd].filter(Boolean)), adds = [], waiting = new Map();
  for (const event of session.events) {
    const { cwd, tool_name: tool, tool_input: input, tool_use_id: id } = event.data || {};
    if (typeof cwd === 'string' && cwd) folders.add(cwd);
    if (event.event === 'PreToolUse') {
      const command = shellCommandOf(tool, input);
      if (!command || !ADDS_WORKTREE.test(command)) continue;
      const from = Date.parse(event.ts), at = cwd || session.cwd || '.';
      const add = { from, to: from + NO_ANSWER_MS, folders: foldersGoneTo(command).filter(folder => !/^[\\/]{2}/.test(folder)).map(folder => path.resolve(at, folder)) }; // (//host/…: not looked for on the network)
      adds.push(add);
      if (id) waiting.set(id, add);
    } else if (ANSWERS_A_CALL.has(event.event) && waiting.has(id)) {
      waiting.get(id).to = Date.parse(event.ts);
      waiting.delete(id);
    }
  }
  const work = { folders: [...folders], keys: [...folders].map(folderKey), adds };
  kept.set(session, { version, work });
  return work;
}

const isDuring = (time, from, to) => time >= from - LATE_MS && time <= to;

// The sessions with a `git worktree add` that ran at this time → Map session → how long the call ran (ms); when none did,
// the one whose call was logged just after it.
function makersOf(madeAt, sessions) {
  const adds = sessions.flatMap(session => workOf(session).adds.map(add => ({ ...add, session }))).filter(add => isDuring(madeAt, add.from, add.to));
  const running = adds.filter(add => add.from <= madeAt);
  const makers = new Map();
  for (const { session, from, to } of running.length ? running : adds.sort((a, b) => a.from - b.from).slice(0, 1)) makers.set(session, Math.min(to - from, makers.get(session) ?? Infinity));
  return makers;
}

const isInScratchpad = (key, session) => !!session.scratchpad && path.isAbsolute(session.scratchpad) && isIn(key, folderKey(session.scratchpad));

// The sessions a worktree belongs to: those that made it (git made it while their `git worktree add` ran), have it in
// their scratchpad, or are in its folder. When no call made it, a tool of the agent can have: then also those that
// worked in it, if it was made while they ran. Those that made it come first, the
// shortest call before a longer one, which can have started the agent that made it; then the last active.
function ownersOf(worktree, sessions) {
  const key = folderKey(worktree.folder), madeAt = worktree.madeAt ? Date.parse(worktree.madeAt) : NaN;
  const makers = makersOf(madeAt, sessions);
  const owners = sessions.filter(session => makers.has(session) || isInScratchpad(key, session) || (session.cwd && isIn(folderKey(session.cwd), key))
    || (!makers.size && isDuring(madeAt, Date.parse(session.started), Date.parse(session.last)) && workOf(session).keys.some(each => isIn(each, key))));
  const callOf = session => makers.get(session) ?? Number.MAX_VALUE;
  return owners.sort((a, b) => callOf(a) - callOf(b) || (a.last < b.last ? 1 : -1));
}

// ---- what git says

// the top folder of the repository or worktree a folder is in: the nearest one with a `.git`; null: none
function topOf(folder) {
  for (let at = path.resolve(folder); ; at = path.dirname(at)) {
    if (fs.existsSync(path.join(at, '.git'))) return at;
    if (path.dirname(at) === at) return null;
  }
}

// the folders of a scratchpad that are worktrees: their `.git` is a file
function worktreesInScratchpad(session) {
  if (!session.scratchpad || !path.isAbsolute(session.scratchpad)) return [];
  let entries;
  try { entries = fs.readdirSync(session.scratchpad, { withFileTypes: true }); } catch { return []; }
  return entries.filter(entry => entry.isDirectory()).map(entry => path.join(session.scratchpad, entry.name))
    .filter(folder => { try { return fs.lstatSync(path.join(folder, '.git')).isFile(); } catch { return false; } });
}

// the added worktrees of every repository these sessions worked in: [{ folder, head, branch, madeAt, mainHead }]
async function addedWorktreesOf(sessions) {
  const folders = new Set(sessions.flatMap(session => [...workOf(session).folders, ...workOf(session).adds.flatMap(add => add.folders), ...worktreesInScratchpad(session)]));
  const tops = new Set([...folders].filter(git.isFolder).map(topOf).filter(Boolean));
  const repositories = new Map();
  for (const repo of await mapFew([...tops], git.repositoryOf)) if (repo.state === 'ok') repositories.set(folderKey(repo.gitDir), repo);
  const lists = await mapFew([...repositories.values()], repo => git.addedWorktrees(repo).catch(() => ({ mainHead: null, worktrees: [] })));
  return lists.flatMap(({ mainHead, worktrees }) => worktrees.map(worktree => ({ ...worktree, mainHead })));
}

// what a worktree holds that is nowhere else: { changed: files not committed, notPushed: commits }, or { error }
async function stateOf({ folder, mainHead }) {
  const repo = await git.repositoryOf(folder);
  if (repo.state !== 'ok') return { error: repo.error || repo.state };
  try {
    const [files, notPushed] = await Promise.all([git.uncommittedFiles(repo), git.countNotPushed(repo, mainHead)]);
    return { changed: files.length, notPushed };
  } catch (error) {
    return { error: error.message };
  }
}

// The worktrees that these sessions left: [{ folder, branch, head, madeAt, changed, notPushed, error?, sessions: their
// ids, as ownersOf has them }]. all: every session. Its own folders do not always lead to the repository of a session's
// worktree (a variable named them), and another session can have made a worktree it worked in.
async function leftWorktrees(sessions, all) {
  const wanted = new Set(sessions);
  const owned = (await addedWorktreesOf(all)).map(worktree => ({ worktree, owners: ownersOf(worktree, all) })).filter(({ owners }) => owners.some(owner => wanted.has(owner)));
  return mapFew(owned, async ({ worktree, owners }) => {
    const { folder, branch, head, madeAt } = worktree;
    return { folder, branch, head, madeAt, ...await stateOf(worktree), sessions: owners.map(owner => owner.id) };
  });
}

// The files the session wrote with its file tools that git does not track, but for those in its scratchpad and in the
// worktrees given: { count, files: [{ folder: the repository's, path, bytes }] }, with at most MAX_FILES_SENT files
async function untrackedFilesOf(session, worktrees) {
  const skipped = [...worktrees.map(worktree => worktree.folder), ...(session.scratchpad ? [session.scratchpad] : [])].map(folderKey);
  const written = new Map(); // top folder → the keys of the files written in it
  const placeOf = new Map(); // folder in the log → { folder: its real path, top }, or null: gone, not looked at, or in no repository
  const findPlace = logged => {
    if (!git.isFolder(logged)) return null;
    const folder = git.realPath(logged), key = folderKey(folder), top = skipped.some(each => isIn(key, each)) ? null : topOf(folder);
    return top && { folder, top };
  };
  for (const file of new Set(changingCallsOf(session).filter(call => call.files).flatMap(placesOf))) {
    const logged = path.dirname(file);
    if (!placeOf.has(logged)) placeOf.set(logged, findPlace(logged));
    const place = placeOf.get(logged);
    if (!place) continue;
    if (!written.has(place.top)) written.set(place.top, new Set());
    written.get(place.top).add(keyOf(path.join(place.folder, path.basename(file))));
  }
  const found = await mapFew([...written].slice(0, MAX_REPOSITORIES), async ([top, keys]) => {
    const names = await git.untrackedFiles({ folder: top, top }).catch(() => []);
    return names.filter(name => keys.has(keyOf(path.join(top, name)))).map(name => ({ folder: top, path: name }));
  });
  const files = found.flat(), sent = files.slice(0, MAX_FILES_SENT);
  const bytesOf = file => fs.promises.lstat(path.join(file.folder, file.path)).then(stat => stat.size, () => null);
  return { count: files.length, files: await Promise.all(sent.map(async file => ({ ...file, bytes: await bytesOf(file) }))) };
}

module.exports = { leftWorktrees, untrackedFilesOf, mapFew };
