# Working on astack

Edit skills in `skills/<name>/` and shared scripts in `shared/`. Each installed skill must work alone. When the catalogue changes, run `bun run metadata` and check the generated entries. [CONTRIBUTING.md](CONTRIBUTING.md) covers the package gate and publication authority. [SCOPE.md](SCOPE.md) covers which skills belong here.

Use synthetic fixtures. Keep secrets, private transcripts, customer data and personal accounts out of the repository. Scripts use dependency-free Node and have no telemetry, install hooks, remote code or MCP registration. The one exception is `modern-web.mjs`, which runs a pinned npm package with telemetry off. Verify behavior changes with a before/after task eval and inspect individual regressions. Run `bun run check` and the repository's prose scan before committing.
