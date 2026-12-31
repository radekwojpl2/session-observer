// The Compare view: what is measured of each session's events, and the rows it shows.

// a compared session's events and their measure; the fields come as they load
interface ComparedEntry {
  events?: DashboardEvent[];
  measure?: SessionMeasure;
  loading?: boolean;
  stale?: boolean;
  failed?: boolean; // the last load brought no events
  timer?: ReturnType<typeof setTimeout> | undefined;
  loadedAt?: number;
}

type SessionMeasure = ReturnType<typeof measureSessionEvents>;
// a session's measure, or null while its events load
type Measures = (SessionMeasure | null)[];
type ComparedTurn = SessionMeasure['turns'][number];

interface CompareStop {
  kind: string;
  seq: number;
  sub: boolean;
  failed: boolean;
  ms: number | null;
  group: string;
  tool: string;
  argument: string;
  label: string; // what its line shows: a command's description, or the command without what leads up to it
  isPath: boolean; // its argument is a file's path
  text: string;
  thinking: boolean;
  cost: number | null;
  compaction: MeasuredCompaction | null;
  again: boolean;
}

interface MeasuredCompaction {
  seq: number;
  ts: string;
  trigger: string | null;
  ms: number | null;
  before: number | null;
  after: number | null;
  known?: Set<string>; // while it is measured
  readAgain: Set<string>;
}

// the main agent's context at one of its model steps
interface ContextGrowthPoint {
  tokens: number;
  turnIndex: number; // -1: before the first prompt
  compactions: MeasuredCompaction[]; // those between the step before and this one
  callSeq: number | null; // the first tool call since the step before: its result is in the context now
}

interface ContextGrowth {
  points: ContextGrowthPoint[];
  compactionsAfter: MeasuredCompaction[]; // those after the last step
}

interface CompactedSession {
  list: MeasuredCompaction[];
  bySeq: Map<number, MeasuredCompaction>;
  againSeqs: Set<number>;
}

interface ToolStats {
  calls: number;
  failed: number;
}

interface MeasuredWork {
  waits: { start: number; end: number }[];
  interventions: number;
  failedCalls: number;
  retries: number;
  linesAdded: number;
  linesRemoved: number;
  tools: Record<string, ToolStats>;
}

interface FileEdit {
  tool: string;
  input: ToolInput;
  seq: number;
}

// ---- the rows of the view
interface CompareSetupRow {
  id: string;
  names: (session: DashboardSession, measure: SessionMeasure | null) => (string | null)[];
  keep?: boolean;
  needs?: string;
  unknownWhenEmpty?: boolean;
}
type CompareSetupCell = ReturnType<typeof compareSetupCells>[number];

interface CompareNumber {
  id: string;
  group: string;
  text?: undefined;
  value: (session: DashboardSession, measure: SessionMeasure | null) => number | null | undefined;
  format: (value: number) => string;
  lessIsBetter?: boolean;
  absolute?: boolean;
  needs?: string;
  partial?: (session: DashboardSession) => boolean;
}
// a word, not a number: compared, not measured
interface CompareWord extends Omit<CompareNumber, 'text' | 'value' | 'format'> {
  text: true;
  value: (session: DashboardSession, measure: SessionMeasure | null) => string | null;
  format: (value: string) => string;
}
type CompareMetric = CompareNumber | CompareWord;

interface CompareCell<Value = number | string> {
  value: Value | null;
  na: boolean;
  best: boolean;
  change: number | null;
  diff: number | null;
  verdict: string;
  partial: boolean;
  differs: boolean;
}

// a row as it is drawn; isSame: every session has the same, so Only differences hides it
interface CompareRow {
  key: string; // compareRowKey: a line of Differences goes to it
  group: string;
  labelHtml: string;
  title?: string;
  className?: string;
  values: string[];
  classNames?: string[];
  isSame: boolean;
}

// a line of Differences
interface CompareDifference {
  index: number; // the session's
  row: string;
  label: string;
  size: number;
  value: string;
  change: { cell: CompareCell; metric: CompareNumber } | { from: string }; // from: how A ended, when it is no number
}

interface ComparedFile {
  path: string;
  by: string[];
}

interface ComparedFileGroup {
  id: string;
  only?: number;
  rows: ComparedFile[];
}

interface CompareDrill {
  sessionId: string;
  seq: number;
}

type SessionUsage = DashboardSession['usage'];
