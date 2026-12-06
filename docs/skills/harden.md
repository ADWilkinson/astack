# harden

## What it does

Reads the repository's fix history, turns the fixes that matter into tests that fail on the code before the fix, then lists the invariants the code relies on and settles each one with a type, a property test, a constraint or a counterexample.

## When to reach for it

"Make sure this never breaks again", a run of regressions in one area, before a risky rewrite or migration, or when you want every bug you have fixed to stay fixed.

## It's working if

Every test it adds was seen failing on the pre-fix commit and passing on the current one, each invariant carries a label (proven, inferred or broken) with its evidence, and the report gives the numbers: fixes read, tests added, invariants proven, counterexamples found.

## Common questions

**Why run the test against the old code?** A test that passes on the broken version guards nothing. Watching it fail is the only proof it can catch the bug.

**Does it change behaviour?** No. A counterexample that needs a behaviour change is reported and fixed separately.

**Where do the ideas come from?** Lauren Tan's prompts to turn every fixed bug into a property test and to prove or refute implicit invariants, and the verification skills in [pstack](https://github.com/cursor/plugins/tree/main/pstack).

[Skill source](../../skills/harden/SKILL.md)
