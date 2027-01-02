# session-observer

**One local dashboard for Claude Code, Codex, OpenCode, pi, omp and GitHub Copilot CLI.** Follow prompts, tool calls,
model steps, subagents, context use and failures as they happen. This package is the command that installs and updates it.

[![npm](https://img.shields.io/npm/v/session-observer?label=npm&logo=npm)](https://www.npmjs.com/package/session-observer)
[![Release](https://img.shields.io/github/v/release/radekwojpl2/session-observer?label=release)](https://github.com/radekwojpl2/session-observer/releases)
[![License: MIT](https://img.shields.io/github/license/radekwojpl2/session-observer?label=license&color=brightgreen)](https://github.com/radekwojpl2/session-observer/blob/main/LICENSE)
[![Dependencies: zero](https://img.shields.io/badge/dependencies-zero-brightgreen)](https://github.com/radekwojpl2/session-observer#development)

![Home with the sessions grouped by project folder, what each one is doing, and the views in the header](https://raw.githubusercontent.com/radekwojpl2/session-observer/main/docs/home.jpg)

## Install

Needs Node.js 18 or newer. Install for every agent set up on this machine, or name the agents
(`claude`, `codex`, `opencode`, `pi`, `omp`, `copilot`):

```sh
npx session-observer@latest install
npx session-observer@latest install claude codex
```

Then do the "Next:" steps the command prints:

- **Claude Code:** restart it, so it loads the hooks.
- **Codex:** start it, open `/hooks` and trust the Session Observer hooks.
- **OpenCode, pi, omp and GitHub Copilot CLI:** restart them.

Open the dashboard at <http://127.0.0.1:4777>, or run `/session-observer:dashboard` in Claude Code.

## Update

```sh
npx session-observer@latest update
```

This updates Session Observer for every agent it is installed for, and restarts the dashboard on the newest version.

## Usage limits of Claude Code

```sh
npx session-observer@latest statusline            # record the limits that Claude Code gives its status line
npx session-observer@latest statusline --remove   # take it out again
```

This shows the change to `statusLine` in your Claude Code `settings.json` and asks first. Your own status line stays.

## Dev builds

To test features before their release, use the dev channel. A dev build has `main` and the pull requests with the
label `dev`. Dev builds are GitHub prereleases, not npm versions: this command installs them.

```sh
npx session-observer@latest install --dev      # the dev channel; update then stays on it
npx session-observer@latest install --stable   # back to the releases
```

## What the command changes

| Agent | What `install` adds |
|---|---|
| Claude Code | The Session Observer plugin, from its marketplace (`claude plugin install`) |
| Codex | Hooks in `~/.codex/hooks.json`. Your other hooks stay. |
| OpenCode | A plugin file in OpenCode's plugin folder |
| pi, omp | An extension file in `~/.pi/agent/extensions` or `~/.omp/agent/extensions` |
| GitHub Copilot CLI | A hooks file, `~/.copilot/hooks/session-observer.json`. Your other hooks stay. |

Codex, OpenCode, pi, omp and GitHub Copilot CLI load a copy of the latest
[GitHub release](https://github.com/radekwojpl2/session-observer/releases), which the command downloads into
`~/.claude/session-observer/app/<version>` and checks against the release's checksum. Your own hooks, plugins and
extensions stay as they are.

## Use npx, not npm install

The package holds only this command and runs no install scripts. `npm install session-observer` installs nothing for
your agents, and a global install (`npm install -g`) keeps an old command until you update it. `npx …@latest` always
runs the newest command.

## Your data

Session Observer keeps everything on your machine. Session logs go to `~/.claude/session-observer`, and the dashboard
listens on `127.0.0.1` only. The logs can hold prompts, commands and tool output: treat them as sensitive. No session
data is sent anywhere, unless you turn on a model in **⚙ Settings → Model…** that is not on this machine.

## More

- [Full README](https://github.com/radekwojpl2/session-observer#readme): every view, settings, uninstall and troubleshooting
- [Report a security problem](https://github.com/radekwojpl2/session-observer/security/policy) (privately, not as an issue)
- [Issues](https://github.com/radekwojpl2/session-observer/issues)

MIT License
