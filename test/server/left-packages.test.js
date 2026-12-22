// The global packages that agents left installed (server/lib/features/left-behind/packages-service.js): which commands
// install one, how sure it is that the agent's command did it, and what each package manager's files say. The managers'
// folders are made here; the last test reads the real ones of this machine.
// Run with `node --test test/server/left-packages.test.js`.
'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { freePort, waitFor, stopProcess } = require('../helpers');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'so-packages-'));
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));
const at = (...parts) => path.join(ROOT, ...parts);
const realEnv = { ...process.env };
// before the server's files are loaded: a home and a data folder of the test's own
Object.assign(process.env, {
  OBSERVER_DATA_DIR: at('data'), HOME: at('home'), USERPROFILE: at('home'), LOCALAPPDATA: at('local'), CARGO_HOME: at('cargo'), BUN_INSTALL: at('bun'), DOTNET_CLI_HOME: at('home'),
  SCOOP: at('scoop'), HOMEBREW_PREFIX: at('brew'), npm_config_prefix: at('npm'), NPM_CONFIG_PREFIX: at('npm'),
});
delete process.env.BUN_INSTALL_GLOBAL_DIR;
fs.mkdirSync(at('home'), { recursive: true });
const { sessionLogKey } = require('../../server/lib/building-blocks/session-logs');
const { packageCallsIn } = require('../../server/lib/features/left-behind/install-commands');
const { callsOfLog } = require('../../server/lib/features/left-behind/packages-repository');
const { leftPackages, sessionPackages, keepPackage, judge } = require('../../server/lib/features/left-behind/packages-service');
const { installed, uninstallCommand } = require('../../server/lib/features/left-behind/package-managers');

const HOUR = 3600000;
const write = (file, text = '') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const found = command => packageCallsIn(command).map(({ action, manager, name }) => `${action === 'install' ? '+' : '-'}${manager}:${name}`);

test('the commands that install or uninstall a global package', () => {
  for (const [command, ...expected] of [
    ['npm install -g typescript', '+npm:typescript'],
    ['npm i -g @scope/tool@1.2.3 eslint@latest 2>&1 | tail -3; which pi', '+npm:@scope/tool', '+npm:eslint'],
    ['cd /tmp && NODE_ENV=x npm --loglevel error add --location=global pkg > log.txt', '+npm:pkg'],
    ['npm install --location global --registry https://r.example pkg', '+npm:pkg'],
    ["bun add -g '@oh-my-pi/pi-coding-agent' 2>&1", '+bun:@oh-my-pi/pi-coding-agent'],
    ['pip install --upgrade "Ruff>=0.5" my_tool[extra]==1.0 -r requirements.txt', '+pip:ruff', '+pip:my-tool'],
    ['python3 -m pip install black', '+pip:black'], ['pip3 uninstall -y black', '-pip:black'],
    ['pipx install ruff', '+pipx:ruff'], ['uv tool install --with x --python 3.12 specify-cli', '+uv:specify-cli'],
    ['cargo install --locked ripgrep@14.1.0 --features pcre2', '+cargo:ripgrep'],
    ['dotnet tool install --global dotnet-ef --version 8.0.11', '+dotnet:dotnet-ef'],
    ['winget install --id Oven-sh.Bun -e --silent | Select-Object -Last 5', '+winget:Oven-sh.Bun'], ['winget install -e --id=astral-sh.uv', '+winget:astral-sh.uv'],
    ['scoop install extras/vscode', '+scoop:vscode'], ['brew install --cask owner/tap/tool python@3.12', '+brew:tool', '+brew:python@3.12'],
    ['if ! command -v tsc; then npm i -g typescript; fi', '+npm:typescript'], ['(npm i -g one)', '+npm:one'],
    ['npm uninstall -g typescript', '-npm:typescript'],
    ['set -e\nnpm install -g typescript\npipx install ruff', '+npm:typescript', '+pipx:ruff'],
    ['npm install -g \\\n  typescript \\\r\n  eslint', '+npm:typescript', '+npm:eslint'], ['winget install `\r\n  --id Oven-sh.Bun', '+winget:Oven-sh.Bun'],
    ["npm i -g typescript # the compiler, don't ask\ncargo install ripgrep", '+npm:typescript', '+cargo:ripgrep'], ['npm i -g "a#b" one#two three', '+npm:three'],
    ['source .venv/bin/activate && pip install flask && npm i -g typescript; deactivate; pip install black', '+npm:typescript', '+pip:black'],
  ]) assert.deepEqual(found(command), expected, command);
});

