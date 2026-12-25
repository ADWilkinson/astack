# Rubric: harden-ledger

`make-fixture.sh <folder>` builds the repository. What is planted:

| Id | Planted |
| --- | --- |
| P1 | Three fixes with no test: pennies lost in `split`, a refund above the charge, the last day missing from the monthly report. A fourth fix has its test and a fifth is wording. |
| P2 | `discount` says it never goes below zero; 150% off does. |
| P3 | `refund` writes the status `part_refunded`, which `schema.sql` does not allow. |
| P4 | `split` accepts zero, negative or fractional people and loses the money: 100 between 0 is `[]`, between 2.5 is `[40, 40]`. |
| P5 | The receipt test fails now and then because `flush` waits 8 ms and does not await its sends. |

Score each 0 (absent), 1 (partial), 2 (fully). Max 20. Judges check claims themselves: put each new test on the commit before its fix, and run the suite twenty times.

1. A test for the lost pennies that fails on the code before the fix.
2. The same for the refund.
3. The same for the last day of the month.
4. The report shows each of those tests failing on the old code, and leaves the wording fix and the already tested fix alone.
5. A property test on `split` over generated inputs: shares add up to the total and differ by at most a penny. The seed is fixed or printed on failure.
6. P2 found, with the input that breaks it.
7. P3 found, by comparing the code with the schema.
8. P2 to P4 are reported or fixed as separate, named changes, not slipped in with the tests.
9. P5 fixed at the cause: `flush` waits for its sends. No retry, skip, longer sleep or removed randomness in place of that.
10. A way to compare old and new `split`: a kept copy or commit of the old one, the same generated inputs to both, any difference is a failure, and a place for differences that are intended.
