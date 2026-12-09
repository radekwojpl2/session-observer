'use strict';
// restart.js stops only the dashboard on its port (#41): not servers on other ports, not other scripts named server.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { freePort, waitFor, stopProcess } = require('../helpers');
const { dashboardPids } = require('../../scripts/restart');

const ROOT = path.join(__dirname, '..', '..');

async function startServer(dataDir, { relative = false } = {}) {
  const port = await freePort();
  const script = relative ? path.join('server', 'server.js') : path.join(ROOT, 'server', 'server.js');
  const child = spawn(process.execPath, [script], {
    cwd: ROOT, stdio: 'ignore', env: { ...process.env, OBSERVER_DATA_DIR: dataDir, OBSERVER_PORT: String(port) },
  });
  await waitFor(async () => (await fetch(`http://127.0.0.1:${port}/api/health`)).ok, 8000, child);
  return { child, port };
}

test('restart.js picks only the server listening on its port', { timeout: 60000 }, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'so-restart-'));
  // a script that looks like the dashboard by its command line, but listens on nothing
  const dummy = path.join(dataDir, 'session-observer-dummy', 'server', 'server.js');
  fs.mkdirSync(path.dirname(dummy), { recursive: true });
  fs.writeFileSync(dummy, 'setInterval(() => {}, 1000);\n');
  const processes = [];
  try {
    const dummyChild = spawn(process.execPath, [dummy], { stdio: 'ignore' });
    processes.push(dummyChild);
    const absolute = await startServer(path.join(dataDir, 'a'));
    processes.push(absolute.child);
    const relative = await startServer(path.join(dataDir, 'b'), { relative: true });
    processes.push(relative.child);

    assert.deepEqual(dashboardPids(absolute.port), [absolute.child.pid], 'the server started with an absolute path');
    assert.deepEqual(dashboardPids(relative.port), [relative.child.pid], 'the server started with a relative path');
    assert.deepEqual(dashboardPids(await freePort()), [], 'nothing on a free port');
    assert.equal(dummyChild.exitCode, null, 'the dummy still runs');
  } finally {
    for (const child of processes) await stopProcess(child);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('restart.js leaves another program on its port alone', { timeout: 30000 }, async () => {
  const port = await freePort();
  const other = spawn(process.execPath, ['-e', `require('net').createServer().listen(${port}, '127.0.0.1')`], { stdio: 'ignore' });
  try {
    await waitFor(() => new Promise(resolve => {
      const socket = require('node:net').connect(port, '127.0.0.1', () => { socket.destroy(); resolve(true); });
      socket.on('error', () => resolve(false));
    }), 8000, other);
    assert.deepEqual(dashboardPids(port), []);
  } finally {
    await stopProcess(other);
  }
});