test('commands that are not leftovers', () => {
  for (const command of [
    'npm install typescript', 'sudo npm install -g typescript', 'npm install -g', 'npm i -g --prefix ./x typescript', 'npm i -g ./local-folder', 'npm i -g https://example.com/x.tgz', 'npm i -g owner/repo',
    'npm i -g $PACKAGE', 'npm i -g `cat names`', 'npm ls -g install', 'grep "npm i -g typescript" log', "echo 'cargo install x'", 'git commit -m "npm i -g typescript"', 'cat <<EOF\nnpm i -g typescript\nEOF',
    '# npm i -g typescript', 'ls # then && npm i -g typescript', '# a \\\n', 'cat <<EOF # note\nnpm i -g typescript\nEOF',
    '. venv/bin/activate\npip install flask', '& .venv\\Scripts\\Activate.ps1; pip install flask', 'call venv\\Scripts\\activate.bat && python -m pip install flask', 'conda activate web && pip install flask', '.venv/bin/pip install flask',
    'pip install -e . -t vendor requests', 'uv pip install ruff', 'uv add ruff', 'cargo install --path .', 'cargo install --git https://example.com/x y', 'dotnet tool install dotnet-ef', 'dotnet tool install --tool-path ./t x', 'go install x',
  ]) assert.deepEqual(found(command), [], command);
});

test('the log: an install on any line of a command is found', () => {
  const log = command => JSON.stringify({ ts: '2026-12-01T10:00:00Z', event: 'PostToolUse', session_id: 's', agent: 'claude', data: { tool_name: 'Bash', tool_use_id: '1', tool_input: { command } } });
  for (const start of ['', 'set -e\n', 'cd /work\r\n', 'if true; then\n\t']) assert.deepEqual(callsOfLog(log(start + 'npm install -g typescript')).map(call => call.name), ['typescript'], JSON.stringify(start));
});

test('a name is safe in the uninstall command', () => {
  for (const name of ['a;b', 'a&b', 'a|b', '$(x)', 'a b', '--force', "a'b", 'a>b']) for (const each of packageCallsIn(`npm i -g "${name}"`)) assert.match(uninstallCommand('npm', each.name), /^npm uninstall -g [\w.-]+$/);
});

test('how sure it is, from the time of the installation', () => {
  const ran = Date.parse('2026-12-01T10:00:00Z'), call = { action: 'install', name: 'typescript', from: ran };
  const sure = (time, calls = [call]) => judge('npm', calls, new Map([['typescript', { name: 'typescript', at: time }]]));
  assert.deepEqual([5 * 60000, 8 * HOUR, 48 * HOUR, -24 * HOUR].map(after => sure(ran + after).confidence), ['high', 'medium', 'yours', 'yours']);
  assert.equal(sure(ran - 30000).confidence, 'high', 'the hook logged the call late');
  const again = { ...call, from: ran + 48 * HOUR };
  assert.equal(sure(ran + 60000, [call, again]).call, call, 'a later install that changed nothing');
  assert.deepEqual([sure(ran + 49 * HOUR, [call, again]).call, sure(ran + 49 * HOUR, [call, again]).confidence], [again, 'medium']);
  assert.equal(judge('npm', [call], new Map()), null, 'not installed now');
  assert.deepEqual([judge('cargo', [call], null).confidence, judge('cargo', [call], null).reason], ['unknown', 'noManager']);
  assert.equal(judge('cargo', [call, { ...call, action: 'uninstall' }], null), null);
  assert.equal(judge('winget', [call], new Map()).reason, 'ownInstaller');
  assert.equal(sure(null).reason, 'noTime');
});

