#!/usr/bin/env node
// Stops the dashboard server on OBSERVER_PORT (4777 by default) and starts the newest installed plugin version's server.
// Used after a plugin update: the old server keeps running in the background until it is stopped. Servers on other
// ports (a branch or a test run from a clone) are left alone.
'use strict';
const fs = require('fs');
const net = require('net');
const path = require('path');
const { execFileSync } = require('child_process');

const PORT = Number(process.env.OBSERVER_PORT || 4777);
const PORT_FREE_TIMEOUT_MS = 5000;
const PORT_POLL_MS = 200;
const SERVER_COMMAND_LINE = /\bserver[\\/]server\.js\b/; // an absolute path, or relative from a clone

const pluginRoot = path.join(__dirname, '..');

// The marketplace cache keeps one folder per version (…/session-observer/0.7.1); pick the newest.
// A clone run with --plugin-dir has no version folders, so it restarts itself.
function newestPluginRoot() {
  const versionsDir = path.dirname(pluginRoot);
  /** @type {(name: string) => boolean} */
  const isVersion = (name) => /^\d+\.\d+\.\d+$/.test(name);
  if (!isVersion(path.basename(pluginRoot))) return pluginRoot;
  /** @type {(a: string, b: string) => number} */
  const byVersion = (a, b) => {
    const [pa, pb] = [a, b].map((v) => v.split('.').map(Number));
    for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
    return 0;
  };
  const versions = fs.readdirSync(versionsDir).filter(isVersion)
    .filter((v) => fs.existsSync(path.join(versionsDir, v, 'scripts', 'start.js')))
    .sort(byVersion);
  return versions.length ? path.join(versionsDir, versions[versions.length - 1]) : pluginRoot;
}

/** @type {(command: string, args: string[]) => string} */
const run = (command, args) => execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

// The processes listening on the port, each with its command line, as "pid<TAB>command line" lines.
/** @type {(port: number) => string} */
function listeners(port) {
  if (process.platform === 'win32') {
    const script = `Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | `
      + 'Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { '
      + '$p = Get-CimInstance Win32_Process -Filter "ProcessId=$_"; "$_`t$($p.CommandLine)" }';
    return run('powershell.exe', ['-NoProfile', '-Command', script]);
  }
  let pids;
  try {
    pids = run('lsof', ['-t', '-a', `-iTCP:${port}`, '-sTCP:LISTEN']).split('\n');
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') return ''; // lsof exits 1 when nothing listens
    pids = [...run('ss', ['-Hltnp', `sport = :${port}`]).matchAll(/pid=(\d+)/g)].map((match) => match[1]); // no lsof
  }
  return [...new Set(pids.map(Number).filter(Boolean))]
    .map((pid) => { try { return `${pid}\t${run('ps', ['-o', 'args=', '-p', String(pid)]).trim()}`; } catch { return ''; } })
    .join('\n');
}

// The dashboard on this port: a node process running server/server.js that listens on it. Another program on the
// port is not stopped.
/** @type {(port?: number) => number[]} */
function dashboardPids(port = PORT) {
  try {
    return listeners(port).split(/\r?\n/).filter((line) => SERVER_COMMAND_LINE.test(line))
      .map((line) => Number(line.split('\t')[0])).filter((pid) => pid && pid !== process.pid);
  } catch { return []; }
}

/** @type {() => Promise<boolean>} */
function portInUse() {
  return new Promise((resolve) => {
    const socket = net.connect({ port: PORT, host: '127.0.0.1' });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
}

async function waitForFreePort() {
  const deadline = Date.now() + PORT_FREE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (!(await portInUse())) return true;
    await new Promise((resolve) => setTimeout(resolve, PORT_POLL_MS));
  }
  return false;
}

async function main() {
  const pids = dashboardPids();
  for (const pid of pids) {
    try { process.kill(pid); console.log(`Stopped dashboard server on port ${PORT} (pid ${pid})`); } catch { /* already gone */ }
  }
  if (!pids.length) console.log(`No dashboard server was running on port ${PORT}`);
  if (!(await waitForFreePort())) {
    console.log(`Port ${PORT} is still in use by another program; stop it and run this again.`);
    process.exitCode = 1;
    return;
  }
  const root = newestPluginRoot();
  console.log(`Starting ${path.basename(root)} from ${root}`);
  execFileSync(process.execPath, [path.join(root, 'scripts', 'start.js')], { stdio: 'inherit', env: process.env });
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { dashboardPids };
