// The Overview's charts and group cards.
interface ContextPoint {
  time: number;
  tokens: number;
  seq: number;
  x: number;
  y: number;
}

interface GroupStatistics {
  binsByGroup: Record<string, number[]>;
  problemsByGroup: Record<string, number>;
  latestByGroup: Record<string, DashboardEvent>;
  highestBin: number;
}

type ToolGroup = (typeof TOOL_GROUPS)[number];
