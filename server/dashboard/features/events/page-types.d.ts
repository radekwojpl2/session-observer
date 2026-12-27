// The events as the page reads them, the turns it makes of them, and what is loaded, selected and shown.

// ---- events: the server's (building-blocks/data-types.d.ts), and what the page works out once and keeps on them
interface DashboardEvent extends Omit<SentEvent, 'data'> {
  data: DashboardEventData;
  _t?: number; // eventTime
  _group?: string | null; // toolGroupOfEvent
  _techs?: string[]; // techsOfEvent
  _search?: string; // searchTextOfEvent
}

// The contract leaves a tool's input and answer, and some fields only one agent sends, as they came (unknown). These
// are the fields the page reads of them, as the agents' tools name them; any of them can be missing.
type SentEventData = Omit<SentEvent['data'], 'tool_input' | 'tool_response' | 'tool_calls' | 'tools' | 'tool_ids' | 'tokens' | 'model' | 'effort' | 'error'>;
interface DashboardEventData extends SentEventData {
  tool_input?: ToolInput | null;
  tool_response?: string | ToolAnswer | null;
  tool_calls?: { tool_name: string; tool_input?: ToolInput | null; tool_use_id?: string }[] | null;
  tools?: string[] | null;
  tool_ids?: string[] | null;
  tokens?: StepTokens | null;
  model?: string | null;
  effort?: string | { level?: string } | null;
  error?: string | { message?: string } | null;
  // a change of the model
  from_model?: string | null;
  requested_model?: string | null;
  context_tokens?: number | null;
  prompt_cache_warm?: boolean | null;
  estimated_cache_write_usd?: number | string | null;
  // the other events
  event?: string | null;
  path?: string | null;
  files?: string[] | null;
  name?: string | null;
  directory?: string | null;
  worktree_path?: string | null;
  old_cwd?: string | null;
  new_cwd?: string | null;
  description?: string | null;
  task?: { subject?: string } | null;
  content?: unknown;
  final?: boolean | null;
  index?: number | null;
  background_tasks?: unknown;
  session_crons?: unknown;
}

interface StepTokens {
  input?: number;
  output?: number;
  cache_read?: number;
  cache_write?: number;
  cache_write_1h?: number;
  context?: number;
}

interface ToolAnswer {
  [field: string]: unknown;
  error?: string;
  // a shell command
  stdout?: string;
  stderr?: string;
  interrupted?: boolean;
  // a file read or changed
  type?: string;
  file?: { filePath?: string; content?: string; startLine?: number; numLines?: number; totalLines?: number };
  filePath?: string;
  userModified?: boolean;
  // a subagent
  status?: string;
  agentId?: string;
  resolvedModel?: string;
  isAsync?: boolean;
  content?: { text?: string }[] | string;
  result?: string;
  // a question
  answers?: Record<string, unknown>;
}

interface ToolInput {
  [field: string]: unknown;
  command?: string;
  description?: string;
  prompt?: string;
  subagent_type?: string;
  model?: string;
  skill?: string;
  name?: string;
  subject?: string;
  query?: string;
  url?: string;
  // the file tools, as each agent names their fields
  file_path?: string;
  notebook_path?: string;
  path?: string;
  pattern?: string;
  glob?: string;
  type?: string;
  content?: unknown;
  edits?: TextEditInput[];
  old_string?: unknown;
  new_string?: unknown;
  oldText?: unknown;
  newText?: unknown;
  oldString?: unknown;
  newString?: unknown;
  replace_all?: boolean;
  replaceAll?: boolean;
  questions?: { question: string; options?: { label: string; description?: string }[] }[];
}
type TextEditInput = Pick<ToolInput, 'old_string' | 'new_string' | 'oldText' | 'newText' | 'oldString' | 'newString'>;

// one of the replacements a call makes in a file
interface TextEdit {
  before: unknown;
  after: unknown;
}

// ---- turns (model/turns.js): a prompt and all until the next one
interface DashboardTurn {
  key: string;
  sessionId: string;
  start: string;
  end: string;
  prompt: string | null; // null for a prelude: what happened before a prompt
  awaitingPrompt: boolean;
  events: DashboardEvent[];
  toolCount: number;
  stepCount: number;
  problemCount: number;
  compactions: number;
  compacting: boolean;
  abandonedCompactions: Set<number>;
  toolGroupCounts: Record<string, number>;
  answer: string | null;
  done: boolean;
  failed: boolean;
  interrupted?: boolean;
  outputTokens: number;
  toolMs: number;
}

// ---- the page (model/state.js)
interface PageState {
  sessions: Map<string, DashboardSession>;
  history: OlderDays;
  events: DashboardEvent[];
  scope: string;
  selectedTurnKey: string | null;
  openEventSeqs: Set<number>;
  rangeMs: number;
  sessionOrder: string;
  searchText: string;
  group: string;
  category: string;
  onlyProblems: boolean;
  agent: string;
  project: string;
  frozen: boolean;
  frozenEvents: DashboardEvent[];
  frozenSessions: Map<string, DashboardSession> | null;
  frozenAt: number | null;
  eventsMissed: boolean;
  sessionsLoaded: boolean;
  connected: boolean;
  connectionLostAt: number | null;
  lastUpdateAt: number | null;
  serverStartedAt: number | null;
  canPictureWindows: boolean | null;
  theme: string;
  view: string;
}

// what runs now (model/activity.js)
// what an event says, for rows, tooltips and stops (model/meaning.js)
type DescribeEvent = (data: DashboardEventData) => [label: string, detail: unknown];

interface PageActivity {
  countsByGroup: Record<string, number>;
  runningTools: Map<string, { group: string; start: number; sessionId: string }>;
  runningSubagents: Map<string, { sessionId: string; start: number }>;
  busySessions: Set<string>;
}

type SessionActivity = 'needsYou' | 'working' | 'yourTurn' | 'idle' | 'inactive' | 'ended';
type SessionWait = DashboardSession['needsYou'][number];

// a context size for a badge (model/context-window.js)
type ContextSize = ReturnType<typeof contextSize>;
