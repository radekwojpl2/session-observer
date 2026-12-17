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
    if (event.target === dialog || event.target.closest('[data-close-model]')) return dialog.close(); // the backdrop or ×
    if (event.target.closest('[data-model-save]')) return void saveModelConnection();
    if (event.target.closest('[data-model-test]')) return void testModelConnection();
    if (event.target.closest('[data-model-reload]')) return void loadProviderModels();
    if (event.target.closest('[data-model-remove-key]')) {
      modelConnectionView.draft.removeKey = true;
      modelConnectionView.draft.key = '';
      return renderModelDialog();
    }
  });
  // typing changes the draft only: the dialog is drawn again on Save, Test or a new provider
  dialog.addEventListener('input', event => {
    const draft = modelConnectionView.draft, keep = MODEL_FIELDS[event.target.id];
    if (!draft || !keep) return;
    keep(draft, event.target);
    modelConnectionView.result = null;
    if (event.target.id === 'modelUrl') elementById('modelRemote').hidden = !draft.url || isLoopbackModelUrl(draft.url);
  });
  dialog.addEventListener('change', event => {
    if (event.target.id === 'modelProvider') return pickModelProvider(event.target.value);
    // a new URL or key: the models it serves
    const newUrl = event.target.id === 'modelUrl' && modelConnectionView.draft?.url !== modelConnectionView.modelsFor;
    if (newUrl || event.target.id === 'modelKey') void loadProviderModels();
  });
}
