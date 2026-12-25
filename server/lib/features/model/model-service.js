// Model service: the optional model the dashboard asks for summaries of what each session does (features/summaries)
// and for explanations of a part of one (features/explanations).
// It is off until Settings → Model turns it on. It keeps the settings (the key never
// goes back to the page), sends one request at a time, from a queue, and keeps how the last one went: open pages
// hear of each change.
'use strict';
/** @import { Answer, AskOptions, Connection, Failure, Job, ListedModels, Message, ModelSettings, ModelState, ModelStatus, SettingsListener, StreamOptions, TestResult } from './model-types' */
const { broadcast } = require('../web/live-messages');
const { isRecord, record } = require('../../building-blocks/json-guards');
const repository = require('./model-repository');
const client = require('./model-client');

// the providers Settings offers, and the address each serves the OpenAI-compatible API at
/** @type {Record<string, { url: string }>} */
const PROVIDERS = {
  off: { url: '' },
  ollama: { url: 'http://localhost:11434/v1' },
  lmstudio: { url: 'http://localhost:1234/v1' },
  custom: { url: '' },
};
const CONTEXT_TOKENS = { min: 1024, max: 1000000, default: 4096 }; // the model's context window, as Settings states it
const MAX_MODEL_ID = 200;
const MAX_KEY = 1000;
const JOB_TIMEOUT_MS = 180000; // a small model on the CPU reads a long input slowly
const TEST_TIMEOUT_MS = 60000;

const DEFAULT_LANGUAGE = 'en'; // the dashboard's language when the settings were saved: the language of the summaries
const OFF = { provider: 'off', url: '', model: '', key: '', contextTokens: CONTEXT_TOKENS.default, language: DEFAULT_LANGUAGE };
/**
 * @param {unknown} code
 * @returns {code is string}
 */
const isLanguage = code => typeof code === 'string' && /^[a-z]{2}$/.test(code);
/**
 * @param {unknown} id
 * @returns {id is string}
 */
const isProvider = id => typeof id === 'string' && Object.hasOwn(PROVIDERS, id);
/**
 * @param {unknown} tokens
 * @returns {tokens is number}
 */
const isContextSize = tokens => typeof tokens === 'number' && Number.isInteger(tokens) && tokens >= CONTEXT_TOKENS.min && tokens <= CONTEXT_TOKENS.max;
// the settings that change where the requests go, and how
/** @type {(keyof ModelSettings)[]} */
const CONNECTION_FIELDS = ['provider', 'url', 'model', 'key', 'contextTokens'];

/** @type {ModelSettings | null} */
let settings = null; // read from disk once
/** @type {ModelStatus} */
let status = { state: 'unknown', message: '', at: null, ms: null }; // how the last request went (none yet)
/** @type {Job[]} */
const queue = []; // the requests that wait: { key, run, promise, resolve, reject, first? }, those marked first ahead of the rest
/** @type {string | null} */
let running = null; // the key of the request that runs
/** @type {SettingsListener[]} */
const listeners = []; // called after each change of the settings
/** @type {(() => void)[]} */
const answerListeners = []; // called after each request the model answered

/** @type {() => ModelSettings} */
function currentSettings() {
  if (!settings) settings = normalized(repository.loadSettings() || { ...OFF });
  return settings;
}

// a settings object as it is kept: every field there and of its kind
/** @type {(saved: Record<string, unknown>) => ModelSettings} */
function normalized(saved) {
  const provider = isProvider(saved.provider) ? saved.provider : 'off';
  const contextTokens = isContextSize(saved.contextTokens) ? saved.contextTokens : CONTEXT_TOKENS.default;
  return {
    provider,
    url: typeof saved.url === 'string' ? saved.url : PROVIDERS[provider].url,
    model: typeof saved.model === 'string' ? saved.model : '',
    key: typeof saved.key === 'string' ? saved.key : '',
    contextTokens,
    language: isLanguage(saved.language) ? saved.language : DEFAULT_LANGUAGE,
  };
}

const isOn = () => { const now = currentSettings(); return now.provider !== 'off' && !!now.url && !!now.model; };

// whether the address is on this machine: session text sent anywhere else leaves it
/** @type {(url: string) => boolean} */
function isLoopbackUrl(url) {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return host === 'localhost' || host === '::1' || /^127(?:\.\d{1,3}){3}$/.test(host);
  } catch {
    return false;
  }
}

