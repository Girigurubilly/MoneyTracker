import type { AdhocBudget, Budget, BudgetTargetMode, Category, Recurring, Transaction, FxRate } from "../types.ts";
import { MONTH_TOTAL_BUDGET_ID } from "../types.ts";
import { isHousingCategory } from "../categories.ts";
import { cashflowSide, inMonth, isSpendLike } from "./ledger.ts";
import { toHkd } from "./fx.ts";

export function spentInMonth(
  txs: Transaction[],
  month: string,
  rates: FxRate[],
  opts?: { categoryId?: string; theme?: Category["theme"]; categories?: Category[] },
): number {
  const themeIds = new Set(
    opts?.theme && opts.categories
      ? opts.categories.filter((c) => c.theme === opts.theme && c.kind === "expense").map((c) => c.id)
      : [],
  );
  const catIds = opts?.categoryId ? categoryWithDescendants(opts.categoryId, opts.categories ?? []) : null;
  let sum = 0;
  for (const tx of txs) {
    if (cashflowSide(tx) !== "expense") continue;
    if (!inMonth(tx.date, month)) continue;
    if (catIds && (!tx.categoryId || !catIds.has(tx.categoryId))) continue;
    if (opts?.theme && tx.categoryId && !themeIds.has(tx.categoryId)) continue;
    sum += Math.abs(toHkd(tx.amount, tx.currency, rates, tx.fxToHkd));
  }
  return sum;
}

/** A category budget tracks its own spend plus every sub-category under it (same roll-up as the category picker rings). */
export function categoryWithDescendants(categoryId: string, categories: Category[]): Set<string> {
  const ids = new Set([categoryId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const c of categories) {
      if (c.parentId && c.parentId !== c.id && ids.has(c.parentId) && !ids.has(c.id)) {
        ids.add(c.id);
        grew = true;
      }
    }
  }
  return ids;
}

export function monthFlow(
  txs: Transaction[],
  month: string,
  rates: FxRate[],
): { income: number; expense: number; net: number } {
  let income = 0;
  let expense = 0;
  for (const tx of txs) {
    if (!inMonth(tx.date, month)) continue;
    const side = cashflowSide(tx);
    const hkd = Math.abs(toHkd(tx.amount, tx.currency, rates, tx.fxToHkd));
    if (side === "income") income += hkd;
    if (side === "expense") expense += hkd;
  }
  return { income, expense, net: income - expense };
}

export function chargedDayOf(r: Recurring): number {
  if (r.chargedDay && r.chargedDay >= 1 && r.chargedDay <= 31) return Math.round(r.chargedDay);
  const d = Number(r.nextDate.slice(8, 10));
  return Number.isFinite(d) && d >= 1 ? Math.min(31, d) : 1;
}

export function isExpenseRegular(r: Recurring): boolean {
  return r.type === "expense" || (r.type === "transfer" && Boolean(r.countsAsExpense));
}

export function monthlyExpenseRegulars(recurring: Recurring[]): Recurring[] {
  return recurring.filter((r) => isExpenseRegular(r) && r.frequency === "monthly");
}

export function monthlyIncomeRegulars(recurring: Recurring[]): Recurring[] {
  return recurring.filter((r) => r.type === "income" && r.frequency === "monthly");
}

/**
 * How many times a regular falls in a calendar month.
 * Monthly items count once in every month. Yearly / quarterly follow the month of
 * `nextDate`; weekly counts each matching weekday.
 */
export function regularOccurrenceCount(r: Recurring, year: number, month0: number): number {
  if (r.frequency === "monthly") return 1;
  if (!r.nextDate) return 0;
  const anchorY = Number(r.nextDate.slice(0, 4));
  const anchorM = Number(r.nextDate.slice(5, 7));
  const anchorD = Number(r.nextDate.slice(8, 10));
  if (!anchorY || !anchorM) return 0;
  if (r.frequency === "yearly") return anchorM - 1 === month0 ? 1 : 0;
  if (r.frequency === "quarterly") {
    const delta = (year - anchorY) * 12 + (month0 + 1 - anchorM);
    return ((delta % 3) + 3) % 3 === 0 ? 1 : 0;
  }
  if (r.frequency === "weekly") {
    const weekday = new Date(anchorY, anchorM - 1, anchorD || 1).getDay();
    const last = daysInMonth(`${year}-${String(month0 + 1).padStart(2, "0")}`);
    let count = 0;
    for (let d = 1; d <= last; d++) {
      if (new Date(year, month0, d).getDay() === weekday) count++;
    }
    return count;
  }
  return 0;
}

