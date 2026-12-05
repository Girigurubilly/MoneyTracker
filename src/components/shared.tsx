import { type ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Info } from "lucide-react";
import { cn } from "@/lib/utils";
import { money, monthTitle, whenStamp } from "@/lib/format";
import { pickName } from "@/lib/i18n";
import { AmountWithHkd } from "@/components/currency-field";
import { toHkd } from "@/lib/calc/fx";
import type { FxRate, Transaction } from "@/lib/types";
import { useT, useUi } from "@/store/ui";
import { useApp } from "@/store/app";

export function ScreenHeader({
  title,
  large,
  backTo,
  onBack,
  right,
}: {
  title: string;
  large?: boolean;
  backTo?: string;
  onBack?: () => void;
  right?: ReactNode;
}) {
  if (backTo || onBack) {
    return (
      <header className="budget-hero relative flex items-center justify-between gap-2 px-2 pb-3 pt-[max(0.45rem,env(safe-area-inset-top))] short:pb-2">
        <BackControl backTo={backTo} onBack={onBack} />
        <h1 className="pointer-events-none absolute left-1/2 max-w-[46%] -translate-x-1/2 truncate text-center text-base font-extrabold tracking-tight">
          {title}
        </h1>
        <div className="relative z-[1] flex min-h-11 min-w-11 shrink-0 items-center justify-end pr-2">{right}</div>
      </header>
    );
  }
  return (
    <header className="budget-hero flex items-end justify-between gap-3 px-5 pb-4 pt-[max(0.7rem,env(safe-area-inset-top))] short:pb-2 short:pt-[max(0.35rem,env(safe-area-inset-top))]">
      <h1 className={cn("min-w-0 truncate font-extrabold tracking-tight", large ? "text-3xl short:text-2xl" : "text-xl")}>{title}</h1>
      <div className="shrink-0">{right}</div>
    </header>
  );
}

function BackControl({ backTo, onBack }: { backTo?: string; onBack?: () => void }) {
  const t = useT();
  const navigate = useNavigate();
  return (
    <button
      type="button"
      aria-label={t.common.back}
      className="grid size-11 shrink-0 place-items-center"
      onClick={() => {
        if (onBack) {
          onBack();
          return;
        }
        const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
        if (idx > 0) window.history.back();
        else if (backTo) void navigate({ to: backTo as never });
      }}
    >
      <ChevronLeft className="size-6" />
    </button>
  );
}

export function Hairline() {
  return <div className="h-px bg-line" />;
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return <h2 className="px-5 pb-2 pt-5 text-[15px] font-extrabold uppercase tracking-wide text-accent">{children}</h2>;
}

export function Metric({ label, value, tone }: { label: string; value: string; tone?: "income" | "expense" }) {
  return (
    <div className="min-w-0">
      <div className="truncate text-xs text-muted">{label}</div>
      <div
        className={cn(
          "mt-1 truncate text-base font-semibold tabular-nums",
          tone === "income" && "text-income",
          tone === "expense" && "text-expense",
        )}
      >
        {value}
      </div>
    </div>
  );
}

