// What Compare reads for each session beside its events, by the name of the source.
interface CompareSourceData {
  context: ComparedContext;
}
type CompareSourceName = keyof CompareSourceData;

interface CompareSource<Data> {
  data: Data | null;
  error: string | null;
  loading: boolean;
  last: string | null; // the session's last event when it was read
}

// session id → what is kept of its answer
type CompareSources = { [Name in CompareSourceName]: Map<string, CompareSource<CompareSourceData[Name]>> };
type CompareSourceReads = { [Name in CompareSourceName]: (session: DashboardSession) => Promise<CompareSourceData[Name]> };

// what fills a session's context at its last model step: only the numbers of its conversation
interface ComparedContext {
  tokens: number | null; // null: no model step yet, or no transcript here
  window: number | null;
  parts: Record<string, number | null>; // a category's tokens; null: the transcript does not have it
  hasPrompt: boolean; // else Messages has the system prompt and the tools in it
  isMissing: boolean; // the transcript is not on this machine
}
