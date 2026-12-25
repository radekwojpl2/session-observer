// The programs of a session: a reading of the machine's processes, and what the API sends of it.
import type { RunningProgram } from '../../building-blocks/process-types';

export interface ProgramTree {
  byPid: Map<number, RunningProgram>;
  parentOf: (program: RunningProgram) => RunningProgram | null;
  childrenOf: (program: RunningProgram) => RunningProgram[];
}

export interface ProgramRow {
  program: RunningProgram;
  depth: number;
  isAgent: boolean;
}

// % of one core since the reading before; null: there is none to compare with
export type CpuOf = (program: RunningProgram) => number | null;

export interface Reading {
  tree: ProgramTree;
  cpuOf: CpuOf;
}

export interface ShownPrograms {
  count: number;
  programs: {
    pid: number;
    depth: number;
    isAgent: boolean;
    name: string;
    args: string;
    cpu: number | null;
    memory: number;
    started: string | null;
  }[];
}

// GET /api/sessions/<id>/processes
export interface SessionPrograms extends ShownPrograms {
  state: 'running' | 'stopped' | 'unknown' | 'unsupported';
}

// GET /api/processes/left-running
export interface ProgramsLeftRunning {
  supported: boolean;
  sessions: (ShownPrograms & { session: string })[];
}
