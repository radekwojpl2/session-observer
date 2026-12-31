// Reading an agent's limits on request (features/limits, Read now): starts the agent's own program for one answer, with
// a time limit, and stops it and all it started. Only the user's click gets here.
'use strict';
/** @import { ChildProcess } from 'node:child_process' */
/** @import { Limit, LimitsReader, LimitsReadFailure } from './agent-types' */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');

const TIMEOUT_MS = 20000;
const MESSAGE_MAX = 200;
const MAX_OUTPUT = 4 * 1024 * 1024; // characters
const IS_WINDOWS = process.platform === 'win32';

// why there are no new values: the page has a text for each kind; the message is only for 'failed'
class LimitsReadError extends Error {
  /**
   * @param {LimitsReadFailure['kind']} kind
   * @param {string} [message]
   */
  constructor(kind, message = '') {
    super(message);
    this.kind = kind;
  }
}

// the program's file on the PATH, or null
/** @type {(name: string) => string | null} */
function findProgram(name) {
  const endings = IS_WINDOWS ? ['.exe', '.cmd', '.bat'] : [''];
  for (const folder of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!path.isAbsolute(folder)) continue;
    for (const ending of endings) {
      const file = path.join(folder, name + ending);
      try {
        fs.accessSync(file, fs.constants.X_OK);
        if (fs.statSync(file).isFile()) return file;
      } catch { /* not here */ }
    }
  }
  return null;
}

// stops the program with what it started: an npm shim runs the real one as its child
/** @type {(child: ChildProcess) => void} */
function stopTree(child) {
  if (!child.pid || child.exitCode !== null) return;
  if (IS_WINDOWS) execFile('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }, () => {});
  else try { process.kill(-child.pid, 'SIGKILL'); } catch { /* it ended */ }
}

// what the program prints. `isDone`: it goes on after its answer (a server), so it is stopped when that is there.
// `args` are fixed words of the agent's folder, never text from outside: a .cmd file needs a shell
/** @type {(name: string, args: string[], options?: { input?: string, isDone?: (output: string) => boolean, timeoutMs?: number }) => Promise<string>} */
function runProgram(name, args, { input = '', isDone, timeoutMs = TIMEOUT_MS } = {}) {
  const file = findProgram(name);
  if (!file) return Promise.reject(new LimitsReadError('notInstalled'));
  const needsShell = /\.(?:cmd|bat)$/i.test(file);
  return new Promise((resolve, reject) => {
    const child = spawn(needsShell ? `"${file}" ${args.join(' ')}` : file, needsShell ? [] : args, {
      cwd: os.homedir(), shell: needsShell, windowsHide: true, detached: !IS_WINDOWS, stdio: ['pipe', 'pipe', 'ignore'],
    });
    let output = '', isOver = false;
    /** @type {(error: LimitsReadError | null) => void} */
    const finish = error => {
      if (isOver) return;
      isOver = true;
      clearTimeout(timer);
      stopTree(child);
      if (error) reject(error);
      else resolve(output);
    };
    const timer = setTimeout(() => finish(new LimitsReadError('timeout')), timeoutMs);
    child.on('error', error => finish(new LimitsReadError('failed', error.message)));
    child.on('close', code => finish(code === 0 && !isDone ? null : new LimitsReadError('failed', `${name} ended with code ${code}`)));
    child.stdout.setEncoding('utf8').on('data', text => {
      output += text;
      if (output.length > MAX_OUTPUT) finish(new LimitsReadError('failed', 'the answer is too long'));
      else if (isDone?.(output)) finish(null);
    });
    child.stdin.on('error', () => {}); // it ended before it read all
    if (isDone) child.stdin.write(input);
    else child.stdin.end(input);
  });
}

// an agent's reader, whose failures are answers: `read` gives the limits or throws
/** @type {(reader: Pick<LimitsReader, 'kind' | 'target' | 'keyVariableExample'> & { read: (keyVariable: string) => Promise<Limit[]> }) => LimitsReader} */
const limitsReader = ({ kind, target, keyVariableExample = '', read }) => ({
  kind, target, keyVariableExample,
  async read(keyVariable) {
    try {
      const limits = await read(keyVariable);
      return { limits, failure: limits.length ? null : { kind: 'noLimits', message: '' } };
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, MESSAGE_MAX) : '';
      return { limits: [], failure: { kind: error instanceof LimitsReadError ? error.kind : 'failed', message } };
    }
  },
});

module.exports = { TIMEOUT_MS, LimitsReadError, limitsReader, runProgram };
