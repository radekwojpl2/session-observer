// The recorder that puts events into the log (event-recorder.js), as the hook and the agents' in-process plugins use it.
import type { LoggedEvent, ParentSession } from './event-types';

export type Environment = Record<string, string | undefined>;

// the environment variables an agent puts its session's id (and maybe the tool call's) into
export interface ParentSource {
  agent: string;
  session?: string[];
  toolCall?: string;
}

type Data = Record<string, unknown>;

export interface RecordOptions {
  sessionId?: string | null;
  native?: { event: string; data?: unknown } | null; // the agent's own event, before the translation
  parents?: ParentSession[];
  ts?: string | null;
  pid?: number | null;
  pidStarted?: number | null;
  pidMissing?: string | null;
}

export type RecordNamed = (sessionId: string, fields?: Data, options?: RecordOptions) => LoggedEvent | null;

export interface Recorder {
  record(eventName: string, data: Data | null | undefined, options?: RecordOptions): LoggedEvent | null;
  sessionStart: RecordNamed;
  prompt(sessionId: string, prompt: string, fields?: Data, options?: RecordOptions): LoggedEvent | null;
  toolCall: RecordNamed;
  toolResult: RecordNamed;
  toolFailed: RecordNamed;
  permission: RecordNamed;
  subagentStart: RecordNamed;
  subagentStop: RecordNamed;
  modelStep: RecordNamed;
  modelText: RecordNamed;
  instructions: RecordNamed;
  compact(sessionId: string, phase: string, fields?: Data, options?: RecordOptions): LoggedEvent | null;
  stop: RecordNamed;
  sessionEnd: RecordNamed;
  passThrough(sessionId: string, nativeEvent: string, nativeData?: unknown, options?: RecordOptions): LoggedEvent | null;
}
