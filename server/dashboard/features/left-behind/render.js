'use strict';
// Session Observer dashboard — what sessions left on disk. The Left behind card of a session's Overview: its scratchpad
// folder, its git worktrees, the files it wrote that git does not track and the global packages it left installed. And
// the rows that the Left behind page (page.js) shows too. They only show what is there.
const LEFT_FILES_SHOWN = 8;

/**
 * @param {number} files
 * @param {boolean | undefined} moreFiles
 */
const filesText = (files, moreFiles) => {
  const text = TEXT.count(files.toLocaleString(TIME_LOCALE), TEXT.nouns.file(files));
  return moreFiles ? TEXT.leftBehind.moreThan(text) : text;
};
/**
 * @param {number} bytes
 * @param {boolean | undefined} moreFiles
 */
const bytesText = (bytes, moreFiles) => (moreFiles ? TEXT.leftBehind.moreThan(formatBytes(bytes)) : formatBytes(bytes));

// "312 files · 8.5 MB · last change 7d ago"; past the most the server counts, "more than 100,000 files · more than …"
/** @param {MeasuredFolder} options */
const leftBehindNote = ({ files, moreFiles, bytes, lastChange }) =>
  [filesText(files, moreFiles), bytesText(bytes, moreFiles), TEXT.leftBehind.lastChange(formatAgo(lastChange))].join(' · ');

/**
 * @param {string} label
 * @param {string} html
 */
const leftRowHtml = (label, html) => `<div class="left-path"><span class="muted">${escapeHtml(label)}</span> ${html}</div>`;

// "branch fix/x · 3 changed files, 1 commit not pushed": what is in no other place is a warning
/** @param {LeftWorktree} options */
function worktreeStateHtml({ branch, head, changed, notPushed, error }) {
  const text = TEXT.leftBehind;
  const at = escapeHtml(branch ? TEXT.changes.branch(branch) : text.detached((head || '').slice(0, 7)));
  if (error) return `${at} · <span class="muted">${escapeHtml(text.cantReadGit(error))}</span>`;
  const unsaved = [changed && text.changedFiles(changed), notPushed && text.notPushed(notPushed)].filter(Boolean).join(', ');
  return `${at} · ${unsaved ? `<span class="left-unsaved">${escapeHtml(unsaved)}</span>` : escapeHtml(TEXT.changes.noChanges)}`;
}

/** @param {UntrackedFiles} options */
function untrackedFilesHtml({ count, files }) {
  const text = TEXT.leftBehind, shown = files.slice(0, LEFT_FILES_SHOWN);
  const names = shown.map(file => `<span class="mono" ${tooltipAttribute(`${file.folder}\n${file.path}${file.bytes === null ? '' : ` · ${formatBytes(file.bytes)}`}`)}>${escapeHtml(file.path)}</span>`).join(', ');
  return `${names}${count > shown.length ? ' ' + escapeHtml(text.more(count - shown.length)) : ''} · ${escapeHtml(text.untracked)}`;
}

// ---- global packages
/** @param {LeftPackage} each */
const isLeftPackage = each => !each.kept && each.confidence !== 'yours';

/** @param {LeftPackage} options */
const unknownWhy = ({ reason, manager }) => /** @type {Record<string, (manager: string) => string>} */ (TEXT.leftBehind.unknownWhy)[/** @type {string} */ (reason)](manager);

// "● High", with why in its tooltip
/** @param {LeftPackage} each */
function confidenceHtml(each) {
  const text = TEXT.leftBehind, { confidence } = each, why = confidence === 'unknown' ? unknownWhy(each) : text.confidenceWhy[confidence];
  return `<span class="left-sure ${confidence}" title="${escapeHtml(why)}">${escapeHtml(text.confidence[confidence])}</span>`;
}

// a session of the log by its name, as a button that opens it (controls.js); title: its name when it is not loaded
/**
 * @param {string} id
 * @param {string | null} [title]
 */
