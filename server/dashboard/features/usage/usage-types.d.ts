// The Usage view (GET /api/usage): the days, grouped.
type UsageAnswer = import('../../../lib/features/usage/usage-types').UsageOfDays;
type UsageGrouping = 'agent' | 'model' | 'project' | 'topic';
type ModelUsage = import('../../../lib/features/sessions/session-types').ModelUsage;

interface UsageView {
  period: number;
  grouping: string;
  measure: string;
  answer: UsageAnswer | null;
  error: string | null;
  loading: boolean;
  stale: boolean;
  lastLoadAt: number;
  timer: ReturnType<typeof setTimeout> | 0;
  midnightTimer: ReturnType<typeof setTimeout> | 0;
}

interface UsageTotals extends ModelUsage {
  prompts: number;
  sessions: Set<string>;
}

interface UsageRow {
  day: string;
  session: string;
  sessionInfo: DashboardSession;
  model: string;
  usage: Partial<ModelUsage>;
}

interface UsageGroup {
  key: string;
  label: string;
  totals: UsageTotals;
}

// a series of the chart: a group, or "Other" (no totals of its own)
interface UsageSeries {
  key: string;
  label: string;
  totals: UsageTotals | null;
}

interface UsageDayTotals {
  day: string;
  total: UsageTotals;
  bySeries: Map<string, UsageTotals>;
}

type UsageSummary = NonNullable<ReturnType<typeof usageSummary>>;
type TopicSummary = ReturnType<typeof topicSummary>;
