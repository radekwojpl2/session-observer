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

// made-up example credentials in each provider's format, so the tests read real-looking input; none of them is real
const ANTHROPIC_KEY = 'sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWx';
const GITHUB_TOKEN = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';
const AWS_KEY_ID = 'AKIAABCDEFGHIJKLMNOP'; // (an example too)

test('known key and token formats keep their prefix and lose their value', () => {
  const cases = [
    [`export ANTHROPIC_API_KEY=${ANTHROPIC_KEY}`, 'export ANTHROPIC_API_KEY=•••'],
    [`key ${ANTHROPIC_KEY} here`, 'key sk-ant-api03-••• here'],
    [`gh auth login --with-token ${GITHUB_TOKEN}`, 'gh auth login --with-token ghp_•••'],
    [AWS_KEY_ID, 'AKIAABCD•••'],
    ['curl -H "Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345" x', 'curl -H "Authorization: Bearer •••" x'],
    ['git clone https://me:hunter2secret@github.com/a/b', 'git clone https://me:•••@github.com/a/b'],
    ['{"client_secret": "s3cr3t-value-123"}', '{"client_secret": "•••"}'],
    [String.raw`{"body":"{\"password\":\"hunter2secret\",\"user\":\"ann\"}"}`, String.raw`{"body":"{\"password\":\"•••\",\"user\":\"ann\"}"}`], // JSON in JSON text
    ['< set-cookie: sid=abcdef123456; Path=/; HttpOnly\n< x: 1', '< set-cookie: •••\n< x: 1'],
    ['curl -H "Cookie: sid=abcdef123456; theme=dark" x', 'curl -H "Cookie: •••" x'],
    ['{"cookie":"sid=abcdef123456","x":1}', '{"cookie":"•••","x":1}'],
    ['Authorization: abcdef123456', 'Authorization: •••'],
    ['eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.abcdefghijklmnop', 'JWT •••'],
    ['-----BEGIN RSA PRIVATE KEY-----\nMII...\n-----END RSA PRIVATE KEY-----', '-----PRIVATE KEY •••-----'],
  ];
  for (const [text, expected] of cases) assert.equal(redact(text), expected, text);
});

