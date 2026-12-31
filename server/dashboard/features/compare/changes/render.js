'use strict';
// Session Observer dashboard — Compare, the Changes tab: from git, the totals of each session, the files they changed
// (a file opens to its diffs, side by side) and their commits. Colours say added and removed, not better and worse.

/** @param {DashboardSession[]} sessions */
function compareChangesHtml(sessions) {
  return changesTotalsHtml(sessions) + changedFilesHtml(sessions) + comparedCommitsHtml(sessions);
}

/** @param {DashboardSession[]} sessions */
function changesTotalsHtml(sessions) {
  const words = TEXT.compare, text = TEXT.changes, { commits, files, added, removed, notCommitted } = COMPARE_CHANGES_METRICS;
  const options = { view: 'changes', title: words.openChanges, why: /** @param {ComparedChanges | null} data */ data => (data ? notCommittedNote(data.answer.notCommitted) : '') };
  // why there is nothing is said in the row where it is missing first
  const reasonHtml = /** @param {ComparedChanges} data */ data => escapeHtml(notCommittedNote(data.answer.notCommitted));
  const rows = [
    { labelHtml: escapeHtml(words.commits), ...compareSourceRow('changes', commits, sessions, { ...options, emptyHtml: reasonHtml }) },
    { labelHtml: escapeHtml(words.filesChanged), ...compareSourceRow('changes', files, sessions, options) },
    { labelHtml: escapeHtml(words.metrics.linesAdded), ...compareSourceRow('changes', added, sessions, options) },
    { labelHtml: escapeHtml(words.metrics.linesRemoved), ...compareSourceRow('changes', removed, sessions, options) },
    { labelHtml: escapeHtml(text.notCommitted), ...compareSourceRow('changes', notCommitted, sessions, { ...options, emptyHtml: data => (data.isKnown ? reasonHtml(data) : null),
      valueHtml: (html, { others }) => html + (others ? ` <span class="muted">· ${escapeHtml(othersNote(others))}</span>` : '') }) },
  ];
  const body = rows.map((row, at) => compareRowHtml({ ...row, group: 'changes', values: row.values.map((html, index) => html + (at === 0 ? compareSourceNoteHtml('changes', sessions[index]) : '')) })).join('');
  return compareCardHtml(escapeHtml(words.gitChanges), escapeHtml(words.gitChangesHint), compareGridHtml(sessions.length, body));
}

// what a tile says when no session has any of it: still reading, or there is none
/**
 * @param {DashboardSession[]} sessions
 * @param {string} nothing
 */
const noChangesHtml = (sessions, nothing) => noneHtml(sessions.some(session => compareSourceOf('changes', session).loading) ? TEXT.changes.reading : nothing);

/** @param {DashboardSession[]} sessions */
function changedFilesHtml(sessions) {
  const words = TEXT.compare, title = escapeHtml(words.filesChanged), rows = comparedChangedFiles(sessions);
  if (!rows.length) return compareCardHtml(title, '', noChangesHtml(sessions, TEXT.changes.noChanges));
  const shown = compareAllFilesShown ? rows : rows.slice(0, COMPARE_FILES_MAX);
  // "only in A" can be said once every session was read
  const areAllKnown = sessions.every(session => comparedChanges(session)?.isKnown);
  /** @type {ComparedFileGroup[]} */
  const groups = sessions.length > 1 && areAllKnown ? comparedFileGroups(shown, sessions.length) : [{ id: 'all', rows: shown }];
  const head = '<div class="cmp-l"></div>' + sessions.map((session, index) => compareValueHtml(compareLetterHtml(index), 'cmp-c')).join('');
  const body = groups.map(group => compareFileGroupHtml(group) + group.rows.map(row => changedFileRowHtml(row, sessions)).join('')).join('');
  return compareCardHtml(title, escapeHtml(words.filesChangedHint) + moreFilesHtml(rows.length, shown.length), compareGridHtml(sessions.length, head + body), 'files');
}

/**
 * @param {ComparedFile} row
 * @param {DashboardSession[]} sessions
 */
