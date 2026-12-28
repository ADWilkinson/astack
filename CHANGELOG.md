# Changelog

## 0.18.2

Fixes from using astack as a newcomer.

- The installer's advice names a command you can paste. After `npx astack-skills@latest install --skill nope` it said "Use astack list", and most people who run it that way have no `astack` command. Its help and errors now give the `npx` line.
- `shoot` leaves out text inside a closed `<details>`. Those paragraphs have a size but no visible words, so they came out as `stranded words: p: … (last line 29%)`. The list stops at eight, and on one real page seven of the eight were these, so faults a reader could see were pushed off the end. `render-gate` and `taste` skip the same hidden text. A `render-gate --expect` line that sits in a closed section used to pass and now fails, because nobody can see it.
- The scripts that open a browser keep Chrome's sandbox on. They used to turn it off without saying so when `CI` was set or when run as root, although the pages they open are often someone else's. If you run them as root, or in a container that forbids the sandbox, set `SHOOT_CHROME_FLAGS=--no-sandbox` for pages you trust. Chrome will not start there without it, and the error now says so.

## 0.18.1

`web-design` corrects its rule for dismissing a sheet, card or toast with a flick. The old formula ignored direction and averaged the whole drag, so a flick back to cancel could dismiss, and a slow drag that ended in a flick could be ignored. The rule now takes the speed and direction of the last move, counts a finger that stopped before lifting as still, and returns to rest when the browser cancels the gesture. From Emil Kowalski's fixes for [drag speed](https://github.com/emilkowalski/skills/commit/4c6dc52d859877d0e5db3897205ba70f4521483f), [the last move](https://github.com/emilkowalski/skills/commit/eb6314c1d9843e030db9bf23ce69b6185baaa3e4) and [cancelled gestures](https://github.com/emilkowalski/skills/commit/2438e23603a7dd34d4e5740f905abcbe23145fd4). The 0.11px/ms cutoff for a flick out is unchanged and matches the last-move commit. The drag-speed commit supplies the 0.2px/ms for a flick back; its own Motion sheet example asks for 0.5px/ms to dismiss, which the rule does not adopt. In 18 synthetic swipes, three handlers written from the old text each got 14 right, dismissing on every flick back, and three from the new text got all 18: a small sample, on one model.

## 0.18.0

Global installs follow `CLAUDE_CONFIG_DIR`, a full install stays full, and more than a dozen faults are fixed in the bundled scripts.

