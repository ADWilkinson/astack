# Code patterns

<!-- slop-scan: ignore-file (this file quotes the patterns it teaches) -->

Ids match `slop-scan.mjs` where it detects them. Patterns marked (manual) need reading; no regex finds them reliably.

| Id | Pattern | Repair |
| --- | --- | --- |
| narrating-comment | `// Loop through users` above a loop | Delete; keep comments that explain why or warn. |
| placeholder-code | `// TODO: implement`, "rest of code here" | Implement or remove the path. Never ship. |
| swallowed-error | `catch (e) {}`, `except: pass` | Handle a known failure explicitly, or let it throw. |
| defensive-clutter (manual) | Null checks and try/catch around values the types and callers guarantee | Remove; validate at the boundary once. |
| type-dodges (manual) | `any`, `as unknown as`, non-null `!` to silence errors | Fix the type. |
| wrapper-layers (manual) | Functions that only forward to another with the same arguments | Inline when private; keep real boundaries (public API, auth, instrumentation). |
| speculative-config (manual) | Options, flags and abstractions with one caller | Remove until there is a second caller. |
| mirror-tests (manual) | Tests that restate the implementation (mock everything, assert the mock was called) | Test behaviour at a boundary. |

Check callers before removing anything that looks unused; a text search does not prove an exported function, route or hook has no consumers.
