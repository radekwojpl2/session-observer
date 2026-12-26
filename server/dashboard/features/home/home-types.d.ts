// Home: the projects, the heads of its sections, and the timeline.
interface HomeProject {
  path: string;
  name: string;
  isTwin: boolean;
  sessions: DashboardSession[];
}

// the states the numbers at the top count
type HomeState = Extract<SessionActivity, 'needsYou' | 'working' | 'yourTurn' | 'idle'>;

// what the timeline's switch offers: the whole range, or the last hours
type HomeSpan = 'all' | '6' | '1';

// the sessions the timeline shows, and how many finished ones it folds away
interface FoldedSessions {
  kept: DashboardSession[];
  folded: number;
}

interface HomeSectionHead {
  title: string;
  count: number | string;
  extra?: string;
  summary?: string;
  tile?: boolean;
  hint?: string;
}

interface TimelineAxis {
  from: number;
  to: number;
  marks: { at: number; label: string }[];
}
