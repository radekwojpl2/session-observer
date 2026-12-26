// The types of the server (server/lib/) that the page uses stand beside others that name Node's. The page has no Node, so
// these are empty: enough to read those files, and no use to a dashboard script.
declare module 'child_process' {
  export interface ChildProcessByStdio<In, Out, Err> {}
}
declare module 'stream' {
  export interface Readable {}
  export interface Writable {}
}
declare namespace NodeJS {
  interface ProcessEnv {}
  interface Timeout {}
}
interface Buffer {}
