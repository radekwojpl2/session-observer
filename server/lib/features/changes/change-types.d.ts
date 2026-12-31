// What a session changed: git's side (changes-repository.js), the calls of the log (file-turns.js), and what the API sends.
import type { GitWork } from '../git/git-types';

// ---- git

export interface Repository {
  state: 'ok';
  folder: string;
  top: string;
  roots: string[]; // every way a path to its top folder can be written in the log
  gitDir: string;
  error?: undefined;
}

export interface NoRepository {
  state: 'gone' | 'noRepository' | 'failed';
  error?: string;
  top?: undefined;
  gitDir?: undefined;
}

export type FolderRepository = Repository | NoRepository;
export type RepositoryAt = (folder: string | null) => Promise<FolderRepository>;

export interface GitOptions {
  config?: string[];
  maxBytes?: number;
  cutLong?: boolean;
  encoding?: 'utf8' | 'buffer';
}

export interface ChangedFile {
  path: string;
  oldPath?: string | null;
  status: string;
  oldBlob?: string;
  blob?: string;
  added?: number | null; // null: not counted
  removed?: number;
  binary?: boolean;
  untracked?: boolean;
  changedAt?: string | null; // of a file not committed (readTimes)
  size?: number | null;
}

export interface CommitFiles {
  parent: string | null;
  parents: string[];
  files: ChangedFile[];
}

// a worktree added to a repository
export interface AddedWorktree {
  folder: string;
  head: string | null;
  branch: string | null;
  madeAt: string | null;
}

// the start of a file git does not track
export interface UntrackedText {
  text?: string;
  cut?: boolean;
  binary?: boolean;
  unreadable?: boolean;
}

export interface DiffLine {
  kind: 'same' | 'added' | 'removed';
  old: number | null;
  new: number | null;
  text: string;
}

export interface Hunk {
  header: string;
  lines: DiffLine[];
}

export interface Diff {
  hunks: Hunk[];
  cut: boolean;
}

// one side of a binary file; content null: too large to show
export type FileSide = { content: Buffer | null; size: number; unreadable?: undefined } | { unreadable: true };

// ---- the calls of the log

// a call that can have changed a file: an edit call has files, a shell call has a command
export interface ChangingCall {
  ts: string;
  seq: number;
  folder: string | null;
  files?: string[];
  command?: string;
  places?: string[]; // kept by placesOf
}

export interface FileTurn {
  seq: number;
  likely: boolean;
  ts: string;
  moved?: boolean;
}

export interface CallRange {
  after?: string | null;
  until?: string | null;
  seq?: number | null;
  changedAt?: string | null | undefined;
  isDeleted?: boolean;
}

export type CallOf = (file: string, range?: CallRange) => FileTurn | null;

// ---- the service

export interface CommitEntry {
  commit: GitWork['commits'][number];
  repo: FolderRepository;
  parent: string | null;
  parents: string[];
  files: ChangedFile[] | null; // null: no repository has the commit now
  time?: string;
}

export interface ReadCommit extends CommitEntry {
  repo: Repository;
  files: ChangedFile[];
  time: string;
}

export interface SessionWorktree {
  repo: FolderRepository;
  calls: ChangingCall[] | null; // null: all, as there is no other worktree
}

export interface SessionWork {
  calls: ChangingCall[];
  commits: CommitEntry[];
  worktrees: SessionWorktree[];
  groups: Map<string, ReadCommit[]>;
}

export interface Claim {
  rank: number;
  ts: string;
  turn: FileTurn | null;
}

export interface OwnFile {
  file: ChangedFile;
  turn: FileTurn | null;
}

interface FolderState {
  state: string;
  error?: string;
  branch?: string | null | undefined;
  head?: string | null | undefined;
}

export interface Uncommitted extends FolderState {
  files?: ChangedFile[];
}

export interface OwnUncommitted extends FolderState {
  folder?: string;
  own?: OwnFile[];
  others?: number;
  left?: number;
}

// ---- what the API sends

export interface ShownFile {
  path: string;
  oldPath?: string;
  status: string;
  added?: number | null | undefined;
  removed?: number | undefined;
  binary?: boolean;
  secret?: boolean;
  stamp?: string;
  turn: { seq: number; likely: boolean } | null;
}

export interface ShownChanges extends FolderState {
  folder?: string | undefined;
  repository?: number | null | undefined;
  files?: ShownFile[] | undefined;
  others?: number | undefined;
  left?: number | undefined;
}

export interface SessionChanges {
  commits: { sha: string; parents: string[]; subject: string; branch: string | null; repository: number | null; time: string; seq: number; files: ShownFile[] | null; isReplaced?: true }[];
  repositories: string[]; // the name of each, by its number
  notCommitted: ShownChanges;
  worktrees: Omit<ShownChanges, 'state' | 'error'>[];
}

export type ShownSide = { size: number; image?: string; tooLarge?: boolean } | { unreadable: true };
export type FileDiff = Diff | { note: 'secret' } | { note: 'binary'; before: ShownSide | null; after: ShownSide | null };
