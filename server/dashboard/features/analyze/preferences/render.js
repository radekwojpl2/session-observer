'use strict';
// Session Observer dashboard — Analyze view, the preference profiles on the page: the selector beside the header,
// and the editor (a dialog) that adds, renames, changes and deletes them.

// the selector: "None" and each profile, and Edit (data-anprof*)
/** @param {AnalyzeProfile | null} selected */
function analyzeProfileBarHtml(selected) {
  const options = [`<option value="">${escapeHtml(TEXT.preferences.none)}</option>`,
    ...allProfiles().map(profile => `<option value="${escapeHtml(profile.id)}"${profile === selected ? ' selected' : ''}>${escapeHtml(profile.name)}</option>`)];
  // on the band, beside the header: its hint is the tooltip
  return `<div class="anprefs" title="${escapeHtml(TEXT.preferences.hint)}"><label for="anProfile">${escapeHtml(TEXT.preferences.label)}</label>
    <span class="hsel"><select id="anProfile" data-anprof>${options.join('')}</select></span>
    <button type="button" class="vpillbtn" data-anprof-edit>${escapeHtml(TEXT.preferences.edit)}</button></div>`;
}

// the profile the editor shows: the one picked in it, else the first
/** @type {string | null} */
let editingProfileId = null;

/** @type {<Value extends string>(values: readonly Value[], current: string, label: (value: Value) => string) => string} */
const optionsHtml = (values, current, label) => values.map(value => `<option value="${escapeHtml(value)}"${value === current ? ' selected' : ''}>${escapeHtml(label(value))}</option>`).join('');

// the report languages as the dashboard's language menu names them, after the one that follows the page's
/** @param {string} current */
const reportLanguageOptionsHtml = current => optionsHtml([DASHBOARD_LANGUAGE, ...REPORT_LANGUAGES], current,
  code => (code === DASHBOARD_LANGUAGE ? TEXT.preferences.dashboardLanguage(LANGUAGE_NAMES[LANGUAGE]) : LANGUAGE_NAMES[code]));

/** @param {string} about */
const aboutCountText = about => `${about.length} / ${PROFILE_ABOUT_MAX}`;

// one profile's fields; each input names its field (data-prof-field), each type's box its type (data-prof-type)
/** @param {AnalyzeProfile} profile */
function profileFormHtml(profile) {
  const T = TEXT.preferences;
  const types = CHANGE_TYPES.map(type => `<label class="prtype"><input type="checkbox" data-prof-type="${escapeHtml(type)}"${profile.types.includes(type) ? ' checked' : ''}>${escapeHtml(T.types[type])}</label>`).join('');
  /** @type {<Field extends 'priority' | 'length' | 'layout'>(field: Field, values: readonly AnalyzeProfile[Field][], label: (value: AnalyzeProfile[Field]) => string) => string} */
  const select = (field, values, label) => `<select id="prof-${field}" data-prof-field="${field}">${optionsHtml(values, profile[field], label)}</select>`;
  return `<div class="prform">
    <label for="prof-name">${escapeHtml(T.name)}</label>
    <div><input id="prof-name" data-prof-field="name" maxlength="${PROFILE_NAME_MAX}" value="${escapeHtml(profile.name)}" autocomplete="off">
      <div class="prerr" data-prof-error role="alert"></div></div>
    <label for="prof-about">${escapeHtml(T.about)}</label>
    <div><textarea id="prof-about" data-prof-field="about" maxlength="${PROFILE_ABOUT_MAX}" rows="4">${escapeHtml(profile.about)}</textarea>
      <div class="muted prnote"><span>${escapeHtml(T.aboutHint)}</span><span class="grow"></span><span data-prof-count>${aboutCountText(profile.about)}</span></div></div>
    <label for="prof-priority">${escapeHtml(T.priority)}</label>${select('priority', PROFILE_PRIORITIES, value => T.priorities[value])}
    <span class="prlabel" id="prof-types">${escapeHtml(T.typesLabel)}</span>
    <div class="prtypes" role="group" aria-labelledby="prof-types">${types}</div>
    <label for="prof-language">${escapeHtml(T.language)}</label><select id="prof-language" data-prof-field="language">${reportLanguageOptionsHtml(profile.language)}</select>
    <label for="prof-length">${escapeHtml(T.length)}</label>${select('length', PROFILE_LENGTHS, value => T.lengths[value])}
    <label for="prof-layout">${escapeHtml(T.layout)}</label>${select('layout', PROFILE_LAYOUTS, value => T.layouts[value])}
  </div>`;
}

// the editor: a tab for each profile and Add, the profile's fields, Delete and Done
function renderProfilesDialog() {
  const T = TEXT.preferences;
  const list = allProfiles();
  const editing = profileById(editingProfileId) || list[0] || null;
  editingProfileId = editing?.id || null;
  const tabs = list.map(profile => `<button type="button" role="tab" data-prof-pick="${escapeHtml(profile.id)}" aria-selected="${profile === editing}"`
    + ` class="${profile === editing ? 'cur' : ''}">${escapeHtml(profile.name)}</button>`).join('');
  elementById('analyzePrefs').innerHTML = `<div class="kbody"><div class="khead"><h2>${escapeHtml(T.title)}</h2>`
    + `<button type="button" class="kclose" data-prof-close aria-label="${escapeHtml(T.close)}" title="${escapeHtml(T.close)} (Esc)">${iconSvg('close')}</button></div>`
    + `<p class="muted knote">${escapeHtml(T.stored)}</p>`
    + `<div class="vseg ktabs" role="tablist">${tabs}<button type="button" data-prof-add>+ ${escapeHtml(T.add)}</button></div>`
    + (editing ? profileFormHtml(editing) : `<p class="muted">${escapeHtml(T.empty)}</p>`)
    + `<div class="prfoot">${editing ? `<button type="button" class="prdelete" data-prof-delete>${escapeHtml(T.delete)}</button>` : ''}`
    + `<span class="grow"></span><button type="button" class="anprimary vbtn-primary" data-prof-close>${escapeHtml(T.done)}</button></div></div>`;
}
