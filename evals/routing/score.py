"""Score a complete routing run, optionally comparing task flips with another run.

A case lists the skills that must all load (`expect`, empty when none should), or a set where
one is enough (`any_of`). `also_ok` names skills that may load beside them without being a miss.
"""
import argparse
import json
import sys


def score(cases, run):
    if not isinstance(cases, list) or not cases:
        raise ValueError("cases must be a nonempty list")
    if not isinstance(run, dict):
        raise ValueError("run must map case ids to the skills each one loaded")
    ids = [str(i) for i in range(1, len(cases) + 1)]
    missing, extra = [i for i in ids if i not in run], sorted(set(run) - set(ids))
    if missing or extra:
        raise ValueError("run must contain every case id exactly once"
                         + (f"; missing {', '.join(missing)}" if missing else "")
                         + (f"; unexpected {', '.join(extra)}" if extra else ""))
    results = []
    for i, case in enumerate(cases, 1):
        loaded = run[str(i)]
        if not isinstance(loaded, list) or any(not isinstance(s, str) for s in loaded):
            raise ValueError(f"case {i}: expected an array of skill names")
        if ("expect" in case) == ("any_of" in case) or case.get("any_of") == []:
            raise ValueError(f"case {i}: needs either expect or a nonempty any_of")
        got = set(loaded)
        every, one = set(case.get("expect", [])), set(case.get("any_of", []))
        passed = every <= got and (not one or bool(one & got)) and got <= every | one | set(case.get("also_ok", []))
        results.append({"id": i, "pass": passed, "q": case["q"],
                        "expected": case.get("expect") if every or not one else [" or ".join(case["any_of"])],
                        "got": sorted(got)})
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cases")
    parser.add_argument("run")
    parser.add_argument("--compare", metavar="BASELINE", help="show per-case flips from a baseline run")
    parser.add_argument("--first", metavar="N", type=int, help="score only the first N cases, for a run recorded before the rest were added")
    args = parser.parse_args()
    try:
        with open(args.cases) as f:
            cases = json.load(f)
        if args.first is not None:
            if not 1 <= args.first <= len(cases):
                raise ValueError(f"--first must be between 1 and {len(cases)}")
            cases = cases[:args.first]
        with open(args.run) as f:
            results = score(cases, json.load(f))
        baseline = None
        if args.compare:
            with open(args.compare) as f:
                baseline = score(cases, json.load(f))
    except (OSError, ValueError, KeyError, TypeError) as e:
        print(f"invalid eval: {e}", file=sys.stderr)
        return 2
    print(f"{sum(r['pass'] for r in results)}/{len(results)} routed correctly")
    for row in results:
        if not row["pass"]:
            print("  MISS", row["id"], row["q"], row["expected"], row["got"])
    if baseline is not None:
        for old, new in zip(baseline, results):
            if old["pass"] != new["pass"]:
                print("  IMPROVED" if new["pass"] else "  REGRESSED", new["id"], new["q"])
    return 0 if all(r["pass"] for r in results) else 1


if __name__ == "__main__":
    sys.exit(main())
