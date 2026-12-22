// What each package manager has installed now for this user, and when: read from the files it keeps. A command runs only
// where the files cannot be found without it: it is fixed, only reads, and runs with no shell and no network.
// installed[manager]() → Map key → { name, version (null: not known), at (ms, null: not known) }, or null: not on this machine
'use strict';
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const COMMAND_TIMEOUT_MS = 15000;
const IS_WINDOWS = process.platform === 'win32';
const keyOf = name => name.toLowerCase();

const home = (...parts) => path.join(os.homedir(), ...parts);
const isThere = file => fs.promises.access(file).then(() => true, () => false);
const readJson = file => fs.promises.readFile(file, 'utf8').then(JSON.parse).catch(() => null);
const foldersIn = folder => fs.promises.readdir(folder, { withFileTypes: true }).then(entries => entries.filter(entry => entry.isDirectory() && !entry.name.startsWith('.')).map(entry => entry.name), () => []);
// when a file or folder was made; its last change on a disk that does not keep that
const madeAt = file => fs.promises.lstat(file).then(stat => stat.birthtimeMs || stat.mtimeMs, () => null);

const asMap = entries => new Map(entries.filter(Boolean).map(entry => [keyOf(entry.name), entry]));
const mapAll = async (list, work) => asMap(await Promise.all(list.map(work)));

// the file that runs a program from the PATH, or null
async function programOf(name, extensions = IS_WINDOWS ? ['.exe'] : ['']) {
  for (const folder of (process.env.PATH || '').split(path.delimiter).filter(folder => path.isAbsolute(folder))) {
    for (const extension of extensions) {
      const file = path.join(folder, name + extension);
      if (await isThere(file)) return file;
    }
  }
  return null;
}

