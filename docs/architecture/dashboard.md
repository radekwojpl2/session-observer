# Dashboard architecture

The dashboard has two parts: the server (`server/`) and the page (`server/dashboard.html` and `server/dashboard/`).
Overview: [README.md](README.md).

## Server and page

~~~mermaid
flowchart LR
  subgraph server["server/ (Node)"]
    routes[features/web/routes.js]
    guard[request-guard.js]
    feats["features/&lt;feature&gt;/<br/>-endpoints → -service → -repository"]
    live[building-blocks/live-updates.js]
  end
  subgraph page["browser page"]
    html[dashboard.html]
    app[app/]
    pf[features/]
    pbb[building-blocks/]
  end

  html -->|GET /dashboard/&lt;file&gt;| routes
  app -->|fetch /api/…| guard --> routes --> feats
  feats --> live
  live -->|SSE /api/stream| app
~~~

## Server

### Layers of one HTTP feature

~~~mermaid
flowchart LR
  req([request]) --> guard[request-guard.js<br/>host, token]
  guard --> routes[routes.js<br/>ROUTES, HANDLERS]
  routes --> ep["&lt;feature&gt;-endpoints.js<br/>request, response"]
  ep --> svc["&lt;feature&gt;-service.js<br/>rules, live updates"]
  svc --> repo["&lt;feature&gt;-repository.js<br/>files on disk"]
  svc --> bc[live-messages.broadcast]
~~~

### URLs

