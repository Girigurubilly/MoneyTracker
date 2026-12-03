import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  realizedNonRegularSpend,
  reservedRegulars,
  reservedAdhoc,
  realizedRegulars,
  adhocTotal,
  monthlyRegularsNetHkd,
  nextRegularDate,
  regularOccurrenceCount,
  regularsNetInMonth,
  budgetActuals,
  monthCashflowForecast,
  forecastTone,
  projectedNonRegularRemain,
  avgDailyNonRegular,
  regularSettledInMonth,
  committedOutflows,
  scheduledBudgetSplit,
} from "./budget.ts";
import { convertAmount, parseErApi, parseFrankfurter } from "./fx.ts";
import { MONTH_TOTAL_BUDGET_ID } from "../types.ts";
import type { AdhocBudget, Budget, Category, Mortgage, Recurring, Transaction } from "../types.ts";
import { monthlyLivingEssentials, monthlyHousingCost, isPrincipalRegular, housingRegularRows, housingMonthLines, projection12, mortgageFromRegulars, alignMortgageAndRegulars } from "./housing.ts";
import { todayISO } from "../format.ts";
import { monthKey } from "./ledger.ts";
import { periodCategoryTotals, periodCategoryTxs, periodRange, yearCategoryCompare, yearCompareRanges, monthlyCashTrends } from "./period.ts";
import { periodNetWorthPoints, netWorthNow } from "./networth.ts";
import type { TimeSaving } from "../types.ts";
import { runRetirement, sustainableMonthly } from "./retirement.ts";

function rec(partial: Partial<Recurring> & Pick<Recurring, "id" | "type" | "amount" | "chargedDay">): Recurring {
  return {
    label: partial.label ?? partial.id,
    labelZh: partial.labelZh ?? partial.label ?? partial.id,
    currency: "HKD",
    accountId: "cash",
    frequency: "monthly",
    nextDate: `2026-08-${String(partial.chargedDay).padStart(2, "0")}`,
    ...partial,
  };
}

function tx(partial: Partial<Transaction> & Pick<Transaction, "id" | "type" | "amount" | "date">): Transaction {
  return {
    currency: "HKD",
    accountId: "cash",
    payee: partial.payee ?? partial.id,
    payeeZh: partial.payeeZh ?? partial.payee ?? partial.id,
    ...partial,
  };
}

function hold(partial: Partial<AdhocBudget> & Pick<AdhocBudget, "id" | "amount" | "date">): AdhocBudget {
  return {
    label: partial.label ?? partial.id,
    labelZh: partial.labelZh ?? partial.label ?? partial.id,
    currency: "HKD",
    month: partial.month ?? partial.date.slice(0, 7),
    ...partial,
  };
}

