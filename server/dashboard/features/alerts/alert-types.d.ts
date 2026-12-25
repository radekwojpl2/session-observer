// What the page tells you about with a desktop notification.
type DashboardAlert =
  | { session: DashboardSession; kind: 'needsYou'; waits: SessionWait[] }
  | { session: DashboardSession; kind: 'done' }
  | { session: DashboardSession; kind: 'context'; crossing: ContextCrossing };
// `renotify` is not in TypeScript's own types: only some browsers have it
interface NotificationOptions {
  renotify?: boolean;
}

type AlertMode = keyof PageText['alerts']['modes'];
type ContextCrossing = DashboardSession['contextCrossings'][number];
