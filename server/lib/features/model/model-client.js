// The client for a model that serves the OpenAI-compatible API (Ollama, LM Studio, a cloud provider): its list of
// models (GET <url>/models) and one answer (POST <url>/chat/completions), whole or streamed as it is written. Node's
// fetch, no dependency. The model gets no tools: only messages, and it answers with text.
'use strict';
/** @import { Answer, ChatRequest, Failure } from './model-types' */
const { list, record } = require('../../building-blocks/json-guards');

const LIST_TIMEOUT_MS = 10000;

/** @type {(response: Response) => Promise<unknown>} */
const bodyOf = response => response.json();
// the first of the choices an answer has
/** @type {(body: unknown) => Record<string, unknown>} */
const firstChoice = body => record(list(record(body).choices)[0]);

// A failed call, as the service tells it: kind is "unreachable" (no answer), "limited" (429: at its limit), "key"
// (401/403), "stopped" (the caller ended it) or "error" (any other answer).
class ModelError extends Error {
  /**
   * @param {string} kind
   * @param {string} message
   */
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

/** @type {(url: string, part: string) => string} */
const endpoint = (url, part) => String(url).replace(/\/+$/, '') + part;

/** @type {(key: string, json?: boolean) => Record<string, string>} */
function headersFor(key, json) {
  /** @type {Record<string, string>} */
  const headers = { Accept: 'application/json' };
  if (json) headers['Content-Type'] = 'application/json';
  if (key) headers.Authorization = 'Bearer ' + key;
  return headers;
}

// the error an answer that is not 2xx makes: its message, short, from the body when it has one
/** @type {(response: Response) => Promise<ModelError>} */
async function errorOf(response) {
  /** @type {unknown} */
  let detail = '';
  try {
    const text = await response.text();
    try { const { error, message } = record(JSON.parse(text)); detail = record(error).message || error || message || ''; } catch { detail = text; }
  } catch { /* no body */ }
  detail = String(detail).replace(/\s+/g, ' ').trim().slice(0, 200);
  const message = `HTTP ${response.status}${detail ? ': ' + detail : ''}`;
  if (response.status === 429) return new ModelError('limited', message);
  if (response.status === 401 || response.status === 403) return new ModelError('key', message);
  return new ModelError('error', message);
}

// A signal that aborts after timeoutMs, or when the caller's signal does: { signal, timedOut(), done() }. (Node 18 has
// no AbortSignal.any.)
/** @typedef {{ signal: AbortSignal, timedOut: () => boolean, done: () => void }} Deadline */
/** @type {(timeoutMs: number, callerSignal?: AbortSignal) => Deadline} */
function deadline(timeoutMs, callerSignal) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  const stop = () => controller.abort();
  if (callerSignal?.aborted) controller.abort();
  else callerSignal?.addEventListener('abort', stop, { once: true });
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    done: () => { clearTimeout(timer); callerSignal?.removeEventListener('abort', stop); },
  };
}

// the error a fetch that threw makes: stopped by the caller, no answer in time, or none at all
/** @type {(error: unknown, limit: Deadline, timeoutMs: number) => ModelError} */
function failureOf(error, limit, timeoutMs) {
  if (limit.timedOut()) return new ModelError('unreachable', `no answer in ${Math.round(timeoutMs / 1000)} s`);
  if (limit.signal.aborted) return new ModelError('stopped', 'stopped');
  const { cause: thrown, message } = /** @type {Error} */ (error);
  const cause = /** @type {Partial<NodeJS.ErrnoException>} */ (thrown || {});
  return new ModelError('unreachable', String(cause.code || cause.message || message));
}

// the response, once it is 2xx; read(response) reads its body before the time is up
/**
 * @template Body
 * @param {string} url
 * @param {RequestInit} init
 * @param {number} timeoutMs
 * @param {{ signal?: AbortSignal | undefined, read: (response: Response) => Promise<Body> }} options
 * @returns {Promise<Body>}
 */
async function call(url, init, timeoutMs, { signal, read }) {
  const limit = deadline(timeoutMs, signal);
  try {
    let response;
    try {
      response = await fetch(url, { ...init, signal: limit.signal, redirect: 'error' });
    } catch (error) {
      throw failureOf(error, limit, timeoutMs);
    }
    if (!response.ok) throw await errorOf(response);
    try {
      return await read(response);
    } catch (error) {
      if (error instanceof ModelError) throw error;
      if (limit.signal.aborted) throw failureOf(error, limit, timeoutMs);
      throw new ModelError('error', 'the answer is not JSON');
    }
  } finally {
    limit.done();
  }
}

