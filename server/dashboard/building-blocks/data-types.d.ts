// What the server sends the page, by the types the server itself is checked with (server/lib/).
type DashboardSession = import('../../lib/features/sessions/session-types').SessionSummary;
type DashboardEvent = import('../../lib/features/sessions/session-types').SessionEvent;
type OlderDays = Pick<import('../../lib/features/event-log/event-log-types').LogHistory, 'loadedFrom' | 'olderDays'>;

// the first message of the live updates
interface ServerHello {
  version: string;
  canPictureWindows: boolean;
  startedAt: number;
}