describe("budget formulas", () => {
  it("已實現非定期 = 本月已花費 − 已實現每月定期 − 本月臨時 (all adhoc)", () => {
    assert.equal(realizedNonRegularSpend(10_000, 3_000, 2_000), 5_000);
    assert.equal(realizedNonRegularSpend(1_000, 3_000, 2_000), 0);
  });

  it("剩餘預算 uses charged-day calendar, not txn matching", () => {
    const budgets: Budget[] = [
      { id: MONTH_TOTAL_BUDGET_ID, label: "cap", labelZh: "上限", monthly: 20_000, spent: 0 },
    ];
    const recurring: Recurring[] = [
      rec({ id: "r-charged", type: "expense", amount: 3_000, chargedDay: 1 }),
      rec({ id: "r-open", type: "expense", amount: 4_000, chargedDay: 28 }),
    ];
    const adhoc: AdhocBudget[] = [
      hold({ id: "a-due", amount: 500, date: "2026-08-10" }),
      hold({ id: "a-open", amount: 1_500, date: "2026-08-30" }),
    ];
    const txs: Transaction[] = [
      tx({ id: "t-charged", type: "expense", amount: 3_000, date: "2026-08-01", recurringId: "r-charged" }),
      tx({ id: "t1", type: "expense", amount: 7_000, date: "2026-08-12" }),
    ];
    const asOf = "2026-08-15";
    const [row] = budgetActuals(budgets, txs, "2026-08", [], [], recurring, asOf, adhoc);
    const reservedHold = 4_000 + 1_500;
    const realized = 3_000 + 500;
    const pace = 10_000 - realized;
    const remain = projectedNonRegularRemain(pace, asOf);
    assert.equal(row.spent, 10_000);
    assert.equal(row.reserved, 4_000);
    assert.equal(row.reservedAdhoc, 1_500);
    assert.equal(row.adhoc, 2_000);
    assert.equal(row.realized, realized);
    assert.equal(row.nonRegular, pace);
    assert.equal(row.avgDaily, avgDailyNonRegular(pace, asOf));
    assert.equal(row.projectedRemain, remain);
    assert.equal(row.projected, pace + remain);
    assert.equal(row.expected, 10_000 + reservedHold + remain);
    assert.equal(row.remaining, 20_000 - 10_000 - reservedHold);
    assert.equal(row.daysRemaining, 16);
    assert.equal(row.dailyAllowed, row.remaining / 16);
    assert.equal(row.ratio, row.expected / 20_000);
    const [regularOnly] = budgetActuals(budgets, txs, "2026-08", [], [], recurring, asOf, adhoc, "regular");
    assert.equal(regularOnly.reservedAdhoc, 1_500);
    assert.equal(regularOnly.adhoc, 2_000);
    assert.equal(regularOnly.realized, 3_500);
    assert.equal(regularOnly.nonRegular, 10_000 - 3_500);
    assert.equal(regularOnly.remaining, 20_000 - (10_000 - 500) - 4_000);
  });

  it("regular target excludes posted ad-hoc txs as well as this-month holds", () => {
    const budgets: Budget[] = [
      { id: MONTH_TOTAL_BUDGET_ID, label: "cap", labelZh: "上限", monthly: 20_000, spent: 0 },
    ];
    const txs: Transaction[] = [
      tx({ id: "t-reg", type: "expense", amount: 6_000, date: "2026-08-04" }),
      tx({ id: "t-adhoc", type: "expense", amount: 3_000, date: "2026-08-08", adhoc: true }),
    ];
    const [all] = budgetActuals(budgets, txs, "2026-08", [], [], [], "2026-08-15");
    assert.equal(all.spent, 9_000);
    assert.equal(all.remaining, 20_000 - 9_000);
    const [regularOnly] = budgetActuals(budgets, txs, "2026-08", [], [], [], "2026-08-15", [], "regular");
    assert.equal(regularOnly.spent, 9_000);
    assert.equal(regularOnly.remaining, 20_000 - 6_000);
  });

  it("a regular whose charged day has not arrived stays reserved even if the category spent", () => {
    const budgets: Budget[] = [
      { id: MONTH_TOTAL_BUDGET_ID, label: "cap", labelZh: "上限", monthly: 20_000, spent: 0 },
    ];
    const recurring: Recurring[] = [
      rec({ id: "r-phone", type: "expense", amount: 200, chargedDay: 25, categoryId: "phone" }),
    ];
    const cats: Category[] = [
      { id: "phone", name: "Phone", nameZh: "電話", theme: "living", kind: "expense", icon: "wifi" },
    ];
    const txs: Transaction[] = [
      tx({ id: "t-phone", type: "expense", amount: 198, date: "2026-08-05", categoryId: "phone" }),
    ];
    const [row] = budgetActuals(budgets, txs, "2026-08", [], cats, recurring, "2026-08-15", []);
    assert.equal(row.spent, 198);
    assert.equal(row.reserved, 200);
    assert.equal(row.realized, 0);
    assert.equal(row.avgDaily, 198 / 15);
  });

  it("category budget rolls up sub-category spend", () => {
    const budgets: Budget[] = [
      { id: "b-food", categoryId: "food", label: "Food", labelZh: "飲食", monthly: 1000, spent: 0 },
      { id: "b-cafe", categoryId: "cafe", label: "Cafe", labelZh: "咖啡", monthly: 200, spent: 0 },
    ];
    const cats: Category[] = [
      { id: "food", name: "Food", nameZh: "飲食", theme: "living", kind: "expense", icon: "utensils" },
      { id: "cafe", name: "Cafe", nameZh: "咖啡", theme: "living", kind: "expense", icon: "utensils", parentId: "food" },
    ];
    const txs: Transaction[] = [
      tx({ id: "t1", type: "expense", amount: 300, date: "2026-08-05", categoryId: "food" }),
      tx({ id: "t2", type: "expense", amount: 50, date: "2026-08-06", categoryId: "cafe" }),
    ];
    const [food, cafe] = budgetActuals(budgets, txs, "2026-08", [], cats, [], "2026-08-15", []);
    assert.equal(food.spent, 350);
    assert.equal(food.remaining, 650);
    assert.equal(cafe.spent, 50);
  });

  it("reserved helpers skip charged items", () => {
    const recurring: Recurring[] = [
      rec({ id: "r1", type: "expense", amount: 100, chargedDay: 1 }),
      rec({ id: "r2", type: "expense", amount: 250, chargedDay: 20 }),
      rec({ id: "r3", type: "transfer", amount: 50, chargedDay: 25, countsAsExpense: true }),
    ];
    const adhoc: AdhocBudget[] = [
      hold({ id: "a1", amount: 10, date: "2026-08-05" }),
      hold({ id: "a2", amount: 40, date: "2026-08-22" }),
    ];
    assert.equal(realizedRegulars(recurring, [], "2026-08-15"), 100);
    assert.equal(reservedRegulars(recurring, [], "2026-08-15"), 300);
    assert.equal(adhocTotal(adhoc, "2026-08", []), 50);
    assert.equal(reservedAdhoc(adhoc, "2026-08", [], "2026-08-15"), 40);
  });

  it("splits scheduled spend into posted and still open", () => {
    const recurring: Recurring[] = [
      rec({ id: "rent", type: "expense", amount: 8000, chargedDay: 1 }),
      rec({ id: "phone", type: "expense", amount: 200, chargedDay: 25 }),
    ];
    const adhoc: AdhocBudget[] = [
      hold({ id: "lunch", amount: 80, date: "2026-08-02", paidOn: "2026-08-02" }),
      hold({ id: "dinner", amount: 120, date: "2026-08-20" }),
    ];
    const txs: Transaction[] = [
      tx({ id: "t-rent", type: "expense", amount: 8000, date: "2026-08-01", recurringId: "rent" }),
    ];
    const split = scheduledBudgetSplit(recurring, adhoc, txs, "2026-08", []);
    assert.equal(split.realized, 8080);
    assert.equal(split.open, 320);
  });

  it("does not reserve a one-off that is already posted", () => {
    const adhoc: AdhocBudget[] = [hold({ id: "lunch", amount: 80, date: "2026-08-20" })];
    const txs: Transaction[] = [
      tx({ id: "t-lunch", type: "expense", amount: 80, date: "2026-08-20", adhoc: true, payee: "lunch", payeeZh: "lunch" }),
    ];
    assert.equal(reservedAdhoc(adhoc, "2026-08", [], "2026-08-15", txs), 0);
    const split = scheduledBudgetSplit([], adhoc, txs, "2026-08", []);
    assert.equal(split.realized, 80);
    assert.equal(split.open, 0);
  });

  it("monthly regulars net totals income minus expense", () => {
    const recurring: Recurring[] = [
      rec({ id: "salary", type: "income", amount: 20_000, chargedDay: 1 }),
      rec({ id: "rent", type: "expense", amount: 8_000, chargedDay: 1 }),
      rec({ id: "mpf", type: "transfer", amount: 1_000, chargedDay: 5, countsAsExpense: true }),
      rec({ id: "move", type: "transfer", amount: 500, chargedDay: 10 }),
      rec({ id: "miles", type: "miles", amount: 100, chargedDay: 15 }),
    ];
    assert.equal(monthlyRegularsNetHkd(recurring, []), 11_000);
  });

  it("nextRegularDate uses charged day and the quarterly or yearly anchor month", () => {
    assert.equal(nextRegularDate("monthly", 15, 0, "2026-12-03"), "2026-12-15");
    assert.equal(nextRegularDate("monthly", 15, 0, "2026-12-20"), "2027-01-15");
    assert.equal(nextRegularDate("yearly", 20, 4, "2026-12-03"), "2027-05-20");
    assert.equal(nextRegularDate("yearly", 15, 11, "2026-12-03"), "2026-12-15");
    assert.equal(nextRegularDate("quarterly", 10, 2, "2026-12-03"), "2026-12-10");
    assert.equal(nextRegularDate("quarterly", 10, 2, "2026-12-20"), "2027-03-10");
  });

  it("regularsNetInMonth includes quarterly and yearly items only in their months", () => {
    const recurring: Recurring[] = [
      rec({ id: "salary", type: "income", amount: 20_000, chargedDay: 28 }),
      rec({ id: "rent", type: "expense", amount: 8_000, chargedDay: 1 }),
      rec({
        id: "bonus",
        type: "income",
        amount: 8_000,
        chargedDay: 20,
        frequency: "yearly",
        nextDate: "2026-05-20",
      }),
      rec({
        id: "levy",
        type: "expense",
        amount: 3_000,
        chargedDay: 10,
        frequency: "quarterly",
        nextDate: "2026-03-10",
      }),
    ];
    assert.equal(regularOccurrenceCount(recurring[2], 2027, 4), 1);
    assert.equal(regularOccurrenceCount(recurring[2], 2027, 5), 0);
    assert.equal(regularOccurrenceCount(recurring[3], 2026, 11), 1);
    assert.equal(regularOccurrenceCount(recurring[3], 2027, 2), 1);
    assert.equal(regularsNetInMonth(recurring, [], "2026-05"), 20_000 - 8_000 + 8_000);
    assert.equal(regularsNetInMonth(recurring, [], "2026-12"), 20_000 - 8_000 - 3_000);
    assert.equal(regularsNetInMonth(recurring, [], "2026-11"), 20_000 - 8_000);
  });

  it("reserved helpers include a yearly expense due later this month", () => {
    const recurring: Recurring[] = [
      rec({
        id: "tax",
        type: "expense",
        amount: 5_000,
        chargedDay: 20,
        frequency: "yearly",
        nextDate: "2026-08-20",
      }),
    ];
    assert.equal(reservedRegulars(recurring, [], "2026-08-15"), 5_000);
    assert.equal(realizedRegulars(recurring, [], "2026-08-15"), 0);
    assert.equal(reservedRegulars(recurring, [], "2026-08-21"), 0);
    assert.equal(realizedRegulars(recurring, [], "2026-08-21"), 5_000);
    assert.equal(reservedRegulars(recurring, [], "2026-07-15"), 0);
  });
});

