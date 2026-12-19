// What the prompts to the model are built with (features/summaries, features/explanations): how much text fits its
// context, and session text made short.
'use strict';

const CHARS_PER_TOKEN = 3;          // an estimate on the safe side: code and paths make more tokens than prose
const MIN_INPUT_TOKENS = 300;
const REPLY_TOKENS_SPARE = 400;     // a model that thinks before it answers

// the characters of session text that fit the model's context beside the instructions and the reply (in tokens), at most
// max tokens of them
const inputChars = (contextTokens, { instructions, reply, max = Infinity }) =>
  Math.max(MIN_INPUT_TOKENS, Math.min(max, contextTokens - instructions - reply - REPLY_TOKENS_SPARE)) * CHARS_PER_TOKEN;

const flat = text => String(text ?? '').replace(/\s+/g, ' ').trim();
const shortened = (text, max) => { const line = flat(text); return line.length > max ? line.slice(0, max - 1) + '…' : line; };

// the main argument of a tool call, as the sessions list shows it
function toolArgument(input) {
  if (!input || typeof input !== 'object') return '';
  return input.description || input.command || input.file_path || input.path || input.pattern || input.url || input.query || input.skill || input.prompt || '';
}

module.exports = { REPLY_TOKENS_SPARE, inputChars, flat, shortened, toolArgument };