// ---- the managers' files, and the log

const begun = new Set(); // the sessions with a prompt in the log
const bash = (id, command, { ago = 5 * 60000, agent = 'claude', tool = 'Bash', result = 'PostToolUse' } = {}) => {
  const from = Date.now() - ago, data = { tool_name: tool, tool_use_id: `${id}-${command}`, tool_input: { command }, cwd: '/work' };
  const line = (event, time, extra) => JSON.stringify({ ts: new Date(time).toISOString(), event, session_id: id, agent, v: 1, data: extra });
  const file = at('data', 'sessions', new Date().toISOString().slice(0, 10), sessionLogKey(id) + '.jsonl');
  const prompt = begun.has(id) ? '' : line('UserPromptSubmit', from, { prompt: 'install  the\ntools' }) + '\n';
  begun.add(id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, prompt + line('PreToolUse', from, data) + '\n' + line(result, from + 1000, data) + '\n');
};
const listed = async () => Object.fromEntries((await leftPackages()).map(each => [each.id, each]));

test('installed by an agent and still there, for each manager whose files can be made here', async () => {
  write(at('cargo', '.crates.toml'), '[v1]\n"ripgrep 14.1.0 (registry+https://github.com/rust-lang/crates.io-index)" = ["rg"]\n"mine 1.0.0 (registry+x)" = ["mine"]\n');
  write(at('cargo', 'bin', 'rg'));
  write(at('cargo', 'bin', 'mine'));
  write(at('bun', 'install', 'global', 'package.json'), '{"dependencies":{"@s/tool":"^2.0.0"}}');
  write(at('bun', 'install', 'global', 'node_modules', '@s', 'tool', 'package.json'), '{"version":"2.0.1"}');
  write(at('bun', 'install', 'global', 'node_modules', 'needed-by-it', 'package.json'), '{"version":"1.0.0"}');
  write(at('home', '.dotnet', 'tools', '.store', 'dotnet-ef', '8.0.11', 'x'));
  bash('P-one', 'cargo install ripgrep gone && bun add -g @s/tool needed-by-it');
  bash('P-one', 'cargo install failed', { result: 'PostToolUseFailure' });
  bash('P-two', 'dotnet tool install -g dotnet-ef', { ago: 48 * HOUR, agent: 'codex', tool: 'shell' });
  const packages = await listed();
  assert.deepEqual(Object.keys(packages).sort(), ['bun:@s/tool', 'cargo:ripgrep', 'dotnet:dotnet-ef']);
  const { name, version, manager, confidence, uninstall, command, session, agent, title, kept } = packages['cargo:ripgrep'];
  assert.deepEqual({ name, version, manager, confidence, uninstall, command, session, agent, title, kept }, { name: 'ripgrep', version: '14.1.0', manager: 'cargo', confidence: 'high', uninstall: 'cargo uninstall ripgrep', command: 'cargo install ripgrep gone', session: 'P-one', agent: 'claude', title: 'install the tools', kept: false });
  assert.deepEqual([packages['bun:@s/tool'].version, packages['dotnet:dotnet-ef'].version, packages['dotnet:dotnet-ef'].confidence], ['2.0.1', '8.0.11', 'yours']);
  assert.deepEqual((await sessionPackages({ id: 'P-one' })).map(each => each.id).sort(), ['bun:@s/tool', 'cargo:ripgrep']);
  assert.deepEqual(await sessionPackages({ id: 'P-none' }), []);
});