describe("monthCashflowForecast", () => {
  const recurring: Recurring[] = [
    rec({ id: "salary", type: "income", amount: 20_000, chargedDay: 1 }),
    rec({ id: "bonus", type: "income", amount: 5_000, chargedDay: 28 }),
    rec({ id: "rent", type: "expense", amount: 8_000, chargedDay: 1 }),
    rec({ id: "phone", type: "expense", amount: 200, chargedDay: 25 }),
  ];
  const adhoc: AdhocBudget[] = [
    hold({ id: "gift", amount: 1_000, date: "2026-08-10" }),
    hold({ id: "trip", amount: 3_000, date: "2026-08-29" }),
  ];
  const txs: Transaction[] = [
    tx({ id: "in", type: "income", amount: 20_000, date: "2026-08-01" }),
    tx({ id: "rent", type: "expense", amount: 8_000, date: "2026-08-01" }),
    tx({ id: "coffee", type: "expense", amount: 50, date: "2026-08-12" }),
    tx({ id: "past-in", type: "income", amount: 18_000, date: "2026-07-01" }),
    tx({ id: "past-out", type: "expense", amount: 9_000, date: "2026-07-03" }),
  ];
  const today = "2026-08-15";

  it("current month income = posted + uncharged scheduled income", () => {
    const cur = monthCashflowForecast(txs, recurring, adhoc, "2026-08", [], today);
    assert.equal(cur.income, 20_000 + 5_000);
  });

  it("current month expense = posted + uncharged regulars + uncharged adhoc", () => {
    const cur = monthCashflowForecast(txs, recurring, adhoc, "2026-08", [], today);
    assert.equal(cur.expense, 8_050 + 200 + 3_000);
  });

  it("future month adds ad-hoc holds dated in that month", () => {
    const later = [...adhoc, hold({ id: "oct-trip", amount: 4_000, date: "2026-09-20" })];
    const fut = monthCashflowForecast(txs, recurring, later, "2026-09", [], today);
    assert.equal(fut.expense, 8_200 + 4_000);
  });

  it("past month is posted only", () => {
    const past = monthCashflowForecast(txs, recurring, adhoc, "2026-07", [], today);
    assert.equal(past.income, 18_000);
    assert.equal(past.expense, 9_000);
  });
});