// an address the server may call: http or https, nothing else; '' when it is not one
/** @type {(text: unknown) => string} */
function checkedUrl(text) {
  try {
    const url = new URL(String(text).trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    if (url.username || url.password) return '';
    url.hash = ''; url.search = '';
    return url.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

/** @type {(url: string) => string} */
const originOf = url => { try { return new URL(url).origin; } catch { return ''; } };

// what the page gets: the settings without the key, and how the last request went
/** @type {() => ModelState} */
function publicState() {
  const now = currentSettings();
  return {
    provider: now.provider, url: now.url, model: now.model, hasKey: !!now.key, contextTokens: now.contextTokens, language: now.language,
    on: isOn(), local: !now.url || isLoopbackUrl(now.url),
    providers: Object.fromEntries(Object.entries(PROVIDERS).map(([id, provider]) => [id, provider.url])),
    contextLimits: { min: CONTEXT_TOKENS.min, max: CONTEXT_TOKENS.max },
    status: isOn() ? status : { state: 'off', message: '', at: null, ms: null }, // a model turned off keeps no status
    queued: queue.length + (running ? 1 : 0),
  };
}

const announce = () => broadcast('model', publicState());

/** @type {(state: string, message: string, ms?: number | null) => void} */
function setStatus(state, message, ms = null) {
  status = { state, message: String(message || '').slice(0, 300), at: new Date().toISOString(), ms };
  announce();
}

// The settings the page sends → { state } or { error }. A key comes only when it changes: none keeps the saved one,
// removeKey drops it. A new address drops the saved key too (it was for another provider), unless a key comes with it.
/** @type {(body: unknown) => { state: ModelState, error?: undefined } | { error: string }} */
function updateSettings(body) {
  if (!isRecord(body)) return { error: 'the body is the settings, as JSON' };
  const before = currentSettings();
  const provider = body.provider ?? before.provider;
  if (!isProvider(provider)) return { error: `provider: one of ${Object.keys(PROVIDERS).join(', ')}` };
  let url = '';
  if (provider !== 'off') {
    const asked = body.url ?? (provider === before.provider ? before.url : PROVIDERS[provider].url);
    url = checkedUrl(asked || PROVIDERS[provider].url);
    if (!url) return { error: 'url: an http or https address, with no user or password in it' };
  }
  const model = body.model ?? before.model;
  if (typeof model !== 'string' || model.length > MAX_MODEL_ID) return { error: `model: its id, at most ${MAX_MODEL_ID} characters` };
  const contextTokens = body.contextTokens ?? before.contextTokens;
  if (!isContextSize(contextTokens)) {
    return { error: `contextTokens: a whole number from ${CONTEXT_TOKENS.min} to ${CONTEXT_TOKENS.max}` };
  }
  const language = body.language ?? before.language;
  if (!isLanguage(language)) return { error: 'language: a two-letter language code, as en or pl' };
  let key = originOf(url) === originOf(before.url) ? before.key : '';
  if (body.removeKey === true) key = '';
  if (body.key !== undefined && body.key !== '') {
    if (typeof body.key !== 'string' || body.key.length > MAX_KEY || /\s/.test(body.key)) return { error: 'key: the API key, one word' };
    key = body.key;
  }
  /** @type {ModelSettings} */
  const next = { provider, url, model: model.trim(), key, contextTokens, language };
  const connectionChanged = CONNECTION_FIELDS.some(field => next[field] !== before[field]);
  settings = next;
  repository.saveSettings(next);
  if (!isOn()) queue.splice(0).forEach(job => job.reject(new client.ModelError('off', 'the model is off')));
  if (connectionChanged) status = { state: 'unknown', message: '', at: null, ms: null }; // a new language keeps the status
  announce();
  for (const listener of listeners) listener(next, before);
  return { state: publicState() };
}

// The models a provider serves. The address is never one the request gives: Ollama's and LM Studio's own, or the
// custom URL once it is saved (an endpoint that fetched any address it is sent would let a request make the server
// call any host). The key is the one the page sends, or the saved one for the saved address.
/** @type {(body: unknown) => Promise<ListedModels & { error?: undefined } | { error: string }>} */
async function modelsAt(body) {
  const { provider, key: sentKey } = record(body);
  if (!isProvider(provider) || provider === 'off') return { error: `provider: one of ${Object.keys(PROVIDERS).filter(id => id !== 'off').join(', ')}` };
  const saved = currentSettings();
  const url = provider === 'custom' ? (saved.provider === 'custom' ? saved.url : '') : PROVIDERS[provider].url;
  if (!url) return { failed: { kind: 'unsaved', message: 'save the custom URL first' } };
  const key = typeof sentKey === 'string' && sentKey ? sentKey : (originOf(url) === originOf(saved.url) ? saved.key : '');
  try {
    return { models: await client.listModels(url, key) };
  } catch (error) {
    const { kind, message } = /** @type {Failure} */ (error);
    return { failed: { kind: kind || 'error', message } };
  }
}

// ---------- the queue: one request at a time ----------

async function drain() {
  if (running) return;
  for (let job = queue.shift(); job; job = queue.shift()) {
    running = job.key;
    try { job.resolve(await job.run()); } catch (error) { job.reject(error); }
  }
  running = null;
  announce(); // the queue is empty: open pages show no request waiting
}

// Runs run() when the requests before it are done; resolves with what it returns. A key that already waits is not
// queued again: the call shares the waiting one's result. first: before the others that wait (someone waits for it).
/**
 * @template Result
 * @param {string} key
 * @param {() => Promise<Result>} run
 * @param {{ first?: boolean }} [options]
 * @returns {Promise<Result>}
 */
function enqueue(key, run, { first = false } = {}) {
  const waiting = queue.find(job => job.key === key);
  if (waiting) return /** @type {Promise<Result>} */ (waiting.promise);
  const job = /** @type {Job} */ ({ key, run });
  const promise = /** @type {Promise<Result>} */ (new Promise((resolve, reject) => { job.resolve = /** @type {Job['resolve']} */ (resolve); job.reject = reject; }));
  job.promise = promise;
  if (first) queue.splice(queue.findLastIndex(other => other.first) + 1, 0, Object.assign(job, { first }));
  else queue.push(job);
  void drain();
  return promise;
}

/** @type {(key: string) => boolean} */
const isWaiting = key => running === key || queue.some(job => job.key === key);
// whether a request waits in the queue (not the one that runs): one queued now reads what happened since that one started
/** @type {(key: string) => boolean} */
const isQueued = key => queue.some(job => job.key === key);

// A request to the model, sent by send(connection) in the queue. Keeps how it went; throws a ModelError when the model
// is off or the request fails. One the person stopped is no failure of the model.
/** @type {<Result>(send: (connection: Connection) => Promise<Result>) => Promise<Result>} */
async function answered(send) {
  if (!isOn()) throw new client.ModelError('off', 'the model is off');
  const now = currentSettings();
  const started = Date.now();
  try {
    const answer = await send({ url: now.url, key: now.key, model: now.model });
    setStatus('ok', '', Date.now() - started);
    for (const listener of answerListeners) listener();
    return answer;
  } catch (error) {
    const { kind, message } = /** @type {Failure} */ (error);
    if (kind !== 'stopped') setStatus(kind || 'error', message, Date.now() - started);
    throw error;
  }
}

// one answer, for a request that runs in the queue: { text, tokens }
/** @type {(messages: Message[], options?: AskOptions) => Promise<Answer>} */
const ask = (messages, { maxTokens, timeoutMs = JOB_TIMEOUT_MS } = {}) =>
  answered(connection => client.complete({ ...connection, messages, maxTokens, timeoutMs }));

// one answer, streamed, for a request that runs in the queue: onText(text so far) as it is written; resolves with
// { text }. signal ends it.
/** @type {(messages: Message[], options: StreamOptions) => Promise<{ text: string }>} */
const askStreamed = (messages, { maxTokens, timeoutMs = JOB_TIMEOUT_MS, signal, onText }) =>
  answered(connection => client.stream({ ...connection, messages, maxTokens, timeoutMs, signal }, onText));

// Settings' Test button: a short question, in the queue → { ok, reply, ms } or { ok: false, kind, message }
/** @type {() => Promise<TestResult>} */
async function testModel() {
  if (!isOn()) return { ok: false, kind: 'off', message: 'pick a provider and a model, and save them' };
  /** @type {Message[]} */
  const messages = [
    { role: 'system', content: 'You check that a connection works. Answer with the one word OK.' },
    { role: 'user', content: 'Are you there?' },
  ];
  const started = Date.now();
  try {
    const answer = await enqueue('test', () => ask(messages, { maxTokens: 400, timeoutMs: TEST_TIMEOUT_MS }));
    return { ok: true, reply: answer.text.slice(0, 200), ms: Date.now() - started };
  } catch (error) {
    const { kind, message } = /** @type {Failure} */ (error);
    return { ok: false, kind: kind || 'error', message };
  }
}

// listener(settings, before) runs after each change of the settings (features/summaries: the model was turned on)
/** @type {(listener: SettingsListener) => void} */
const onSettingsChange = listener => { listeners.push(listener); };

// listener() runs after each request the model answered, so it works now (features/tags: the sessions it gave no tags)
/** @type {(listener: () => void) => void} */
const onAnswer = listener => { answerListeners.push(listener); };

module.exports = {
  PROVIDERS, CONTEXT_TOKENS,
  publicState, updateSettings, modelsAt, testModel, isOn, isLoopbackUrl, enqueue, isWaiting, isQueued, ask, askStreamed, onSettingsChange, onAnswer,
  contextTokens: () => currentSettings().contextTokens, modelId: () => currentSettings().model, language: () => currentSettings().language,
};
