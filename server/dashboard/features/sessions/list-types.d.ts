// The sessions list.
// what a row shows beside the session's name
interface SessionRowParts {
  agent: boolean;
}

// why Focus failed, and where its button was
type FocusPlace = 'list' | 'pin' | 'view';
interface FocusFailure {
  id: string;
  place: FocusPlace;
  text: string;
}

interface SessionLinkIndex {
  sessions: Map<string, DashboardSession>;
  byParent: Map<string, DashboardSession[]>;
  byCall: Map<string, DashboardSession[]>;
}
