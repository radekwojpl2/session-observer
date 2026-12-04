'use strict';
// scripts/cli.js, the `session-observer` command npx runs (#149): `install` and `update` for every agent.
//
// A fake `claude` on the PATH stands in for Claude Code: it keeps the installed version in a state file and logs every
// call. A local server stands in for GitHub's releases: /latest redirects to the latest tag, and each version's zip
// (this repository's scripts/ and server/lib/, built here) comes with its .sha256. In every installed version, plugin
// or release, scripts/start.js and scripts/restart.js are stubs that record which version started or restarted the
// dashboard, and on which port. HOME is a temporary folder, so the agents' own folders are too.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const CLI = path.join(ROOT, 'scripts', 'cli.js');
const PLUGIN = 'session-observer@session-observer-marketplace';

// The fake claude: `plugin list --json`, `plugin marketplace list --json|add|update`, `plugin update|uninstall|install`.
const FAKE_CLAUDE = `'use strict';
const fs = require('fs');
const path = require('path');
const file = process.env.FAKE_CLAUDE_STATE;
const state = JSON.parse(fs.readFileSync(file, 'utf8'));
const args = process.argv.slice(2);
const command = ['plugin list', 'plugin marketplace list', 'plugin marketplace add', 'plugin marketplace update',
  'plugin update', 'plugin uninstall', 'plugin install'].find((name) => (args.join(' ') + ' ').startsWith(name + ' '));
state.calls.push(args.join(' '));
const save = () => fs.writeFileSync(file, JSON.stringify(state));
const install = (version) => {
  const root = path.join(state.cache, version, 'scripts');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'restart.js'), state.restartStub.replace(/VERSION/g, version));
  state.installed = version;
};
if (state.fail === command) { save(); process.stderr.write('fake error from ' + command + '\\n'); process.exit(1); }
if (command === 'plugin list') {
  const plugins = [{ id: 'other@market', version: '1.0.0', scope: 'user', installPath: state.cache }];
  if (state.installed) plugins.push({ id: '${PLUGIN}', version: state.installed, scope: 'user', installPath: path.join(state.cache, state.installed) });
  process.stdout.write(JSON.stringify(plugins, null, 2));
} else if (command === 'plugin marketplace list') {
  process.stdout.write(JSON.stringify(state.marketplaces.map((name) => ({ name, source: 'github' }))));
} else if (command === 'plugin marketplace add') {
  state.marketplaces.push('session-observer-marketplace');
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

// Writes <script>.json in its folder: the version that started or restarted the dashboard, and the port it was given.
const STUB = `require('fs').writeFileSync(require('path').join(__dirname, 'SCRIPT.json'),
  JSON.stringify({ version: 'VERSION', port: process.env.OBSERVER_PORT || null }));
