// The Changes view: what the server read from git, and how the list and its graph show it.
type SessionChanges = import('../../../lib/features/changes/change-types').SessionChanges;
type ChangesFile = import('../../../lib/features/changes/change-types').ShownFile;
type ChangesHunk = import('../../../lib/features/changes/change-types').Hunk;
// one side of a binary file: its size, and its picture when it is one; or that it could not be read
interface ShownSide {
  size?: number;
  image?: string;
  tooLarge?: boolean;
  unreadable?: boolean;
}
// the answer has the fields of one of FileDiff's kinds
type ChangesFileDiff = Partial<import('../../../lib/features/changes/change-types').Diff> & { note?: 'secret' | 'binary'; before?: ShownSide | null; after?: ShownSide | null };

interface ChangesView {
  sessionId: string | null;
  version: string | null;
  fetchedAt: number;
  loading: boolean;
  data: SessionChanges | null;
  error: string | null;
  html: string;
  renderKey: string;
}

interface ChangesDiff {
  file: string | null;
  listAt: number;
  stamp: string | null;
  loading: boolean;
  data: ChangesFileDiff | null;
  error: string | null;
  readCount: number;
}

// a commit, or the files not committed in a folder
interface ChangesGroup {
  id: string;
  commit: SessionChanges['commits'][number] | null;
  folder?: string | undefined;
  branch?: string | null | undefined;
  head?: string | null | undefined;
  repository?: number | null | undefined;
  parents?: string[];
  files: ChangesFile[];
  others: number;
  left: number;
  newBranch: string | null;
}

interface ShownChange {
  group: ChangesGroup;
  index: number;
  file: ChangesFile;
}

// ---- the graph beside the list (graph.js)
interface GraphLink {
  to: number;
  dashed: boolean;
}

interface GraphLine {
  from: number;
  to: number;
  part: 'pass' | 'in' | 'out';
  color: string;
  dashed: boolean;
}

interface GraphRow {
  lane: number;
  color: string;
  hollow: boolean;
  isShown: boolean;
  lines: GraphLine[];
}
