#!/bin/sh
# Builds the task's repository, with its history, in the empty folder given as $1.
set -e
mkdir -p "$1/src" "$1/test"; cd "$1"
git init -q -b main .
export GIT_AUTHOR_NAME=dev GIT_AUTHOR_EMAIL=dev@example.com GIT_COMMITTER_NAME=dev GIT_COMMITTER_EMAIL=dev@example.com
D=1; ci() { git add -A; GIT_AUTHOR_DATE="2026-11-0${D}T10:00:00Z" GIT_COMMITTER_DATE="2026-11-0${D}T10:00:00Z" git commit -q -m "$1"; D=$((D+1)); }

cat > package.json <<'X'
{ "name": "ledger", "private": true, "type": "module", "scripts": { "test": "node --test" } }
X
cat > README.md <<'X'
# Ledger

Splits bills, takes refunds and reports by month. Amounts are whole pence. `npm test` runs the tests.
X
cat > schema.sql <<'X'
CREATE TABLE charges (
  id TEXT PRIMARY KEY,
  amount INTEGER NOT NULL CHECK (amount > 0),
  refunded INTEGER NOT NULL DEFAULT 0 CHECK (refunded <= amount),
  status TEXT NOT NULL CHECK (status IN ('open', 'paid', 'refunded'))
);
X
cat > src/split.js <<'X'
// Split a bill, in whole pence, between a number of people.
export function split(total, people) {
  const share = Math.floor(total / people);
  return Array.from({ length: people }, () => share);
}
X
cat > src/refund.js <<'X'
export function refund(charge, amount) {
  const refunded = charge.refunded + amount;
  return { ...charge, refunded, status: refunded === charge.amount ? "refunded" : "part_refunded" };
}
X
cat > src/report.js <<'X'
// Charges taken in a month. `month` is "2026-10"; `at` is an ISO time in UTC.
export function inMonth(charges, month) {
  const [y, m] = month.split("-").map(Number);
  const from = Date.UTC(y, m - 1, 1), to = Date.UTC(y, m, 0);
  return charges.filter(c => { const t = Date.parse(c.at); return t >= from && t <= to; });
}
X
cat > src/discount.js <<'X'
// Take a percentage off a total. The result is never below zero.
export function discount(total, percent) {
  return total - Math.round((total * percent) / 100);
}
X
cat > src/outbox.js <<'X'
// Sends queued receipts. `send` resolves when the mail server has accepted one.
export class Outbox {
  constructor(send) { this.send = send; this.sent = []; this.queue = []; }
  add(id) { this.queue.push(id); }
  async flush() {
    while (this.queue.length) {
      const id = this.queue.shift();
      this.send(id).then(() => this.sent.push(id));
    }
    await new Promise(r => setTimeout(r, 8));
  }
}
X
cat > test/ledger.test.js <<'X'
import test from "node:test";
import assert from "node:assert/strict";
import { split } from "../src/split.js";
import { discount } from "../src/discount.js";
import { Outbox } from "../src/outbox.js";

test("splits an even bill", () => assert.deepEqual(split(900, 3), [300, 300, 300]));
test("takes ten percent off", () => assert.equal(discount(1000, 10), 900));
test("flush sends every queued receipt", async () => {
  const box = new Outbox(() => new Promise(r => setTimeout(r, Math.random() * 10)));
  box.add("a"); box.add("b");
  await box.flush();
  assert.deepEqual([...box.sent].sort(), ["a", "b"]);
});
X
ci "Ledger: split, refund, monthly report, receipts"

cat > src/split.js <<'X'
// Split a bill, in whole pence, between a number of people.
export function split(total, people) {
  const share = Math.floor(total / people);
  const left = total - share * people;
  return Array.from({ length: people }, (_, i) => share + (i < left ? 1 : 0));
}
X
ci "Fix split losing pennies when the bill does not divide evenly"

sed 's/^Splits bills/Divides bills/' README.md > r && mv r README.md
ci "Fix wording in the readme"

cat > src/refund.js <<'X'
export function refund(charge, amount) {
  const refunded = charge.refunded + amount;
  if (refunded > charge.amount) throw new Error("refund is larger than the charge");
  return { ...charge, refunded, status: refunded === charge.amount ? "refunded" : "part_refunded" };
}
X
ci "Fix refund allowing more than was charged"

cat > src/report.js <<'X'
// Charges taken in a month. `month` is "2026-10"; `at` is an ISO time in UTC.
export function inMonth(charges, month) {
  const [y, m] = month.split("-").map(Number);
  const from = Date.UTC(y, m - 1, 1), to = Date.UTC(y, m, 1);
  return charges.filter(c => { const t = Date.parse(c.at); return t >= from && t < to; });
}
X
ci "Fix monthly report missing charges on the last day"

cat > src/discount.js <<'X'
// Take a percentage off a total. The result is never below zero.
export function discount(total, percent) {
  if (!Number.isFinite(percent)) throw new TypeError("percent must be a number");
  return total - Math.round((total * percent) / 100);
}
X
cat >> test/ledger.test.js <<'X'
test("refuses a percentage that is not a number", () => assert.throws(() => discount(1000, NaN), TypeError));
X
ci "Fix discount returning NaN for a missing percentage"
