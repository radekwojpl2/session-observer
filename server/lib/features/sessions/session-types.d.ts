// A session in memory (sessions.js builds it from its events), its events, and what the API sends for it.
import type { AnyEventData, LoggedEvent } from '../../building-blocks/event-types';
import type { SessionCost } from '../cost/cost-types';
import type { GitCall, GitLookup, GitWork } from '../git/git-types';
import type { SummaryProgress, SummaryResult } from '../summaries/summary-types';

// what an event says; the fields after the contract's are read from some agents' events, and the contract has not named them
export type SessionEventData = AnyEventData & {
  to_model?: string | null; // a model switch
  scratchpad_dir?: unknown;
  model_context_window?: unknown;
  custom_instructions?: string | null; // a compaction's
  tokens_before?: number | null;
  compact_summary?: string | null;
};

// an event in memory; seq and category are set when sessions.js takes it in
export type SessionEvent = Omit<LoggedEvent, 'data'> & {
  data: SessionEventData;
  seq: number;
  category: string;
  cost_usd?: number | null; // a ModelStep's (features/cost); null: its model has no price
  duration_ms?: number; // a tool result's
};

export interface ContextUse {
  tokens: number;
  window: number;
  pct: number;
  ts?: string | undefined; // not there when the agent's file has no time
  model?: string | null; // not there: the session's
}

// the context window an agent's status line reported
export interface ObservedContext {
  model: string;
  window: number;
}

export interface ContextCrossing {
  threshold: number;
  tokens: number;
  window: number;
  pct: number;
  change: number | null;
  seq: number;
  ts: string;
}

// what a session waits on you for
export interface Wait {
  key: string;
  kind: 'permission' | 'question' | 'mcp';
  tool: string | null;
  text: string;
  since: string;
  agentId: string | null;
  agentType: string | null;
}

export interface Subagent {
  id: string;
  type: string | null;
  callId: string | null;
  description: string;
  background: boolean;
  started: string;
  ended: string | null;
}

// a call that starts a subagent, until its SubagentStart
export interface SubagentCall {
  toolUseId?: string | null;
  type?: string | null;
  description: string;
  background: boolean;
}

// an agent session this one may have been started from
export interface ParentCandidate {
  agent: string | null;
  id: string;
  callId: string | null;
}

export interface ParentLink {
  id: string;
  agent: string;
  callId: string | null;
}

export interface ModelUsage {
  usd: number;
  unpriced: number;
  steps: number;
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
}

export interface UsageSlot {
  prompts: number;
  models: Record<string, ModelUsage>;
}

export interface TokenTotals {
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
  turns: number;
  models: Record<string, number>;
}

// a program that still runs after its agent stopped
export interface LeftRunning {
  pid: number;
  started: number | null;
}

// a stretch a session was active in, in ms
export type ActiveSpan = [start: number, end: number];

type Counts = Record<string, number>;

// what each field holds: newSession() in sessions.js
export interface Session {
  id: string;
  agent: string;
  cwd: string | null;
  scratchpad: string | null;
  started: string | null;
  last: string | null;
  ended: boolean;
  endReason: string | null;
  model: string | null;
  permission_mode: string | null;
  transcript_path: string | null;
  source: string | null;
  pid: number | null;
  pidStarted: number | null;
  pidAt: string | null;
  processGone: boolean;
  processTakenOver: boolean;
  endedAt: string | null;
  effort: string | null;
  efforts: (string | null)[];
  lastPrompt: string | null;
  activeSpans: ActiveSpan[];
  lastReply: string | null;
  firstPrompt: string | null;
  agentTitle: string | null;
  turns: number;
  busy: boolean;
  subagents: number;
  lastTool: { name: string; arg: string; ts: string } | null;
  promptAt: string | null;
  agentType: string | null;
  counts: Counts;
  tools: Counts;
  skills: Counts;
  mcp: Counts;
  agents: Counts;
  toolMs: number;
  toolCalls: number;
  failures: number;
  failedCalls: number;
  modelSteps: number;
  usage: TokenTotals;
  cost: SessionCost;
  usageSlots: Record<string, UsageSlot>;
  context: ContextUse | null;
  observedContext: ObservedContext | null;
  contextCrossings: ContextCrossing[];
  needsYou: Wait[];
  subagentList: Subagent[];
  parentCandidates: ParentCandidate[] | null;
  parentsChanged?: boolean;
  events: SessionEvent[];
  droppedEvents: number;
  latestInstructions: SessionEvent | null;
  pendingToolStarts: Map<string, number>;
  subagentDescriptionsWaiting: SubagentCall[];
  subagentCalls: Set<string>;
  leftRunning: LeftRunning[];
  git: GitWork | null;
  gitCalls: Map<string, GitCall>;
  gitLookups: GitLookup[];
}

export type Sessions = Map<string, Session>;

// what stays in the server: the events, and what only the trackers use
type ServerOnly = 'events' | 'usageSlots' | 'latestInstructions' | 'pendingToolStarts' | 'subagentDescriptionsWaiting' | 'parentCandidates'
  | 'subagentCalls' | 'parentsChanged' | 'gitCalls' | 'gitLookups' | 'pid' | 'pidStarted' | 'pidAt' | 'processGone' | 'processTakenOver'
  | 'endedAt' | 'leftRunning';

export interface ModelSummary {
  model: string | null;
  result: Omit<SummaryResult, 'upTo'> | null;
  progress: Omit<SummaryProgress, 'upTo'> | null;
  turns: { promptAt: string | null; name: string }[];
}

export interface TagFields {
  tags: string[];
  tagInfo: { by: string; turn: number | null; at: string; model?: string | null | undefined } | null;
}

// a session as GET /api/sessions and the live updates send it
export interface SessionSummary extends Omit<Session, ServerOnly>, TagFields {
  title: string | null;
  pinned: boolean;
  parent: ParentLink | null;
  eventCount: number;
  running: number;
  modelSummary: ModelSummary | null;
  leftRunning: number;
  agentOpen: boolean;
  agentGone: boolean;
  canFocus: boolean;
  canPicture: boolean;
}
