<p align="center">
  <a href="https://andrewwilkinson.io/tools/astack/"><img src="docs/img/astack-scene.svg" width="420" alt="An isometric shipwright's tool chest, drawn in code by the web-graphics skill"></a>
</p>

# astack

[![npm](https://img.shields.io/npm/v/astack-skills?color=24563a&label=npm)](https://www.npmjs.com/package/astack-skills) [![check](https://github.com/ADWilkinson/astack/actions/workflows/check.yml/badge.svg)](https://github.com/ADWilkinson/astack/actions/workflows/check.yml) [![license](https://img.shields.io/npm/l/astack-skills?color=24563a)](LICENSE)

Thirteen skills that teach Claude Code, Codex and Cursor to design, test and ship, each with small scripts so the agent can check its own work.

Agents are very good at saying "done". They're less good at checking the mobile layout, noticing the event never fired, or spotting that production is still serving yesterday's build. And left alone, everything they design ends up purple, glassy and three cards wide.

I got tired of typing the same follow-ups, so I wrote them down once and gave the agent the tools to check its own work. **astack makes done mean live, measured and not slop.**

I'm Andrew ([@andrewwilkinson](https://x.com/andrewwilkinson)). Product engineer in London, eight years deep in crypto, founded Galleon, and keeper of a GitHub that is mostly a graveyard of side projects I'm proud of. These are the skills I use every day, with Claude and Codex doing most of the typing: at work on [Peer](https://peer.xyz), on [USDCtoFiat](https://usdctofiat.xyz) and [Peerlytics](https://peerlytics.xyz), across [my open source repos](https://github.com/ADWilkinson), and in the agents I run myself, from self-hosted agent infrastructure to an agentic Slack bot. Cleaned up so anyone can use them.

[Get started](#get-started) · [Skills](#skills) · [The tools](#the-tools) · [Does it help?](#does-it-actually-help) · [Staying current](#staying-current) · [Site](https://andrewwilkinson.io/tools/astack/)

## Install

```sh
npx astack-skills@latest install --agent all
```

That puts the skills in your project for Claude Code and Codex. Cursor reads the same folders; `--agent cursor` installs into `.cursor/skills` if you prefer. `--scope global` installs them for every project, in your home directory, and `--skill ship,deslop` picks a few. An unchanged folder is skipped. If a selected folder differs, nothing is written until you pass `--force`, which replaces that folder.

To see the skills and their example prompts, run `npx astack-skills@latest list --json`. To preview an install, add `--dry-run`. With `--json`, the CLI writes successful results to stdout and errors to stderr, and a failed command exits with a nonzero status. [Installation](docs/installation.md) has the rest.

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

With the [skills](https://skills.sh) CLI, which also covers Cursor, Gemini CLI and other agents:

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
oneshot this: add annual pricing and get it live
```

`oneshot` is for when you're not watching. Same work, then it merges, deploys, proves production is serving it and sends any authorized update. It only runs when you ask for it by name.

Both keep one working context and load other skills only when their procedure helps the next step. Required repository checks and delivery proof still apply.

## Skills

| Skill | Say | What it does |
| --- | --- | --- |
| [astack](skills/astack/SKILL.md) | "astack this" | Takes a task from idea to a proven, review-ready PR, with a done-check at every stage. Names the task's shape first (bug, feature, performance, refactor) so the proof fits, and labels every claim measured, inferred or not verified. |
| [oneshot](skills/oneshot/SKILL.md) | "oneshot this" | The same, all the way: merged, deployed, verified live and announced. You call it by name. |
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

Each one has a short guide in [docs/skills](docs/skills/). The [skill directory](https://andrewwilkinson.io/skills/) on my site lists them with example prompts, suggested pairings and what "working" looks like.

## The tools

Most skill packs tell the model to be thorough. These come with small scripts so it can actually check. The scripts use Node 22, and every skill carries its own copy. The Modern Web Guidance adapter also needs npm; its first use downloads the pinned upstream tool with telemetry disabled. Installing astack does not run it.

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

I gave the same model the same six tasks twice, once with astack and once without, and had a separate agent score both blind.

| Task | With astack | Without |
| --- | ---: | ---: |
| Rebrand a generic landing page | 20 | 14 |
| Add checkout analytics | 19 | 14 |
| Get a site ready to launch | 20 | 16 |
| QA and fix a signup flow | 20 | 17 |
| Deslop a landing page | 20 | 18 |
| Check an "it's shipped" claim | 18 | 18 |

Without it, the agent kept an unverified "Trusted by 10,000+ freelancers" on the page, let checkout count an order twice and launched with no idea where the traffic would come from. One run each and a same-family judge, so it's a strong signal rather than a benchmark. It also missed something: both brand results landed on the warm cream, serif and terracotta look that's everywhere right now, so the design skill now catches that too. The [case study](docs/case-study-pawpath.md) shows both. Full setup and raw scores are in [evals](evals/RESULTS.md).

## Staying current

Compare the installed copies with the published package without changing any files:

```sh
npx astack-skills@latest status --agent all
```

`status` marks each skill `matching`, `upgrade`, `modified` or `missing`. To upgrade, run `update`. It replaces copies you haven't edited, adds new skills to a full install, and stops on a copy you changed until you pass `--force`. `doctor` says which scripts this machine can run and what is installed where:

```sh
npx astack-skills@latest update --agent all
npx astack-skills@latest doctor
```

Patch releases can land on any day. A daily run reads the people and projects these skills are built from ([sources.json](https://github.com/ADWilkinson/astack/blob/main/sources.json): the official Anthropic and OpenAI blogs and changelogs, and the practitioners credited in the changelog), and when something makes a skill wrong or better it updates the skill and publishes. A second model reviews every change against the cited page first, and the run can only touch prose, never scripts or the CLI. [How it works](docs/self-improvement.md). To follow along, put the `update` line above on a schedule; it keeps the copies you edited.

## Make them yours

Fork it, change it, send PRs. Keep your own preferences outside the skills so updates don't wipe them: house rules in `CLAUDE.md` or `AGENTS.md`, your design direction in `DESIGN.md`, your writing voice in `VOICE.md`. The skills read those first.

Nothing here posts, messages, deploys to production or spends money unless you've said so for that exact thing. No background services, no telemetry. When it can't check something, it tells you.

Working on astack itself: `bun run metadata` syncs shared scripts and picker metadata, `bun run check` validates everything and runs the tests. See [CONTRIBUTING](CONTRIBUTING.md) and [SCOPE](SCOPE.md).

[MIT](LICENSE) 🏴‍☠️

If astack helps you ship, you can [sponsor my work on GitHub](https://github.com/sponsors/ADWilkinson).