export function ProgressRing({
  value,
  extra = 0,
  size = 40,
  stroke = 3,
  tone = "income",
  draw = false,
}: {
  value: number;
  extra?: number;
  size?: number;
  stroke?: number;
  tone?: "income" | "watch" | "expense";
  /** Animate fill once on mount (retirement/travel restrained motion). */
  draw?: boolean;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const paidTarget = Math.max(0, Math.min(1, value));
  const scheduledTarget = Math.max(0, Math.min(1 - paidTarget, extra));
  const [paid, setPaid] = useState(draw ? 0 : paidTarget);
  const [scheduled, setScheduled] = useState(draw ? 0 : scheduledTarget);
  useEffect(() => {
    if (!draw) {
      setPaid(paidTarget);
      setScheduled(scheduledTarget);
      return;
    }
    const id = requestAnimationFrame(() => {
      setPaid(paidTarget);
      setScheduled(scheduledTarget);
    });
    return () => cancelAnimationFrame(id);
  }, [paidTarget, scheduledTarget, draw]);
  const color = tone === "expense" ? "var(--color-expense)" : tone === "watch" ? "var(--color-watch)" : "var(--color-income)";
  const showCap = paid > 0.005;
  return (
    <svg width={size} height={size} className="block -rotate-90" aria-hidden>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-ring-track)" strokeWidth={stroke} />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={color}
        strokeWidth={stroke}
        strokeDasharray={c}
        strokeDashoffset={c * (1 - paid)}
        strokeLinecap={showCap ? "round" : "butt"}
        className="rt-ring"
      />
      {scheduled > 0.005 ? (
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--color-watch)"
          strokeWidth={stroke}
          strokeDasharray={`${c * scheduled} ${c}`}
          strokeDashoffset={-c * paid}
          strokeLinecap="round"
          className="rt-ring"
        />
      ) : null}
    </svg>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { id: T; label: string }[];
}) {
  return (
    <div className="mx-4 grid grid-cols-2 rounded-lg bg-elevated p-1">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          onClick={() => onChange(o.id)}
          className={cn(
            "h-9 rounded-md text-sm font-medium",
            value === o.id ? "bg-background text-foreground shadow-sm" : "text-muted",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function InfoButton({ k }: { k: string }) {
  const t = useT();
  const set = useUi((s) => s.setInfoKey);
  return (
    <button type="button" aria-label={t.common.moreInfo} onClick={() => set(k)} className="grid size-8 place-items-center text-faint">
      <Info className="size-4" />
    </button>
  );
}

export function Overlay({
  open,
  onClose,
  children,
  title,
  variant = "sheet",
  layer = "base",
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  title?: string;
  variant?: "sheet" | "page";
  layer?: "base" | "stack";
}) {
  const t = useT();
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  const page = variant === "page";
  const zClass = page
    ? layer === "stack"
      ? "z-[98]"
      : "z-[92]"
    : layer === "stack"
      ? "z-[96]"
      : "z-[90]";
  const sheet = (
    <div className={cn("fixed inset-0 grid", zClass, page ? "bg-background" : "place-items-end md:place-items-center")}>
      {page ? null : (
        <button type="button" className="absolute inset-0 scrim rt-backdrop-in" aria-label={t.common.close} onClick={onClose} />
      )}
      <div
        className={cn(
          "relative z-[81] w-full overflow-y-auto bg-background",
          page
            ? "rt-page-in h-dvh max-h-dvh pb-[max(1rem,env(safe-area-inset-bottom))]"
            : "rt-sheet-in max-h-[92dvh] rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))] short:max-h-[100dvh] md:max-w-md md:rounded-2xl",
        )}
      >
        {title ? (
          <div className="flex items-center justify-between px-5 pb-2 pt-3">
            <h2 className="text-base font-semibold">{title}</h2>
            <button type="button" onClick={onClose} className="tr-press inline-flex min-h-11 min-w-11 items-center justify-center px-2 text-sm font-medium text-accent">
              {t.common.close}
            </button>
          </div>
        ) : null}
        {children}
      </div>
    </div>
  );
  if (typeof document === "undefined") return sheet;
  return createPortal(sheet, document.body);
}

export function BudgetChip({ over }: { over: boolean }) {
  const locale = useUi((s) => s.locale);
  const label = over
    ? locale === "zh-HK"
      ? "超支"
      : "Over budget"
    : locale === "zh-HK"
      ? "預算內"
      : "Within budget";
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium",
        over ? "bg-expense-soft text-expense" : "bg-success-soft text-income",
      )}
    >
      <span className={cn("size-1.5 rounded-full", over ? "bg-expense" : "bg-income")} />
      {label}
    </span>
  );
}

export function StatusChip({ status }: { status: "on-track" | "watch" | "at-risk" }) {
  const locale = useUi((s) => s.locale);
  const label =
    status === "on-track"
      ? locale === "zh-HK"
        ? "進度良好"
        : "On track"
      : status === "watch"
        ? locale === "zh-HK"
          ? "需留意"
          : "Watch"
        : locale === "zh-HK"
          ? "有風險"
          : "At risk";
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium",
        status === "on-track" && "bg-success-soft text-income",
        status === "watch" && "bg-watch-soft text-watch",
        status === "at-risk" && "bg-expense-soft text-expense",
      )}
    >
      <span
        className={cn(
          "size-1.5 rounded-full",
          status === "on-track" && "bg-income",
          status === "watch" && "bg-watch",
          status === "at-risk" && "bg-expense",
        )}
      />
      {label}
    </span>
  );
}