describe("cap projection", () => {
  it("avgDaily is (spent − realized) / day; headline adds remaining-days pace", () => {
    const budgets: Budget[] = [
      { id: MONTH_TOTAL_BUDGET_ID, label: "cap", labelZh: "上限", monthly: 20_000, spent: 0 },
    ];
    const recurring: Recurring[] = [
      rec({ id: "r-charged", type: "expense", amount: 3_000, chargedDay: 1 }),
      rec({ id: "r-open", type: "expense", amount: 4_000, chargedDay: 28 }),
    ];
    const txs: Transaction[] = [
      tx({ id: "t-charged", type: "expense", amount: 3_000, date: "2026-08-01", recurringId: "r-charged" }),
      tx({ id: "t1", type: "expense", amount: 7_000, date: "2026-08-12" }),
    ];
    const [row] = budgetActuals(budgets, txs, "2026-08", [], [], recurring, "2026-08-15", []);
    const reservedHold = 4_000;
    const realized = 3_000;
    const pace = 10_000 - realized;
    assert.equal(row.realized, realized);
    assert.equal(row.reserved, reservedHold);
    assert.equal(row.avgDaily, pace / 15);
    assert.equal(row.projected, pace + (pace / 15) * 16);
    assert.equal(row.expected, 10_000 + reservedHold + (pace / 15) * 16);
    assert.equal(row.remaining, 6_000);
    assert.equal(row.dailyAllowed, 6_000 / 16);
  });

  it("past charged day counts as 已入帳 even with no matching txn", () => {
    const budgets: Budget[] = [
      { id: MONTH_TOTAL_BUDGET_ID, label: "cap", labelZh: "上限", monthly: 20_000, spent: 0 },
    ];
    const recurring: Recurring[] = [
      rec({ id: "r-due", type: "expense", amount: 3_000, chargedDay: 1 }),
      rec({ id: "r-open", type: "expense", amount: 4_000, chargedDay: 28 }),
    ];
    const txs: Transaction[] = [tx({ id: "t-all", type: "expense", amount: 10_000, date: "2026-08-12" })];
    const [row] = budgetActuals(budgets, txs, "2026-08", [], [], recurring, "2026-08-15", []);
    const reservedHold = 4_000;
    const realized = 3_000;
    const pace = 10_000 - realized;
    assert.equal(row.spent, 10_000);
    assert.equal(row.reserved, 4_000);
    assert.equal(row.realized, 3_000);
    assert.equal(row.avgDaily, pace / 15);
    assert.equal(row.expected, 10_000 + reservedHold + (pace / 15) * 16);
    assert.equal(row.remaining, 20_000 - 10_000 - reservedHold);
  });

  it("adhoc whose date has passed is 已入帳; later dates stay 已預留", () => {
    const budgets: Budget[] = [
      { id: MONTH_TOTAL_BUDGET_ID, label: "cap", labelZh: "上限", monthly: 20_000, spent: 0 },
    ];
    const adhoc: AdhocBudget[] = [
      hold({ id: "a-gift", amount: 2_000, date: "2026-08-10", categoryId: "gift" }),
      hold({ id: "a-open", amount: 1_500, date: "2026-08-30" }),
    ];
    const txs: Transaction[] = [
      tx({ id: "t-gift", type: "expense", amount: 2_000, date: "2026-08-10", categoryId: "gift" }),
      tx({ id: "t1", type: "expense", amount: 3_000, date: "2026-08-12" }),
    ];
    const [row] = budgetActuals(budgets, txs, "2026-08", [], [], [], "2026-08-15", adhoc);
    assert.equal(row.spent, 5_000);
    assert.equal(row.reserved, 0);
    assert.equal(row.reservedAdhoc, 1_500);
    assert.equal(row.realized, 2_000);
    assert.equal(row.avgDaily, 3_000 / 15);
    assert.equal(row.expected, 5_000 + 1_500 + (3_000 / 15) * 16);
  });

  it("a posted ad-hoc transaction is left out of daily non-regular", () => {
    const budgets: Budget[] = [
      { id: MONTH_TOTAL_BUDGET_ID, label: "cap", labelZh: "上限", monthly: 20_000, spent: 0 },
    ];
    const adhoc: AdhocBudget[] = [hold({ id: "a-today", amount: 800, date: "2026-08-15", paidOn: "2026-08-15" })];
    const txs: Transaction[] = [
      tx({ id: "t-day", type: "expense", amount: 200, date: "2026-08-02" }),
      tx({ id: "t-adhoc", type: "expense", amount: 800, date: "2026-08-15", adhoc: true }),
    ];
    const [row] = budgetActuals(budgets, txs, "2026-08", [], [], [], "2026-08-15", adhoc);
    assert.equal(row.spent, 1_000);
    assert.equal(row.reservedAdhoc, 0);
    assert.equal(row.realized, 800);
    assert.equal(row.nonRegular, 200);
    assert.equal(row.avgDaily, 200 / 15);
    const [regularOnly] = budgetActuals(budgets, txs, "2026-08", [], [], [], "2026-08-15", adhoc, "regular");
    assert.equal(regularOnly.remaining, 20_000 - 200);
  });
});

