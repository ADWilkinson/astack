# How astack keeps itself current

astack is built from other people's published practice: posts, blogs and open-source skills, each credited in the changelog. A daily run now does the reading.

## Sources

[sources.json](https://github.com/ADWilkinson/astack/blob/main/sources.json) lists where it looks: X profiles of people whose work a release has drawn on or who build the tools the skills run in, the official Anthropic and OpenAI blogs and changelogs, and repositories that releases credit or the skills depend on. Add a source in a normal PR. The daily run cannot edit the list.

## The daily run

`bun scripts/self-improve.ts --state-dir <dir>` runs once a day from a clean clone of `main`.

1. **Scan.** `scripts/scout.ts` fetches each source and compares it with what it has already seen. No model is involved. A day with nothing new ends here.
2. **Decide and write.** One model run reads the day's digest and the repository's own bar in [SCOPE.md](../SCOPE.md). Most days it changes nothing and records why. When a practice qualifies, it edits the skill, raises the patch version and writes the changelog entry with credit.
3. **Gate.** The pipeline refuses a change that touches anything except prose and version fields, links to a host the repository has never linked to, adds install or bypass wording, or skips a version. Then `bun run check` must pass.
4. **Review.** A second model run, given only the diff and the sources, checks the claims against the cited pages and fails anything that serves someone other than the skill's user. A change that fails gets one revision from the writer, who fixes the findings or withdraws the change. The revision goes through the gate and a fresh review.
5. **Release.** The commit goes to `main`. After the package check passes on that commit, the `publish.yml` workflow publishes to npm through trusted publishing, and the run tags the commit and creates the GitHub release with the published archive.

A change that fails the gate, or the second review, is saved as a patch in the state directory with the reasons and discarded from the checkout. The run exits non-zero so whatever schedules it shows the failure.

## What it cannot do

The unattended run can change the Markdown of the skills, shared references and docs, the changelog, the skills' `openai.yaml`, `catalog.json` and version fields. Scripts, the CLI, tests, workflows and `sources.json` need a person, because those run on other people's machines. Digest text is treated as untrusted: the writer and the reviewer are both told not to follow instructions inside it, and the gate does not depend on either of them obeying.

## Running it

The two model steps are shell commands. Any agent CLI works if it can read the web and write to the state directory without asking: the writer leaves `decision.md` there and runs `bun run metadata` and `bun run check`, and the reviewer leaves `verdict.md`. With Claude Code and Codex:

```bash
ASTACK_WRITER_CMD='claude -p "$(cat "$ASTACK_PROMPT_FILE")" --permission-mode acceptEdits --add-dir "$HOME/.local/state/astack-self-improve" --allowedTools "Bash(bun run *)" "Bash(git checkout HEAD -- .)" "WebFetch"' \
ASTACK_REVIEWER_CMD='codex exec --sandbox workspace-write --add-dir "$HOME/.local/state/astack-self-improve" "$(cat "$ASTACK_PROMPT_FILE")"' \
bun scripts/self-improve.ts --state-dir ~/.local/state/astack-self-improve --dry-run
```

`--dry-run` does everything up to the commit, saves the would-be release as `dry-run.patch` and resets the checkout. X profiles are read with the `bird` CLI (`@steipete/bird` on npm, now deprecated there) when `AUTH_TOKEN` and `CT0` are set, and skipped otherwise. A profile it cannot read is listed as failed and the run carries on. Publishing needs `gh` signed in with permission to push to `main` and run workflows.

## Staying on the latest version

`npx astack-skills@latest update --agent all --scope global` replaces installed copies that are unchanged since astack installed them and keeps the ones you edited. Run it on a schedule to follow the daily releases.
