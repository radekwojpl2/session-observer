// What GET /api/update answers.
export interface UpdateStatus {
  version: string | null;
  channel: string;
  dev: boolean;
  newer: string | null;
  command: string;
}
