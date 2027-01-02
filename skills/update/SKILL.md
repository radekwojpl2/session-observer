---
name: update
description: Update Session Observer to the latest version for every agent it is installed for, and restart its dashboard server. Use when the user asks to update, upgrade or reinstall Session Observer, or says the dashboard shows an old version.
allowed-tools: Bash(node:*)
---
Update Session Observer, then restart its dashboard so the new version serves it. One command does both; it is
the same one users run from a terminal as `npx session-observer@latest update`:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.js" update
```

It refreshes the marketplace and updates the plugin. If the version did not change, it uninstalls and installs
the plugin again to get the newest commit. It moves each other agent installed with `session-observer install`
(Codex, OpenCode, pi, omp, Copilot CLI) onto the latest release. Then it stops the old dashboard server and starts the newest
version on `OBSERVER_PORT` (4777 by default).

It keeps the channel the user chose with `install --dev` or `install --stable`. On the dev channel it installs the
newest dev build or release. Add `--dev` or `--stable` only when the user asks to change the channel.

Report each agent's version before and after, the dashboard URL, and each agent it left alone, from its output.
Tell the user to restart Claude Code so the new hooks load (hooks are read at session start), and pass on the
other "Next:" lines.

If it fails, show its output and stop. It leaves the running server alone when a `claude plugin` command fails.
