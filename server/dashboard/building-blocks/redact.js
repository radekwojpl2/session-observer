'use strict';
// Session Observer dashboard — secrets hidden before they are shown: API keys, tokens, private keys, passwords in
// URLs and the values of variables named like a secret (API_KEY=…, "password": …) that leak into commands, tool
// output or prompts. What a secret was stays readable (its prefix, the variable's name); its value becomes •••.
// Used where sessions are shown side by side, or copied out of the page.
const REDACTED = '•••';

// The headers that hold a secret, hidden to the end of their value: it may have spaces, commas and quotes of its own.
// The scheme (Basic, Bearer…) stays.
const SECRET_HEADER = '(?:(?:proxy-)?authorization|(?:set-)?cookie)';
const HEADER_SCHEME = '(?:(?:basic|bearer|digest|negotiate|ntlm|token|api-?key|hawk|oauth|aws4-hmac-sha256)[ \\t]+)?';
/** @type {(pattern: string) => RegExp} */
const headerPattern = pattern => new RegExp(pattern.replaceAll('HEADER', SECRET_HEADER).replaceAll('SCHEME', HEADER_SCHEME), 'gim');
// the names of a variable or field that holds a secret
const SECRET_NAME = '(?:secret|token|passw(?:or)?d|passphrase|pwd|[_-]pass(?![a-z])|api[_-]?key|access[_-]?key|account[_-]?key|private[_-]?key|credentials?)';
/** @type {(pattern: string) => RegExp} */
const namePattern = pattern => new RegExp(pattern.replaceAll('NAME', '\\b[A-Za-z0-9_.-]{0,64}' + SECRET_NAME + '[A-Za-z0-9_]{0,64}'), 'gi');

