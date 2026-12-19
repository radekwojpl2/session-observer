'use strict';
// Session Observer dashboard — secrets hidden before they are shown: API keys, tokens, private keys, passwords in
// URLs and the values of variables named like a secret (API_KEY=…, "password": …) that leak into commands, tool
// output or prompts. What a secret was stays readable (its prefix, the variable's name); its value becomes •••.
// Used where sessions are shown side by side, or copied out of the page.
const REDACTED = '•••';

// [pattern, replacement]: each pattern finds a secret; the replacement keeps what is not secret
const SECRET_PATTERNS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, `-----PRIVATE KEY ${REDACTED}-----`],
  [/\b(sk-ant-[a-z0-9]{2,8}-)[A-Za-z0-9_-]{16,}/g, `$1${REDACTED}`],               // Anthropic
  [/\b(sk-(?:proj-|svcacct-)?)[A-Za-z0-9_-]{20,}/g, `$1${REDACTED}`],             // OpenAI and the like
  [/\b(gh[pousr]_)[A-Za-z0-9]{20,}/g, `$1${REDACTED}`],                           // GitHub tokens
  [/\b(github_pat_)[A-Za-z0-9_]{20,}/g, `$1${REDACTED}`],
  [/\b(glpat-)[A-Za-z0-9_-]{16,}/g, `$1${REDACTED}`],                             // GitLab
  [/\b((?:AKIA|ASIA)[0-9A-Z]{4})[0-9A-Z]{12}\b/g, `$1${REDACTED}`],               // AWS access key ids
  [/\b(xox[abprs]-)[A-Za-z0-9-]{10,}/g, `$1${REDACTED}`],                         // Slack
  [/\b(AIza)[A-Za-z0-9_-]{30,}/g, `$1${REDACTED}`],                               // Google
  [/\b(npm_)[A-Za-z0-9]{30,}/g, `$1${REDACTED}`],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, `JWT ${REDACTED}`],
  [/\b((?:Bearer|Basic|token)\s+)[A-Za-z0-9._~+/=-]{16,}/gi, `$1${REDACTED}`],    // Authorization headers
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@"']+:)[^\s@/"']+@/gi, `$1${REDACTED}@`],       // user:password@ in a URL
  // a cookie or authorization header, to the end of its line or string; a word alone (prose, a type) is none
  [/(\b(?:set-cookie|cookie)\\*["']?\s*:\s*\\*["']?)(?!•)[^\s"'\\=;]+=[^\r\n"'\\]+/gi, `$1${REDACTED}`],
  [/(\b(?:proxy-)?authorization\\*["']?\s*:\s*\\*["']?)(?!•)(?=[^\s"'\\]*\d)[^\s"'\\]{8,}/gi, `$1${REDACTED}`],
  // a variable or field named like a secret, and its value: API_KEY=abc, "client_secret": "abc", --password abc (also
  // in JSON inside a JSON string, where the quotes are escaped)
  [/(\b[A-Za-z0-9_.-]*(?:secret|token|passw(?:or)?d|pwd|api[_-]?key|access[_-]?key|private[_-]?key|credentials?)[A-Za-z0-9_]*\\*["']?\s*(?:[:=]|\s(?=["']))\s*\\*["']?)(?!\$|\{|•|\d+\b|(?:true|false|null|undefined)\b)([^\s"',;}{)\\]{6,})/gi, `$1${REDACTED}`],
];

function redactSecrets(text) {
  let result = String(text);
  for (const [pattern, replacement] of SECRET_PATTERNS) result = result.replace(pattern, replacement);
  return result;
}

// a value with every string in it redacted (keys stay as they are, but a key named like a secret has its value hidden)
const SECRET_KEY = /secret|token|passw(?:or)?d|^pwd$|api[_-]?key|access[_-]?key|private[_-]?key|credentials?|authorization|cookie/i;
const NOT_SECRET_KEYS = new Set(['tool_use_id', 'tokens', 'token_usage', 'output_tokens', 'input_tokens', 'max_tokens']);

function redactValue(value, depth = 0) {
  if (typeof value === 'string') return redactSecrets(value);
  if (!value || typeof value !== 'object' || depth > 12) return value;
  if (Array.isArray(value)) return value.map(item => redactValue(item, depth + 1));
  const copy = {};
  for (const [key, item] of Object.entries(value)) {
    copy[key] = typeof item === 'string' && item && SECRET_KEY.test(key) && !NOT_SECRET_KEYS.has(key) ? REDACTED : redactValue(item, depth + 1);
  }
  return copy;
}
