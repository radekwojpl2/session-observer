// The programs that run on this machine now, for the Processes card (features/processes): each one's parent, start, CPU
// time and memory, and the values of the environment variables asked for. An agent gives each command it runs its
// session's id in one of those, and every program inherits it, so a program tells its session also when the shell that
// started it is gone. Only the variables asked for are kept: the rest of an environment can hold secrets.
//   One read gives every program: Windows (process-table-windows.js), macOS (process-table-macos.js) and Linux
// (process-table-linux.js). A program of another user, or an elevated one, can hide its environment and arguments.
'use strict';
/** @import { RunningProgram } from './process-types' */

/** @type {Record<string, string>} */
const READERS = { win32: './process-table-windows', darwin: './process-table-macos', linux: './process-table-linux' };
const canReadProcesses = Object.hasOwn(READERS, process.platform);

// → [{ pid, ppid, started (ms since 1970, or null), name, args, cpuMs, memory (bytes), variables: { NAME: value } }]
/** @type {(variables: string[]) => Promise<RunningProgram[]>} */
const readProcesses = variables => (canReadProcesses ? /** @type {{ readProcesses: typeof readProcesses }} */ (require(READERS[process.platform])).readProcesses(variables) : Promise.reject(new Error('unsupported')));

// a command line without its program: "C:\Program Files\nodejs\node.exe" server.js → server.js
/** @type {(commandLine: unknown) => string} */
const argumentsOf = commandLine => String(commandLine || '').replace(/^\s*(?:"[^"]*"|\S+)\s*/, '').trim();

module.exports = { canReadProcesses, readProcesses, argumentsOf };