function changedFileRowHtml(row, sessions) {
  const isOpen = compareOpenChanges.has(row.path), path = escapeHtml(row.path);
  const cells = sessions.map(session => {
    const source = compareSourceOf('changes', session), change = source.data?.files.get(row.path);
    if (change) return compareValueHtml(comparedChangeHtml(change), 'cmp-c');
    return compareValueHtml(source.data?.isKnown ? compareMissingHtml() : compareNoValueHtml(source, source.data ? notCommittedNote(source.data.answer.notCommitted) : ''), 'cmp-c');
  });
  return `<button type="button" class="cmp-l mono cmp-file" data-compare-change="${path}" data-focus-key="change:${path}" aria-expanded="${isOpen}" title="${path}">${isOpen ? '▾' : '▸'} ${comparePathHtml(row.path)}</button>`
    + cells.join('') + (isOpen ? changedFileDiffsHtml(row.path, sessions) : '');
}

// "new +12 −0 · 3 commits": the file over all the session's commits
/** @param {ComparedChange} change */
function comparedChangeHtml({ status, added, removed, isCounted, entries }) {
  const { file } = entries[0], commits = entries.filter(entry => entry.group.commit).length;
  return changesTagsHtml({ ...file, status }) + (isCounted ? changesCountsHtml({ ...file, secret: false, binary: false, added, removed }) : '')
    + (commits < entries.length ? changesTag(TEXT.changes.notCommitted) : '') + (commits > 1 ? `<span class="muted">${escapeHtml(countOf(commits, 'commit'))}</span>` : '');
}

// ---- a file's diffs: a column for each session that changed it. Three need a wide tile; in a narrower one a switch
// picks two (dashboard.css hides the third)
/**
 * @param {string} filePath
 * @param {DashboardSession[]} sessions
 */
function changedFileDiffsHtml(filePath, sessions) {
  const changed = sessions.flatMap((session, index) => { const change = comparedChanges(session)?.files.get(filePath); return change ? [{ session, index, change }] : []; });
  const picked = compareDiffPair.length && compareDiffPair.every(id => changed.some(({ session }) => session.id === id)) ? compareDiffPair : changed.slice(0, 2).map(({ session }) => session.id);
  const columns = changed.map(({ session, index, change }) => `<div class="cmp-diffcol${picked.includes(session.id) ? '' : ' spare'}"><div class="cmp-diffcol-head">${compareLetterHtml(index)} <span>${escapeHtml(sessionName(session))}</span></div>`
    + `${change.entries.map((entry, at) => comparedDiffHtml(session, entry, at)).join('')}</div>`).join('');
  return `<div class="cmp-gitdiff">${changed.length > 2 ? diffPairsHtml(changed, picked, filePath) : ''}<div class="cmp-diffcols" style="--n:${changed.length};--pair:${Math.min(2, changed.length)}">${columns}</div></div>`;
}

/**
 * @param {{ session: DashboardSession, index: number }[]} changed
 * @param {string[]} picked
 * @param {string} filePath
 */
function diffPairsHtml(changed, picked, filePath) {
  const pairs = changed.flatMap((one, at) => changed.slice(at + 1).map(other => [one, other]));
  const buttons = pairs.map(pair => {
    const ids = pair.map(({ session }) => session.id), isPicked = ids.every(id => picked.includes(id)), key = ids.join(' ');
    return `<button type="button" class="${isPicked ? 'cur' : ''}" aria-pressed="${isPicked}" data-compare-pair="${escapeHtml(key)}" data-focus-key="${escapeHtml(`pair:${filePath}:${key}`)}">${pair.map(({ index }) => COMPARE_LETTERS[index]).join(' + ')}</button>`;
  }).join('');
  return `<div class="vseg cmp-pairs" role="group" aria-label="${escapeHtml(TEXT.compare.diffPair)}">${buttons}</div>`;
}

// one commit's diff of the file, under a line that folds it; a file is not added up over its commits
/**
 * @param {DashboardSession} session
 * @param {ComparedChangeEntry} entry
 * @param {number} at
 */
