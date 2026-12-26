'use strict';
// Session Observer dashboard — Settings → Model, the dialog (the optional model that sums up sessions): the provider, its URL, the model, the key and the context
// size; a warning when the URL is not on this machine; how the last request went; Save and Test.
/** @param {ModelState} answer */
function modelStatusText(answer) {
  const text = TEXT.modelSettings, status = answer.status;
  const parts = [/** @type {Record<string, string>} */ (text.status)[status.state] || status.state];
  if (status.ms != null && status.state === 'ok') parts.push(formatDuration(status.ms));
  if (status.at) parts.push(formatAgo(status.at));
  if (answer.queued) parts.push(text.queued(answer.queued));
  return parts.join(' · ') + (status.message ? ': ' + status.message : '');
}

/** @param {string} state */
const modelStatusClass = state => (state === 'ok' ? 'ok' : state === 'off' || state === 'unknown' ? '' : 'bad');

function renderModelStatus() {
  const line = elementById('modelStatus'), answer = modelConnectionView.answer;
  if (!line || !answer) return;
  line.textContent = modelStatusText(answer);
  line.className = 'mdl-status ' + modelStatusClass(answer.status.state);
}

function modelChoicesHtml() {
  const view = modelConnectionView, text = TEXT.modelSettings;
  const options = (view.models || []).map(id => `<option value="${escapeHtml(id)}"></option>`).join('');
  let note = '';
  if (view.modelsError) note = text.modelsFailed(view.modelsError);
  else if (view.models && !view.models.length) note = text.noModels;
  else if (!view.models && view.draft && customUrlUnsaved(view.draft)) note = text.saveToList;
  else if (!view.models && view.modelsFor) note = text.loadingModels;
  return {
    pick: `<datalist id="modelChoices">${options}</datalist>`
      + `<button type="button" data-model-reload title="${escapeHtml(text.reloadModels)}" aria-label="${escapeHtml(text.reloadModels)}">↻</button>`,
    note: note ? `<p class="muted stg-note mdl-wide">${escapeHtml(note)}</p>` : '', // under the field, in the form's grid
  };
}

/**
 * @param {ModelState} answer
 * @param {ModelDraft} draft
 */
function modelFormHtml(answer, draft) {
  const text = TEXT.modelSettings, off = draft.provider === 'off', remote = isRemoteDashboard(), busy = !!modelConnectionView.busy;
  const providers = Object.keys(answer.providers).map(id => `<option value="${id}"${id === draft.provider ? ' selected' : ''}>${escapeHtml(/** @type {Record<string, string>} */ (text.providers)[id] || id)}</option>`).join('');
  const choices = off ? { pick: '', note: '' } : modelChoicesHtml(); // off: no fields
  const keyNote = answer.hasKey && !draft.removeKey ? `<p class="muted stg-note mdl-wide">${escapeHtml(text.keySaved)} <button type="button" data-model-remove-key>${escapeHtml(text.removeKey)}</button></p>` : '';
  const fields = off ? '' : `
      <label for="modelUrl">${escapeHtml(text.url)}</label><input id="modelUrl" type="url" spellcheck="false" value="${escapeHtml(draft.url)}" ${draft.provider === 'custom' ? '' : 'readonly'}>
      <p class="mdl-warn mdl-wide" id="modelRemote"${draft.url && !isLoopbackModelUrl(draft.url) ? '' : ' hidden'}>${escapeHtml(text.remoteWarning)}</p>
      <label for="modelId">${escapeHtml(text.model)}</label><span class="mdl-pick"><input id="modelId" list="modelChoices" spellcheck="false" autocomplete="off" placeholder="${escapeHtml(text.pickModel)}" value="${escapeHtml(draft.model)}">${choices.pick}</span>${choices.note}
      <label for="modelKey">${escapeHtml(text.key)}</label><input id="modelKey" type="password" autocomplete="off" placeholder="${escapeHtml(answer.hasKey && !draft.removeKey ? text.keyKept : text.keyPh)}" value="${escapeHtml(draft.key)}">
      ${keyNote}
      <label for="modelContext">${escapeHtml(text.context)}</label><input id="modelContext" type="number" min="${answer.contextLimits.min}" max="${answer.contextLimits.max}" step="1024" value="${escapeHtml(draft.contextTokens)}">
      <p class="muted stg-note mdl-wide">${escapeHtml(text.contextNote)}</p>`;
  const result = modelConnectionView.result ? `<p class="stg-result ${modelConnectionView.result.ok ? 'ok' : 'bad'}" role="status">${escapeHtml(modelConnectionView.result.text)}</p>` : '';
  const working = modelConnectionView.busy === 'test' ? text.testing : modelConnectionView.busy === 'save' ? text.saving : '';
  return `<p class="stg-note">${escapeHtml(text.intro)}</p>
    ${remote ? `<p class="mdl-warn">${escapeHtml(text.onlyHere)}</p>` : ''}
    <fieldset class="mdl-form"${remote ? ' disabled' : ''}>
      <label for="modelProvider">${escapeHtml(text.provider)}</label><select id="modelProvider">${providers}</select>
      ${fields}
    </fieldset>
    <div class="mdl-foot"><button type="button" data-model-save${remote || busy ? ' disabled' : ''}>${escapeHtml(text.save)}</button>
      <button type="button" data-model-test${remote || busy || off ? ' disabled' : ''}>${escapeHtml(text.test)}</button>
      <span class="muted">${escapeHtml(working)}</span></div>
    ${result}
    <section><h3>${escapeHtml(text.statusTitle)}</h3><p class="mdl-status" id="modelStatus"></p></section>
    ${tagSettingsHtml()}`; // features/tags
}

function renderModelDialog() {
  const dialog = elementById('modelSettings');
  if (!dialog.open) return;
  const text = TEXT.modelSettings, view = modelConnectionView;
  const head = `<div class="khead"><h2>${escapeHtml(text.title)}</h2><button type="button" class="kclose" data-close-model aria-label="${escapeHtml(text.close)}" title="${escapeHtml(text.close)} (Esc)">${iconSvg('close')}</button></div>`;
  const body = view.answer && view.draft ? modelFormHtml(view.answer, view.draft)
    : `<p class="muted">${escapeHtml(view.error ? text.cantLoad(view.error) : text.loading)}</p>`;
  const focused = document.activeElement?.id;
  dialog.innerHTML = `<div class="kbody stg">${head}${body}</div>`;
  if (focused && dialog.querySelector('#' + CSS.escape(focused))) /** @type {HTMLElement} */ (dialog.querySelector('#' + CSS.escape(focused))).focus();
  renderModelStatus();
}
