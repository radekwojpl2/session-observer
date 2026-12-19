'use strict';
// Secrets hidden before Compare shows a session (server/dashboard/building-blocks/redact.js): keys and tokens in
// commands, output and prompts lose their value, and what they were stays readable.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const context = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, '../../server/dashboard/building-blocks/redact.js'), 'utf8'), context);
const redact = text => vm.runInContext(`redactSecrets(${JSON.stringify(text)})`, context);

test('known key and token formats keep their prefix and lose their value', () => {
  const cases = [
    ['export ANTHROPIC_API_KEY=sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWx', 'export ANTHROPIC_API_KEY=•••'],
    ['key sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWx here', 'key sk-ant-api03-••• here'],
    ['gh auth login --with-token ghp_abcdefghijklmnopqrstuvwxyz0123456789', 'gh auth login --with-token ghp_•••'],
    ['AKIAABCDEFGHIJKLMNOP', 'AKIAABCD•••'],
    ['curl -H "Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345" x', 'curl -H "Authorization: Bearer •••" x'],
    ['git clone https://me:hunter2secret@github.com/a/b', 'git clone https://me:•••@github.com/a/b'],
    ['{"client_secret": "s3cr3t-value-123"}', '{"client_secret": "•••"}'],
    [String.raw`{"body":"{\"password\":\"hunter2secret\",\"user\":\"ann\"}"}`, String.raw`{"body":"{\"password\":\"•••\",\"user\":\"ann\"}"}`], // JSON in JSON text
    ['< set-cookie: sid=abcdef123456; Path=/; HttpOnly\n< x: 1', '< set-cookie: •••\n< x: 1'],
    ['curl -H "Cookie: sid=abcdef123456; theme=dark" x', 'curl -H "Cookie: •••" x'],
    ['{"cookie":"sid=abcdef123456","x":1}', '{"cookie":"•••","x":1}'],
    ['Authorization: abcdef123456', 'Authorization: •••'],
    ['eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.abcdefghijklmnop', 'JWT •••'],
    ['-----BEGIN RSA PRIVATE KEY-----\nMIIEow\n-----END RSA PRIVATE KEY-----', '-----PRIVATE KEY •••-----'],
  ];
  for (const [text, expected] of cases) assert.equal(redact(text), expected, text);
});

test('what only looks like a secret stays: counts, variables, booleans, prose', () => {
  for (const text of ['"output_tokens": 123456', 'echo $API_KEY', 'TOKEN=${TOKEN}', 'password: false', 'the token budget was spent', 'cookie: string;', 'the cookie: a small file', 'authorization: required', 'session 9513375c-1234-5678-9abc-def012345678']) {
    assert.equal(redact(text), text);
  }
});

test('a value is redacted all the way down, and a field named like a secret loses its value', () => {
  const result = JSON.parse(vm.runInContext(`JSON.stringify(redactValue({ data: { tool_input: { command: 'X_TOKEN=abcdefghij run' }, env: { API_KEY: 'short' }, tool_use_id: 'toolu_1', tokens: { input: 5 } } }))`, context));
  assert.deepEqual(result, { data: { tool_input: { command: 'X_TOKEN=••• run' }, env: { API_KEY: '•••' }, tool_use_id: 'toolu_1', tokens: { input: 5 } } });
});
