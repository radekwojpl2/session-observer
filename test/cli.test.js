'use strict';
// scripts/cli.js, the `session-observer` command npx runs (#149). A fake `claude` on the PATH stands in for Claude
// Code: it keeps the installed version in a state file and logs every call. Each installed version's
// scripts/restart.js is a stub that records which version restarted the dashboard, and on which port.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const CLI = path.join(__dirname, '..', 'scripts', 'cli.js');
const PLUGIN = 'session-observer@session-observer-marketplace';

// The fake claude: `plugin list --json`, `plugin marketplace update`, `plugin update|uninstall|install`.
const FAKE_CLAUDE = `'use strict';
const fs = require('fs');
const path = require('path');
const file = process.env.FAKE_CLAUDE_STATE;
const state = JSON.parse(fs.readFileSync(file, 'utf8'));
const args = process.argv.slice(2);
const command = ['plugin list', 'plugin marketplace update', 'plugin update', 'plugin uninstall', 'plugin install']
  .find((name) => (args.join(' ') + ' ').startsWith(name + ' '));
state.calls.push(args.join(' '));
const save = () => fs.writeFileSync(file, JSON.stringify(state));
const install = (version) => {
  const root = path.join(state.cache, version, 'scripts');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'restart.js'), state.restartStub.replace('VERSION', version));
  state.installed = version;
};
if (state.fail === command) { save(); process.stderr.write('fake error from ' + command + '\\n'); process.exit(1); }
if (command === 'plugin list') {
  const plugins = [{ id: 'other@market', version: '1.0.0', scope: 'user', installPath: state.cache }];
  if (state.installed) plugins.push({ id: '${PLUGIN}', version: state.installed, scope: 'user', installPath: path.join(state.cache, state.installed) });
  process.stdout.write(JSON.stringify(plugins, null, 2));
} else if (command === 'plugin marketplace update') {
  console.log('Updated marketplace');
} else if (command === 'plugin update') {
  install(state.latest);
  console.log('Updated plugin');
} else if (command === 'plugin uninstall') {
  state.installed = null;
} else if (command === 'plugin install') {
  install(state.latest);
}
save();
`;

// Writes to restarted.json in its folder: the version that restarted the dashboard, and the port it was given.
const RESTART_STUB = `require('fs').writeFileSync(require('path').join(__dirname, 'restarted.json'),
  JSON.stringify({ version: 'VERSION', port: process.env.OBSERVER_PORT || null }));
console.log('stub restart of VERSION');
`;

function setup({ installed = '0.22.0', latest = '0.23.0', fail = null, withClaude = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'so-cli-'));
  const bin = path.join(dir, 'bin');
  const cache = path.join(dir, 'cache');
  fs.mkdirSync(bin);
  const fake = path.join(dir, 'fake-claude.js');
  fs.writeFileSync(fake, FAKE_CLAUDE);
  if (withClaude) {
    if (process.platform === 'win32') {
      fs.writeFileSync(path.join(bin, 'claude.cmd'), `@"${process.execPath}" "${fake}" %*\r\n`);
    } else {
      fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${fake}" "$@"\n`, { mode: 0o755 });
    }
  }
  const stateFile = path.join(dir, 'state.json');
  fs.writeFileSync(stateFile, JSON.stringify({ installed: null, latest, fail, cache, calls: [], restartStub: RESTART_STUB }));
  const state = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  if (installed) {
    // the installed version, put there by the fake itself
    const write = state();
    write.latest = installed;
    fs.writeFileSync(stateFile, JSON.stringify(write));
    run(['plugin', 'install', PLUGIN]);
    const after = state();
    after.latest = latest;
    after.calls = [];
    fs.writeFileSync(stateFile, JSON.stringify(after));
  }
  function env(extra = {}) {
    const result = {};
    for (const [key, value] of Object.entries(process.env)) if (!/^(path|observer_port)$/i.test(key)) result[key] = value;
    return { ...result, PATH: bin, FAKE_CLAUDE_STATE: stateFile, ...extra };
  }
  function run(args) {
    return spawnSync(process.execPath, [fake, ...args], { env: env(), encoding: 'utf8' });
  }
  function cli(args, extraEnv) {
    const result = spawnSync(process.execPath, [CLI, ...args], { env: env(extraEnv), encoding: 'utf8', timeout: 30000 });
    return { code: result.status, out: result.stdout + result.stderr };
  }
  const restarted = (version) => {
    try { return JSON.parse(fs.readFileSync(path.join(cache, version, 'scripts', 'restarted.json'), 'utf8')); } catch { return null; }
  };
  const cleanup = () => fs.rmSync(dir, { recursive: true, force: true });
  return { cli, state, restarted, cleanup };
}

