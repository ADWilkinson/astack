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

If you set `CLAUDE_CONFIG_DIR`, Claude Code reads global skills from its `skills` folder and not from `~/.claude/skills`. `--scope global` puts them there too, for Claude only. Run it once for each account. Or install once with the variable unset and link each account to that folder with `ln -s ~/.claude/skills "$CLAUDE_CONFIG_DIR/skills"`; every command treats the link as the usual install. Copies already in `~/.claude/skills` are left alone, and `status` and `update` say when that is the only place astack is installed.

Each install records the package version, selection and installed skill hashes in `.astack-receipt.json` next to the skill folders. To remove astack, delete the skill folders it copied and its receipt.

## Upgrading

```sh
npx astack-skills@latest update --agent all
npx astack-skills@latest update --agent all --scope global --dry-run
npx astack-skills@latest doctor
```

Update skips matching skills and upgrades copies that still match the receipt. It reports local changes as `modified` and exits with an error after upgrading any unmodified copies. (`status` shows a changed copy that has no receipt as `different`.) A copy from before receipts is upgraded when it matches a published release (the package carries each release's skill hashes) and reported as `modified` when it was edited. An install from before receipts that holds every earlier skill counts as a full install, so update adds new skills to it. Use `--force` to replace those skill folders. Linked destinations are left alone, even with `--force`.

Three differences do not count as edits, because a disk or Git makes them without you: Windows line endings, every file marked executable, and the `._` and `.DS_Store` files macOS writes. An upgrade does not keep them.

An unedited copy from a later release than the package you ran is `newer`. Update leaves it and exits with an error, because the usual cause is an old package in the `npx` cache: run `npx astack-skills@latest`. To go back on purpose, name the version and pass `--force`.

If you install individual skills from different releases, the receipt tracks each skill's version. For example, adding `deslop` from an older package leaves a newer copy of `web-design` protected on the next update. Doctor shows the highest recorded version for the folder. Use `status` to check each skill.

After a full install, update adds missing catalogue skills, even if you later installed one of them by name with `--skill`. For a selected install, it reports missing skills as `available`. Each agent folder and scope keeps its own choice. To go from a full install to a selected one, delete that folder's `.astack-receipt.json` and the skills you don't want, then run `install --skill` with the ones you keep. Use `status` to see which copies can be upgraded. Add `--json` to any of these commands for machine-readable output.

Doctor checks local tools and lists the receipt version and skill counts for each project and global destination. It reports whether GitHub CLI has a local credential; it makes no network call, so it does not validate that credential online. Use `--strict` to fail when Node 22+ or Chrome is unavailable.

## Grok Build (formerly Cursor)

Cursor became Grok Build in November 2026. Its folders and the `--agent cursor` option kept their names:

```sh
npx astack-skills@latest install --agent cursor
npx astack-skills@latest update --agent cursor
```

`--agent cursor` uses `.cursor/skills/` in the project or `~/.cursor/skills/` with `--scope global`. The desktop app also reads `.agents/skills/` and `.claude/skills/` in both scopes, so an existing `--agent all` install already covers it. The repository ships a plugin manifest at `.cursor-plugin/plugin.json` too.

The terminal app does not read those project folders. Install for it with `--agent codex --scope global`, which writes `~/.agents/skills/`, the one folder both apps read.

## Plugins

```text
/plugin marketplace add ADWilkinson/astack
/plugin install astack@adwilkinson
```

```sh
codex plugin marketplace add ADWilkinson/astack
codex plugin add astack@adwilkinson
```

Both clients prefix plugin skills, so `ship` becomes `/astack:ship` in Claude Code and `$astack:ship` in Codex. Pick one route per client, npm or plugin, so skills aren't discovered twice. Start a new session after installing.

## skills CLI

The [skills](https://skills.sh) CLI reads this repository's `skills/` folder and installs into Claude Code, Codex, Grok Build, Gemini CLI and the other agents it supports:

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
| `render-gate.mjs`, `pdf.mjs`, `taste.mjs` | Node 22+ and a local Chrome or Chromium |
| `film.mjs` | Node 22+, a local Chrome or Chromium, and `ffmpeg` |
| `fi.mjs` | Node 22.13+ or Bun, a local Chrome or Chromium, and `ffmpeg` for sheets and video |
| `fix-history.mjs` | Node 22+ and Git |
| `modern-web.mjs` | Node 22+ and npm; the first use downloads the pinned `modern-web-guidance` package with telemetry disabled |

Each prints usage with `--help`. Run them from your project root, for example `node .claude/skills/ship/scripts/pr-state.mjs`.

The ones that open Chrome keep its sandbox on, because the pages are often someone else's. Chrome will not start that way as root or in a container that forbids it. There, set `SHOOT_CHROME_FLAGS=--no-sandbox` for pages you trust.

## What the skills need from you

They use whatever your agent already has: the repo, a shell, a browser, Slack, analytics, your hosting CLI. astack doesn't provide those or their credentials. When something is missing, the skill says what it couldn't check instead of pretending.

`oneshot` only runs when you type it as a command (`/oneshot`, or `$oneshot` in Codex), because it merges and deploys. Everything else that has an outward effect (posting, messaging, production deploys, spending) waits for you to say so for that specific thing.
