'use strict';
// Session Observer dashboard — Changes view: what the selected session changed. On the left the files not committed and
// the session's commits, each opening to its files; on the right the diff of the file shown, and the turn it comes from.
const SHORT_SHA = 7;
/**
 * @param {string} text
 * @param {DashboardSession} [session]
 * @param {string | null} [place]
 */
const changesMessage = (text, session, place) => viewMessageHtml(text, session && { meta: TEXT.views.changes, title: sessionName(session), place });
/**
 * @param {string} text
 * @param {string} [className]
 * @param {string} [title]
 */
const changesTag = (text, className = '', title = '') => `<span class="chg-tag ${className}"${title ? ` title="${escapeHtml(title)}"` : ''}>${escapeHtml(text)}</span>`;

/** @param {number} others */
const othersNote = others => TEXT.changes.notFromHere(countOf(others, 'file'));

// why nothing not committed can be read, or that there is none of this session
/** @param {SessionChanges['notCommitted']} notCommitted */
function notCommittedNote(notCommitted) {
  const text = TEXT.changes;
  if (notCommitted.state === 'noRepository') return text.noRepository;
  if (notCommitted.state === 'gone') return text.folderGone;
  if (notCommitted.state === 'failed') return text.cantRead(notCommitted.error);
  return notCommitted.others ? `${text.noChanges} · ${othersNote(notCommitted.others)}` : text.noChanges;
}

// a path with its folder quiet; a long one loses its start (dashboard.css)
/** @param {string} filePath */
function changesPathHtml(filePath) {
  const nameAt = filePath.lastIndexOf('/') + 1;
  return `<span class="chg-path">${nameAt ? `<span class="chg-dir"><bdi>${escapeHtml(filePath.slice(0, nameAt))}</bdi></span>` : ''}<b>${escapeHtml(filePath.slice(nameAt))}</b></span>`;
}

// what is special about a file: new, deleted, renamed, or why its content does not show
/** @param {ChangesFile} file */
function changesTagsHtml(file) {
  const text = TEXT.changes;
  /** @type {Record<string, string>} */
  const status = { added: changesTag(text.added, 'new'), deleted: changesTag(text.deleted, 'gone'), renamed: changesTag(text.renamed, '', `${file.oldPath} → ${file.path}`) };
  return (file.secret ? changesTag(text.secretTag, '', text.secretTitle) : '') + (file.binary ? changesTag(text.binary) : '') + (status[file.status] || '');
}

// its added and removed lines; none for a file whose lines are not counted
/** @param {ChangesFile} file */
const changesCountsHtml = file => (file.secret || file.binary || file.added === null ? '' : `<span class="chg-counts"><span class="ins">+${file.added}</span> <span class="del">−${file.removed}</span></span>`);
const turnNotKnownHtml = () => changesTag(TEXT.changes.turnNotKnown, 'warn', TEXT.changes.turnNotKnownTitle);

/**
 * @param {ChangesGroup} group
 * @param {ChangesFile} file
 * @param {boolean} isShown
 */
function changesFileHtml(group, file, isShown) {
  return `<button type="button" class="chg-file${isShown ? ' cur' : ''}" data-chg-file="${escapeHtml(file.path)}" data-chg-group="${escapeHtml(group.id)}"${isShown ? ' aria-current="true"' : ''} title="${escapeHtml(file.path)}">`
    + `${changesPathHtml(file.path)}${file.turn ? '' : turnNotKnownHtml()}${changesTagsHtml(file)}${changesCountsHtml(file)}</button>`;
}

// graph: what graph.js draws beside the group → { row, laneCount }
/**
 * @param {string} sessionId
 * @param {ChangesGroup} group
 * @param {ShownChange | null} shown
 * @param {SessionChanges} data
 * @param {{ row: GraphRow, laneCount: number }} options
 */
