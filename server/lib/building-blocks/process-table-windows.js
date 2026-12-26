// The programs that run now, on Windows (building-blocks/process-table.js asks): one Win32_Process query, and the
// environment of each program from its own memory, as Windows has no query for it. That is read with the rights you have:
// an elevated program, or another user's, refuses it. A machine that does not let the environment be read still gives the list.
'use strict';
/** @import { ProgramOfWindows, RunningProgram } from './process-types' */
const { execFile } = require('child_process');
const { argumentsOf } = require('./process-table');

const TIMEOUT_MS = 15000;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const TICKS_PER_MS = 10000; // CPU times come in 100 ns

// The environment block: PEB → process parameters (+0x20) → its address (+0x80) and size (+0x3F0), on 64-bit Windows.
// Of each block, Values returns only the variables asked for.
const ENVIRONMENT_READER = String.raw`
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class SessionObserverEnvironment {
  [StructLayout(LayoutKind.Sequential)] struct BasicInformation { public IntPtr ExitStatus, Peb, Affinity, Priority, Pid, ParentPid; }
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr process, int kind, ref BasicInformation information, int size, out int read);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr process, IntPtr address, byte[] buffer, IntPtr size, out IntPtr read);
  static long NumberAt(IntPtr process, long address) {
    var buffer = new byte[8]; IntPtr read;
    return ReadProcessMemory(process, (IntPtr)address, buffer, (IntPtr)8, out read) ? BitConverter.ToInt64(buffer, 0) : 0;
  }
  public static Dictionary<string, string> Values(int pid, string[] names) {
    var values = new Dictionary<string, string>();
    IntPtr process = OpenProcess(0x1010, false, pid); // query limited information, read memory
    if (process == IntPtr.Zero) return values;
    try {
      var information = new BasicInformation(); int size;
      if (NtQueryInformationProcess(process, 0, ref information, Marshal.SizeOf(information), out size) != 0) return values;
      long parameters = NumberAt(process, (long)information.Peb + 0x20);
      if (parameters == 0) return values;
      long address = NumberAt(process, parameters + 0x80), length = NumberAt(process, parameters + 0x3F0);
      if (address == 0 || length <= 0 || length > 1 << 20) return values;
      var block = new byte[length]; IntPtr read;
      if (!ReadProcessMemory(process, (IntPtr)address, block, (IntPtr)length, out read)) return values;
      foreach (var entry in Encoding.Unicode.GetString(block).Split('\0'))
        foreach (var name in names)
          if (entry.StartsWith(name + "=", StringComparison.OrdinalIgnoreCase)) values[name] = entry.Substring(name.Length + 1);
      return values;
    } finally { CloseHandle(process); }
  }
}`;

// the list as JSON in base64: a console's own encoding would spoil other letters
/** @type {(names: string[]) => string} */
const scriptFor = names => `$ErrorActionPreference='SilentlyContinue'; $names=@(${names.map(name => `'${name}'`).join(',')}); $canRead=$false;`
  + `if([IntPtr]::Size -eq 8){ try { Add-Type -ErrorAction Stop @"\n${ENVIRONMENT_READER}\n"@\n $canRead=$true } catch { } }\n`
  + '$list=foreach($w in Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,CreationDate,CommandLine,KernelModeTime,UserModeTime,WorkingSetSize){'
  + '$started=$null; if($w.CreationDate){$started=([DateTimeOffset]$w.CreationDate).ToUnixTimeMilliseconds()};'
  + '$variables=@{}; if($canRead -and $w.ProcessId -gt 4){ try { $variables=[SessionObserverEnvironment]::Values([int]$w.ProcessId,$names) } catch { } };'
  + '@{pid=$w.ProcessId;ppid=$w.ParentProcessId;started=$started;name=$w.Name;line=$w.CommandLine;cpu=($w.KernelModeTime+$w.UserModeTime);memory=$w.WorkingSetSize;variables=$variables}};'
  + '[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -Compress -Depth 3 @($list))))';

/** @type {(names: string[]) => Promise<RunningProgram[]>} */
function readProcesses(names) {
  if (!names.every(name => /^\w+$/.test(name))) return Promise.reject(new Error('bad variable name'));
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', scriptFor(names)],
      { windowsHide: true, timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES, encoding: 'utf8' }, (error, output) => {
        if (error) return reject(error);
        try { resolve(parseProcesses(Buffer.from(output.trim(), 'base64').toString('utf8'))); } catch (problem) { reject(problem); }
      });
  });
}

/** @type {(json: string) => RunningProgram[]} */
const parseProcesses = json => /** @type {ProgramOfWindows[]} */ (JSON.parse(json)).map(each => ({
  pid: each.pid, ppid: each.ppid, started: each.started ?? null, name: each.name || '', args: argumentsOf(each.line),
  cpuMs: Number(each.cpu || 0) / TICKS_PER_MS, memory: Number(each.memory || 0), variables: each.variables || {},
}));

module.exports = { readProcesses, parseProcesses };