- `web-design` names one more tell: a coloured tab or notch sticking out of a card's top edge. From birep's [LLM UI Smells](https://gist.github.com/birep/bb865b2799d3f86d55fde62d7911afbb).
- Seven instructions told an agent something wrong. `context` gave a pull request command that `gh` refuses to run, and an issue command that leaves out the title and first post when its output is piped. Both work now, and it also fetches the comments on lines of code. `launch`'s contact sheet covers the whole film instead of its first seven seconds. `web-graphics` checks a share card with `render-gate`, which catches a missing font; `shoot` passes it. `web-design` no longer says loading regions stop at eighty, says when `--shift` really exits 2, and points at the exceptions to its 300ms rule.
- The skills say less twice. Many rules that a skill repeated in its own reference are stated once, and `deslop` keeps its code patterns in a file of their own, so a writing task no longer loads them.
- The package no longer carries the installer's source next to the built copy.
- `ship`'s guide to faster CI gives every run outside a pull request its own `concurrency` group. With the example it used to give, a newer push cancelled a run that was still waiting, so that commit was never checked.
- The web guides come from Google's `modern-web-guidance` 1.0.5, up from 1.0.3. It adds guides for ratings, skeletons and element shapes, and renames `interest-triggered-tooltips` to `tooltip`. `legacy-scan --json` now lists the scanned paths as `targets` where it had `targetDir`.
- `web-graphics` checks the width of ASCII art in characters. On macOS the command it used to give counted bytes, so it reported different widths for lines that match.

Faults in the bundled scripts:

- `modern-web` works on Windows, where every command used to fail with "Could not run pinned Modern Web Guidance through npm".
- `fix-history` counts a fix whose subject says prefix or suffix, and a crash, bug, hotfix or regression whose subject says format, such as "Crash on unknown date format". It used to drop them.
- `slop-scan` flags `except Exception as e:`, `except (KeyError, ValueError):` and `except json.JSONDecodeError:` when all they do is `pass`, on the same line or the next. A `--fail-on medium` gate can fail on code it used to pass.
- `iso` makes the drawing larger when a label looks too long for it. The width is an estimate, because the page picks the face.
- `shoot`, `render-gate`, `taste`, `film` and `pdf` open a local `card.html?theme=dark` or `card.html#dark`. They used to look for a website called `card.html`.
- `shoot --full` captures a tall page in several pictures, `390-light.png`, `390-light-2.png` and so on. One picture holds 4,096px of page at the default scale. Past 8,192px, or 4,096px with some software rendering, Chrome drew the top of the page again in place of the rest, and the script passed it.
- `shoot --full` loads the pictures a page marks as lazy. They used to come out blank unless they were near the top.
- `shoot` captures an SVG at its own size at phone widths. It used to shrink the drawing to about a third and ask for a viewport tag, which an SVG cannot have.
- `fi frame` refuses a frame that is not a number. It used to draw frame 0.
- `fi` works on Windows, and from a folder with `#` or `%` in its name.
- `render-gate --design` reads the faces of a `DESIGN.md` with Windows line endings, no quotes, quotes inside quotes, lists, or values such as `Futura 700`. It used to skip the font check without saying so, or fail a sound page because it had read only some of the faces. A page in the wrong face can fail now. When a file names a face it cannot follow, such as `var(--body)` with no definition, the report says the fonts were not compared.
- `taste` lists the keyframes of every animation on an element, not only the first, and measures more than one width of an address that ends in a `#fragment`.
- `pdf` no longer reports text meant only for screen readers as cut off, or absolutely placed text that the box around it does not hold.
- `film --help` says that a page with an infinite animation has to state its length. The script always asked for one.
- `slop-scan` prints all of its output when `--fail-on` finds something. Piped, it used to stop at 64 to 128 KB, which broke `--json`. It also stops quietly when piped into `head`, where it printed a crash trace.
- `fix-history` leaves out routine dependency updates such as `fix(deps): update vite to v8`. Renovate's titles filled the list of fixes to test: 20 of 20 candidates in Vite's own repository.

The installer:

- `--scope global` puts Claude's skills in the `skills` folder of `CLAUDE_CONFIG_DIR` when that is set, which is where Claude Code reads them. They used to go to `~/.claude/skills`, so a second account got nothing while `status` said everything matched. Accounts whose `skills` folder links to `~/.claude/skills` work as before. Copies already in `~/.claude/skills` are left alone, and `status` and `update` say when astack is only there.
- `status`, `install` and `update` recognise a copy nobody edited when it sits on an exFAT or FAT disk or under WSL's `/mnt/c`, has the `._` files macOS leaves on such disks, or came from Git with Windows line endings. Every skill there used to read as `modified`, so nothing upgraded without `--force`. A copy with any other change still reads as `modified` and is not overwritten.
- After a full install, `install --skill deslop` keeps the install full, so `update` still adds the skills new releases bring. It used to turn it into an install of `deslop` alone, and `update` listed the new skills as `available` without adding them. To narrow a full install on purpose, see [Upgrading](docs/installation.md#upgrading).
- `update` adds new skills to a full install from before 0.16.0 again. Since 0.16.1 it had treated one as a selected install and recorded it that way. If you updated such an install since, run `update` and then `install`, both with your own `--agent`, once.

## 0.17.0

The scripts that drive a browser now share one helper, `chrome.mjs`, and an audit of all of them turned up checks that passed broken work, failed sound work or never ended.

- On macOS, headless Chrome no longer opens "Keychain Not Found" dialogs when `HOME` has no login keychain.
- `shoot` and `taste` end with an error when Chrome dies or a page does not finish loading within 20 seconds. They used to exit 0 with no output, or hang. Capturing one page takes about a second instead of twenty.
- Stopping any browser script takes Chrome and its temporary profile with it. On Linux, every run also left Chrome's own folders in `/tmp`; it no longer does.
- `shoot` refuses arguments it cannot use, fails when `--click` matches nothing, compares every region with `--shift` rather than the first 80, and runs its phone checks on a page with no viewport tag, which it now reports.
- `render-gate` finds text cut by a parent box, required copy that paints invisibly, and tokens written in `oklch()`. It opens `.svg` files. `--canvas` is new: use it for a card, slide or frame, so that text running past an edge fails.
- `render-gate`, `shoot` and `pdf` no longer fail a page because an iframe in it returned 404, or because it has no favicon. On Linux, `render-gate` no longer fails one for naming no font.
- `taste` refuses an error page, and reports the face and colours that painted rather than the ones the stylesheet asked for.
- `pdf` keeps the page images of other documents in the same folder, and judges text size and clipping by what prints.
- `film` pads a short audio track instead of cutting the video to it.
- `fi` refuses options it does not know and says why an icons file did not load.

The checks that decide whether a change can merge or is live had the same kinds of fault:

- `verify-live` refuses an empty `--expect`, `--contains` or `--absent`. An unset variable used to report SERVING. It compares text as a reader sees it, so an escaped apostrophe no longer hides old copy, accepts the short SHA a site shows, and gives up on a server that never answers.
- `pr-state` counts the newest run of each check rather than the worst, so a check that failed and then passed on a re-run reads as passed. A head with no checks is pending for three minutes instead of ready at once. `--watch` no longer reports old comments as new after a rate limit.
- `page-audit` fails a page whose `noindex` is in a second robots tag or written as `none`, merges the `robots.txt` groups that name the same crawler, matches rules against the query string, and treats a `robots.txt` that returns a server error as closed. It reads every declared sitemap, gzipped ones too, and looks for the exact URL.
- `slop-scan` exits 1 when it scanned nothing or `--fail-on` has no value, where it used to pass. It names any file you gave it that it cannot read, puts each hit on its own line, and no longer takes minutes over an inlined image.
- `fix-history` finds a fix's test when `--path` leaves the test's folder out, or when the file name is not ASCII. Both used to count as untested.
- `iso` names the item it cannot draw (a missing number, a colour that is not in the palette) instead of writing a broken SVG. It accepts `--out`, like the other scripts.

The installer:

- An older package no longer replaces skills that a later release installed, which a stale `npx` cache could do without a word. `status` marks them `newer`, and `update` leaves them and exits 1 until you pass `--force`.
- Opening a skill's folder in Finder no longer makes it `modified`.
- Ctrl-C during an install waits until the folders are in place. It could leave your edited copy in a hidden backup folder.
- `doctor` counts an unedited copy of an older release as `upgrade`, where it said `modified`. It recognises a sign-in from a GitHub CLI before 2.103, and lists `fi.mjs`.

The skills:

- `web-design` and `deslop` cover three more tells: text from the brief or the stack shown to the person using the screen, the server's own words as labels, and a badge that never changes. `slop-scan` flags the common cases as `context-leak`, `perpetual-badge` and `slash-eyebrow`. They draw on birep's [LLM UI Smells](https://gist.github.com/birep/bb865b2799d3f86d55fde62d7911afbb). In six builds of one screen, raw job states reached the page in two of three with the old text and none of three with the new: a small sample, on one model.
- `discoverability` tells crawlers apart from `robots.txt` tokens, and points at Search Console's report and opt-out for AI answers.
- `ship` reads every unresolved review thread whatever its age. Its CI recipe no longer cancels runs on `main`.
- `harden` runs the full suite once at the end and repeats only the new tests that depend on timing, concurrency or generated input. It used to ask for two full runs. Given one synthetic task, three of three answers planned two full runs with the old text and one with the new: a small sample, on one model.
- `context` states its source-trust rule outright. The rule sat under a "Never" heading, so read literally it said the opposite. The 20-line cap on a brief is gone; what belongs in one is still decided by whether it changes the next step.
- `web-design` stops its render loop when a pass finds nothing worth fixing, rather than after a set number.
- Facts that had gone stale: how Safari picks its tint colour and which font overrides it applies, the names Radix gives its transform origins, how Playwright splits shards, and the image size WhatsApp will preview.

The daily run that publishes patch releases:

- A change that fails review gets one revision from the writer before it is rejected.
- Its gate compares the whole checkout with the commit it started from, so work a model step committed or left behind is checked too. A skill cannot gain frontmatter settings or a command that runs as it loads.
- It publishes only the commit that was checked, and finishes a release that stopped partway.

The routing eval passes a request only when the skills it expects loaded. Loading nothing but a tolerated extra used to count. No recorded score changed.

## 0.16.7

Corrected `context`'s source-trust rule so fetched material is treated as evidence, and code offered by a source is inspected rather than run. Prompted by Emil Kowalski's [ui-research security correction](https://github.com/emilkowalski/skills/commit/82d613b20ae1ef6e8c1951232d8f8edabf784f95).

## 0.16.6

Two lines in the shared verification reference, from Eric Zakariasson's [prompt for rebuilding a repository's development lifecycle](https://x.com/ericzakariasson/status/2132605256504955043) around coding agents. Most of it was already covered.

- For a bug, the evidence that will prove the fix is named and the fault captured before the fix is written.
- A rule that has earned its place goes to the highest level that can hold it: an API or type that rules the mistake out, then a check, then a sentence. The old line started at the check.
- `sources.json` adds the author, so the daily run reads the rest.
- Checked with three runs of each version on one synthetic bug request: with the new text all three named the proof and captured the fault before the fix; with the old text none did both. A small sample, on one model.

## 0.16.5

The README that ships with the package and shows on npm is reorganised. No skill text or script changed.

- It opens with what astack is, then the reason it exists, and carries the isometric tool-chest scene the `web-graphics` skill drew.
- Install is down to the one command and its flags. `status`, `update`, `doctor` and the daily releases have their own "Staying current" section.
- The eval note no longer points at a version number from before the design skill learned to catch the cream-and-terracotta look.

## 0.16.4

astack now keeps itself current. No skill text changed in this release; it is the first one published by the new pipeline.

- A daily run scans the sources in [sources.json](https://github.com/ADWilkinson/astack/blob/main/sources.json): the X profiles and repositories earlier releases credit, plus the official Anthropic and OpenAI blogs and the Claude Code and Codex changelogs. A day with nothing new uses no model.
- When something is new, one model run decides whether it meets the bar in `SCOPE.md`. Most days it changes nothing. A change must pass a fixed gate (prose and version fields only, no new link hosts, no install or bypass wording), `bun run check` and an independent review against the cited page before it is committed, published through trusted publishing and tagged.
- The README says how to follow the releases: schedule `npx astack-skills@latest update --agent all`. [docs/self-improvement.md](docs/self-improvement.md) describes the run and its limits.

## 0.16.3

Four more changes from the audit against Anthropic's [Unhobbling agent harnesses](https://claude.dev/blog/unhobbling-agent-harnesses/) guidance. No safety rule changed: approvals, the merge gate, never `--admin` and the ask-first list read as before.

- `astack`, `ship` and `oneshot` state a goal and completion criteria instead of numbered stage scripts. The order is kept only where it protects something: the merge gate, the merge read-back, then deploy and live proof.
- `astack` no longer tells the agent to open every cited `file:line` a delegate reports. Findings are leads, spot-checked where they change the decision or the report.
- `web-design`'s review rubric marks findings "fix before shipping" or "optional" instead of MUST-FIX and NICE-TO-HAVE.
- `release-history.json` includes the tree hashes from the `v0.16.1` and `v0.16.2` tags.

## 0.16.2

Wording fixes from an audit against Anthropic's [Unhobbling agent harnesses](https://claude.dev/blog/unhobbling-agent-harnesses/) guidance. The suite had no boosters, verification rituals or delegation mandates to remove; these three lines were the findings.

- `astack` no longer sizes a small fix's plan two ways. The planning reference decides: an obvious one- or two-file change needs no plan.
- `astack` says not to comment on the PR when a watched event needs no action, instead of "stay quiet", which could also be read as holding back updates to the user.
- `web-design`'s mobile reference describes what `shoot.mjs` reports without comparing it to an earlier version.

## 0.16.1

A shared vocabulary so agents can ask for a precise quality instead of a vague one. Prompted by Lauren Tan's [learn new words](https://x.com/poteto/status/2128224903812006072) and Ziwen Xu's [game-dev vocabulary](https://x.com/ziwenxu_/status/2129076297951322265) built on that post. Only the web- and software-relevant terms are included; rendering, lighting, materials, nature, audio and game-feel physics are left out.

- New [vocabulary](shared/references/vocabulary.md) reference: 69 terms across responsiveness, interface, systems correctness, performance and production. Each line is the term, a plain definition, and when to ask for it.
- `web-design`, `astack`, `ship` and `harden` link the file on demand when a quality request is vague. The terms are not inlined into those skills.
- `release-history.json` now includes the skill tree hashes from the `v0.16.0` tag, so pre-receipt 0.16.0 installs can be told from locally edited copies.

## 0.16.0

Rigour, taste and painless upgrades. One new skill, two new scripts, and an installer that can update itself without touching your edits. Ideas come from Lauren Tan's [pstack](https://github.com/cursor/plugins/tree/main/pstack) (MIT) and her posts on [ambitious prompts](https://x.com/poteto/status/2126754224843473374) and [being empirical](https://x.com/poteto/status/2127183911050690606), and from Ibelick's [extract-taste](https://github.com/ibelick/skills) (MIT). Each is paraphrased; no files were copied.

- New `harden` skill: `fix-history.mjs` reads git history for the bugs a repo already fixed, which fixes never got a test and the files that keep breaking. Each chosen fix becomes a test that is watched failing on the pre-fix commit and passing on the current one. The invariants the code relies on are written as falsifiable sentences with `file:line` and settled by a type, a property test, a constraint or a counterexample, each labelled proven, inferred or broken.
- `web-design` gains taste extraction. `taste.mjs` loads a reference site in headless Chrome and reports the faces and type scale it really renders (weighted by text), colours by share of text and of painted area, borders, radii, shadows, spacing and width steps, the transitions and keyframes in use and the root custom properties; an image gives its palette with shares. It drafts values named by role for DESIGN.md, and the reference turns them into three to six numbered rules, a specimen and one new piece built only from the rules. `reference-study` uses the same script instead of a console snippet. `web-graphics` measures a reference image's palette the same way.
- `astack` names the task's shape before planning (bug fix, feature, performance, refactor, investigation, rewrite), because the shape decides the proof: a failing repro first, a measured baseline, characterisation tests, a differential harness. A hillclimb loop keeps only measured wins, one commit each. Every claim in the result is labelled measured, inferred or not verified.
- `ship` writes the change's blast radius in the PR body (callers, data readers, config and journeys), each with how it was checked. `dogfood` leaves a verify map (start command, test accounts, journeys with the commit they last passed on, traps) so the next run starts in minutes.
- The CLI records an install receipt next to the skills. `astack update --agent all` replaces only copies that are unchanged since astack installed them, adds new skills when you installed them all, and stops on a locally edited copy until `--force`. `status` tells an older copy from an edited one. `astack doctor` reports which scripts this machine can run (Node, Chrome, gh, ffmpeg, npm, git) and what is installed where. No network calls.
- Installs made before receipts upgrade too: `release-history.json` records each skill's tree hash in every published release (`bun run history` regenerates it), so a copy that matches a release is upgraded and a copy you edited is kept. Tested against a real 0.15.1 install.
- `bun run check` gives package and installer tests 30 seconds each, because the npm prepack fixture can pass five seconds on a busy machine.
- `--agent cursor` installs into `.cursor/skills`, and a `.cursor-plugin` manifest ships with the package. Cursor also reads the Claude and Codex folders, so `--agent all` stays Claude and Codex.
- Routing cases for harden, taste extraction and a measured performance request; script tests for `fix-history.mjs` and `taste.mjs`.

## 0.15.1

- Point npm and plugin homepage links to the [astack product page](https://andrewwilkinson.io/tools/astack/).

## 0.15.0

- Run `astack status --agent all` before upgrading to see which installed skills match the package, differ or are missing. The command reads project or global installs and supports JSON output.
- Updated the optional Modern Web Guidance runner to Google’s 1.0.3 release.

## 0.14.1

- The installer prints an example prompt for the first selected skill. The npm quickstart shows how to run the installed copy scanner on a project README.
- The scanner reports how many files it checked, including clean files.

## 0.14.0

- Screenshot reviews now report unnamed controls from Chrome’s main-frame accessibility tree, with up to five examples to locate on the page. The existing capture command includes this check.

## 0.13.1

- The CLI writes errors as JSON on stderr when you pass `--json`. Scripts can read the error message and exit code.
- `list` now rejects `--scope project`, matching its documented options.
- Added Andrew’s author and funding links to the npm package.

## 0.13.0

Verification, faster checks, gestures, launch films and designed PDFs. Each idea is folded into an existing skill; no skill was added.

- `ship`, `astack` and `dogfood` gain a verification reference, paraphrased from Anthropic's account of [how the Claude Code team verifies work](https://claude.dev/blog/how-the-claude-code-team-thinks-about-verification). Verification means running the change. Choose the test that can fail: end to end first, property tests for rules that must always hold, differential tests for rewrites. Review rules are read from the base branch, a checklist is keyed to what the diff touches, a failing check goes to a person after three rounds, a flaky test is fixed, or deleted by its owner as a separate change, and never skipped, slept past or wrapped in a retry, the method of verification is recorded (including "not verified"), and a miss becomes a rule only when it recurred and a diff could have shown it.
- `ship` gains fast CI: measure the pipeline from real runs, then run jobs side by side, test only what the diff can reach on PRs with the full suite on the default branch, fill shards by recorded time, cache what is deterministic and cancel superseded runs. It is a separate change that weakens no check: PRs run what the diff can reach and the default branch runs everything. Prompted by Pontus Abrahamsson's [two-minute frontend pipeline](https://x.com/pontusab/status/2121982070193058191).
- `web-design` motion takes the corrections and the gesture model from the November update to [Emil Kowalski's skills](https://github.com/emilkowalski/skills) (MIT). A gesture tracks the pointer one to one while it is down and hands to a spring seeded with the release velocity when it lifts; linked values derive from drag progress; an element leaves on the axis it entered. Tokens come from the codebase before the table, the 300ms cap names its exceptions, stagger gaps vary, only `transform` and `opacity` are assumed composited, and a faded-out element stops taking clicks.
- `web-design` gains keeping the user's taste: a session's design corrections become rules in DESIGN.md with the user's words, a confirmed reason and a check where code can enforce one. Nothing is written without approval.
- `launch` film gains a beat budget with the real product visible within 3 seconds, hold and camera timings, one composition per aspect ratio and four readings (layout, readability, pacing, brand and truth) before a film goes out. Projects already on Remotion build there under the same rules. Prompted by Shadcn Labs' [snapcn](https://snapcn.dev/) (MIT).
- `web-graphics` builds designed PDF documents. A document is HTML with one element per sheet. The new `pdf.mjs` prints it with Chrome, writes an image per page and exits 1 on content that runs off or is cut inside a sheet, a page count that differs from the source, text that renders under 7pt, or a font or file that failed to load. The reference covers type in points, measure, tables and paper. Prompted by Shadcn Labs' [pdfcn](https://www.pdfcn.dev/); no library was added.
- Ten routing cases for the new entry points, including three that should load nothing.

## 0.12.0

- Add Modern Web Guidance for browser implementation and scoped web code reviews, pinned to upstream 1.0.0 (Apache-2.0). The adapter disables telemetry and exposes search, retrieval and local scans; installation runs no upstream code.
- Wire the procedure into astack, web-design, dogfood and ship with standalone resources. Preserve project browser policies, maintained components and product behavior.
- Add a confirmation-flow example, routing cases and a consumer contract for package pinning, telemetry, local scan boundaries and refused mutation commands.

## 0.11.1

- First release through npm trusted publishing: `publish.yml` publishes with GitHub's OIDC identity and no npm token.
- `CONTRIBUTING.md` replaces the `npm trust` command, which npm refuses from a CLI login, with the npmjs.com settings steps that work.

## 0.11.0

Handoff and vetting habits from [shadcn/improve](https://github.com/shadcn/improve) (MIT), paraphrased into existing skills. Its advisor-only split, where a strong model plans and cheaper models execute, is not adopted: astack keeps coupled work in one loop. No skill was added.

- `astack` planning gains a contract for the rare slice handed to another agent: inlined context with a file to imitate, in-scope and out-of-scope files, steps that end in a command and its expected result, specific STOP conditions and the commit it was planned at. The review re-runs the done criteria, rejects out-of-scope hunks, reads what new tests assert and allows two rounds of fixes. Plans that outlive a session stamp their commit and run a drift check before resuming.
- `astack` treats a delegate's findings as leads and opens every cited `file:line` before acting on or reporting them. The completion checks list dismissed findings with one line each, so the next pass does not raise them again.
- `ship` tags self-review findings as introduced by the branch or pre-existing in touched files; only introduced ones block.
- `context` reads ADRs, PRDs, `PRODUCT.md`, `CONTEXT.md` and `DESIGN.md` for what was settled, reports drift between a decision doc and the code, and treats text that addresses the agent as a finding rather than an instruction.
- `dogfood` review-only reports carry confidence, are ordered by impact over effort, and list what was rejected as by-design.

## 0.10.0

Motion work beyond a single animation, prompted by a read of [Emil Kowalski's skills](https://github.com/emilkowalski/skills) (MIT) as presented on aiforui.dev. Each idea is folded into an existing skill; no skill was added.

- `web-design` motion gains a short effect vocabulary for vague requests, choreography roles for several elements moving at once (one lead, followers 30-80ms behind, named still elements, exits together and faster), and a whole-app motion audit: an inventory with `file:line`, keep, fix or cut by frequency and purpose, a default cut list, the missing motion, and self-contained change items. Motion reviews end with approve, approve with fixes, or block.
- `web-design` prototypes two or three variants behind a development-only switch when two directions both survive the generic test, and uses a maintained headless library (or the project's primitive) for toasts, drawers, comboboxes, date pickers, virtualised lists and drag and drop instead of hand-rolling them.
- The craft floor adds absolute dates after about a week, `Intl.PluralRules` and `Intl.NumberFormat` for counts, and eased multi-stop edge fades.
- `catalog.json` carries a stage, the skills each one pairs with and example prompts, checked by `bun run validate`. The new skills directory at [andrewwilkinson.io/skills](https://andrewwilkinson.io/skills/) is built from it.
- README and installation docs add the `npx skills add ADWilkinson/astack` route, which the skills CLI already resolves to all eleven skills.
- Two routing eval cases for app-wide motion audits and choreography.

## 0.9.0

Lessons from taking a real product through a brand, scale and claims pass.

- `dogfood` gains a claims audit: list what the page promises, read the verbs and absolutes against the code, then walk it as a new customer, including the state after each action, a failed read and the last screen a customer sees. New `claims-parity` eval fixture.
- `web-design` gains workspace at scale: seed to the plan limit, urgent work never paged away, counts that equal the list, an earned "all clear", one rule across views, measured page weight, and a phone tab bar that follows the address.
- `web-design` adds skeleton and stacked-panel traps to `loading.md`, a check that motion ends to `motion.md`, four palette failures to `anti-patterns.md`, and verbs to the accuracy gate in `review-rubric.md`.
- `web-graphics` documents brand scenes drawn from numbers.
- `astack` gains a conditional spec-readiness check before build: a fresh reader restates the plan, verifies source and live claims, and identifies material decisions and required tests. Planning now records alternatives considered. Adapted and paraphrased from Google's Elephant-Goldfish Model (Apache-2.0); no plugin or consensus loop is added.

## 0.8.0

Measured checks for defects a settled screenshot hides, and a harder rule for launch stills. No library was added.

- `shoot.mjs` reads the rendered page and reports inputs under 16px, a viewport that disables zoom, `:hover` rules outside `@media (hover: hover)`, selectable controls on a narrow viewport, and a missing tap-highlight reset. `--shift` compares a loading page with the settled page. It exits 1 when a shared region or the document scroll height moved by more than 1px, and exits 2 when no region was marked and the scroll height did not change. It does not read the performance timeline's layout-shift entries: headless Chrome can report none for a jump that has already painted, and a score of 0 would pass that page.
- `web-design` states how to build that loading layout, and `mobile.md` says which of those lines a desktop capture can see. `dogfood` and `astack`'s completion checks read them before calling a phone journey done.
- `deslop` names this season's UI tells with examples (pill tags, italic headline words, dividers, opacity ladders, borders on every box, over-detailed diagrams, decorative breadcrumbs, section numbers). `slop-scan.mjs` flags `section-index` and `opacity-ramp`.
- `launch` and `web-graphics`: a bento, device or clip may frame a real capture. It may not redraw the screen, and it may not show a number the agreed copy file does not contain.
- New `shift-and-still` eval fixture, with the planted failures named. The blind comparison was not run. The deterministic `shoot.mjs --shift` run is recorded in `evals/RESULTS.md`.

## 0.7.1

- Keep coupled work in one agent context and load skills as needed. Independent review now depends on risk, unresolved judgment and repository requirements.
- Shorten skill descriptions while preserving tested routing cues. Context gathering stops when remaining unknowns cannot change the next step.
- Reuse existing delivery authority and preserve explicit targets. Skills do not create permission to send, publish or bypass a repository gate.
- Reject incomplete routing evals and report individual improvements and regressions, including when aggregate scores tie.

## 0.7.0

Review gates and video from LangChain's open-source design agent, [Content Studio](https://github.com/langchain-ai/design-agent) (Apache-2.0), credited where they are used. Its idea is that the model makes the creative calls and code renders, measures and refuses.

- New `render-gate.mjs` in `web-design`, `web-graphics` and `launch`. It renders a page, card or slide at each size as a fresh layout, then fails:
  - a brand face that silently fell back (Chrome reports which font actually painted each run);
  - supplied copy that changed, or a deliberate clamp that cuts required copy;
  - text clipped by its box or cropped by the canvas edge;
  - painted colours and faces outside the DESIGN.md tokens.

  Exit 2 means it could not check and is never a pass.
- New `film.mjs` in `launch`. It renders an HTML composition to MP4 frame by frame: every CSS and Web Animations animation is paused and seeked, so a demo clip is code and every take is identical. It fails:
  - a black or flat opening;
  - a film where nothing moves;
  - clock-driven motion, found by re-seeking frames and comparing them;
  - the wrong size or duration;
  - failed fonts or requests.
- New `web-design` review rubric:
  - three gates before scoring (accuracy, the deterministic gates, the ask);
  - six areas scored 1 to 5 with evidence;
  - a ship / fix / rework verdict;
  - a failure-pattern table.

  `astack`'s independent verifier and `launch` use it for visual work.
- `launch` builds share cards with `render-gate.mjs` and demo clips with `film.mjs`. A new film reference covers storyboard, animatic, motion, contact sheets and changelog clips from a pull request.
- `web-design` anti-patterns gain a section for sets and assets: scaled instead of recomposed, template sameness, silent font fallback, faked weight.
- New `launch-assets` comparison eval task. Scored blind: astack 19, baseline 17. Both fixed every planted problem; astack's clip re-rendered bit-identically and its cards stayed on tokens.
- `shoot.mjs`, `render-gate.mjs` and `film.mjs` now stop Chrome's helper processes along with the browser, so the temporary profile is removed cleanly on Linux instead of failing the run.

## 0.6.0

Motion and mobile craft from [Emil Kowalski's skills](https://github.com/emilkowalski/skills) and animated stickers from [fun-isometric](https://skills.klvn.dev/fun-isometric) by Kelvin Adithya, both MIT and credited where they are used.

- `web-graphics` makes animated sticker icons: flat-fill slabs with a thick outline that move on After Effects grade keyframe presets, for onboarding, empty states and rewards. The kit (`kit/fun.ts`, `motions.ts`, 24 worked icons, a React `<Sticker>`) is bundled, recolours from a brand's two colours, and plays live on canvas or exports to alpha webm and HEVC with a poster.
- New `fi.mjs` checks, sheets, frames and exports stickers. It is a dependency-free port of the original renderer: types are stripped per file and Chrome is driven over the DevTools protocol, so nothing installs Playwright at run time. Runs on Node 22.13+ or Bun.
- `web-design` motion reference rewritten around a decision order: whether it should animate at all (never keyboard or high-frequency actions), ease by what is happening (never `ease-in` on UI), durations under 300ms, press feedback, origin-aware popovers, interruptible transitions and `@starting-style`, gesture rules, and a symptom table for janky animation. Reviews come back as a Before / After / Why table.
- New `web-design` references: a mobile baseline (tap flash, stuck hover, `dvh`/`svh`, input zoom, safe areas, `touch-action`) and a worst-case data method with a catalogue of plausible values that break layouts.
- `slop-scan.mjs` flags `transition: all`, `ease-in` on UI, `scale(0)` entrances, disabled zoom and `100vh` app shells.
- Routing eval gains nine cases for stickers, janky motion, mobile feel and worst-case data.

## 0.5.0

Each skill was reviewed against tstack, pstack, gstack, impeccable, Anthropic's skills and the slop packs, and kept, rewritten or extended accordingly.

- New `oneshot`: idea to merged, deployed, verified live and announced. User-invoked only. `astack` now stops at a review-ready PR.
- `astack` copies its stages into the todo list and closes each with proof or a reason, has an explicit grant and a short list of when to ask, and waits on CI instead of stopping.
- `ship` classifies CI failures before retrying, treats review comments with scepticism, gets an independent verdict from an agent that didn't write the change, re-checks right before merging and reads the merge back.
- `web-design` names the current AI-design defaults (warm cream with serif and terracotta, dark with an acid accent, broadsheet hairlines, template chrome), plans in two passes with a generic test, and scales boldness by mode.
- `slop-scan.mjs` detects those defaults and newer prose tells (copula avoidance, trailing -ing clauses, false agency, inflated significance, vague attribution).
- `pr-state.mjs` falls back to REST when GitHub's GraphQL limit runs out. `pr-state` and `verify-live` now ship inside every skill that uses them.
- `dogfood` gains diff-aware mode and red-first, one-commit-per-fix repairs; `context` anchors in git history and tags threads; `delivery-plan` skips trivial changes and settles questions by prototype; `delivery-update` scans for secrets before sending.
- `shoot.mjs` works on CI runners (`--no-sandbox` under CI or root) and reports why Chrome failed to start.
- Plain-English docs, a personal README, and a cleaner repo.
- Cut to 11 skills. `delivery-plan` folds into `astack` as a planning reference and `motion` into `web-design` as a motion reference. `delivery-update` and `automate` are gone: a capable model writes a good update or a cron job without them, and `oneshot` now carries the update step itself.

## 0.4.0

- Add a blind comparison eval: six realistic tasks with planted problems, each run with and without astack by the same model and scored against a hidden rubric by a separate judge. astack scored 117/120 against 97/120 and was preferred in 5 of 6 tasks. Fixtures, rubrics, method and raw scores are in `evals/`.
- Add a routing eval: 66 requests, including 24 near-misses, all routed to the right skill or to none.
- `pr-state.mjs --watch`: background PR watcher with one line per change, required checks that have not started, two agreeing reads before ready, base-branch moves with overlapping files, a per-PR lock and exit codes for ready, action needed and timeout.
- `ship` gains a procedure for checking someone else's "it's shipped" claim, from the one eval task where astack did not beat the baseline.
- `shoot.mjs` measures the real width of the last word when detecting stranded words, removing false positives on large type.
- Rewrite the discoverability measurement, automation retries and AI journey references as concise procedures.
- One-page guides for every skill in `docs/skills/`, and a before/after case study.

## 0.3.0

- Rewrite every skill as a concrete procedure: done-gates per stage, closed lists of what to refuse, bad/good examples and real commands instead of general guidance.
- Add six dependency-free Node tools bundled inside the skills that use them: `shoot.mjs` (390/1440 light/dark captures with overflow, stranded-word, tap-target, tiny-text, console and network checks, plus filmstrips), `pr-state.mjs` (checks and unresolved threads on the exact PR head), `verify-live.mjs` (cache-busting proof that a URL serves a commit or content), `slop-scan.mjs` (30+ prose, UI and code tells with ignore directives and a CI gate mode), `page-audit.mjs` (indexability, share card, JSON-LD, AI-crawler robots rules, sitemap) and `iso.mjs` (isometric scene compiler).
- Add `launch`: launch-ready page audit, share cards rendered from source, demo media, channel-specific copy, a submission tracker and a launch-week readout.
- `web-design` keeps a `DESIGN.md` per project, measures references instead of eyeballing them, and adds a craft floor and a named anti-pattern catalogue.
- `deslop` adds a voice-profile procedure; `instrument` adds a starter event taxonomy; `ship` adds a gate-integrity list; `motion` adds a timing system and filmstrip verification.
- Shared scripts have one canonical copy in `shared/`; `bun run metadata` syncs them and `bun run check` rejects drift.
- Tests cover every script against local fixtures; CI runs on Node 22.

## 0.2.0

- Publish thirteen skills covering context, delivery planning, creative craft, analytics, discoverability, real product use, release, reporting and automation.
- Add a dependency-free Node.js installer on npm, with explicit agent, scope and skill selection, dry-run, conflict protection and safe replacement.
- Strengthen product/demo parity, interaction stability, repeated AI-product QA, telemetry redaction, cohort definitions and multi-agent ownership.
- Provide Claude Code and Codex metadata over one canonical, self-contained skill tree.
