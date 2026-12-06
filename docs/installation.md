# Installation

## npm

```sh
npx astack-skills@latest install --agent all              # this project
npx astack-skills@latest install --agent all --scope global
npx astack-skills@latest install --agent claude --skill ship,deslop
npx astack-skills@latest install --agent all --dry-run    # print the plan without writing
npx astack-skills@latest list
```

`--agent all` installs into `.claude/skills/` (Claude Code) and `.agents/skills/` (Codex). `--scope global` uses the same folders in your home directory. An unchanged skill is skipped. If a selected folder differs, the command stops and writes nothing, including `--dry-run`, until you pass `--force` to replace that folder. Symlinked destinations are always refused. The installer has no network calls, background processes, telemetry or install hooks, and running it with no arguments only prints help. `list` prints the catalogue and accepts only `--json`. `--version` prints the package version.

Each install records the package version, selection and installed skill hashes in `.astack-receipt.json` next to the skill folders. To remove astack, delete the skill folders it copied and its receipt.

## Upgrading

```sh
npx astack-skills@latest update --agent all
npx astack-skills@latest update --agent all --scope global --dry-run
npx astack-skills@latest doctor
```

Update skips matching skills and upgrades copies that still match the receipt. It reports local changes as `modified` and exits with an error after upgrading any unmodified copies. A copy from before receipts is upgraded when it matches a published release (the package carries each release's skill hashes) and reported as `modified` when it was edited. An install from before receipts that holds every earlier skill counts as a full install, so update adds new skills to it. Use `--force` to replace those skill folders. Linked destinations are left alone, even with `--force`.

If the last install selected all skills, update adds missing catalogue skills. For a selected install, it reports missing skills as `available`. Use `status` to see which copies can be upgraded. Add `--json` to any of these commands for machine-readable output.

Doctor checks local tools and lists the receipt version and skill counts for each project and global destination. It reports the exit result of the offline GitHub.com auth check and whether a local credential is available. GitHub CLI needs a connection to validate the credential. Use `--strict` to fail when Node 22+ or Chrome is unavailable.

## Cursor

```sh
npx astack-skills@latest install --agent cursor
npx astack-skills@latest update --agent cursor --scope global
```

`--agent cursor` uses `.cursor/skills/` in the project or `~/.cursor/skills/` with `--scope global`. Cursor also reads `.agents/skills/` and `.claude/skills/` in both scopes. `--agent all` still targets Claude Code and Codex, so an existing install there already covers Cursor. The repository also ships a Cursor plugin manifest at `.cursor-plugin/plugin.json`.

## Plugins

```text
/plugin marketplace add ADWilkinson/astack
/plugin install astack@adwilkinson
```

```sh
codex plugin marketplace add ADWilkinson/astack
codex plugin add astack@adwilkinson
```

Claude Code prefixes plugin skills, so `ship` becomes `/astack:ship`. Pick one route per client, npm or plugin, so skills aren't discovered twice. Start a new session after installing.

## skills CLI

The [skills](https://skills.sh) CLI reads this repository's `skills/` folder and installs into Claude Code, Codex, Cursor, Gemini CLI and the other agents it supports:

```sh
npx skills@latest add ADWilkinson/astack
npx skills@latest add ADWilkinson/astack --skill ship --skill deslop
```

It installs from GitHub `main`, not the npm release, so use one route per client.

## Copying by hand

Copy any folder from `skills/` into your client's skills directory. Keep each folder whole: its `references/` and `scripts/` travel with it.

## What the tools need

| Script | Needs |
| --- | --- |
| `shoot.mjs` | Node 22+ and a local Chrome or Chromium (found automatically; override with `CHROME_PATH`) |
| `pr-state.mjs` | Node 22+, an authenticated GitHub CLI (`gh`), and Git to find the repo and branch from the checkout |
| `verify-live.mjs`, `page-audit.mjs` | Node 22+ and network access to the URL |
| `slop-scan.mjs`, `iso.mjs` | Node 22+ |
| `render-gate.mjs` | Node 22+ and a local Chrome or Chromium |
| `film.mjs` | Node 22+, a local Chrome or Chromium, and `ffmpeg` |
| `pdf.mjs` | Node 22+ and a local Chrome or Chromium |
| `modern-web.mjs` | Node 22+ and npm; the first use downloads the pinned `modern-web-guidance` package with telemetry disabled |

Each prints usage with `--help`. Run them from your project root, for example `node .claude/skills/ship/scripts/pr-state.mjs`.

## What the skills need from you

They use whatever your agent already has: the repo, a shell, a browser, Slack, analytics, your hosting CLI. astack doesn't provide those or their credentials. When something is missing, the skill says what it couldn't check instead of pretending.

`oneshot` only runs when you ask for it by name, because it merges and deploys. Everything else that has an outward effect (posting, messaging, production deploys, spending) waits for you to say so for that specific thing.