function comparedDiffHtml(session, entry, at) {
  const { group, file } = entry, key = comparedDiffKey(session.id, entry), isOpen = compareDiffsOpen.get(key) ?? at === 0;
  const place = group.commit ? `<span class="chg-sha mono">${escapeHtml(group.id.slice(0, SHORT_SHA))}</span> <span class="cmp-commit-subject">${escapeHtml(group.commit.subject)}</span>`
    : `<span class="cmp-commit-subject">${escapeHtml([TEXT.changes.notCommitted, group.id === NOT_COMMITTED ? '' : group.branch].filter(Boolean).join(' · '))}</span>`;
  return `<button type="button" class="cmp-diffhead" data-compare-diff="${escapeHtml(key)}" data-focus-key="${escapeHtml('diff:' + key)}" aria-expanded="${isOpen}"><span class="chg-chev" aria-hidden="true"></span>${place}${changesTagsHtml(file)}${changesCountsHtml(file)}</button>`
    + (isOpen ? comparedDiffBodyHtml(session, entry, key) : '');
}

/**
 * @param {DashboardSession} session
 * @param {ComparedChangeEntry} entry
 * @param {string} key
 */
function comparedDiffBodyHtml(session, entry, key) {
  const text = TEXT.changes, answer = comparedChanges(session)?.answer;
  if (entry.file.secret) return diffNoteHtml(text.secretTitle);
  if (!answer) return '';
  const { data, error, codeHtml } = comparedDiffOf(session, entry, answer);
  if (error !== null) return `<p class="chg-note"><span class="cmp-failed">${escapeHtml(text.cantRead(error))}</span> ${readAgainHtml('changes', session, TEXT.compare.retry)}</p>`;
  return data ? fileDiffHtml(entry.file, data, codeHtml, key) : diffNoteHtml(text.readingDiff);
}

// ---- the commits, each session's in its column; one opens the session's Changes view
/** @param {DashboardSession[]} sessions */
function comparedCommitsHtml(sessions) {
  const words = TEXT.compare, title = escapeHtml(words.commits), lists = sessions.map(session => comparedChanges(session)?.answer.commits ?? []);
  const most = Math.max(...lists.map(list => list.length));
  if (!most) return compareCardHtml(title, '', noChangesHtml(sessions, words.noCommits));
  const shown = compareAllCommitsShown ? most : COMPARE_COMMITS_MAX;
  const cells = sessions.map((session, index) => compareValueHtml(`<div>${compareLetterHtml(index)}</div>`
    + (lists[index].slice(0, shown).map(commit => comparedCommitHtml(session, commit)).join('') || compareNothingInHtml(session)), 'cmp-commits')).join('');
  const more = most > shown ? `<span class="grow"></span><button type="button" class="cmp-mini" data-compare-all-commits data-focus-key="all-commits" data-focus-next="commits">${escapeHtml(words.showAllCommits)}</button>` : '';
  return compareCardHtml(title, escapeHtml(TEXT.newestFirst) + more, compareGridHtml(sessions.length, '<div class="cmp-l"></div>' + cells), 'commits');
}

/** @param {DashboardSession} session */
function compareNothingInHtml(session) {
  const source = compareSourceOf('changes', session);
  return source.data?.isKnown ? compareMissingHtml() : compareNoValueHtml(source, source.data ? notCommittedNote(source.data.answer.notCommitted) : '');
}

/**
 * @param {DashboardSession} session
 * @param {SessionChanges['commits'][number]} commit
 */
function comparedCommitHtml(session, { sha, subject, files }) {
  const note = files ? countOf(files.length, 'file') : TEXT.changes.commitGone;
  return compareLinkHtml('changes', session, 'commit-' + sha, TEXT.compare.openChanges, `<span class="cmp-commit"><span>${escapeHtml(subject)}</span><span class="muted"><span class="mono">${escapeHtml(sha.slice(0, SHORT_SHA))}</span> · ${escapeHtml(note)}</span></span>`);
}

// ---- the view is redrawn as the sessions go on: an open diff keeps its scroll
/** @param {HTMLElement} box */
const rememberComparedDiffs = box => [...box.querySelectorAll('.cmp-gitdiff .chg-code')].map(code => ({ key: code.dataset.focusKey, top: code.scrollTop, left: code.scrollLeft }));
/**
 * @param {HTMLElement} box
 * @param {ReturnType<typeof rememberComparedDiffs>} before
 */
function restoreComparedDiffs(box, before) {
  for (const { key, top, left } of before) {
    const code = key && (top || left) ? box.querySelector(`[data-focus-key="${CSS.escape(key)}"]`) : null;
    if (code) Object.assign(code, { scrollTop: top, scrollLeft: left });
  }
}
