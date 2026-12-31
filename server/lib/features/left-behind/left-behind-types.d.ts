// What sessions left on disk: scratchpads, worktrees, untracked files, and global packages.
import type { AddedWorktree } from '../changes/change-types';

// when a `git worktree add` call ran (ms), and the folders it goes to
export interface WorktreeAdd {
  from: number;
  to: number;
  folders: string[];
}

export interface LoggedWork {
  folders: string[];
  keys: string[];
  adds: WorktreeAdd[];
}

// mainHead: the commit the main worktree is at
export interface FoundWorktree extends AddedWorktree {
  mainHead: string | null;
}

// what a worktree holds that is nowhere else, or why that is not known
export type WorktreeState = { changed: number; notPushed: number } | { error: string };

export type LeftWorktree = AddedWorktree & WorktreeState & { sessions: string[] };

export interface UntrackedFiles {
  error?: string; // git could not read a repository: there can be more
  count: number;
  files: { folder: string; path: string; bytes: number | null }[];
}

export interface MeasuredFolder {
  path: string;
  files: number;
  moreFiles?: boolean;
  bytes: number;
  lastChange: string;
  largest: { name: string; bytes: number }[];
}

export interface LeftScratchpad {
  session: string;
  open: boolean;
  last: string | null;
  path: string;
  files: number;
  moreFiles?: boolean;
  bytes: number;
}

// ---- packages

export type PackageAction = 'install' | 'uninstall';

// how a package manager is called (install-commands.js)
export interface ManagerOptions {
  install: Set<string>[];
  uninstall: Set<string>[];
  global?: Set<string>;
  values: Set<string>;
  names?: Set<string>;
  elsewhere: Set<string>;
  nameOf: (word: string) => string;
  valid: RegExp;
}

export interface PackageCall {
  action: PackageAction;
  manager: string;
  name: string;
  command: string;
}

export interface LoggedPackageCall extends PackageCall {
  from: number; // ms since 1970
  to: number;
  session: string;
  agent: string;
  title: string | null;
}

export interface InstalledPackage {
  name: string;
  version: string | null;
  at: number | null; // ms since 1970
}

export type InstalledPackages = Map<string, InstalledPackage>;

export interface Judgement {
  call: LoggedPackageCall;
  entry?: InstalledPackage;
  confidence: 'high' | 'medium' | 'yours' | 'unknown';
  reason?: string;
}

export interface LeftPackage {
  id: string;
  manager: string;
  name: string;
  version: string | null;
  installedAt: string | null;
  confidence: Judgement['confidence'];
  reason?: string;
  uninstall: string;
  command: string;
  ranAt: string;
  session: string;
  agent: string;
  title: string | null;
}

export interface KeptPackage extends LeftPackage {
  kept: boolean; // hidden from the lists
}

// GET /api/sessions/<id>/left-behind
export interface LeftOfSession {
  scratchpad: MeasuredFolder | null;
  worktrees: LeftWorktree[];
  worktreesError?: string; // git could not read a repository the session worked in: there can be more
  untracked: UntrackedFiles;
}

// GET /api/storage/left-behind
export interface LeftOfAllSessions {
  scratchpads: LeftScratchpad[];
  worktrees: LeftWorktree[];
}
