'use strict';
// Session Observer dashboard — Compare, what git has of each session: its files over all its commits, and their diffs.
// A file is known by its path in the repository, so two worktrees of one repository line up.
const COMPARE_COMMITS_MAX = 10;

/** @type {Set<string>} */
const compareOpenChanges = new Set(); // the paths opened to their diffs
/** @type {Map<string, boolean>} */
const compareDiffsOpen = new Map(); // changesFileKey → open or closed, once you said so; else only the newest is open
/** @type {string[]} */
let compareDiffPair = []; // the two sessions whose diffs show where three do not fit
let compareAllCommitsShown = false;
/** @type {Map<string, ComparedDiff>} */
const compareDiffs = new Map(); // changesFileKey → the diff read

/**
 * @param {SessionChanges} read
 * @returns {ComparedChanges}
 */
function comparedChangesOf(read) {
  const answer = { ...read, commits: read.commits.filter(commit => !commit.isReplaced) };
  const { notCommitted, worktrees, commits, repositories } = answer, isRead = notCommitted.state === 'ok';
  // the repository of its folder lines up with the one of the other sessions, also when that is another clone
  const ownRepository = notCommitted.repository ?? commits.at(-1)?.repository;
  /** @type {ComparedChanges['files']} */
  const files = new Map();
  for (const group of changesGroups(answer)) {
    const before = group.repository == null || group.repository === ownRepository ? '' : repositories[group.repository] + '/';
    for (const file of group.files) {
      const path = before + file.path, change = files.get(path) || { status: file.status, added: 0, removed: 0, isCounted: false, entries: [] };
      files.set(path, change);
      change.entries.push({ group, file });
      if (file.secret || file.binary || file.added == null) continue;
      Object.assign(change, { added: change.added + file.added, removed: change.removed + (file.removed ?? 0), isCounted: true });
    }
  }
  // over all its commits: gone in the end, or else new when the first one made it
  for (const change of files.values()) {
    if (change.status !== 'deleted' && change.entries.at(-1)?.file.status === 'added') change.status = 'added';
  }
  const folders = [notCommitted, ...worktrees];
  /** @param {'others' | 'left'} field */
  const sumOf = field => folders.reduce((sum, folder) => sum + (folder[field] ?? 0), 0);
  const left = sumOf('left'), areCommitsRead = commits.every(commit => commit.files);
  return {
    answer, files, isKnown: isRead || commits.length > 0 || worktrees.length > 0, areCommitsRead, left,
    notCommitted: isRead ? folders.reduce((sum, folder) => sum + (folder.files?.length ?? 0), left) : null,
    others: sumOf('others'), isPartial: !isRead || left > 0 || !areCommitsRead,
  };
}

/** @param {DashboardSession} session */
const comparedChanges = session => compareSourceOf('changes', session).data;
// a file that is not in the list is one the session did not change
/** @param {ComparedChanges | null} changes */
const areChangedFilesKnown = changes => !!changes?.isKnown && changes.areCommitsRead;

// a number over the files of a session; undefined while git has nothing to say
/** @type {(valueOf: (changes: ComparedChanges) => number | null) => CompareNumber['value']} */
const changesNumber = valueOf => session => { const changes = comparedChanges(session); return changes?.isKnown ? valueOf(changes) : undefined; };
// the same over its files: null, not 0, when it has none because a part could not be read
/** @type {(valueOf: (changes: ComparedChanges) => number) => CompareNumber['value']} */
const changedFilesNumber = valueOf => changesNumber(changes => (!changes.files.size && changes.isPartial ? null : valueOf(changes)));
/** @type {(field: 'added' | 'removed') => CompareNumber['value']} */
const gitLines = field => changedFilesNumber(changes => [...changes.files.values()].reduce((sum, change) => sum + change[field], 0));
/** @param {DashboardSession} session */
const areChangesPartial = session => !!comparedChanges(session)?.isPartial;

// more or fewer changes are not better or worse
/** @type {Record<'commits' | 'files' | 'added' | 'removed' | 'notCommitted', CompareNumber>} */
const COMPARE_CHANGES_METRICS = {
  commits: { id: 'commits', group: 'changes', value: changesNumber(changes => changes.answer.commits.length), format: String, absolute: true },
  files: { id: 'files', group: 'changes', value: changedFilesNumber(changes => changes.files.size), format: String, absolute: true, partial: areChangesPartial },
  added: { id: 'added', group: 'changes', value: gitLines('added'), format: String, absolute: true, partial: areChangesPartial },
  removed: { id: 'removed', group: 'changes', value: gitLines('removed'), format: String, absolute: true, partial: areChangesPartial },
  notCommitted: { id: 'notCommitted', group: 'changes', value: changesNumber(changes => changes.notCommitted), format: String, absolute: true },
};

// the files any of them changed: those in the most sessions first, then those with the most lines
/**
 * @param {DashboardSession[]} sessions
 * @returns {ComparedFile[]}
 */
function comparedChangedFiles(sessions) {
  const files = sessions.map(session => comparedChanges(session)?.files);
  const rows = [...new Set(files.flatMap(each => [...each?.keys() ?? []]))].map(path => {
    const changes = files.map(each => each?.get(path));
    return { path, by: changes.map(change => change?.status ?? ''), lines: changes.reduce((sum, change) => sum + (change ? change.added + change.removed : 0), 0) };
  });
  /** @param {ComparedFile} row */
  const touches = row => row.by.filter(Boolean).length;
  return rows.sort((a, b) => touches(b) - touches(a) || b.lines - a.lines || a.path.localeCompare(b.path));
}

/**
 * @param {string} sessionId
 * @param {ComparedChangeEntry} entry
 */
const comparedDiffKey = (sessionId, { group, file }) => changesFileKey(sessionId, group.id, file.path);

// what is kept of a diff; read when it is first drawn. A commit never changes; a file not committed can
/**
 * @param {DashboardSession} session
 * @param {ComparedChangeEntry} entry
 * @param {SessionChanges} of
 */
function comparedDiffOf(session, entry, of) {
  const key = comparedDiffKey(session.id, entry), known = compareDiffs.get(key);
  if (known && (known.loading || entry.group.commit || known.of === of)) return known;
  /** @type {ComparedDiff} */
  const diff = { sessionId: session.id, data: null, error: null, loading: true, of, codeHtml: null };
  compareDiffs.set(key, diff);
  answerOrThrow('GET /api/changes/diff', { session: session.id, file: entry.file.path, ...changesDiffPlace(entry.group) })
    .then(data => { diff.data = data; }, error => { diff.error = String(error.message || error); })
    .finally(() => { diff.loading = false; markViewDirty(); });
  return diff;
}

// the diffs that are to be read again go: those of a session that failed (Retry), or all of them → whether there were any
/** @param {string} [sessionId] */
function dropFailedDiffs(sessionId) {
  const failed = [...compareDiffs].filter(([, diff]) => diff.error !== null && (!sessionId || diff.sessionId === sessionId));
  for (const [key] of failed) compareDiffs.delete(key);
  return failed.length > 0;
}

// what was opened in the tab, for the next comparison to start fresh
function closeComparedChanges() {
  compareOpenChanges.clear();
  compareDiffsOpen.clear();
  compareDiffs.clear();
  compareDiffPair = [];
  compareAllCommitsShown = false;
}
