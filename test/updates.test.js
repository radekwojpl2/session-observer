// The dev channel on the server (#198): the order of versions, and GET /api/update, which tells a dashboard on the
// dev channel that a newer dev build is out. A local server stands in for GitHub's list of the releases.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { freePort, waitFor, stopProcess } = require('./helpers');
const { compareVersions, isPrerelease } = require('../server/lib/building-blocks/versions');

const ROOT = path.join(__dirname, '..');
const SERVER = path.join(ROOT, 'server', 'server.js');
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8')).version;

test('versions sort in semver order: a dev build before its release, its numbers as numbers', () => {
  const sorted = ['0.31.0', '0.31.0-dev.12', '0.30.0', '0.31.0-dev.3', '0.31.0-dev', '1.0.0', '0.31.1-dev.1', '0.9.0'];
  assert.deepEqual(sorted.sort(compareVersions), ['0.9.0', '0.30.0', '0.31.0-dev', '0.31.0-dev.3', '0.31.0-dev.12', '0.31.0', '0.31.1-dev.1', '1.0.0']);
  assert.equal(compareVersions('0.31.0-dev.7', '0.31.0-dev.7'), 0);
  assert.equal(isPrerelease('0.31.0-dev.7'), true);
  assert.equal(isPrerelease('0.31.0'), false);
});

// the CLI keeps its own copy of the order (it ships alone): both give the same answers
test('scripts/cli.js orders versions as the server does', () => {
  const source = fs.readFileSync(path.join(ROOT, 'scripts', 'cli.js'), 'utf8');
  const body = /\nfunction compareVersions\(a, b\) \{[\s\S]*?\n\}\r?\n/.exec(source);
  assert.ok(body, 'scripts/cli.js has a compareVersions function');
  const cliCompare = new Function(`${body[0]}; return compareVersions;`)();
  const versions = ['0.31.0', '0.31.0-dev.12', '0.30.0', '0.31.0-dev.3', '0.31.0-dev', '0.31.0-beta.1', '1.0.0'];
  for (const a of versions) for (const b of versions) assert.equal(Math.sign(cliCompare(a, b)), Math.sign(compareVersions(a, b)), `${a} vs ${b}`);
});

// a server whose home folder keeps `channel`, and a list of releases with `listed` versions newest first
async function serverWith({ channel, listed }) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'so-updates-'));
  if (channel) {
    fs.mkdirSync(path.join(home, '.claude', 'session-observer'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude', 'session-observer', 'channel'), `${channel}\n`);
  }
  const requests = [];
  const releases = http.createServer((req, res) => {
    requests.push(req.url);
    res.writeHead(200, { 'Content-Type': 'application/json' })
      .end(JSON.stringify([{ tag_name: 'v99.0.0', draft: true }, ...listed.map(version => ({ tag_name: `v${version}`, draft: false }))]));
  });
  await new Promise(resolve => releases.listen(0, '127.0.0.1', resolve));
  const port = await freePort();
  const child = spawn(process.execPath, [SERVER], {
    stdio: 'ignore',
    env: {
      ...process.env, HOME: home, USERPROFILE: home, OBSERVER_DATA_DIR: path.join(home, 'data'), OBSERVER_PORT: String(port),
      OBSERVER_AUTOSTART: '0', SESSION_OBSERVER_RELEASES_API: `http://127.0.0.1:${releases.address().port}/releases`,
    },
  });
  const get = async () => (await fetch(`http://127.0.0.1:${port}/api/update`)).json();
  await waitFor(async () => (await fetch(`http://127.0.0.1:${port}/api/health`)).ok, 8000, child);
  return {
    get, requests,
    stop: async () => { await stopProcess(child); releases.close(); fs.rmSync(home, { recursive: true, force: true }); },
  };
}

test('GET /api/update on the dev channel names the newest dev build, and asks GitHub once', async () => {
  const t = await serverWith({ channel: 'dev', listed: ['98.0.0-dev.3', '98.0.0-dev.12', VERSION] });
  try {
    const status = await t.get();
    assert.deepEqual(status, { version: VERSION, channel: 'dev', dev: false, newer: '98.0.0-dev.12', command: 'npx session-observer@latest update' });
    await t.get();
    assert.deepEqual(t.requests, ['/releases?per_page=50'], 'the answer is kept for an hour');
  } finally { await t.stop(); }
});

test('GET /api/update on the dev channel names nothing when this version is the newest', async () => {
  const t = await serverWith({ channel: 'dev', listed: [VERSION, '0.0.1-dev.1'] });
  try {
    assert.equal((await t.get()).newer, null);
  } finally { await t.stop(); }
});

test('GET /api/update on the stable channel asks nobody', async () => {
  const t = await serverWith({ channel: null, listed: ['98.0.0-dev.12'] });
  try {
    const status = await t.get();
    assert.equal(status.channel, 'stable');
    assert.equal(status.newer, null);
    assert.deepEqual(t.requests, []);
  } finally { await t.stop(); }
});
