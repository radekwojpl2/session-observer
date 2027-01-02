// What an agent's folder gives the features: its manifest, its tools, its server hooks and its installer
// (docs/adding-an-agent.md).
import type { AgentProcess } from '../../building-blocks/process-types';
import type { ParentSession } from '../../building-blocks/event-types';
import type { Limit, LimitsReader, LimitsReadFailure } from '../../features/limits/limit-types';
import type { ContextUse, Session, SessionEvent, SessionEventData } from '../../features/sessions/session-types';

// what an agent may use of the features: agents take these types from here, never from a feature
export type { ContextUse, Limit, LimitsReader, LimitsReadFailure, ParentSession, Session, SessionEvent, SessionEventData };

// an object from outside (a transcript line, a plugin's event): what its fields hold is not known until a guard of
// building-blocks/json-guards.js says so, and any of them can be missing
export type Fields = Record<string, unknown>;

// an event an agent's reader makes; it gets its seq and category when it is ingested
export type NewEvent = Omit<SessionEvent, 'seq' | 'category' | 'agent'> & { agent?: string };

export type ToolRole = 'command' | 'subagentCall' | 'subagent' | 'question' | 'asyncQuestion' | 'task' | 'patch' | 'read' | 'edit';

export interface AgentTools {
  groups: Record<string, string[]>;
  roles: Partial<Record<ToolRole, string[]>>;
  pathFields: string[];
  shellOutputFields: string[];
}

export interface AgentManifest {
  id: string;
  name: string;
  shortName: string;
  color: { light: string; dark: string };
  command: string;
  capture: string;
  parentEnv: { session: string[]; toolCall?: string } | null;
  hookEnv?: string; // an environment variable that only the hooks it runs have, when it also runs another agent's hooks
  runtime: string;
  reportsContextWindow: boolean;
  contextWindow?: number;
  statusLineContext: boolean;
  autocompactBuffer: boolean;
  contextNoteKey: string | null;
  noSystemNoteKey?: string | null;
  instructionsInSystemPrompt?: boolean;
  limitsNoteKey: string; // when it reports its usage limits: a text of the Limits view
}

export interface Agent extends AgentManifest {
  tools: AgentTools;
}

// what the dashboard gets of it (publicAgents in agents/registry.js)
export interface PublicAgent extends Pick<Agent, 'id' | 'name' | 'shortName' | 'color' | 'tools' | 'reportsContextWindow' | 'autocompactBuffer' | 'contextNoteKey' | 'limitsNoteKey'> {
  events: string[]; // of the event contract, that its sessions can have
  noSystemNoteKey: string | null;
  instructionsInSystemPrompt: boolean;
}

// what readSessionFileRow works with (features/sessions/transcript-reader.js)
export interface SessionFileReader {
  seen: Set<string>;
  fresh: SessionEvent[];
  ingestEvent(event: NewEvent): Session;
  ingestAll(events: NewEvent[]): void;
  rememberStep(messageId: string, step: SessionEvent): void;
  stepOf(messageId: string): SessionEvent | undefined;
  addLateToolCalls(messageId: string, toolCalls: { id: string | null; name: string }[]): void;
}

// every agent has a Context view; the other hooks are for what it does differently (docs/adding-an-agent.md)
export interface AgentServerHooks {
  noteEvent?(event: SessionEvent): void;
  modelStepFrom?(event: SessionEvent): boolean;
  addStepUsage?(session: Session, step: SessionEvent): void;
  sessionFiles?(session: Session): { file: string; isSubagent: boolean }[];
  readSessionFileRow?(session: Session, row: unknown, isSubagentFile: boolean, read: SessionFileReader): void;
  afterSessionFilesRead?(): void; // to save once what the rows of one read gave
  readSessionName?(session: Session): void;
  readBeforeSubagentStart?: boolean;
  sessionContext(session: Session): SessionContext | NoContext;
  ownSessionFile?(session: Session): string | null | undefined;
  scratchpadOf?(data: SessionEventData): unknown;
  isOwnPrompt?(prompt: string): boolean;
  limitsReader?: LimitsReader; // how its limits are read when the user clicks Read now
  limitsSetup?(): string | null; // it gives its limits only after a setup: the command for it, or null when it is done
  reset?(): void;
  clearSession?(sessionId: string): void;
}

