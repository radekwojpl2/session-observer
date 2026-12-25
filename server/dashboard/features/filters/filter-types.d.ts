// What the project filter reads of a session; until the page has an event's session, only the event's folder is known.
type FilteredSession = Pick<DashboardSession, 'cwd'>;
