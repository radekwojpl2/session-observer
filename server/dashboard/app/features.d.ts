// What the app uses from server/dashboard/features/, whose scripts are not type-checked yet. When issue #257 adds that
// folder to tsconfig.json, TypeScript takes these from the scripts, and this file goes. test/check.js checks that a
// feature defines each name here.

// features/events
declare const ALL_SESSIONS: string;
declare const state: PageState;
declare let allTurns: DashboardTurn[];
declare let turnBySeq: Map<number, DashboardTurn>;
declare let activityChanged: boolean;
declare let viewNeedsDrawing: boolean;
declare function markViewDirty(): void;
declare function applyEventToActivity(event: DashboardEvent): void;
declare function rebuildActivity(): void;
declare function buildTurns(events: DashboardEvent[]): DashboardTurn[];
declare function findTurn(key: string): DashboardTurn | undefined;
declare function rangeCutoffIso(): string | null;
declare function sessionActivity(session: DashboardSession): 'ended' | 'idle' | 'inactive' | 'needsYou' | 'working' | 'yourTurn';
declare function sessionsNeedingYou(sessions: DashboardSession[]): DashboardSession[];

interface PageState {
  sessions: Map<string, DashboardSession>;
  history: OlderDays;
  events: DashboardEvent[];
  scope: string;
  selectedTurnKey: string | null;
  openEventSeqs: Set<number>;
  frozen: boolean;
  frozenEvents: DashboardEvent[];
  connected: boolean;
  lastUpdateAt: number | null;
  serverStartedAt: number | null;
  canPictureWindows: boolean | null;
  theme: string;
  view: string;
}

// the part of a turn the app reads
interface DashboardTurn {
  key: string;
}

// the sessions list, the agents and the filters
declare function renderSessions(): void;
declare function sessionName(session: DashboardSession): string;
declare function forgetSessionLinks(): void;
declare function agentOfEvent(event: DashboardEvent): string;
declare function isAgentShown(agent: string): boolean;
declare function setAgents(agents: unknown): void;
declare function renderAgentColors(): void;
declare function renderAgentFilterOptions(): void;
declare function isEventProjectShown(event: DashboardEvent): boolean;
declare function renderCategoryChips(): void;

// Details
declare let detailSize: string;
declare function setDetailSize(size: string): void;
declare function renderDetails(): void;
declare function selectTurn(key: string, seq?: number): void;
declare function selectTurnOfSeq(seq: number): boolean;
declare function closeSelectedTurn(): void;

// the views
declare function homeViewHtml(running?: string): string;
declare function runningTilesHtml(): string;
declare function showScreenPictures(box: HTMLElement): void;
declare let measuredChartWidths: Record<string, number>;
declare function renderOverview(isSecondPass?: boolean): void;
declare const routeTurnOpen: Map<string, boolean>;
declare function routeViewHtml(): string;
declare let chatScroll: { turnKey: string | null; atBottom: boolean; top: number };
declare function chatViewHtml(): string;
declare let contextScroll: { sessionId: string | null; fromBottom: number; atTop: boolean };
declare let lastContextClickAt: number;
declare const contextView: { sessionId: string | null };
declare function contextViewHtml(): string;
declare function setContextTurnCollapsed(section: HTMLElement, collapsed: boolean): void;
declare function changesViewHtml(): string;
declare function forgetChanges(): void;
declare function rememberChangesScroll(box: HTMLElement): object | null;
declare function restoreChangesScroll(box: HTMLElement, before: object | null): void;
declare function analyzeViewHtml(): string;
declare function rememberAnalyzeScroll(box: HTMLElement): object | null;
declare function restoreAnalyzeScroll(box: HTMLElement, before: object | null): void;
declare function takeAnalyzeReports(message: { id: string; reports: unknown }): void;
declare function forgetAnalyzeReports(): void;
declare function reportFromAddress(): { sessionId: string; kind: string } | null;
declare function openReportFrom(report: { sessionId: string; kind: string } | null): void;
declare let compareWide: boolean;
declare function compareViewHtml(): string;
declare function noteComparedEvent(event: DashboardEvent): void;
declare function uncompareSession(id: string): void;
declare const usageView: { stale: boolean };
declare function usageViewHtml(): string;
declare function requestUsage(): void;
declare function showUsage(): void;
declare function leftBehindViewHtml(): string;
declare function loadLeftBehindPage(): Promise<void>;

// alerts, linked tabs, updates, the model, its explanations and the tags
declare function checkAlerts(): void;
declare function announceLinkedPlace(): void;
declare function renderLinkedButton(): void;
declare function newFeatureRelease(version: string): string | null;
declare function requestUpdateStatus(): Promise<void>;
declare function takeModelState(answer: unknown): void;
declare function forgetExplanations(): void;
declare function takeTagSettings(answer: unknown): void;

// what app/main.js starts
declare function initAlertControls(): void;
declare function initAnalyzeControls(): void;
declare function initAnalyzePreferenceControls(): void;
declare function initChangesControls(): void;
declare function initCompareControls(): void;
declare function initContextControls(): void;
declare function initDetailsControls(): void;
declare function initExplanationControls(): void;
declare function initFilterControls(): void;
declare function initHomeControls(): void;
declare function initLeftBehindControls(): void;
declare function initLinkedControls(): void;
declare function initMissionControlControls(): void;
declare function initModelControls(): void;
declare function initOverviewControls(): void;
declare function initProcessesControls(): void;
declare function initSessionsControls(): void;
declare function initShortcutControls(): void;
declare function initStorageControls(): void;
declare function initTagControls(): void;
declare function initUpdateControls(): void;
declare function initUsageControls(): void;