// what it prints, or null when it fails. It runs in the home folder: a project can have settings of its own
const run = (file, args) => new Promise(resolve => {
  const env = { ...process.env, PIP_DISABLE_PIP_VERSION_CHECK: '1', PIP_NO_INPUT: '1', UV_OFFLINE: '1', NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' };
  delete env.VIRTUAL_ENV;
  execFile(file, args, { cwd: os.homedir(), env, timeout: COMMAND_TIMEOUT_MS, windowsHide: true, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => resolve(error ? null : stdout.trim()));
});

// the packages of a node_modules folder; only: these names
async function nodeModules(folder, only = null) {
  const names = only || (await Promise.all((await foldersIn(folder)).map(async name => (name.startsWith('@') ? (await foldersIn(path.join(folder, name))).map(each => `${name}/${each}`) : [name])))).flat();
  return mapAll(names, async name => {
    const at = await madeAt(path.join(folder, name));
    return at && { name, version: (await readJson(path.join(folder, name, 'package.json')))?.version || null, at };
  });
}

// `npm root -g`. On Windows npm is npm.cmd, which only a shell runs: Node runs the script behind it
async function npm() {
  const file = await programOf('npm', IS_WINDOWS ? ['.cmd'] : ['']);
  const script = file && IS_WINDOWS ? path.join(path.dirname(file), 'node_modules', 'npm', 'bin', 'npm-cli.js') : null;
  const root = file && await (script ? run(process.execPath, [script, 'root', '-g']) : run(file, ['root', '-g']));
  return root ? nodeModules(root) : null;
}

async function bun() {
  const folder = process.env.BUN_INSTALL_GLOBAL_DIR || path.join(process.env.BUN_INSTALL || home('.bun'), 'install', 'global');
  const wanted = await readJson(path.join(folder, 'package.json')); // what was asked for; node_modules has what they need too
  if (wanted) return nodeModules(path.join(folder, 'node_modules'), Object.keys(wanted.dependencies || {}));
  return await programOf('bun') ? new Map() : null;
}

async function pip() {
  const file = await programOf('pip3') || await programOf('pip');
  const text = file && await run(file, ['inspect', '--local']);
  if (!text) return null;
  let found;
  try { found = JSON.parse(text).installed || []; } catch { return null; }
  return mapAll(found, async ({ metadata, metadata_location: folder }) => ({ name: metadata.name.replace(/[-_.]+/g, '-'), version: metadata.version || null, at: folder ? await madeAt(folder) : null }));
}

// each tool in a folder of its own
const toolFolders = async folder => mapAll(await foldersIn(folder), async name => ({ name, version: null, at: await madeAt(path.join(folder, name)) }));

async function pipx() {
  const file = await programOf('pipx');
  const folder = file && await run(file, ['environment', '--value', 'PIPX_LOCAL_VENVS']);
  if (!folder) return null;
  const tools = await toolFolders(folder);
  for (const tool of tools.values()) tool.version = (await readJson(path.join(folder, tool.name, 'pipx_metadata.json')))?.main_package?.package_version || null;
  return tools;
}

async function uv() {
  const file = await programOf('uv');
  const folder = file && await run(file, ['tool', 'dir']);
  return folder ? toolFolders(folder) : null;
}

// .crates.toml has a line for each crate: "ripgrep 14.1.0 (registry+…)" = ["rg.exe"]
async function cargo() {
  const folder = process.env.CARGO_HOME || home('.cargo');
  const text = await fs.promises.readFile(path.join(folder, '.crates.toml'), 'utf8').catch(() => null);
  if (text === null) return await programOf('cargo') || await isThere(path.join(folder, 'bin', IS_WINDOWS ? 'cargo.exe' : 'cargo')) ? new Map() : null;
  return mapAll([...text.matchAll(/^"(?<name>\S+) (?<version>\S+) [^"]*" = \["(?<program>[^"]+)"/gm)], async ({ groups: { name, version, program } }) => ({ name, version, at: await madeAt(path.join(folder, 'bin', program)) }));
}

// a folder for each package, with one for its version in it. ignored: a version folder that is a link to the one in use
async function versionFolders(folder, timeOf = madeAt) {
  return mapAll(await foldersIn(folder), async name => {
    const made = (await Promise.all((await foldersIn(path.join(folder, name))).map(async version => ({ version, at: await timeOf(path.join(folder, name, version)) })))).sort((a, b) => b.at - a.at)[0];
    return made && { name, ...made };
  });
}

async function dotnet() {
  const folder = path.join(process.env.DOTNET_CLI_HOME || os.homedir(), '.dotnet', 'tools', '.store');
  return await isThere(folder) || await programOf('dotnet') ? versionFolders(folder) : null;
}

// Only the programs winget unpacks itself are here (<id>_<source>). One with an installer of its own is known to Windows by
// another name, and asking winget can go to the network.
async function winget() {
  if (!IS_WINDOWS) return null;
  const folder = path.join(process.env.LOCALAPPDATA || home('AppData', 'Local'), 'Microsoft', 'WinGet', 'Packages');
  return mapAll(await foldersIn(folder), async name => ({ name: name.replace(/_[^_]*(?:_[a-z0-9]{13})?$/, ''), version: null, at: await madeAt(path.join(folder, name)) }));
}

async function scoop() {
  const folder = path.join(process.env.SCOOP || home('scoop'), 'apps');
  return IS_WINDOWS && await isThere(folder) ? versionFolders(folder) : null;
}

async function brew() {
  const prefixes = [process.env.HOMEBREW_PREFIX, '/opt/homebrew', '/usr/local', '/home/linuxbrew/.linuxbrew'].filter(Boolean);
  for (const prefix of IS_WINDOWS ? [] : prefixes) {
    if (!await isThere(path.join(prefix, 'Cellar'))) continue;
    const receiptTime = async folder => ((await readJson(path.join(folder, 'INSTALL_RECEIPT.json')))?.time * 1000) || madeAt(folder);
    return new Map([...await versionFolders(path.join(prefix, 'Cellar'), receiptTime), ...await versionFolders(path.join(prefix, 'Caskroom'))]);
  }
  return null;
}

const installed = { npm, bun, pip, pipx, uv, cargo, dotnet, winget, scoop, brew };

const UNINSTALL = {
  npm: 'npm uninstall -g', bun: 'bun remove -g', pip: 'pip uninstall', pipx: 'pipx uninstall', uv: 'uv tool uninstall', cargo: 'cargo uninstall',
  dotnet: 'dotnet tool uninstall -g', winget: 'winget uninstall -e --id', scoop: 'scoop uninstall', brew: 'brew uninstall',
};
const uninstallCommand = (manager, name) => `${UNINSTALL[manager]} ${name}`;

module.exports = { installed, uninstallCommand, keyOf };
