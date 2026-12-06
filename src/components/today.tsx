import { ArrowUpRight, ChevronLeft, ChevronRight, ChevronDown, ClipboardPaste, MapPinned, Plus, Search } from "lucide-react";
import { Hairline, InfoButton, ProgressRing, TransactionRow } from "@/components/shared";
import { AmountWithHkd } from "@/components/currency-field";
import { dateRangeLabel, longDate, mdLabel, money, monthGrid, monthTitle, shiftMonth, todayISO, weekdayLabels } from "@/lib/format";
import { pickName } from "@/lib/i18n";
import { Link } from "@tanstack/react-router";
import { activityDates, plannedIso, monthStats } from "@/lib/derived";
import { MONTH_TOTAL_BUDGET_ID } from "@/lib/types";
import { chargedIso, regularDueDatesInMonth, regularSettledInMonth } from "@/lib/calc/budget";
import { toHkd } from "@/lib/calc/fx";
import { cashflowSide } from "@/lib/calc/ledger";
import type { AdhocBudget, Locale, MoneyUnit, Recurring, Transaction } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useApp } from "@/store/app";
import { plannerTripUrl, tripsCovering } from "@/lib/trip-link";
import { tripBudgetUsed, tripDayIndex, tripDaySpent, tripMoneySplit } from "@/lib/calc/trips";
import type { Trip } from "@/lib/types";
import { useT, useUi, readSavedLocale } from "@/store/ui";
import { useShortcutPaste, requestShortcutPaste } from "@/components/add-link-catcher";
import { useEffect, useState } from "react";

export function TodayScreen() {
  const t = useT();
  const locale = useUi((s) => s.locale);
  const setLocale = useUi((s) => s.setLocale);
  const selected = useUi((s) => s.selectedDate);
  const setSelected = useUi((s) => s.setSelectedDate);
  const openAdd = useUi((s) => s.openAdd);
  const setSearch = useUi((s) => s.setSearchOpen);
  const offerPaste = useShortcutPaste();
  const today = todayISO();
  const trips = useApp((s) => s.trips);
  const covering = tripsCovering(trips, selected);
  const onThisMonth = selected.slice(0, 7) === today.slice(0, 7);

  useEffect(() => {
    const saved = readSavedLocale();
    if (saved !== locale) setLocale(saved);
  }, [locale, setLocale]);

  return (
    <div className="flex min-h-[calc(100dvh-4.25rem)] flex-col rail:min-h-dvh">
      <header className="budget-hero px-4 pb-4 pt-[max(0.7rem,env(safe-area-inset-top))] short:pb-2 short:pt-[max(0.35rem,env(safe-area-inset-top))]">
        <div className="flex items-end justify-between gap-2">
          <h1 className="min-w-0 truncate text-3xl font-extrabold tracking-tight short:text-2xl">{monthTitle(selected, locale)}</h1>
          <div className="mb-0.5 flex shrink-0 items-center">
            <button
              type="button"
              onClick={() => setLocale(locale === "zh-HK" ? "en" : "zh-HK")}
              className="tr-press grid size-11 place-items-center text-sm font-bold"
              aria-label={t.more.language}
            >
              {locale === "zh-HK" ? "繁" : "EN"}
            </button>
            <button type="button" aria-label={t.today.search} onClick={() => setSearch(true)} className="tr-press grid size-11 place-items-center">
              <Search className="size-6" strokeWidth={1.7} />
            </button>
            <button
              type="button"
              aria-label={offerPaste ? t.add.pasteShortcut : t.add.title}
              onClick={() => (offerPaste ? requestShortcutPaste() : openAdd("expense"))}
              className="tr-press grid size-11 place-items-center"
            >
              {offerPaste ? <ClipboardPaste className="size-6" strokeWidth={1.7} /> : <Plus className="size-7" strokeWidth={1.7} />}
            </button>
          </div>
        </div>
        <div className="mt-1 flex items-center justify-center">
          <button type="button" aria-label={t.today.prevMonth} onClick={() => setSelected(shiftMonth(selected, -1))} className="tr-press grid size-11 place-items-center">
            <ChevronLeft className="size-6" />
          </button>
          <button
            type="button"
            onClick={() => setSelected(today)}
            disabled={onThisMonth}
            className={cn("tr-press min-w-16 text-center text-sm font-bold", onThisMonth && "budget-hero-muted")}
          >
            {t.today.jumpToday}
          </button>
          <button type="button" aria-label={t.today.nextMonth} onClick={() => setSelected(shiftMonth(selected, 1))} className="tr-press grid size-11 place-items-center">
            <ChevronRight className="size-6" />
          </button>
        </div>
      </header>
      <TodayBody covering={covering} />
    </div>
  );
}

