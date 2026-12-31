// The usage limits, as the server answers them.
type UsageLimit = import('../../../lib/features/limits/limit-types').Limit;
type LimitsAgent = import('../../../lib/features/limits/limit-types').LimitsAgent;

interface LimitsView {
  limits: UsageLimit[] | null; // null: not read yet
  agents: LimitsAgent[] | null;
  error: string | null;
}

// one agent's card: its limits by provider; none: it reported nothing
interface LimitsCard {
  agent: string;
  setup: string | null; // the command that makes it give its limits
  providers: { provider: string; limits: UsageLimit[] }[];
}
