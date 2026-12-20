'use strict';
// Session Observer dashboard — Changes view: what the selected session changed. On the left the files not committed and
// the session's commits, each opening to its files; on the right the diff of the file shown, and the turn it comes from.
const SHORT_SHA = 7;
const changesMessage = text => `<div class="ctxv"><div class="cempty">${escapeHtml(text)}</div></div>`;
const changesTag = (text, className = '', title = '') => `<span class="chg-tag ${className}"${title ? ` title="${escapeHtml(title)}"` : ''}>${escapeHtml(text)}</span>`;

const othersNote = others => TEXT.changes.notFromHere(countOf(others, 'file'));

// why nothing not committed can be read, or that there is none of this session
function notCommittedNote(notCommitted) {
  const text = TEXT.changes;
  if (notCommitted.state === 'noRepository') return text.noRepository;
  if (notCommitted.state === 'gone') return text.folderGone;
  if (notCommitted.state === 'failed') return text.cantRead(notCommitted.error);
  return notCommitted.others ? `${text.noChanges} · ${othersNote(notCommitted.others)}` : text.noChanges;
}

// a path with its folder quiet; a long one loses its start (dashboard.css)
function changesPathHtml(filePath) {
  const nameAt = filePath.lastIndexOf('/') + 1;
  return `<span class="chg-path">${nameAt ? `<span class="chg-dir"><bdi>${escapeHtml(filePath.slice(0, nameAt))}</bdi></span>` : ''}<b>${escapeHtml(filePath.slice(nameAt))}</b></span>`;
}

// what is special about a file: new, deleted, renamed, or why its content does not show
function changesTagsHtml(file) {
  const text = TEXT.changes;
  const status = { added: changesTag(text.added, 'new'), deleted: changesTag(text.deleted, 'gone'), renamed: changesTag(text.renamed, '', `${file.oldPath} → ${file.path}`) };
  return (file.secret ? changesTag(text.secret, '', text.secretTitle) : '') + (file.binary ? changesTag(text.binary) : '') + (status[file.status] || '');
}

// its added and removed lines; none for a file whose lines are not counted
const changesCountsHtml = file => (file.secret || file.binary || file.added === null ? '' : `<span class="chg-counts"><span class="ins">+${file.added}</span> <span class="del">−${file.removed}</span></span>`);
const turnNotKnownHtml = () => changesTag(TEXT.changes.turnNotKnown, 'warn', TEXT.changes.turnNotKnownTitle);

function changesFileHtml(group, file, isShown) {
  return `<button type="button" class="chg-file${isShown ? ' cur' : ''}" data-chg-file="${escapeHtml(file.path)}" data-chg-group="${escapeHtml(group.id)}"${isShown ? ' aria-current="true"' : ''} title="${escapeHtml(file.path)}">`
    + `${changesPathHtml(file.path)}${file.turn ? '' : turnNotKnownHtml()}${changesTagsHtml(file)}${changesCountsHtml(file)}</button>`;
}

// graph: what graph.js draws beside the group → { row, laneCount }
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

function changesDiffHtml(sessionId, shown) {
  const text = TEXT.changes, { file, group } = shown;
  const note = message => `<p class="chg-empty muted">${escapeHtml(message)}</p>`;
  if (file.secret) return note(text.secretTitle);
  if (file.binary) return note(text.binaryNote);
  if (changesDiff.file !== changesFileKey(sessionId, group.id, file.path)) return note(text.readingDiff);
  if (!changesDiff.data) return note(text.cantRead(changesDiff.error));
  const { hunks = [], cut } = changesDiff.data;
  if (!hunks.length) return note(file.status === 'renamed' ? text.onlyRenamed : text.noLines);
  const extension = codeLanguageOfFile(file.path), language = extension === 'json' ? 'js' : extension;
  return `<div class="chg-code" tabindex="0"><div class="chg-lines">${hunks.map(hunk => hunkHtml(hunk, language)).join('')}</div></div>${cut ? `<p class="chg-note muted">${escapeHtml(text.diffCut)}</p>` : ''}`;
}

// the turn a file comes from, as a link to it; "likely" when the log does not say that the call changed the file
function changesTurnHtml(file) {
  const text = TEXT.changes, turn = file.turn && turnOfCall(file.turn.seq);
  if (!turn) return turnNotKnownHtml();
  return `<span class="chg-turn"><button type="button" data-chg-turn="${file.turn.seq}" title="${escapeHtml(text.openTurn)}">${escapeHtml(turn.label)} ↗</button>${file.turn.likely ? ` <span class="muted" title="${escapeHtml(text.likelyTitle)}">${escapeHtml(text.likely)}</span>` : ''}</span>`;
}

