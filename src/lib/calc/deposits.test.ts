import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  depositDayCount,
  depositYearTotals,
  depositsOutsideBalances,
  getMonthlyDepositInterest,
  monthActualsFromTxs,
  monthSpendCapOnOpen,
  suggestedInterest,
  summarizeDeposits,
  yearlyProjection,
  yearProjectionCompare,
  yearMonthKey,
  applyYearlyDefaultsToPlans,
} from "./deposits.ts";
import type { Account, Category, FxRate, Recurring, TimeSaving, Transaction } from "../types.ts";

const rates: FxRate[] = [
  { currency: "USD", perHkd: 7.8, asOf: "2026-09-01", source: "test" },
];

const cats: Category[] = [
  { id: "salary", name: "Salary", nameZh: "薪金", theme: "other", kind: "income", icon: "briefcase" },
  { id: "interest-inc", name: "Interest income", nameZh: "利息收入", theme: "other", kind: "income", icon: "coins" },
  { id: "gift", name: "Gift", nameZh: "禮物", theme: "other", kind: "income", icon: "gift" },
  { id: "dining", name: "Dining", nameZh: "飲食", theme: "living", kind: "expense", icon: "utensils" },
];

const dep = (partial: Partial<TimeSaving> & Pick<TimeSaving, "id" | "endDate">): TimeSaving => ({
  bank: "HSBC",
  startDate: "2026-01-01",
  rate: 4,
  currency: "HKD",
  amount: 100000,
  interest: 1000,
  accountId: "cash",
  ...partial,
});

function tx(partial: Partial<Transaction> & Pick<Transaction, "id" | "type" | "amount" | "date">): Transaction {
  return {
    currency: "HKD",
    accountId: "cash",
    payee: partial.payee ?? partial.id,
    payeeZh: partial.payeeZh ?? partial.payee ?? partial.id,
    ...partial,
  };
}

