// The Route view: a turn as stops on lanes, and those of all the turns drawn, laid out in rows.
interface RouteStop {
  seq?: number;
  seqs?: number[];
  index: number;
  position: number; // px along the route before it wraps
  lane: number; // 0: the main line
  previousIndex?: number | null | undefined;
  forkFromIndex?: number | null;
  mergeFromIndex?: number;
  onBranch?: RouteBranch | null;
  startsBranch?: RouteBranch;
  isStep?: boolean;
  isEnd?: boolean;
  isPending?: boolean;
  group?: string;
  label?: string;
  detail?: string | undefined;
  tooltip?: string;
  text?: string;
  tech?: string | null;
  techs?: string[];
  toolUseId?: string | null | undefined;
  agentDescription?: string | undefined;
  startedAt?: number;
  durationMs?: number;
  running?: boolean;
  failed?: boolean;
  // once it is drawn (render/draw.js)
  turnKey?: string;
  row: number;
  x: number;
  y: number;
}
// a stop before it has its place
type NewRouteStop = Omit<RouteStop, 'index' | 'position' | 'lane' | 'row' | 'x' | 'y'>;

interface RouteBranch {
  id: string;
  type: string;
  startedAt: number;
  firstStopIndex: number;
  lastStopIndex: number;
  mergeStopIndex?: number;
  lane: number;
  closed?: boolean;
  running?: boolean;
  lastText?: WrittenText;
}

interface WrittenText {
  text: string;
  kind?: string | null | undefined;
  ts: number;
}

type RouteModel = ReturnType<typeof buildRouteModel>;

interface RouteRow {
  maxLane: number;
  dividerTurn?: DashboardTurn;
  collapsed?: boolean;
  dividerY: number;
  tileHeight?: number;
  mainY: number;
}

interface RouteLink {
  from: RouteStop;
  to: RouteStop;
  kind: 'fork' | 'line' | 'merge';
  lane: number;
}

interface RouteDrawing {
  focused: DashboardTurn;
  pinned: DashboardTurn | null | undefined;
  sessionTurns: DashboardTurn[];
  models: Map<string, RouteModel>;
  now: number;
  usableWidth: number;
  fullWidth: number;
  rightEdge: number;
  lineKeys: (stop: RouteStop) => string;
  dimClass: (stop: RouteStop) => string;
}

interface Point {
  x: number;
  y: number;
}