export function ProgressBar({ value, tone = "income" }: { value: number; tone?: "income" | "watch" | "expense" }) {
  const pct = Math.max(0, Math.min(1, value));
  return (
    <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-ring-track">
      <div
        className={cn(
          "h-full rounded-full",
          tone === "expense" && "bg-expense",
          tone === "watch" && "bg-watch",
          tone === "income" && "bg-income",
        )}
        style={{ width: `${pct * 100}%` }}
      />
    </div>
  );
}

export function TransactionRow({ tx, onClick, showDate }: { tx: Transaction; onClick?: () => void; showDate?: boolean }) {
  const locale = useUi((s) => s.locale);
  const t = useT();
  const cats = useApp((s) => s.categories);
  const accs = useApp((s) => s.accounts);
  const rates = useApp((s) => s.fxRates);
  const cat = cats.find((c) => c.id === tx.categoryId);
  const fromAcc = accs.find((a) => a.id === tx.accountId);
  const toAcc = accs.find((a) => a.id === tx.toAccountId);
  const transfer = tx.type === "transfer" && !tx.countsAsExpense;
  const spend = tx.type === "expense" || Boolean(tx.countsAsExpense);
  const signed = transfer ? tx.amount : spend ? -tx.amount : tx.amount;
  const title = transfer
    ? pickName(locale, tx.payee, tx.payeeZh) || t.add.transfer
    : pickName(locale, tx.payee, tx.payeeZh);
  const fromName = fromAcc ? pickName(locale, fromAcc.name, fromAcc.nameZh) : t.add.from;
  const toName = toAcc ? pickName(locale, toAcc.name, toAcc.nameZh) : t.add.to;
  const meta = transfer
    ? `${fromName} → ${toName}`
    : cat
      ? pickName(locale, cat.name, cat.nameZh)
      : fromAcc
        ? pickName(locale, fromAcc.name, fromAcc.nameZh)
        : "—";
  return (
    <button type="button" onClick={onClick} className="tr-press flex w-full items-center gap-3 px-5 py-3 text-left">
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{title}</div>
        <div className="truncate text-xs text-muted">
          {meta}
          {showDate ? ` · ${tx.date}` : ""}
          {tx.planned ? ` · ${t.today.scheduled}` : ""}
          {tx.planned && tx.time ? ` · ${whenStamp(tx.date, tx.time, locale).split(" ").slice(1).join(" ")}` : ""}
        </div>
      </div>
      <span
        className={cn(
          "max-w-[58%] shrink-0 text-right",
          transfer ? "text-muted" : spend ? "text-expense" : "text-income",
        )}
      >
        <AmountWithHkd
          amount={signed}
          currency={tx.currency}
          rates={rates}
          fxToHkd={tx.fxToHkd}
          sign={!transfer}
          className="text-sm font-semibold"
        />
      </span>
    </button>
  );
}

/** Net HKD impact of one tx, optionally relative to a single account. */
function txMonthSignedHkd(tx: Transaction, rates: FxRate[], accountId?: string): number {
  const transfer = tx.type === "transfer" && !tx.countsAsExpense;
  if (accountId) {
    if (transfer) {
      if (tx.toAccountId === accountId && tx.accountId !== accountId) {
        const amt = tx.destAmount ?? tx.amount;
        return toHkd(amt, tx.currency, rates, tx.fxToHkd);
      }
      if (tx.accountId === accountId && tx.toAccountId !== accountId) {
        return -toHkd(tx.amount, tx.currency, rates, tx.fxToHkd);
      }
      return 0;
    }
    if (tx.accountId !== accountId) return 0;
  }
  const spend = tx.type === "expense" || Boolean(tx.countsAsExpense);
  const signed = transfer ? 0 : spend ? -tx.amount : tx.amount;
  return toHkd(signed, tx.currency, rates, tx.fxToHkd);
}