test('update refreshes the marketplace, updates the plugin and restarts the dashboard with the new version', () => {
  const t = setup();
  try {
    const { code, out } = t.cli(['update']);
    assert.equal(code, 0, out);
    assert.deepEqual(t.state().calls.filter((call) => !call.startsWith('plugin list')), [
      'plugin marketplace update session-observer-marketplace',
      `plugin update ${PLUGIN}`,
    ]);
    assert.equal(t.state().installed, '0.23.0');
    assert.match(out, /0\.22\.0 → 0\.23\.0/);
    assert.match(out, /http:\/\/127\.0\.0\.1:4777/);
    assert.match(out, /Restart Claude Code so the new hooks load/);
    assert.deepEqual(t.restarted('0.23.0'), { version: '0.23.0', port: null }, 'the new version restarted the dashboard');
    assert.equal(t.restarted('0.22.0'), null, 'not the old one');
  } finally { t.cleanup(); }
});

test('update restarts the dashboard on OBSERVER_PORT and shows its URL', () => {
  const t = setup();
  try {
    const { code, out } = t.cli(['update'], { OBSERVER_PORT: '4778' });
    assert.equal(code, 0, out);
    assert.match(out, /http:\/\/127\.0\.0\.1:4778/);
    assert.deepEqual(t.restarted('0.23.0'), { version: '0.23.0', port: '4778' });
  } finally { t.cleanup(); }
});

test('update reinstalls the plugin when the version did not change', () => {
  const t = setup({ installed: '0.23.0', latest: '0.23.0' });
  try {
    const { code, out } = t.cli(['update']);
    assert.equal(code, 0, out);
    const calls = t.state().calls.filter((call) => !call.startsWith('plugin list'));
    assert.deepEqual(calls.slice(2), [`plugin uninstall ${PLUGIN} --keep-data --scope user`, `plugin install ${PLUGIN} --scope user`]);
    assert.match(out, /reinstalled at version 0\.23\.0/);
    assert.ok(t.restarted('0.23.0'));
  } finally { t.cleanup(); }
});

test('update stops when claude is not on the PATH', () => {
  const t = setup({ withClaude: false });
  try {
    const { code, out } = t.cli(['update']);
    assert.notEqual(code, 0);
    assert.match(out, /Claude Code CLI \("claude"\) was not found/);
    assert.equal(t.restarted('0.22.0'), null, 'the dashboard was not restarted');
  } finally { t.cleanup(); }
});

for (const failing of ['plugin marketplace update', 'plugin update']) {
  test(`update stops and leaves the dashboard alone when "claude ${failing}" fails`, () => {
    const t = setup({ fail: failing });
    try {
      const { code, out } = t.cli(['update']);
      assert.notEqual(code, 0);
      assert.match(out, new RegExp(`fake error from ${failing}`), 'the command\'s own error output');
      assert.match(out, new RegExp(`"claude ${failing} [^"]*" failed`));
      assert.equal(t.restarted('0.22.0'), null);
      assert.equal(t.restarted('0.23.0'), null);
    } finally { t.cleanup(); }
  });
}

test('update says how to install when Session Observer is not installed, and installs nothing', () => {
  const t = setup({ installed: null });
  try {
    const { code, out } = t.cli(['update']);
    assert.notEqual(code, 0);
    assert.match(out, /Session Observer is not installed in Claude Code/);
    assert.match(out, /claude plugin marketplace add radekwojpl2\/session-observer/);
    assert.match(out, new RegExp(`claude plugin install ${PLUGIN}`));
    assert.deepEqual(t.state().calls, ['plugin list --json']);
    assert.equal(t.state().installed, null);
  } finally { t.cleanup(); }
});

for (const [args, code] of [[['--help'], 0], [[], 0], [['upgrade'], 1]]) {
  test(`"session-observer ${args.join(' ')}" lists the update command and exits ${code}`, () => {
    const t = setup();
    try {
      const result = t.cli(args);
      assert.equal(result.code, code, result.out);
      assert.match(result.out, /^\s+update\s+Update the Session Observer plugin/m);
      assert.deepEqual(t.state().calls, [], 'claude is not run');
    } finally { t.cleanup(); }
  });
}
