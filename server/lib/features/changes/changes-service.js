// Changes service: what a session changed. Its commits (the ones features/git found) with their files, the files not
// committed in its folder and in the other worktrees it worked in, the turn each file comes from, and one file's diff.
// Only a commit of the session, and only a file of that commit or of the session's own files not committed, is ever read.
'use strict';
/**
 * @import { Session } from '../sessions/session-types'
 * @import { GitWork } from '../git/git-types'
 * @import { CallOf, CallRange, ChangedFile, ChangingCall, Claim, CommitEntry, CommitFiles, FileDiff, FileSide, FileTurn, FolderRepository, OwnFile, OwnUncommitted, ReadCommit, Repository, RepositoryAt, SessionChanges, SessionWork, SessionWorktree, ShownChanges, ShownFile, ShownSide, Uncommitted } from './change-types'
 */
const path = require('path');
const repository = require('./changes-repository');
const { imageTypeOf } = require('./image-type');
const { changingCallsOf, placesOf, callsByFile, keyOf } = require('./file-turns');
const { sessions } = require('../sessions/sessions');

const MAX_COMMITS = 200; // the newest ones
const MAX_FOLDERS_TRIED = 10; // to find the repository of a session whose folder is gone
const MAX_NEW_FILES = 500; // shown: a session can make a folder of files that git was not told to ignore
const MAX_FILES_LOOKED_AT = 5000; // for whose they are; those that the session names come first
const KEPT_COMMITS = 500; // whose files stay in memory: a commit never changes

// files that usually hold secrets: listed, but their content is never sent
const HOLDS_SECRETS = /(?:^|\/)(?:\.env(?:\.(?!(?:example|sample|template|dist)$)[^/]+)?|[^/]+\.(?:pem|key|p12|pfx)|id_(?:rsa|dsa|ecdsa|ed25519))$/i;
/** @type {(filePath: string) => boolean} */
const holdsSecrets = filePath => HOLDS_SECRETS.test(filePath);

// the names of a file: its own, and the one it had before
/** @type {(file: ChangedFile) => string[]} */
const namesOf = file => (file.oldPath ? [file.path, file.oldPath] : [file.path]);
/** @type {(file: ChangedFile) => boolean} */
const isSecret = file => namesOf(file).some(holdsSecrets);

// ---- reading the repositories

/** @type {Map<string, CommitFiles>} */
const keptCommits = new Map(); // "<git folder>\n<sha>" → { parent, parents, files }

// the files of these commits of one repository → Map sha → { parent, parents, files }, without those it no longer has
/** @type {(repo: Repository, shas: string[]) => Promise<Map<string, CommitFiles>>} */
async function filesOfCommits(repo, shas) {
  /** @type {(sha: string) => string} */
  const keyOfCommit = sha => `${repo.gitDir}\n${sha}`;
  const read = await repository.commitFiles(repo, shas.filter(sha => !keptCommits.has(keyOfCommit(sha))));
  /** @type {Map<string, CommitFiles>} */
  const found = new Map();
  for (const sha of shas) {
    const commit = keptCommits.get(keyOfCommit(sha)) || read.get(sha);
    if (commit) found.set(sha, commit);
  }
  for (const [sha, commit] of read) keptCommits.set(keyOfCommit(sha), commit);
  for (const key of keptCommits.keys()) {
    if (keptCommits.size <= KEPT_COMMITS) break;
    keptCommits.delete(key); // the oldest
  }
  return found;
}

// folder → its repository, each looked up once per request
/** @type {() => RepositoryAt} */
function repositoryFinder() {
  /** @type {Map<string | null, Promise<FolderRepository>>} */
  const byFolder = new Map();
  return folder => {
    const known = byFolder.get(folder);
    if (known) return known;
    const looked = repository.repositoryOf(folder);
    byFolder.set(folder, looked);
    return looked;
  };
}

