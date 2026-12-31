# Contributing

Thanks for helping with Session Observer. This page covers how to send a change.

## Before you start

- **New here?** Start with an issue labelled [good first issue](https://github.com/radekwojpl2/session-observer/issues?q=is%3Aopen+label%3A%22good+first+issue%22). Write a comment on the
  issue before you start, so that two people do not do the same work.
- **Open an issue first** (or find an existing one) with the [bug](https://github.com/radekwojpl2/session-observer/issues/new?template=bug.yml)
  or [feature](https://github.com/radekwojpl2/session-observer/issues/new?template=feature.yml) form. Every pull
  request links an issue, so the reason for a change is agreed on before the code is written. A short issue is
  enough for a small fix.
- Security problems go through [private reporting](SECURITY.md), not a public issue.

## Work from a fork

All changes come in through forks.

1. Fork `radekwojpl2/session-observer` on GitHub.
2. Clone your fork and add this repository as `upstream`:

   ~~~sh
   git clone https://github.com/<you>/session-observer.git
   cd session-observer
   git remote add upstream https://github.com/radekwojpl2/session-observer.git
   ~~~

3. Branch from an up-to-date `main`:

   ~~~sh
   git fetch upstream
   git switch -c feat/my-change upstream/main
   ~~~

4. Commit, push to your fork, and open a pull request against `radekwojpl2/session-observer:main`.

## Rules for the code

[AGENTS.md](AGENTS.md) holds the project rules. In short:

- Zero dependencies and no build step: Node built-ins only, and the dashboard is plain browser scripts.
- `server/dashboard/**/*.js` share one global scope, start with `'use strict';`, and must be listed in
  `server/dashboard.html` in load order.
- Keep the layers: `building-blocks/` never use a feature; `features/<feature>/` group code by function; the
  dashboard's `app/` wires features together.
- The hook must never block or fail Claude: it always exits 0 and swallows errors.
- Files use CRLF line endings.
- New dashboard text goes into every translation file in `server/dashboard/building-blocks/language/translations/`,
  worded so it doesn't assume the reader's gender.

## Check your work

~~~sh
node test/check.js            # JSON parses, JS compiles, hooks and dashboard files line up
npm install --prefix tools/typecheck  # once: the type checker, a development tool only
node scripts/typecheck.js     # the JSDoc types, checked by TypeScript
node --test test/*/*.test.js  # smoke tests: hook → log → server → HTTP API
~~~

To try your branch without touching an installed copy of the plugin, run its server on another port:

~~~sh
OBSERVER_PORT=4778 node server/server.js
~~~

## Issue titles and labels

- The title is `type(scope): what changes`, the same form as a pull request title. The scope is the part of the
  product, for example `feat(views): show or hide views from Settings`.
- Each issue has 1 to 3 labels: one type label (`enhancement`, `bug`, `documentation`, `maintenance`) and at most
  two area labels (`area: dashboard`, `area: server`, `area: agents`, `area: model`, `area: ci`).
- Status labels do not count toward the 3: `good first issue`, `help wanted`, `dev`.
- A `good first issue` is small and touches one area. It has a "Where" section that names the files, and clear
  acceptance criteria.

## Commits and titles

Pull requests are squash-merged: your branch becomes one commit on `main`, titled with the pull request title.
release-please reads that title to pick the next version and write the changelog. That means:

- The pull request title is a [Conventional Commit](https://www.conventionalcommits.org/): `feat:`, `fix:`,
  `perf:`, `refactor:`, `docs:`, `test:`, `ci:`, `chore:`. Add `!` for a breaking change. CI checks it.
- Commit messages on your branch are up to you; they end up in the body of the squashed commit.
- To catch up with `main`, merge or rebase `upstream/main`, whichever you prefer.

## Opening the pull request

The [pull request template](.github/pull_request_template.md) asks for three things. CI checks the first one;
proofs are for the reviewer, not checked by CI.

1. **A linked issue:** `Closes #123` (or `Fixes #123`), so the issue closes on merge. CI requires one only when the
   change reaches users: titles starting `feat`, `fix`, `perf` or `revert`, and any breaking change (`!`).
   `docs`, `test`, `ci`, `chore`, `build`, `style` and `refactor` pull requests may leave it out.
2. **Proofs with annotations**, described below, or `N/A: <reason>` when nothing changes for users.
3. **What changed**, in a few bullets.

### Proofs

Proofs help the review of any change a user can see or feel: dashboard views, hook behaviour, server responses,
stored data. For changes that only touch tests, docs, CI or internals, write `N/A: <reason>` in the Proofs
section instead, for example `N/A: refactor, no behaviour change; covered by smoke tests`.

A proof shows the change working on real data, with annotations that point at what changed.

- **Use a real session.** Run a real Claude Code (or Codex) session, open your branch's dashboard on its data
  (`OBSERVER_PORT=4778`), and capture that. Don't build proofs from made-up fixtures or hand-written transcripts:
  the point is to show the feature on what the agent really writes.
- **Annotate every shot.** Mark the changed parts with boxes or arrows and numbered labels, and explain each number
  in the description (for example "1: new plan-mode badge on the turn row").
- **Show before and after** when you change something that already exists.
- **Match the change:** a screenshot (or a short GIF for interaction) for dashboard changes; terminal output, log
  lines or an HTTP response for hook and server changes.
- **Check for private data.** Crop or blur email addresses, tokens, private paths and project names you don't want
  public before you upload anything.

Commit the images on the `pr-assets` branch (in a fork: of your fork) under `pr-<number>/`, not on the branch of the
pull request, so they do not get into `main`. Number them in the order the description shows them (`1-….jpg`), and link
each from the description by its commit:
`![What it shows](https://github.com/<owner>/session-observer/blob/<commit sha>/pr-<number>/1-….jpg?raw=true)`.
If the change alters the dashboard visibly, also update the README screenshots in `docs/`.

## Dev builds

To let people test a pull request before it merges, add the label `dev` to it. The
[dev build](.github/workflows/dev-build.yml) then merges `main` and every open pull request with the label, in the
order of their numbers, and makes a GitHub prerelease `v<next minor>-dev.<run>`. A smoke test installs it on Ubuntu
and Windows; a build that fails is deleted. Then the admin approves the build, and only then does it move
`dev-release`, which testers get with `npx session-observer@latest install --dev`.

The approval is there because the hook of a dev build runs on the testers' machines. A label or a push alone must not
get code to them:

- The job **Move dev and dev-release** uses the environment `dev-release`. Its settings (Settings → Environments):
  required reviewer: the admin; deployment branches: protected branches only; "Prevent self-review": off, because the
  admin starts most builds. If the environment is missing, GitHub makes it without a reviewer, so make it first.
- The run summary lists each pull request in the build, at the commit merged, with who opened it and a link to all
  it brings from `main`. That is what you approve: for a stacked pull request, that link shows its base branch too.
  A push after the approval goes into the next build, which waits for a new approval.
- Reject the job, or cancel the run, and the build deletes its prerelease; `dev` and `dev-release` do not move. A build
  that nobody approves waits 30 days, then is deleted. While it waits, the next build waits behind it.
- A deleted build (failed, rejected or cancelled) is not built again each hour: the tag `dev-retracted` names it, and
  the next build waits until `main` or a pull request changes. To build it again, use **Re-run all jobs** on its run, or
  **Run workflow** with `force`.

- Remove the label to take the pull request out of the next dev build. Merging it to `main` removes the label.
- A label change or a push starts a build through [dev-build-trigger.yml](.github/workflows/dev-build-trigger.yml).
  A stacked pull request (its base is not `main`) gets into the next build, at most an hour later. To build at once, use
  "Run workflow" on the Dev build workflow.
- A pull request that does not merge with the ones before it gets a comment, and the build leaves it out.
- The build takes only branches of this repository, not forks: it runs with a token that can write. It also leaves
  out a pull request that changes `.github/workflows`, because GitHub refuses that token such a push.
- Nobody pushes to `dev` or `dev-release`: each build makes them again.

## After a release

After an update to a version with new features (`x.y.0`), the dashboard puts a dot on its version number. A click opens the
release notes on GitHub. release-please writes only the list of commits there, so the maintainer adds the highlights:

1. Open the [release](https://github.com/radekwojpl2/session-observer/releases) and select **Edit**.
2. Above the list, add a `## Highlights` section with 1 to 5 features. Give each a `###` title, one sentence and, if it
   helps, a picture: drag the image into the editor. Name the features as the dashboard does.
3. Do it soon after the release: until then, the dot opens the list of commits only.

A release with only fixes (`x.y.1`) gets no dot and needs no highlights.

## Review

A maintainer reviews the pull request and may ask for changes. It is merged once CI passes and the review is
approved.
