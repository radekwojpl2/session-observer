// What the data folder holds, as GET /api/storage answers.

export interface Size {
  bytes: number;
  files: number;
}

export interface EntrySize extends Size {
  name: string;
}

export interface LogDay {
  day: string;
  bytes: number;
  files: { name: string; bytes: number; agent: string | null }[];
}

export interface AgentSize {
  agent: string;
  bytes: number;
  sessions: number;
}

export interface AgentLocation {
  agent: string;
  sessions: number;
  folder: string | null;
}

export interface StorageUse {
  dataDir: string;
  logDir: string;
  keepDays: number;
  keptFrom: string | null;
  today: string;
  days: { day: string; bytes: number; sessions: number; pinned: number }[];
  agents: AgentSize[];
  reports: Size;
  other: EntrySize[];
  locations: AgentLocation[];
}
