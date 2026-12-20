// Changes service: what a session changed. Its commits (the ones features/git found) with their files, the files not
// committed in its folder and in the other worktrees it worked in, the turn each file comes from, and one file's diff.
// Only a commit of the session, and only a file of that commit or of the files not committed, is ever read.
'use strict';
const path = require('path');
const repository = require('./changes-repository');
const { changingCallsOf, placesOf, callsByFile, keyOf } = require('./file-turns');

const MAX_COMMITS = 200; // the newest ones
const MAX_FOLDERS_TRIED = 10; // to find the repository of a session whose folder is gone
const KEPT_COMMITS = 500; // whose files stay in memory: a commit never changes

// files that usually hold secrets: listed, but their content is never sent
const HOLDS_SECRETS = /(?:^|\/)(?:\.env(?:\.(?!(?:example|sample|template|dist)$)[^/]+)?|[^/]+\.(?:pem|key|p12|pfx)|id_(?:rsa|dsa|ecdsa|ed25519))$/i;
const holdsSecrets = filePath => HOLDS_SECRETS.test(filePath);

// the names of a file: its own, and the one it had before
const namesOf = file => (file.oldPath ? [file.path, file.oldPath] : [file.path]);
const isSecret = file => namesOf(file).some(holdsSecrets);

// ---- reading the repositories

const keptCommits = new Map(); // "<git folder>\n<sha>" → { parent, files }

// the files of these commits of one repository → Map sha → { parent, files }, without those it no longer has
async function filesOfCommits(repo, shas) {
  const keyOfCommit = sha => `${repo.gitDir}\n${sha}`;
  const read = await repository.commitFiles(repo, shas.filter(sha => !keptCommits.has(keyOfCommit(sha))));
  const found = new Map(shas.map(sha => [sha, keptCommits.get(keyOfCommit(sha)) || read.get(sha)]).filter(([, commit]) => commit));
  for (const [sha, commit] of read) keptCommits.set(keyOfCommit(sha), commit);
  for (const key of keptCommits.keys()) {
    if (keptCommits.size <= KEPT_COMMITS) break;
    keptCommits.delete(key); // the oldest
  }
  return found;
}

// folder → its repository, each looked up once per request
function repositoryFinder() {
  const byFolder = new Map();
  return folder => {
    if (!byFolder.has(folder)) byFolder.set(folder, repository.repositoryOf(folder));
    return byFolder.get(folder);
  };
}

// the repository to read a commit in: the one of the folder it was made in, or of the session's folder when that one
// is gone (a worktree removed after its work)
async function repositoryOfCommit(commit, session, repositoryAt) {
  const own = await repositoryAt(commit.folder);
  return own.state === 'ok' ? own : repositoryAt(session.cwd);
}

const commitsOf = session => (session.git?.commits || []).slice(-MAX_COMMITS);