/** Income-only wrapper used by the yearly projection other-income path. */
export function incomeRegularOccurrenceCount(r: Recurring, year: number, month0: number): number {
  if (r.type !== "income") return 0;
  return regularOccurrenceCount(r, year, month0);
}

/** Charged dates for this regular that fall in `month` (`YYYY-MM`). */
export function regularDueDatesInMonth(r: Recurring, month: string): string[] {
  const [y, m] = month.split("-").map(Number);
  if (!y || !m) return [];
  if (!regularOccurrenceCount(r, y, m - 1)) return [];
  if (r.frequency === "weekly" && r.nextDate) {
    const weekday = new Date(
      Number(r.nextDate.slice(0, 4)),
      Number(r.nextDate.slice(5, 7)) - 1,
      Number(r.nextDate.slice(8, 10)) || 1,
    ).getDay();
    const last = daysInMonth(month);
    const dates: string[] = [];
    for (let d = 1; d <= last; d++) {
      if (new Date(y, m - 1, d).getDay() === weekday) dates.push(chargedIso(month, d));
    }
    return dates;
  }
  return [chargedIso(month, chargedDayOf(r))];
}

/** Next charged date on or after `today`, using `anchorMonth0` (0–11) for quarterly/yearly. */
export function nextRegularDate(
  frequency: Recurring["frequency"],
  chargedDay: number,
  anchorMonth0: number,
  today: string,
): string {
  const year = Number(today.slice(0, 4));
  const month0 = Number(today.slice(5, 7)) - 1;
  if (frequency === "monthly") {
    const iso = chargedIso(today.slice(0, 7), chargedDay);
    if (iso >= today) return iso;
    return chargedIso(shiftMonth(today.slice(0, 7), 1), chargedDay);
  }
  if (frequency === "yearly") {
    const mm = String(anchorMonth0 + 1).padStart(2, "0");
    const iso = chargedIso(`${year}-${mm}`, chargedDay);
    if (iso >= today) return iso;
    return chargedIso(`${year + 1}-${mm}`, chargedDay);
  }
  if (frequency === "quarterly") {
    for (let i = 0; i < 9; i++) {
      const dt = new Date(year, month0 + i, 1);
      const y = dt.getFullYear();
      const m0 = dt.getMonth();
      if ((((m0 - anchorMonth0) % 3) + 3) % 3 !== 0) continue;
      const iso = chargedIso(`${y}-${String(m0 + 1).padStart(2, "0")}`, chargedDay);
      if (iso >= today) return iso;
    }
  }
  return chargedIso(today.slice(0, 7), chargedDay);
}

/** Face amount spread over a typical month (yearly ÷ 12, quarterly ÷ 3). */
export function monthlyEquivalentHkd(r: Recurring, rates: FxRate[]): number {
  const hkd = hkdOfRegular(r, rates);
  if (r.frequency === "yearly") return hkd / 12;
  if (r.frequency === "quarterly") return hkd / 3;
  if (r.frequency === "weekly") return (hkd * 52) / 12;
  return hkd;
}

/** Signed income − expense of regulars that fall in `month` (not a monthly-equivalent). */
export function regularsNetInMonth(recurring: Recurring[], rates: FxRate[], month: string): number {
  const [y, m] = month.split("-").map(Number);
  if (!y || !m) return 0;
  let sum = 0;
  for (const r of recurring) {
    if (r.type === "miles") continue;
    const times = regularOccurrenceCount(r, y, m - 1);
    if (!times) continue;
    const hkd = hkdOfRegular(r, rates) * times;
    if (r.type === "income") sum += hkd;
    else if (isExpenseRegular(r)) sum -= hkd;
  }
  return sum;
}

export function regularChargedBy(r: Recurring, asOfIso: string): boolean {
  const day = Number(asOfIso.slice(8, 10));
  if (!Number.isFinite(day) || day <= 0) return false;
  return chargedDayOf(r) <= day;
}

