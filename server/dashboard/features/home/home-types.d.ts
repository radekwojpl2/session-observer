// Home: the projects, the heads of its sections, and the timeline.
interface HomeProject {
  path: string;
  name: string;
  isTwin: boolean;
  sessions: DashboardSession[];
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
