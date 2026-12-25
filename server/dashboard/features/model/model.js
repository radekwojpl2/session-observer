'use strict';
// Session Observer dashboard — Settings → Model, its data: the optional model that sums up sessions (features/summaries).
// The connection the server keeps (GET /api/model: the settings, never the key), the form's values before they are
// saved, the models a provider serves, and saving and testing them (PUT /api/model, POST /api/model/models,
// POST /api/model/test). The summaries are in the dashboard's language: saving sends it.
/** @type {ModelConnectionView} */
const modelConnectionView = {
  answer: null, error: null,     // GET /api/model
  draft: null,                   // the form: { provider, url, model, key, removeKey, contextTokens }
  models: null, modelsError: null, modelsFor: null, // the models the draft's URL serves, and that URL
  busy: null,                    // 'save' | 'test' while one runs
  result: null,                  // { ok, text } of the last save or test
};

const isModelOn = () => !!modelConnectionView.answer?.on;

const MODEL_LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
// whether the address is on this machine (the server checks again): session text sent anywhere else leaves it
/** @param {string} url */
function isLoopbackModelUrl(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return MODEL_LOOPBACK_HOSTS.has(host) || /^127(?:\.\d{1,3}){3}$/.test(host);
  } catch { return false; }
}

// the server's model state, from any answer: tags show only while the model is on (features/tags), so turning it on or
// off draws them again, whichever answer comes first (the save's own, or the server's message); Details too, for its
// Explain buttons (features/explanations)
/** @param {ModelState} answer */
function setModelAnswer(answer) {
  const wasOn = !!modelConnectionView.answer?.on;
  modelConnectionView.answer = answer;
  if (wasOn === !!answer.on) return;
  tagsShownChanged();
  scheduleRender('detail');
}

/** @param {ModelState} answer */
const draftFromAnswer = answer => ({ provider: answer.provider, url: answer.url, model: answer.model, key: '', removeKey: false, contextTokens: answer.contextTokens });

