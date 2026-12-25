// The programs that run on this machine, and the window an agent runs in (process-table*.js, agent-window*.js).
import type { ChildProcessByStdio } from 'child_process';
import type { Readable, Writable } from 'stream';

export interface RunningProgram {
  pid: number;
  ppid: number;
  started: number | null; // ms since 1970
  name: string;
  args: string;
  cpuMs: number;
  memory: number; // bytes
  variables: Record<string, string>; // of the environment variables asked for
}

// /proc/<pid>/stat on Linux
export interface ProcessStat {
  name: string;
  ppid: number;
  cpuMs: number;
  startedAfterBoot: number; // ms
}

// a program as the PowerShell script of process-table-windows.js prints it
export interface ProgramOfWindows {
  pid: number;
  ppid: number;
  started?: number | null;
  name?: string | null;
  line?: string | null;
  cpu?: number | null;
  memory?: number | null;
  variables?: Record<string, string> | null;
}

// a process on the way up from a hook to its agent
export interface ParentProcess {
  pid: number;
  started: number | null; // ms since 1970
  name: string;
}

export type AgentProcess = { pid: number; started: number; missing?: undefined } | { missing: string; pid?: undefined; started?: undefined };

export interface FocusResult {
  ok: boolean;
  reason?: string;
}

export interface WindowPicture {
  ok: boolean;
  image?: Buffer; // JPEG
  window?: string;
  inFront?: boolean | null;
  reason?: string;
}

// the text a console shows; lines: runs of [text, colors] for each row
export interface ConsoleScreen {
  cols: number;
  rows: number;
  cursor: unknown;
  lines: [text: string, colors: number][][];
}

export interface WindowText extends Partial<ConsoleScreen> {
  ok: boolean;
  window?: string | null;
  reason?: string;
}

// ---- macOS

// a row of ps; command: the program's path
export interface ProcessRow {
  pid: number;
  ppid: number;
  started: number | null; // ms since 1970
  tty: string;
  command: string;
}

export type ProcessTable = Map<number, ProcessRow>;

export interface Herdr {
  core: string;
  first: number;
  app: string;
  bundle: string | null;
}

export interface Terminal {
  name: string;
  bundle: RegExp;
  script: (tty: string) => string;
}

export interface TabAnswer {
  window: string;
  inFront: boolean;
  minimized: boolean;
  cols: number;
  rows: number;
  text: string;
}

export interface AgentTab {
  found?: TabAnswer;
  terminal?: Terminal;
  bundle?: string;
  reason?: string;
}

// ---- Windows

// the PowerShell that answers for pictures and text, and what was asked of it
export interface WindowHelper {
  child: ChildProcessByStdio<Writable, Readable, null>;
  waiting: { resolve: (line: string) => void; timer?: NodeJS.Timeout | undefined }[];
  buffered: string;
  idleTimer?: NodeJS.Timeout | undefined;
}