// the ids of the models the provider serves, A–Z
/** @type {(url: string, key: string) => Promise<string[]>} */
async function listModels(url, key) {
  const body = await call(endpoint(url, '/models'), { headers: headersFor(key) }, LIST_TIMEOUT_MS, { read: bodyOf });
  const { data, models: named } = record(body);
  const models = Array.isArray(data) ? data : list(named);
  const ids = models.map(model => record(model).id || record(model).name).filter(id => typeof id === 'string').filter(id => id && !/embed/i.test(id)); // embedding models don't chat
  return [...new Set(ids)].sort();
}

// A model that thinks first can put its thinking in the text, between tags: only what comes after is the answer
/** @type {(text: string) => string} */
const withoutThinking = text => String(text).replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '').replace(/^[\s\S]*<\/(?:think|thinking|reasoning)>/i, '').trim();

// A model that thinks before it answers (Gemma 4, Qwen 3 in LM Studio or Ollama) spends its tokens on thinking:
// reasoning_effort "none" asks it not to. A provider whose model doesn't think may refuse the field (HTTP 400 that
// names it): the request goes again without it, and that model gets no such field from then on.
const REFUSES_EFFORT = /reasoning|effort|unrecognized|unknown (?:field|param)|not supported/i;
const withoutEffort = new Set(); // "<url> <model>"

/**
 * @template Body
 * @param {ChatRequest & { stream?: boolean, read: (response: Response) => Promise<Body> }} request
 * @returns {Promise<Body>}
 */
async function chat({ url, key, model, messages, maxTokens, timeoutMs, signal, stream = false, read }) {
  const asked = { model, messages, max_tokens: maxTokens, temperature: 0.2, stream };
  /** @type {(body: object) => Promise<Body>} */
  const send = body => call(endpoint(url, '/chat/completions'), { method: 'POST', headers: headersFor(key, true), body: JSON.stringify(body) }, timeoutMs, { signal, read });
  if (withoutEffort.has(url + ' ' + model)) return send(asked);
  try {
    return await send({ ...asked, reasoning_effort: 'none' });
  } catch (error) {
    const { kind, message } = /** @type {Failure} */ (error);
    if (kind !== 'error' || !/^HTTP 4(?:00|22)\b/.test(message) || !REFUSES_EFFORT.test(message)) throw error;
    withoutEffort.add(url + ' ' + model);
    return send(asked);
  }
}

// one answer: { text, tokens: { input, output } | null }
/** @type {(request: ChatRequest) => Promise<Answer>} */
async function complete(request) {
  const body = await chat({ ...request, read: bodyOf });
  const { content } = record(firstChoice(body).message);
  if (typeof content !== 'string') throw new ModelError('error', 'the answer has no text');
  const { usage } = record(body);
  return { text: withoutThinking(content), tokens: usage ? { input: record(usage).prompt_tokens ?? null, output: record(usage).completion_tokens ?? null } : null };
}

// What of a text being streamed can show: no thinking (a block not closed yet hides all after its start), and no
// tag cut in two at the end.
/** @type {(text: string) => string} */
const shownSoFar = text => withoutThinking(text)
  .replace(/<(?:think|thinking|reasoning)>[\s\S]*$/i, '').replace(/<\/?[a-z]{0,9}$/i, '').replace(/^\s+/, '');

// The text of a streamed answer (server-sent events: "data: {choices: [{delta: {content}}]}" lines, then
// "data: [DONE]"). onText gets the text so far each time it changes: the whole of it, as what showed can turn out to be
// thinking when its closing tag comes. Resolves with the whole text.
/** @type {(response: Response, onText: (text: string) => void) => Promise<string>} */
async function readStream(response, onText) {
  const decoder = new TextDecoder();
  let pending = '', text = '', sent = '';
  /** @type {(line: string) => void} */
  const take = line => {
    const data = line.replace(/^data:\s?/, '').trim();
    if (!line.startsWith('data:') || !data || data === '[DONE]') return;
    let part;
    try { part = record(firstChoice(JSON.parse(data)).delta).content; } catch { return; }
    if (typeof part !== 'string' || !part) return;
    text += part;
    const shown = shownSoFar(text);
    if (shown !== sent) onText(sent = shown);
  };
  for await (const chunk of /** @type {AsyncIterable<Uint8Array>} */ (/** @type {unknown} */ (response.body))) {
    pending += decoder.decode(chunk, { stream: true });
    const lines = pending.split(/\r?\n/);
    pending = lines.pop() || '';
    lines.forEach(take);
  }
  take(pending + decoder.decode());
  const whole = withoutThinking(text);
  if (whole !== sent) onText(whole);
  return whole;
}

// one answer, streamed: onText(text so far) as it is written; resolves with { text }. signal ends it.
/** @type {(request: ChatRequest, onText: (text: string) => void) => Promise<{ text: string }>} */
async function stream(request, onText) {
  const text = await chat({ ...request, stream: true, read: response => readStream(response, onText) });
  if (!text) throw new ModelError('error', 'the answer has no text'); // all of it was thinking, or nothing came
  return { text };
}

module.exports = { ModelError, listModels, complete, stream, withoutThinking };