describe("convertAmount", () => {
  it("converts via HKD and is reversible", () => {
    const rates = [{ currency: "USD" as const, perHkd: 7.8, asOf: "2026-08-01", source: "test" }];
    assert.equal(convertAmount(100, "USD", "HKD", rates), 780);
    assert.equal(convertAmount(780, "HKD", "USD", rates), 100);
    assert.equal(convertAmount(50, "HKD", "HKD", rates), 50);
  });
});

describe("fx parsers", () => {
  it("Frankfurter from HKD stores per-HKD as the inverse", () => {
    const rows = parseFrankfurter({ date: "2026-08-28", rates: { USD: 0.128 } });
    const usd = rows.find((r) => r.currency === "USD");
    assert.ok(usd);
    assert.equal(usd?.asOf, "2026-08-28");
    assert.ok(Math.abs((usd?.perHkd ?? 0) - 1 / 0.128) < 1e-9);
  });
  it("ER-API uses the published update date", () => {
    const rows = parseErApi({
      time_last_update_utc: "Fri, 28 Aug 2026 00:02:30 +0000",
      rates: { USD: 0.128, TWD: 4.1 },
    });
    const twd = rows.find((r) => r.currency === "TWD");
    assert.ok(twd);
    assert.equal(twd?.asOf, "2026-08-28");
    assert.ok(Math.abs((twd?.perHkd ?? 0) - 1 / 4.1) < 1e-9);
  });
});

describe("forecastTone", () => {
  it("0–95% green, 96–100% amber, over 100% red", () => {
    assert.equal(forecastTone(0), "income");
    assert.equal(forecastTone(0.95), "income");
    assert.equal(forecastTone(0.959), "income");
    assert.equal(forecastTone(0.96), "watch");
    assert.equal(forecastTone(1), "watch");
    assert.equal(forecastTone(1.01), "expense");
    assert.equal(forecastTone(Number.NaN), "income");
  });
});

describe("housing monthly cost", () => {
  const cats: Category[] = [
    { id: "p-housing", name: "Housing", nameZh: "房屋", theme: "living", kind: "expense", icon: "home" },
    { id: "mortgage-p", name: "Mortgage principal", nameZh: "按揭本金", theme: "living", kind: "expense", icon: "home", parentId: "p-housing" },
    { id: "mortgage-i", name: "Mortgage interest", nameZh: "按揭利息", theme: "living", kind: "expense", icon: "home", parentId: "p-housing" },
    { id: "mgmt", name: "Management fee", nameZh: "管理費", theme: "living", kind: "expense", icon: "building", parentId: "p-housing" },
  ];
  const recurring: Recurring[] = [
    rec({ id: "r-mgmt", type: "expense", amount: 1590, chargedDay: 1, living: true, categoryId: "mgmt", label: "Mgmt" }),
    rec({
      id: "r-p",
      type: "transfer",
      amount: 8800,
      chargedDay: 1,
      living: true,
      categoryId: "mortgage-p",
      countsAsExpense: true,
      label: "Principal",
    }),
    rec({ id: "r-i", type: "expense", amount: 5319, chargedDay: 1, living: true, categoryId: "mortgage-i", label: "Interest" }),
  ];
  it("必要開支 excludes mortgage principal", () => {
    assert.equal(isPrincipalRegular(recurring[1], cats), true);
    assert.equal(monthlyLivingEssentials(recurring, cats, []), 1590 + 5319);
  });
  it("房屋定期 includes mortgage principal as a house expense", () => {
    const rows = housingRegularRows(recurring, cats, []);
    assert.equal(rows.some((r) => r.id === "r-p"), true);
    assert.equal(rows.reduce((s, r) => s + r.amount, 0), 1590 + 8800 + 5319);
  });
  it("住房成本 is posted house spend plus remaining scheduled, including 本金", () => {
    const asOf = "2026-08-29";
    assert.equal(monthlyHousingCost([], recurring, cats, [], asOf), 1590 + 8800 + 5319);
    const posted = [
      tx({ id: "t-p", type: "transfer", amount: 8800, categoryId: "mortgage-p", countsAsExpense: true, recurringId: "r-p", date: "2026-08-01" }),
    ];
    assert.equal(monthlyHousingCost(posted, recurring, cats, [], asOf), 1590 + 8800 + 5319);
  });
  it("住房成本 does not double-count posted house spend without recurringId", () => {
    const asOf = "2026-08-29";
    const posted = [
      tx({ id: "t-p", type: "transfer", amount: 8800, categoryId: "mortgage-p", countsAsExpense: true, date: "2026-08-01" }),
      tx({ id: "t-i", type: "expense", amount: 5319, categoryId: "mortgage-i", date: "2026-08-01" }),
      tx({ id: "t-m", type: "expense", amount: 1590, categoryId: "mgmt", date: "2026-08-01" }),
    ];
    assert.equal(monthlyHousingCost(posted, recurring, cats, [], asOf), 1590 + 8800 + 5319);
    const lines = housingMonthLines(posted, recurring, cats, [], asOf);
    assert.equal(lines.length, 3);
    assert.equal(
      lines.reduce((s, r) => s + r.amount, 0),
      1590 + 8800 + 5319,
    );
  });
});