// [pattern, replacement]: each pattern finds a secret; the replacement keeps what is not secret
/** @type {[RegExp, string][]} */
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
  [/(\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s:/@"']{1,200}:)[^\s@/"']+@/gi, `$1${REDACTED}@`],       // user:password@ in a URL
  [/(\bcurl\b[^\n]{0,400}?\s(?:-u|--user)[\s=]+["']?[^\s:"']{1,100}:)[^\s"']+/gi, `$1${REDACTED}`], // curl -u user:password
  [/([?&]sig=)[^&\s"']+/gi, `$1${REDACTED}`],                                   // an Azure SAS link
  // a header in quotes: "Authorization: Basic abc" in a command (first as JSON holds it, with the quotes escaped)
  [headerPattern(String.raw`(\\+["'])(HEADER\s*:(?!\s*SCHEME•)\s*SCHEME)(?:(?!\1(?:[\s,}\])]|$))[^\r\n])+`), `$1$2${REDACTED}`],
  [headerPattern(String.raw`(["'])(HEADER\s*:(?!\s*SCHEME•)\s*SCHEME)(?:\\.|(?!\1)[^\\\r\n])+`), `$1$2${REDACTED}`],
  // its value in quotes: "Authorization": "Basic abc"
  [headerPattern(String.raw`(\bHEADER\\*["']?\s*[:=]\s*)(\\+["'])(?!SCHEME•)(SCHEME)(?:(?!\2(?:[\s,}\])]|$))[^\r\n])+`), `$1$2$3${REDACTED}`],
  [headerPattern(String.raw`(\bHEADER["']?\s*[:=]\s*)(["'])(?!SCHEME•)(SCHEME)(?:\\.|(?!\2)[^\\\r\n])+`), `$1$2$3${REDACTED}`],
  // no quotes: to the end of the line. A short word alone (authorization: required) or a cookie with no "=" is prose.
  [headerPattern(String.raw`(\b(?:proxy-)?authorization\s*:(?!\s*SCHEME•)(?!\s*[a-z]{1,15}[;,.)]?\s*$)[ \t]*SCHEME)(?![\s"'\\])(?:(?!\\[rn])[^\r\n])+`), `$1${REDACTED}`],
  [headerPattern(String.raw`(\b(?:set-)?cookie\s*:[ \t]*)(?=[^\s=;"'•]{1,200}=)(?:(?!\\[rn])[^\r\n])+`), `$1${REDACTED}`],
  // a name and its value apart: { "name": "API_KEY", "value": "abc" }, or in YAML
  [new RegExp(String.raw`(\b(?:name|key)\\*["']?\s{0,20}:\s{0,20}\\*["']?(?:[a-z0-9_.-]{0,64}${SECRET_NAME}[a-z0-9_.-]{0,64}|${SECRET_HEADER})\\*["']?[\s,]{1,40}\\*["']?value\\*["']?\s{0,20}:(?!\s*\\*["']?•)\s{0,20}\\*["']?)[^\r\n"'\\]+`, 'gi'), `$1${REDACTED}`],
  // a variable or field named like a secret, and its value: "client_secret": "a b c" whole, also with the quotes escaped
  // (JSON in a JSON string); API_KEY=abc and --password "abc" to the next space or separator; a password of digits
  [namePattern(String.raw`(NAME\\*["']?\s{0,20}(?:[:=]|\s(?=["']))\s{0,20})(\\*["'])(?!\$|\{|•|\d+\2|(?:true|false|null|undefined)\2)(?:(?!\2)[^\r\n]){4,}`), `$1$2${REDACTED}`],
  [namePattern(String.raw`(NAME\\*["']?\s{0,20}[:=]\s{0,20})(?!\$|\{|•|["'\\]|\d+\b|(?:true|false|null|undefined)\b)([^\s"',;}{)\\]{6,})`), `$1${REDACTED}`],
  [/(\b[a-z0-9_.-]{0,64}(?:passw(?:or)?d|passphrase|pwd)\\*["']?\s{0,20}[:=]\s{0,20}\\*["']?)\d{4,}(?![\w.])/gi, `$1${REDACTED}`],
];

/** @type {(text: unknown) => string} */
function redactSecrets(text) {
  let result = String(text);
  for (const [pattern, replacement] of SECRET_PATTERNS) result = result.replace(pattern, replacement);
  return result;
}

// A value with every string in it redacted. A key named like a secret has its whole value hidden, a list or an object
// too; its numbers stay, as they are counts (max_output_tokens), but for a password. Keys stay as they are.
const SECRET_KEY = new RegExp(SECRET_NAME + '|' + SECRET_HEADER + '|cookie', 'i');
const PASSWORD_KEY = /passw(?:or)?d|passphrase|^pwd$/i;
const NOT_SECRET_KEYS = new Set(['tool_use_id', 'tokens', 'token_usage', 'output_tokens', 'input_tokens', 'max_tokens']);
const REDACT_DEPTH_MAX = 200; // what is nested deeper is hidden

/** @type {(key: string) => boolean} */
const isSecretKey = key => SECRET_KEY.test(key) && !NOT_SECRET_KEYS.has(key);

/** @type {(value: unknown, depth?: number, isSecret?: boolean) => unknown} */
function redactValue(value, depth = 0, isSecret = false) {
  if (typeof value === 'string') return isSecret && value ? REDACTED : redactSecrets(value);
  if (!value || typeof value !== 'object') return value;
  if (depth > REDACT_DEPTH_MAX) return REDACTED;
  if (Array.isArray(value)) return value.map(item => redactValue(item, depth + 1, isSecret));
  /** @type {Record<string, unknown>} */
  const copy = {};
  const fields = /** @type {Record<string, unknown>} */ (value), name = fields.name ?? fields.key; // { name: 'API_KEY', value: … }
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'number' && PASSWORD_KEY.test(key)) copy[key] = REDACTED;
    else copy[key] = redactValue(item, depth + 1, isSecret || isSecretKey(key) || (key === 'value' && typeof name === 'string' && isSecretKey(name)));
  }
  return copy;
}
