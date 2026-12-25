// The optional model: its settings, its requests and its answers.

export interface ModelSettings {
  provider: string;
  url: string;
  model: string;
  key: string; // never sent to the page
  contextTokens: number;
  language: string;
}

export interface Message {
  role: 'system' | 'user';
  content: string;
}

// how the last request went
export interface ModelStatus {
  state: string;
  message: string;
  at: string | null;
  ms: number | null;
}

// what GET /api/model answers
export interface ModelState extends Omit<ModelSettings, 'key'> {
  hasKey: boolean;
  on: boolean;
  local: boolean;
  providers: Record<string, string>;
  contextLimits: { min: number; max: number };
  status: ModelStatus;
  queued: number;
}

// what a request that failed throws: a ModelError (model-client.js) has a kind
export interface Failure {
  kind?: string;
  message: string;
}

export interface Connection {
  url: string;
  key: string;
  model: string;
}

export interface ChatRequest extends Connection {
  messages: Message[];
  maxTokens?: number | undefined;
  timeoutMs: number;
  signal?: AbortSignal | undefined;
}

export interface Answer {
  text: string;
  tokens: { input: unknown; output: unknown } | null;
}

export interface AskOptions {
  maxTokens?: number;
  timeoutMs?: number;
}

export interface StreamOptions extends AskOptions {
  signal?: AbortSignal;
  onText: (text: string) => void;
}

// a request in the queue
export interface Job {
  key: string;
  run: () => Promise<unknown>;
  promise: Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
  first?: boolean;
}

export type SettingsListener = (settings: ModelSettings, before: ModelSettings) => void;

export interface TestResult {
  ok: boolean;
  reply?: string;
  ms?: number;
  kind?: string;
  message?: string;
}

// the models a provider serves, or why they can't be listed
export type ListedModels = { models: string[]; failed?: undefined } | { models?: undefined; failed: { kind: string; message: string } };

// what a prompt is built for
export interface PromptOptions {
  contextTokens: number;
  language: string;
}
