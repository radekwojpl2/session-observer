'use strict';
// Session Observer dashboard — Compare, the Left behind tile: a row for each kind of thing the sessions left, or one line
// when none left anything. A value opens the session's Overview, which has the paths and the programs.

// "3 changed files, 1 commit not pushed": what the worktrees hold that is nowhere else
/** @param {LeftWorktree[]} worktrees */
function worktreesNoteHtml(worktrees) {
  const text = TEXT.leftBehind, unread = worktrees.find(worktree => worktree.error);
  const changed = worktrees.reduce((sum, worktree) => sum + (worktree.changed ?? 0), 0), notPushed = worktrees.reduce((sum, worktree) => sum + (worktree.notPushed ?? 0), 0);
  const notes = [changed && text.changedFiles(changed), notPushed && text.notPushed(notPushed), unread?.error && text.cantReadGit(unread.error)].filter(Boolean);
  return notes.length ? ` · <span class="left-unsaved">${escapeHtml(notes.join(', '))}</span>` : '';
}

/** @returns {Record<string, string>} */
const compareLeftLabels = () => ({ programs: TEXT.compare.leftPrograms, scratchpad: TEXT.leftBehind.scratchpad, worktrees: TEXT.leftBehind.worktrees, untracked: TEXT.compare.leftUntracked });

/**
 * @param {DashboardSession[]} sessions
 * @param {boolean} isScored
 * @returns {CompareRow[]}
 */
function compareLeftRows(sessions, isScored) {
  const text = TEXT.leftBehind, labels = compareLeftLabels(), title = TEXT.compare.openOverview, view = 'overview';
  const { programs, scratchpad, worktrees, untracked } = COMPARE_LEFT_METRICS;
  /** @param {string | undefined} error */
  const gitNote = error => (error ? text.cantReadGit(error) : undefined);
  const rows = [
    { labelHtml: escapeHtml(labels.programs), ...compareSourceRow('programs', programs, sessions, { isScored, view, title,
      emptyHtml: data => (data.state === 'running' ? escapeHtml(text.open) : null), why: data => (data?.state === 'unknown' ? TEXT.processes.unknown : TEXT.processes.unsupported) }) },
    { labelHtml: escapeHtml(labels.scratchpad), ...compareSourceRow('left', scratchpad, sessions, { isScored, view, title,
      valueHtml: (value, { scratchpad: folder }) => (folder?.files ? `<b>${escapeHtml(`${filesText(folder.files, folder.moreFiles)} · ${bytesText(folder.bytes, folder.moreFiles)}`)}</b>` : '<b>0</b>') }) },
    { labelHtml: escapeHtml(labels.worktrees), ...compareSourceRow('left', worktrees, sessions, { isScored, view, title, valueHtml: (value, data) => value + worktreesNoteHtml(data.worktrees), why: data => gitNote(data?.worktreesError) }) },
    { labelHtml: escapeHtml(labels.untracked), ...compareSourceRow('left', untracked, sessions, { isScored, view, title, why: data => gitNote(data?.untracked.error) }) },
  ];
  // how a session's reading stands is said once for each source, in its first row
  return rows.map((row, at) => ({ ...row, group: 'left', values: row.values.map((html, index) => html + (at === 0 ? compareSourceNoteHtml('programs', sessions[index]) : at === 1 ? compareFailureHtml('left', sessions[index]) : '')) }));
}

/**
 * @param {DashboardSession[]} sessions
 * @param {Measures} measures
 */
function compareLeftHtml(sessions, measures) {
  const words = TEXT.compare, title = escapeHtml(TEXT.leftBehind.title);
  if (isNothingLeft(sessions)) return compareCardHtml(title, '', noneHtml(words.nothingLeft));
  const rows = compareLeftRows(sessions, isCompareScored(sessions, measures)), shown = shownCompareRows(rows, sessions);
  return compareCardHtml(title, compareScoreHintHtml(sessions, measures, rows.length - shown.length), compareGridHtml(sessions.length, shown.map(compareRowHtml).join('')));
}
