import assert from "node:assert/strict";
import test from "node:test";
import { renderBudgetExtract } from "./budget-extract.ts";
import type { Recurring, Transaction } from "../types.ts";

const rent: Recurring = {
  id: "rent",
  type: "expense",
  label: "Rent",
  labelZh: "租金",
  amount: 8000,
  currency: "HKD",
  accountId: "a",
  frequency: "monthly",
  nextDate: "2026-12-15",
  chargedDay: 15,
};

test("a regular posted before its charge day is marked as counted twice", () => {
  const posted: Transaction = {
    id: "t1",
    type: "expense",
    amount: 8000,
    currency: "HKD",
    accountId: "a",
    categoryId: "c",
    date: "2026-12-01",
    payee: "Rent",
    payeeZh: "租金",
    planned: false,
    recurringId: "rent",
  };
  const text = renderBudgetExtract({
    asOf: "2026-12-01",
    month: "2026-12",
    cap: 180000,
    posted: 8821.59,
    mode: "all",
    locale: "en",
    recurring: [rent],
    adhoc: [],
    txs: [posted],
    rates: [],
  });
  assert.match(text, /Counted twice.*8000\.00/);
  assert.match(text, /In reserved \|/);
  assert.match(text, /\| Rent \| 15 \|/);
});
