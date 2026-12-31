// The usage limits that agents report (features/limits), in one shape for all of them.
export type LimitSource = 'statusLine' | 'transcript' | 'rollout' | 'headers' | 'error' | 'command';

// an agent on this machine, for the Limits view
export interface LimitsAgent {
  agent: string;
  setup: string | null; // the command that makes it give its limits; null: nothing to set up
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
