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
  answer: SessionChanges; // without the commits that a later one replaced
  files: Map<string, ComparedChange>; // by its path in the repository; one of another repository has that one's name before it
  isKnown: boolean; // git has something to say: a repository, or a commit
  areCommitsRead: boolean; // false: git no longer has one of them, so its files are not known
  left: number; // files not committed that the server left out
  notCommitted: number | null; // null: the folder could not be read
  others: number; // files not committed that are not from this session
  isPartial: boolean; // a part could not be read, or was left out
}

interface ComparedDiff {
  sessionId: string;
  data: ChangesFileDiff | null;
  error: string | null;
  loading: boolean;
  of: SessionChanges; // the list it was read for: a file not committed is read again with each new one
  codeHtml: string | null; // coloured once, when it is first drawn
}
