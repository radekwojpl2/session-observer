// Changes service: what a session changed. Its commits (the ones features/git found) with their files, the files not
// committed in its folder and in the other worktrees it worked in, the turn each file comes from, and one file's diff.
// Only a commit of the session, and only a file of that commit or of the files not committed, is ever read.
'use strict';
const path = require('path');
const repository = require('./changes-repository');
const { changingCallsOf, placesOf, callsByFile, keyOf } = require('./file-turns');
const { sessions } = require('../sessions/sessions');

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

const keptCommits = new Map(); // "<git folder>\n<sha>" → { parent, parents, files }

// the files of these commits of one repository → Map sha → { parent, parents, files }, without those it no longer has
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

// the commits in their order, but each after its parents: two of the same second can come the other way round
function parentsFirst(entries) {
  const bySha = new Map(entries.map(entry => [entry.commit.sha, entry]));
  const ordered = new Set();
  const add = entry => {
    if (ordered.has(entry)) return;
    for (const sha of entry.parents) if (bySha.has(sha)) add(bySha.get(sha));
    ordered.add(entry);
  };
  entries.forEach(add);
  return [...ordered];
}

// the session's commits, oldest first: [{ commit, repo, parent, parents, files }]. files null: no repository has the commit now
async function readCommits(session, repositoryAt) {
  const commits = await Promise.all(commitsOf(session).map(async commit => ({ commit, repo: await repositoryOfCommit(commit, session, repositoryAt), parent: null, parents: [], files: null })));
  const groups = groupedBy(commits.filter(({ repo }) => repo.state === 'ok'), ({ repo }) => repo.gitDir);
  await Promise.all([...groups.values()].map(async group => {
    const found = await filesOfCommits(group[0].repo, group.map(({ commit }) => commit.sha)).catch(() => new Map());
    for (const entry of group) Object.assign(entry, found.get(entry.commit.sha));
  }));
  return parentsFirst(commits);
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

// the files not committed in a worktree: { state, error?, branch?, head?, files?, left? }
async function readUncommitted(repo) {
  if (repo.state !== 'ok') return { state: repo.state, ...(repo.error && { error: repo.error }) };
  try {
    const [{ files, left }, branch, head] = await Promise.all([repository.uncommittedFiles(repo, holdsSecrets), repository.branchOf(repo), repository.headOf(repo)]);
    return { state: 'ok', branch, head, files: files.sort((a, b) => (a.path < b.path ? -1 : 1)), left };
  } catch (error) {
    return { state: 'failed', error: error.message };
  }
}

// ---- the turn of each file

const shownFile = (file, turn) => ({
  path: file.path, ...(file.oldPath && { oldPath: file.oldPath }), status: file.status, added: file.added, removed: file.removed,
  ...(file.binary && { binary: true }), ...(isSecret(file) && { secret: true }), turn: turn && { seq: turn.seq, likely: turn.likely },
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

// Is a folder in this worktree, and not in another one inside it? → folder → boolean
async function insideOf(repo) {
  const roots = repo.roots.map(root => keyOf(path.resolve(root)));
  const own = keyOf(path.resolve(repo.top));
  const inner = (await repository.worktreesOf(repo)).map(keyOf).filter(key => key.startsWith(own + '/')).map(key => key.slice(own.length));
  const isIn = (key, root) => key === root || key.startsWith(root + '/');
  return folder => {
    const key = folder ? keyOf(path.resolve(folder)) : '';
    return roots.some(root => isIn(key, root) && !inner.some(rest => isIn(key, root + rest)));
  };
}

// Whose a file not committed is, as git does not say it. Each session can have a claim: { rank, ts, turn }. An edit call
// that names the file is the best one, then a shell command that names it, then only to have worked in the folder last
// before the file was written. Of two that are the same, the later one.
const CLAIMS = { edit: 2, command: 1, worked: 0 };
const isBetter = (claim, other) => claim.rank > other.rank || (claim.rank === other.rank && claim.ts > other.ts);

// → (file, after) => the claim of the session with these calls, those that worked in the worktree, or null
function claimsOf(calls, roots, files) {
  const callOf = callsByFile(calls, roots, files.flatMap(namesOf));
  return (file, after) => {
    const turn = turnOfFile(callOf, file, { after, writtenAt: file.writtenAt });
    if (turn) return { rank: turn.likely ? CLAIMS.command : CLAIMS.edit, ts: turn.ts, turn };
    const last = calls.filter(({ ts }) => file.writtenAt === null || ts <= file.writtenAt).at(-1);
    return last ? { rank: CLAIMS.worked, ts: last.ts, turn: null } : null;
  };
}

// The files not committed in one worktree that are the session's, with their turns, and how many others there are →
// { files, others }. Only calls after the last commit of a file count for it,
// the session's (entries: those of this worktree) or anyone's: what an older call did is committed. A subagent's session
// and the one that started it have the same claim, so both have the file.
async function uncommittedWithTurns(session, repo, files, sessionCalls, entries) {
  if (!files.length) return { files: [], others: 0 };
  const isHere = await insideOf(repo), thoseHere = list => list.filter(call => placesOf(call).some(isHere));
  const calls = thoseHere(sessionCalls);
  if (!calls.length) return { files: [], others: files.length };
  const rivals = [...sessions.values()].filter(other => other !== session).map(other => thoseHere(changingCallsOf(other))).filter(list => list.length);
  const since = [calls, ...rivals].map(list => list[0].ts).sort()[0];
  const inHead = new Map([...await repository.lastCommitTimes(repo, since)].map(([name, time]) => [keyOf(name), time]));
  const committedAt = new Map(inHead);
  for (const { time, files: changed } of entries) {
    for (const name of changed.flatMap(namesOf)) if (!(committedAt.get(keyOf(name)) > time)) committedAt.set(keyOf(name), time);
  }
  const lastCommit = (times, file) => namesOf(file).map(name => times.get(keyOf(name))).filter(Boolean).sort().at(-1) ?? null;

  const ownClaim = claimsOf(calls, repo.roots, files);
  const rivalClaims = rivals.map(list => claimsOf(list, repo.roots, files));
  const own = [];
  for (const file of files) {
    const claim = ownClaim(file, lastCommit(committedAt, file));
    const isTaken = claim && rivalClaims.some(claimOf => { const other = claimOf(file, lastCommit(inHead, file)); return other && isBetter(other, claim); });
    if (claim && !isTaken) own.push(shownFile(file, claim.turn));
  }
  return { files: own, others: files.length - own.length };
}

// What the session changed:
//   commits: [{ sha, parents, subject, branch, repository, time, seq, files }], newest first, each before its parents.
//     parents: those that are commits of the session. files null: no longer in the repository
//   notCommitted: { state: 'ok' | 'noRepository' | 'gone' | 'failed', error?, folder?, branch?, head?, repository?,
//     files?, others?, left? }, in its folder. files: only the session's own; others: how many are not. head: the commit
//     the folder is at
//   worktrees: [{ folder, branch, head, repository, files, others, left }], the other worktrees it worked in that have
//     files of it not committed
// repository: a number for each repository, as a session can work in more than one.
// A file: { path, oldPath?, status, added, removed, binary?, secret?, turn }. turn: { seq, likely }, or null: no call of
// the session names it.
async function sessionChanges(session) {
  const repositoryAt = repositoryFinder();
  const calls = changingCallsOf(session);
  const [commits, worktrees] = await Promise.all([readCommits(session, repositoryAt), worktreesOfSession(session, calls, repositoryAt)]);
  const timeOfEvent = new Map(session.events.map(event => [event.seq, event.ts]));
  for (const entry of commits) entry.time = timeOfEvent.get(entry.commit.seq) ?? entry.commit.time; // when its call started, while that event is held
  const groups = groupedBy(commits.filter(entry => entry.files), entry => entry.repo.gitDir);
  const gitDirs = [...new Set([...commits, ...worktrees].map(({ repo }) => repo.gitDir).filter(Boolean))];
  const numberOf = repo => (repo.gitDir ? gitDirs.indexOf(repo.gitDir) : null);
  const shas = new Set(commits.map(({ commit }) => commit.sha));

  const filesBySha = new Map();
  for (const entries of groups.values()) for (const [sha, files] of await committedWithTurns(session, calls, entries)) filesBySha.set(sha, files);
  const [notCommitted, ...otherWorktrees] = await Promise.all(worktrees.map(async ({ repo, calls: callsThere }) => {
    const found = await readUncommitted(repo);
    if (!found.files) return found;
    // (a commit says its branch, not its worktree; with one worktree they are all from it)
    const entries = (groups.get(repo.gitDir) || []).filter(({ commit }) => !callsThere || !commit.branch || commit.branch === found.branch);
    return { ...found, folder: repo.top, repository: numberOf(repo), ...await uncommittedWithTurns(session, repo, found.files, callsThere || calls, entries) };
  }));
  return {
    commits: commits.map(({ commit: { sha, subject, branch, time, seq }, repo, parents }) => ({ sha, parents: parents.filter(parent => shas.has(parent)), subject, branch, repository: numberOf(repo), time, seq, files: filesBySha.get(sha) || null })).reverse(),
    notCommitted,
    worktrees: otherWorktrees.filter(found => found.files?.length).map(({ folder, branch, head, repository: number, files, others, left }) => ({ folder, branch, head, repository: number, files, others, left })),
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