describe("projection12 payment day", () => {
  const mortgage = {
    id: "m",
    name: "Home",
    nameZh: "住宅",
    accountId: "loan",
    original: 2_000_000,
    startDate: "2020-01-01",
    termYears: 25,
    outstanding: 1_500_000,
    rate: 0.03,
    remainingMonths: 200,
    paymentDay: 1,
    type: "fixed" as const,
  };
  it("keeps this month only when the payment day has not passed", () => {
    const today = todayISO();
    const day = Number(today.slice(8, 10));
    const [y, m] = today.split("-").map(Number);
    const monthOf = (extra: number) => {
      const d = new Date(y, (m || 1) - 1 + extra, 1);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    };
    const onDay = projection12({ ...mortgage, paymentDay: Math.min(28, day) });
    assert.equal(onDay.firstMonth, monthOf(day <= 28 ? 0 : 1));
    assert.equal(onDay.rows.length, 12);
    const early = projection12({ ...mortgage, paymentDay: 1 });
    assert.equal(early.firstMonth, monthOf(day > 1 ? 1 : 0));
  });
  it("next 12 payments are dated and a month edit matches the regulars", () => {
    const cats: Category[] = [
      { id: "mortgage-p", name: "Mortgage principal", nameZh: "按揭本金", theme: "living", kind: "expense", icon: "home", parentId: "p-housing" },
      { id: "mortgage-i", name: "Mortgage interest", nameZh: "按揭利息", theme: "living", kind: "expense", icon: "home", parentId: "p-housing" },
    ];
    const recurring: Recurring[] = [
      rec({ id: "r-p", type: "transfer", amount: 8800, chargedDay: 1, categoryId: "mortgage-p", countsAsExpense: true, label: "Principal" }),
      rec({ id: "r-i", type: "expense", amount: 5319, chargedDay: 1, categoryId: "mortgage-i", label: "Interest" }),
    ];
    const m: Mortgage = {
      id: "m",
      name: "m",
      nameZh: "m",
      accountId: "mortgage",
      original: 1_000_000,
      outstanding: 500_000,
      rate: 0.03,
      remainingMonths: 120,
      paymentDay: 15,
      type: "fixed",
      livingMode: "own-mortgage",
    };
    const rows = projection12(m, "2026-10-02").rows;
    assert.equal(rows.length, 12);
    assert.equal(rows[0].month, "2026-10");
    assert.equal(projection12(m, "2026-10-20").rows[0].month, "2026-11");
    const edited = projection12({ ...m, scheduleEdits: { "2026-10": { interest: 1000, principal: 4000 } } }, "2026-10-02");
    assert.equal(edited.rows[0].interest, 1000);
    assert.equal(edited.rows[0].principal, 4000);
    assert.equal(edited.rows[1].month, "2026-11");
    const saved = mortgageFromRegulars(m, recurring, cats, "2026-10-02");
    assert.equal(saved?.scheduleEdits?.["2026-10"].principal, 8800);
    assert.equal(saved?.scheduleEdits?.["2026-10"].interest, 5319);
    const aligned = alignMortgageAndRegulars(saved!, recurring, cats, "2026-10-02");
    assert.equal(aligned.regulars.length, 0);
    const forced = alignMortgageAndRegulars(
      saved!,
      recurring.map((r) => (r.id === "r-p" ? { ...r, amount: 1 } : r)),
      cats,
      "2026-10-02",
    );
    assert.equal(forced.regulars.find((r) => r.id === "r-p")?.amount, 8800);
  });
});

describe("period merge", () => {
  const cats: Category[] = [
    { id: "p-food", name: "Food", nameZh: "飲食", theme: "living", kind: "expense", icon: "utensils" },
    { id: "dining", name: "Dining", nameZh: "外出就餐", theme: "living", kind: "expense", icon: "utensils", parentId: "p-food" },
    { id: "groc", name: "Groceries", nameZh: "超市", theme: "living", kind: "expense", icon: "shopping", parentId: "p-food" },
  ];
  const txs: Transaction[] = [
    tx({ id: "a", type: "expense", amount: 100, date: "2026-08-02", categoryId: "dining" }),
    tx({ id: "b", type: "expense", amount: 40, date: "2026-08-03", categoryId: "groc" }),
    tx({ id: "c", type: "income", amount: 200, date: "2026-08-04", categoryId: "dining" }),
  ];
  it("rolls children into the parent when merging", () => {
    const merged = periodCategoryTotals(txs, cats, [], "2026-08-01", "2026-08-31", "expense", true);
    assert.equal(merged.rows.length, 1);
    assert.equal(merged.rows[0].id, "p-food");
    assert.equal(merged.rows[0].value, 140);
    const split = periodCategoryTotals(txs, cats, [], "2026-08-01", "2026-08-31", "expense", false);
    assert.equal(split.rows.length, 2);
    const mergedTx = periodCategoryTxs(txs, cats, "2026-08-01", "2026-08-31", "expense", true, "p-food");
    assert.equal(mergedTx.length, 2);
    assert.deepEqual(
      mergedTx.map((x) => x.id).sort(),
      ["a", "b"],
    );
    const dining = periodCategoryTxs(txs, cats, "2026-08-01", "2026-08-31", "expense", false, "dining");
    assert.equal(dining.length, 1);
    assert.equal(dining[0].id, "a");
    const incomeBoth = periodCategoryTxs(txs, cats, "2026-08-01", "2026-08-31", "income", false, "dining");
    assert.equal(incomeBoth.length, 1);
    assert.equal(incomeBoth[0].id, "c");
    const outOfRange = periodCategoryTxs(txs, cats, "2026-07-01", "2026-07-31", "expense", true, "p-food");
    assert.equal(outOfRange.length, 0);
  });
  it("can exclude ad-hoc spend from the pie", () => {
    const mixed: Transaction[] = [
      ...txs,
      tx({ id: "d", type: "expense", amount: 500, date: "2026-08-05", categoryId: "dining", adhoc: true }),
    ];
    const all = periodCategoryTotals(mixed, cats, [], "2026-08-01", "2026-08-31", "expense", true);
    assert.equal(all.expense, 640);
    const filtered = periodCategoryTotals(mixed, cats, [], "2026-08-01", "2026-08-31", "expense", true, true);
    assert.equal(filtered.expense, 140);
    assert.equal(filtered.rows[0]?.value, 140);
    const listed = periodCategoryTxs(mixed, cats, "2026-08-01", "2026-08-31", "expense", true, "p-food", true);
    assert.deepEqual(listed.map((x) => x.id).sort(), ["a", "b"]);
  });
  it("this-year range is inclusive calendar year", () => {
    const r = periodRange("this-year", "2026-08-28");
    assert.equal(r.from, "2026-01-01");
    assert.equal(r.to, "2026-12-31");
  });
});

