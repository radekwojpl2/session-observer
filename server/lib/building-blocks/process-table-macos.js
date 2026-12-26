// The programs that run now, on macOS (building-blocks/process-table.js asks), from ps: the list, the command lines, and
// the command lines with the environment after them (-E), which macOS gives for your own programs, not for Apple's.
'use strict';
/** @import { RunningProgram } from './process-types' */
const { execFile } = require('child_process');
const { argumentsOf } = require('./process-table');

const TIMEOUT_MS = 8000;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

/** @type {(args: string[]) => Promise<string>} */
const ps = args => new Promise((resolve, reject) => execFile('ps', args, { timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES, encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } },
  (error, output) => (error ? reject(error) : resolve(output))));

// ps's times, [[dd-]hh:]mm:ss[.cc] → milliseconds, or null
/** @type {(text: string) => number | null} */
function durationMs(text) {
  const parts = /^(?:(?<days>\d+)-)?(?:(?<hours>\d+):)?(?<minutes>\d+):(?<seconds>\d+(?:\.\d+)?)$/.exec(text)?.groups;
  return parts ? Math.round((((Number(parts.days || 0) * 24 + Number(parts.hours || 0)) * 60 + Number(parts.minutes)) * 60 + Number(parts.seconds)) * 1000) : null;
}

// "<pid> <text>" lines → pid → text
/** @type {(output: string) => Map<number, string>} */
function textByPid(output) {
  /** @type {Map<number, string>} */
  const texts = new Map();
  for (const line of output.split('\n')) {
    const row = /^\s*(?<pid>\d+)\s(?<text>.*)$/.exec(line)?.groups;
    if (row) texts.set(Number(row.pid), row.text.trim());
  }
  return texts;
}

// the program's arguments: its command line without the program, whose path can have spaces
/** @type {(line: string, program: string) => string} */
const argumentsAfter = (line, program) => (line.startsWith(program + ' ') ? line.slice(program.length + 1).trim() : line === program ? '' : argumentsOf(line));

/** @type {(text: string, names: string[]) => Record<string, string>} */
function variablesIn(text, names) {
  /** @type {Record<string, string>} */
  const values = {};
  for (const name of names) {
    const value = new RegExp(String.raw`(?:^|\s)${name}=(?<value>\S+)`).exec(text)?.groups?.value;
    if (value) values[name] = value;
  }
  return values;
}

// what the three calls print → the programs; `now`: when ps ran
/** @type {(list: string, lines: string, environments: string, names: string[], now?: number) => RunningProgram[]} */
function parseProcesses(list, lines, environments, names, now = Date.now()) {
  const lineOf = textByPid(lines), environmentOf = textByPid(environments);
  /** @type {RunningProgram[]} */
  const programs = [];
  for (const line of list.split('\n')) {
    const row = /^\s*(?<pid>\d+)\s+(?<ppid>\d+)\s+(?<elapsed>\S+)\s+(?<cpu>\S+)\s+(?<memory>\d+)\s+(?<program>.+?)\s*$/.exec(line)?.groups;
    if (!row) continue;
    const pid = Number(row.pid), elapsed = durationMs(row.elapsed), commandLine = lineOf.get(pid) || '';
    // the environment comes after the command line: a value in the arguments is not the program's own
    const withEnvironment = environmentOf.get(pid) || '';
    const environment = withEnvironment.startsWith(commandLine) ? withEnvironment.slice(commandLine.length) : withEnvironment;
    programs.push({
      pid, ppid: Number(row.ppid), started: elapsed === null ? null : now - elapsed, name: row.program, args: argumentsAfter(commandLine, row.program),
      cpuMs: durationMs(row.cpu) || 0, memory: Number(row.memory) * 1024, variables: variablesIn(environment, names),
    });
  }
  return programs;
}

/** @type {(names: string[]) => Promise<RunningProgram[]>} */
async function readProcesses(names) {
  const [list, lines, environments] = await Promise.all([
    ps(['-axwwo', 'pid=,ppid=,etime=,time=,rss=,comm=']), ps(['-axwwo', 'pid=,command=']), ps(['-axwwEo', 'pid=,command=']).catch(() => ''),
  ]);
  return parseProcesses(list, lines, environments, names);
}

module.exports = { readProcesses, parseProcesses };
