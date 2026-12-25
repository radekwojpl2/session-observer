// The programs that run now, on Linux (building-blocks/process-table.js asks), from /proc; and a process's parents, for
// the hook (building-blocks/agent-window.js). The environment of another user's program cannot be read.
'use strict';
/** @import { ParentProcess, ProcessStat, RunningProgram } from './process-types' */
const fs = require('fs');
const path = require('path');

const PROC = '/proc';
const TICKS_PER_SECOND = 100; // USER_HZ: 100 on every system Node runs on
const PARENTS_WALKED = 12;

// /proc/<pid>/stat → { ppid, name, cpuMs, startedAfterBoot (ms) }; the name, in brackets, can have spaces and brackets
/** @type {(text: string) => ProcessStat | null} */
function parseStat(text) {
  const open = text.indexOf('('), close = text.lastIndexOf(')');
  if (open < 0 || close < open) return null;
  const fields = text.slice(close + 2).split(' '); // from the third field on, the state
  /** @type {(index: number) => number} */
  const ticks = index => Number(fields[index]) * 1000 / TICKS_PER_SECOND;
  return { name: text.slice(open + 1, close), ppid: Number(fields[1]), cpuMs: ticks(11) + ticks(12), startedAfterBoot: ticks(19) };
}

// Node names its main thread, which is then the name /proc/<pid>/stat has: the program's own is in its command line
/** @type {(name: string, commandLine: string) => string} */
const nameOf = (name, commandLine) => (/^(?:node-)?MainThread$/.test(name) && commandLine ? path.basename(commandLine.split('\0')[0].split(' ')[0]) || name : name);

// when the system started (ms since 1970), from /proc/stat
/** @type {(text: string) => number} */
const bootTimeIn = text => Number(/^btime (?<seconds>\d+)$/m.exec(text)?.groups?.seconds) * 1000;

// NAME=value entries with \0 between them → the values of the names asked for
/** @type {(environment: string, names: string[]) => Record<string, string>} */
function variablesIn(environment, names) {
  /** @type {Record<string, string>} */
  const values = {};
  for (const entry of environment.split('\0')) {
    const at = entry.indexOf('=');
    if (at > 0 && names.includes(entry.slice(0, at))) values[entry.slice(0, at)] = entry.slice(at + 1);
  }
  return values;
}

/** @type {(file: string) => Promise<string>} */
const textOf = file => fs.promises.readFile(file, 'utf8').catch(() => '');

// one program, or null when it ended meanwhile
/** @type {(pid: number, bootTime: number, names: string[]) => Promise<RunningProgram | null>} */
async function readProcess(pid, bootTime, names) {
  const folder = path.join(PROC, String(pid));
  const [statText, status, commandLine, environment] = await Promise.all(['stat', 'status', 'cmdline', 'environ'].map(file => textOf(path.join(folder, file))));
  const stat = parseStat(statText);
  if (!stat) return null;
  const memory = Number(/^VmRSS:\s+(?<kb>\d+) kB$/m.exec(status)?.groups?.kb || 0) * 1024;
  return { pid, ppid: stat.ppid, started: bootTime + stat.startedAfterBoot, name: nameOf(stat.name, commandLine), args: commandLine.split('\0').slice(1).join(' ').trim(), cpuMs: stat.cpuMs, memory, variables: variablesIn(environment, names) };
}

/** @type {(names: string[]) => Promise<RunningProgram[]>} */
async function readProcesses(names) {
  const bootTime = bootTimeIn(await fs.promises.readFile(path.join(PROC, 'stat'), 'utf8'));
  const pids = (await fs.promises.readdir(PROC)).filter(name => /^\d+$/.test(name)).map(Number);
  return (await Promise.all(pids.map(pid => readProcess(pid, bootTime, names)))).filter(each => each !== null);
}

// this process and its parents, nearest first: [{ pid, started, name }]
/** @type {(startPid: number) => ParentProcess[]} */
function processParents(startPid) {
  const bootTime = bootTimeIn(fs.readFileSync(path.join(PROC, 'stat'), 'utf8'));
  /** @type {ParentProcess[]} */
  const chain = [];
  for (let pid = startPid; pid > 1 && chain.length < PARENTS_WALKED;) {
    let stat = /** @type {ProcessStat | null} */ (null), commandLine = '';
    try {
      stat = parseStat(fs.readFileSync(path.join(PROC, String(pid), 'stat'), 'utf8'));
      commandLine = fs.readFileSync(path.join(PROC, String(pid), 'cmdline'), 'utf8');
    } catch { /* it ended, or never ran */ }
    if (!stat) break;
    chain.push({ pid, started: bootTime + stat.startedAfterBoot, name: nameOf(stat.name, commandLine) });
    pid = stat.ppid;
  }
  return chain;
}

module.exports = { readProcesses, processParents, parseStat, nameOf, bootTimeIn, variablesIn };
