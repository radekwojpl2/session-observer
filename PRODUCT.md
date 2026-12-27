# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

**Primary:** a developer who runs several coding agents at once. They glance at the dashboard, often between other work,
to see who is working, who is stuck and who needs an answer.

**Also served** (`docs/use-cases.md`): a developer who follows one long task, looks back at finished work to improve it,
learns how an agent works, compares models and agents, or watches the cost.

## Product Purpose

Session Observer is a live dashboard for coding agents. It shows prompts, tool calls, model steps, subagents, context use
and failures as they happen. It succeeds when the developer knows at a glance which session needs them, and can then find
out what happened there without reading the terminal.

## Positioning

One dashboard for Claude Code, Codex, OpenCode, pi and omp. It runs on the developer's own machine and has no
dependencies.

## Operating Context

- Installed as a plugin of the agents. The page is served at `http://localhost:4777` and stays open while the agents work.
- Data arrives live, and there can be many sessions, turns and events. **p** freezes the live updates.
- Sessions run in terminals and apps beside the dashboard. On Windows and macOS, Focus brings a session's window to the
  front and Home shows live window pictures. Linux has neither.
- Desktop notifications say when a session needs the developer.

## Capabilities and Constraints

- Views: Home, Usage, Compare, Overview, Route, Chat, Changes, Context, Analyze. What each shows: `docs/features.md`.
- Terms: `docs/glossary.md`. Use the same words in the interface.
- Plain browser scripts and one stylesheet: no framework, no dependencies, no build step. The code rules are in
  `AGENTS.md`, and they come before any design advice.
- Every text exists in 10 languages: English, German, Spanish, French, Italian, Japanese, Korean, Polish, Portuguese and
  Simplified Chinese. Layouts must fit the longer ones.
- Light and dark mode. The page follows the system, or the developer's choice.
- Costs are estimates, and the interface must say so.

## Brand Commitments

- The name Session Observer and its logo (`docs/brand/`, `server/dashboard/icon.png`).
- The current look of the dashboard stays: improve it, do not replace it.

## Evidence on Hand

- Screenshots of real sessions: `docs/*.jpg`, explained in `docs/features.md`.
- Recorded sessions of each agent, for test data: `server/lib/agents/<agent>/fixtures/`.
- No testimonials, customer names or benchmarks are recorded here. Do not invent any.

## Product Principles

1. Who needs me comes first: a session that waits for an answer is never hard to find.
2. Keep the data on the screen: the users are experts. Make it easier to scan, do not remove it for empty space.
3. Improve what is there, so that people who know the dashboard still find everything.
4. Everything works in every language and in both light and dark mode.

## Accessibility & Inclusion

- The keyboard shortcuts keep working (the list opens with **?**).
- Open: no formal standard, such as a WCAG level, has been chosen.
