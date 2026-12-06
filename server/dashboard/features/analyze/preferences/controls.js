'use strict';
// Session Observer dashboard — Analyze view, the preference profiles' controls: the selector above the prompt cards,
// which puts the profile in every prompt at once, and the editor dialog. Each change is saved as it is made.

// The prompts shown take the selected profile at once: the view is not redrawn while its menu has the focus
// (app/views.js), and Copy takes a prompt from the page
function pickAnalyzeProfile(select) {
  selectProfile(select.value);
  const sessionId = analyzeView.sessionId;
  if (sessionId && analyzeView.data) {
    for (const [card, prompt] of Object.entries(analyzeCardPrompts(sessionId, analyzeView.data))) {
      viewBox().querySelectorAll(`[data-anpre="${card}"]`).forEach(shown => { if (prompt !== null) shown.textContent = prompt; });
    }
  }
  viewNeedsDrawing = true;
}

function openProfilesDialog() {
  editingProfileId = selectedProfile()?.id || null;
  renderProfilesDialog();
  elementById('analyzePrefs').showModal();
}

const profilesDialog = () => elementById('analyzePrefs');
const profileChanged = () => { viewNeedsDrawing = true; };

// a field typed into: a name is kept only when it can be the profile's (one no other profile has)
function typeIntoProfile(input) {
  const field = input.dataset.profField;
  if (field === 'name') {
    const problem = profileNameProblem(input.value, editingProfileId);
    const error = profilesDialog().querySelector('[data-prof-error]');
    error.textContent = problem ? TEXT.preferences.nameProblems[problem] : '';
    input.setAttribute('aria-invalid', String(!!problem));
    if (problem) return;
    const profile = changeProfile(editingProfileId, { name: input.value });
    const tab = profilesDialog().querySelector(`[data-prof-pick="${CSS.escape(editingProfileId)}"]`);
    if (tab && profile) tab.textContent = profile.name;
  } else if (field === 'about') {
    changeProfile(editingProfileId, { about: input.value });
    profilesDialog().querySelector('[data-prof-count]').textContent = aboutCountText(input.value);
  }
  profileChanged();
}

// a menu or a type's box changed. One type of change at least: the last one cannot be cleared.
function changeProfileChoice(input) {
  if (input.dataset.profType) {
    const boxes = [...profilesDialog().querySelectorAll('[data-prof-type]')];
    if (!boxes.some(box => box.checked)) {
      input.checked = true;
      return;
    }
    changeProfile(editingProfileId, { types: boxes.filter(box => box.checked).map(box => box.dataset.profType) });
  } else if (input.dataset.profField === 'name') {
    // the name left as one that cannot be the profile's: back to its last
    input.value = profileById(editingProfileId)?.name ?? input.value;
    input.removeAttribute('aria-invalid');
    profilesDialog().querySelector('[data-prof-error]').textContent = '';
    return;
  } else if (input.dataset.profField) {
    changeProfile(editingProfileId, { [input.dataset.profField]: input.value });
  }
  profileChanged();
}

// Delete asks once more, on the same button
function clickInProfilesDialog(event) {
  const dialog = profilesDialog();
  const target = event.target.closest('[data-prof-close], [data-prof-pick], [data-prof-add], [data-prof-delete]');
  if (event.target === dialog || target?.hasAttribute('data-prof-close')) return dialog.close(); // the backdrop, × or Done
  if (!target) return;
  if (target.dataset.profPick) editingProfileId = target.dataset.profPick;
  else if (target.hasAttribute('data-prof-add')) editingProfileId = addProfile().id;
  else if (target.hasAttribute('data-prof-delete')) {
    const profile = profileById(editingProfileId);
    if (!profile) return;
    if (!target.dataset.confirm) {
      target.dataset.confirm = '1';
      target.textContent = TEXT.preferences.deleteConfirm(profile.name);
      return;
    }
    deleteProfile(profile.id);
    editingProfileId = null;
  }
  renderProfilesDialog();
  if (target.hasAttribute('data-prof-add')) dialog.querySelector('[data-prof-field="name"]')?.select();
  profileChanged();
}

function initAnalyzePreferenceControls() {
  viewBox().addEventListener('change', event => {
    const select = state.view === 'analyze' && event.target.closest('select[data-anprof]');
    if (select) pickAnalyzeProfile(select);
  });
  viewBox().addEventListener('click', event => {
    if (state.view === 'analyze' && event.target.closest('[data-anprof-edit]')) openProfilesDialog();
  });
  const dialog = profilesDialog();
  dialog.addEventListener('click', clickInProfilesDialog);
  dialog.addEventListener('input', event => {
    if (event.target.matches('input[data-prof-field], textarea[data-prof-field]')) typeIntoProfile(event.target);
  });
  dialog.addEventListener('change', event => {
    if (event.target.matches('[data-prof-field], [data-prof-type]')) changeProfileChoice(event.target);
  });
  dialog.addEventListener('close', profileChanged);
  // another tab changed the profiles, or which one is selected
  addEventListener('storage', event => {
    if (event.key !== SETTING_KEYS.analyzeProfiles && event.key !== SETTING_KEYS.analyzeProfile) return;
    forgetProfiles();
    viewNeedsDrawing = true;
  });
}