function ActiveTripCard({ trip, day }: { trip: Trip; day: string }) {
  const t = useT();
  const locale = useUi((s) => s.locale);
  const txs = useApp((s) => s.transactions);
  const rates = useApp((s) => s.fxRates);
  const adhoc = useApp((s) => s.adhocBudgets);
  const name = pickName(locale, trip.name, trip.nameZh);
  const split = tripMoneySplit(txs, trip.id, rates, adhoc);
  const daySpent = tripDaySpent(txs, trip.id, day, rates);
  const budget = Math.max(0, trip.cashBudget || 0);
  const used = tripBudgetUsed(split.total, budget);
  const hasBudget = budget > 0;
  const over = hasBudget && split.total > budget;
  const tone = over ? "expense" : hasBudget && used.pct > 0.9 ? "watch" : "income";
  const pct = Math.round(used.pct * 100);
  const { day: dayNo, total: dayTotal } = tripDayIndex(trip, day);
  const linked = Boolean(trip.plannerId);
  const dayLabel = day === todayISO() ? t.today.tripSpentToday : t.today.tripSpentOn.replace("{date}", mdLabel(day, locale));
  return (
    <section className="rt-enter mx-4 overflow-hidden rounded-2xl bg-elevated short:mx-3" aria-label={t.today.onTripToday.replace("{name}", name)}>
      <div className="flex items-start justify-between gap-2 pl-4 pr-2 pt-2 short:pt-1">
        <div className="min-w-0 flex-1 pt-1.5">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span className="break-words text-sm font-semibold leading-snug">{name}</span>
            <span className="shrink-0 rounded-full bg-accent-soft px-1.5 py-px text-[10px] font-medium text-accent">{t.today.tripActiveChip}</span>
          </div>
          <div className="truncate text-xs text-muted">
            {dateRangeLabel(trip.start, trip.end, locale)} · {t.today.tripDayOf.replace("{day}", String(dayNo)).replace("{total}", String(dayTotal))}
          </div>
        </div>
        <a
          href={plannerTripUrl(trip, { day, pick: !linked })}
          target="trip-planner"
          aria-label={t.today.tripPlannerAria.replace("{name}", name)}
          title={t.today.plannerLeave}
          className="tr-press inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-accent"
        >
          <MapPinned className="size-4" strokeWidth={1.7} />
          <span>{t.today.tripPlannerShort}</span>
          <ArrowUpRight className="size-3.5 opacity-70" strokeWidth={1.8} />
        </a>
      </div>
      <div className="flex items-center gap-4 px-4 pb-3 pt-2 short:gap-2 short:px-3 short:pb-2 short:pt-1">
        <div className="relative shrink-0 short:hidden" role="img" aria-label={hasBudget ? t.today.tripUsedAria.replace("{pct}", String(pct)) : t.today.tripNoBudget}>
          <ProgressRing
            value={hasBudget ? split.paid / budget : 0}
            extra={hasBudget ? split.scheduled / budget : 0}
            size={64}
            stroke={5}
            tone={tone}
            draw
          />
          <span
            className={cn(
              "pointer-events-none absolute inset-0 grid place-items-center text-xs font-semibold tabular-nums",
              over ? "text-expense" : hasBudget ? "" : "text-faint",
            )}
          >
            {hasBudget ? `${pct}%` : "—"}
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="grid grid-cols-2 gap-2">
            <div className="min-w-0">
              <div className="truncate text-[11px] text-muted">{dayLabel}</div>
              <div className="truncate text-base font-semibold tabular-nums">{money(daySpent, "HKD")}</div>
            </div>
            <div className="min-w-0">
              <div className="truncate text-[11px] text-muted">{t.today.tripSpentTotal}</div>
              <div className="truncate text-base font-semibold tabular-nums">{money(split.paid, "HKD")}</div>
            </div>
          </div>
          <div className={cn("mt-1 text-xs", over ? "text-expense" : "text-muted")}>
            {hasBudget
              ? (over ? t.today.tripBudgetOver : t.today.tripBudgetLeft)
                  .replace("{amount}", money(Math.abs(used.remaining), "HKD"))
                  .replace("{budget}", money(budget, "HKD"))
              : t.today.tripNoBudget}
            {split.scheduled > 0 ? (
              <span className="text-watch"> · {t.today.tripScheduledExtra.replace("{amount}", money(split.scheduled, "HKD"))}</span>
            ) : null}
          </div>
        </div>
      </div>
      <Link
        to="/reports/travel/$id"
        params={{ id: trip.id }}
        className="tr-press flex min-h-11 items-center justify-between gap-3 border-t border-line px-4 text-sm font-medium text-accent"
      >
        <span>{t.today.tripDetail}</span>
        <ChevronRight className="size-4" strokeWidth={1.8} />
      </Link>
    </section>
  );
}

