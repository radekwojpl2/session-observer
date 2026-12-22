'use strict';
// Session Observer dashboard — what sessions left on disk. The Left behind card of a session's Overview: its scratchpad
// folder, its git worktrees and the files it wrote that git does not track. In Storage: the scratchpads and worktrees of
// all sessions. It only shows them.
const LEFT_FILES_SHOWN = 8;
const LEFT_SESSIONS_SHOWN = 8;

const filesText = (files, moreFiles) => {
  const text = TEXT.count(files.toLocaleString(TIME_LOCALE), TEXT.nouns.file(files));
  return moreFiles ? TEXT.leftBehind.moreThan(text) : text;
};
const bytesText = (bytes, moreFiles) => (moreFiles ? TEXT.leftBehind.moreThan(formatBytes(bytes)) : formatBytes(bytes));

// "312 files · 8.5 MB · last change 7d ago"; past the most the server counts, "more than 100,000 files · more than …"
const leftBehindNote = ({ files, moreFiles, bytes, lastChange }) =>
  [filesText(files, moreFiles), bytesText(bytes, moreFiles), TEXT.leftBehind.lastChange(formatAgo(lastChange))].join(' · ');

const leftRowHtml = (label, html) => `<div class="left-path"><span class="muted">${escapeHtml(label)}</span> ${html}</div>`;

// "branch fix/x · 3 changed files, 1 commit not pushed": what is in no other place is a warning
function worktreeStateHtml({ branch, head, changed, notPushed, error }) {
  const text = TEXT.leftBehind;
  const at = escapeHtml(branch ? TEXT.changes.branch(branch) : text.detached((head || '').slice(0, 7)));
  if (error) return `${at} · <span class="muted">${escapeHtml(text.cantReadGit(error))}</span>`;
  const unsaved = [changed && text.changedFiles(changed), notPushed && text.notPushed(notPushed)].filter(Boolean).join(', ');
  return `${at} · ${unsaved ? `<span class="left-unsaved">${escapeHtml(unsaved)}</span>` : escapeHtml(TEXT.changes.noChanges)}`;
}

function untrackedFilesHtml({ count, files }) {
  const text = TEXT.leftBehind, shown = files.slice(0, LEFT_FILES_SHOWN);
  const names = shown.map(file => `<span class="mono" ${tooltipAttribute(`${file.folder}\n${file.path}${file.bytes === null ? '' : ` · ${formatBytes(file.bytes)}`}`)}>${escapeHtml(file.path)}</span>`).join(', ');
  return `${names}${count > shown.length ? ' ' + escapeHtml(text.more(count - shown.length)) : ''} · ${escapeHtml(text.untracked)}`;
}

// the card, or '' when the session left nothing: an empty scratchpad is nothing
function leftBehindCardHtml(session) {
  if (leftBehindView.sessionId !== session.id) return '';
  const { data, error } = leftBehindView, text = TEXT.leftBehind;
  if (error) return overviewCardHtml(escapeHtml(text.title), '', noneHtml(text.cantMeasure(error)), true);
  const scratchpad = data.scratchpad?.files ? data.scratchpad : null, { worktrees, untracked } = data;
  if (!scratchpad && !worktrees.length && !untracked.count) return '';
  let note = '', body = '';
  if (scratchpad) {
    const rows = scratchpad.largest.map(entry => `<div class="vrow" ${tooltipAttribute(entry.name)}>
    <span class="a mono">${escapeHtml(entry.name)}</span><span class="b">${escapeHtml(formatBytes(entry.bytes))}</span></div>`);
    note = `<span title="${escapeHtml(new Date(scratchpad.lastChange).toLocaleString(TIME_LOCALE))}">${escapeHtml(leftBehindNote(scratchpad))}</span>`;
    body = leftRowHtml(text.scratchpad, `<span class="mono">${escapeHtml(scratchpad.path)}</span>`) + (rows.length ? listHtml(rows) : '');
  }
  const others = worktrees.map(worktree => leftRowHtml(text.worktree, `<span class="mono">${escapeHtml(worktree.folder)}</span> · ${worktreeStateHtml(worktree)}`));
  if (untracked.count) others.push(leftRowHtml(text.inRepository, untrackedFilesHtml(untracked)));
  return overviewCardHtml(escapeHtml(text.title), note, body + (others.length ? `<div class="left-others">${others.join('')}</div>` : ''), true);
}

// ---- in Storage
function leftSessionName(id) {
  const session = state.sessions.get(id);
  return session ? sessionName(session) : id;
}

function leftScratchpadRowHtml({ session, open, last, path, files, moreFiles, bytes }) {
  const text = TEXT.leftBehind, name = leftSessionName(session);
  return `<div class="left-row" title="${escapeHtml(name + '\n' + path)}"><span class="left-name">${escapeHtml(name)}</span>
    <span class="${open ? 'left-open' : 'muted'}">${escapeHtml(open ? text.open : text.lastActive(formatAgo(last)))}</span>
    <span class="muted">${escapeHtml(filesText(files, moreFiles))}</span><span class="stg-size">${escapeHtml(bytesText(bytes, moreFiles))}</span></div>`;
}

const leftWorktreeRowHtml = worktree => `<div class="left-tree"><code class="mono">${escapeHtml(worktree.folder)}</code>
    <span>${worktreeStateHtml(worktree)} · <span class="muted">${escapeHtml(leftSessionName(worktree.sessions[0]))}</span></span></div>`;

// the first rows, and the rest behind "and 16 more"
function firstRowsHtml(rows) {
  const rest = rows.slice(LEFT_SESSIONS_SHOWN);
  return rows.slice(0, LEFT_SESSIONS_SHOWN).join('') + (rest.length ? `<details class="left-more"><summary>${escapeHtml(TEXT.leftBehind.more(rest.length))}</summary>${rest.join('')}</details>` : '');
}

function storageLeftBehindHtml() {
  const text = TEXT.leftBehind, { data, error } = allLeftBehindView;
  const section = (total, body) => `<section><h3>${escapeHtml(text.byAgents)} <span class="muted">${escapeHtml(total)}</span></h3>${body}</section>`;
  if (!data) return section('', `<p class="muted">${escapeHtml(error ? text.cantMeasure(error) : text.looking)}</p>`);
  const { scratchpads, worktrees } = data;
  if (!scratchpads.length && !worktrees.length) return section('', `<p class="muted">${escapeHtml(text.nothing)}</p>`);
  const total = scratchpads.length ? bytesText(scratchpads.reduce((sum, each) => sum + each.bytes, 0), scratchpads.some(each => each.moreFiles)) : '';
  return section(total, (scratchpads.length ? `<h4>${escapeHtml(text.scratchpads)} <span class="muted">${scratchpads.length}</span></h4>${firstRowsHtml(scratchpads.map(leftScratchpadRowHtml))}` : '')
    + (worktrees.length ? `<h4>${escapeHtml(text.worktrees)} <span class="muted">${worktrees.length}</span></h4>${firstRowsHtml(worktrees.map(leftWorktreeRowHtml))}` : '')
    + `<p class="muted stg-note">${escapeHtml(text.note)}</p>`);
}
