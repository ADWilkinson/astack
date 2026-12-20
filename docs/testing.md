# Testing

## The package

```sh
bun run check
```

Validates the catalogue, all four plugin manifests, versions, picker metadata, that every skill's links resolve inside its own folder, and that each skill's copy of a shared script matches `shared/`. The required gate runs the package and installer boundary tests, followed by the packed consumer smoke:

- `tests/package.test.ts`: the validator rejects broken packages (bad metadata, missing or escaping links, version drift).
- `tests/install.test.ts`: the installer against throwaway projects (conflicts, `--force`, symlinks, the compiled Node build).
- `tests/self-improve.test.ts`: the daily run's gate and source scan.
- `scripts/smoke.ts`: packs the CLI, installs the tarball offline into a temporary project, compares both installed client views byte for byte and runs every installed script's help.
- `evals/tasks/modern-web/runner-contract.mjs`: the web-guidance runner's pinned version, telemetry setting and path limits.

`bun test` is the full optional suite. In addition to the boundary tests it includes:

- `tests/routing.test.ts`: the routing scorer rejects incomplete runs and reveals per-case flips even when totals tie.
- `tests/scripts.test.ts`: every bundled script run the way a user runs it, against a local fixture server. The tests of the scripts that drive a browser need Chrome, and the film test needs ffmpeg too; they are skipped when those are missing.
- `tests/browser.test.ts`: the pages the browser scripts once passed, failed or hung on by mistake, such as text a parent box cuts, an iframe that returns 404, an `alert()`, and Chrome dying mid-load.
- `tests/gates.test.ts`: the same for the scripts that need no browser. A stand-in for the GitHub CLI plays back re-runs, rate limits and heads with no checks for `pr-state.mjs`.

The two browser files take about half a minute each and can run at the same time.

On GitHub, `check.yml` runs the required gate on Node 22, and a release waits for it. `scripts.yml` runs the full suite on Linux with Chrome and ffmpeg, so nothing is skipped, and the installer's tests and smoke on Node 20, the oldest version `package.json` promises.

`claude plugin validate . --strict` checks the Claude manifests with the client's own validator.

## The skills

Structural checks don't show a skill makes the agent better. The [evals](../evals/README.md) compare realistic tasks with and without astack and test routing from the descriptions. For behavior changes, compare old and candidate versions with repeated runs. Record the result in `evals/RESULTS.md`, including the runs where astack didn't help.
