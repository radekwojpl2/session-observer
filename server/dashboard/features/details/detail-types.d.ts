// The Details panel: a turn's events as rows, and the card of an opened one.
type EventCard = (event: DashboardEvent, turn: DashboardTurn, data: DashboardEventData, fields: PageText['fields']) => string;

// a tool call of a model step, and the hook events that belong to it
interface StepCall {
  name: string;
  call?: DashboardEvent;
  result?: DashboardEvent;
  matchedByOrder?: boolean;
}

interface EventRowOptions {
  detail?: unknown;
  written?: string | null;
  ts?: string;
  project?: string | false;
  duration?: boolean;
}