describe("year compare", () => {
  it("same-stage uses this date last year", () => {
    const r = yearCompareRanges("2026-09-03", "same-stage");
    assert.equal(r.thisFrom, "2026-01-01");
    assert.equal(r.thisTo, "2026-09-03");
    assert.equal(r.lastFrom, "2025-01-01");
    assert.equal(r.lastTo, "2025-09-03");
  });
  it("full last year keeps this year as-of today", () => {
    const r = yearCompareRanges("2026-09-03", "full-last-year");
    assert.equal(r.lastTo, "2025-12-31");
    assert.equal(r.thisTo, "2026-09-03");
  });
  it("compares parent categories across years", () => {
    const cats: Category[] = [
      { id: "food", name: "Food", nameZh: "食", parentId: undefined, theme: "other", kind: "expense", icon: "utensils" },
      { id: "dine", name: "Dining", nameZh: "餐", parentId: "food", theme: "other", kind: "expense", icon: "utensils" },
    ];
    const txs: Transaction[] = [
      tx({ id: "a", type: "expense", amount: 100, date: "2026-02-01", categoryId: "dine" }),
      tx({ id: "b", type: "expense", amount: 40, date: "2025-02-01", categoryId: "dine" }),
      tx({ id: "c", type: "expense", amount: 10, date: "2025-11-01", categoryId: "dine" }),
    ];
    const same = yearCategoryCompare(txs, cats, [], "2026-09-03", "same-stage", "expense", true);
    assert.equal(same.rows[0].thisYear, 100);
    assert.equal(same.rows[0].lastYear, 40);
    assert.equal(same.rows[0].delta, 60);
    const full = yearCategoryCompare(txs, cats, [], "2026-09-03", "full-last-year", "expense", true);
    assert.equal(full.rows[0].lastYear, 50);
    const zoom = yearCategoryCompare(txs, cats, [], "2026-09-03", "same-stage", "expense", true, "food");
    assert.equal(zoom.rows.length, 1);
    assert.equal(zoom.rows[0].id, "dine");
    assert.equal(zoom.rows[0].thisYear, 100);
    assert.equal(zoom.rows[0].lastYear, 40);
    assert.equal(zoom.thisTotal, 100);
  });
});

describe("monthly trend", () => {
  it("sums posted income and spending for each month", () => {
    const rows = monthlyCashTrends(
      [
        tx({ id: "in", type: "income", amount: 1000, date: "2026-08-02" }),
        tx({ id: "out", type: "expense", amount: 400, date: "2026-08-03" }),
        tx({ id: "plan", type: "expense", amount: 999, date: "2026-08-04", planned: true }),
        tx({ id: "sep", type: "expense", amount: 50, date: "2026-09-01" }),
      ],
      [],
      ["2026-08", "2026-09"],
    );
    assert.deepEqual(rows, [
      { month: "2026-08", income: 1000, expense: 400, net: 600 },
      { month: "2026-09", income: 0, expense: 50, net: -50 },
    ]);
  });
});