function changesFilePanelHtml(sessionId, shown) {
  if (!shown) return '';
  const { file, group, index } = shown, text = TEXT.changes;
  const step = (by, label, mark) => `<button type="button" class="chg-step" data-chg-step="${by}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}"${group.files[index + by] ? '' : ' disabled'}>${mark}</button>`;
  return `<section class="vtile chg-diff"><div class="chg-fhead">${changesPathHtml(file.path)}${changesTagsHtml(file)}${changesCountsHtml(file)}<span class="grow"></span>`
    + `${changesTurnHtml(file)}<span class="chg-steps">${escapeHtml(text.fileOf(index + 1, group.files.length))} ${step(-1, text.previousFile, '‹')}${step(1, text.nextFile, '›')}</span></div>`
    + `${changesDiffHtml(sessionId, shown)}</section>`;
}

// the button that collapses the list to the left, and the rail that is left of it, which expands it again; with no diff
// beside it there is no reason to collapse it
const listToggleHtml = (className, isOpen) => `<button type="button" class="${className}" data-chg-list aria-expanded="${isOpen}"><span class="chg-chev" aria-hidden="true"></span><span class="rail-name">${escapeHtml(TEXT.changes.graph)}</span></button>`;

function changesBodyHtml(sessionId, data) {
  const groups = changesGroups(data), shown = shownChange(sessionId, groups), { notCommitted, commits } = data;
  const { rows, laneCount } = changesGraph(groups), isCollapsed = isChangesListCollapsed && !!shown;
  const uncommitted = groups.filter(group => !group.commit).reduce((sum, group) => sum + group.files.length + group.left, 0);
  if (!commits.length && !shown) return changesMessage(notCommittedNote(notCommitted));
  const session = state.sessions.get(sessionId);
  const facts = [TEXT.views.changes, uncommitted ? TEXT.changes.notCommittedCount(countOf(uncommitted, 'file')) : '',
    commits.length ? countOf(commits.length, 'commit') : '', notCommitted.branch ? TEXT.changes.branch(notCommitted.branch) : ''].filter(Boolean);
  return `<div class="ctxv chg"><header class="vhead"><div class="vhead-main"><div class="vhead-meta">${escapeHtml(facts.join(' · '))}</div>
      <h2 class="vhead-title">${escapeHtml(session ? sessionName(session) : sessionId)}</h2></div></header>
    <div class="chg-cols${isCollapsed ? ' list-shut' : ''}">${isCollapsed ? listToggleHtml('vtile chg-rail', false) : `<div class="vtile chg-list">${shown ? listToggleHtml('chg-list-toggle', true) : ''}${groups.map((group, index) => changesGroupHtml(sessionId, group, shown, data, { row: rows[index], laneCount })).join('')}</div>`}${changesFilePanelHtml(sessionId, shown)}</div></div>`;
}

function changesViewHtml() {
  const sessionId = contextSessionId();
  if (!sessionId) return changesMessage(TEXT.viewGroups.needsSession);
  refreshChanges(sessionId);
  if (changesView.sessionId !== sessionId) return changesMessage(TEXT.changes.reading);
  if (!changesView.data) return changesMessage(TEXT.changes.cantRead(changesView.error));
  refreshChangesDiff(sessionId, shownChange(sessionId, changesGroups(changesView.data)));
  const session = state.sessions.get(sessionId);
  const renderKey = [isChangesListCollapsed, changesView.fetchedAt, changesDiff.readCount, changesPicked?.group, changesPicked?.path, [...changesGroupsOpen].join(' '), allTurns.length, session && sessionName(session)].join('|');
  if (renderKey !== changesView.renderKey) Object.assign(changesView, { renderKey, html: changesBodyHtml(sessionId, changesView.data) });
  return changesView.html;
}

// ---- the view is redrawn as files change: the list keeps its scroll, and so does the diff of the same file
let changesListTop = 0; // where the list is scrolled to, also while it is collapsed
function rememberChangesScroll(box) {
  const columns = box.querySelector('.chg-cols'), list = box.querySelector('.chg-list'), code = box.querySelector('.chg-code');
  if (list) changesListTop = list.scrollTop;
  return columns && { sessionId: columns.dataset.session, file: shownChangesFile, top: code?.scrollTop ?? 0, left: code?.scrollLeft ?? 0 };
}

let shownChangesFile = null; // the file the diff on the page is of
function restoreChangesScroll(box, before) {
  const columns = box.querySelector('.chg-cols'), list = box.querySelector('.chg-list'), code = box.querySelector('.chg-code');
  if (!columns) return;
  const sessionId = changesView.sessionId;
  columns.dataset.session = sessionId;
  shownChangesFile = changesDiff.file;
  if (before?.sessionId !== sessionId) { changesListTop = 0; return; }
  if (code && before.file === shownChangesFile) Object.assign(code, { scrollTop: before.top, scrollLeft: before.left });
  if (!list) return; // (a file picked while it is collapsed comes into sight when it expands)
  list.scrollTop = changesListTop;
  const current = list.querySelector('.chg-file.cur'); // picked with ‹ or ›: in sight
  if (current && (current.offsetTop < list.scrollTop || current.offsetTop + current.offsetHeight > list.scrollTop + list.clientHeight) && changesPickJustMade) list.scrollTop = current.offsetTop - list.clientHeight / 3;
  changesPickJustMade = false;
}
