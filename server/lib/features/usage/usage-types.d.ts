// What GET /api/usage answers.
import type { ModelUsage } from '../sessions/session-types';

export interface DayRange {
  from: string;
  to: string;
  fromTime: number;
  toTime: number;
}

export interface UsageDay {
  day: string;
  session: string;
  tags: string[];
  prompts: number;
  models: Record<string, Partial<ModelUsage>>;
}

export interface UsageOfDays {
  from: string;
  to: string;
  timeZone: string;
  days: UsageDay[];
}
