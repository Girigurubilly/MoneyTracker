import { useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {
  Building2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CreditCard,
  Globe,
  Home,
  Landmark,
  PiggyBank,
  Plane,
  Plus,
  TrendingUp,
  Wallet,
  GripVertical,
} from "lucide-react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Hairline, Overlay, ScreenHeader, SectionLabel, TxGroupedList } from "@/components/shared";
import { AmountWithHkd } from "@/components/currency-field";
import { money, todayISO } from "@/lib/format";
import { pickName } from "@/lib/i18n";
import { resolveSignedAmountInput } from "@/lib/money-expr";
import { isDebtAccount } from "@/lib/calc/ledger";
import {
  ActiveKeypad,
  ComposerHeader,
  ComposerShell,
  ExtraIconBar,
  LineRow,
  SelectLine,
  TextLine,
} from "@/components/txn-composer";
import { AssetBriefButton } from "@/components/asset-brief";
import { netWorthNow, countsInNetWorth } from "@/lib/calc/networth";
import { toHkd } from "@/lib/calc/fx";
import { depositsOutsideBalances } from "@/lib/calc/deposits";
import { accountsInGroup, BALANCE_GROUP_ORDER, isKidVisibleAccount, nextSortOrder } from "@/lib/accounts";
import { moveId, useHoldDrag } from "@/lib/hold-drag";
import { useIosReorder } from "@/lib/ios-reorder";
import { isNativeApp } from "@/lib/native-store";
import {
  ACCOUNT_TYPE_OPTIONS,
  groupForType,
  typesInGroup,
  type Account,
  type AccountGroup,
  type AccountType,
  type BalanceBasis,
  type Currency,
  type MoneyUnit,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { useApp, newId } from "@/store/app";
import { useT, useUi } from "@/store/ui";

const TYPE_TONE: Record<AccountType, string> = {
  cash: "bg-[#e8f8ee] text-[#1f7a3a]",
  current: "bg-[#e8f1ff] text-[#0b63ce]",
  savings: "bg-[#e8f8ee] text-[#1f7a3a]",
  fx: "bg-[#f3e8ff] text-[#7a3db8]",
  ewallet: "bg-[#fff4e0] text-[#b86a00]",
  debit: "bg-[#e8f1ff] text-[#0b63ce]",
  credit: "bg-[#ffecec] text-[#c0122a]",
  loan: "bg-[#ffecec] text-[#c0122a]",
  investment: "bg-[#e8f1ff] text-[#0b63ce]",
  mpf: "bg-[#eef0ff] text-[#3d4ecf]",
  property: "bg-[#fff4e0] text-[#b86a00]",
  mortgage: "bg-[#ffecec] text-[#c0122a]",
  miles: "bg-[#e8f8f8] text-[#0f7a7a]",
  other_asset: "bg-accent-soft text-accent",
};

function TypeGlyph({ type }: { type: AccountType }) {
  const cls = "size-5";
  const map: Record<AccountType, ReactNode> = {
    cash: <Wallet className={cls} />,
    current: <Landmark className={cls} />,
    savings: <PiggyBank className={cls} />,
    fx: <Globe className={cls} />,
    ewallet: <Wallet className={cls} />,
    debit: <CreditCard className={cls} />,
    credit: <CreditCard className={cls} />,
    loan: <Landmark className={cls} />,
    investment: <TrendingUp className={cls} />,
    mpf: <Building2 className={cls} />,
    property: <Home className={cls} />,
    mortgage: <Home className={cls} />,
    miles: <Plane className={cls} />,
    other_asset: <Wallet className={cls} />,
  };
  return map[type];
}

export function AssetsScreen() {
  const t = useT();
  const kid = useUi((s) => s.accessMode) === "kid";
  const accounts = useApp((s) => s.accounts);
  const deposits = useApp((s) => s.deposits);
  const rates = useApp((s) => s.fxRates);
  const scoped = kid ? accounts.filter(isKidVisibleAccount) : accounts;
  const nw = netWorthNow(scoped, rates, kid ? [] : deposits);
  const [editingId, setEditingId] = useState<string | null | "new">(null);
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [reorder, setReorder] = useState(false);
  const native = isNativeApp();
  const reorderAccounts = useApp((s) => s.reorderAccounts);
  const placeAccount = useApp((s) => s.placeAccount);
  const { bind: bindWeb, consumeClick: consumeWeb } = useHoldDrag({
    armed: reorder,
    onArm: () => setReorder(true),
    onMove: (fromId, overId) => {
      const rows = useApp.getState().accounts;
      const from = rows.find((a) => a.id === fromId);
      const over = rows.find((a) => a.id === overId);
      if (!from || !over || groupForType(from.type) !== groupForType(over.type)) return;
      const ids = accountsInGroup(rows, groupForType(from.type)).map((a) => a.id);
      const next = moveId(ids, fromId, overId);
      if (next === ids) return;
      void reorderAccounts(next);
    },
  });
  const { bind: bindIos, consumeClick: consumeIos } = useIosReorder({
    onArm: () => setReorder(true),
    onDrop: (fromId, overId, group) => {
      if (!group) return;
      void placeAccount(fromId, group as AccountGroup, overId);
    },
  });
  const bind = native ? (id: string) => bindIos(id, reorder) : bindWeb;
  const consumeClick = native ? consumeIos : consumeWeb;
  const [showHidden, setShowHidden] = useState(false);
  const labels: Record<AccountGroup, string> = {
    cash: t.assets.cash,
    credit: t.assets.credit,
    assets: t.assets.investments,
    housing: t.assets.housing,
    loyalty: t.assets.loyalty,
  };
  const visible = scoped.filter((a) => !a.hidden);
  const hiddenRows = scoped.filter((a) => a.hidden);
  const today = todayISO();
  const outsideDeposits = depositsOutsideBalances(deposits, visible, rates, today);
  const groups = BALANCE_GROUP_ORDER.filter((id) => {
    if (id === "loyalty") return false;
    if (kid && (id === "assets" || id === "housing")) return false;
    return true;
  }).map((id) => ({ id, label: labels[id] }));

  function openAccount(id: string) {
    setViewingId(id);
  }

  return (
    <div className="pb-10">
      <ScreenHeader
        title={t.assets.title}
        large
        right={
          <div className="flex items-center">
            <button type="button" className="tr-press h-11 px-2 text-sm font-medium text-accent" onClick={() => setReorder((v) => !v)}>
              {reorder ? t.common.done : t.common.edit}
            </button>
            <button type="button" aria-label={t.assets.addAccount} onClick={() => setEditingId("new")} className="tr-press grid size-11 place-items-center text-accent">
              <Plus className="size-6" />
            </button>
          </div>
        }
      />
      <Link to="/reports/balance" className="rt-enter tr-press mx-4 mb-5 block overflow-hidden rounded-2xl bg-elevated px-4 py-5 shadow-[0_8px_24px_rgba(15,23,42,0.06)]">
        <div className="flex items-start justify-between gap-2">
          <div className="text-sm text-muted">{t.assets.netWorth}</div>
          <ChevronRight className="size-4 shrink-0 text-faint" />
        </div>
        <div className="mt-1 text-3xl font-semibold tracking-tight tabular-nums">{money(nw.net, "HKD")}</div>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <div className="rounded-xl bg-success-soft px-3 py-2">
            <div className="text-[11px] text-income">{t.assets.totalAssets}</div>
            <div className="mt-0.5 text-sm font-semibold tabular-nums text-income">{money(nw.assets, "HKD")}</div>
          </div>
          <div className="rounded-xl bg-expense-soft px-3 py-2">
            <div className="text-[11px] text-expense">{t.assets.totalLiab}</div>
            <div className="mt-0.5 text-sm font-semibold tabular-nums text-expense">{money(nw.liab, "HKD")}</div>
          </div>
        </div>
      </Link>
      {kid ? null : (
        <div className="rt-enter-delay mx-4 mb-5">
          <AssetBriefButton className="tr-press flex h-11 w-full items-center justify-center rounded-xl bg-elevated text-sm font-medium" />
        </div>
      )}
      {visible.length === 0 ? (
        <div className="mx-4 mb-5 rounded-2xl bg-elevated px-4 py-6 text-center">
          <p className="text-sm leading-5 text-muted">{t.assets.noAccounts}</p>
          <button type="button" className="tr-press mt-3 h-11 w-full rounded-xl bg-accent text-sm font-semibold text-on-accent" onClick={() => setEditingId("new")}>
            {t.assets.addAccount}
          </button>
        </div>
      ) : null}
      <div className="page-spread">
      {groups.map((g) => {
        const rows = accountsInGroup(visible, g.id);
        const depositRows = g.id === "cash" && !kid ? outsideDeposits : [];
        if (!rows.length && !depositRows.length && !(native && reorder)) return null;
        const counted = rows.filter((a) => countsInNetWorth(a));
        const total =
          counted.reduce((s, a) => s + toHkd(a.balance, a.currency, rates), 0) +
          depositRows.reduce((s, d) => s + toHkd(d.amount, d.currency, rates), 0);
        return (
          <AssetSection key={g.id} label={g.label} total={total} currencyHint="HKD" enter dropGroup={native ? g.id : undefined}>
            {rows.map((a, i) => (
              <AccountCard
                key={a.id}
                a={a}
                reorder={reorder}
                native={native}
                canUp={i > 0}
                canDown={i < rows.length - 1}
                drag={bind(a.id)}
                consumeClick={consumeClick}
                onEdit={() => openAccount(a.id)}
              />
            ))}
            {native && reorder ? <div data-drop-end className="h-3" /> : null}
            {depositRows.map((d) => (
              <Link key={d.id} to="/reports/deposits" className="tr-press flex items-center gap-3 rounded-2xl bg-elevated px-3 py-3 shadow-[0_6px_18px_rgba(15,23,42,0.05)]">
                <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-[#e8f8ee] text-[#1f7a3a]">
                  <PiggyBank className="size-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{d.bank || t.reports.deposits}</span>
                  <span className="mt-0.5 block truncate text-[11px] text-muted">
                    {t.reports.deposits}
                    {d.endDate ? ` · ${d.endDate}` : ""}
                  </span>
                </span>
                <AmountWithHkd amount={d.amount} currency={d.currency} rates={rates} className="text-base font-semibold" />
              </Link>
            ))}
          </AssetSection>
        );
      })}
      {hiddenRows.length ? (
        <div className="page-spread-span mb-4">
          <button
            type="button"
            className="tr-press flex w-full items-center justify-between px-5 pb-2 pt-1 text-left"
            onClick={() => setShowHidden((v) => !v)}
          >
            <span className="text-sm font-medium text-muted">
              {t.assets.hiddenSection}
              <span className="ml-2 text-xs">{hiddenRows.length}</span>
            </span>
            <ChevronDown className={cn("size-4 text-faint transition", showHidden && "rotate-180")} />
          </button>
          <div className={cn("rt-fold", showHidden && "rt-fold-open")}>
            <div className="rt-fold-inner space-y-2 px-4 pb-1">
              {hiddenRows.map((a) => (
                <AccountCard key={a.id} a={a} reorder={false} canUp={false} canDown={false} onEdit={() => openAccount(a.id)} />
              ))}
            </div>
          </div>
        </div>
      ) : null}
      </div>
      {viewingId && !editingId ? (
        <AccountDetail
          account={accounts.find((a) => a.id === viewingId) ?? null}
          onClose={() => setViewingId(null)}
          onEdit={() => setEditingId(viewingId)}
        />
      ) : null}
      <AccountEditor
        key={editingId ?? "closed"}
        open={editingId !== null}
        account={editingId && editingId !== "new" ? accounts.find((a) => a.id === editingId) ?? null : null}
        onClose={() => setEditingId(null)}
      />
    </div>
  );
}

function AssetSection({
  label,
  total,
  currencyHint,
  children,
  enter,
  dropGroup,
}: {
  label: string;
  total: number;
  currencyHint: MoneyUnit;
  children: ReactNode;
  enter?: boolean;
  dropGroup?: AccountGroup;
}) {
  return (
    <div className={cn("mb-5", enter && "rt-enter")} data-drop-group={dropGroup}>
      <div className="flex items-baseline justify-between px-5 pb-2">
        <h2 className="text-sm font-medium text-muted">{label}</h2>
        <span className="text-xs tabular-nums text-muted">{money(total, currencyHint)}</span>
      </div>
      <div className="space-y-2 px-4">{children}</div>
    </div>
  );
}

function AccountCard({
  a,
  reorder,
  native,
  canUp,
  canDown,
  drag,
  consumeClick,
  onEdit,
}: {
  a: Account;
  reorder: boolean;
  native?: boolean;
  canUp: boolean;
  canDown: boolean;
  drag?: {
    onPointerDown: (e: ReactPointerEvent) => void;
    onContextMenu: (e: ReactMouseEvent) => void;
  };
  consumeClick?: () => boolean;
  onEdit: () => void;
}) {
  const locale = useUi((s) => s.locale);
  const kid = useUi((s) => s.accessMode) === "kid";
  const t = useT();
  const move = useApp((s) => s.moveAccount);
  const moveTo = useApp((s) => s.moveAccountToGroup);
  const rates = useApp((s) => s.fxRates);
  const groupLabels: Record<AccountGroup, string> = {
    cash: t.assets.cash,
    credit: t.assets.credit,
    assets: t.assets.investments,
    housing: t.assets.housing,
    loyalty: t.assets.loyalty,
  };
  const typeLabel = ACCOUNT_TYPE_OPTIONS.find((o) => o.id === a.type);
  const groupLabel = a.type === "fx" ? t.assets.foreign : groupLabels[a.group];
  const tone = TYPE_TONE[a.type] ?? "bg-accent-soft text-accent";
  const negative = a.balance < 0;
  return (
    <div
      data-drag-id={drag ? a.id : undefined}
      className={cn(
        "flex items-stretch overflow-hidden rounded-2xl bg-elevated shadow-[0_6px_18px_rgba(15,23,42,0.05)]",
        reorder && !native && "icon-wiggle",
      )}
      {...(native ? drag : undefined)}
    >
      <button
        type="button"
        className="tr-press flex min-w-0 flex-1 items-center gap-3 px-3 py-3 text-left"
        {...(native ? undefined : drag)}
        onClick={() => {
          if (consumeClick?.()) return;
          if (reorder) return;
          onEdit();
        }}
      >
        <span className={cn("grid size-11 shrink-0 place-items-center rounded-2xl", tone)}>
          <TypeGlyph type={a.type} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{pickName(locale, a.name, a.nameZh)}</span>
          <span className="mt-0.5 block truncate text-[11px] text-muted">
            {groupLabel}
            {typeLabel ? ` · ${locale === "zh-HK" ? typeLabel.zh : typeLabel.en}` : ""}
            {a.currency !== "HKD" ? ` · ${a.currency}` : ""}
            {a.hidden ? ` · ${t.assets.hidden}` : ""}
            {!countsInNetWorth(a) && a.type !== "miles" ? ` · ${t.assets.excluded}` : ""}
          </span>
        </span>
        <AmountWithHkd
          amount={a.balance}
          currency={a.currency}
          rates={rates}
          className={cn("text-base font-semibold", negative ? "text-expense" : "")}
        />
      </button>
      {reorder && native ? (
        <span data-reorder-handle aria-label={t.common.reorder} className="grid w-11 shrink-0 touch-none place-items-center text-faint">
          <GripVertical className="size-5" />
        </span>
      ) : reorder ? (
        <div className="flex flex-col justify-center gap-1 border-l border-line px-1 py-1">
          <select
            aria-label={t.assets.moveTo}
            value={a.type === "fx" ? "fx" : a.group}
            onChange={(e) => void moveTo(a.id, e.target.value as AccountGroup | "fx")}
            className="h-8 max-w-[5.5rem] rounded-md bg-background px-1 text-[10px] text-accent outline-none"
          >
            {(kid ? (["cash", "credit"] as AccountGroup[]) : (Object.keys(groupLabels) as AccountGroup[])).map((g) => (
              <option key={g} value={g}>
                {groupLabels[g]}
              </option>
            ))}
            <option value="fx">{t.assets.foreign}</option>
          </select>
          <button type="button" aria-label={t.common.moveUp} disabled={!canUp} className="tr-press grid size-8 place-items-center text-accent disabled:text-faint" onClick={() => void move(a.id, -1)}>
            <ChevronUp className="size-5" />
          </button>
          <button type="button" aria-label={t.common.moveDown} disabled={!canDown} className="tr-press grid size-8 place-items-center text-accent disabled:text-faint" onClick={() => void move(a.id, 1)}>
            <ChevronDown className="size-5" />
          </button>
        </div>
      ) : null}
    </div>
  );
}


function AccountDetail({
  account,
  onClose,
  onEdit,
}: {
  account: Account | null;
  onClose: () => void;
  onEdit: () => void;
}) {
  const t = useT();
  const locale = useUi((s) => s.locale);
  const setTx = useUi((s) => s.setTxDetailId);
  const openAdd = useUi((s) => s.openAdd);
  const txs = useApp((s) => s.transactions);
  const rates = useApp((s) => s.fxRates);
  if (!account) return null;
  const rows = txs
    .filter((x) => x.accountId === account.id || x.toAccountId === account.id)
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  const typeLabel = ACCOUNT_TYPE_OPTIONS.find((o) => o.id === account.type);
  const groupLabel =
    account.group === "cash"
      ? t.assets.cash
      : account.group === "credit"
        ? t.assets.credit
        : account.group === "assets"
          ? t.assets.investments
          : account.group === "housing"
            ? t.assets.housing
            : t.assets.loyalty;
  return (
    <Overlay open onClose={onClose} variant="page">
      <header className="flex items-center justify-between px-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <button type="button" className="tr-press h-11 min-w-11 px-2 text-sm text-accent" onClick={onClose}>
          {t.common.back}
        </button>
        <h1 className="min-w-0 flex-1 truncate text-center text-base font-semibold">{pickName(locale, account.name, account.nameZh)}</h1>
        <button type="button" className="tr-press h-11 min-w-11 px-2 text-sm font-medium text-accent" onClick={onEdit}>
          {t.common.edit}
        </button>
      </header>
      <div className="rt-enter mx-4 mb-4 mt-2 rounded-xl bg-elevated px-4 py-4">
        <div className="text-xs text-muted">
          {groupLabel}
          {typeLabel ? ` · ${locale === "zh-HK" ? typeLabel.zh : typeLabel.en}` : ""}
        </div>
        <div className="mt-1">
          <AmountWithHkd amount={account.balance} currency={account.currency} rates={rates} align="start" className="text-2xl font-semibold" />
        </div>
        {account.hidden ? <div className="mt-1 text-xs text-muted">{t.assets.hidden}</div> : null}
        <button
          type="button"
          className="tr-press mt-3 h-11 w-full rounded-xl bg-accent text-sm font-semibold text-on-accent"
          onClick={() => openAdd(account.currency === "MILES" || account.type === "miles" ? "miles" : "expense", account.id)}
        >
          {t.assets.addTx}
        </button>
      </div>
      <TxGroupedList txs={rows} onClick={(tx) => setTx(tx.id)} empty={t.assets.noTransactions} showMonthTotal accountId={account.id} />
    </Overlay>
  );
}

function AccountEditor({ open, account, onClose }: { open: boolean; account: Account | null; onClose: () => void }) {
  const t = useT();
  const locale = useUi((s) => s.locale);
  const kid = useUi((s) => s.accessMode) === "kid";
  const accounts = useApp((s) => s.accounts);
  const mortgage = useApp((s) => s.mortgage);
  const add = useApp((s) => s.addAccount);
  const update = useApp((s) => s.updateAccount);
  const remove = useApp((s) => s.deleteAccount);
  const txs = useApp((s) => s.transactions);
  const recurring = useApp((s) => s.recurring);
  const deposits = useApp((s) => s.deposits);
  const updateMortgage = useApp((s) => s.updateMortgage);
  const properties = accounts.filter((x) => x.type === "property" && x.id !== account?.id);
  const loans = accounts.filter((x) => (x.type === "mortgage" || x.type === "loan") && x.id !== account?.id);
  const [name, setName] = useState(account ? pickName(locale, account.name, account.nameZh) : "");
  const [type, setType] = useState<AccountType>(account?.type ?? "current");
  const [group, setGroup] = useState<AccountGroup>(account?.group ?? groupForType(account?.type ?? "current"));
  const [currency, setCurrency] = useState<MoneyUnit>(account?.currency ?? "HKD");
  const [bal, setBal] = useState(account ? String(account.balance) : "0");
  const [notes, setNotes] = useState(account ? pickName(locale, account.notes ?? "", account.notesZh ?? "") : "");
  const [include, setInclude] = useState(account?.includeInNetWorth ?? true);
  const [hidden, setHidden] = useState(account?.hidden ?? false);
  const [linkedId, setLinkedId] = useState(
    account?.linkedAccountId ?? (account?.type === "mortgage" ? mortgage?.propertyAccountId ?? "" : ""),
  );
  const [stockBook, setStockBook] = useState(account?.stockBook ?? "");
  const [basis, setBasis] = useState<BalanceBasis>(account?.balanceBasis ?? "unverified");
  const [ownership, setOwnership] = useState<"sole" | "joint">(account?.ownership ?? "sole");
  const [planningAvail, setPlanningAvail] = useState<NonNullable<Account["planningAvailability"]> | "">(
    account?.planningAvailability ?? "",
  );
  const [extra, setExtra] = useState<"note" | null>(null);
  const [pad, setPad] = useState(!account);
  const [more, setMore] = useState(false);

  function dismissPad() {
    setPad(false);
  }

  function pickGroup(next: AccountGroup | "fx") {
    dismissPad();
    if (next === "fx") {
      setGroup("cash");
      setType("fx");
      if (currency === "MILES") setCurrency("USD");
      return;
    }
    setGroup(next);
    const keep = type !== "fx" && typesInGroup(next).includes(type);
    const nextType = keep ? type : typesInGroup(next).filter((id) => id !== "fx")[0] ?? typesInGroup(next)[0];
    setType(nextType);
    if (nextType === "miles") setCurrency("MILES");
    else if (currency === "MILES") setCurrency("HKD");
  }

  async function save() {
    const n = name.trim() || (locale === "zh-HK" ? "帳戶" : "Account");
    const wasDebt = account ? isDebtAccount(account) : false;
    const nowDebt = isDebtAccount({ type });
    let balance = resolveSignedAmountInput(bal);
    if (wasDebt && !nowDebt && balance < 0) balance = Math.abs(balance);
    if (!wasDebt && nowDebt && balance > 0) balance = -Math.abs(balance);
    const group = groupForType(type);
    const row: Account = {
      id: account?.id ?? newId(),
      name: n,
      nameZh: n,
      type,
      currency: type === "miles" ? "MILES" : currency === "MILES" ? "HKD" : currency,
      balance,
      includeInNetWorth: type === "miles" ? false : groupForType(type) === "cash" ? true : include,
      group,
      hidden,
      notes: notes || undefined,
      notesZh: notes || undefined,
      sortOrder: account?.group === group ? account.sortOrder : nextSortOrder(accounts, group),
      linkedAccountId: type === "mortgage" || type === "loan" || type === "property" ? linkedId || undefined : undefined,
      expectedReturn: account?.expectedReturn,
      retireInclude: account?.retireInclude,
      stockBook: type === "investment" && stockBook ? (stockBook as Account["stockBook"]) : undefined,
      holdingSync: type === "investment" ? stockBook !== "" : account?.holdingSync,
      balanceBasis: basis,
      ownership,
      planningAvailability: planningAvail || undefined,
    };
    if (account) await update(row);
    else await add(row);
    if (mortgage && (row.type === "mortgage" || row.type === "loan") && row.id === mortgage.accountId) {
      await updateMortgage({
        ...mortgage,
        propertyAccountId: row.linkedAccountId,
        outstanding: Math.abs(row.balance),
        accountId: row.id,
      });
    } else if (mortgage && row.type === "property" && row.linkedAccountId === mortgage.accountId) {
      await updateMortgage({ ...mortgage, propertyAccountId: row.id });
    }
    onClose();
  }

  const linkOptions = type === "property" ? loans : type === "mortgage" || type === "loan" ? properties : [];
  const ccy = (type === "miles" || currency === "MILES" ? "HKD" : currency) as Currency;
  const groupChips: { id: AccountGroup | "fx"; label: string }[] = kid
    ? [
        { id: "cash", label: t.assets.cash },
        { id: "credit", label: t.assets.credit },
        { id: "fx", label: t.assets.foreign },
      ]
    : [
        { id: "cash", label: t.assets.cash },
        { id: "credit", label: t.assets.credit },
        { id: "assets", label: t.assets.investments },
        { id: "housing", label: t.assets.housing },
        { id: "fx", label: t.assets.foreign },
      ];
  const groupChipValue: AccountGroup | "fx" = type === "fx" ? "fx" : group;
  const subtypeOptions = typesInGroup(group)
    .filter((id) => id !== "fx" && id !== "miles")
    .map((id) => {
      const o = ACCOUNT_TYPE_OPTIONS.find((x) => x.id === id)!;
      return { id, label: locale === "zh-HK" ? o.zh : o.en };
    });

  return (
    <Overlay open={open} onClose={onClose} variant="page">
      <ComposerShell
        header={<ComposerHeader onClose={onClose} onSave={() => void save()} title={account ? t.common.edit : t.assets.addAccount} />}
        keypad={
          type === "miles" || !pad ? null : (
            <ActiveKeypad
              field="amount"
              amount={bal}
              dest=""
              principal=""
              interest=""
              setAmount={setBal}
              setDest={() => undefined}
              setPrincipal={() => undefined}
              setInterest={() => undefined}
              currency={ccy}
              onCurrency={(c) => setCurrency(c)}
            />
          )
        }
      >
        <div className="rt-enter flex flex-wrap gap-1.5 border-b border-line px-4 py-3" onClick={dismissPad}>
          {groupChips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={() => pickGroup(chip.id)}
              className={cn(
                "rt-chip-pill tr-press min-h-11 rounded-full px-3 text-xs font-medium",
                groupChipValue === chip.id ? "bg-accent text-on-accent" : "bg-elevated text-muted",
              )}
            >
              {chip.label}
            </button>
          ))}
        </div>
        <div className="rt-enter" onFocusCapture={dismissPad} onClick={dismissPad}>
          <TextLine value={name} onChange={setName} placeholder={t.assets.name} />
        </div>
        {type === "fx" ? null : (
          <div className="rt-enter" onClick={dismissPad} onFocusCapture={dismissPad}>
            <SelectLine
              label={t.assets.subtype}
              value={type}
              onChange={(v) => {
                const next = v as AccountType;
                setType(next);
                setGroup(groupForType(next));
                if (next === "miles") setCurrency("MILES");
                else if (currency === "MILES") setCurrency("HKD");
              }}
              options={subtypeOptions}
            />
          </div>
        )}
        <LineRow
          label={t.assets.balance}
          amount={bal}
          currency={currency}
          active={pad && type !== "miles"}
          onFocusAmount={() => {
            if (type !== "miles") setPad(true);
          }}
        />
        <button
          type="button"
          className="tr-press flex h-11 min-h-11 w-full items-center justify-center text-sm text-accent"
          onClick={() => {
            dismissPad();
            setMore((v) => !v);
          }}
        >
          {more ? t.reports.raHideMore : t.reports.raMore}
        </button>
        <div className={cn("rt-fold", more && "rt-fold-open")}>
          <div className="rt-fold-inner" onFocusCapture={dismissPad} onClick={dismissPad}>
            <SelectLine
              label={t.assets.basis}
              value={basis}
              onChange={(v) => setBasis(v as BalanceBasis)}
              options={[
                { id: "unverified", label: t.assets.basisUnverified },
                { id: "available_ex_deposits", label: t.assets.basisAvailable },
                { id: "bank_total_incl_deposits", label: t.assets.basisBankTotal },
                { id: "holdings_derived", label: t.assets.basisHoldings },
              ]}
            />
            <p className="px-4 pb-2 text-[11px] leading-4 text-muted">{t.assets.basisHint}</p>
            <SelectLine
              label={t.assets.ownership}
              value={ownership}
              onChange={(v) => setOwnership(v === "joint" ? "joint" : "sole")}
              options={[
                { id: "sole", label: t.assets.ownershipSole },
                { id: "joint", label: t.assets.ownershipJoint },
              ]}
            />
            {kid ? null : (
              <>
                <SelectLine
                  label={t.assets.planningAvail}
                  value={planningAvail}
                  onChange={(v) => setPlanningAvail(v as typeof planningAvail)}
                  options={[
                    { id: "", label: t.common.none },
                    { id: "full_household", label: t.assets.planningAvailFull },
                    { id: "haircut_50", label: t.assets.planningAvailHaircut },
                    { id: "custom", label: t.assets.planningAvailCustom },
                  ]}
                />
                <p className="px-4 pb-2 text-[11px] leading-4 text-muted">{t.assets.planningAvailHint}</p>
              </>
            )}
            {type === "miles" ? null : (
              <label className="flex min-h-12 items-center justify-between gap-3 border-b border-line px-4">
                <span className="text-sm">{t.assets.include}</span>
                <input type="checkbox" className="size-5" checked={include} onChange={(e) => setInclude(e.target.checked)} />
              </label>
            )}
            <label className="flex min-h-12 items-center justify-between gap-3 border-b border-line px-4">
              <span className="text-sm">{t.assets.hideAccount}</span>
              <input type="checkbox" className="size-5" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />
            </label>
            {kid ? null : linkOptions.length ? (
              <SelectLine
                label={type === "property" ? t.assets.linkedLoan : t.assets.linkedProperty}
                value={linkedId}
                onChange={setLinkedId}
                options={[{ id: "", label: t.common.none }, ...linkOptions.map((x) => ({ id: x.id, label: pickName(locale, x.name, x.nameZh) }))]}
              />
            ) : null}
            {kid || type !== "investment" ? null : (
              <SelectLine
                label={t.holdings.book}
                value={stockBook}
                onChange={setStockBook}
                options={[
                  { id: "", label: t.holdings.bookNone },
                  { id: "hk", label: t.holdings.bookHk },
                  { id: "us", label: t.holdings.bookUs },
                  { id: "all", label: t.holdings.bookAll },
                ]}
              />
            )}
            {kid ? null : (
              <ExtraIconBar
                extra={extra}
                onExtra={(v) => setExtra(v === "note" ? "note" : extra)}
                noteOn={!!notes}
                noteValue={notes}
                onNoteChange={setNotes}
              />
            )}
          </div>
        </div>
        {account &&
        !txs.some((tx) => tx.accountId === account.id || tx.toAccountId === account.id) &&
        !recurring.some((r) => r.accountId === account.id || r.toAccountId === account.id) &&
        !deposits.some((d) => d.accountId === account.id) ? (
          <button
            type="button"
            className="tr-press mx-4 mt-4 mb-4 h-12 rounded-xl bg-expense-soft text-sm font-semibold text-expense"
            onClick={async () => {
              const ok = await remove(account.id);
              toast(ok ? t.assets.removed : t.assets.removeBlocked);
              if (ok) onClose();
            }}
          >
            {t.assets.remove}
          </button>
        ) : null}
      </ComposerShell>
    </Overlay>
  );
}