/** @param {string} path @param {unknown} [body] */
async function modelRequest(path, method = 'GET', body) {
  const response = await fetch(path, body === undefined ? { method } : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const answer = await response.json();
  if (!response.ok) throw new Error(String(/** @type {{ error?: string }} */ (answer).error || response.status));
  return answer;
}

async function loadModelConnection() {
  try {
    const answer = /** @type {ModelState} */ (await modelRequest('/api/model'));
    setModelAnswer(answer);
    modelConnectionView.error = null;
    modelConnectionView.draft = draftFromAnswer(answer);
  } catch (error) {
    modelConnectionView.error = /** @type {Error} */ (error).message;
  }
  renderModelDialog();
  if (modelConnectionView.draft?.provider !== 'off') void loadProviderModels();
}

// the models the draft's provider serves (with the key typed, or the saved one). A custom URL is listed once it is
// saved: the server calls only its providers' own addresses and the saved one.
/** @param {ModelDraft} draft */
const customUrlUnsaved = draft => draft.provider === 'custom' && (modelConnectionView.answer?.provider !== 'custom' || draft.url !== modelConnectionView.answer.url);

async function loadProviderModels() {
  const draft = modelConnectionView.draft;
  if (!draft || draft.provider === 'off' || !draft.url) return;
  const url = draft.url;
  modelConnectionView.modelsFor = url;
  modelConnectionView.models = null;
  modelConnectionView.modelsError = null;
  if (customUrlUnsaved(draft)) return renderModelDialog(); // the dialog asks for Save
  renderModelDialog();
  try {
    const answer = /** @type {{ models: string[], failed?: undefined } | { failed: { message: string }, models?: undefined }} */ (
      await modelRequest('/api/model/models', 'POST', { provider: draft.provider, key: draft.key || undefined }));
    if (modelConnectionView.modelsFor !== url) return; // the URL changed meanwhile
    if (answer.failed) modelConnectionView.modelsError = answer.failed.message;
    else modelConnectionView.models = answer.models;
    // one model, or none picked yet: the first one
    if (answer.models?.length && !draft.model) draft.model = answer.models[0];
  } catch (error) {
    modelConnectionView.modelsError = /** @type {Error} */ (error).message;
  }
  renderModelDialog();
}

// a new provider: its URL (a custom one keeps the URL typed), and its models
/** @param {string} provider */
function pickModelProvider(provider) {
  const draft = /** @type {ModelDraft} */ (modelConnectionView.draft), answer = /** @type {ModelState} */ (modelConnectionView.answer);
  const providers = /** @type {Record<string, string>} */ (answer.providers);
  const known = Object.values(providers).filter(Boolean);
  draft.provider = provider;
  if (provider !== 'custom') draft.url = providers[provider] || '';
  else if (known.includes(draft.url)) draft.url = '';
  draft.model = provider === answer.provider ? answer.model : '';
  modelConnectionView.result = null;
  modelConnectionView.models = null;
  modelConnectionView.modelsError = null;
  renderModelDialog();
  void loadProviderModels();
}

/** @param {ModelDraft} draft */
const settingsOfDraft = draft => ({
  provider: draft.provider, url: draft.provider === 'off' ? undefined : draft.url, model: draft.model,
  contextTokens: draft.contextTokens, language: LANGUAGE, ...(draft.key ? { key: draft.key } : {}), ...(draft.removeKey ? { removeKey: true } : {}),
});

async function saveModelConnection() {
  modelConnectionView.busy = 'save';
  renderModelDialog();
  try {
    const answer = /** @type {ModelState} */ (await modelRequest('/api/model', 'PUT', settingsOfDraft(/** @type {ModelDraft} */ (modelConnectionView.draft))));
    setModelAnswer(answer);
    modelConnectionView.draft = draftFromAnswer(answer);
    modelConnectionView.result = { ok: true, text: TEXT.modelSettings.saved };
    if (modelConnectionView.draft.provider === 'custom') void loadProviderModels(); // a custom URL is listed once saved
    return true;
  } catch (error) {
    modelConnectionView.result = { ok: false, text: TEXT.modelSettings.saveFailed(/** @type {Error} */ (error).message) };
    return false;
  } finally {
    modelConnectionView.busy = null;
    renderModelDialog();
  }
}

// Test saves the form first: it asks the saved model
async function testModelConnection() {
  if (!(await saveModelConnection())) return;
  modelConnectionView.busy = 'test';
  modelConnectionView.result = null;
  renderModelDialog();
  try {
    const answer = /** @type {ModelTestResult} */ (await modelRequest('/api/model/test', 'POST', {}));
    modelConnectionView.result = answer.ok
      ? { ok: true, text: TEXT.modelSettings.testOk(answer.reply, formatDuration(answer.ms)) }
      : { ok: false, text: TEXT.modelSettings.testFailed(answer.message) };
  } catch (error) {
    modelConnectionView.result = { ok: false, text: TEXT.modelSettings.testFailed(/** @type {Error} */ (error).message) };
  }
  modelConnectionView.busy = null;
  renderModelDialog();
}

// The summaries are in the language the dashboard on this machine shows: a page opened in another language (Settings →
// Language reloads it) tells the server, when the model is on
async function syncModelLanguage() {
  try {
    const answer = /** @type {ModelState} */ (await modelRequest('/api/model'));
    if (!modelConnectionView.answer) takeModelState(answer); // whether the model is on: tags show only then (features/tags)
    if (isRemoteDashboard()) return;
    if (answer.on && answer.language !== LANGUAGE) await modelRequest('/api/model', 'PUT', { language: LANGUAGE });
  } catch { /* an older server, or none: the summaries keep their language */ }
}

// the server's message: how the last request went, and the settings another page saved
/** @param {ModelState} answer */
function takeModelState(answer) {
  const saved = modelConnectionView.answer;
  setModelAnswer(answer);
  if (!modelConnectionView.draft || !saved) return;
  const changedElsewhere = /** @type {const} */ (['provider', 'url', 'model', 'contextTokens']).some(field => saved[field] !== answer[field]);
  if (changedElsewhere && !modelConnectionView.busy) modelConnectionView.draft = draftFromAnswer(answer);
  if (changedElsewhere) renderModelDialog();
  else renderModelStatus();
}