function TodayBody({ covering }: { covering: Trip[] }) {
  const t = useT();
  const locale = useUi((s) => s.locale);
  const selected = useUi((s) => s.selectedDate);
  const setSelected = useUi((s) => s.setSelectedDate);
  const firstDay = useUi((s) => s.firstDayOfWeek);
  const setTx = useUi((s) => s.setTxDetailId);
  const openAdd = useUi((s) => s.openAdd);
  const kid = useUi((s) => s.accessMode) === "kid";
  const transactions = useApp((s) => s.transactions);
  const budgets = useApp((s) => s.budgets);
  const categories = useApp((s) => s.categories);
  const rates = useApp((s) => s.fxRates);
  const recurring = useApp((s) => s.recurring);
  const adhoc = useApp((s) => s.adhocBudgets);
  const targetMode = useApp((s) => s.budgetTargetMode);
  const stats = monthStats(transactions, budgets, categories, rates, selected, recurring, adhoc, targetMode);
  const cap = stats.actuals.find((b) => b.id === MONTH_TOTAL_BUDGET_ID) ?? stats.actuals.find((b) => !b.categoryId && !b.theme);
  const spentNow = stats.flow.expense;
  const target = cap?.monthly ?? 0;
  const buffer = cap?.remaining ?? (target > 0 ? target - spentNow : 0);
  const today = todayISO();
  const onThisMonth = selected.slice(0, 7) === today.slice(0, 7);
  const paid = transactions.filter((x) => x.date === selected && !x.planned && x.type !== "miles").sort((a, b) => b.id.localeCompare(a.id));
  let dayIncome = 0;
  let dayExpense = 0;
  for (const tx of paid) {
    const side = cashflowSide(tx);
    if (side === "none") continue;
    const hkd = Math.abs(toHkd(tx.amount, tx.currency, rates, tx.fxToHkd));
    if (side === "income") dayIncome += hkd;
    else dayExpense += hkd;
  }
  const dayNet = dayIncome - dayExpense;
  const monthKey = selected.slice(0, 7);
  const schedule = monthSchedule({
    monthKey,
    today,
    recurring,
    adhoc,
    planned: transactions.filter((x) => x.planned && x.type !== "miles" && x.date.startsWith(monthKey) && !x.recurringId),
    posted: transactions,
    locale,
    regularLabel: t.budget.monthlyRegulars,
    adhocLabel: t.budget.adhoc,
    plannedLabel: t.today.scheduled,
  });
  const cells = monthGrid(selected, firstDay);
  const active = activityDates(transactions);
  const plannedDays = plannedIso(transactions);
  for (const row of schedule) plannedDays.add(row.iso);
  const weekdays = weekdayLabels(locale, firstDay);
  const [showSummary, setShowSummary] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);

  return (
    <div className="today-spread pb-10">
      {covering.length ? (
        <div className="today-spread-trip mb-3 space-y-2 short:mb-2">
          {covering.map((trip) => (
            <ActiveTripCard key={trip.id} trip={trip} day={selected} />
          ))}
        </div>
      ) : null}
      <div className="today-spread-cal">
      <div className="rt-enter mx-4 mb-4 mt-4 rounded-xl bg-elevated px-2 py-3 short:mb-2 short:mt-3 short:py-1.5">
          <div className="grid grid-cols-7 text-center text-xs text-muted">
            {weekdays.map((w) => (
              <div key={w} className="py-1">
                {w}
              </div>
            ))}
          </div>
          <div className="mt-1 grid grid-cols-7">
            {cells.map((c, i) =>
              c ? (
                <button
                  key={c.iso}
                  type="button"
                  onClick={() => setSelected(c.iso)}
                  className={cn(
                    "td-day tr-press relative mx-auto flex size-12 flex-col items-center justify-center rounded-full text-sm short:size-9 short:text-xs",
                    c.iso === selected && "bg-accent font-semibold text-on-accent",
                    c.iso === today && c.iso !== selected && "font-semibold text-accent",
                  )}
                >
                  {c.day}
                  {active.has(c.iso) ? (
                    <span className={cn("absolute bottom-1 size-1.5 rounded-full", c.iso === selected ? "bg-on-accent" : "bg-accent")} />
                  ) : plannedDays.has(c.iso) ? (
                    <span className={cn("absolute bottom-1 size-2 rounded-full border-2", c.iso === selected ? "border-on-accent" : "border-accent")} />
                  ) : null}
                </button>
              ) : (
                <div key={`e-${i}`} />
              ),
            )}
          </div>
        </div>

      {kid ? null : (
      <button
        type="button"
        className="tr-press mx-4 mb-2 flex min-h-11 w-[calc(100%-2rem)] items-center justify-center gap-1 text-xs font-bold uppercase tracking-wide text-accent"
        onClick={() => setShowSummary((v) => !v)}
      >
        {showSummary ? t.today.hideSummary : t.today.showSummary}
        <ChevronDown className={cn("size-3.5 transition", showSummary && "rotate-180")} />
      </button>
      )}
      {!kid ? (
        <div className={cn("rt-fold", showSummary && "rt-fold-open")}>
          <div className="rt-fold-inner">
            <div className="rt-enter mx-4 mb-4 rounded-xl bg-elevated px-4 py-1">
              <SummaryRow label={t.today.incomeMonth} value={money(stats.flow.income, "HKD")} tone="income" />
              <SummaryRow label={t.today.expenseMonth} value={money(stats.flow.expense, "HKD")} tone="expense" />
              <SummaryRow label={t.today.netMonth} value={money(stats.flow.net, "HKD", { sign: true })} tone={stats.flow.net >= 0 ? "income" : "expense"} />
            </div>
            {onThisMonth ? (
              <>
                <div className="mx-4 mb-2 rounded-xl bg-elevated px-4 py-1">
                  <SummaryRow
                    label={target > 0 ? t.today.remainingBudget : `${t.today.remainingBudget} · ${t.budget.noCapSet}`}
                    value={target > 0 ? money(stats.remainingBudget, "HKD") : "—"}
                    info="daily"
                  />
                  {target > 0 ? <SummaryRow label={`${t.today.dailySpend} · ${t.budget.daysLeft.replace("{n}", String(stats.daily.daysLeft))}`} value={money(stats.daily.daily, "HKD")} /> : null}
                  <SummaryRow label={t.today.remainingDisc} value={money(stats.remainingDisc, "HKD")} info="disc" />
                </div>
                <p className="px-5 pb-2 text-xs text-faint">{t.today.guidance}</p>
              </>
            ) : null}
          </div>
        </div>
      ) : null}
      {onThisMonth ? (
        <>
          <h2 className="px-5 pb-1 pt-1 text-[15px] font-extrabold uppercase tracking-wide text-accent">{t.today.goals}</h2>
          <Link to="/budget" className="tr-press mx-4 mb-2 block rounded-xl bg-elevated px-4 py-3 text-left">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="text-muted">
                {t.budget.spent} <span className="font-semibold tabular-nums text-foreground">{money(spentNow, "HKD")}</span>
              </span>
              {target > 0 ? (
                <span className="text-right text-muted">
                  {t.budget.leftToSpend} <span className="font-semibold tabular-nums text-foreground">{money(buffer, "HKD")}</span>
                  <span className="text-faint"> / </span>
                  <span className="tabular-nums">{money(target, "HKD")}</span>
                </span>
              ) : null}
            </div>
            {target > 0 ? (
              <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-ring-track">
                <div
                  className={cn("h-full motion-safe:transition-[width] motion-safe:duration-300", buffer < 0 ? "bg-expense" : "bg-income")}
                  style={{ width: `${Math.min(100, Math.max(0, (buffer / target) * 100))}%` }}
                />
              </div>
            ) : null}
          </Link>
        </>
      ) : null}
      </div>

      <div className="today-spread-day">
      <div className="rt-enter-delay flex items-baseline justify-between gap-3 px-5 pb-1 pt-5 short:pt-2">
        <h2 className="text-[15px] font-extrabold uppercase tracking-wide text-accent">{t.today.dayTx}</h2>
        {paid.length ? (
          <span className={cn("text-sm font-semibold tabular-nums", dayNet > 0 ? "text-income" : dayNet < 0 ? "text-expense" : "text-muted")}>
            {money(dayNet, "HKD", { sign: true })}
          </span>
        ) : null}
      </div>
      <Hairline />
      <p className="px-5 pt-2 text-xs text-muted">
        {longDate(selected, locale)}
        {dayIncome > 0 && dayExpense > 0 ? (
          <>
            {" · "}
            <span className="text-income">{t.reports.income} {money(dayIncome, "HKD")}</span>
            {" · "}
            <span className="text-expense">{t.reports.expense} {money(dayExpense, "HKD")}</span>
          </>
        ) : null}
      </p>
      {paid.length === 0 ? (
        <div className="rt-enter mx-5 my-4 rounded-xl bg-elevated px-4 py-5 text-center">
          <p className="text-sm text-muted">{t.today.emptyDay}</p>
          <button
            type="button"
            onClick={() => openAdd("expense")}
            className="tr-press mt-3 inline-flex h-[52px] items-center justify-center rounded-[18px] budget-cta px-5 text-sm font-bold uppercase tracking-wide"
          >
            {t.today.addOne}
          </button>
        </div>
      ) : (
        <>
          {paid.map((tx, i) => (
            <div key={tx.id}>
              {i > 0 ? <Hairline /> : null}
              <TransactionRow tx={tx} onClick={() => setTx(tx.id)} />
            </div>
          ))}
        </>
      )}

      {schedule.length ? (
        <>
          <button
            type="button"
            aria-expanded={scheduleOpen}
            onClick={() => setScheduleOpen((v) => !v)}
            className="flex min-h-11 w-full items-center gap-2 px-5 pt-5 text-left"
          >
            <ChevronDown className={cn("size-4 shrink-0 text-faint motion-safe:transition-transform motion-safe:duration-200", !scheduleOpen && "-rotate-90")} />
            <span className="text-[15px] font-extrabold uppercase tracking-wide text-accent">{t.today.monthPlanned}</span>
          </button>
          {scheduleOpen ? (
            <>
              <Hairline />
              {schedule.map((row, i) => (
                <div key={row.id}>
                  {i > 0 ? <Hairline /> : null}
                  <ScheduleRow row={row} onTx={setTx} />
                </div>
              ))}
            </>
          ) : null}
        </>
      ) : null}
      </div>
    </div>
  );
}

