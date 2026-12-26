'use strict';
// Session Observer dashboard — Changes view, its data: the commits a session made, its files that are not committed, in
// its folder and in the other worktrees it worked in, and the diff of the file you picked, from the server (/api/changes), which reads them from git. They are
// fetched only while the view is open: again when the session goes on, and now and then, as you can change files too.
const CHANGES_REFETCH_MS = 3000; // at most this often while the session goes on
const CHANGES_POLL_MS = 15000;   // and this often while nothing happens in it
const NOT_COMMITTED = '';        // the group of the files not committed, where a commit has its sha
const IN_WORKTREE = 'worktree:'; // and, before its folder, the group of those in another worktree

/** @type {ChangesView} */
const changesView = { sessionId: null, version: null, fetchedAt: 0, loading: false, data: null, error: null, html: '', renderKey: '' };
// the diff shown: of the file `file` (changesFileKey), as it was when the list was read at `listAt`
/** @type {ChangesDiff} */
const changesDiff = { file: null, listAt: 0, stamp: null, loading: false, data: null, error: null, readCount: 0 };
/** @type {{ sessionId: string, group: string, path: string } | null} */
let changesPicked = null;              // the file you picked: { sessionId, group, path }; null: the first one
/** @type {Map<string, boolean>} */
const changesGroupsOpen = new Map();   // "<session id> <group>" → open or closed, once you said so

// the list collapsed to the left: the graph and the start of each commit's message, so the diff has more width
let isChangesListCollapsed = storage.get(SETTING_KEYS.changesList, '') === 'collapsed';
/** @param {boolean} isCollapsed */
function setChangesListCollapsed(isCollapsed) {
  isChangesListCollapsed = isCollapsed;
  storage.set(SETTING_KEYS.changesList, isCollapsed ? 'collapsed' : '');
}

/** @param {string} sessionId @param {string} group @param {string} path */
const changesFileKey = (sessionId, group, path) => [sessionId, group, path].join('\n');

// what is kept of the server's answers: gone when the server started again (its calls have new numbers) or the log did
function forgetChanges() {
  Object.assign(changesView, { sessionId: null, version: null, fetchedAt: 0, data: null, error: null, html: '', renderKey: '' });
  Object.assign(changesDiff, { file: null, listAt: 0, stamp: null, data: null, error: null });
}

// its answer, as the caller says it is: the server's own types describe it (changes-types.d.ts)
/** @param {string} path */
async function readJson(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(await failureOfResponse(response));
  return response.json();
}

/** @param {string} sessionId @param {string} version */
function fetchChanges(sessionId, version) {
  if (changesView.loading) return;
  changesView.loading = true;
  /** @param {Partial<ChangesView>} fields */
  const loaded = fields => Object.assign(changesView, { sessionId, version, fetchedAt: Date.now(), renderKey: '', ...fields });
  readJson('/api/changes?session=' + encodeURIComponent(sessionId))
    .then(data => loaded({ data: /** @type {SessionChanges} */ (data), error: null }), error => loaded({ data: null, error: String(error.message || error) }))
    .finally(() => { changesView.loading = false; viewNeedsDrawing = true; });
}

// what the list is read for: an event or a commit more makes another one
/** @param {string} sessionId */
function changesVersionOf(sessionId) {
  const session = state.sessions.get(sessionId);
  return session ? `${session.eventCount}:${session.last}:${session.git?.commits.length || 0}` : '';
}

/** @param {string} sessionId */
function refreshChanges(sessionId) {
  if (changesView.sessionId !== sessionId) return fetchChanges(sessionId, changesVersionOf(sessionId));
  if (state.frozen) return;
  const version = changesVersionOf(sessionId), age = Date.now() - changesView.fetchedAt;
  if (age > CHANGES_POLL_MS || (version !== changesView.version && age > CHANGES_REFETCH_MS)) fetchChanges(sessionId, version);
}

// ---- the groups: the files not committed, in the session's folder and in each other worktree, then each commit, newest
// first. newBranch: the branch to name in a group: at its newest commit, also when it is the branch of the files not
// committed, and at another worktree; but not when it is the one of the other worktree above. The graph shows the rest

/** @param {Pick<ChangesGroup, 'repository' | 'branch'>} group */
const branchKeyOf = group => `${group.repository ?? ''}\n${group.branch}`; // two repositories can have the same names
/** @param {string} id */
const isUncommittedGroup = id => id === NOT_COMMITTED || id.startsWith(IN_WORKTREE);

