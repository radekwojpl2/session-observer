---
name: update
description: Update the Session Observer plugin to the latest version and restart its dashboard server. Use when the user asks to update, upgrade or reinstall Session Observer, or says the dashboard shows an old version.
allowed-tools: Bash(node:*)
---
Update Session Observer, then restart its dashboard so the new version serves it. One command does both; it is
the same one users run from a terminal as `npx session-observer@latest update`:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.js" update
```

It refreshes the marketplace and updates the plugin. If the version did not change, it uninstalls and installs
the plugin again to get the newest commit. Then it stops the old dashboard server and starts the newest installed
version on `OBSERVER_PORT` (4777 by default).

Report the version before and after, and the dashboard URL, from its output. Tell the user to restart Claude Code
so the new hooks load (hooks are read at session start).

If it fails, show its output and stop. It leaves the running server alone when a `claude plugin` command fails.
