# astack

[![npm](https://img.shields.io/npm/v/astack-skills?color=24563a&label=npm)](https://www.npmjs.com/package/astack-skills) [![check](https://github.com/ADWilkinson/astack/actions/workflows/check.yml/badge.svg)](https://github.com/ADWilkinson/astack/actions/workflows/check.yml) [![license](https://img.shields.io/npm/l/astack-skills?color=24563a)](LICENSE)

Thirteen skills that teach Claude Code, Codex and Grok Build (formerly Cursor) to design, test and ship. Eleven carry small scripts, so the agent can check its own work.

Agents are very good at saying "done". They're less good at checking the mobile layout, noticing the event never fired, or spotting that production is still serving yesterday's build. And left alone, everything they design ends up purple, glassy and three cards wide.

I got tired of typing the same follow-ups, so I wrote them down once and gave the agent the tools to check its own work. **astack makes done mean live, measured and not slop.**

I'm Andrew ([@andrewwilkinson](https://x.com/andrewwilkinson)). Product engineer in London, eight years deep in crypto, founded Galleon, and keeper of a GitHub that is mostly a graveyard of side projects I'm proud of. These are the skills I use every day, with Claude and Codex doing most of the typing: at work on [Peer](https://peer.xyz), across [my open source repos](https://github.com/ADWilkinson), and in the agents I run myself, from self-hosted agent infrastructure to an agentic Slack bot. Cleaned up so anyone can use them.

[Get started](#get-started) · [Skills](#skills) · [The tools](#the-tools) · [Does it help?](#does-it-actually-help) · [Staying current](#staying-current) · [Site](https://andrewwilkinson.io/tools/astack/)

## Install

```sh
npx astack-skills@latest install --agent all
```

That puts the skills in your project for Claude Code and Codex. The Grok Build desktop app reads the same folders; `--agent cursor` installs into `.cursor/skills` if you prefer. `--scope global` installs them for every project, in your home directory, and `--skill ship,deslop` picks a few. An unchanged folder is skipped. If a selected folder differs, nothing is written until you pass `--force`, which replaces that folder.

To see the skills and their example prompts, run `npx astack-skills@latest list --json`. To preview an install, add `--dry-run`. With `--json`, results go to stdout and errors to stderr, except that an `update` blocked by your own edits reports its `error` inside the JSON. A failed command exits with a nonzero status. [Installation](docs/installation.md) has the rest.

Or do what I do and paste this repo's link to your agent with "install this". It reads the same instructions you just did.

### Try one skill on your README

From a project with a `README.md`, install the `deslop` skill and run its copy check on that file:

```sh
npx astack-skills@latest install --agent codex --skill deslop
node .agents/skills/deslop/scripts/slop-scan.mjs README.md --only prose
```

The scanner reports matching lines for you to review. It leaves the file untouched. For Claude Code, use `--agent claude` and run the same script under `.claude/skills/deslop/`. The installer prints an example prompt for the first skill you selected.

### Other installers

As a plugin:

```text
/plugin marketplace add ADWilkinson/astack
/plugin install astack@adwilkinson
```

```sh
codex plugin marketplace add ADWilkinson/astack
codex plugin add astack@adwilkinson
```

With the [skills](https://skills.sh) CLI, which also covers Grok Build, Gemini CLI and other agents:

```sh
npx skills@latest add ADWilkinson/astack
npx skills@latest add ADWilkinson/astack --skill web-design
```

## Get started

Two ways in, depending on whether you're watching.

```text
astack this: add annual pricing to the billing page. phones matter most
```

`astack` takes it to a PR you'd be happy to merge. It reads the context, plans, builds, uses the thing like a customer, adds relevant tracking, cleans up the diff, and verifies the result. A separate reviewer joins when the risk or judgment calls for one.

```text
/oneshot add annual pricing and get it live
```

`oneshot` is for when you're not watching. Same work, then it merges, deploys, proves production is serving it and sends any authorized update. Because it merges and deploys, only you can start it, by typing the command: `/oneshot` in Claude Code and Grok Build, `$oneshot` in Codex, or `/astack:oneshot` and `$astack:oneshot` if you installed the plugin. Writing "oneshot this" in a sentence doesn't load it.

Both keep one working context and load other skills only when their procedure helps the next step. Required repository checks and delivery proof still apply.

## Skills

| Skill | Say | What it does |
| --- | --- | --- |
| [astack](skills/astack/SKILL.md) | "astack this" | Takes a task from idea to a proven, review-ready PR, with a done-check at every stage. Names the task's shape first (bug, feature, performance, refactor) so the proof fits, and labels every claim measured, inferred or not verified. |
| [oneshot](skills/oneshot/SKILL.md) | `/oneshot` | The same, all the way: merged, deployed, verified live and announced. Only runs when you type the command. |
| [context](skills/context/SKILL.md) | "read the thread first" | Pulls the Slack thread, issue, PRs, git history and analytics that actually change the task into a short brief. |
| [web-design](skills/web-design/SKILL.md) | "this looks AI-generated" | Gives the UI a real direction, measures the taste of any site or image you point at, keeps a DESIGN.md so it sticks, animates with purpose, builds gestures that track the finger, stress-tests it with worst-case data, and checks it on a phone in light and dark. |
| [modern-web-guidance](skills/modern-web-guidance/SKILL.md) | "use current web guidance" | Searches pinned browser guides before frontend work and checks scoped legacy-pattern findings during review, with telemetry disabled. |
| [web-graphics](skills/web-graphics/SKILL.md) | "make a hero graphic" | Isometric scenes, animated sticker icons, flat illustrations, ASCII art, icons, share cards and designed PDF documents, built in code. |
| [deslop](skills/deslop/SKILL.md) | "this sounds like AI" | Finds the tells in copy, UI and code, fixes them, and can learn your voice from your own writing. |
| [instrument](skills/instrument/SKILL.md) | "can we measure this" | Tracking that fires once, on real success, and a query you can actually trust. |
| [discoverability](skills/discoverability/SKILL.md) | "why doesn't ChatGPT mention us" | Checks what Google and AI crawlers really see, fixes it, measures before and after. |
| [dogfood](skills/dogfood/SKILL.md) | "use it like a customer" | Walks the real journeys signed in, fixes what breaks, goes round again, and leaves a verify map so the next run starts in minutes. |
| [harden](skills/harden/SKILL.md) | "make sure this never breaks again" | Turns every bug the repo already fixed into a test seen failing without the fix, then finds the invariants the code relies on and proves each one or finds a counterexample. |
| [ship](skills/ship/SKILL.md) | "ship it" | Clears CI and review comments, verifies the affected behavior with a check that can fail, speeds up slow CI without weakening it, deploys, and proves production is serving it. Also checks other people's "it's shipped". |
| [launch](skills/launch/SKILL.md) | "we launch tomorrow" | Share cards, demo clips and launch films, page checks, posts for X and Show HN, a tracker and how you'll read the results. |

Each one has a short guide in [docs/skills](docs/skills/). The [skill directory](https://andrewwilkinson.io/tools/astack/#skills) on my site lists them with example prompts, suggested pairings and what "working" looks like.

## The tools

Most skill packs tell the model to be thorough. These come with small scripts so it can actually check. The scripts need Node 22, and each skill that uses one carries its own copy. The Modern Web Guidance adapter also needs npm; its first use downloads the pinned upstream tool with telemetry disabled. Installing astack does not run it.

- `shoot.mjs` screenshots a page on a phone and on desktop, light and dark, and flags buttons, links and form controls Chrome exposes without a name, stranded words, tiny tap targets, anything spilling sideways, inputs that will zoom the page, hover that is not gated to a real pointer, and (with `--shift`) a loading state whose boxes do not match the loaded page.
- `pr-state.mjs` reads every check on the current commit and every unresolved review thread. `--watch` sits in the background and pings you when something changes.
- `verify-live.mjs` confirms the URL is serving the commit you shipped, not a cached copy of the last one.
- `slop-scan.mjs` finds the usual suspects, from "seamless" to gradient headlines to emoji bullets, and explains why each one reads as generated. <!-- slop-scan: ignore-line -->
- `page-audit.mjs` shows what crawlers and link previews see, like a forgotten noindex or a broken share card.
- `modern-web.mjs` searches browser guides and scans affected local frontend paths for legacy-pattern candidates. It pins the upstream version, disables telemetry and refuses installation, mutation commands and scans outside the checkout. Findings still need source and browser-policy checks.
- `iso.mjs` turns a small scene description into clean isometric SVG with the geometry right, because nobody should hand-roll isometric maths.
- `render-gate.mjs` renders a card, slide or page at each size and fails it when the brand font quietly fell back, the copy drifted from what was asked, text got clipped, or a colour isn't one of your tokens.
- `taste.mjs` measures a reference site or image: the faces and type scale it really renders, colours by how much of the page they cover, radii, spacing, and the transitions and keyframes that actually run. It drafts the values for DESIGN.md so "make it feel like this" starts from numbers.
- `fix-history.mjs` reads git history for the bugs a repo already fixed, which of those fixes never got a test, and the files that keep breaking.
- `film.mjs` turns an HTML page with CSS animations into an MP4, frame by frame, so a demo clip is code you can fix and re-render. It refuses films that open on black, never move, or come out different each take.

## Does it actually help?

In October 2026, on astack 0.3.0, I gave the same model the same six tasks twice, once with astack and once without. A separate agent scored both blind, against rubrics I wrote.

<picture>
  <source media="(max-width: 600px)" srcset="docs/img/paired-scores-mobile.svg">
  <img src="docs/img/paired-scores.svg" width="800" alt="Scores out of 20, without and with astack. Rebrand 14 to 20, analytics 14 to 19, launch 16 to 20, signup 17 to 20, page cleanup 18 to 20 and release verification 18 in both runs.">
</picture>

<details>
<summary>Scores by task</summary>

| Task | With astack | Without |
| --- | ---: | ---: |
| Rebrand a generic landing page | 20 | 14 |
| Add checkout analytics | 19 | 14 |
| Get a site ready to launch | 20 | 16 |
| QA and fix a signup flow | 20 | 17 |
| Deslop a landing page | 20 | 18 |
| Check an "it's shipped" claim | 18 | 18 |

</details>

Without it, the agent kept an unverified "Trusted by 10,000+ freelancers" on the page, let checkout count an order twice and launched with no idea where the traffic would come from. One run each and a same-family judge, so treat a two-point gap as noise and the bigger ones as a signal, not a benchmark. It also missed something: both brand results landed on the warm cream, serif and terracotta look that's everywhere right now, so the design skill now catches that too. The [case study](docs/case-study-pawpath.md) shows both. Full setup and raw scores are in [evals](evals/RESULTS.md).

## Staying current

Compare the installed copies with the published package without changing any files:

```sh
npx astack-skills@latest status --agent all
```

`status` marks each skill `matching`, `upgrade`, `modified`, `missing`, `newer` (from a later release than the one you ran), `different` (changed, with no install record to compare against) or `linked` (a symlink, left alone). To upgrade, run `update`. It replaces copies you haven't edited and adds new skills to a full install. A copy you changed, or one from a later release, is left as it is and the command exits 1; pass `--force` to replace it. `doctor` says which scripts this machine can run and what is installed where:

```sh
npx astack-skills@latest update --agent all
npx astack-skills@latest doctor
```

Patch releases can land on any day. A daily run reads the people and projects these skills are built from ([sources.json](https://github.com/ADWilkinson/astack/blob/main/sources.json): the official Anthropic and OpenAI blogs and changelogs, and people and projects credited in the changelog), and when something makes a skill wrong or better it updates the skill and publishes. A second model reviews every change against the cited page first, and the run can only change the skills' text, the docs, picker metadata and version numbers, never scripts or the CLI. [How it works](docs/self-improvement.md). To follow along, put the `update` line above on a schedule. It keeps the copies you edited, and exits 1 on each run while there is one.

## Make them yours

Fork it, change it, send PRs. Keep your own preferences outside the skills so updates don't wipe them: house rules in `CLAUDE.md` or `AGENTS.md`, your design direction in `DESIGN.md`, your writing voice in `VOICE.md`. The skills read those first.

Nothing here posts, messages, deploys to production or spends money unless you've said so for that exact thing. No background services, no telemetry. When it can't check something, it tells you.

Working on astack itself: `bun run metadata` syncs shared scripts and picker metadata, `bun run check` validates everything and runs the tests. See [CONTRIBUTING](CONTRIBUTING.md) and [SCOPE](SCOPE.md).

[MIT](LICENSE) 🏴‍☠️

If astack helps you ship, you can [sponsor my work on GitHub](https://github.com/sponsors/ADWilkinson).
