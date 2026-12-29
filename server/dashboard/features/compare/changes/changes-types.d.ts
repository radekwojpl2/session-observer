// The Changes tab of Compare: what git has of each session (features/changes reads one session, this up to 3).

// a file as one commit has it, or as it is not committed in a folder
interface ComparedChangeEntry {
  group: ChangesGroup;
  file: ChangesFile;
}

// a file over all the commits of a session; its lines are their sum
interface ComparedChange {
  status: string;
  added: number;
  removed: number;
  isCounted: boolean; // false: a secret or binary file, whose lines are not counted
  entries: ComparedChangeEntry[]; // the newest first; the ones not committed before
}

interface ComparedChanges {
  answer: SessionChanges;
  files: Map<string, ComparedChange>; // by its path in the repository
  isKnown: boolean; // git has something to say: a repository, or a commit
  notCommitted: number | null; // null: the folder could not be read
  others: number; // files not committed that are not from this session
  isPartial: boolean; // a part could not be read, or was left out
}

interface ComparedDiff {
  data: ChangesFileDiff | null;
  error: string | null;
  loading: boolean;
  of: SessionChanges; // the list it was read for: a file not committed is read again with each new one
  codeHtml: string; // coloured once
}
