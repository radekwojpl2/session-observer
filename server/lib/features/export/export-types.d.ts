// One session as one JSON document (session-export.js). docs/export.md describes every field for its readers.

// what the options ask for: part of the timeline, or no tool output
export interface ExportOptions {
  withoutOutput?: boolean;
  turns?: { from: number; to: number };
  compaction?: number;
}

// the token counts of a model step or of a session
export interface TokenCounts {
  input?: unknown;
  output?: unknown;
  cache_read?: unknown;
  cache_write?: unknown;
  cache_write_1h?: unknown;
  context?: unknown;
}

// a node of the timeline before it has its turn; which fields it has depends on its type
export interface NodeFields {
  type: string;
  startTime?: string;
  endTime?: string;
  durationMs?: number | null | undefined;
  subagentId?: string | null;
  // Prompt, ModelText
  text?: string | null;
  kind?: string | null;
  // ToolCall
  id?: string | null;
  tool?: string | null;
  input?: unknown;
  output?: unknown;
  outputChars?: number;
  status?: string;
  error?: unknown;
  interrupted?: boolean | null | undefined;
  // ModelStep
  tokens?: { contextTokens?: unknown };
  // Event
  eventName?: string;
  details?: Record<string, unknown>;
}

export interface TimelineNode extends NodeFields {
  turn: number;
}

export interface CompactionFields extends NodeFields {
  index: number;
  trigger?: string | null | undefined;
  customInstructions?: string;
  tokensBefore?: unknown;
  contextTokensAfter?: unknown;
  turnBefore: number;
  turnAfter?: number;
  summary?: string | undefined;
}

export type CompactionNode = CompactionFields & { turn: number };

// a node without the fields that are not known
export type Known<Node> = {
  [Name in keyof Node as null extends Node[Name] ? never : undefined extends Node[Name] ? never : Name]: Node[Name];
} & {
  [Name in keyof Node as null extends Node[Name] ? Name : undefined extends Node[Name] ? Name : never]?: NonNullable<Node[Name]>;
};

export interface ExportDocument {
  format: string;
  about: string;
  docs: string;
  id: string;
  workingDirectory?: string;
  parentSession?: { agent: string; id: string };
  // the totals the Analyze view shows; an unknown one is left out
  title?: string;
  turns?: number;
  eventCount?: number;
  toolCalls?: number;
  failures?: number;
  costUsd?: number;
  compactions?: Omit<CompactionFields, 'type' | 'summary'>[];
  timeline: TimelineNode[];
  [field: string]: unknown;
}

// as the API answers it: withInspectLinks (session-export.js)
export type SentExport = ExportDocument & { inspect: { turn: string; toolCall: string } };

export type ExportResult = { status: 200; document: ExportDocument; error?: undefined } | { status: 400 | 404 | 500; document?: undefined; error: string };
