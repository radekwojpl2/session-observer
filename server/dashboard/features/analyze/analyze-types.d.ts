// The Analyze view: a session's export without its timeline, the reports agents sent back, and the preference profiles.
type AnalyzeReport = import('../../../lib/features/analyses/analysis-types').Report;
type SessionAnalyzeReport = import('../../../lib/features/analyses/analysis-types').SessionReport;

// what the view reads of the export (docs/export.md)
interface AnalyzedSession {
  title?: string;
  turns?: number;
  eventCount?: number;
  toolCalls?: number;
  failures?: number;
  costUsd?: number;
  compactions?: AnalyzedCompaction[];
}
interface AnalyzedCompaction {
  index: number;
  startTime: string;
  trigger?: string;
  turnBefore: number;
  turnAfter?: number;
  tokensBefore?: number;
  contextTokensAfter?: number;
}
type PickedCompaction = Pick<AnalyzedCompaction, 'index'>; // the picker gives its number only

interface AnalyzeView {
  sessionId: string | null;
  version: string | null;
  fetchedAt: number;
  loading: boolean;
  data: AnalyzedSession | null;
  error: string | null;
  html: string;
  renderKey: string;
}

interface OpenReport {
  sessionId: string;
  kind: string;
}

// who asks for a report, and what report they want (preferences/model.js)
interface AnalyzeProfile {
  id: string;
  name: string;
  about: string;
  priority: keyof PreferenceTexts['priorities'];
  types: ChangeType[];
  language: string;
  length: keyof PreferenceTexts['lengths'];
  layout: keyof PreferenceTexts['layouts'];
}

type PreferenceTexts = PageText['preferences'];
type ChangeType = keyof PreferenceTexts['types'];

// one of the prompts, as a card
interface AnalyzeCard {
  title: string;
  about: string;
  prompt?: string | null;
  picker?: string;
  note?: string;
  reportKind?: string | null;
}