/** @param {Pick<SessionChanges, 'notCommitted' | 'commits'> & Partial<Pick<SessionChanges, 'worktrees'>>} options */
function changesGroups({ notCommitted, worktrees = [], commits }) {
  /** @param {SessionChanges['worktrees'][number]} options @param {string} id */
  const uncommitted = ({ folder, branch, head, repository, files, others, left }, id) => ({ id, commit: null, folder, branch, head, repository, files: files || [], others: others || 0, left: left || 0 });
  const groups = [
    uncommitted(notCommitted, NOT_COMMITTED),
    ...worktrees.map(worktree => uncommitted(worktree, IN_WORKTREE + worktree.folder)),
    ...commits.map(commit => ({ id: commit.sha, commit, branch: commit.branch, repository: commit.repository, parents: commit.parents || [], files: commit.files || [], others: 0, left: 0 })),
  ];
  /** @type {Set<string>} */
  const named = new Set();
  return groups.map((group, index) => {
    const key = branchKeyOf(group), isNamed = named.has(key);
    if (group.commit) named.add(key);
    const above = groups[index - 1], isAbove = !!above && above.id !== NOT_COMMITTED && key === branchKeyOf(above);
    return { ...group, newBranch: index && group.branch && !isNamed && !isAbove ? group.branch : null };
  });
}

// The file shown: the one you picked; once it is committed, as the newest commit that has it; or else the first file of
// the first group that has any. → { group, index, file } or null
/** @type {(sessionId: string, groups: ChangesGroup[]) => ShownChange | null} */
function shownChange(sessionId, groups) {
  const isOwnPick = changesPicked?.sessionId === sessionId;
  /** @param {ChangesGroup | undefined} group @param {number} index */
  const at = (group, index) => (group && index >= 0 ? { group, index, file: group.files[index] } : null);
  /** @param {ChangesGroup | undefined} group */
  const indexIn = group => (group ? group.files.findIndex(file => file.path === changesPicked?.path) : -1);
  if (changesPicked && isOwnPick) {
    const group = groups.find(each => each.id === changesPicked?.group);
    const picked = at(group, indexIn(group));
    if (picked) return picked;
    const committed = isUncommittedGroup(changesPicked.group) && groups.find(each => indexIn(each) >= 0);
    if (committed) return at(committed, indexIn(committed));
  }
  const first = groups.find(group => group.files.length);
  return at(first, 0);
}

// a group is open while you have not closed it: the one with the file shown, and those you opened
/** @param {string} sessionId @param {ChangesGroup} group @param {ShownChange | null} shown */
const isChangesGroupOpen = (sessionId, group, shown) => changesGroupsOpen.get(`${sessionId} ${group.id}`) ?? group === shown?.group;
/** @param {string} sessionId @param {string} groupId @param {boolean} open */
const setChangesGroupOpen = (sessionId, groupId, open) => changesGroupsOpen.set(`${sessionId} ${groupId}`, open);

// reads the diff of the file shown, when it is another one, or one not committed whose list was read again
/** @param {string} sessionId @param {ShownChange | null} shown */
function refreshChangesDiff(sessionId, shown) {
  if (!shown || changesDiff.loading || shown.file.secret) return;
  const file = changesFileKey(sessionId, shown.group.id, shown.file.path);
  // a file not committed is read again with each new list; a binary one, once read, only when its stamp is new (its
  // preview is large)
  const { stamp = null } = shown.file;
  const isCurrent = shown.group.commit || changesDiff.listAt === changesView.fetchedAt || (!!stamp && changesDiff.stamp === stamp && !changesDiff.error);
  if (changesDiff.file === file && isCurrent) return;
  const listAt = changesView.fetchedAt;
  /** @param {Partial<ChangesDiff>} fields */
  const loaded = fields => Object.assign(changesDiff, { file, listAt, stamp, readCount: changesDiff.readCount + 1, ...fields });
  changesDiff.loading = true;
  const { id, commit, folder } = shown.group;
  const from = commit ? `&commit=${encodeURIComponent(id)}` : id === NOT_COMMITTED ? '' : `&worktree=${encodeURIComponent(/** @type {string} */ (folder))}`;
  readJson(`/api/changes/diff?session=${encodeURIComponent(sessionId)}&file=${encodeURIComponent(shown.file.path)}${from}`)
    .then(data => loaded({ data: /** @type {ChangesFileDiff} */ (data), error: null }), error => loaded({ data: null, error: String(error.message || error) }))
    .finally(() => { changesDiff.loading = false; viewNeedsDrawing = true; });
}

// ---- the turn of a file

// the turn a call is in, and its number as Details has it; null: the page does not hold the call
/** @param {number} seq */
function turnOfCall(seq) {
  const turn = turnBySeq.get(seq);
  if (!turn) return null;
  const number = allTurns.filter(other => other.sessionId === turn.sessionId).indexOf(turn) + 1;
  return { key: turn.key, label: number > 0 ? TEXT.turnN(number) : TEXT.turn };
}
