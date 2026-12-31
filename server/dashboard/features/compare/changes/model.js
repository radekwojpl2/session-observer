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

/** @param {SessionChanges} answer */
function comparedChangesOf(answer) {
  const { notCommitted, worktrees, commits } = answer, isRead = notCommitted.state === 'ok';
  /** @type {ComparedChanges['files']} */
  const files = new Map();
  for (const group of changesGroups(answer)) {
    for (const file of group.files) {
      const change = files.get(file.path) || { status: file.status, added: 0, removed: 0, isCounted: false, entries: [] };
      files.set(file.path, change);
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
  const left = sumOf('left');
  return {
    answer, files, isKnown: isRead || commits.length > 0 || worktrees.length > 0,
    notCommitted: isRead ? folders.reduce((sum, folder) => sum + (folder.files?.length ?? 0), left) : null,
    others: sumOf('others'), isPartial: !isRead || left > 0 || commits.some(commit => !commit.files),
  };
}

/** @param {DashboardSession} session */
const comparedChanges = session => compareSourceOf('changes', session).data;

// a number over the files of a session; undefined while git has nothing to say
/** @type {(valueOf: (changes: ComparedChanges) => number | null) => CompareNumber['value']} */
const changesNumber = valueOf => session => { const changes = comparedChanges(session); return changes?.isKnown ? valueOf(changes) : undefined; };
/** @type {(field: 'added' | 'removed') => CompareNumber['value']} */
const gitLines = field => changesNumber(changes => [...changes.files.values()].reduce((sum, change) => sum + change[field], 0));
/** @param {DashboardSession} session */
const areChangesPartial = session => !!comparedChanges(session)?.isPartial;

// more or fewer changes are not better or worse
/** @type {Record<'commits' | 'files' | 'added' | 'removed' | 'notCommitted', CompareNumber>} */
const COMPARE_CHANGES_METRICS = {
  commits: { id: 'commits', group: 'changes', value: changesNumber(changes => changes.answer.commits.length), format: String, absolute: true },
  files: { id: 'files', group: 'changes', value: changesNumber(changes => changes.files.size), format: String, absolute: true, partial: areChangesPartial },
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
  const diff = { data: null, error: null, loading: true, of, codeHtml: '' };
  compareDiffs.set(key, diff);
  answerOrThrow('GET /api/changes/diff', { session: session.id, file: entry.file.path, ...changesDiffPlace(entry.group) })
    .then(data => Object.assign(diff, { data, codeHtml: 'hunks' in data ? diffCodeHtml(entry.file.path, data.hunks) : '' }), error => { diff.error = String(error.message || error); })
    .finally(() => { diff.loading = false; markViewDirty(); });
  return diff;
}

// the diffs that are to be read again go: those of a session that failed (Retry), or all of them
/** @param {string} [sessionId] */
function dropFailedDiffs(sessionId) {
  for (const [key, diff] of compareDiffs) if (diff.error !== null && (!sessionId || key.startsWith(sessionId + '\n'))) compareDiffs.delete(key);
}

// what was opened in the tab, for the next comparison to start fresh
function closeComparedChanges() {
  compareOpenChanges.clear();
  compareDiffsOpen.clear();
  compareDiffs.clear();
  compareDiffPair = [];
  compareAllCommitsShown = false;
}
