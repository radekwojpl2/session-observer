'use strict';
// Session Observer dashboard — keyboard shortcuts: the dialog, a tab per section of SHORTCUT_SECTIONS.
let shortcutSection = SHORTCUT_SECTIONS[0].id;

// "Ctrl+R" → keys pressed together; "Esc Esc" → keys pressed one after the other
const keyHtml = keys => keys.map(key => '<span class="kalt">' + key.split(' ').map(step => step.split('+').map(part => `<kbd>${escapeHtml(part)}</kbd>`).join('+')).join(' ') + '</span>')
  .join(` <span class="muted">${escapeHtml(TEXT.shortcuts.or)}</span> `);

// what a row does; the view keys name the views shown, in the order of their tabs and keys (app/views.js)
const shortcutText = row => (row.what === 'views' ? `${TEXT.shortcuts.views}: ${shownViews().map(view => view.label).join(', ')}` : TEXT.shortcuts[row.what]);

function shortcutSectionHtml(section) {
  const note = TEXT.shortcuts[section.id + 'Note'];
  const rows = section.rows.filter(row => !row.view || isViewShown(row.view)).map(row => row.group ? `<tr class="kgrp"><th colspan="2">${escapeHtml(TEXT.shortcuts[row.group])}</th></tr>` : `<tr><td class="kkeys">${keyHtml(row.keys)}</td><td>${escapeHtml(shortcutText(row))}</td></tr>`).join('');
  const docs = section.docs ? ` <a href="${escapeHtml(section.docs)}" target="_blank" rel="noopener noreferrer">${escapeHtml(TEXT.shortcuts.fullList)}</a>` : '';
  return (note || docs ? `<p class="muted knote">${escapeHtml(note || '')}${docs}</p>` : '') + `<table class="ktable"><tbody>${rows}</tbody></table>`;
}

function renderShortcutsDialog() {
  const section = SHORTCUT_SECTIONS.find(each => each.id === shortcutSection) || SHORTCUT_SECTIONS[0];
  const tabs = SHORTCUT_SECTIONS.length < 2 ? '' : `<div class="ktabs" role="tablist">${SHORTCUT_SECTIONS.map(each =>
    `<button type="button" role="tab" data-shortcut-section="${each.id}" aria-selected="${each === section}" class="${each === section ? 'cur' : ''}">${escapeHtml(TEXT.shortcuts[each.id])}</button>`).join('')}</div>`;
  elementById('shortcuts').innerHTML = `<div class="kbody"><div class="khead"><h2>${escapeHtml(TEXT.shortcuts.title)}</h2>`
    + `<button type="button" data-close-shortcuts aria-label="${escapeHtml(TEXT.shortcuts.close)}" title="${escapeHtml(TEXT.shortcuts.close)}">×</button></div>`
    + tabs + shortcutSectionHtml(section) + '</div>';
}
