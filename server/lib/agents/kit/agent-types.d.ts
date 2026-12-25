// What an agent's folder gives the features: its manifest, its tools, its server hooks and its installer
// (docs/adding-an-agent.md).
import type { Session, SessionEvent, SessionEventData } from '../../features/sessions/session-types';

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
  runtime: string;
  reportsContextWindow: boolean;
  contextWindow?: number;
  statusLineContext: boolean;
  autocompactBuffer: boolean;
  contextNoteKey: string | null;
  noSystemNoteKey?: string | null;
  instructionsInSystemPrompt?: boolean;
}

export interface Agent extends AgentManifest {
  tools: AgentTools;
}

// what readSessionFileRow works with (features/sessions/transcript-reader.js)
export interface SessionFileReader {
  seen: Set<string>;
  fresh: SessionEvent[];
  ingestEvent(event: SessionEvent): Session;
  ingestAll(events: SessionEvent[]): void;
  rememberStep(messageId: string, step: SessionEvent): void;
  stepOf(messageId: string): SessionEvent | undefined;
  addLateToolCalls(messageId: string, toolCalls: { id: string; name: string }[]): void;
}

export interface AgentServerHooks {
  noteEvent?(event: SessionEvent): void;
  modelStepFrom?(event: SessionEvent): boolean;
  addStepUsage?(session: Session, step: SessionEvent): void;
  sessionFiles?(session: Session): { file: string; isSubagent: boolean }[];
  readSessionFileRow?(session: Session, row: unknown, isSubagentFile: boolean, read: SessionFileReader): void;
  readSessionName?(session: Session): void;
  readBeforeSubagentStart?: boolean;
  sessionContext?(session: Session): unknown;
  ownSessionFile?(session: Session): string | null | undefined;
  scratchpadOf?(data: SessionEventData): unknown;
  reset?(): void;
  clearSession?(sessionId: string): void;
}

export interface AgentInstaller {
  isSetUp(env?: NodeJS.ProcessEnv): boolean;
  installed(env?: NodeJS.ProcessEnv): { root: string } | null;
  install(env?: NodeJS.ProcessEnv, options?: Record<string, unknown>): unknown;
  next: string;
}