console.log('stub SCRIPT of VERSION');
`;
const RESTART_STUB = STUB.replace(/SCRIPT/g, 'restarted');

// ---- a release archive, as `git archive --format=zip --prefix=session-observer/` makes it

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (data) => {
  let c = 0xFFFFFFFF;
  for (const byte of data) c = CRC_TABLE[(c ^ byte) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
};

// a zip of [{ name, data }]: folders stored, files deflated
function zip(files) {
  const parts = [], central = [];
  let offset = 0;
  for (const { name, data } of files) {
    const nameBytes = Buffer.from(name);
    const packed = data ? zlib.deflateRawSync(data) : Buffer.alloc(0);
    const fields = (header, at) => {
      header.writeUInt16LE(20, at); // version needed
      header.writeUInt16LE(data ? 8 : 0, at + 4); // method
      header.writeUInt32LE(data ? crc32(data) : 0, at + 10);
      header.writeUInt32LE(packed.length, at + 14);
      header.writeUInt32LE(data ? data.length : 0, at + 18);
      header.writeUInt16LE(nameBytes.length, at + 22);
    };
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    fields(local, 4);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    fields(entry, 6);
    entry.writeUInt32LE(offset, 42);
    parts.push(local, nameBytes, packed);
    central.push(entry, nameBytes);
    offset += local.length + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

// this repository's server/lib/ (without recorded sessions), scripts/ and plugin manifests, as release `version`
function releaseZip(version) {
  const files = [{ name: 'session-observer/' }];
  const addFolder = (folder) => {
    for (const entry of fs.readdirSync(path.join(ROOT, folder))) {
      const relative = path.join(folder, entry);
      let data;
      try {
        data = fs.readFileSync(path.join(ROOT, relative)); // read, not checked first: a folder fails with EISDIR
      } catch (error) {
        if (error.code !== 'EISDIR') throw error;
        if (entry !== 'fixtures') addFolder(relative);
        continue;
      }
      const name = relative.split(path.sep).join('/');
      if (name === 'scripts/start.js') data = Buffer.from(STUB.replace(/SCRIPT/g, 'started').replace(/VERSION/g, version));
      if (name === 'scripts/restart.js') data = Buffer.from(RESTART_STUB.replace(/VERSION/g, version));
      files.push({ name: `session-observer/${name}`, data });
    }
  };
  for (const folder of ['scripts', path.join('server', 'lib'), '.codex-plugin', '.claude-plugin']) addFolder(folder);
  return zip(files);
}
const ZIPS = new Map(); // version → zip, built once
const releaseOf = (version) => {
  if (!ZIPS.has(version)) ZIPS.set(version, releaseZip(version));
  return ZIPS.get(version);
};

// ---- one test's machine

async function setup({ installed = '0.22.0', latest = '0.23.0', fail = null, withClaude = true, marketplaces = ['session-observer-marketplace'], badChecksum = false, linkedHome = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'so-cli-'));
  const home = path.join(dir, 'home');
  const bin = path.join(dir, 'bin');
  const cache = path.join(dir, 'cache');
  if (linkedHome) { // HOME reached through a link, as macOS's /var is /private/var
    fs.mkdirSync(path.join(dir, 'home-target'));
    fs.symlinkSync(path.join(dir, 'home-target'), home, process.platform === 'win32' ? 'junction' : 'dir');
  } else {
    fs.mkdirSync(home);
  }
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
  const writeState = (state) => fs.writeFileSync(stateFile, JSON.stringify(state));
  const state = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  writeState({ installed: null, latest: installed, fail, cache, calls: [], marketplaces, restartStub: RESTART_STUB });
  if (installed) {
    // the installed version, put there by the fake itself
    await run(process.execPath, [fake, 'plugin', 'install', PLUGIN], env());
  }
  writeState({ ...state(), latest, calls: [] });

  // the releases page: what /latest names can change during a test
  const releases = { latest, badChecksum, requests: [] };
  const server = http.createServer((req, res) => {
    releases.requests.push(req.url);
    const zipUrl = /^\/download\/v(?<version>\d+\.\d+\.\d+)\/session-observer-v\k<version>\.zip(?<checksum>\.sha256)?$/.exec(req.url);
    if (req.url === '/latest') {
      res.writeHead(302, { Location: `http://127.0.0.1:${server.address().port}/tag/v${releases.latest}` }).end();
    } else if (zipUrl) {
      const archive = releaseOf(zipUrl.groups.version);
      const hash = crypto.createHash('sha256').update(releases.badChecksum ? 'not it' : archive).digest('hex');
      res.writeHead(200).end(zipUrl.groups.checksum ? `${hash}  session-observer-v${zipUrl.groups.version}.zip\n` : archive);
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  function env(extra = {}) {
    const result = {};
    const theirs = /^(?:path|observer_port|observer_data_dir|home|userprofile|xdg_config_home|codex_home|pi_coding_agent_dir|omp_agent_dir|omp_profile|pi_profile|session_observer_releases)$/i;
    for (const [key, value] of Object.entries(process.env)) if (!theirs.test(key)) result[key] = value;
    return { ...result, PATH: bin, HOME: home, USERPROFILE: home, FAKE_CLAUDE_STATE: stateFile, ...extra };
  }
  const cli = (args, extraEnv) => run(process.execPath, [CLI, ...args], env({ SESSION_OBSERVER_RELEASES: `http://127.0.0.1:${server.address().port}`, ...extraEnv }));
  const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
  const app = path.join(home, '.claude', 'session-observer', 'app');
  return {
    home, app, releases, cli, state,
    copy: (version) => path.join(app, version),
    // a release copy as an agent's loader names it: Node resolves links when it loads a module
    loaded: (version) => fs.realpathSync(path.join(app, version)),
    plugin: (version) => path.join(cache, version),
    restarted: (version) => readJson(path.join(cache, version, 'scripts', 'restarted.json')),
    copyServer: (version, script) => readJson(path.join(app, version, 'scripts', `${script}.json`)),
    // the copy each agent's loader points at, as the repository's own installers read it
    loads: (id) => {
      const installer = require(path.join(ROOT, 'server', 'lib', 'agents', 'registry.js')).agentInstaller(id);
      const at = installer.installed(agentEnv(home));
      return at && at.root;
    },
    cleanup: () => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}


// where the agents keep their files under a test's home, for the installers run in this process
const agentEnv = (home) => ({
  CODEX_HOME: path.join(home, '.codex'),
  XDG_CONFIG_HOME: path.join(home, '.config'),
  PI_CODING_AGENT_DIR: path.join(home, '.pi', 'agent'),
  OMP_AGENT_DIR: path.join(home, '.omp', 'agent'),
});

function run(command, args, env) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { env });
    let out = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { out += chunk; });
    const timer = setTimeout(() => child.kill(), 60000);
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
}