describe("period net worth", () => {
  it("reverses posted cash flow to rebuild daily net worth", () => {
    const cash = {
      id: "cash",
      name: "Cash",
      nameZh: "現金",
      type: "cash" as const,
      currency: "HKD" as const,
      balance: 12000,
      includeInNetWorth: true,
      group: "cash" as const,
    };
    const rows = periodNetWorthPoints(
      [cash],
      [
        tx({ id: "in", type: "income", amount: 5000, date: "2026-09-02", accountId: "cash" }),
        tx({ id: "out", type: "expense", amount: 2000, date: "2026-09-03", accountId: "cash" }),
      ],
      [],
      "2026-09-01",
      "2026-09-03",
    );
    assert.equal(rows.length, 4);
    assert.equal(rows[0].date, "2026-08-31");
    assert.equal(rows[0].net, 9000);
    assert.equal(rows[0].flow, 0);
    assert.equal(rows[1].date, "2026-09-01");
    assert.equal(rows[1].net, 9000);
    assert.equal(rows[1].flow, 0);
    assert.equal(rows[2].net, 14000);
    assert.equal(rows[2].flow, 5000);
    assert.equal(rows[3].net, 12000);
    assert.equal(rows[3].flow, -2000);
  });

  it("counts the first month's income, expenses and transfers in the yearly flow", () => {
    const cash = {
      id: "cash",
      name: "Cash",
      nameZh: "現金",
      type: "cash" as const,
      currency: "HKD" as const,
      balance: 11000,
      includeInNetWorth: true,
      group: "cash" as const,
    };
    const save = {
      id: "save",
      name: "Save",
      nameZh: "儲蓄",
      type: "savings" as const,
      currency: "HKD" as const,
      balance: 1000,
      includeInNetWorth: true,
      group: "cash" as const,
    };
    const rows = periodNetWorthPoints(
      [cash, save],
      [
        tx({ id: "in", type: "income", amount: 5000, date: "2026-01-15", accountId: "cash" }),
        tx({ id: "move", type: "transfer", amount: 1000, date: "2026-01-20", accountId: "cash", toAccountId: "save" }),
        tx({ id: "out", type: "expense", amount: 2000, date: "2026-09-03", accountId: "cash" }),
        tx({ id: "plan", type: "income", amount: 9999, date: "2026-02-01", accountId: "cash", planned: true }),
      ],
      [],
      "2026-01-01",
      "2026-09-03",
    );
    const opening = rows[0];
    const january = rows.find((r) => r.date === "2026-01-31");
    const september = rows.at(-1);
    assert.equal(opening.date, "2025-12-31");
    assert.equal(opening.net, 9000);
    assert.equal(january?.net, 14000);
    assert.equal(january?.flow, 5000);
    assert.equal(september?.date, "2026-09-03");
    assert.equal(september?.net, 12000);
    assert.equal(september?.flow, -2000);
    assert.equal((september?.net ?? 0) - opening.net, 3000);
  });

  it("counts a new bank account even when it was left out, and a deposit that is not already in that balance", () => {
    const bank = {
      id: "new-bank",
      name: "New bank",
      nameZh: "新銀行",
      type: "current" as const,
      currency: "HKD" as const,
      balance: 80_000,
      includeInNetWorth: false,
      group: "cash" as const,
    };
    const deposit = {
      id: "td",
      bank: "渣打",
      amount: 50_000,
      currency: "HKD" as const,
      rate: 3,
      startDate: "2026-10-01",
      endDate: "2027-10-01",
      interest: 0,
      accountId: "",
    } satisfies TimeSaving;
    const covered = { ...deposit, id: "inside", amount: 80_000, accountId: "new-bank" };
    assert.equal(netWorthNow([bank], [], [deposit], "2026-10-23").net, 130_000);
    assert.equal(netWorthNow([bank], [], [covered], "2026-10-23").net, 80_000);
  });
});

describe("sustainable monthly", () => {
  it("finds a withdrawal that lasts to death age", () => {
    const inputs = {
      currentAge: 60,
      retireAge: 60,
      deathAge: 70,
      monthlyIncomeNow: 0,
      monthlySpendNow: 0,
      targetMonthly: 10_000,
      preReturn: 0,
      postReturn: 0,
      inflation: 0,
      travelInRetirement: 0,
    };
    const ctx = {
      investableNow: 120_000,
      mortgageMonthly: 0,
      mortgagePayoffAge: 60,
      housingAfterPayoff: 0,
      oneOffs: [] as { id: string; label: string; labelZh: string; amount: number; age: number }[],
    };
    const sustain = sustainableMonthly(inputs, ctx);
    assert.ok(sustain > 900 && sustain < 1100, String(sustain));
    const trial = runRetirement({ ...inputs, targetMonthly: sustain }, ctx);
    assert.equal(trial.depletes, false);
    const last = trial.series[trial.series.length - 1]?.corpus ?? 0;
    assert.ok(last >= 0);
  });
});

describe("monthKey", () => {
  it("uses the local calendar month, not the UTC date", () => {
    const d = new Date();
    const local = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    assert.equal(monthKey(), local);
    assert.equal(monthKey(todayISO()), local);
    assert.equal(monthKey("2026-10-01"), "2026-10");
  });
});

describe("settled regulars", () => {
  it("treats a posted transaction this month as already paid", () => {
    const salary = rec({ id: "r-pay", type: "income", amount: 72000, chargedDay: 28 });
    const posted = tx({ id: "t1", type: "income", amount: 72000, date: "2026-10-01", accountId: "cash", recurringId: "r-pay" });
    assert.equal(regularSettledInMonth(salary, [posted], "2026-10", "2026-10-28"), true);
    assert.equal(regularSettledInMonth(salary, [{ ...posted, planned: true }], "2026-10", "2026-10-28"), false);
    assert.equal(regularSettledInMonth(salary, [tx({ id: "t2", type: "income", amount: 72000, date: "2026-09-28", recurringId: "r-pay" })], "2026-10", "2026-10-28"), false);
    assert.equal(
      regularSettledInMonth(salary, [tx({ id: "t3", type: "income", amount: 72000, date: "2026-10-31", accountId: "cash" })], "2026-10", "2026-10-28"),
      true,
    );
    const mid = rec({ id: "r-mid", type: "expense", amount: 100, chargedDay: 15, accountId: "cash" });
    assert.equal(regularSettledInMonth(mid, [tx({ id: "t4", type: "expense", amount: 100, date: "2026-10-31", accountId: "cash" })], "2026-10", "2026-10-15"), false);
  });

  it("counts a regular once, and skips it after it is paid", () => {
    const rent = rec({ id: "r-rent", type: "expense", amount: 8000, chargedDay: 5, accountId: "cash" });
    const planned = tx({ id: "p", type: "expense", amount: 8000, date: "2026-10-05", accountId: "cash", recurringId: "r-rent", planned: true });
    assert.equal(committedOutflows([rent], [], [planned], [], "2026-10-01", 14), 8000);
    const paid = { ...planned, planned: false };
    assert.equal(committedOutflows([rent], [], [paid], [], "2026-10-01", 14), 0);
  });
});
