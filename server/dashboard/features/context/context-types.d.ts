// The Context view: a session's conversation as the server reads it from the transcript, and the messages, turns and
// cards made of it.
type SessionContext = import('../../../lib/agents/kit/agent-types').SessionContext;
type NoSessionContext = import('../../../lib/agents/kit/agent-types').NoContext;
type SubagentContext = import('../../../lib/agents/kit/agent-types').SubagentContext;
type SentItem = import('../../../lib/agents/kit/agent-types').ContextItem;
type SentStep = import('../../../lib/agents/kit/agent-types').StepItem;
type SentCompaction = import('../../../lib/agents/kit/agent-types').CompactItem;
type SentCall = import('../../../lib/agents/kit/agent-types').CallItem;
type SentResult = import('../../../lib/agents/kit/agent-types').ResultItem;
type SentAttachment = import('../../../lib/agents/kit/agent-types').AttachmentItem;
type SentText = import('../../../lib/agents/kit/agent-types').TextItem;
type ListedName = import('../../../lib/agents/kit/agent-types').Listed;
type ContextToolDefinition = import('../../../lib/agents/kit/agent-types').ToolDefinition;
type ContextInstructionFile = import('../../../lib/agents/kit/agent-types').InstructionFile;
type ContextDeferredTools = import('../../../lib/agents/kit/agent-types').DeferredTools;
type DeferredTool = ContextDeferredTools['tools'][number];

interface ContextView {
  sessionId: string | null;
  version: string | null;
  fetchedAt: number;
  loading: boolean;
  data: SessionContext | null;
  error: string | null;
  missing: boolean;
  html: string;
  renderKey: string;
}

// ---- the items once each call has its result and its subagent (pairCallsAndResults); _search: itemSearchText
type ContextCall = Omit<SentCall, 'input'> & { input?: ToolInput | null; result?: SentResult | null; sub?: ContextSubagent | null; _search?: string };
type ContextResult = SentResult & { call: ContextCall; _search?: string };
type ContextOrphan = Omit<SentResult, 'kind'> & { kind: 'orphan'; _search?: string };
type ContextAttachment = SentAttachment & { _search?: string };
type ContextStep = SentStep & { _search?: string };
type ContextCompaction = SentCompaction & { _search?: string };
type ContextText = SentText & { _search?: string };
type ContextViewItem = ContextCall | ContextResult | ContextOrphan | ContextAttachment | ContextStep | ContextCompaction | ContextText;
// what an item can have to search in, whatever its kind
interface SearchedItem {
  _search?: string;
  text?: string | null;
  name?: string | null | undefined;
  label?: string | null;
  input?: ToolInput | null;
  result?: SentResult | null;
}

interface ContextSubagent extends Omit<SubagentContext, 'items'> {
  id: string;
  items: ContextViewItem[];
}

// what stands above a conversation: the session's own, or a subagent's
type ContextPrelude = Partial<Pick<SessionContext, 'system' | 'tools' | 'toolTokens' | 'instructions' | 'skills' | 'agents' | 'mcp' | 'deferred' | 'agent' | 'measured'>>;

// ---- messages and turns (render/messages.js)
interface ContextMessage {
  compaction?: undefined;
  role: 'assistant' | 'user';
  blocks: string[];
  size: number;
  step?: ContextStep;
  change?: number | null;
  ts?: string | null;
  prompt?: string;
  items?: ContextViewItem[];
  seqs?: number[];
}
interface ContextCompactionLine {
  compaction: ContextCompaction;
  summary: string;
  role?: undefined;
  step?: undefined;
  ts?: undefined;
  prompt?: undefined;
  items?: undefined;
  seqs?: undefined;
}
type ContextLine = ContextMessage | ContextCompactionLine;

interface ContextTurnGroup {
  divider?: undefined;
  prompt: string | null;
  ts: string | null | undefined;
  messages: ContextLine[];
  html: string[];
}

interface HookIndex {
  eventCount: number;
  sessionId: string | null;
  seqByToolUse: Map<string, number>;
  timeline: [time: number, seq: number][];
}

// [category, its label, its tokens]
type UsageCategory = [category: UsageCategoryId, label: string, tokens: number];
type UsageCategoryId = keyof typeof USAGE_CATEGORY_CARD;