function changesGroupHtml(sessionId, group, shown, data, { row, laneCount }) {
  const { commit, files, left: leftOut } = group;
  const isOpen = files.length > 0 && isChangesGroupOpen(sessionId, group, shown);
  const note = commit ? (commit.files ? formatTime(commit.time) : TEXT.changes.commitGone) : files.length ? countOf(files.length + leftOut, 'file') : notCommittedNote(data.notCommitted);
  const title = commit ? [commit.sha, commit.subject, commit.branch].filter(Boolean).join('\n') : group.folder || '';
  const name = commit ? `<span class="mono chg-sha">${escapeHtml(commit.sha.slice(0, SHORT_SHA))}</span><span class="chg-subject">${escapeHtml(commit.subject)}</span>` : `<b class="chg-subject">${escapeHtml(TEXT.changes.notCommitted)}</b>`;
  const branch = group.newBranch ? `<span class="chg-tag chg-branch" style="border-color:${row.color}" title="${escapeHtml(TEXT.changes.branch(group.newBranch))}">${escapeHtml(group.newBranch)}</span>` : '';
  const notes = [group.others ? othersNote(group.others) : '', leftOut ? TEXT.changes.filesLeft(leftOut) : ''].filter(Boolean).map(note => `<p class="chg-note muted">${escapeHtml(note)}</p>`).join('');
  const graph = graphRowHtml(row, laneCount, group.branch ? TEXT.changes.branch(group.branch) : '');
  return `<section class="chg-group${isOpen ? ' open' : ''}" style="padding-left:${graphWidth(laneCount)}px">${graph}<button type="button" class="chg-head" data-chg-toggle="${escapeHtml(group.id)}" aria-expanded="${isOpen}"${files.length ? '' : ' disabled'}${title ? ` title="${escapeHtml(title)}"` : ''}>`
    + `<span class="chg-chev" aria-hidden="true"></span>${name}${branch}<span class="chg-when">${escapeHtml(note)}</span></button>`
    + `${isOpen ? files.map(file => changesFileHtml(group, file, file === shown?.file)).join('') + notes : ''}</section>`;
}

// ---- the diff

// a text's lines as coloured HTML; a token over more than one line (a comment) is closed and opened again at each
/**
 * @param {string[]} lines
 * @param {string | null} language
 */