// the repository to read a commit in: the one of the folder it was made in, or of the session's folder when that one
// is gone (a worktree removed after its work)
/** @type {(commit: GitWork['commits'][number], session: Session, repositoryAt: RepositoryAt) => Promise<FolderRepository>} */
async function repositoryOfCommit(commit, session, repositoryAt) {
  const own = await repositoryAt(commit.folder);
  return own.state === 'ok' ? own : repositoryAt(session.cwd);
}

/** @type {(session: Session) => GitWork['commits']} */
const commitsOf = session => (session.git?.commits || []).slice(-MAX_COMMITS);

/**
 * @template Item, Key
 * @param {Item[]} list
 * @param {(item: Item) => Key} keyOfItem
 * @returns {Map<Key, Item[]>}
 */
function groupedBy(list, keyOfItem) {
  /** @type {Map<Key, Item[]>} */
  const groups = new Map();
  for (const item of list) {
    const key = keyOfItem(item), group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

// the commits in their order, but each after its parents: two of the same second can come the other way round
/** @type {(entries: CommitEntry[]) => CommitEntry[]} */
function parentsFirst(entries) {
  const bySha = new Map(entries.map(entry => [entry.commit.sha, entry]));
  /** @type {Set<CommitEntry>} */
  const ordered = new Set();
  /** @type {(entry: CommitEntry) => void} */
  const add = entry => {
    if (ordered.has(entry)) return;
    for (const sha of entry.parents) {
      const parent = bySha.get(sha);
      if (parent) add(parent);
    }
    ordered.add(entry);
  };
  entries.forEach(add);
  return [...ordered];
}

/**
 * @param {CommitEntry} entry
 * @returns {entry is CommitEntry & { repo: Repository }}
 */
const isInRepository = entry => entry.repo.state === 'ok';
/**
 * @param {CommitEntry} entry
 * @returns {entry is ReadCommit}
 */
const isRead = entry => !!entry.files;

// the session's commits, oldest first: [{ commit, repo, parent, parents, files }]. files null: no repository has the commit now
/** @type {(session: Session, repositoryAt: RepositoryAt) => Promise<CommitEntry[]>} */
async function readCommits(session, repositoryAt) {
  /** @type {CommitEntry[]} */
  const commits = await Promise.all(commitsOf(session).map(async commit => ({ commit, repo: await repositoryOfCommit(commit, session, repositoryAt), parent: null, parents: [], files: null })));
  const groups = groupedBy(commits.filter(isInRepository), ({ repo }) => repo.gitDir);
  await Promise.all([...groups.values()].map(async group => {
    const found = await filesOfCommits(group[0].repo, group.map(({ commit }) => commit.sha)).catch(() => new Map());
    for (const entry of group) Object.assign(entry, found.get(entry.commit.sha));
  }));
  return parentsFirst(commits);
}

// A folder can be written in two ways: as the log has it, and as git has it, with its links and short names resolved.
// From both spellings of one folder, what makes them differ also does for the folders beside it.
// → { toGit, toLogged }, for keys of paths
/** @type {(loggedFolder: string, gitFolder: string) => { toGit: (key: string) => string, toLogged: (key: string) => string }} */
function spellingsOf(loggedFolder, gitFolder) {
  const logged = keyOf(loggedFolder).split('/'), git = keyOf(gitFolder).split('/');
  while (logged.length > 1 && git.length > 1 && logged.at(-1) === git.at(-1)) { logged.pop(); git.pop(); }
  /** @type {(from: string, to: string) => (key: string) => string} */
  const change = (from, to) => key => (key === from || key.startsWith(from + '/') ? to + key.slice(from.length) : key);
  return { toGit: change(logged.join('/'), git.join('/')), toLogged: change(git.join('/'), logged.join('/')) };
}

// The worktrees the session has files in: the one of its folder first (whatever its state), then the repository's others
// that its calls worked in → [{ repo, calls }]. calls: those that worked there; null: all, as there is no other one.
/** @type {(session: Session, calls: ChangingCall[], repositoryAt: RepositoryAt) => Promise<SessionWorktree[]>} */
async function worktreesOfSession(session, calls, repositoryAt) {
  const own = await repositoryAt(session.cwd);
  /** @type {FolderRepository} */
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
  const { toGit, toLogged } = spellingsOf(known.roots[0], known.roots[known.roots.length - 1]);
  /** @type {(key: string) => string | undefined} */
  const innermost = key => tops.filter(each => key === each.key || key.startsWith(each.key + '/')).sort((a, b) => b.key.length - a.key.length)[0]?.key;
  /** @type {Map<string, string | undefined>} */
  const topByPlace = new Map();
  /** @type {(place: string, isCallFolder?: boolean) => string | undefined} */
  const topOf = (place, isCallFolder) => {
    if (!topByPlace.has(place)) {
      const key = keyOf(isCallFolder ? repository.realPath(place) : place);
      topByPlace.set(place, innermost(key) ?? innermost(toGit(key)));
    }
    return topByPlace.get(place);
  };
  /** @type {Map<string | null | undefined, ChangingCall[]>} */
  const callsIn = new Map(tops.map(({ key }) => [key, []]));
  for (const call of calls) {
    // (a folder that is gone can be a removed worktree inside another one: it is not that other one)
    const tops = placesOf(call).map(place => (place !== call.folder ? topOf(place) : repository.isFolder(place) ? topOf(place, true) : null));
    for (const key of new Set(tops)) callsIn.get(key)?.push(call);
  }
  const ownKey = own.state === 'ok' ? keyOf(path.resolve(own.top)) : null;
  // (found by a folder its calls ran in, when there is one, and known by both spellings: the log can have either)
  const others = await Promise.all(tops.filter(({ key }) => key !== ownKey && callsIn.get(key)?.length).map(async ({ top, key }) => {
    const there = callsIn.get(key) || [];
    const folder = there.map(call => call.folder).find(each => each && repository.isFolder(each) && topOf(each, true) === key);
    const repo = await repositoryAt(folder || top);
    return { repo: repo.state === 'ok' ? { ...repo, roots: [...new Set([...repo.roots, toLogged(key)])] } : repo, calls: there };
  }));
  return [{ repo: own, calls: callsIn.get(ownKey) ?? null }, ...others.filter(({ repo }) => repo.state === 'ok')];
}

// all the files not committed in a worktree: { state, error?, branch?, head?, files? }
/** @type {(repo: FolderRepository) => Promise<Uncommitted>} */
async function readUncommitted(repo) {
  if (repo.state !== 'ok') return { state: repo.state, ...(repo.error && { error: repo.error }) };
  try {
    const [files, branch, head] = await Promise.all([repository.uncommittedFiles(repo), repository.branchOf(repo), repository.headOf(repo)]);
    return { state: 'ok', branch, head, files };
  } catch (error) {
    return { state: 'failed', error: /** @type {Error} */ (error).message };
  }
}

// ---- the turn of each file

/** @type {(file: ChangedFile, turn: ShownFile['turn']) => ShownFile} */
const shownFile = (file, turn) => ({
  path: file.path, ...(file.oldPath && { oldPath: file.oldPath }), status: file.status, added: file.added, removed: file.removed,
  ...(file.binary && { binary: true }), ...(isSecret(file) && { secret: true }), turn: turn && { seq: turn.seq, likely: turn.likely },
});

// the turn of a file, under any of its names: an edit call before a shell command, then the last one
/** @type {(callOf: CallOf, file: ChangedFile, range: CallRange) => FileTurn | null} */
const turnOfFile = (callOf, file, range) => namesOf(file).map(name => callOf(name, { ...range, isDeleted: file.status === 'deleted' })).filter(turn => turn !== null).sort((a, b) => Number(a.likely) - Number(b.likely) || b.seq - a.seq)[0] || null;

// The files of the session's commits in one repository (entries, oldest first), with their turns → Map sha → files. Only
// calls after the session's previous commit of a file count for it. They can be in any worktree, also in a removed one.
/** @type {(session: Session, calls: ChangingCall[], entries: ReadCommit[]) => Promise<Map<string, ShownFile[]>>} */
async function committedWithTurns(session, calls, entries) {
  const worktrees = await repository.worktreesOf(entries[0].repo);
  const roots = [...new Set([...entries.flatMap(entry => [...entry.repo.roots, entry.commit.folder]), ...worktrees].filter(Boolean))];
  const callOf = callsByFile(calls, roots, entries.flatMap(entry => entry.files).flatMap(namesOf));

  /** @type {Map<string, { time: string, parent: string | null }[]>} */
  const commitsOfFile = new Map(); // file → the commits of it so far: [{ time, parent }]
  // (a commit with the same parent is the one that this commit amends: it is not a commit before it)
  /** @type {(file: ChangedFile, parent: string | null) => string | null} */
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
/** @type {(repo: Repository) => Promise<(folder: string) => boolean>} */
async function insideOf(repo) {
  const roots = repo.roots.map(root => keyOf(path.resolve(root)));
  const own = keyOf(path.resolve(repo.top));
  const inner = (await repository.worktreesOf(repo)).map(keyOf).filter(key => key.startsWith(own + '/')).map(key => key.slice(own.length));
  /** @type {(key: string, root: string) => boolean} */
  const isIn = (key, root) => key === root || key.startsWith(root + '/');
  return folder => {
    const key = folder ? keyOf(path.resolve(folder)) : '';
    return roots.some(root => isIn(key, root) && !inner.some(rest => isIn(key, root + rest)));
  };
}

// Whose a file not committed is, as git does not say it. Each session can have a claim: { rank, ts, turn }. The best one
// is an edit call that names the file, or for a deleted file a command that moves or deletes it; then a shell command that
// names it, then only to have worked in the folder last before the file changed. Of two that are the same, the later one.
const CLAIMS = { changed: 2, named: 1, worked: 0 };
/** @type {(claim: Claim, other: Claim) => boolean} */
const isBetter = (claim, other) => claim.rank > other.rank || (claim.rank === other.rank && claim.ts > other.ts);

// the last of the calls (oldest first) up to a time; null: no limit
/** @type {(calls: ChangingCall[], time: string | null) => ChangingCall | undefined} */
function lastCallUpTo(calls, time) {
  let from = 0, to = calls.length;
  while (time !== null && from < to) {
    const middle = (from + to) >> 1;
    if (calls[middle].ts <= time) from = middle + 1; else to = middle;
  }
  return calls[to - 1];
}

// the claim of a session to a file, or null. calls: its calls that worked in the worktree; callOf: theirs (callsByFile)
/** @type {(file: ChangedFile, calls: ChangingCall[], callOf: CallOf, after: string | null) => Claim | null} */
function claimTo(file, calls, callOf, after) {
  const turn = turnOfFile(callOf, file, { after, changedAt: file.changedAt });
  if (turn) return { rank: turn.likely && !turn.moved ? CLAIMS.named : CLAIMS.changed, ts: turn.ts, turn };
  const last = lastCallUpTo(calls, file.changedAt ?? null);
  return last ? { rank: CLAIMS.worked, ts: last.ts, turn: null } : null;
}

// When each file was last committed, by the session (entries, oldest first) or by anyone (inHead) → Map key → ISO time.
// An amended commit that has the file as it was before commits nothing of it.
/** @type {(inHead: Map<string, string>, entries: ReadCommit[]) => Map<string, string>} */
function commitTimes(inHead, entries) {
  const own = new Map(); // key → { time, parent, blob }
  for (const { time, parent, files } of entries) {
    for (const file of files) for (const key of namesOf(file).map(keyOf)) {
      const before = own.get(key);
      if (!(before?.parent === parent && before.blob === file.blob)) own.set(key, { time, parent, blob: file.blob });
    }
  }
  const times = new Map(inHead);
  for (const [key, { time }] of own) if (!((times.get(key) ?? '') > time)) times.set(key, time);
  return times;
}

// The files not committed in one worktree that are the session's, with their turns, and how many others there are →
// { own: [{ file, turn }], others }. Only calls after the last commit of a file count for it: what an older call did is
// committed. A subagent's session and the one that started it have the same claim, so both have the file.
/** @type {(session: Session, repo: Repository, files: ChangedFile[], sessionCalls: ChangingCall[], entries: ReadCommit[]) => Promise<{ own: OwnFile[], others: number }>} */
async function ownUncommitted(session, repo, files, sessionCalls, entries) {
  if (!files.length) return { own: [], others: 0 };
  const isHere = await insideOf(repo);
  /** @type {(list: ChangingCall[]) => ChangingCall[]} */
  const thoseHere = list => list.filter(call => placesOf(call).some(isHere));
  const calls = thoseHere(sessionCalls);
  if (!calls.length) return { own: [], others: files.length };
  const callOf = callsByFile(calls, repo.roots, files.flatMap(namesOf));
  /** @type {(file: ChangedFile) => boolean} */
  const isFirst = file => !file.untracked || callOf(file.path) !== null;
  const lookedAt = [...files.filter(isFirst), ...files.filter(file => !isFirst(file)).slice(0, MAX_FILES_LOOKED_AT)];

  const rivals = [...sessions.values()].filter(other => other !== session).map(other => thoseHere(changingCallsOf(other))).filter(list => list.length)
    .map(list => ({ calls: list, callOf: callsByFile(list, repo.roots, lookedAt.flatMap(namesOf)) }));
  const since = [calls, ...rivals.map(rival => rival.calls)].map(list => list[0].ts).sort()[0];
  const [committed] = await Promise.all([repository.lastCommitTimes(repo, since), repository.readTimes(repo, lookedAt)]);
  const inHead = new Map([...committed].map(([name, time]) => [keyOf(name), time])), committedAt = commitTimes(inHead, entries);
  /** @type {(times: Map<string, string>, file: ChangedFile) => string | null} */
  const lastCommit = (times, file) => namesOf(file).map(name => times.get(keyOf(name))).filter(Boolean).sort().at(-1) ?? null;

  /** @type {OwnFile[]} */
  const own = [];
  for (const file of lookedAt) {
    const claim = claimTo(file, calls, callOf, lastCommit(committedAt, file));
    const isTaken = claim && rivals.some(rival => { const other = claimTo(file, rival.calls, rival.callOf, lastCommit(inHead, file)); return other && isBetter(other, claim); });
    if (claim && !isTaken) own.push({ file, turn: claim.turn });
  }
  return { own, others: files.length - own.length };
}

// what the rest is found from: the session's calls, its commits, also by their repository (groups), and its worktrees
/** @type {(session: Session) => Promise<SessionWork>} */
async function workOf(session) {
  const repositoryAt = repositoryFinder(), calls = changingCallsOf(session);
  const [commits, worktrees] = await Promise.all([readCommits(session, repositoryAt), worktreesOfSession(session, calls, repositoryAt)]);
  const timeOfEvent = new Map(session.events.map(event => [event.seq, event.ts]));
  for (const entry of commits) entry.time = timeOfEvent.get(entry.commit.seq) ?? entry.commit.time; // when its call started, while that event is held
  return { calls, commits, worktrees, groups: groupedBy(commits.filter(isRead), entry => entry.repo.gitDir) };
}

// the session's files not committed in one of its worktrees: { state, error?, folder?, branch?, head?, own?, others?, left? }.
// left: how many new files of its own are left out, past MAX_NEW_FILES
/** @type {(session: Session, worktree: SessionWorktree, work: Pick<SessionWork, 'calls' | 'groups'>) => Promise<OwnUncommitted>} */
async function uncommittedIn(session, { repo, calls: callsThere }, { calls, groups }) {
  const { files, ...found } = await readUncommitted(repo);
  if (!files || repo.state !== 'ok') return found;
  // (a commit says its branch, not its worktree; with one worktree they are all from it)
  const entries = (groups.get(repo.gitDir) || []).filter(({ commit }) => !callsThere || !commit.branch || commit.branch === found.branch);
  const { own, others } = await ownUncommitted(session, repo, files, callsThere || calls, entries);
  let newFiles = 0;
  const shown = own.filter(({ file }) => !file.untracked || ++newFiles <= MAX_NEW_FILES).sort((a, b) => (a.file.path < b.file.path ? -1 : 1));
  return { ...found, folder: repo.top, own: shown, others, left: own.length - shown.length };
}

// The commits of one repository (oldest first) that a later one took the place of: on the same branch, from the same
// parent. An amend does that, and a reset with a new commit after it.
/** @type {(entries: ReadCommit[]) => string[]} */
const replacedOf = entries => entries.filter(({ commit, parent }, at) => commit.branch && entries.slice(at + 1).some(later => later.parent === parent && later.commit.branch === commit.branch)).map(({ commit }) => commit.sha);

// the names of the repositories, from their git folders (…/shop/.git, or …/shop.git): two with one name get a number
/** @type {(gitDirs: string[]) => string[]} */
function repositoryNames(gitDirs) {
  const names = gitDirs.map(gitDir => (path.basename(gitDir) === '.git' ? path.basename(path.dirname(gitDir)) : path.basename(gitDir, '.git')));
  return names.map((name, index) => (names.indexOf(name) === index ? name : `${name} (${index + 1})`));
}

// What the session changed:
//   commits: [{ sha, parents, subject, branch, repository, time, seq, files, isReplaced? }], newest first, each before its
//     parents. parents: those that are commits of the session. files null: no longer in the repository. isReplaced: a later
//     commit took its place (replacedOf), so its lines are not to be added to that one's
//   repositories: their names, by their numbers
//   notCommitted: { state: 'ok' | 'noRepository' | 'gone' | 'failed', error?, folder?, branch?, head?, repository?,
//     files?, others?, left? }, in its folder. files: only the session's own; others: how many are not; left: how many of
//     its own are left out. head: the commit the folder is at
//   worktrees: [{ folder, branch, head, repository, files, others, left }], the other worktrees it worked in that have
//     files of it not committed
// repository: a number for each repository, as a session can work in more than one.
// A file: { path, oldPath?, status, added, removed, binary?, stamp?, secret?, turn }. turn: { seq, likely }, or null: no
// call of the session names it. stamp: of a binary file not committed (stampOf)
// A binary file not committed, as it is now: a new stamp when it is written again, or when the commit it is compared with
// is another. Its preview is large, so the page reads it again only then, not each time it reads the list.
/** @type {(head: string | null | undefined, file: ChangedFile) => string} */
const stampOf = (head, file) => [head, file.changedAt, file.size].join(' ');

/** @type {(session: Session) => Promise<SessionChanges>} */
async function sessionChanges(session) {
  const work = await workOf(session), { calls, commits, worktrees, groups } = work;
  const gitDirs = [...new Set([...commits, ...worktrees].flatMap(({ repo }) => repo.gitDir ?? []))];
  /** @type {(repo: FolderRepository) => number | null} */
  const numberOf = repo => (repo.gitDir ? gitDirs.indexOf(repo.gitDir) : null);
  const shas = new Set(commits.map(({ commit }) => commit.sha)), replaced = new Set([...groups.values()].flatMap(replacedOf));

  const filesBySha = new Map();
  for (const entries of groups.values()) for (const [sha, files] of await committedWithTurns(session, calls, entries)) filesBySha.set(sha, files);
  const [notCommitted, ...otherWorktrees] = await Promise.all(worktrees.map(/** @returns {Promise<ShownChanges>} */ async worktree => {
    const { own, ...found } = await uncommittedIn(session, worktree, work);
    if (!own || worktree.repo.state !== 'ok') return found;
    await repository.countLines(worktree.repo, own.map(({ file }) => file), holdsSecrets);
    return { ...found, repository: numberOf(worktree.repo), files: own.map(({ file, turn }) => ({ ...shownFile(file, turn), ...(file.binary && { stamp: stampOf(found.head, file) }) })) };
  }));
  return {
    commits: commits.map(({ commit: { sha, subject, branch, time, seq }, repo, parents }) => ({ sha, parents: parents.filter(parent => shas.has(parent)), subject, branch, repository: numberOf(repo), time, seq, files: filesBySha.get(sha) || null, ...(replaced.has(sha) && { isReplaced: /** @type {const} */ (true) }) })).reverse(),
    repositories: repositoryNames(gitDirs),
    notCommitted,
    worktrees: otherWorktrees.filter(found => found.files?.length).map(({ folder, branch, head, repository: number, files, others, left }) => ({ folder, branch, head, repository: number, files, others, left })),
  };
}

// one side of a binary file, as the page shows it: { size, image?, tooLarge? }, { unreadable: true }, or null: no file.
// image: a data: URL, so no address of the server answers with a file of the repository
/** @type {(side: FileSide | null) => ShownSide | null} */
function shownSide(side) {
  if (!side || side.unreadable) return side;
  const { content, size } = side, type = content && imageTypeOf(content);
  return { size, ...(content && type && { image: `data:${type};base64,${content.toString('base64')}` }), ...(!content && { tooLarge: true }) };
}

/** @type {(repo: Repository, file: ChangedFile, isCommitted: boolean) => Promise<FileDiff>} */
async function binaryDiff(repo, file, isCommitted) {
  const { before, after } = await repository.binarySides(repo, file, isCommitted);
  return { note: 'binary', before: shownSide(before), after: shownSide(after) };
}

// One file's diff: { hunks, cut }, { note: 'binary', before, after } (shownSide), or { note: 'secret' } when its content
// does not show. sha null: a file not committed, in the session's folder or in the other worktree it worked in whose folder is given. null when the session
// has no such commit or worktree, or that no such file.
/** @type {(session: Session, sha: string | null, filePath: string | null, folder?: string | null) => Promise<FileDiff | null>} */
async function fileDiff(session, sha, filePath, folder = null) {
  const found = sha === null ? await ownFile(session, filePath, folder) : await committedFile(session, sha, filePath);
  if (!found?.file) return null;
  const { repo, file } = found;
  if (isSecret(file)) return { note: 'secret' };
  if (file.binary) return binaryDiff(repo, file, sha !== null);
  return sha === null ? repository.uncommittedDiff(repo, file) : repository.commitDiff(repo, sha, file);
}

/** @type {(session: Session, sha: string, filePath: string | null) => Promise<{ repo: Repository, file: ChangedFile | undefined } | null>} */
async function committedFile(session, sha, filePath) {
  const commit = commitsOf(session).find(each => each.sha === sha);
  const repo = commit && await repositoryOfCommit(commit, session, repositoryFinder());
  if (repo?.state !== 'ok') return null;
  return { repo, file: (await filesOfCommits(repo, [sha])).get(sha)?.files.find(each => each.path === filePath) };
}

/** @type {(session: Session, filePath: string | null, folder: string | null) => Promise<{ repo: Repository, file: ChangedFile } | null>} */
async function ownFile(session, filePath, folder) {
  const work = await workOf(session);
  const worktree = folder === null ? work.worktrees[0] : work.worktrees.find(({ repo }) => repo.top === folder);
  const found = worktree && (await uncommittedIn(session, worktree, work)).own?.find(({ file }) => file.path === filePath);
  if (!found || worktree?.repo.state !== 'ok') return null;
  await repository.countLines(worktree.repo, [found.file], holdsSecrets);
  return { repo: worktree.repo, file: found.file };
}

module.exports = { sessionChanges, fileDiff };
