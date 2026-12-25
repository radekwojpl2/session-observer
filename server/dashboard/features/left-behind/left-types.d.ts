// What sessions left on disk and running, as the server answers it.
// what it holds that is nowhere else (changed, notPushed), or why that is not known (error)
type LeftWorktree = import('../../../lib/features/left-behind/left-behind-types').LeftWorktree
  & { changed?: number; notPushed?: number; error?: string };
type LeftScratchpad = import('../../../lib/features/left-behind/left-behind-types').LeftScratchpad;
type MeasuredFolder = import('../../../lib/features/left-behind/left-behind-types').MeasuredFolder;
type UntrackedFiles = import('../../../lib/features/left-behind/left-behind-types').UntrackedFiles;
type LeftPackage = import('../../../lib/features/left-behind/left-behind-types').LeftPackage & { kept: boolean };

// GET /api/sessions/<id>/left-behind
interface LeftBehind {
  scratchpad: MeasuredFolder | null;
  worktrees: LeftWorktree[];
  untracked: UntrackedFiles;
}

interface LeftBehindView {
  sessionId: string | null;
  measuredAt: number;
  loading: boolean;
  data: LeftBehind | null;
  error: string | null;
  packages: LeftPackage[];
}

// the page of all sessions; a part is null until it was read
interface AllLeftBehindView {
  loading: boolean;
  checkedAt: number;
  opened: Set<string>;
  running: { supported: boolean; sessions: (ShownPrograms & { session: string })[] } | null;
  runningError: string | null;
  data: { scratchpads: LeftScratchpad[]; worktrees: LeftWorktree[] } | null;
  error: string | null;
  packages: LeftPackage[] | null;
  packagesError: string | null;
}
