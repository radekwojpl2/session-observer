// The usage limits that agents report (features/limits), in one shape for all of them.
export type LimitSource = 'statusLine' | 'transcript' | 'rollout' | 'headers' | 'error' | 'command';

// an agent on this machine, for the Limits view
export interface LimitsAgent {
  agent: string;
  setup: string | null; // the command that makes it give its limits; null: nothing to set up
  readNow: ReadNow | null; // null: there is no way to ask it
}

// Read now, off until the user turns it on for the agent
export interface ReadNowSetting {
  on: boolean;
  keyVariable: string; // the environment variable that holds the key, for an address; '' when none is named
}
export interface ReadNow extends ReadNowSetting {
  kind: 'program' | 'address';
  target: string; // the command it starts, or the address it asks
  keyVariableExample: string; // the usual name of that variable, or ''
}

// how an agent's limits are read on request (agents/<agent>/read-limits.js)
export interface LimitsReader {
  kind: ReadNow['kind'];
  target: string;
  keyVariableExample?: string;
  read(keyVariable: string): Promise<ReadNowResult>; // made with limitsReader of agents/kit/read-limits.js
}
export interface LimitsReadFailure {
  kind: 'off' | 'notInstalled' | 'notLoggedIn' | 'timeout' | 'noKey' | 'keyRefused' | 'noLimits' | 'failed';
  message: string;
}
export interface ReadNowResult {
  limits: Limit[];
  failure: LimitsReadFailure | null;
}

export interface Limit {
  agent: string;
  provider: string; // 'anthropic', 'openai', 'opencode-go'…
  id: string; // '5h', '7d', 'month', 'spend', or the agent's own id
  windowMinutes: number | null;
  usedPercent: number | null; // 0 to 100, or more; null: not known
  resetsAt: string | null; // ISO time
  reached: boolean; // the agent said that the limit stopped it
  source: LimitSource;
  readAt: string; // ISO time the agent reported it
}
