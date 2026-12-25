// The reports agents send back, as the API lists them.
export interface Report {
  kind: string;
  savedAt: string;
  bytes: number;
}

export interface SessionReport extends Report {
  sessionId: string;
}