/** A regular already has a posted transaction for this occurrence, so the schedule should not list it again. */
export function regularSettledInMonth(r: Recurring, txs: Transaction[], month: string, iso: string): boolean {
  const monthly = r.frequency === "monthly";
  return txs.some((t) => {
    if (t.planned || t.type === "miles") return false;
    if (monthly) {
      if (!t.date.startsWith(month)) return false;
      if (t.recurringId === r.id) return true;
    } else if (t.date !== iso) {
      return false;
    } else if (t.recurringId === r.id) {
      return true;
    }
    if (t.type !== r.type || t.accountId !== r.accountId || Math.abs(t.amount - r.amount) >= 0.01) return false;
    if (t.date === iso) return true;
    // A charge set near month-end is stored as that day, but the bank often posts on the 29th–31st.
    const due = chargedDayOf(r);
    const postedDay = Number(t.date.slice(8, 10));
    return monthly && due >= 28 && postedDay >= due && postedDay <= 31;
  });
}

function plusDays(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

function shiftMonth(ym: string, dir: number): string {
  const [y, m] = ym.split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1 + dir, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
}

/** Expense still ahead in the next `days` days. A regular and its planned copy are counted once. Paid items are left out. */
export function committedOutflows(
  recurring: Recurring[],
  adhoc: AdhocBudget[],
  txs: Transaction[],
  rates: FxRate[],
  today: string,
  days = 14,
): number {
  const until = plusDays(today, days);
  const month = today.slice(0, 7);
  let sum = 0;
  for (const r of recurring) {
    const spend = isExpenseRegular(r) || (r.type === "transfer" && Boolean(r.countsAsExpense));
    if (!spend) continue;
    const dates =
      r.frequency === "monthly"
        ? [chargedIso(month, chargedDayOf(r)), chargedIso(shiftMonth(month, 1), chargedDayOf(r))]
        : [...regularDueDatesInMonth(r, month), ...regularDueDatesInMonth(r, shiftMonth(month, 1)), r.nextDate].filter(
            (iso, i, all) => Boolean(iso) && all.indexOf(iso) === i,
          );
    for (const iso of dates) {
      if (iso <= today || iso > until) continue;
      if (regularSettledInMonth(r, txs, iso.slice(0, 7), iso)) continue;
      sum += hkdOfRegular(r, rates);
    }
  }
  for (const a of adhoc) {
    if (a.paidOn) continue;
    if (a.date <= today || a.date > until) continue;
    const posted = txs.some(
      (t) =>
        !t.planned &&
        t.adhoc &&
        Math.abs(t.amount - a.amount) < 0.01 &&
        (t.payee === a.label || t.payeeZh === a.labelZh) &&
        t.date.startsWith(a.date.slice(0, 7)),
    );
    if (posted) continue;
    sum += Math.abs(toHkd(a.amount, a.currency, rates));
  }
  for (const tx of txs) {
    if (!tx.planned || tx.recurringId) continue;
    if (tx.date <= today || tx.date > until) continue;
    const spend = tx.type === "expense" || (tx.type === "transfer" && Boolean(tx.countsAsExpense));
    if (!spend) continue;
    if (tx.adhoc && adhoc.some((a) => !a.paidOn && a.date === tx.date && Math.abs(a.amount - tx.amount) < 0.01)) continue;
    sum += Math.abs(toHkd(tx.amount, tx.currency, rates, tx.fxToHkd));
  }
  return sum;
}

function expenseRegularsDueOn(recurring: Recurring[], asOfIso: string): Recurring[] {
  const month = asOfIso.slice(0, 7);
  const [y, m] = month.split("-").map(Number);
  if (!y || !m) return [];
  return recurring.filter((r) => isExpenseRegular(r) && regularOccurrenceCount(r, y, m - 1) > 0);
}

export function reservedRegulars(recurring: Recurring[], rates: FxRate[], asOfIso: string): number {
  let sum = 0;
  for (const r of expenseRegularsDueOn(recurring, asOfIso)) {
    if (regularChargedBy(r, asOfIso)) continue;
    sum += Math.abs(toHkd(r.amount, r.currency, rates));
  }
  return sum;
}

export function realizedRegulars(recurring: Recurring[], rates: FxRate[], asOfIso: string): number {
  let sum = 0;
  for (const r of expenseRegularsDueOn(recurring, asOfIso)) {
    if (!regularChargedBy(r, asOfIso)) continue;
    sum += Math.abs(toHkd(r.amount, r.currency, rates));
  }
  return sum;
}

export function totalExpenseRegulars(recurring: Recurring[], rates: FxRate[]): number {
  return monthlyExpenseRegulars(recurring).reduce((s, r) => s + hkdOfRegular(r, rates), 0);
}

/** Net HKD for monthly regulars shown on the budget list (income +, expense −). Pure transfers are omitted. */
export function monthlyRegularsNetHkd(recurring: Recurring[], rates: FxRate[]): number {
  let sum = 0;
  for (const r of recurring) {
    if (r.frequency !== "monthly" || r.type === "miles") continue;
    const hkd = hkdOfRegular(r, rates);
    if (r.type === "income") sum += hkd;
    else if (isExpenseRegular(r)) sum -= hkd;
  }
  return sum;
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(y, m, 0).getDate();
}

export function monthEndIso(month: string): string {
  return `${month}-${String(daysInMonth(month)).padStart(2, "0")}`;
}

export function chargedIso(month: string, day: number): string {
  const last = daysInMonth(month);
  const d = Math.min(Math.max(1, day), last);
  return `${month}-${String(d).padStart(2, "0")}`;
}

export function spentAdhocInMonth(txs: Transaction[], month: string, rates: FxRate[]): number {
  let sum = 0;
  for (const tx of txs) {
    if (!tx.adhoc) continue;
    if (cashflowSide(tx) !== "expense") continue;
    if (!inMonth(tx.date, month)) continue;
    sum += Math.abs(toHkd(tx.amount, tx.currency, rates, tx.fxToHkd));
  }
  return sum;
}

export function plannedAdhocSpend(txs: Transaction[], month: string, rates: FxRate[]): number {
  let sum = 0;
  for (const tx of txs) {
    if (!tx.planned || !isSpendLike(tx)) continue;
    if (tx.recurringId) continue;
    if (!inMonth(tx.date, month)) continue;
    sum += Math.abs(toHkd(tx.amount, tx.currency, rates, tx.fxToHkd));
  }
  return sum;
}

export function adhocForMonth(rows: AdhocBudget[], month: string): AdhocBudget[] {
  return rows.filter((a) => a.month === month || a.date.startsWith(month));
}

export function adhocChargedBy(a: AdhocBudget, asOfIso: string): boolean {
  if (a.paidOn) return a.paidOn <= asOfIso;
  return a.date <= asOfIso;
}

export function adhocTotal(rows: AdhocBudget[], month: string, rates: FxRate[]): number {
  let sum = 0;
  for (const a of adhocForMonth(rows, month)) {
    sum += Math.abs(toHkd(a.amount, a.currency, rates));
  }
  return sum;
}

export function reservedAdhoc(rows: AdhocBudget[], month: string, rates: FxRate[], asOfIso: string, txs: Transaction[] = []): number {
  let sum = 0;
  for (const a of adhocForMonth(rows, month)) {
    if (adhocChargedBy(a, asOfIso)) continue;
    if (adhocSettled(a, txs, month)) continue;
    sum += Math.abs(toHkd(a.amount, a.currency, rates));
  }
  return sum;
}

export function realizedAdhoc(rows: AdhocBudget[], month: string, rates: FxRate[], asOfIso: string): number {
  let sum = 0;
  for (const a of adhocForMonth(rows, month)) {
    if (a.paidOn) continue;
    if (!adhocChargedBy(a, asOfIso)) continue;
    sum += Math.abs(toHkd(a.amount, a.currency, rates));
  }
  return sum;
}

/** A one-off is already realized when it is marked paid, or its paired expense is posted. */
export function adhocSettled(a: AdhocBudget, txs: Transaction[], month: string): boolean {
  if (a.paidOn) return true;
  if (txs.some((t) => !t.planned && (t.id === a.txId || t.adhocId === a.id))) return true;
  return txs.some(
    (t) =>
      !t.planned &&
      t.adhoc &&
      t.date.startsWith(month) &&
      Math.abs(t.amount - a.amount) < 0.01 &&
      (t.payee === a.label || t.payeeZh === a.labelZh),
  );
}

/** Posted vs still-open scheduled spend for this month (regulars + one-offs). */
export function scheduledBudgetSplit(
  recurring: Recurring[],
  adhoc: AdhocBudget[],
  txs: Transaction[],
  month: string,
  rates: FxRate[],
): { realized: number; open: number } {
  let realized = 0;
  let open = 0;
  for (const r of monthlyExpenseRegulars(recurring)) {
    const iso = chargedIso(month, chargedDayOf(r));
    const hkd = hkdOfRegular(r, rates);
    if (regularSettledInMonth(r, txs, month, iso)) realized += hkd;
    else open += hkd;
  }
  for (const a of adhocForMonth(adhoc, month)) {
    const hkd = Math.abs(toHkd(a.amount, a.currency, rates));
    if (adhocSettled(a, txs, month)) realized += hkd;
    else open += hkd;
  }
  return { realized, open };
}

/** 已實現非定期 = 本月已花費 − 已實現每月定期 − 本月臨時 */
export function realizedNonRegularSpend(spent: number, realizedRegularsAmt: number, adhocAmt: number): number {
  return Math.max(0, spent - realizedRegularsAmt - adhocAmt);
}

export function asOfForMonth(month: string, today: string): string {
  const tm = today.slice(0, 7);
  if (month < tm) return monthEndIso(month);
  if (month > tm) return `${month}-01`;
  return today;
}

/** MoneyProExtend liveMonthly: nonRegSoFar / day */
export function avgDailyNonRegular(nonRegSoFar: number, asOfIso: string): number {
  const day = Number(asOfIso.slice(8, 10));
  if (!Number.isFinite(day) || day <= 0) return 0;
  return nonRegSoFar / day;
}

/** Remaining-days projection after today: dailyNonReg × (dim − day). Last day = 0. */
export function projectedNonRegularRemain(nonRegSoFar: number, asOfIso: string): number {
  const day = Number(asOfIso.slice(8, 10));
  const last = daysInMonth(asOfIso.slice(0, 7));
  if (!Number.isFinite(day) || day <= 0) return 0;
  const remainingDays = Math.max(0, last - day);
  if (remainingDays === 0) return 0;
  return avgDailyNonRegular(nonRegSoFar, asOfIso) * remainingDays;
}

/** PROJECTED NON-REGULAR (FULL MONTH) = dailyNonReg × days in month */
export function projectedNonRegularFull(nonRegSoFar: number, asOfIso: string): number {
  const last = daysInMonth(asOfIso.slice(0, 7));
  return avgDailyNonRegular(nonRegSoFar, asOfIso) * last;
}

/** @deprecated remaining-days only; prefer projectedNonRegularFull / Remain */
export function projectedNonRegular(spent: number, realized: number, asOfIso: string): number {
  return projectedNonRegularRemain(Math.max(0, spent - realized), asOfIso);
}

export function upcomingExpenseRegulars(recurring: Recurring[], asOfIso: string): Recurring[] {
  return monthlyExpenseRegulars(recurring)
    .filter((r) => !regularChargedBy(r, asOfIso))
    .sort((a, b) => chargedDayOf(a) - chargedDayOf(b) || a.label.localeCompare(b.label));
}

/** Match this month's spend-like txs to monthly expense regulars without double-counting. */
export function coverRegulars(
  regulars: Recurring[],
  txs: Transaction[],
  opts?: { matchCategory?: boolean },
): { covered: { regular: Recurring; txs: Transaction[] }[]; uncovered: Recurring[] } {
  const matchCategory = opts?.matchCategory !== false;
  const used = new Set<string>();
  const covered: { regular: Recurring; txs: Transaction[] }[] = [];
  const uncovered: Recurring[] = [];
  for (const r of regulars) {
    const byId = txs.filter((tx) => tx.recurringId === r.id && !used.has(tx.id));
    if (byId.length) {
      for (const tx of byId) used.add(tx.id);
      covered.push({ regular: r, txs: byId });
      continue;
    }
    if (matchCategory && r.categoryId) {
      const hit = txs.find((tx) => !used.has(tx.id) && tx.categoryId === r.categoryId);
      if (hit) {
        used.add(hit.id);
        covered.push({ regular: r, txs: [hit] });
        continue;
      }
    }
    uncovered.push(r);
  }
  return { covered, uncovered };
}

export function coverExpenseRegulars(
  recurring: Recurring[],
  txs: Transaction[],
  month: string,
): { covered: { regular: Recurring; txs: Transaction[] }[]; uncovered: Recurring[] } {
  return coverRegulars(
    monthlyExpenseRegulars(recurring),
    txs.filter((tx) => inMonth(tx.date, month) && isSpendLike(tx)),
  );
}

export function forecastTone(ratio: number): "income" | "watch" | "expense" {
  if (!Number.isFinite(ratio) || ratio < 0.96) return "income";
  if (ratio <= 1) return "watch";
  return "expense";
}

export function livingEssentials(recurring: Recurring[]): number {
  return monthlyExpenseRegulars(recurring)
    .filter((r) => r.living)
    .reduce((s, r) => s + r.amount, 0);
}

export function inferLivingRegular(r: Recurring, categories: Category[]): boolean {
  if (r.living) return true;
  const hay = `${r.label} ${r.labelZh} ${r.categoryId ?? ""}`;
  if (/按揭|mortgage|管理費|management fee|差餉|地租|rates|水電|utility|家居保險|住宅/i.test(hay)) {
    return true;
  }
  const cat = categories.find((c) => c.id === r.categoryId);
  return Boolean(cat && isHousingCategory(cat, categories));
}

export function hkdOfRegular(r: Recurring, rates: FxRate[]): number {
  return Math.abs(toHkd(r.amount, r.currency, rates));
}

/**
 * Cash-flow forecast for one month.
 * Income = realized + still-scheduled income in that month.
 * Expense (current month) = realized + uncharged monthly regulars + uncharged 本月臨時.
 * Expense (future) = monthly expense regulars + ad-hoc holds dated in that month.
 * Past = realized only.
 */
export function monthCashflowForecast(
  txs: Transaction[],
  recurring: Recurring[],
  adhoc: AdhocBudget[],
  month: string,
  rates: FxRate[],
  today: string,
): { income: number; expense: number; net: number } {
  const posted = monthFlow(txs, month, rates);
  const current = month === today.slice(0, 7);
  const future = month > today.slice(0, 7);
  const asOf = asOfForMonth(month, today);

  const [year, monthNum] = month.split("-").map(Number);
  const month0 = (monthNum || 1) - 1;

  let schedIncome = 0;
  for (const r of recurring) {
    if (r.type !== "income") continue;
    const times = regularOccurrenceCount(r, year, month0);
    if (!times) continue;
    if (current && regularChargedBy(r, asOf)) continue;
    if (!current && !future) continue;
    schedIncome += hkdOfRegular(r, rates) * times;
  }

  let schedExpense = 0;
  if (current) {
    schedExpense = reservedRegulars(recurring, rates, asOf) + reservedAdhoc(adhoc, month, rates, asOf, txs);
  } else if (future) {
    for (const r of recurring) {
      if (!isExpenseRegular(r)) continue;
      const times = regularOccurrenceCount(r, year, month0);
      if (!times) continue;
      schedExpense += hkdOfRegular(r, rates) * times;
    }
    for (const a of adhocForMonth(adhoc, month)) {
      if (adhocSettled(a, txs, month)) continue;
      schedExpense += Math.abs(toHkd(a.amount, a.currency, rates));
    }
  }

  const income = posted.income + schedIncome;
  const expense = posted.expense + schedExpense;
  return { income, expense, net: income - expense };
}

/**
 * Cap card formulas (calendar day only — no txn matching):
 *   reserved (已預留) = monthly expense regulars + this-month ad-hoc still ahead, excluding ones already posted
 *   realized (已入帳) = regulars and unpaid ad-hoc whose day has arrived, plus ad-hoc expenses already posted
 *   avgDaily          = (spent − realized) / day of month
 *   dailyAllowed      = (cap − spent − reserved) / days after today
 *   projected (全月)  = (spent − realized) + avgDaily × remaining days
 *   headline          = spent + reserved + avgDaily × remaining days
 */
export function budgetActuals(
  budgets: Budget[],
  txs: Transaction[],
  month: string,
  rates: FxRate[],
  categories: Category[],
  recurring: Recurring[] = [],
  asOfIso?: string,
  adhocRows: AdhocBudget[] = [],
  mode: BudgetTargetMode = "all",
): (Budget & {
  spent: number;
  remaining: number;
  ratio: number;
  reserved: number;
  reservedAdhoc: number;
  realized: number;
  projected: number;
  projectedRemain: number;
  avgDaily: number;
  dailyAllowed: number;
  daysRemaining: number;
  nonRegular: number;
  adhoc: number;
  expected: number;
})[] {
  const asOf = asOfIso ?? monthEndIso(month);
  const reservedReg = reservedRegulars(recurring, rates, asOf);
  const reservedAAll = reservedAdhoc(adhocRows, month, rates, asOf, txs);
  const realizedA = realizedAdhoc(adhocRows, month, rates, asOf);
  const realizedR = realizedRegulars(recurring, rates, asOf);
  const realizedCalendar = realizedR + realizedA;
  const adhoc = adhocTotal(adhocRows, month, rates);
  const postedAdhoc = spentAdhocInMonth(txs, month, rates);
  const ignoreAdhoc = mode === "regular";
  return budgets.map((b) => {
    const unscoped = !b.categoryId && !b.theme;
    const isMonth = unscoped && b.id === MONTH_TOTAL_BUDGET_ID;
    const spent = unscoped
      ? isMonth
        ? spentInMonth(txs, month, rates)
        : 0
      : spentInMonth(txs, month, rates, {
          categoryId: b.categoryId,
          theme: b.theme,
          categories,
        });
    const reservedA = ignoreAdhoc ? 0 : reservedAAll;
    const spentForTarget = isMonth && ignoreAdhoc ? Math.max(0, spent - realizedA - postedAdhoc) : spent;
    const hold = isMonth ? reservedReg + reservedA : 0;
    const realized = isMonth ? realizedCalendar + postedAdhoc : 0;
    const paceBase = isMonth ? Math.max(0, spent - realized) : 0;
    const avgDaily = isMonth ? avgDailyNonRegular(paceBase, asOf) : 0;
    const projectedRemain = isMonth ? projectedNonRegularRemain(paceBase, asOf) : 0;
    const projected = isMonth ? paceBase + projectedRemain : 0;
    const expected = isMonth ? spentForTarget + hold + projectedRemain : spent;
    const remaining = isMonth ? b.monthly - spentForTarget - hold : b.monthly - spent;
    const allowed = isMonth ? dailySpendable(remaining, asOf) : { daysLeft: 0, daily: 0 };
    return {
      ...b,
      spent,
      reserved: isMonth ? reservedReg : 0,
      reservedAdhoc: isMonth ? reservedAAll : 0,
      adhoc: isMonth ? adhoc : 0,
      realized: realized,
      nonRegular: paceBase,
      avgDaily,
      projected,
      projectedRemain,
      dailyAllowed: allowed.daily,
      daysRemaining: allowed.daysLeft,
      remaining,
      expected,
      ratio: b.monthly > 0 ? expected / b.monthly : 0,
    };
  });
}

export function dailySpendable(remainingAmt: number, isoDate: string): { daysLeft: number; daily: number } {
  const last = daysInMonth(isoDate.slice(0, 7));
  const day = Number(isoDate.slice(8, 10));
  const daysLeft = Math.max(0, last - day);
  if (daysLeft === 0) return { daysLeft: 0, daily: remainingAmt };
  return { daysLeft, daily: remainingAmt / daysLeft };
}

export function essentialCommitments(recurring: Recurring[], budgets: Budget[], categories: Category[]): number {
  const rec = recurring.filter((r) => r.essential && isExpenseRegular(r)).reduce((s, r) => s + r.amount, 0);
  const catEssential = new Set(categories.filter((c) => c.essential).map((c) => c.id));
  const bud = budgets
    .filter((b) => b.categoryId && catEssential.has(b.categoryId))
    .reduce((s, b) => s + b.monthly, 0);
  return Math.max(rec, bud);
}
