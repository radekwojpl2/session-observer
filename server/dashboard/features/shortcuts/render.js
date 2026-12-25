'use strict';
// Session Observer dashboard — keyboard shortcuts: the dialog, a tab per section of SHORTCUT_SECTIONS. A section's
// groups are tiles in two columns, each a list of rows (what a key does, then its keys); its note is under them.
let shortcutSection = SHORTCUT_SECTIONS[0].id;
const SHORTCUT_ROWS_PER_TILE = 9; // a section without groups is split into tiles of about this many rows

// "Ctrl+R" → keys pressed together; "Esc Esc" → keys pressed one after the other
/** @param {string[]} keys */
const keyHtml = keys => keys.map(key => '<span class="kalt">' + key.split(' ').map(step => step.split('+').map(part => `<kbd>${escapeHtml(part)}</kbd>`).join('+')).join(' ') + '</span>')
  .join(` <span class="kor">${escapeHtml(TEXT.shortcuts.or)}</span> `);

// what a row does; the view keys name the views as the tabs do
/** @param {ShortcutRow} row */
const shortcutText = row => (row.what === 'views' ? `${TEXT.shortcuts.views}: ${visibleViews().map(view => view.label).join(', ')}` : /** @type {Record<string, string>} */ (TEXT.shortcuts)[/** @type {string} */ (row.what)]);

// the section's rows as groups ({ title, rows }), a { group } entry starting each; rows of a hidden view left out
/** @param {ShortcutSection} section */
function shortcutGroups(section) {
  /** @type {ShortcutGroup[]} */
  const groups = [];
  for (const row of section.rows) {
    if (row.group) groups.push({ title: /** @type {Record<string, string>} */ (TEXT.shortcuts)[row.group], rows: [] });
    else if (!row.view || isViewShown(row.view)) {
      if (!groups.length) groups.push({ title: '', rows: [] });
      groups[groups.length - 1].rows.push(row);
    }
  }
  // one long untitled list: split, so it fills both columns too
  if (groups.length === 1 && !groups[0].title && groups[0].rows.length > SHORTCUT_ROWS_PER_TILE) {
    const half = Math.ceil(groups[0].rows.length / 2);
    return [{ title: '', rows: groups[0].rows.slice(0, half) }, { title: '', rows: groups[0].rows.slice(half) }];
  }
  return groups;
}

/** @param {ShortcutGroup} group */
const shortcutGroupHtml = group => `<section class="kgroup">${group.title ? `<h3>${escapeHtml(group.title)}</h3>` : ''}`
  + group.rows.map(row => `<div class="krow"><span class="kwhat">${escapeHtml(shortcutText(row))}</span><span class="kkeys">${keyHtml(/** @type {string[]} */ (row.keys))}</span></div>`).join('')
  + '</section>';

/** @param {ShortcutSection} section */
function shortcutSectionHtml(section) {
  const groups = shortcutGroups(section), half = Math.ceil(groups.length / 2);
  const columns = [groups.slice(0, half), groups.slice(half)].filter(column => column.length);
  const note = /** @type {Record<string, string>} */ (TEXT.shortcuts)[section.id + 'Note'];
  const docs = section.docs ? ` <a href="${escapeHtml(section.docs)}" target="_blank" rel="noopener noreferrer">${escapeHtml(TEXT.shortcuts.fullList)} ↗</a>` : '';
  return `<div class="kcols">${columns.map(column => `<div class="kcol">${column.map(shortcutGroupHtml).join('')}</div>`).join('')}</div>`
    + (note || docs ? `<p class="knote">${escapeHtml(note || '')}${docs}</p>` : '');
}

function renderShortcutsDialog() {
  const section = SHORTCUT_SECTIONS.find(each => each.id === shortcutSection) || SHORTCUT_SECTIONS[0];
  const tabs = SHORTCUT_SECTIONS.length < 2 ? '' : `<div class="vseg ktabs" role="tablist">${SHORTCUT_SECTIONS.map(each =>
    `<button type="button" role="tab" data-shortcut-section="${each.id}" aria-selected="${each === section}" class="${each === section ? 'cur' : ''}">${escapeHtml(/** @type {Record<string, string>} */ (TEXT.shortcuts)[each.id])}</button>`).join('')}</div>`;
  elementById('shortcuts').innerHTML = `<div class="kbody"><div class="khead"><h2>${escapeHtml(TEXT.shortcuts.title)}</h2>${tabs}`
    + `<button type="button" class="kclose" data-close-shortcuts aria-label="${escapeHtml(TEXT.shortcuts.close)}" title="${escapeHtml(TEXT.shortcuts.close)} (Esc)">${iconSvg('close')}</button></div>`
    + shortcutSectionHtml(section) + '</div>';
}