| URL | Feature folder |
| --- | --- |
| `/`, `/dashboard/<file>` | `web/dashboard-endpoints.js` |
| `/api/health`, `/api/agents`, `/api/stream` | `web/server-endpoints.js` |
| `/api/sessions`, `/api/sessions/<id>/…` (pin, delete, focus, picture, text) | `sessions/` |
| `/api/events` | `events/` |
| `/api/history`, `POST /api/clear` | `event-log/` |
| `/api/changes`, `/api/changes/diff` | `changes/` ([how it works](../changes.md)) |
| `/api/context` | `context/` |
| `/api/export` | `export/` |
| `/api/analyses`, `/api/sessions/<id>/analyses` | `analyses/` |
| `POST /api/sessions/<id>/explain` | `explanations/` |
| `/api/sessions/<id>/left-behind`, `/api/storage/left-behind`, each also with `/packages`; `PUT` and `DELETE …/packages/<id>/keep` | `left-behind/` |
| `/api/sessions/<id>/processes`, `/api/processes/left-running` | `processes/` ([how it works](platforms.md#programs-of-a-session)) |
| `/api/usage` | `usage/` |
| `/api/limits`, `/api/limits/agents`; `PUT` and `POST /api/limits/read-now` | `limits/` |
| `/api/storage`, `POST /api/storage/delete-before` | `storage/` |
| `/api/update` | `updates/` |

The source of truth is `server/lib/features/web/routes.js`. To add a URL, add it there, in its feature folder, and in
`features/web/api-types.d.ts`, which says what each URL answers and what each live message holds. The type check holds the
server and the page to that list.

### Timers in `server/server.js`

| Every | Work |
| --- | --- |
| 400 ms | Read new lines of the session logs (`event-log`). |
| 2 s | Read transcripts of busy sessions. |
| 2 s | Look for new readings of the usage limits (`limits`). |
| 10 s | Check that agent processes still run (Focus button). Once after an agent stops, read what it left running (badge), and again every 10 minutes while the badge shows. |
| 15 s | Ping the SSE clients. |
| 24 h | Delete old days (`OBSERVER_KEEP_DAYS`). |

### Live update messages (SSE)

| Message | Sent by | Page does |
| --- | --- | --- |
| `hello` | `live-updates.addClient` | Shows the server version. Learns if the server can picture windows (`canPictureWindows`). When `startedAt` is new, the server has restarted: loads the sessions and events again. |
| `session` | `event-log`, `sessions`, `transcript-reader` | Updates the session list and alerts. |
| `event` | `event-log`, `transcript-reader` | Adds the event if it is in scope. |
| `session-deleted` | `event-log` | Removes the session. |
| `history` | `event-log` | Loads older days again. |
| `analyses` | `analyses` | Updates the Analyze reports. |
| `limits` | `limits` | Updates the Limits view. All usage limits, when one has a new reading or was reset. |
| `reset` | `event-log` | Clears the view. |

## Page

### Page regions

![Page regions](../overview.jpg)

| Region | Code | Render part |
| --- | --- | --- |
| Header: views, Freeze, Settings | `app/header.js`, `app/views.js` | `header` |
| Filter bar: Range, Order, Search, Filters | `features/filters/` | — |
| Left column: sessions | `features/sessions/` | `sessions` |
| Middle: the view | `features/<view>/` (here `features/overview/`) | `mid`, `map` |
| Event type chips (bottom) | `features/filters/render.js` | `cats` |
| Right column: Details panel | `features/details/` | `detail` |

All views and their numbered parts: [../features.md](../features.md).

### Script layers

~~~mermaid
flowchart TB
  html["dashboard.html<br/>&lt;script&gt; tags set the load order"]
  subgraph bb["building-blocks/ (load first)"]
    lang["language/: i18n, translations"]
    dom["dom.js: storage, SETTING_KEYS"]
    fmt[format, markdown, icons, json-view, redact, …]
  end
  subgraph f["features/&lt;feature&gt;/ (load next)"]
    model["model: data, no DOM"]
    render["render: HTML strings"]
    controls["controls: init…Controls()"]
  end
  subgraph a["app/ (load last)"]
    views[views.js]
    rendering[rendering.js]
    data[data.js]
    main[main.js: boot]
  end

  html --> bb --> f --> a
  controls --> model
  render --> model
  a --> f
  f --> bb
~~~

| Rule | Check |
| --- | --- |
| Each script starts with `'use strict';`. | `node test/check.js` |
| `dashboard.html` and the folder list the same files. | `node test/check.js` |
| A feature file runs nothing at load. Its listeners go in `init…Controls()`. | Review |
| `app/main.js` calls each `init…Controls()`. | Review |
| All scripts share one global scope. Names must be unique. | Browser error at load |

A view is drawn again as one HTML string when something in it changed (`drawView` in `app/views.js`). Home, Limits and Left behind are updated in place (`building-blocks/update-html.js`): an element that is still there stays the same element, so its hover and its focus stay. In Home's HTML, give each item of a list a `data-item` (not `data-key`, which names a turn: a click on one selects it), and an element that a script fills in `data-live`.

### Features

| Feature | Part of the page |
| --- | --- |
| `home`, `mission-control` | Home view, live agent windows |
| `usage` | Usage view |
| `limits` | Limits view |
| `compare` | Compare view |
| `left-behind` | Left behind view, and its card on the Overview |
| `overview` | Overview view |
| `route` | Route view |
| `chat` | Chat view |
| `changes` | Changes view |
| `context` | Context view |
| `analyze` | Analyze view |
| `sessions`, `filters`, `agents` | Left column |
| `details` | Details panel |
| `events` | Turns, activity, tool groups (shared model) |
| `explanations` | Explain on an error, in Details and Chat |
| `alerts`, `shortcuts`, `storage`, `updates` | Notifications, keys, settings dialogs, dev builds and the dot on a new version |

### Page state

`features/events/model/state.js` holds one `state` object. Main fields:

| Field | Holds |
| --- | --- |
| `sessions` | Session id → summary from the server |
| `events` | Events in scope, oldest first |
| `scope` | A session id, or `'all'` |
| `view` | The view on screen |
| `frozen`, `frozenEvents` | Freeze: new events wait here |
| `rangeMs`, `agent`, `group`, `searchText` | Filters |

`building-blocks/dom.js` keeps settings in `localStorage` under `SETTING_KEYS`.

## Runtime

### Boot

~~~mermaid
sequenceDiagram
  participant M as app/main.js
  participant D as app/data.js
  participant S as Server
  participant R as app/rendering.js

  M->>M: initControls() (each feature)
  M->>M: setView(saved view)
  M->>D: loadSessions()
  D->>S: GET /api/sessions
  M->>D: loadScope()
  D->>S: GET /api/events?session=…
  M->>D: connectLiveUpdates()
  D->>S: EventSource /api/stream
  M->>R: requestAnimationFrame(animationLoop)
~~~

### Render loop

~~~mermaid
flowchart LR
  ev([SSE message or click]) --> sched["scheduleRender(parts)"]
  sched --> set[(partsToRender)]
  set --> raf[next animation frame]
  raf --> held{pointer down?}
  held -->|yes| wait[wait for release]
  held -->|no| run["run RENDERERS:<br/>turns, header, sessions,<br/>cats, mid, detail, map"]
  run --> dirty[view needs drawing]
  dirty --> loop["animationLoop: draw the view now<br/>(no change: each 250 ms)"]
~~~

- The page draws nothing while a mouse button is down. This prevents lost clicks.
- The page draws nothing while the tab is hidden.

## Change the dashboard

| Task | Files to change |
| --- | --- |
| Add a view | `app/views.js` (`WORKSPACE_VIEWS` or `SESSION_VIEWS`), a new `features/<view>/`, `dashboard.html`, `app/main.js` |
| Add a control | `features/<feature>/controls.js`, call in `app/main.js` |
| Add text | Every file in `building-blocks/language/translations/`. Use gender-neutral words. |
| Add an API | `server/lib/features/web/api-types.d.ts` (what it answers), `server/lib/features/<feature>/` (answers with `sendAnswer`), `server/lib/features/web/routes.js`. The page asks with `askServer` or `answerOrThrow` (`building-blocks/server-answers.js`). |
| Push a new live message | `LiveMessages` in `server/lib/features/web/api-types.d.ts`, `broadcast()` of `features/web/live-messages.js` in the service, `onLiveMessage` in `app/data.js` |
| Change a view visibly | Update the README screenshots in `docs/`. |
