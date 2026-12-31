// The elements server/dashboard.html has from the start, by their id (test/check.js compares the two), so a script need not ask
// whether one is there.
interface PageElements {
  layouts: HTMLDivElement;
  tools: HTMLDivElement;
  theme: HTMLDivElement;
  settingsViews: HTMLDivElement;
  viewsOpen: HTMLButtonElement;
  viewsClose: HTMLButtonElement;
  viewsDialog: HTMLDialogElement;
  sessionsWrap: HTMLDivElement;
  sessionWaits: HTMLDivElement;
  waitNews: HTMLDivElement;
  sessionsSplit: HTMLDivElement;
  mid: HTMLDivElement;
  alt: HTMLDivElement;
  detailWrap: HTMLDivElement;
  detailSplit: HTMLDivElement;
  cats: HTMLDivElement;
  conn: HTMLSpanElement;
  connTxt: HTMLSpanElement;
  hdrBusy: HTMLSpanElement;
  linkedTxt: HTMLSpanElement;
  verDev: HTMLSpanElement;
  filterCount: HTMLSpanElement;
  skipToContent: HTMLButtonElement;
  linked: HTMLButtonElement;
  pause: HTMLButtonElement;
  keysHelp: HTMLButtonElement;
  pauseMenu: HTMLButtonElement;
  keysHelpMenu: HTMLButtonElement;
  modelOpen: HTMLButtonElement;
  storageOpen: HTMLButtonElement;
  limitsOpen: HTMLButtonElement;
  sessionsShow: HTMLButtonElement;
  sessionsHide: HTMLButtonElement;
  clearFilters: HTMLButtonElement;
  detailShow: HTMLButtonElement;
  settings: HTMLDetailsElement;
  filterMenu: HTMLDetailsElement;
  glass: HTMLInputElement;
  q: HTMLInputElement;
  problems: HTMLInputElement;
  notify: HTMLSelectElement;
  lang: HTMLSelectElement;
  range: HTMLSelectElement;
  sessionOrder: HTMLSelectElement;
  station: HTMLSelectElement;
  agent: HTMLSelectElement;
  project: HTMLSelectElement;
  repoLinkMenu: HTMLAnchorElement;
  reportIssue: HTMLAnchorElement;
  repoLink: HTMLAnchorElement;
  ver: HTMLAnchorElement;
  verNew: HTMLAnchorElement;
  panels: HTMLElement;
  places: HTMLElement;
  filters: HTMLElement;
  sessions: HTMLElement;
  center: HTMLElement;
  detail: HTMLElement;
  groupFilter: HTMLLabelElement;
  agentFilter: HTMLLabelElement;
  projectFilter: HTMLLabelElement;
  problemsFilter: HTMLLabelElement;
  shortcuts: HTMLDialogElement;
  analyzePrefs: HTMLDialogElement;
  storage: HTMLDialogElement;
  modelSettings: HTMLDialogElement;
  limitsSettings: HTMLDialogElement;
}

// an id the page does not have from the start may name nothing
interface FindElement {
  <Id extends keyof PageElements>(id: Id): PageElements[Id];
  (id: string): HTMLElement | null;
}
