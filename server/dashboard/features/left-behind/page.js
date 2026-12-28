'use strict';
// Session Observer dashboard — the Left behind page: what agents left on this machine, the most urgent first. Programs
// that still run, git worktrees (first those with work that is in no other place), global packages, and scratchpad
// folders, the largest first. It only shows them.
const LEFT_ROWS_SHOWN = 8;

/** @param {LeftWorktree} worktree */
const isUnsaved = worktree => !!(worktree.changed || worktree.notPushed);

// the first rows, and a button for the rest: "and 16 more". name: the section, as kept in allLeftBehindView.opened
/**
 * @param {string} name
 * @param {string[]} rows
 */
function firstRowsHtml(name, rows) {
  const isOpen = allLeftBehindView.opened.has(name), rest = rows.length - LEFT_ROWS_SHOWN;
  if (rest <= 0) return rows.join('');
  return rows.slice(0, isOpen ? rows.length : LEFT_ROWS_SHOWN).join('')
    + `<button type="button" class="left-link" data-left-more="${name}" aria-expanded="${isOpen}">${escapeHtml(isOpen ? TEXT.leftBehind.showLess : TEXT.leftBehind.more(rest))}</button>`;
}

/** @param {string} text */
const leftNoteHtml = text => `<p class="muted stg-note">${escapeHtml(text)}</p>`;
// a section that only says there is nothing is one line
/**
 * @param {string} name
 * @param {string} title
 * @param {string} total
 * @param {string} body
 */
const leftSectionHtml = (name, title, total, body) =>
  `<section class="ucard vtile left-section${/^<div class="none">[^<]*<\/div>$/.test(body) ? ' quiet' : ''}" data-left-section="${name}"><div class="uh"><h3 class="ut">${escapeHtml(title)}</h3> <span class="un">${escapeHtml(total)}</span></div>${body}</section>`;
// what a section says until it was read, or when it could not be
/**
 * @param {string | null} error
 * @param {(error: string) => string} failed
 * @param {string} waiting
 */
const leftWaitingHtml = (error, failed, waiting) => noneHtml(error ? failed(error) : waiting);

function leftRunningSectionHtml() {
  const text = TEXT.leftBehind, { running, runningError } = allLeftBehindView;
  let body;
  if (!running) body = leftWaitingHtml(runningError, TEXT.processes.cantRead, TEXT.processes.reading);
  else if (!running.supported) body = noneHtml(TEXT.processes.unsupported);
  else if (!running.sessions.length) body = noneHtml(text.noRunning);
  else {
    body = running.sessions.map(({ session, programs }) => `<div class="left-session">${leftSessionLinkHtml(session)}${processesTableHtml(programs)}</div>`).join('')
      + leftNoteHtml(TEXT.processes.leftHelp);
  }
  return leftSectionHtml('running', text.running, running?.sessions.length ? String(leftProgramsCount()) : '', body);
}

const leftProgramsCount = () => (allLeftBehindView.running?.sessions || []).reduce((sum, each) => sum + each.count, 0);

/** @param {LeftWorktree} worktree */
const leftWorktreeRowHtml = worktree => `<div class="left-tree"><code class="mono">${escapeHtml(worktree.folder)}</code>
    <span>${worktreeStateHtml(worktree)} · ${leftSessionLinkHtml(worktree.sessions[0])}</span></div>`;

function leftWorktreesSectionHtml() {
  const text = TEXT.leftBehind, { data, error } = allLeftBehindView, worktrees = data?.worktrees || [];
  const rows = [...worktrees].sort((a, b) => Number(isUnsaved(b)) - Number(isUnsaved(a))).map(leftWorktreeRowHtml);
  const body = !data ? leftWaitingHtml(error, text.cantMeasure, text.looking) : rows.length ? firstRowsHtml('worktrees', rows) : noneHtml(text.noWorktrees);
  return leftSectionHtml('worktrees', text.worktrees, rows.length ? String(rows.length) : '', body);
}

