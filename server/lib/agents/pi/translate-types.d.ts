// What pi's translation (translate.js) works with; omp uses it too.
import type { Emit, Limit } from '../kit/agent-types';

export interface PiTranslatorOptions {
  agent: string;
  emit: Emit;
  api?: unknown;
  onSessionStart?: () => void;
  noteLimit?: (limit: Limit) => void;
  env?: NodeJS.ProcessEnv;
}

// (event, ctx, api), as pi and omp call an extension's handler
export type PiHandlers = Record<string, (event?: unknown, ctx?: unknown, api?: unknown) => unknown>;

export interface ActiveTool {
  name: string;
  description: string;
  schema: unknown;
  mcp_server: string | null;
}