const notListing = (call) => !call.startsWith('plugin list') && !call.startsWith('plugin marketplace list');

// ---- update: Claude Code

test('update refreshes the marketplace, updates the plugin and restarts the dashboard with the new version', async () => {
  const t = await setup();
  try {
    const { code, out } = await t.cli(['update']);
    assert.equal(code, 0, out);
    assert.deepEqual(t.state().calls.filter(notListing), [
      'plugin marketplace update session-observer-marketplace',
      `plugin update ${PLUGIN}`,
    ]);
    assert.equal(t.state().installed, '0.23.0');
    assert.match(out, /0\.22\.0 → 0\.23\.0/);
    assert.match(out, /http:\/\/127\.0\.0\.1:4777/);
    assert.match(out, /Restart Claude Code so the new hooks load/);
    assert.deepEqual(t.restarted('0.23.0'), { version: '0.23.0', port: null }, 'the new version restarted the dashboard');
    assert.equal(t.restarted('0.22.0'), null, 'not the old one');
    assert.deepEqual(t.releases.requests, [], 'no agent loads a release copy, so nothing is downloaded');
  } finally { t.cleanup(); }
});

test('update restarts the dashboard on OBSERVER_PORT and shows its URL', async () => {
  const t = await setup();
  try {
    const { code, out } = await t.cli(['update'], { OBSERVER_PORT: '4778' });
    assert.equal(code, 0, out);
    assert.match(out, /http:\/\/127\.0\.0\.1:4778/);
    assert.deepEqual(t.restarted('0.23.0'), { version: '0.23.0', port: '4778' });
  } finally { t.cleanup(); }
});

test('update reinstalls the plugin when the version did not change', async () => {
  const t = await setup({ installed: '0.23.0', latest: '0.23.0' });
  try {
    const { code, out } = await t.cli(['update']);
    assert.equal(code, 0, out);
    assert.deepEqual(t.state().calls.filter(notListing).slice(2), [`plugin uninstall ${PLUGIN} --keep-data --scope user`, `plugin install ${PLUGIN} --scope user`]);
    assert.match(out, /reinstalled at version 0\.23\.0/);
    assert.ok(t.restarted('0.23.0'));
  } finally { t.cleanup(); }
});

for (const failing of ['plugin marketplace update', 'plugin update']) {
  test(`update stops and leaves the dashboard alone when "claude ${failing}" fails`, async () => {
    const t = await setup({ fail: failing });
    try {
      const { code, out } = await t.cli(['update']);
      assert.notEqual(code, 0);
      assert.match(out, new RegExp(`fake error from ${failing}`), 'the command\'s own error output');
      assert.match(out, new RegExp(`"claude ${failing} [^"]*" failed`));
      assert.equal(t.restarted('0.22.0'), null);
      assert.equal(t.restarted('0.23.0'), null);
    } finally { t.cleanup(); }
  });
}

for (const [label, options] of [['the plugin is not installed', { installed: null }], ['claude is not on the PATH', { withClaude: false, installed: null }]]) {
  test(`update says how to install when Session Observer is installed for no agent (${label}), and changes nothing`, async () => {
    const t = await setup(options);
    try {
      const { code, out } = await t.cli(['update']);
      assert.notEqual(code, 0);
      assert.match(out, /Session Observer is not installed for any agent/);
      assert.match(out, /npx session-observer@latest install/);
      if (options.withClaude !== false) assert.deepEqual(t.state().calls, ['plugin list --json']);
      assert.equal(t.state().installed, null);
      assert.deepEqual(t.releases.requests, []);
    } finally { t.cleanup(); }
  });
}

