<!-- Title: a Conventional Commit, e.g. "feat: show plan mode on turns". See CONTRIBUTING.md. -->

## Linked issue

<!-- Required for feat, fix, perf, revert and breaking (!) changes. Others: link one if it exists, or delete this section. -->

Closes #

## What changed

-

## Proofs

<!--
Annotated screenshots, GIFs or terminal output from a real session (not fixtures), taken on your branch server
(OBSERVER_PORT=4778). Number each mark and explain it in the table. Show before and after when you change something
that exists, and remove private data before uploading.
No user-visible change? Replace all of this with "N/A: <reason>".
-->

| # | What it shows |
|---|---------------|
| 1 |               |

## Checklist

- [ ] `node test/check.js` and `node --test test/*/*.test.js` pass
- [ ] New dashboard text is in every translation file
- [ ] README screenshots in `docs/` updated, if the dashboard changed visibly
- [ ] Changed the event contract? `docs/events.md` regenerated with `node scripts/events-doc.js`
- [ ] Changed an agent (Claude Code, Codex, OpenCode)? Its fixtures re-recorded with `scripts/scrub-fixture.js`