// Each format a secret comes in, in a command or in what it prints. FAKE… is the secret (made up): nothing of it stays.
test('a secret is hidden in every format a command takes or prints', () => {
  const formats = {
    'Basic, in curl': 'curl -H "Authorization: Basic FAKEdXNlcjpw" https://a.b',
    'Basic, in single quotes': "curl -H 'Authorization: Basic FAKEdXNlcjpw' https://a.b",
    'Basic, as curl -v prints it': '> GET / HTTP/1.1\n> Authorization: Basic FAKEdXNlcjpw\n> Accept: */*',
    'ApiKey': 'Authorization: ApiKey FAKEabc def',
    'a scheme of its own': 'Authorization: Acme FAKEabc',
    'no scheme, letters only': 'authorization: FAKEabcdefghijklmnop',
    'Digest': 'Authorization: Digest username="ann", realm="r", response="FAKE0123"',
    'Digest, quotes escaped in a shell': 'curl -H "Authorization: Digest username=\\"ann\\", response=\\"FAKE0123\\"" x',
    'AWS': 'Authorization: AWS4-HMAC-SHA256 Credential=FAKEID/20260101, SignedHeaders=host, Signature=FAKE0123',
    'Proxy': 'Proxy-Authorization: Basic FAKEdXNlcjpw',
    'a header in JSON': '{"headers":{"Authorization":"Basic FAKEdXNlcjpw","Accept":"a"}}',
    'a header in JSON in a JSON string': '{"body":"{\\"Authorization\\":\\"Basic FAKEdXNlcjpw\\",\\"Accept\\":\\"a\\"}"}',
    'a command in a JSON string': '{"command":"curl -H \\"Authorization: Basic FAKEdXNlcjpw\\" x"}',
    'a header in a Python dict': "{'Authorization': 'Basic FAKEdXNlcjpw'}",
    'curl -u': 'curl -s -u ann:FAKEpw https://a.b',
    'curl --user': 'curl --user "ann:FAKEpw" https://a.b',
    'a cookie': 'Cookie: sid=FAKE01; theme=FAKE02',
    'a cookie with a quoted value': 'Cookie: session="FAKE0123"; x=FAKE1',
    'a cookie that is set': '< Set-Cookie: sid=FAKE01; Path=/; HttpOnly',
    'a cookie in JSON, its quotes escaped': '{"cookie":"session=\\"FAKE0123\\"; x=FAKE1","a":1}',
    'a .env file': 'PORT=80\nDB_PASSWORD=FAKEpw\nDB_PASS=FAKEpw12\nexport API_KEY="FAKE key with spaces"',
    'a short password': '"password": "FAKE"',
    'a password of digits': 'password=0000FAKE\n"pin": 1, "password": 00001111'.replace('00001111', '1234567890123').replace('0000FAKE', 'FAKE0000'),
    'YAML': 'db:\n  password: FAKEpw12\n  user: ann',
    'a Kubernetes variable': '- name: DB_PASSWORD\n  value: FAKEpw12\n- name: PORT\n  value: "80"',
    'a variable as docker inspect prints it': '"Env": ["PORT=80", "DB_PASSWORD=FAKEpw12"]',
    'a name and value in JSON': '[{"name": "Authorization", "value": "Basic FAKEdXNlcjpw"}, {"name":"API_KEY","value":"FAKE01"}]',
    'a connection string': 'Server=db;User Id=ann;Password=FAKEpw12;Encrypt=true',
    'an Azure storage key': 'AccountName=a;AccountKey=FAKEabc/def+==;EndpointSuffix=x',
    'an Azure SAS link': 'https://a.blob.core.windows.net/c?sv=2024&sig=FAKEabc%3D&se=2026',
    'a database URL': 'postgres://ann:FAKEpw@db:5432/shop',
    'a token answer': '{"access_token":"FAKEabcdef","expires_in":3600,"refresh_token":"FAKEghijkl"}',
  };
  for (const [name, text] of Object.entries(formats)) {
    const shown = redact(text);
    assert.ok(!/FAKE|1234567890123/.test(shown), name + ': ' + shown);
    assert.match(shown, /•••/, name);
  }
  // and what stands beside it stays
  assert.equal(redact(formats['Basic, in curl']), 'curl -H "Authorization: Basic •••" https://a.b');
  assert.equal(redact(formats['Basic, as curl -v prints it']), '> GET / HTTP/1.1\n> Authorization: Basic •••\n> Accept: */*');
  assert.equal(redact(formats['a header in JSON']), '{"headers":{"Authorization":"Basic •••","Accept":"a"}}');
  assert.equal(redact(formats['a header in JSON in a JSON string']), '{"body":"{\\"Authorization\\":\\"Basic •••\\",\\"Accept\\":\\"a\\"}"}');
  assert.equal(redact(formats['a command in a JSON string']), '{"command":"curl -H \\"Authorization: Basic •••\\" x"}');
  assert.equal(redact(formats['a Kubernetes variable']), '- name: DB_PASSWORD\n  value: •••\n- name: PORT\n  value: "80"');
  assert.equal(redact(formats['a connection string']), 'Server=db;User Id=ann;Password=•••;Encrypt=true');
  for (const text of Object.values(formats)) assert.equal(redact(redact(text)), redact(text), 'hidden twice is hidden once: ' + text);
});

test('a value: a secret in a list, a number, a name and value pair, or nested deep is hidden; counts stay', () => {
  const hide = value => JSON.parse(vm.runInContext('JSON.stringify(redactValue(' + JSON.stringify(value) + '))', context));
  assert.deepEqual(hide({ cookies: ['sid=FAKE1'], api_token: ['FAKE2', { deep: 'FAKE3', n: 4 }], password: 12345678, credentials: { user: 'FAKE4' } }),
    { cookies: ['•••'], api_token: ['•••', { deep: '•••', n: 4 }], password: '•••', credentials: { user: '•••' } });
  assert.deepEqual(hide([{ name: 'Authorization', value: 'FAKE5' }, { key: 'DB_PASSWORD', value: 'FAKE6' }, { name: 'PORT', value: '80' }]),
    [{ name: 'Authorization', value: '•••' }, { key: 'DB_PASSWORD', value: '•••' }, { name: 'PORT', value: '80' }]);
  const counts = { tokens: { input: 5 }, max_output_tokens: 100, cache_read_input_tokens: 7, tool_use_id: 'toolu_1' };
  assert.deepEqual(hide(counts), counts);
  let deep = { password: 'FAKE7' };
  for (let level = 0; level < 40; level++) deep = { in: deep };
  assert.ok(!JSON.stringify(hide(deep)).includes('FAKE7'));
});

test('a long text takes no long time, whatever it repeats', () => {
  for (const word of ['token', 'cookie:', 'cookie: a ', 'authorization:', 'authorization: a ', 'name: token ', 'curl ', '\\"', 'a.', 'password ']) {
    const started = Date.now();
    redact(word.repeat(Math.ceil(100000 / word.length)));
    assert.ok(Date.now() - started < 1500, word + ': ' + (Date.now() - started) + ' ms');
  }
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