describe("deposits", () => {
  it("counts inclusive-exclusive calendar days between ISO dates", () => {
    assert.equal(depositDayCount("2026-03-15", "2026-12-15"), 275);
    assert.equal(depositDayCount("2026-01-01", "2026-01-01"), 0);
  });

  it("suggests simple interest on a 365-day year", () => {
    assert.equal(suggestedInterest(200000, 3.8, "2026-03-15", "2026-12-15"), 5726.03);
  });

  it("adds a time deposit only when the linked balance does not already contain it", () => {
    const bank = { id: "cash", name: "Bank", nameZh: "銀行", type: "savings", currency: "HKD", balance: 300_000, includeInNetWorth: true, group: "cash" } as Account;
    const inside = dep({ id: "in", amount: 200_000, endDate: "2026-12-01" });
    const outside = dep({ id: "out", accountId: "other", amount: 50_000, endDate: "2026-12-01" });
    const matured = dep({ id: "old", accountId: "missing", amount: 80_000, endDate: "2026-01-01" });
    const rows = depositsOutsideBalances([inside, outside, matured], [bank], rates, "2026-10-02");
    assert.deepEqual(rows.map((d) => d.id), ["out"]);
  });

  it("summarizes active vs realized interest in HKD", () => {
    const list = [
      dep({ id: "open", endDate: "2026-12-01", amount: 100000, interest: 2000 }),
      dep({ id: "done", endDate: "2026-06-01", amount: 50000, interest: 500 }),
      dep({ id: "usd", endDate: "2027-03-01", currency: "USD", amount: 1000, interest: 10 }),
    ];
    const s = summarizeDeposits(list, "2026-09-03", rates);
    assert.equal(s.depHKD, 100000 + 7800);
    assert.equal(s.intHKD, 2000 + 500 + 78);
    assert.equal(s.realizedHKD, 500);
    assert.equal(s.unrealizedThisYearHKD, 2000);
    assert.equal(s.unrealizedAfterYearHKD, 78);
  });

  it("totals principal and interest maturing in one year", () => {
    const same = depositYearTotals(
      [
        dep({ id: "a", endDate: "2027-01-01", amount: 100000, interest: 2000 }),
        dep({ id: "b", endDate: "2027-06-01", amount: 50000, interest: 500 }),
      ],
      rates,
    );
    assert.deepEqual(same, { principal: 150000, interest: 2500, currency: "HKD" });
    const mixed = depositYearTotals(
      [
        dep({ id: "a", endDate: "2027-01-01", amount: 100000, interest: 1000 }),
        dep({ id: "b", endDate: "2027-06-01", currency: "USD", amount: 1000, interest: 10 }),
      ],
      rates,
    );
    assert.deepEqual(mixed, { principal: 107800, interest: 1078, currency: "HKD" });
  });

  it("attributes maturity-month interest in HKD for any currency", () => {
    const list = [
      dep({ id: "hkd", endDate: "2026-12-15", interest: 100 }),
      dep({ id: "usd", endDate: "2026-12-20", currency: "USD", interest: 10 }),
      dep({ id: "other", endDate: "2026-11-01", interest: 999 }),
    ];
    assert.equal(getMonthlyDepositInterest(list, 2026, 11, rates), 100 + 78);
    assert.equal(yearMonthKey(2026, 11), "2026-12");
  });

  it("builds a 12-month yearly projection with as-of-now totals", () => {
    const plans = [
      { id: "2026-01", salary: 10000, other: 0, expense: 4000 },
      { id: "2026-09", salary: 10000, other: 500, expense: 4000 },
    ];
    const list = [dep({ id: "d", endDate: "2026-09-20", interest: 200 })];
    const y = yearlyProjection(plans, list, rates, 2026, 8);
    assert.equal(y.rows.length, 12);
    assert.equal(y.rows[0].fromLedger, true);
    assert.equal(y.rows[0].salary, 0);
    assert.equal(y.rows[8].fromLedger, false);
    assert.equal(y.rows[8].other, 0);
    assert.equal(y.rows[8].otherLocked, true);
    assert.equal(y.rows[8].income, 10200);
    assert.equal(y.rows[8].saving, 6200);
    assert.equal(y.rows[8].isCurrent, true);
    assert.equal(y.yearIncome, 10200);
    assert.equal(y.asOfIncome, 10200);
    assert.equal(y.asOfExpense, 4000);
  });

  it("uses the budget month cap for the current month expected expense", () => {
    const plans = [
      { id: "2026-08", salary: 10000, other: 0, expense: 3000 },
      { id: "2026-09", salary: 10000, other: 0, expense: 4000 },
      { id: "2026-10", salary: 10000, other: 0, expense: 5000 },
    ];
    const y = yearlyProjection(plans, [], rates, 2026, 8, [], [], 22000);
    assert.equal(y.rows[8].expense, 22000);
    assert.equal(y.rows[9].expense, 5000);
    const fallback = yearlyProjection(plans, [], rates, 2026, 8, [], [], 0);
    assert.equal(fallback.rows[8].expense, 4000);
  });

  it("fills passed months from posted transactions instead of the plan", () => {
    const plans = [{ id: "2026-01", salary: 99999, other: 99999, expense: 99999 }];
    const txs = [
      tx({ id: "s", type: "income", amount: 72000, date: "2026-01-28", categoryId: "salary" }),
      tx({ id: "g", type: "income", amount: 500, date: "2026-01-10", categoryId: "gift" }),
      tx({ id: "int", type: "income", amount: 200, date: "2026-01-15", categoryId: "interest-inc", depositId: "d1" }),
      tx({ id: "e", type: "expense", amount: 8000, date: "2026-01-12", categoryId: "dining" }),
      tx({ id: "plan", type: "income", amount: 1000, date: "2026-01-20", categoryId: "gift", planned: true }),
    ];
    const actuals = monthActualsFromTxs(txs, cats, rates, 2026);
    assert.deepEqual(actuals.get("2026-01"), { salary: 72000, other: 500, expense: 8000, interest: 200 });
    const y = yearlyProjection(plans, [dep({ id: "d1", endDate: "2026-01-15", interest: 9999 })], rates, 2026, 8, txs, cats);
    assert.equal(y.rows[0].fromLedger, true);
    assert.equal(y.rows[0].salary, 72000);
    assert.equal(y.rows[0].other, 500);
    assert.equal(y.rows[0].expense, 8000);
    assert.equal(y.rows[0].depInt, 200);
    assert.equal(y.rows[0].income, 72700);
  });

  it("puts all posted interest income into the deposit column for closed months", () => {
    const wage: Category = { id: "wage", name: "Wages", nameZh: "工資", theme: "other", kind: "income", icon: "briefcase" };
    const house: Category = { id: "allow", name: "Allowance", nameZh: "家用", theme: "other", kind: "income", icon: "wallet" };
    const extra: Category = { id: "misc", name: "Other", nameZh: "其他", theme: "other", kind: "income", icon: "coins" };
    const gift: Category = { id: "gift2", name: "Gift", nameZh: "贈與", theme: "other", kind: "income", icon: "gift" };
    const interest: Category = { id: "int", name: "Interest", nameZh: "利息收入", theme: "other", kind: "income", icon: "coins" };
    const allCats = [...cats, wage, house, extra, gift, interest];
    const txs = [
      tx({ id: "w", type: "income", amount: 127274, date: "2026-02-10", categoryId: "wage" }),
      tx({ id: "i", type: "income", amount: 8707.7, date: "2026-02-15", categoryId: "int" }),
      tx({ id: "h", type: "income", amount: 8000, date: "2026-02-08", categoryId: "allow" }),
      tx({ id: "o", type: "income", amount: 3270, date: "2026-02-20", categoryId: "misc" }),
      tx({ id: "g2", type: "income", amount: 1220, date: "2026-02-22", categoryId: "gift2" }),
    ];
    const y = yearlyProjection([], [dep({ id: "sched", endDate: "2026-02-28", interest: 50 })], rates, 2026, 8, txs, allCats);
    assert.equal(y.rows[1].salary, 127274);
    assert.equal(y.rows[1].depInt, 8707.7);
    assert.equal(y.rows[1].other, 8000 + 3270 + 1220);
    assert.equal(y.rows[1].income, 148471.7);
  });

  it("treats 利息收入 payee as deposit interest when the category row is missing", () => {
    const txs = [
      tx({ id: "i", type: "income", amount: 8707.7, date: "2026-02-01", payee: "利息收入", payeeZh: "利息收入" }),
    ];
    const y = yearlyProjection([], [], rates, 2026, 8, txs, []);
    assert.equal(y.rows[1].depInt, 8707.7);
    assert.equal(y.rows[1].other, 0);
  });

  it("plannedMonthOtherIncome fills future other from regulars and planned txs", () => {
    const recurring: Recurring[] = [
      { id: "r-pay", type: "income", label: "Salary", labelZh: "薪金", amount: 72000, currency: "HKD", accountId: "cash", categoryId: "salary", frequency: "monthly", nextDate: "2026-11-28", chargedDay: 28 },
      { id: "r-gift", type: "income", label: "Family", labelZh: "家用", amount: 2000, currency: "HKD", accountId: "cash", categoryId: "gift", frequency: "monthly", nextDate: "2026-11-15", chargedDay: 15 },
    ];
    const txs = [
      tx({ id: "adhoc", type: "income", amount: 300, date: "2026-11-20", categoryId: "gift", planned: true }),
    ];
    const y = yearlyProjection(
      [{ id: "2026-11", salary: 50000, other: 99999, expense: 10000 }],
      [dep({ id: "d", endDate: "2026-11-10", interest: 80 })],
      rates,
      2026,
      8,
      txs,
      cats,
      0,
      recurring,
      "",
    );
    const nov = y.rows[10];
    assert.equal(nov.fromLedger, false);
    assert.equal(nov.otherLocked, true);
    assert.equal(nov.salary, 50000);
    assert.equal(nov.other, 2000 + 300);
    assert.equal(nov.depInt, 80);
    assert.equal(nov.income, 50000 + 2300 + 80);
  });

  it("next-year defaults fill salary and spending without dropping scheduled other income or deposit interest", () => {
    const recurring: Recurring[] = [
      { id: "r-pay", type: "income", label: "Salary", labelZh: "薪金", amount: 72000, currency: "HKD", accountId: "cash", categoryId: "salary", frequency: "monthly", nextDate: "2026-12-28", chargedDay: 28 },
      { id: "r-gift", type: "income", label: "Family", labelZh: "家用", amount: 2000, currency: "HKD", accountId: "cash", categoryId: "gift", frequency: "monthly", nextDate: "2026-12-15", chargedDay: 15 },
      { id: "r-bonus", type: "income", label: "Yearly gift", labelZh: "年終禮金", amount: 8000, currency: "HKD", accountId: "cash", categoryId: "gift", frequency: "yearly", nextDate: "2026-05-20", chargedDay: 20 },
    ];
    const txs = [
      tx({ id: "adhoc-27", type: "income", amount: 300, date: "2027-03-10", categoryId: "gift", planned: true }),
      tx({ id: "bonus-copy", type: "income", amount: 8000, date: "2027-05-20", categoryId: "gift", planned: true, recurringId: "r-bonus" }),
    ];
    const deposits = [dep({ id: "d27", startDate: "2026-08-15", endDate: "2027-08-15", interest: 1200 })];
    const before = yearlyProjection([], deposits, rates, 2027, -1, txs, cats, 0, recurring, "");
    assert.equal(before.rows[0].salary, 0);
    assert.equal(before.rows[0].other, 2000);
    assert.equal(before.rows[2].other, 2000 + 300);
    assert.equal(before.rows[4].other, 2000 + 8000);
    assert.equal(before.rows[7].depInt, 1200);

    const plans = applyYearlyDefaultsToPlans(
      [{ id: "2027-01", salary: 0, other: 0, expense: 0 }],
      2027,
      { salary: 50000, expense: 18000 },
    );
    const after = yearlyProjection(plans, deposits, rates, 2027, -1, txs, cats, 0, recurring, "");
    for (const row of after.rows) {
      assert.equal(row.salary, 50000);
      assert.equal(row.expense, 18000);
      assert.equal(row.planExpense, 18000);
    }
    assert.equal(after.rows[0].other, 2000);
    assert.equal(after.rows[2].other, 2000 + 300);
    assert.equal(after.rows[4].other, 2000 + 8000);
    assert.equal(after.rows[7].depInt, 1200);
    assert.equal(after.rows[0].depInt, 0);
  });

  it("applyYearlyDefaultsToPlans keeps a stored other amount and only writes salary and expense", () => {
    const plans = applyYearlyDefaultsToPlans(
      [
        { id: "2026-11", salary: 1000, other: 777, expense: 9 },
        { id: "2027-05", salary: 1, other: 444, expense: 2 },
      ],
      2027,
      { salary: 50000, expense: 18000 },
    );
    assert.equal(plans.find((p) => p.id === "2026-11")?.other, 777);
    assert.equal(plans.find((p) => p.id === "2026-11")?.salary, 1000);
    const may = plans.find((p) => p.id === "2027-05");
    assert.equal(may?.salary, 50000);
    assert.equal(may?.expense, 18000);
    assert.equal(may?.other, 444);
    assert.equal(plans.filter((p) => p.id.startsWith("2027-")).length, 12);
  });

  it("fills the current month from posted income plus regulars still ahead, without repeating deposit interest", () => {
    const plans = [{ id: "2026-10", salary: 99999, other: 88888, expense: 4000 }];
    const txs = [
      tx({ id: "s", type: "income", amount: 30000, date: "2026-10-01", categoryId: "salary", recurringId: "r-bonus" }),
      tx({ id: "g", type: "income", amount: 500, date: "2026-10-02", categoryId: "gift" }),
      tx({ id: "int", type: "income", amount: 200, date: "2026-10-03", categoryId: "interest-inc", depositId: "d1" }),
      tx({ id: "sav", type: "income", amount: 80, date: "2026-10-04", categoryId: "interest-inc", payee: "Savings interest", payeeZh: "活期利息" }),
    ];
    const recurring: Recurring[] = [
      { id: "r-pay", type: "income", label: "Salary", labelZh: "薪金", amount: 72000, currency: "HKD", accountId: "cash", categoryId: "salary", frequency: "monthly", nextDate: "2026-10-28", chargedDay: 28 },
      { id: "r-gift", type: "income", label: "Family", labelZh: "家用", amount: 1000, currency: "HKD", accountId: "cash", categoryId: "gift", frequency: "monthly", nextDate: "2026-10-15", chargedDay: 15 },
      { id: "r-bonus", type: "income", label: "Bonus", labelZh: "花紅", amount: 30000, currency: "HKD", accountId: "cash", categoryId: "salary", frequency: "monthly", nextDate: "2026-10-20", chargedDay: 20 },
      { id: "r-int", type: "income", label: "Deposit interest", labelZh: "存款利息", amount: 9000, currency: "HKD", accountId: "cash", categoryId: "interest-inc", frequency: "monthly", nextDate: "2026-10-18", chargedDay: 18 },
      { id: "r-past", type: "income", label: "Rent", labelZh: "租金", amount: 4000, currency: "HKD", accountId: "cash", categoryId: "gift", frequency: "monthly", nextDate: "2026-10-01", chargedDay: 1 },
    ];
    const y = yearlyProjection(
      plans,
      [dep({ id: "d1", endDate: "2026-10-03", interest: 200 }), dep({ id: "d2", endDate: "2026-10-20", interest: 150 })],
      rates,
      2026,
      9,
      txs,
      cats,
      0,
      recurring,
      "2026-10-05",
    );
    const oct = y.rows[9];
    assert.equal(oct.incomeLocked, true);
    assert.equal(oct.salary, 30000 + 72000);
    assert.equal(oct.other, 500 + 1000);
    assert.equal(oct.depInt, 200 + 80 + 150);
    assert.equal(oct.income, 30000 + 72000 + 500 + 1000 + 200 + 80 + 150);
  });

  it("uses expense monthly regulars for future months when plan expense is unset", () => {
    const plans = [
      { id: "2026-11", salary: 500, other: 0, expense: 0 },
      { id: "2026-12", salary: 500, other: 0, expense: 0 },
    ];
    const recurring: Recurring[] = [
      {
        id: "r-out",
        type: "expense",
        label: "Sub",
        labelZh: "訂閱",
        amount: 200,
        currency: "HKD",
        accountId: "cash",
        categoryId: "dining",
        frequency: "monthly",
        nextDate: "2026-11-05",
        chargedDay: 5,
      },
    ];
    const y = yearlyProjection(plans, [], rates, 2026, 9, [], cats, 0, recurring, "2026-10-15");
    assert.equal(y.rows[10].expense, 200);
    assert.equal(y.rows[11].expense, 200);
    assert.equal(y.rows[10].salary, 500);
    assert.equal(y.rows[10].saving, 500 - 200);
  });

  it("plannedMonthExpense includes quarterly and yearly expense regulars in their months", () => {
    const recurring: Recurring[] = [
      {
        id: "r-out",
        type: "expense",
        label: "Sub",
        labelZh: "訂閱",
        amount: 200,
        currency: "HKD",
        accountId: "cash",
        categoryId: "dining",
        frequency: "monthly",
        nextDate: "2026-11-05",
        chargedDay: 5,
      },
      {
        id: "r-tax",
        type: "expense",
        label: "Levy",
        labelZh: "徵費",
        amount: 3000,
        currency: "HKD",
        accountId: "cash",
        categoryId: "dining",
        frequency: "quarterly",
        nextDate: "2026-11-10",
        chargedDay: 10,
      },
      {
        id: "r-ins",
        type: "expense",
        label: "Insurance",
        labelZh: "保險",
        amount: 12000,
        currency: "HKD",
        accountId: "cash",
        categoryId: "dining",
        frequency: "yearly",
        nextDate: "2027-03-01",
        chargedDay: 1,
      },
    ];
    const y = yearlyProjection([], [], rates, 2027, -1, [], cats, 0, recurring, "");
    assert.equal(y.rows[0].expense, 200);
    assert.equal(y.rows[1].expense, 200 + 3000);
    assert.equal(y.rows[2].expense, 200 + 12000);
    assert.equal(y.rows[4].expense, 200 + 3000);
  });

  it("keeps a typed future expense limit instead of raising it to regulars", () => {
    const recurring: Recurring[] = [
      {
        id: "r-out",
        type: "expense",
        label: "Sub",
        labelZh: "訂閱",
        amount: 5000,
        currency: "HKD",
        accountId: "cash",
        categoryId: "dining",
        frequency: "monthly",
        nextDate: "2026-11-05",
        chargedDay: 5,
      },
    ];
    const y = yearlyProjection(
      [{ id: "2026-11", salary: 0, other: 0, expense: 1000 }],
      [],
      rates,
      2026,
      9,
      [],
      cats,
      0,
      recurring,
      "2026-10-15",
    );
    assert.equal(y.rows[10].planExpense, 1000);
    assert.equal(y.rows[10].expense, 1000);
  });

  it("opens a new month from that month's yearly expense, not last month's cap", () => {
    assert.equal(
      monthSpendCapOnOpen({ capMonth: "2026-10", monthId: "2026-11", budgetMonthly: 60000, planExpense: 48000 }),
      48000,
    );
    assert.equal(
      monthSpendCapOnOpen({ capMonth: "2026-11", monthId: "2026-11", budgetMonthly: 60000, planExpense: 48000 }),
      60000,
    );
    assert.equal(
      monthSpendCapOnOpen({ capMonth: "2026-10", monthId: "2026-11", budgetMonthly: 60000, planExpense: 0 }),
      60000,
    );
  });

  it("yearProjectionCompare stacks projection against last-year posted totals", () => {
    const plans = [
      { id: "2026-11", salary: 10000, other: 0, expense: 4000 },
      { id: "2026-12", salary: 10000, other: 0, expense: 4000 },
    ];
    const txs = [
      tx({ id: "s", type: "income", amount: 9000, date: "2025-03-01", categoryId: "salary" }),
      tx({ id: "e", type: "expense", amount: 3000, date: "2025-04-01", categoryId: "dining" }),
      tx({ id: "i", type: "income", amount: 100, date: "2025-05-01", categoryId: "interest-inc", depositId: "d" }),
    ];
    const c = yearProjectionCompare(plans, [], rates, txs, cats, [], "2026-10-01", 0);
    assert.equal(c.lastSalary, 9000);
    assert.equal(c.lastExpense, 3000);
    assert.equal(c.lastInterest, 100);
    assert.equal(c.thisSalary, 20000);
    assert.equal(c.thisExpense, 8000);
    assert.ok(c.rows.some((r) => r.id === "salary" && r.thisYear === 20000 && r.lastYear === 9000));
  });

});
