// A chip of the Chat view: a tool call, a subagent, or a call that was denied.
interface ChatChip {
  classes?: string;
  seqs?: number | string;
  color?: string;
  icon: string;
  kind: string;
  body: string;
  took?: string;
}
