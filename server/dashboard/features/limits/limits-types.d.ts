// The usage limits, as the server answers them.
type UsageLimit = import('../../../lib/features/limits/limit-types').Limit;
type LimitsAgent = import('../../../lib/features/limits/limit-types').LimitsAgent;

type LimitsReadFailure = import('../../../lib/features/limits/limit-types').LimitsReadFailure;
type ReadNow = import('../../../lib/features/limits/limit-types').ReadNow;

interface LimitsView {
  limits: UsageLimit[] | null; // null: not read yet
  agents: LimitsAgent[] | null;
  error: string | null;
  reading: Set<string>; // the agents that are asked now
  failures: Map<string, LimitsReadFailure>; // agent → why its last Read now gave no values
  settingsError: string | null;
}

// one agent's card: its limits by provider; none: it reported nothing
interface LimitsCard {
  agent: string;
  setup: string | null; // the command that makes it give its limits
  readNow: ReadNow | null;
  providers: { provider: string; limits: UsageLimit[] }[];
}