function dayLabel(day: number, locale: Locale): string {
  return locale === "zh-HK" ? `${day}日` : `Day ${day}`;
}

type ScheduleRowModel = {
  id: string;
  day: number;
  iso: string;
  title: string;
  meta: string;
  amount: number;
  currency: MoneyUnit;
  tone: "income" | "expense" | "plain";
  to?: "/budget" | "/more/adhoc";
  txId?: string;
};

function monthSchedule(opts: {
  monthKey: string;
  today: string;
  recurring: Recurring[];
  adhoc: AdhocBudget[];
  planned: Transaction[];
  posted: Transaction[];
  locale: Locale;
  regularLabel: string;
  adhocLabel: string;
  plannedLabel: string;
}): ScheduleRowModel[] {
  const thisMonth = opts.today.slice(0, 7);
  if (opts.monthKey < thisMonth) return [];
  const future = opts.monthKey > thisMonth;
  const open = (iso: string) => future || iso >= opts.today;
  const rows: ScheduleRowModel[] = [];
  for (const r of opts.recurring) {
    if (r.type === "miles") continue;
    for (const iso of regularDueDatesInMonth(r, opts.monthKey)) {
      if (!open(iso)) continue;
      if (regularSettledInMonth(r, opts.posted, opts.monthKey, iso)) continue;
      const day = Number(iso.slice(8, 10)) || 1;
      const spend = r.type === "expense" || Boolean(r.countsAsExpense);
      const amount = r.type === "income" ? r.amount : spend ? -r.amount : r.amount;
      rows.push({
        id: `r-${r.id}-${iso}`,
        day,
        iso,
        title: pickName(opts.locale, r.label, r.labelZh),
        meta: `${dayLabel(day, opts.locale)} · ${opts.regularLabel}`,
        amount,
        currency: r.currency,
        tone: r.type === "income" ? "income" : spend ? "expense" : "plain",
        to: "/budget",
      });
    }
  }
  for (const a of opts.adhoc) {
    if (a.paidOn) continue;
    const paidTx = opts.posted.some(
      (t) =>
        !t.planned &&
        t.adhoc &&
        t.date.startsWith(opts.monthKey) &&
        Math.abs(t.amount - a.amount) < 0.01 &&
        (t.payee === a.label || t.payeeZh === a.labelZh),
    );
    if (paidTx) continue;
    if (a.month !== opts.monthKey && !a.date.startsWith(opts.monthKey)) continue;
    const day = Number(a.date.slice(8, 10)) || 1;
    const iso = a.date.startsWith(opts.monthKey) ? a.date : chargedIso(opts.monthKey, day);
    if (!open(iso)) continue;
    rows.push({
      id: `a-${a.id}`,
      day,
      iso,
      title: pickName(opts.locale, a.label, a.labelZh),
      meta: `${dayLabel(day, opts.locale)} · ${opts.adhocLabel}`,
      amount: -Math.abs(a.amount),
      currency: a.currency,
      tone: "expense",
      to: "/more/adhoc",
    });
  }
  for (const tx of opts.planned) {
    if (!open(tx.date)) continue;
    const already = opts.posted.some(
      (t) =>
        !t.planned &&
        t.id !== tx.id &&
        t.date === tx.date &&
        t.type === tx.type &&
        t.accountId === tx.accountId &&
        Math.abs(t.amount - tx.amount) < 0.01 &&
        t.payee === tx.payee,
    );
    if (already) continue;
    const day = Number(tx.date.slice(8, 10)) || 1;
    const spend = tx.type === "expense" || Boolean(tx.countsAsExpense);
    const transfer = tx.type === "transfer" && !tx.countsAsExpense;
    const amount = transfer ? tx.amount : spend ? -tx.amount : tx.amount;
    rows.push({
      id: `t-${tx.id}`,
      day,
      iso: tx.date,
      title: pickName(opts.locale, tx.payee, tx.payeeZh),
      meta: `${dayLabel(day, opts.locale)} · ${opts.plannedLabel}`,
      amount,
      currency: tx.currency,
      tone: tx.type === "income" ? "income" : spend ? "expense" : "plain",
      txId: tx.id,
    });
  }
  rows.sort((a, b) => a.day - b.day || a.title.localeCompare(b.title));
  return rows;
}