export interface AgentInstaller {
  isSetUp(env?: NodeJS.ProcessEnv): boolean;
  installed(env?: NodeJS.ProcessEnv): { root: string } | null;
  install(env?: NodeJS.ProcessEnv, options?: Record<string, unknown>): unknown;
  next: string;
}

// ---- the Context view (GET /api/context)

export interface Listed {
  name: string;
  description: string;
}

export interface ToolDefinition extends Listed {
  schema: unknown;
}

export interface InstructionFile {
  path: string;
  type: string | null;
  content: string;
}

export interface DeferredTools {
  tools: { name: string; loaded: boolean }[];
  failedMcp: { name: string; error: string }[];
}

// what the model is given before the conversation; null: not known, or none
export interface Prelude {
  system: string | null;
  tools: ToolDefinition[] | null;
  toolTokens?: number | undefined; // the size of all tool definitions, when the agent counts it and gives only their names
  instructions: InstructionFile[];
  skills: Listed[] | null;
  agents: Listed[] | null;
  mcp: Listed[] | null;
  deferred?: DeferredTools | null;
}

type Time = string | null;
export type TextItem = { kind: 'user' | 'meta' | 'summary' | 'text' | 'thinking'; ts: Time; text: string };
export type CallItem = { kind: 'call'; ts: Time; id?: string | null | undefined; name?: string | undefined; input: unknown };
export type ResultItem = { kind: 'result'; ts: Time; id?: string | null | undefined; error: boolean; text: string; agentId: string | null };
export type AttachmentItem = { kind: 'attachment'; ts: Time; type: string | null; role: 'sent' | 'pinned' | 'meta'; rendered: boolean; label: string; text: string };
export type StepItem = { kind: 'step'; ts: Time; model: string | null; out: number; ctx: number };
export type CompactItem = { kind: 'compact'; ts: Time; trigger: string | null; preTokens: number | null; postTokens?: number | null };

// the conversation, in order
export type ContextItem = TextItem | CallItem | ResultItem | AttachmentItem | StepItem | CompactItem;

// a content block of a request, as the page shows it; which fields it has depends on its type
export interface SentBlock {
  type: string;
  text?: string;
  signature?: number;
  id?: string | undefined;
  name?: string | undefined;
  input?: unknown;
  error?: boolean | undefined;
  description?: string;
  schema?: unknown;
}

// the messages of the latest request, as they were sent
export interface SentRequest {
  ts: Time;
  requests: number;
  model: string | null;
  edits: string[];
  firstChars: number | null;
  messages: { role: string; recorded: boolean; missing: boolean; blocks: SentBlock[] }[];
}

// the first step's context; cpt: characters per token, null when that is not plausible
export interface MeasuredSize {
  firstCtx: number;
  chars: number | null;
  cpt: number | null;
}

export interface SubagentContext extends Partial<Prelude> {
  type: string | null;
  description: string | null;
  toolUseId: string | null;
  items: ContextItem[];
}

export interface SessionContext extends Prelude {
  session: string;
  agent?: string;
  transcript: string | null;
  model: string | null;
  context: ContextUse | null;
  window: number | null;
  items: ContextItem[];
  subagents: Record<string, SubagentContext>;
  wire: SentRequest | null;
  measured: MeasuredSize | null;
}

export interface NoContext {
  error: string;
  missing?: boolean;
  transcript: string | null;
  session?: string;
}

// ---- in-process plugins and extensions (<agent>/translate.js, <agent>/capture/)

// the agent's own event, kept beside the contract event
export interface NativeEvent {
  event: string;
  data?: unknown;
}

export interface EmitOptions {
  native?: NativeEvent | null;
  parents?: ParentSession[];
  ts?: string | null;
}

// one event of an agent's hook command, translated (scripts/hook.js writes it); `data` has its session_id
export interface HookEvent {
  event: string;
  data: Fields;
  native: NativeEvent;
  ts: string | null; // when it happened; null: now
}
// null: an event to leave out
export type TranslateHook = (nativeEvent: string, payload: Fields, env: NodeJS.ProcessEnv) => HookEvent | null;

// writes one contract event
export type Emit = (eventName: string, sessionId: string, data: Fields, options?: EmitOptions) => unknown;

// scripts/hook.js, as the plugins load it
export interface HookScript {
  recordEvent(payload: Fields, eventName: string, agent: string, extraParents?: ParentSession[], native?: NativeEvent | null, ts?: string | null, agentProcess?: AgentProcess | null): unknown;
  ensureServer(node?: string): Promise<unknown>;
}