// ---- install

test('install puts Codex, OpenCode and pi on the latest release, checked against its checksum, and starts the dashboard', async () => {
  const t = await setup({ installed: null });
  try {
    const { code, out } = await t.cli(['install', 'codex', 'opencode', 'pi'], { OBSERVER_PORT: '4790' });
    assert.equal(code, 0, out);
    for (const id of ['codex', 'opencode', 'pi']) assert.equal(t.loads(id), t.loaded('0.23.0'), `${id} loads the release copy`);
    assert.equal(t.loads('omp'), null, 'an agent not named is not installed');
    assert.deepEqual(t.releases.requests.sort(), ['/download/v0.23.0/session-observer-v0.23.0.zip', '/download/v0.23.0/session-observer-v0.23.0.zip.sha256', '/latest']);
    assert.deepEqual(t.copyServer('0.23.0', 'started'), { version: '0.23.0', port: '4790' });
    assert.match(out, /Next: Start Codex, run \/hooks and trust the Session Observer hooks\./);
    assert.match(out, /Next: Restart OpenCode/);
    assert.match(out, /Next: Restart pi, or run \/reload/);
    assert.match(out, /Dashboard: http:\/\/127\.0\.0\.1:4790/);
    assert.deepEqual(t.state().calls, [], 'claude is not run');
  } finally { t.cleanup(); }
});

test('install with no agent named installs for each agent set up on this machine, Claude Code included', async () => {
  const t = await setup({ installed: null, marketplaces: [] });
  try {
    fs.mkdirSync(path.join(t.home, '.codex'));
    fs.mkdirSync(path.join(t.home, '.pi'));
    const { code, out } = await t.cli(['install']);
    assert.equal(code, 0, out);
    assert.deepEqual(t.state().calls.filter(notListing), ['plugin marketplace add radekwojpl2/session-observer', `plugin install ${PLUGIN}`]);
    assert.equal(t.state().installed, '0.23.0');
    assert.equal(t.loads('codex'), t.loaded('0.23.0'));
    assert.equal(t.loads('pi'), t.loaded('0.23.0'));
    assert.equal(t.loads('opencode'), null, 'OpenCode is not set up here');
    assert.equal(t.loads('omp'), null);
    assert.match(out, /Claude Code: installed Session Observer 0\.23\.0/);
    assert.match(out, /Next: Restart Claude Code so its hooks load/);
  } finally { t.cleanup(); }
});

test('install leaves an installed Claude Code plugin as it is', async () => {
  const t = await setup();
  try {
    const { code, out } = await t.cli(['install', 'claude']);
    assert.equal(code, 0, out);
    assert.match(out, /Session Observer 0\.22\.0 is installed already\. To update it: npx session-observer@latest update/);
    assert.deepEqual(t.state().calls.filter(notListing), []);
    assert.deepEqual(t.releases.requests, [], 'Claude Code alone needs no release copy');
  } finally { t.cleanup(); }
});

test('install installs nothing when the download does not match its checksum', async () => {
  const t = await setup({ installed: null, badChecksum: true });
  try {
    const { code, out } = await t.cli(['install', 'opencode']);
    assert.notEqual(code, 0);
    assert.match(out, /does not match its checksum/);
    assert.equal(fs.existsSync(t.app) ? fs.readdirSync(t.app).length : 0, 0, 'no copy, not even half of one');
    assert.equal(t.loads('opencode'), null);
  } finally { t.cleanup(); }
});

test('install refuses an agent it does not know, before downloading anything', async () => {
  const t = await setup({ installed: null });
  try {
    const { code, out } = await t.cli(['install', 'codex', 'nope']);
    assert.notEqual(code, 0);
    assert.match(out, /Unknown agent: nope\. Agents: claude, codex, opencode, pi, omp\./);
    assert.deepEqual(t.releases.requests, []);
  } finally { t.cleanup(); }
});

// ---- update: the agents on a release copy

