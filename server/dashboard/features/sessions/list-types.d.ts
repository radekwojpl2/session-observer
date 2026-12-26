// The sessions list.
// what a row shows beside the session's name
interface SessionRowParts {
  agent: boolean;
}

interface SessionLinkIndex {
  sessions: Map<string, DashboardSession>;
  byParent: Map<string, DashboardSession[]>;
  byCall: Map<string, DashboardSession[]>;
}