function leftSessionLinkHtml(id, title = null) {
  const session = state.sessions.get(id);
  return `<button type="button" class="left-link" data-left-session="${escapeHtml(id)}"${session ? '' : ` title="${escapeHtml(TEXT.loadOlderTitle)}"`}>${escapeHtml(session ? sessionName(session) : title || id)}</button>`;
}

// withSession: on the page, a row also names the session that ran the command
/**
 * @param {LeftPackage} each
 * @param {boolean} [withSession]
 */
function leftPackageRowHtml(each, withSession = false) {
  const text = TEXT.leftBehind, session = withSession ? leftSessionLinkHtml(each.session, each.title) + ' · ' : '';
  const ranAt = new Date(each.ranAt);
  return `<div class="left-package"><div class="left-what"><span class="mono"><b>${escapeHtml(each.name)}</b> ${escapeHtml(each.version || '')}</span>
      <span class="muted">${escapeHtml(each.manager)}</span> ${confidenceHtml(each)}</div>
    <div class="left-act"><button type="button" class="stg-copy" data-left-copy="${escapeHtml(each.uninstall)}">${escapeHtml(TEXT.storage.copy)}</button>
      <button type="button" class="stg-copy" data-left-keep="${escapeHtml(each.id)}" data-kept="${each.kept ? 1 : ''}">${escapeHtml(each.kept ? text.unkeep : text.keep)}</button></div>
    <code class="mono">${escapeHtml(each.uninstall)}</code>
    ${each.confidence === 'unknown' ? `<div class="left-why">${escapeHtml(unknownWhy(each))}</div>` : ''}
    <div class="muted left-ran">${session}<span title="${escapeHtml(ranAt.toLocaleString(TIME_LOCALE))}">${escapeHtml(ranAt.toLocaleDateString(TIME_LOCALE, { month: 'short', day: 'numeric', year: 'numeric' }))}</span> · <span class="mono">${escapeHtml(each.command)}</span></div></div>`;
}

// the card, or '' when the session left nothing: an empty scratchpad is nothing
/** @param {DashboardSession} session */
function leftBehindCardHtml(session) {
  if (leftBehindView.sessionId !== session.id) return '';
  const { error } = leftBehindView, text = TEXT.leftBehind;
  if (error) return overviewCardHtml(escapeHtml(text.title), '', noneHtml(text.cantMeasure(error)), true);
  const packages = leftBehindView.packages.filter(isLeftPackage);
  const data = /** @type {LeftBehind} */ (leftBehindView.data);
  const scratchpad = data.scratchpad?.files ? data.scratchpad : null, { worktrees, untracked } = data;
  if (!scratchpad && !worktrees.length && !untracked.count && !packages.length) return '';
  let note = '', body = '';
  if (scratchpad) {
    const rows = scratchpad.largest.map(entry => `<div class="vrow" ${tooltipAttribute(entry.name)}>
    <span class="a mono">${escapeHtml(entry.name)}</span><span class="b">${escapeHtml(formatBytes(entry.bytes))}</span></div>`);
    note = `<span title="${escapeHtml(new Date(scratchpad.lastChange).toLocaleString(TIME_LOCALE))}">${escapeHtml(leftBehindNote(scratchpad))}</span>`;
    body = leftRowHtml(text.scratchpad, `<span class="mono">${escapeHtml(scratchpad.path)}</span>`) + (rows.length ? listHtml(rows) : '');
  }
  const others = worktrees.map(worktree => leftRowHtml(text.worktree, `<span class="mono">${escapeHtml(worktree.folder)}</span> · ${worktreeStateHtml(worktree)}`));
  if (untracked.count) others.push(leftRowHtml(text.inRepository, untrackedFilesHtml(untracked)));
  if (packages.length) others.push(leftRowHtml(text.packages, escapeHtml(text.packagesNote)), ...packages.map(each => leftPackageRowHtml(each)));
  return overviewCardHtml(escapeHtml(text.title), note, body + (others.length ? `<div class="left-others">${others.join('')}</div>` : ''), true);
}