function highlightedLines(lines, language) {
  let open = '';
  return highlightCode(lines.join('\n'), language).split('\n').map(line => {
    const html = open + line;
    for (const tag of line.match(/<span class="[^"]*">|<\/span>/g) || []) open = tag === '</span>' ? '' : tag;
    return open ? html + '</span>' : html;
  });
}

const DIFF_MARKS = { added: '+', removed: '−', same: ' ' };
const DIFF_CLASSES = { added: ' ins', removed: ' del', same: '' };

// each side of a hunk is coloured on its own, as it was one text: the lines before, and the lines after
/**
 * @param {ChangesHunk} hunk
 * @param {string | null} language
 */
function hunkHtml(hunk, language) {
  const before = hunk.lines.filter(line => line.kind !== 'added'), after = hunk.lines.filter(line => line.kind !== 'removed');
  const beforeHtml = highlightedLines(before.map(line => line.text), language), afterHtml = highlightedLines(after.map(line => line.text), language);
  let beforeAt = 0, afterAt = 0;
  const rows = hunk.lines.map(line => {
    const html = line.kind === 'removed' ? beforeHtml[beforeAt++] : afterHtml[afterAt++];
    if (line.kind === 'same') beforeAt++;
    return `<div class="chg-line${DIFF_CLASSES[line.kind]}"><span class="n">${line.old ?? ''}</span><span class="n">${line.new ?? ''}</span><span class="m">${DIFF_MARKS[line.kind]}</span><code>${html}</code></div>`;
  });
  return `<div class="chg-hunk">${escapeHtml(hunk.header)}</div>${rows.join('')}`;
}

// ---- a binary file: the image before and after, or only its size

/**
 * @param {string} label
 * @param {ShownSide} side
 */
function previewSideHtml(label, side) {
  const text = TEXT.changes;
  const why = side.unreadable ? text.cantReadFile : side.tooLarge ? text.tooLarge : text.noPreview;
  const content = side.image ? `<span class="chg-image"><img src="${escapeHtml(side.image)}" alt="${escapeHtml(label)}"></span>` : `<p class="chg-empty muted">${escapeHtml(why)}</p>`;
  return `<figure class="chg-side"><figcaption><b>${escapeHtml(label)}</b>${side.unreadable ? '' : ` <span class="muted">${escapeHtml(formatBytes(/** @type {number} */ (side.size)))}</span>`}</figcaption>${content}</figure>`;
}

/** @param {Pick<ChangesFileDiff, 'before' | 'after'>} options */
const binaryHtml = ({ before, after }) => `<div class="chg-preview" tabindex="0">${before ? previewSideHtml(TEXT.changes.before, before) : ''}${after ? previewSideHtml(TEXT.changes.after, after) : ''}</div>`;

/** @param {string} message */
const diffNoteHtml = message => `<p class="chg-empty muted">${escapeHtml(message)}</p>`;

// the lines of a diff, coloured
/**
 * @param {string} filePath
 * @param {ChangesHunk[]} [hunks]
 */
function diffCodeHtml(filePath, hunks = []) {
  const extension = codeLanguageOfFile(filePath), language = extension === 'json' ? 'js' : extension;
  return hunks.map(hunk => hunkHtml(hunk, language)).join('');
}

// a file's diff that was read, or why there are no lines. codeHtml: its lines (diffCodeHtml); focusKey: where the page
// has more than one diff
/**
 * @param {ChangesFile} file
 * @param {ChangesFileDiff} data
 * @param {string} codeHtml
 * @param {string} [focusKey]
 */
function fileDiffHtml(file, data, codeHtml, focusKey) {
  const text = TEXT.changes;
  if (data.note === 'secret') return diffNoteHtml(text.secretTitle);
  if (data.note === 'binary') return binaryHtml(data);
  if (!codeHtml) return diffNoteHtml(file.status === 'renamed' ? text.onlyRenamed : text.noLines);
  return `<div class="chg-code" tabindex="0"${focusKey ? ` data-focus-key="${escapeHtml('code:' + focusKey)}"` : ''}><div class="chg-lines">${codeHtml}</div></div>${data.cut ? `<p class="chg-note muted">${escapeHtml(text.diffCut)}</p>` : ''}`;
}

/**
 * @param {string} sessionId
 * @param {ShownChange} shown
 */
function changesDiffHtml(sessionId, shown) {
  const text = TEXT.changes, { file, group } = shown;
  if (file.secret) return diffNoteHtml(text.secretTitle);
  if (changesDiff.file !== changesFileKey(sessionId, group.id, file.path)) return diffNoteHtml(text.readingDiff);
  if (!changesDiff.data) return diffNoteHtml(text.cantRead(changesDiff.error));
  return fileDiffHtml(file, changesDiff.data, diffCodeHtml(file.path, changesDiff.data.hunks));
}

// the turn a file comes from, as a link to Route at the call that changed the file; "likely" when the log does not say
// that the call changed the file
/** @param {ChangesFile} file */
function changesTurnHtml(file) {
  const text = TEXT.changes, turn = file.turn && turnOfCall(file.turn.seq);
  if (!file.turn || !turn) return turnNotKnownHtml();
  return `<span class="chg-turn"><a data-chg-turn="${file.turn.seq}" ${turnLinkAttributes(turn.key, 'route', file.turn.seq)} title="${escapeHtml(text.openTurn)}">${escapeHtml(turn.label)} ↗</a>${file.turn.likely ? ` <span class="muted" title="${escapeHtml(text.likelyTitle)}">${escapeHtml(text.likely)}</span>` : ''}</span>`;
}

// the panel as it was last drawn with its diff: it stays until the next file's diff is read, so the page does not flicker
/** @type {{ sessionId: string | null, html: string }} */
let lastFilePanel = { sessionId: null, html: '' };
/**
 * @param {string} sessionId
 * @param {ShownChange | null} shown
 */
function changesFilePanelHtml(sessionId, shown) {
  if (!shown) return '';
  const { file, group } = shown;
  const isReading = !file.secret && changesDiff.file !== changesFileKey(sessionId, group.id, file.path);
  if (isReading && lastFilePanel.sessionId === sessionId) return `<section class="vtile chg-diff busy" aria-busy="true">${lastFilePanel.html}</section>`;
  const html = changesFileHeadAndDiffHtml(sessionId, shown);
  if (!isReading) lastFilePanel = { sessionId, html };
  return `<section class="vtile chg-diff">${html}</section>`;
}

/**
 * @param {string} sessionId
 * @param {ShownChange} shown
 */
function changesFileHeadAndDiffHtml(sessionId, shown) {
  const { file, group, index } = shown, text = TEXT.changes;
  /**
   * @param {number} by
   * @param {string} label
   * @param {string} mark
   */
  const step = (by, label, mark) => `<button type="button" class="chg-step" data-chg-step="${by}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}"${group.files[index + by] ? '' : ' disabled'}>${mark}</button>`;
  return `<div class="chg-fhead">${changesPathHtml(file.path)}${changesTagsHtml(file)}${changesCountsHtml(file)}<span class="grow"></span>`
    + `${changesTurnHtml(file)}<span class="chg-steps">${escapeHtml(text.fileOf(index + 1, group.files.length))} ${step(-1, text.previousFile, '‹')}${step(1, text.nextFile, '›')}</span></div>`
    + changesDiffHtml(sessionId, shown);
}

// the button that collapses the list to the left and expands it again; with no diff beside it there is no reason to
/** @param {boolean} isOpen */
const listToggleHtml = isOpen => `<button type="button" class="chg-list-toggle" data-chg-list aria-expanded="${isOpen}"><span class="chg-chev" aria-hidden="true"></span>${escapeHtml(TEXT.changes.graph)}</button>`;

/**
 * @param {string} sessionId
 * @param {SessionChanges} data
 */
function changesBodyHtml(sessionId, data) {
  const groups = changesGroups(data), shown = shownChange(sessionId, groups), { notCommitted, commits } = data;
  const { rows, laneCount } = changesGraph(groups), isCollapsed = isChangesListCollapsed && !!shown;
  const uncommitted = groups.filter(group => !group.commit).reduce((sum, group) => sum + group.files.length + group.left, 0);
  const session = state.sessions.get(sessionId);
  if (!commits.length && !shown) return changesMessage(notCommittedNote(notCommitted), session, session?.cwd);
  const facts = [TEXT.views.changes, uncommitted ? TEXT.changes.notCommittedCount(countOf(uncommitted, 'file')) : '',
    commits.length ? countOf(commits.length, 'commit') : '', notCommitted.branch ? TEXT.changes.branch(notCommitted.branch) : ''].filter(Boolean);
  return `<div class="ctxv chg"><header class="vhead"><div class="vhead-main"><div class="vhead-meta">${escapeHtml(facts.join(' · '))}</div>
      <h2 class="vhead-title">${escapeHtml(session ? sessionName(session) : sessionId)}</h2></div></header>
    <div class="chg-cols${isCollapsed ? ' list-shut' : ''}" style="--graph-width:${graphWidth(laneCount)}px"><div class="vtile chg-list">${shown ? listToggleHtml(!isCollapsed) : ''}${groups.map((group, index) => changesGroupHtml(sessionId, group, shown, data, { row: rows[index], laneCount })).join('')}</div>${changesFilePanelHtml(sessionId, shown)}</div></div>`;
}

function changesViewHtml() {
  const sessionId = contextSessionId();
  if (!sessionId) return changesMessage(TEXT.viewGroups.needsSession);
  refreshChanges(sessionId);
  const session = state.sessions.get(sessionId);
  if (changesView.sessionId !== sessionId) return changesMessage(TEXT.changes.reading, session);
  if (!changesView.data) return changesMessage(TEXT.changes.cantRead(changesView.error), session);
  refreshChangesDiff(sessionId, shownChange(sessionId, changesGroups(changesView.data)));
  const renderKey = [isChangesListCollapsed, changesView.fetchedAt, changesDiff.readCount, changesPicked?.group, changesPicked?.path, [...changesGroupsOpen].join(' '), allTurns.length, session && sessionName(session)].join('|');
  if (renderKey !== changesView.renderKey) Object.assign(changesView, { renderKey, html: changesBodyHtml(sessionId, changesView.data) });
  return changesView.html;
}

// ---- the view is redrawn as files change: the list keeps its scroll, and so does the diff of the same file
/** @param {HTMLElement} box */
function rememberChangesScroll(box) {
  const list = box.querySelector('.chg-list'), code = box.querySelector('.chg-code'), page = box.querySelector('.chg');
  return list && { page: page?.scrollTop ?? 0, sessionId: list.dataset.session, list: list.scrollTop, file: shownChangesFile, top: code?.scrollTop ?? 0, left: code?.scrollLeft ?? 0 };
}

/** @type {string | null} */
let shownChangesFile = null; // the file the diff on the page is of
/**
 * @param {HTMLElement} box
 * @param {ReturnType<typeof rememberChangesScroll> | undefined} before
 */
function restoreChangesScroll(box, before) {
  const list = box.querySelector('.chg-list'), code = box.querySelector('.chg-code');
  if (!list) return;
  const sessionId = changesView.sessionId;
  list.dataset.session = /** @type {string} */ (sessionId);
  shownChangesFile = changesDiff.file;
  if (before?.sessionId !== sessionId) return;
  const page = box.querySelector('.chg'); // scrolls in a narrow window, where the diff is below the list
  if (page) page.scrollTop = before.page;
  list.scrollTop = before.list;
  if (code && before.file === shownChangesFile) Object.assign(code, { scrollTop: before.top, scrollLeft: before.left });
  const current = changesPickJustMade && list.querySelector('.chg-file.cur'); // picked with ‹ or ›: in sight
  if (current) {
    const view = list.getBoundingClientRect(), row = current.getBoundingClientRect();
    if (row.top < view.top || row.bottom > view.bottom) list.scrollTop += row.top - view.top - view.height / 3;
  }
  changesPickJustMade = false;
}