// those left; with "Show all" also those that are probably yours, and those you keep
function leftPackagesSectionHtml() {
  const text = TEXT.leftBehind, { packages, packagesError } = allLeftBehindView, showsAll = allLeftBehindView.opened.has('packages');
  const left = (packages || []).filter(isLeftPackage), rest = (packages || []).filter(each => !isLeftPackage(each));
  const body = !packages ? leftWaitingHtml(packagesError, text.cantReadPackages, text.lookingPackages)
    : (left.map(each => leftPackageRowHtml(each, true)).join('') || noneHtml(text.noPackages))
      + (rest.length ? `<button type="button" class="left-link" data-left-more="packages" aria-expanded="${showsAll}">${escapeHtml(showsAll ? text.showLess : text.showAll(rest.length))}</button>` : '')
      + (showsAll ? rest.map(each => leftPackageRowHtml(each, true)).join('') : '')
      + (packages.length ? leftNoteHtml(text.packagesNote) : '');
  return leftSectionHtml('packages', text.packagesTitle, left.length ? String(left.length) : '', body);
}

/** @param {LeftScratchpad} options */
const leftScratchpadRowHtml = ({ session, open, last, path, files, moreFiles, bytes }) => `<div class="left-row" title="${escapeHtml(path)}"><span class="left-name">${leftSessionLinkHtml(session)}</span>
    <span class="${open ? 'left-open' : 'muted'}">${escapeHtml(open ? TEXT.leftBehind.open : TEXT.leftBehind.lastActive(formatAgo(/** @type {string} */ (last))))}</span>
    <span class="muted">${escapeHtml(filesText(files, moreFiles))}</span><span class="stg-size">${escapeHtml(bytesText(bytes, moreFiles))}</span></div>`;

/** @param {LeftScratchpad[]} scratchpads */
const leftScratchpadsSize = scratchpads => bytesText(scratchpads.reduce((sum, each) => sum + each.bytes, 0), scratchpads.some(each => each.moreFiles));

function leftScratchpadsSectionHtml() {
  const text = TEXT.leftBehind, { data, error } = allLeftBehindView, scratchpads = data?.scratchpads || [];
  const body = !data ? leftWaitingHtml(error, text.cantMeasure, text.looking)
    : scratchpads.length ? firstRowsHtml('scratchpads', scratchpads.map(leftScratchpadRowHtml)) : noneHtml(text.noScratchpads);
  return leftSectionHtml('scratchpads', text.scratchpads, scratchpads.length ? `${scratchpads.length} · ${leftScratchpadsSize(scratchpads)}` : '', body);
}

// the numbers at the top; "–": not read yet, or it could not be
function leftTilesHtml() {
  const text = TEXT.leftBehind, { running, data, packages } = allLeftBehindView, unsaved = data?.worktrees.filter(isUnsaved).length;
  return `<div class="tiles utiles">${usageTileHtml(text.running, running?.supported ? String(leftProgramsCount()) : '–')}
      ${usageTileHtml(text.worktrees, data ? String(data.worktrees.length) : '–', unsaved ? text.unsaved(unsaved) : '')}
      ${usageTileHtml(text.packages, packages ? String(packages.filter(isLeftPackage).length) : '–')}
      ${usageTileHtml(text.scratchpads, data ? leftScratchpadsSize(data.scratchpads) : '–')}</div>`;
}

function leftBehindViewHtml() {
  const text = TEXT.leftBehind, { loading, checkedAt } = allLeftBehindView;
  const checked = loading ? text.checking : checkedAt ? text.checkedAt(new Date(checkedAt).toLocaleTimeString(TIME_LOCALE, { hour: '2-digit', minute: '2-digit' })) : '';
  return `<div class="usage leftpage"><header class="vhead"><div class="vhead-main"><h2 class="vhead-title">${escapeHtml(TEXT.views['left-behind'])}</h2></div>
      <div class="vhead-tools"><span class="muted" role="status">${escapeHtml(checked)}</span><button type="button" class="stg-copy" data-left-check${loading ? ' disabled' : ''}>${escapeHtml(text.checkAgain)}</button></div>
      <div class="vhead-sub ulead">${escapeHtml(text.lead)}</div>${leftTilesHtml()}</header>
    <div class="ubody">${leftRunningSectionHtml()}${leftWorktreesSectionHtml()}${leftPackagesSectionHtml()}${leftScratchpadsSectionHtml()}</div></div>`;
}

// Storage has only a way here
const storageLeftBehindHtml = () => `<section><h3>${escapeHtml(TEXT.leftBehind.byAgents)}</h3><p class="stg-note">${escapeHtml(TEXT.leftBehind.inStorage)}</p>
    <button type="button" class="stg-copy" data-left-page>${escapeHtml(TEXT.leftBehind.openPage)}</button></section>`;