export function TxGroupedList({
  txs,
  onClick,
  empty,
  showMonthTotal,
  accountId,
}: {
  txs: Transaction[];
  onClick?: (tx: Transaction) => void;
  empty?: string;
  /** Show a lump-sum net total beside each month heading (HKD). */
  showMonthTotal?: boolean;
  /** When set with showMonthTotal, sign amounts relative to this account (in/out). */
  accountId?: string;
}) {
  const locale = useUi((s) => s.locale);
  const t = useT();
  const rates = useApp((s) => s.fxRates);
  const sorted = [...txs].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  const groups: { key: string; rows: Transaction[]; totalHkd: number }[] = [];
  for (const tx of sorted) {
    const key = tx.date.slice(0, 7);
    const last = groups[groups.length - 1];
    const signed = showMonthTotal ? txMonthSignedHkd(tx, rates, accountId) : 0;
    if (last && last.key === key) {
      last.rows.push(tx);
      last.totalHkd += signed;
    } else {
      groups.push({ key, rows: [tx], totalHkd: signed });
    }
  }
  if (!sorted.length) {
    return <p className="px-5 py-6 text-sm text-muted">{empty ?? t.common.none}</p>;
  }
  return (
    <>
      {groups.map((g) => (
        <div key={g.key}>
          {showMonthTotal ? (
            <div className="flex items-baseline justify-between gap-3 px-5 pb-1 pt-5">
              <h2 className="text-sm font-medium text-muted">{monthTitle(`${g.key}-01`, locale)}</h2>
              <span
                className={cn(
                  "shrink-0 text-sm font-semibold tabular-nums",
                  g.totalHkd > 0 ? "text-income" : g.totalHkd < 0 ? "text-expense" : "text-muted",
                )}
              >
                {money(g.totalHkd, "HKD", { sign: true })}
              </span>
            </div>
          ) : (
            <SectionLabel>{monthTitle(`${g.key}-01`, locale)}</SectionLabel>
          )}
          <Hairline />
          {g.rows.map((tx, i) => (
            <div key={tx.id}>
              {i > 0 ? <Hairline /> : null}
              <TransactionRow tx={tx} showDate onClick={onClick ? () => onClick(tx) : undefined} />
            </div>
          ))}
        </div>
      ))}
    </>
  );
}

export function Group({ children }: { children: ReactNode }) {
  return <div className="mx-4 overflow-hidden rounded-xl bg-elevated">{children}</div>;
}

export function Row({
  title,
  subtitle,
  to,
  chevron,
  icon,
  onClick,
}: {
  title: string;
  subtitle?: string;
  to?: string;
  chevron?: boolean;
  icon?: ReactNode;
  onClick?: () => void;
}) {
  const inner = (
    <div className="flex items-center gap-3 px-4 py-3.5">
      {icon ? <span className="text-accent">{icon}</span> : null}
      <span className="min-w-0 flex-1">
        <span className="block text-sm">{title}</span>
        {subtitle ? <span className="mt-0.5 block truncate text-[11px] tabular-nums text-muted">{subtitle}</span> : null}
      </span>
      {chevron ? <ChevronRight className="size-4 text-faint" /> : null}
    </div>
  );
  if (to) {
    return (
      <Link to={to as never} className="block">
        {inner}
      </Link>
    );
  }
  return (
    <button type="button" onClick={onClick} className="block w-full text-left">
      {inner}
    </button>
  );
}

export function Disclaimer({ children }: { children: ReactNode }) {
  return <p className="px-5 py-4 text-xs leading-relaxed text-faint">{children}</p>;
}