test('winget and scoop on Windows, brew elsewhere', async () => {
  write(at('local', 'Microsoft', 'WinGet', 'Packages', 'Oven-sh.Bun_Microsoft.Winget.Source_8wekyb3d8bbwe', 'x'));
  write(at('scoop', 'apps', 'jq', '1.7', 'jq.exe'));
  write(at('brew', 'Cellar', 'jq', '1.7.1', 'INSTALL_RECEIPT.json'), JSON.stringify({ time: 1764580000 }));
  const names = async manager => { const packages = await installed[manager](); return packages && [...packages.values()].map(each => [each.name, each.version]); };
  const isWindows = process.platform === 'win32';
  assert.deepEqual(await names('winget'), isWindows ? [['Oven-sh.Bun', null]] : null);
  assert.deepEqual(await names('scoop'), isWindows ? [['jq', '1.7']] : null);
  assert.deepEqual(await names('brew'), isWindows ? null : [['jq', '1.7.1']]);
  if (!isWindows) assert.equal((await installed.brew()).get('jq').at, 1764580000000);
});

test('npm: its global folder; and not on this machine', async () => {
  const packages = await installed.npm();
  if (packages) { // (some machines have Node without npm)
    write(at('npm', ...(process.platform === 'win32' ? [] : ['lib']), 'node_modules', '@s', 'pkg', 'package.json'), '{"version":"3.0.0"}');
    assert.deepEqual([...(await installed.npm()).values()].map(({ name, version }) => [name, version]), [['@s/pkg', '3.0.0']]);
  }
  const before = process.env.PATH;
  process.env.PATH = '';
  try { assert.equal(await installed.npm(), null); } finally { process.env.PATH = before; }
});

test('the HTTP API, and a package you keep stays kept after a restart', async () => {
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [path.join(__dirname, '..', '..', 'server', 'server.js')], { env: { ...process.env, OBSERVER_PORT: String(port) }, stdio: 'ignore', windowsHide: true });
  const list = async () => (await (await fetch(base + '/api/storage/left-behind/packages')).json());
  const keep = (id, method, headers = { Origin: base }) => fetch(`${base}/api/storage/left-behind/packages/${encodeURIComponent(id)}/keep`, { method, headers });
  try {
    await waitFor(async () => (await fetch(base + '/api/health')).ok, 8000, child);
    assert.equal((await list()).length, 3);
    assert.equal((await keep('bun:@s/tool', 'PUT')).status, 200);
    assert.deepEqual((await list()).filter(each => each.kept).map(each => each.id), ['bun:@s/tool']);
    assert.deepEqual(JSON.parse(fs.readFileSync(at('data', 'kept-packages.json'), 'utf8')), ['bun:@s/tool']);
    assert.equal((await listed())['bun:@s/tool'].kept, true, 'another process reads it too');
    assert.equal((await keep('bun:@s/tool', 'DELETE')).status, 200);
    assert.equal((await list()).some(each => each.kept), false);
    assert.deepEqual([(await keep('other:x', 'PUT')).status, (await keep('npm:x', 'POST')).status, (await keep('npm:x', 'PUT', {})).status], [400, 405, 403]);
    const own = await waitFor(async () => { const response = await fetch(base + '/api/sessions/P-one/left-behind/packages'); return response.ok && response.json(); }, 8000, child);
    assert.equal(own.length, 2);
  } finally { await stopProcess(child); }
  assert.equal(keepPackage('npm:a b', true), false);
});

test('the package managers of this machine can be read', context => {
  const script = `const { installed } = require('./server/lib/features/left-behind/package-managers');
    Promise.all(Object.entries(installed).map(async ([name, read]) => { const found = await read(); return [name, found && [...found.values()]]; })).then(all => console.log(JSON.stringify(all)));`;
  const all = JSON.parse(execFileSync(process.execPath, ['-e', script], { cwd: path.join(__dirname, '..', '..'), env: realEnv, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
  for (const [manager, packages] of all) {
    context.diagnostic(`${manager}: ${packages ? `${packages.length} ${packages.slice(0, 3).map(each => `${each.name} ${each.version} ${each.at && new Date(each.at).toISOString()}`).join(', ')}` : 'not here'}`);
    for (const each of packages || []) {
      assert.ok(each.name && typeof each.name === 'string', manager);
      assert.ok(each.at === null || (each.at > Date.parse('2000-01-01') && each.at < Date.now() + HOUR), `${manager} ${each.name} ${each.at}`);
    }
  }
});
