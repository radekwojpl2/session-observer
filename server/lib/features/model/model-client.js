// The client for a model that serves the OpenAI-compatible API (Ollama, LM Studio, a cloud provider): its list of
// models (GET <url>/models) and one answer (POST <url>/chat/completions). Node's fetch, no dependency. The model gets
// no tools: only messages, and it answers with text.
'use strict';

const LIST_TIMEOUT_MS = 10000;

// A failed call, as the service tells it: kind is "unreachable" (no answer), "limited" (429: at its limit), "key"
// (401/403) or "error" (any other answer).
class ModelError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

const endpoint = (url, part) => String(url).replace(/\/+$/, '') + part;

function headersFor(key, json) {
  const headers = { Accept: 'application/json' };
  if (json) headers['Content-Type'] = 'application/json';
  if (key) headers.Authorization = 'Bearer ' + key;
  return headers;
}

// the error an answer that is not 2xx makes: its message, short, from the body when it has one
async function errorOf(response) {
  let detail = '';
  try {
    const text = await response.text();
    try { const body = JSON.parse(text); detail = body.error?.message || body.error || body.message || ''; } catch { detail = text; }
  } catch { /* no body */ }
  detail = String(detail).replace(/\s+/g, ' ').trim().slice(0, 200);
  const message = `HTTP ${response.status}${detail ? ': ' + detail : ''}`;
  if (response.status === 429) return new ModelError('limited', message);
  if (response.status === 401 || response.status === 403) return new ModelError('key', message);
  return new ModelError('error', message);
}

async function call(url, init, timeoutMs) {
  let response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
  } catch (error) {
    const reason = error.name === 'TimeoutError' ? `no answer in ${Math.round(timeoutMs / 1000)} s` : (error.cause?.code || error.cause?.message || error.message);
    throw new ModelError('unreachable', String(reason));
  }
  if (!response.ok) throw await errorOf(response);
  try { return await response.json(); } catch { throw new ModelError('error', 'the answer is not JSON'); }
}

// the ids of the models the provider serves, A–Z
async function listModels(url, key) {
  const body = await call(endpoint(url, '/models'), { headers: headersFor(key) }, LIST_TIMEOUT_MS);
  const models = Array.isArray(body?.data) ? body.data : Array.isArray(body?.models) ? body.models : [];
  const ids = models.map(model => model?.id || model?.name).filter(id => typeof id === 'string' && id && !/embed/i.test(id)); // embedding models don't chat
  return [...new Set(ids)].sort();
}

// A model that thinks first can put its thinking in the text, between tags: only what comes after is the answer
const withoutThinking = text => String(text).replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '').replace(/^[\s\S]*<\/(?:think|thinking|reasoning)>/i, '').trim();

// A model that thinks before it answers (Gemma 4, Qwen 3 in LM Studio or Ollama) spends its tokens on thinking:
// reasoning_effort "none" asks it not to. A provider whose model doesn't think may refuse the field (HTTP 400 that
// names it): the request goes again without it, and that model gets no such field from then on.
const REFUSES_EFFORT = /reasoning|effort|unrecognized|unknown (?:field|param)|not supported/i;
const withoutEffort = new Set(); // "<url> <model>"

async function chat({ url, key, model, messages, maxTokens, timeoutMs }) {
  const asked = { model, messages, max_tokens: maxTokens, temperature: 0.2, stream: false };
  const send = body => call(endpoint(url, '/chat/completions'), { method: 'POST', headers: headersFor(key, true), body: JSON.stringify(body) }, timeoutMs);
  if (withoutEffort.has(url + ' ' + model)) return send(asked);
  try {
    return await send({ ...asked, reasoning_effort: 'none' });
  } catch (error) {
    if (error.kind !== 'error' || !/^HTTP 4(?:00|22)\b/.test(error.message) || !REFUSES_EFFORT.test(error.message)) throw error;
    withoutEffort.add(url + ' ' + model);
    return send(asked);
  }
}

// one answer: { text, tokens: { input, output } | null }
async function complete(request) {
  const body = await chat(request);
  const content = body?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') throw new ModelError('error', 'the answer has no text');
  const usage = body.usage;
  return { text: withoutThinking(content), tokens: usage ? { input: usage.prompt_tokens ?? null, output: usage.completion_tokens ?? null } : null };
}

module.exports = { ModelError, listModels, complete, withoutThinking };
