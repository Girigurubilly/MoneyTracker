import type { AdhocBudget, BudgetTargetMode, FxRate, Recurring, Transaction } from "../types.ts";
import { pickName } from "../i18n.ts";
import { toHkd } from "./fx.ts";
import {
  adhocChargedBy,
  adhocForMonth,
  adhocSettled,
  chargedDayOf,
  chargedIso,
  hkdOfRegular,
  isExpenseRegular,
  monthlyExpenseRegulars,
  monthlyIncomeRegulars,
  regularChargedBy,
  regularSettledInMonth,
} from "./budget.ts";

function n(v: number): string {
  return (Math.round(v * 100) / 100).toFixed(2);
}

function nameOf(locale: "en" | "zh-HK", en: string, zh?: string): string {
  return pickName(locale, en, zh || en).replace(/\|/g, "/");
}

/** Line-by-line dump of the Budget left-to-spend math, so a pasted copy can be checked. */
export function renderBudgetExtract(opts: {
  asOf: string;
  month: string;
  cap: number;
  posted: number;
  mode: BudgetTargetMode;
  locale: "en" | "zh-HK";
  recurring: Recurring[];
  adhoc: AdhocBudget[];
  txs: Transaction[];
  rates: FxRate[];
}): string {
  const { asOf, month, cap, posted, mode, locale, recurring, adhoc, txs, rates } = opts;
  const monthly = monthlyExpenseRegulars(recurring);
  const regLines: string[] = [];
  let reservedReg = 0;
  let realizedByDay = 0;
  let postedReg = 0;
  let doubleCount = 0;
  const doubleLines: string[] = [];
  for (const r of [...monthly].sort((a, b) => chargedDayOf(a) - chargedDayOf(b) || a.label.localeCompare(b.label))) {
    const day = chargedDayOf(r);
    const iso = chargedIso(month, day);
    const hkd = hkdOfRegular(r, rates);
    const dayReached = regularChargedBy(r, asOf);
    const postedRow = regularSettledInMonth(r, txs, month, iso);
    const inReserved = !dayReached;
    if (inReserved) reservedReg += hkd;
    if (dayReached) realizedByDay += hkd;
    if (postedRow) postedReg += hkd;
    if (postedRow && inReserved) {
      doubleCount += hkd;
      doubleLines.push(`- ${nameOf(locale, r.label, r.labelZh)} | day ${day} | ${n(hkd)}`);
    }
    regLines.push(
      `| ${nameOf(locale, r.label, r.labelZh)} | ${day} | ${r.currency} | ${n(r.amount)} | ${n(hkd)} | ${dayReached ? "yes" : "no"} | ${postedRow ? "yes" : "no"} | ${inReserved ? "yes" : "no"} |`,
    );
  }

  const otherLines: string[] = [];
  for (const r of recurring) {
    if (r.type === "miles" || r.frequency === "monthly") continue;
    if (!isExpenseRegular(r)) continue;
    otherLines.push(`- ${nameOf(locale, r.label, r.labelZh)} | ${r.frequency} | ${r.currency} ${n(r.amount)} | hkd ${n(hkdOfRegular(r, rates))} | not in the monthly reserve`);
  }

  const income = monthlyIncomeRegulars(recurring).reduce((s, r) => s + hkdOfRegular(r, rates), 0);

  const oneLines: string[] = [];
  let adhocAll = 0;
  let reservedAdhoc = 0;
  let settledAdhoc = 0;
  for (const a of adhocForMonth(adhoc, month).sort((x, y) => x.date.localeCompare(y.date) || x.label.localeCompare(y.label))) {
    const hkd = Math.abs(toHkd(a.amount, a.currency, rates));
    const settled = adhocSettled(a, txs, month);
    const dateReached = adhocChargedBy(a, asOf);
    const inReserved = !dateReached && !settled;
    adhocAll += hkd;
    if (inReserved) reservedAdhoc += hkd;
    if (settled) settledAdhoc += hkd;
    oneLines.push(
      `| ${nameOf(locale, a.label, a.labelZh)} | ${a.date} | ${a.currency} | ${n(a.amount)} | ${n(hkd)} | ${settled ? "yes" : "no"} | ${dateReached ? "yes" : "no"} | ${inReserved ? "yes" : "no"} |`,
    );
  }

  const reserved = mode === "regular" ? reservedReg : reservedReg + reservedAdhoc;
  const left = cap - posted - reserved;
  const lines = [
    "Budget figures",
    `As of: ${asOf}`,
    `Month: ${month}`,
    `Target: ${mode === "regular" ? "all except one-offs" : "all spending"}`,
    "",
    `Cap: ${n(cap)}`,
    `Posted spend: ${n(posted)}`,
    `Reserved regulars (charge day still ahead): ${n(reservedReg)}`,
    `Reserved one-offs (date still ahead, and not posted): ${n(mode === "regular" ? 0 : reservedAdhoc)}`,
    `Reserved together: ${n(reserved)}`,
    `Left to spend: ${n(cap)} - ${n(posted)} - ${n(reserved)} = ${n(left)}`,
    "",
    `Regulars whose charge day has arrived: ${n(realizedByDay)}`,
    `Regulars already posted: ${n(postedReg)}`,
    `One-offs total: ${n(adhocAll)}`,
    `One-offs already posted: ${n(settledAdhoc)}`,
    `Monthly income regulars (not taken off left to spend): ${n(income)}`,
    `Counted twice (posted, but charge day still ahead, so still reserved): ${n(doubleCount)}`,
    ...doubleLines,
    "",
    "Monthly expense regulars",
    "| Name | Day | Currency | Amount | HKD | Day arrived | Posted | In reserved |",
    "|---|---:|---|---:|---:|---|---|---|",
    ...regLines,
    "",
    "One-offs this month",
    "| Name | Date | Currency | Amount | HKD | Posted | Date arrived | In reserved |",
    "|---|---|---|---:|---:|---|---|---|",
    ...oneLines,
  ];
  if (otherLines.length) {
    lines.push("", "Other regulars (not part of the monthly reserve)", ...otherLines);
  }
  return lines.join("\n");
}