function groupedBy(list, keyOfItem) {
  const groups = new Map();
  for (const item of list) {
    const key = keyOfItem(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return groups;
}

// the session's commits, oldest first: [{ commit, repo, parent, files }]. files null: no repository has the commit now
async function readCommits(session, repositoryAt) {
  const commits = await Promise.all(commitsOf(session).map(async commit => ({ commit, repo: await repositoryOfCommit(commit, session, repositoryAt), parent: null, files: null })));
  const groups = groupedBy(commits.filter(({ repo }) => repo.state === 'ok'), ({ repo }) => repo.gitDir);
  await Promise.all([...groups.values()].map(async group => {
    const found = await filesOfCommits(group[0].repo, group.map(({ commit }) => commit.sha)).catch(() => new Map());
    for (const entry of group) Object.assign(entry, found.get(entry.commit.sha));
  }));
  return commits;
}

// A folder can be written in two ways: as the log has it, and as git has it, with its links and short names resolved.
// From both spellings of one folder, what makes them differ also does for the folders beside it.
// → { toGit, toLogged }, for keys of paths
function spellingsOf(loggedFolder, gitFolder) {
  const logged = keyOf(loggedFolder).split('/'), git = keyOf(gitFolder).split('/');
  while (logged.length > 1 && git.length > 1 && logged.at(-1) === git.at(-1)) { logged.pop(); git.pop(); }
  const change = (from, to) => key => (key === from || key.startsWith(from + '/') ? to + key.slice(from.length) : key);
  return { toGit: change(logged.join('/'), git.join('/')), toLogged: change(git.join('/'), logged.join('/')) };
}

// The worktrees the session has files in: the one of its folder first (whatever its state), then the repository's others
// that its calls worked in → [{ repo, calls }]. calls: those that worked there; null: all, as there is no other one.
async function worktreesOfSession(session, calls, repositoryAt) {
  const own = await repositoryAt(session.cwd);
  let known = own;
  const folders = [...new Set([...calls].reverse().map(call => call.folder))].filter(Boolean).slice(0, MAX_FOLDERS_TRIED);
  for (const folder of folders) {
    if (known.state === 'ok') break;
    known = await repositoryAt(folder);
  }
  if (known.state !== 'ok') return [{ repo: own, calls: null }];
  const tops = (await repository.worktreesOf(known)).map(top => ({ top, key: keyOf(top) }));
  if (known === own && tops.length < 2) return [{ repo: own, calls: null }];

  // The worktree a place is in: the innermost one, as one can be in a folder of another. Only the folder a call ran in
  // is looked up on disk. A path that a command names is compared as text: it can be anything, also part of a URL
  // (//host/…), which Windows would look for on the network.
  const { toGit, toLogged } = spellingsOf(known.roots[0], known.roots.at(-1));
  const innermost = key => tops.filter(each => key === each.key || key.startsWith(each.key + '/')).sort((a, b) => b.key.length - a.key.length)[0]?.key;
  const topByPlace = new Map();
  const topOf = (place, isCallFolder) => {
    if (!topByPlace.has(place)) {
      const key = keyOf(isCallFolder ? repository.realPath(place) : place);
      topByPlace.set(place, innermost(key) ?? innermost(toGit(key)));
    }
    return topByPlace.get(place);
  };
  const callsIn = new Map(tops.map(({ key }) => [key, []]));
  for (const call of calls) {
    // (a folder that is gone can be a removed worktree inside another one: it is not that other one)
    const tops = placesOf(call).map(place => (place !== call.folder ? topOf(place) : repository.isFolder(place) ? topOf(place, true) : null));
    for (const key of new Set(tops)) callsIn.get(key)?.push(call);
  }
  const ownKey = own.state === 'ok' ? keyOf(path.resolve(own.top)) : null;
  // (found by a folder its calls ran in, when there is one, and known by both spellings: the log can have either)
  const others = await Promise.all(tops.filter(({ key }) => key !== ownKey && callsIn.get(key).length).map(async ({ top, key }) => {
    const folder = callsIn.get(key).map(call => call.folder).find(each => each && repository.isFolder(each) && topOf(each, true) === key);
    const repo = await repositoryAt(folder || top);
    return { repo: repo.state === 'ok' ? { ...repo, roots: [...new Set([...repo.roots, toLogged(key)])] } : repo, calls: callsIn.get(key) };
  }));
  return [{ repo: own, calls: callsIn.get(ownKey) ?? null }, ...others.filter(({ repo }) => repo.state === 'ok')];
}

// the files not committed in a worktree: { state, error?, branch?, files?, left? }
async function readUncommitted(repo) {
  if (repo.state !== 'ok') return { state: repo.state, ...(repo.error && { error: repo.error }) };
  try {
    const [{ files, left }, branch] = await Promise.all([repository.uncommittedFiles(repo, holdsSecrets), repository.branchOf(repo)]);
    return { state: 'ok', branch, files: files.sort((a, b) => (a.path < b.path ? -1 : 1)), left };
  } catch (error) {
    return { state: 'failed', error: error.message };
  }
}

// ---- the turn of each file

const shownFile = (file, turn) => ({
  path: file.path, ...(file.oldPath && { oldPath: file.oldPath }), status: file.status, added: file.added, removed: file.removed,
  ...(file.binary && { binary: true }), ...(isSecret(file) && { secret: true }), turn,
});

// the turn of a file, under any of its names: an edit call before a shell command, then the last one
const turnOfFile = (callOf, file, range) => namesOf(file).map(name => callOf(name, range)).filter(Boolean).sort((a, b) => a.likely - b.likely || b.seq - a.seq)[0] || null;

// The files of the session's commits in one repository (entries, oldest first), with their turns → Map sha → files. Only
// calls after the session's previous commit of a file count for it. They can be in any worktree, also in a removed one.
async function committedWithTurns(session, calls, entries) {
  const worktrees = await repository.worktreesOf(entries[0].repo);
  const roots = [...new Set([...entries.flatMap(entry => [...entry.repo.roots, entry.commit.folder]), ...worktrees].filter(Boolean))];
  const callOf = callsByFile(calls, roots, entries.flatMap(entry => entry.files).flatMap(namesOf));

  const commitsOfFile = new Map(); // file → the commits of it so far: [{ time, parent }]
  // (a commit with the same parent is the one that this commit amends: it is not a commit before it)
  const previousCommit = (file, parent) => namesOf(file).flatMap(name => commitsOfFile.get(keyOf(name)) || [])
    .filter(previous => previous.parent !== parent).map(previous => previous.time).sort().at(-1) ?? null;

  const files = new Map();
  for (const { commit, parent, time, files: changed } of entries) {
    files.set(commit.sha, changed.map(file => shownFile(file, turnOfFile(callOf, file, { after: previousCommit(file, parent), until: time, seq: commit.seq }) || { seq: commit.seq, likely: true })));
    for (const name of changed.flatMap(namesOf)) commitsOfFile.set(keyOf(name), [...(commitsOfFile.get(keyOf(name)) || []), { time, parent }]);
  }
  return files;
}

// The files not committed in one worktree, with their turns. calls: those that worked there. Only calls after the last
// commit of a file count for it, the session's (entries: those of this worktree) or anyone's: what an older call did is
// committed.
async function uncommittedWithTurns(repo, files, calls, entries) {
  if (!files.length || !calls.length) return files.map(file => shownFile(file, null));
  const callOf = callsByFile(calls, repo.roots, files.flatMap(namesOf));
  const committedAt = new Map([...await repository.lastCommitTimes(repo, calls[0].ts)].map(([name, time]) => [keyOf(name), time]));
  for (const { time, files: changed } of entries) {
    for (const name of changed.flatMap(namesOf)) if (!(committedAt.get(keyOf(name)) > time)) committedAt.set(keyOf(name), time);
  }
  const lastCommit = file => namesOf(file).map(name => committedAt.get(keyOf(name))).filter(Boolean).sort().at(-1) ?? null;
  return files.map(file => shownFile(file, turnOfFile(callOf, file, { after: lastCommit(file) })));
}

// What the session changed:
//   commits: [{ sha, subject, branch, time, seq, files }], newest first. files null: no longer in the repository
//   notCommitted: { state: 'ok' | 'noRepository' | 'gone' | 'failed', error?, branch?, files?, left? }, in its folder
//   worktrees: [{ folder, branch, files, left }], the other worktrees it worked in that have files not committed
// A file: { path, oldPath?, status, added, removed, binary?, secret?, turn }. turn: { seq, likely }, or null: no call of
// the session names it.
async function sessionChanges(session) {
  const repositoryAt = repositoryFinder();
  const calls = changingCallsOf(session);
  const [commits, worktrees] = await Promise.all([readCommits(session, repositoryAt), worktreesOfSession(session, calls, repositoryAt)]);
  const timeOfEvent = new Map(session.events.map(event => [event.seq, event.ts]));
  for (const entry of commits) entry.time = timeOfEvent.get(entry.commit.seq) ?? entry.commit.time; // when its call started, while that event is held
  const groups = groupedBy(commits.filter(entry => entry.files), entry => entry.repo.gitDir);

  const filesBySha = new Map();
  for (const entries of groups.values()) for (const [sha, files] of await committedWithTurns(session, calls, entries)) filesBySha.set(sha, files);
  const [notCommitted, ...others] = await Promise.all(worktrees.map(async ({ repo, calls: callsThere }) => {
    const found = await readUncommitted(repo);
    if (!found.files) return found;
    // (a commit says its branch, not its worktree; with one worktree they are all from it)
    const entries = (groups.get(repo.gitDir) || []).filter(({ commit }) => !callsThere || !commit.branch || commit.branch === found.branch);
    return { ...found, folder: repo.top, files: await uncommittedWithTurns(repo, found.files, callsThere || calls, entries) };
  }));
  return {
    commits: commits.map(({ commit: { sha, subject, branch, time, seq } }) => ({ sha, subject, branch, time, seq, files: filesBySha.get(sha) || null })).reverse(),
    notCommitted,
    worktrees: others.filter(found => found.files?.length).map(({ folder, branch, files, left }) => ({ folder, branch, files, left })),
  };
}

// One file's diff: { hunks, cut }, or { note: 'secret' | 'binary' } when its content does not show. sha null: a file not
// committed, in the session's folder or in the other worktree it worked in whose folder is given. null when the session
// has no such commit or worktree, or that no such file.
async function fileDiff(session, sha, filePath, folder = null) {
  const commit = sha === null ? null : commitsOf(session).find(each => each.sha === sha);
  if (sha !== null && !commit) return null;
  const repositoryAt = repositoryFinder();
  const repo = commit ? await repositoryOfCommit(commit, session, repositoryAt)
    : folder === null ? await repositoryAt(session.cwd)
    : (await worktreesOfSession(session, changingCallsOf(session), repositoryAt)).find(worktree => worktree.repo.top === folder)?.repo;
  if (repo?.state !== 'ok') return null;
  const files = commit ? (await filesOfCommits(repo, [sha])).get(sha)?.files : (await repository.uncommittedFiles(repo, holdsSecrets)).files;
  const file = files?.find(each => each.path === filePath);
  if (!file) return null;
  if (isSecret(file)) return { note: 'secret' };
  if (file.binary) return { note: 'binary' };
  return commit ? repository.commitDiff(repo, sha, file) : repository.uncommittedDiff(repo, file);
}

module.exports = { sessionChanges, fileDiff };
