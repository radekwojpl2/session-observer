// The event log on disk, as its service and the Storage dialog use it.

export interface LogHistory {
  loadedFrom: string | null; // null: every day is loaded
  olderDays: number;
  loadDays: number;
}

// what removeDaysBefore() deleted (event-log-repository.js)
export interface RemovedFiles {
  days: string[];
  names: string[];
  bytes: number;
  keptPinned: number;
  failed: string[];
}

// the same in numbers, as the API answers
export interface DeletedDays {
  days: number;
  sessions: number;
  bytes: number;
  keptPinned: number;
  failed: number;
}
