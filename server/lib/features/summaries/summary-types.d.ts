// What the model said of a session, as summaries.json keeps it (summaries-repository.js).

// upTo: the time of the last event it read; at: when it was made
interface SummaryPart {
  turn: number;
  upTo: string | null;
  at: string;
}

// made when a turn ended
export interface SummaryResult extends SummaryPart {
  outcome: string;
  line: string;
  about: string;
}

// made while a turn ran
export interface SummaryProgress extends SummaryPart {
  headline: string;
  task: string;
  steps: { text: string; now: boolean }[];
}

export interface TurnName {
  turn: number;
  promptAt: string | null;
  name: string;
}

// which model wrote it, and in which language
export interface WrittenBy {
  model: string | null;
  language: string;
}

export interface SummaryEntry extends Partial<WrittenBy> {
  id: string;
  result?: SummaryResult;
  progress?: SummaryProgress;
  turns?: TurnName[];
}