test('update moves every agent on a release copy to the latest release, keeps its log folder and restarts once', async () => {
  const t = await setup({ installed: null, withClaude: false, latest: '0.22.0' });
  try {
    assert.equal((await t.cli(['install', 'codex', 'opencode', 'omp'])).code, 0);
    // pi set up by hand from the 0.22.0 copy, logging elsewhere
    const logs = path.join(t.home, 'logs');
    require(path.join(t.copy('0.22.0'), 'server', 'lib', 'agents', 'pi', 'setup.js')).installer.install(agentEnv(t.home), { dataDir: logs });
    t.releases.latest = '0.23.0';

    const { code, out } = await t.cli(['update'], { OBSERVER_PORT: '4791' });
    assert.equal(code, 0, out);
    for (const id of ['codex', 'opencode', 'pi', 'omp']) assert.equal(t.loads(id), t.loaded('0.23.0'), `${id} is on 0.23.0`);
    assert.match(fs.readFileSync(path.join(t.home, '.pi', 'agent', 'extensions', 'session-observer.js'), 'utf8'), new RegExp(`OBSERVER_DATA_DIR \\|\\|= ${JSON.stringify(logs).replace(/\\/g, '\\\\')}`));
    assert.match(out, /OpenCode: Session Observer 0\.22\.0 → 0\.23\.0/);
    assert.match(out, /Next: Restart OpenCode/);
    assert.deepEqual(t.copyServer('0.23.0', 'restarted'), { version: '0.23.0', port: '4791' });
    assert.ok(fs.existsSync(t.copy('0.22.0')), 'the copy before stays, for an agent still running it');
  } finally { t.cleanup(); }
});

test('update finds the agents it installed when the home folder is reached through a link', async () => {
  const t = await setup({ installed: null, withClaude: false, latest: '0.22.0', linkedHome: true });
  try {
    assert.equal((await t.cli(['install', 'opencode'])).code, 0);
    t.releases.latest = '0.23.0';
    const { code, out } = await t.cli(['update']);
    assert.equal(code, 0, out);
    assert.equal(t.loads('opencode'), t.loaded('0.23.0'));
    assert.match(out, /OpenCode: Session Observer 0.22.0 → 0.23.0/);
  } finally { t.cleanup(); }
});

test('update restarts the dashboard from the newer of the plugin and the release copy', async () => {
  const t = await setup({ installed: '0.22.0', latest: '0.22.0' });
  try {
    assert.equal((await t.cli(['install', 'opencode'])).code, 0);
    t.releases.latest = '0.24.0'; // the plugin's marketplace still says 0.22.0
    const { code, out } = await t.cli(['update']);
    assert.equal(code, 0, out);
    assert.equal(t.loads('opencode'), t.loaded('0.24.0'));
    assert.ok(t.copyServer('0.24.0', 'restarted'), 'the 0.24.0 copy restarted the dashboard');
    assert.equal(t.restarted('0.22.0'), null, 'the plugin did not');
  } finally { t.cleanup(); }
});

test('update leaves alone an agent that loads another copy, and says how to bring it along', async () => {
  const t = await setup();
  try {
    const clone = path.join(t.home, 'src', 'session-observer');
    const { loaderSource } = require(path.join(ROOT, 'server', 'lib', 'agents', 'opencode', 'setup.js'));
    const loader = path.join(t.home, '.config', 'opencode', 'plugin', 'session-observer.js');
    fs.mkdirSync(path.dirname(loader), { recursive: true });
    fs.writeFileSync(loader, loaderSource(path.join(clone, 'server', 'lib', 'agents', 'opencode', 'capture', 'plugin.js')));
    // the installed plugin's copy finds the agents' installs
    fs.cpSync(path.join(ROOT, 'server', 'lib'), path.join(t.plugin('0.22.0'), 'server', 'lib'), { recursive: true });

    const { code, out } = await t.cli(['update']);
    assert.equal(code, 0, out);
    assert.equal(t.loads('opencode'), clone, 'its loader is unchanged');
    assert.ok(out.includes(`OpenCode loads Session Observer from ${clone}, which this command did not install, so it was left alone.`), out);
    assert.match(out, /npx session-observer@latest install opencode/);
    assert.deepEqual(t.releases.requests, []);
  } finally { t.cleanup(); }
});

// ---- usage

for (const [args, code] of [[['--help'], 0], [[], 0], [['upgrade'], 1]]) {
  test(`"session-observer ${args.join(' ')}" lists the install and update commands and exits ${code}`, async () => {
    const t = await setup();
    try {
      const result = await t.cli(args);
      assert.equal(result.code, code, result.out);
      assert.match(result.out, /^\s+install \[agent…]\s+Install Session Observer/m);
      assert.match(result.out, /^\s+update\s+Update Session Observer for every agent/m);
      assert.deepEqual(t.state().calls, [], 'claude is not run');
    } finally { t.cleanup(); }
  });
}