function ScheduleRow({ row, onTx }: { row: ScheduleRowModel; onTx: (id: string) => void }) {
  const rates = useApp((s) => s.fxRates);
  const body = (
    <>
      <div className="min-w-0 flex-1">
        <div className="break-words text-sm font-medium">{row.title}</div>
        <div className="truncate text-xs text-muted">{row.meta}</div>
      </div>
      <AmountWithHkd
        amount={row.amount}
        currency={row.currency}
        rates={rates}
        sign
        className={cn("text-sm font-semibold", row.tone === "expense" ? "text-expense" : row.tone === "income" ? "text-income" : undefined)}
      />
    </>
  );
  const className = "tr-press flex w-full items-center gap-3 px-5 py-3 text-left";
  if (row.to === "/budget") {
    return (
      <Link to="/budget" className={className}>
        {body}
      </Link>
    );
  }
  if (row.to === "/more/adhoc") {
    return (
      <Link to="/more/adhoc" className={className}>
        {body}
      </Link>
    );
  }
  return (
    <button type="button" className={className} onClick={() => row.txId && onTx(row.txId)}>
      {body}
    </button>
  );
}

function SummaryRow({
  label,
  value,
  tone,
  info,
}: {
  label: string;
  value: string;
  tone?: "income" | "expense";
  info?: "disc" | "daily";
}) {
  return (
    <div className="flex items-start justify-between gap-3 border-t border-line py-3 first:border-t-0">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1 text-xs leading-snug text-muted">
          <span>{label}</span>
          {info ? <InfoButton k={info} /> : null}
        </div>
      </div>
      <div
        className={cn(
          "shrink-0 text-right text-base font-semibold tabular-nums",
          tone === "income" && "text-income",
          tone === "expense" && "text-expense",
        )}
      >
        {value}
      </div>
    </div>
  );
}
