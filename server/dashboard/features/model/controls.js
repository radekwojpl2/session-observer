'use strict';
// Session Observer dashboard — Settings → Model, the controls (the optional model that sums up sessions): Model… in the Settings menu opens the dialog; in it, the
// provider, the fields (kept as typed until Save), the models list, removing the key, Save and Test.
function openModelDialog() {
  const dialog = elementById('modelSettings');
  // (the last answer stays until the new one comes: Home and the tags ask it whether the model is on)
  Object.assign(modelConnectionView, { error: null, draft: null, models: null, modelsError: null, modelsFor: null, result: null });
  dialog.showModal();
  renderModelDialog();
  void loadModelConnection();
}

// what each field keeps in the draft
/** @type {Record<string, (draft: ModelDraft, input: HTMLInputElement) => void>} */
const MODEL_FIELDS = {
  modelUrl: (draft, input) => { draft.url = input.value.trim(); },
  modelId: (draft, input) => { draft.model = input.value.trim(); },
  modelKey: (draft, input) => { draft.key = input.value.trim(); },
  modelContext: (draft, input) => { draft.contextTokens = Math.round(Number(input.value)) || draft.contextTokens; },
};

function initModelControls() {
  void syncModelLanguage();
  elementById('modelOpen').onclick = () => {
    elementById('settings').open = false;
    openModelDialog();
  };
  const dialog = elementById('modelSettings');
  dialog.addEventListener('click', event => {
    if (event.target === dialog || /** @type {Element} */ (event.target).closest('[data-close-model]')) return dialog.close(); // the backdrop or ×
    if (/** @type {Element} */ (event.target).closest('[data-model-save]')) return void saveModelConnection();
    if (/** @type {Element} */ (event.target).closest('[data-model-test]')) return void testModelConnection();
    if (/** @type {Element} */ (event.target).closest('[data-model-reload]')) return void loadProviderModels();
    if (/** @type {Element} */ (event.target).closest('[data-model-remove-key]')) {
      const draft = /** @type {ModelDraft} */ (modelConnectionView.draft);
      draft.removeKey = true;
      draft.key = '';
      return renderModelDialog();
    }
  });
  // typing changes the draft only: the dialog is drawn again on Save, Test or a new provider
  dialog.addEventListener('input', event => {
    const input = /** @type {HTMLInputElement} */ (event.target);
    const draft = modelConnectionView.draft, keep = MODEL_FIELDS[input.id];
    if (!draft || !keep) return;
    keep(draft, input);
    modelConnectionView.result = null;
    if (input.id === 'modelUrl') /** @type {HTMLElement} */ (elementById('modelRemote')).hidden = !draft.url || isLoopbackModelUrl(draft.url);
  });
  dialog.addEventListener('change', event => {
    const field = /** @type {HTMLInputElement} */ (event.target);
    if (field.id === 'modelProvider') return pickModelProvider(field.value);
    // a new URL or key: the models it serves
    const newUrl = field.id === 'modelUrl' && modelConnectionView.draft?.url !== modelConnectionView.modelsFor;
    if (newUrl || field.id === 'modelKey') void loadProviderModels();
  });
}
