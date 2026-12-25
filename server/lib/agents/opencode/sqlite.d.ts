// The part of node:sqlite (Node 22.5 or later) that the Context view uses; the types of Node 18 do not have it.
declare module 'node:sqlite' {
  type Row = Record<string, unknown>;
  export class DatabaseSync {
    constructor(file: string, options?: { readOnly?: boolean });
    prepare(sql: string): { all(...values: unknown[]): Row[]; get(...values: unknown[]): Row | undefined };
    close(): void;
  }
}
