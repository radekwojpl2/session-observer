# CI/CD

All automation is GitHub Actions in `.github/workflows/`. Overview: [README.md](README.md).

## Workflows

| Workflow | Starts on | Does |
| --- | --- | --- |
| `ci.yml` | Pull request, push to `main` | Static checks, type check, plugin validation, tests on 3 systems |
| `qodana_code_quality.yml` | Pull request, push to `main` | Test coverage and code quality scan |
| `release.yml` | Push to `main` | Release PR, tag, GitHub release, npm stage |
| `dev-build.yml` | Push to `main`, each hour, trigger, by hand | Dev prerelease for testers |
| `dev-build-trigger.yml` | Label `dev`, push to a labeled pull request | Starts `dev-build.yml` on `main` |
| `deploy-site.yml` | Push to `main` that changes `public_html/` | Landing page to GitHub Pages |
| `wiki.yml` | Push to `main` that changes `docs/` | `docs/` to the GitHub wiki |
| `contributors.yml` | Push to `main`, by hand | A pull request that updates the Thanks section of the README when the contributors change |
| Dependabot | Each week | One pull request for the GitHub Actions, one for the type checker (`tools/typecheck/`) |
| CodeQL (default setup, in the repository settings) | Pull request, push to `main` | Security scan of JavaScript and of the workflows |

~~~mermaid
flowchart LR
  pr([Pull request]) --> ci[ci.yml]
  pr --> q[Qodana]
  pr -->|label dev| trig[dev-build-trigger.yml]
  trig --> dev
  pr -->|squash merge| main([push to main])
  main --> ci
  main --> q
  main --> rel[release.yml]
  main --> dev[dev-build.yml]
  main -->|public_html/ changed| site[deploy-site.yml]
  main -->|docs/ changed| wiki[wiki.yml]
  main -->|contributors changed| thanks[contributors.yml] -->|pull request| pr
  cron([each hour]) --> dev
~~~

## Pull request checks

~~~mermaid
flowchart LR
  subgraph ci[ci.yml]
    s["Static checks<br/>node test/check.js<br/>+ PR title, linked issue"]
    y["Types<br/>node scripts/typecheck.js"]
    v["Validate plugin manifest<br/>claude plugin validate ."]
    t["Tests<br/>node --test test/*/*.test.js"]
  end
  s & y & v & t --> ok{{"CI passed<br/>(required check)"}}
  ok --> merge[Merge allowed]
~~~

| Job | Runs on | Checks |
| --- | --- | --- |
| Static checks | Ubuntu, Node 22 | JSON, JS syntax, hooks, dashboard file list, layer rules, `docs/events.md`, doc links, Conventional Commit title, linked issue for `feat`, `fix`, `perf`, `revert`, `!` |
| Types | Ubuntu, Node 22 | JSDoc types, with the TypeScript of `tools/typecheck/package-lock.json` (`npm ci --ignore-scripts`). A new agent folder, made by `scripts/new-agent.js`, passes them too |
| Validate plugin manifest | Ubuntu, Node 22 | `claude plugin validate .` |
| Tests | Ubuntu: Node 18, 20, 22, 24. macOS: Node 22. Windows: Node 22 | All test files |
| CI passed | Ubuntu | Fails if a job failed, was cancelled or skipped |

Branch protection on `main`:

| Rule | Value |
| --- | --- |
| Required check | `CI passed` |
| Branch must be up to date | Yes |
| Force push | No |
| Applies to admins | Yes |

Qodana also runs the tests with coverage. It reports only the code that the pull request changed. It is not a required check.

## Release

~~~mermaid
sequenceDiagram
  participant M as main
  participant RP as release-please
  participant GH as GitHub release
  participant N as npm
  participant You as Maintainer

  M->>RP: push (Conventional Commits)
  RP->>M: open or update the release PR<br/>(versions, CHANGELOG.md)
  You->>M: merge the release PR
  M->>RP: push
  RP->>GH: tag vX.Y.Z + release
  RP->>RP: check tag = plugin.json = package.json
  RP->>GH: attach zip + sha256
  RP->>N: npm stage publish (OIDC, no token)
  You->>N: approve with 2FA
  N-->>N: version is live
~~~

| Commit type | Version change |
| --- | --- |
| `feat:` | Minor |
| `fix:`, `perf:`, `refactor:` | Patch |
| `!` (breaking) | Minor while the version is below 1.0 (`bump-minor-pre-major`) |
| `docs:`, `test:`, `ci:`, `chore:` | None |

release-please writes the version in `.claude-plugin/plugin.json`, `.codex-plugin/plugin.json`, `package.json`, `.release-please-manifest.json` and `CHANGELOG.md`. Do not change a version or push a tag by hand.

### What a release gives

| Output | Holds | Users get it with |
| --- | --- | --- |
| Tag `vX.Y.Z` and GitHub release | Zip of the repository, without `test/` and `.github/`, and its sha256 | `install` and `update` for Codex, OpenCode, pi, omp, Copilot CLI: the zip goes to `~/.claude/session-observer/app/<version>` |
| npm package `session-observer` | `scripts/cli.js` only, with `docs/npm-readme.md` as its README | `npx session-observer@latest …` |
| Claude Code plugin `session-observer` | The marketplace in this repository (`.claude-plugin/marketplace.json`) | `install`, `update` through `claude plugin` |

## Dev build

~~~mermaid
flowchart LR
  b["build<br/>main + PRs with label dev"] --> p["prerelease<br/>vX.Y+1.0-dev.N"]
  p --> s["smoke<br/>Ubuntu, Windows"]
  s -->|pass| m["move dev and dev-release"]
  s -->|fail| r[delete prerelease]
  m --> c[keep 5 newest]
~~~

| Output | Users get it with |
| --- | --- |
| GitHub prerelease (not npm) | `npx session-observer@latest install --dev` |
| Branch `dev-release` | Claude Code plugin `session-observer-dev` |

Steps, rules and failures: [../onboarding.md#publish-a-dev-build](../onboarding.md#publish-a-dev-build).

## Tokens and permissions

Each workflow starts with `contents: read`. A job gets more only if it needs it.

| Token | Used by | For |
| --- | --- | --- |
| `GITHUB_TOKEN` | All workflows | Read code. Write only in the jobs that tag, release, push or comment. |
| `RELEASE_TOKEN` (personal access token) | `release.yml` | Open the release PR. A PR from `GITHUB_TOKEN` does not start CI. |
| OIDC (`id-token: write`) | `release.yml`, `deploy-site.yml` | npm Trusted Publishing, GitHub Pages |
| `QODANA_TOKEN` | Qodana | Qodana Cloud |

| Safety rule | Where |
| --- | --- |
| npm publishes only after a maintainer approves with 2FA. | `release.yml` |
| The dev build never runs pull request code in a job that can write. | `dev-build.yml` |
| The dev build leaves out forks and pull requests that change `.github/workflows`. | `dev-build.yml` |
| Third-party actions are pinned to a commit. | `release.yml`, `qodana_code_quality.yml` |
| Dependabot updates the actions and the type checker each week. | `.github/dependabot.yml` |

Open item: approval before a dev build reaches testers ([#212](https://github.com/radekwojpl2/session-observer/issues/212)).
