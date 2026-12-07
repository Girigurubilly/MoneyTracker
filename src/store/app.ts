import { create } from "zustand";
import { getDb } from "@/lib/idb";
import type {
  Account,
  AccountGroup,
  AdhocBudget,
  Allowance,
  Budget,
  BudgetTargetMode,
  Category,
  Currency,
  FxRate,
  Goal,
  Mortgage,
  OneOff,
  Recurring,
  TimeSaving,
  PromoSaving,
  Transaction,
  Trip,
  WishItem,
  YearlyPlan,
  Holding,
  RetirementAccount,
  RetirementAssetAccess,
  RetirementLifePlan,
} from "@/lib/types";
import { defaultTypeForGroup, groupForType } from "@/lib/types";
import { applyAnnuityTerms, blankRetirementAccount } from "@/lib/calc/mpf";
import type { RetirementInputs } from "@/lib/calc/retirement";
import type { MetaRow, SnapshotRow } from "@/lib/idb";
import {
  accounts as seedAccounts,
  allowances as seedAllowances,
  budgets as seedBudgets,
  buildSample,
  categories as seedCategories,
  goals as seedGoals,
  mortgage as seedMortgage,
  oneOffs as seedOneOffs,
  retirement as seedRetirement,
  wishlist as seedWishlist,
  annualTravelBudget as seedTravelBudget,
} from "@/lib/mock";
import { applyAutoTrip, patchAutoTrips } from "@/lib/calc/trips";
import { readTripEditedAt, readTripLibrary, writeTripLibrary } from "@/lib/trip-library";
import { netWorthNow } from "@/lib/calc/networth";
import { marathonMonthlyInterest } from "@/lib/calc/marathon";
import { fetchLiveFx } from "@/lib/calc/fx";
import { applyHoldingBalances, assignHoldingBook, mergeHoldings, parseHoldingsFile } from "@/lib/holdings";
import { extractPromoDeposits, migrateBalanceBasis } from "@/lib/calc/fc-baseline";
import { clearHoldingMoveCache, fetchHoldingQuotes, inferredQuoteCurrency, quoteKey, quoteToCurrency } from "@/lib/quotes";
import { chargedDayOf, chargedIso, inferLivingRegular, isExpenseRegular } from "@/lib/calc/budget";
import { applyYearlyDefaultsToPlans, emptyYearlyPlan, monthSpendCapOnOpen } from "@/lib/calc/deposits";
import { isMortgageInterestCategory, isMortgagePrincipalCategory, missingMortgageLeaf, travelCategoryPatch, travelThemedIds } from "@/lib/categories";
import { accountsInGroup, countCashInNetWorth, nextSortOrder } from "@/lib/accounts";
import { applyTxRules } from "@/lib/tx-rules";
import { applyDeltas, balanceDeltas, monthKey } from "@/lib/calc/ledger";
import { todayISO, plannedIsDue } from "@/lib/format";
import { adhocFromTx, collapsePostedAdhocTwins, findPairedAdhoc, findPairedTx, isOneOffTx, txFromAdhoc } from "@/lib/adhoc-link";
import { MONTH_TOTAL_BUDGET_ID } from "@/lib/types";

export type AppSnapshot = {
  schemaVersion: number;
  exportedAt: string;
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  recurring: Recurring[];
  budgets: Budget[];
  trips: Trip[];
  goals: Goal[];
  mortgage: Mortgage[];
  retirement: (RetirementInputs & { id: string })[];
  allowances: Allowance[];
  oneOffs: OneOff[];
  fxRates: FxRate[];
  snapshots: SnapshotRow[];
  annualTravelBudget: number;
  adhocBudgets?: AdhocBudget[];
  deposits?: TimeSaving[];
  promoSavings?: PromoSaving[];
  yearlyPlans?: YearlyPlan[];
  wishlist?: WishItem[];
  holdings?: Holding[];
  retirementAccounts?: RetirementAccount[];
  retirementAssetAccess?: RetirementAssetAccess[];
  lifePlan?: RetirementLifePlan[];
  defaultCurrency?: Currency;
  budgetTargetMode?: BudgetTargetMode;
  depositCategoryId?: string;
  lastFxSyncAt?: string;
  fcConfirmedFacts?: string[];
  fcOpenGaps?: string[];
  tripLibrary?: import("@/lib/trip-library").TripLibrary;
};

function idb() {
  const d = getDb();
  if (!d) throw new Error("IndexedDB unavailable");
  return d;
}

let reorderQueue: Promise<unknown> = Promise.resolve();
function enqueueReorder(job: () => Promise<void>): Promise<void> {
  const run = reorderQueue.then(job, job);
  reorderQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function persistTripLinks(get: () => AppState, set: (p: Partial<AppState>) => void) {
  const next = patchAutoTrips(get().transactions, get().trips, travelCategoryIds(get));
  const changed = next.filter((tx, i) => tx !== get().transactions[i]);
  if (!changed.length) return;
  await idb().transaction("rw", [idb().transactions], async () => {
    for (const tx of changed) await idb().transactions.put(tx);
  });
  set({ transactions: next });
}

async function writeMeta(
  patch: Partial<Omit<MetaRow, "key">>,
  fallback: { annualTravelBudget: number; defaultCurrency: Currency },
): Promise<void> {
  const prev = await idb().meta.get("settings");
  await idb().meta.put({
    key: "settings",
    annualTravelBudget: patch.annualTravelBudget ?? prev?.annualTravelBudget ?? fallback.annualTravelBudget,
    schemaVersion: patch.schemaVersion ?? prev?.schemaVersion ?? 3,
    seededAt: "seededAt" in patch ? patch.seededAt : prev?.seededAt,
    defaultCurrency: patch.defaultCurrency ?? prev?.defaultCurrency ?? fallback.defaultCurrency,
    lastFxSyncAt: "lastFxSyncAt" in patch ? patch.lastFxSyncAt : prev?.lastFxSyncAt,
    budgetTargetMode: patch.budgetTargetMode ?? prev?.budgetTargetMode ?? "all",
    budgetCapMonth: "budgetCapMonth" in patch ? patch.budgetCapMonth : prev?.budgetCapMonth,
    depositCategoryId: "depositCategoryId" in patch ? patch.depositCategoryId : prev?.depositCategoryId,
    fcConfirmedFacts: "fcConfirmedFacts" in patch ? patch.fcConfirmedFacts : prev?.fcConfirmedFacts,
    fcOpenGaps: "fcOpenGaps" in patch ? patch.fcOpenGaps : prev?.fcOpenGaps,
  });
}

function nid(): string {
  return crypto.randomUUID();
}

export function newId(): string {
  return nid();
}

type Dispatchers = {
  addTransaction: (partial: Omit<Transaction, "id"> & { id?: string }) => Promise<Transaction>;
  undoLastTransaction: () => Promise<Transaction | undefined>;
  updateTransaction: (tx: Transaction, previous?: Transaction) => Promise<void>;
  deleteTransaction: (id: string) => Promise<Transaction | undefined>;
  addAccount: (a: Account) => Promise<void>;
  updateAccount: (a: Account) => Promise<void>;
  deleteAccount: (id: string) => Promise<boolean>;
  moveAccount: (id: string, dir: number) => Promise<void>;
  reorderAccounts: (ids: string[]) => Promise<void>;
  moveAccountToGroup: (id: string, group: AccountGroup | "fx") => Promise<void>;
  placeAccount: (id: string, group: AccountGroup, beforeId: string | null) => Promise<void>;
  addCategory: (c: Category) => Promise<void>;
  updateCategory: (c: Category) => Promise<void>;
  reorderCategories: (ids: string[]) => Promise<void>;
  reorderBudgets: (ids: string[]) => Promise<void>;
  deleteCategory: (id: string) => Promise<void>;
  updateMortgage: (m: Mortgage) => Promise<void>;
  updateRetirement: (r: RetirementInputs & { id: string }) => Promise<void>;
  updateBudget: (b: Budget) => Promise<void>;
  deleteBudget: (id: string) => Promise<void>;
  addTrip: (t: Trip) => Promise<void>;
  updateTrip: (t: Trip) => Promise<void>;
  deleteTrip: (id: string) => Promise<void>;
  addRecurring: (r: Recurring) => Promise<void>;
  updateRecurring: (r: Recurring) => Promise<void>;
  deleteRecurring: (id: string) => Promise<void>;
  setFxRates: (rows: FxRate[]) => Promise<void>;
  refreshFx: () => Promise<void>;
  setAnnualTravel: (n: number) => Promise<void>;
  setDefaultCurrency: (c: Currency) => Promise<void>;
  setBudgetTargetMode: (m: BudgetTargetMode) => Promise<void>;
  setDepositCategory: (id: string) => Promise<void>;
  addAllowance: (a: Allowance) => Promise<void>;
  updateAllowance: (a: Allowance) => Promise<void>;
  deleteAllowance: (id: string) => Promise<void>;
  addAdhocBudget: (a: AdhocBudget) => Promise<void>;
  updateAdhocBudget: (a: AdhocBudget) => Promise<void>;
  deleteAdhocBudget: (id: string, opts?: { keepPosted?: boolean }) => Promise<void>;
  addDeposit: (partial: Omit<TimeSaving, "id"> & { id?: string }) => Promise<TimeSaving>;
  updateDeposit: (row: TimeSaving) => Promise<void>;
  deleteDeposit: (id: string) => Promise<void>;
  upsertPromoSaving: (row: PromoSaving) => Promise<void>;
  deletePromoSaving: (id: string) => Promise<void>;
  setFcNotes: (confirmedFacts: string[], openGaps: string[]) => Promise<void>;
  syncPromoFromDeposits: () => Promise<void>;
  setYearlyCell: (year: number, month0: number, field: "salary" | "other" | "expense", value: number) => Promise<void>;
  setYearlyDefaultsYear: (year: number, defaults: { salary: number; expense: number }) => Promise<void>;
  addWishItem: (row: WishItem) => Promise<void>;
  updateWishItem: (row: WishItem) => Promise<void>;
  deleteWishItem: (id: string) => Promise<void>;
  upsertHolding: (row: Holding) => Promise<void>;
  deleteHolding: (id: string) => Promise<void>;
  importHoldingsText: (text: string, accountId?: string) => Promise<number>;
  refreshHoldingPrices: () => Promise<number>;
  setHoldingBook: (book: "hk" | "us", accountId: string) => Promise<void>;
  upsertRetirementAccount: (row: RetirementAccount) => Promise<void>;
  deleteRetirementAccount: (id: string) => Promise<void>;
  upsertRetirementAssetAccess: (row: RetirementAssetAccess) => Promise<void>;
  updateLifePlan: (row: RetirementLifePlan) => Promise<void>;
  replaceAll: (snap: AppSnapshot) => Promise<void>;
  exportSnapshot: () => AppSnapshot;
  resetSample: () => Promise<void>;
  clearAll: () => Promise<void>;
  realizePlanned: () => Promise<void>;
};

type AppState = {
  ready: boolean;
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  recurring: Recurring[];
  budgets: Budget[];
  trips: Trip[];
  goals: Goal[];
  mortgage: Mortgage | null;
  retirement: (RetirementInputs & { id: string }) | null;
  allowances: Allowance[];
  oneOffs: OneOff[];
  adhocBudgets: AdhocBudget[];
  deposits: TimeSaving[];
  promoSavings: PromoSaving[];
  yearlyPlans: YearlyPlan[];
  wishlist: WishItem[];
  holdings: Holding[];
  retirementAccounts: RetirementAccount[];
  retirementAssetAccess: RetirementAssetAccess[];
  lifePlan: RetirementLifePlan | null;
  lastPostedTxId?: string | null;
  fxRates: FxRate[];
  snapshots: SnapshotRow[];
  annualTravelBudget: number;
  defaultCurrency: Currency;
  budgetTargetMode: BudgetTargetMode;
  depositCategoryId?: string;
  lastFxSyncAt?: string;
  fcConfirmedFacts: string[];
  fcOpenGaps: string[];
  hydrate: () => Promise<void>;
} & Dispatchers;

async function loadAll(): Promise<Omit<AppState, keyof Dispatchers | "hydrate" | "ready">> {
  const [
    accounts,
    categories,
    transactions,
    recurring,
    budgets,
    trips,
    goals,
    mortgageRows,
    retirementRows,
    allowances,
    oneOffs,
    adhocBudgets,
    deposits,
    promoSavings,
    yearlyPlans,
    wishlist,
    fxRates,
    snapshots,
    meta,
    holdings,
    retirementAccounts,
    retirementAssetAccess,
    lifePlanRows,
  ] = await Promise.all([
    idb().accounts.toArray(),
    idb().categories.toArray(),
    idb().transactions.toArray(),
    idb().recurring.toArray(),
    idb().budgets.toArray(),
    idb().trips.toArray(),
    idb().goals.toArray(),
    idb().mortgage.toArray(),
    idb().retirement.toArray(),
    idb().allowances.toArray(),
    idb().oneOffs.toArray(),
    idb().adhocBudgets.toArray(),
    idb().deposits.toArray(),
    idb().promoSavings.toArray().catch(() => []),
    idb().yearlyPlans.toArray(),
    idb().wishlist.toArray(),
    idb().fxRates.toArray(),
    idb().snapshots.toArray(),
    idb().meta.get("settings"),
    idb().holdings.toArray(),
    idb().retirementAccounts.toArray().catch(() => []),
    idb().retirementAssetAccess.toArray().catch(() => []),
    idb().lifePlans.toArray().catch(() => []),
  ]);
  const collapsed = collapsePostedAdhocTwins(adhocBudgets);
  let nextTransactions = transactions;
  if (collapsed.dropped.length) {
    const rewires = new Map<string, string>();
    for (const drop of collapsed.dropped) {
      const keep = collapsed.rows.find((row) => row.id === drop.keepId);
      if (keep?.txId) rewires.set(keep.txId, keep.id);
    }
    nextTransactions = transactions.map((tx) => {
      const keepId = rewires.get(tx.id);
      if (!keepId || tx.adhocId === keepId) return tx;
      return { ...tx, adhoc: true, adhocId: keepId };
    });
    const changedTx = nextTransactions.filter((tx, i) => tx !== transactions[i]);
    await idb().transaction("rw", [idb().adhocBudgets, idb().transactions], async () => {
      for (const drop of collapsed.dropped) await idb().adhocBudgets.delete(drop.id);
      for (const row of collapsed.rows) {
        const prev = adhocBudgets.find((item) => item.id === row.id);
        if (!prev || prev.txId !== row.txId || prev.paidOn !== row.paidOn) await idb().adhocBudgets.put(row);
      }
      for (const tx of changedTx) await idb().transactions.put(tx);
    });
  }
  return {
    accounts,
    categories,
    transactions: nextTransactions,
    recurring,
    budgets,
    trips,
    goals,
    mortgage: mortgageRows[0] ?? null,
    retirement: retirementRows[0] ?? null,
    allowances,
    oneOffs,
    adhocBudgets: collapsed.rows,
    deposits,
    promoSavings: promoSavings ?? [],
    yearlyPlans,
    wishlist,
    holdings,
    retirementAccounts: retirementAccounts ?? [],
    retirementAssetAccess: retirementAssetAccess ?? [],
    lifePlan: lifePlanRows[0] ?? null,
    fxRates,
    snapshots,
    annualTravelBudget: meta?.annualTravelBudget ?? seedTravelBudget,
    defaultCurrency: meta?.defaultCurrency ?? "HKD",
    budgetTargetMode: meta?.budgetTargetMode === "regular" ? "regular" : "all",
    depositCategoryId: meta?.depositCategoryId,
    lastFxSyncAt: meta?.lastFxSyncAt,
    fcConfirmedFacts: meta?.fcConfirmedFacts ?? [],
    fcOpenGaps: meta?.fcOpenGaps ?? [],
  };
}

const emptyRetirement = {
  id: "base",
  currentAge: 0,
  retireAge: 65,
  deathAge: 90,
  monthlyIncomeNow: 0,
  monthlySpendNow: 0,
  targetMonthly: 0,
  preReturn: 0.05,
  postReturn: 0.035,
  inflation: 0.025,
  travelInRetirement: 0,
};

const DEMO_REV = "2";
const DEMO_REV_KEY = "hk-life-money-demo-rev";
const BLANK_KEY = "hk-life-money-blank";

function wantsBlankBook(): boolean {
  try {
    return localStorage.getItem(BLANK_KEY) === "1";
  } catch {
    return false;
  }
}

function markDemoReady(opts?: { onboard?: boolean }) {
  try {
    localStorage.setItem(DEMO_REV_KEY, DEMO_REV);
    localStorage.removeItem(BLANK_KEY);
    if (opts?.onboard !== false) localStorage.setItem("hk-life-money-onboarded", "1");
  } catch {
    /* ignore */
  }
}

function markBlankBook(): void {
  try {
    localStorage.setItem(BLANK_KEY, "1");
  } catch {
    /* ignore */
  }
}

async function seedDb(opts?: { onboard?: boolean }) {
  const sample = buildSample();
  const ret = { id: "base", ...seedRetirement };
  await idb().transaction("rw", idb().tables, async () => {
    await Promise.all(idb().tables.map((t) => t.clear()));
    await idb().accounts.bulkAdd(seedAccounts);
    await idb().categories.bulkAdd(seedCategories);
    await idb().transactions.bulkAdd(sample.transactions);
    await idb().recurring.bulkAdd(sample.recurring);
    await idb().budgets.bulkAdd(seedBudgets);
    await idb().trips.bulkAdd(sample.trips);
    await idb().goals.bulkAdd(seedGoals);
    await idb().mortgage.add(seedMortgage);
    await idb().retirement.add(ret);
    await idb().allowances.bulkAdd(seedAllowances);
    await idb().oneOffs.bulkAdd(seedOneOffs);
    await idb().deposits.bulkAdd(sample.deposits);
    await idb().promoSavings.bulkAdd(sample.promoSavings);
    await idb().holdings.bulkAdd(sample.holdings);
    await idb().yearlyPlans.bulkAdd(sample.yearlyPlans);
    await idb().wishlist.bulkAdd(seedWishlist);
    await idb().adhocBudgets.bulkAdd(sample.adhocBudgets);
    await idb().fxRates.bulkAdd(sample.fxRates);
    await idb().snapshots.bulkAdd(
      sample.netWorthSeries.map((s) => ({ month: s.month, net: s.value, assets: s.value + 2_858_240, liab: 2_858_240 })),
    );
    await idb().meta.put({
      key: "settings",
      annualTravelBudget: seedTravelBudget,
      schemaVersion: 3,
      seededAt: new Date().toISOString(),
      defaultCurrency: "HKD",
    });
  });
  markDemoReady(opts);
}

async function seedSkeleton() {
  const sample = buildSample();
  await idb().transaction("rw", idb().tables, async () => {
    await Promise.all(idb().tables.map((t) => t.clear()));
    await idb().categories.bulkAdd(seedCategories);
    await idb().fxRates.bulkAdd(sample.fxRates);
    await idb().retirement.add(emptyRetirement);
    await idb().budgets.add({
      id: MONTH_TOTAL_BUDGET_ID,
      label: "Monthly total",
      labelZh: "本月總額",
      monthly: 0,
      spent: 0,
    });
    await idb().meta.put({
      key: "settings",
      annualTravelBudget: 0,
      schemaVersion: 3,
      seededAt: new Date().toISOString(),
      defaultCurrency: "HKD",
    });
  });
}

function resolveDepositCategoryId(categories: Category[], stored?: string): string {
  if (stored && categories.some((c) => c.id === stored)) return stored;
  if (categories.some((c) => c.id === "interest-inc")) return "interest-inc";
  return categories.find((c) => c.kind === "income")?.id ?? "";
}

function interestTxFromDeposit(d: TimeSaving, today: string, existing?: Transaction, categoryId?: string): Transaction | null {
  if (!d.interest || d.interest <= 0 || !d.endDate) return null;
  return {
    id: existing?.id ?? nid(),
    type: "income",
    amount: d.interest,
    currency: d.currency,
    accountId: d.accountId,
    categoryId: categoryId || existing?.categoryId || "interest-inc",
    date: d.endDate,
    payee: `${d.bank} deposit interest`,
    payeeZh: `${d.bank} 存款利息`,
    planned: existing && !existing.planned ? false : d.endDate > today,
    depositId: d.id,
  };
}

async function syncLinkedInterest(get: () => AppState, d: TimeSaving) {
  const today = todayISO();
  const existing = get().transactions.find((t) => t.depositId === d.id && !t.promoId);
  const categoryId = resolveDepositCategoryId(get().categories, get().depositCategoryId);
  const next = interestTxFromDeposit(d, today, existing, categoryId);
  if (!next) {
    if (existing?.planned) await get().deleteTransaction(existing.id);
    return;
  }
  if (existing) await get().updateTransaction({ ...existing, ...next, id: existing.id }, existing);
  else await get().addTransaction(next);
}

const promoSyncTail = new Map<string, Promise<void>>();

async function syncPromoInterest(get: () => AppState, row: PromoSaving) {
  if (!row.accountId) return;
  const today = todayISO();
  const months = marathonMonthlyInterest(row.residualHkd, row.rateSchedule);
  const adjustments = new Map((row.interestAdjustments ?? []).map((item) => [item.month, item.amount]));
  const categoryId = resolveDepositCategoryId(get().categories, get().depositCategoryId);
  const name = (row.nameZh || row.name || "Marathon").trim();
  const currency = row.currency ?? "HKD";
  const wanted = new Set<string>();
  for (const month of months) {
    const amount = adjustments.has(month.month) ? Number(adjustments.get(month.month)) : month.interest;
    const existing =
      get().transactions.find((t) => t.depositId === `${row.id}:${month.month}`) ??
      get().transactions.find((t) => t.promoId === row.id && t.date.slice(0, 7) === month.month);
    if (!(amount > 0)) {
      if (existing?.planned) await get().deleteTransaction(existing.id);
      continue;
    }
    wanted.add(month.month);
    const next: Transaction = {
      id: existing?.id ?? nid(),
      type: "income",
      amount,
      currency,
      accountId: row.accountId,
      categoryId: categoryId || existing?.categoryId || "interest-inc",
      date: existing && !existing.planned ? existing.date : month.date,
      payee: `${name} interest`,
      payeeZh: `${name} 利息`,
      planned: existing && !existing.planned ? false : month.date > today,
      depositId: `${row.id}:${month.month}`,
      promoId: row.id,
    };
    if (existing) await get().updateTransaction({ ...existing, ...next, id: existing.id }, existing);
    else await get().addTransaction(next);
  }
  for (const old of get().transactions.filter((t) => t.promoId === row.id)) {
    const accrual = old.depositId?.startsWith(`${row.id}:`) ? old.depositId.slice(row.id.length + 1) : old.date.slice(0, 7);
    if (wanted.has(accrual)) continue;
    if (old.planned) await get().deleteTransaction(old.id);
  }
}

function queuePromoInterest(get: () => AppState, row: PromoSaving) {
  const prev = promoSyncTail.get(row.id) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(() => syncPromoInterest(get, row));
  promoSyncTail.set(row.id, run);
  return run;
}

function scheduledFromRegular(r: Recurring, month: string, today: string, existingId?: string, date?: string): Transaction {
  const iso = date ?? chargedIso(month, chargedDayOf(r));
  return {
    id: existingId ?? nid(),
    type: r.type,
    amount: r.amount,
    currency: r.currency,
    accountId: r.accountId,
    toAccountId: r.toAccountId,
    destAmount: r.type === "transfer" ? (r.destAmount ?? r.amount) : undefined,
    categoryId: r.categoryId,
    date: iso,
    payee: r.label,
    payeeZh: r.labelZh,
    planned: iso > today,
    recurringId: r.id,
    countsAsExpense: r.countsAsExpense,
    housing: r.housing,
  };
}

async function upsertScheduledFor(r: Recurring) {
  const today = todayISO();
  const txs = await idb().transactions.toArray();
  if (r.frequency !== "monthly") {
    if (!r.nextDate || r.nextDate <= today) return;
    const existing = txs.find((t) => t.recurringId === r.id && t.date === r.nextDate);
    if (existing) return;
    const similar = txs.find(
      (t) => !t.planned && t.type === r.type && t.accountId === r.accountId && Math.abs(t.amount - r.amount) < 0.01 && t.date === r.nextDate,
    );
    if (similar) return;
    await idb().transactions.add(scheduledFromRegular(r, r.nextDate.slice(0, 7), today, undefined, r.nextDate));
    return;
  }
  const month = today.slice(0, 7);
  const iso = chargedIso(month, chargedDayOf(r));
  if (iso < today) return;
  const existing = txs.find((t) => t.recurringId === r.id && t.date.startsWith(month));
  if (existing && !existing.planned) return;
  if (!existing) {
    const similar = txs.find(
      (t) =>
        !t.planned &&
        t.type === r.type &&
        t.accountId === r.accountId &&
        Math.abs(t.amount - r.amount) < 0.01 &&
        t.date === iso,
    );
    if (similar) return;
  }
  const tx = scheduledFromRegular(r, month, today, existing?.id);
  if (existing) await idb().transactions.put({ ...existing, ...tx, id: existing.id });
  else await idb().transactions.add(tx);
}

function advanceNonMonthly(r: Recurring, from: string): string | null {
  if (r.frequency === "monthly") return null;
  const [y, m, d] = from.split("-").map(Number);
  if (!y || !m) return null;
  if (r.frequency === "weekly") {
    const dt = new Date(y, m - 1, (d || 1) + 7);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
  }
  const add = r.frequency === "quarterly" ? 3 : r.frequency === "yearly" ? 12 : 0;
  if (!add) return null;
  const dt = new Date(y, m - 1 + add, 1);
  return chargedIso(`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`, d || 1);
}

async function postDuePlanned() {
  const now = new Date();
  const txs = await idb().transactions.toArray();
  const due = txs.filter((t) => t.planned && plannedIsDue(t.date, t.time, now));
  if (!due.length) return false;
  let accounts = await idb().accounts.toArray();
  const rates = await idb().fxRates.toArray();
  const regulars = await idb().recurring.toArray();
  await idb().transaction("rw", [idb().transactions, idb().accounts, idb().mortgage, idb().recurring], async () => {
    for (const tx of due) {
      const posted = { ...tx, planned: false };
      accounts = applyDeltas(accounts, balanceDeltas(posted, accounts, rates));
      await idb().transactions.put(posted);
      if (tx.recurringId) {
        const rec = regulars.find((r) => r.id === tx.recurringId);
        const nextDate = rec ? advanceNonMonthly(rec, tx.date) : null;
        if (rec && nextDate) {
          const patched = { ...rec, nextDate };
          const at = regulars.findIndex((r) => r.id === rec.id);
          if (at >= 0) regulars[at] = patched;
          await idb().recurring.put(patched);
        }
      }
    }
    for (const a of accounts) await idb().accounts.put(a);
    const m = (await idb().mortgage.toArray())[0] ?? null;
    const next = syncMortgageOutstanding(m, accounts);
    if (next) await idb().mortgage.put(next);
  });
  return true;
}

async function migrateAnnuityAllowances() {
  const rows = (await idb().allowances.toArray()).filter((a) => a.kind === "annuity");
  if (!rows.length) return;
  const accounts = await idb().retirementAccounts.toArray();
  const ids = new Set(accounts.map((a) => a.id));
  let hasPayout = accounts.some((a) => a.type === "ANNUITY" || a.type === "PENSION" || a.type === "QDAP");
  await idb().transaction("rw", [idb().allowances, idb().retirementAccounts], async () => {
    for (const a of rows) {
      const id = `ra-from-${a.id}`;
      if (a.monthly > 0 && !hasPayout && !ids.has(id)) {
        const years = a.payoutYears ?? (a.endAge != null ? Math.max(0, a.endAge - a.startAge) : 0);
        await idb().retirementAccounts.put(
          applyAnnuityTerms(
            { ...blankRetirementAccount("ANNUITY"), id, name: a.labelZh || a.label || "Annuity" },
            a.monthly,
            years,
            a.startAge,
          ),
        );
        hasPayout = true;
      }
      await idb().allowances.delete(a.id);
    }
  });
}

async function migrateBaselineRows(): Promise<void> {
  const [accounts, deposits, promo, rates] = await Promise.all([
    idb().accounts.toArray(),
    idb().deposits.toArray(),
    idb().promoSavings.toArray().catch(() => [] as PromoSaving[]),
    idb().fxRates.toArray(),
  ]);
  const nextAccounts = migrateBalanceBasis(accounts);
  const split = extractPromoDeposits(deposits, promo, rates, nextAccounts);
  const accountChanged = nextAccounts.some((a, i) => a !== accounts[i]);
  const depositChanged = split.deposits.length !== deposits.length;
  if (!accountChanged && !depositChanged && split.promo.length === promo.length) return;
  await idb().transaction("rw", [idb().accounts, idb().deposits, idb().promoSavings], async () => {
    if (accountChanged) {
      for (const a of nextAccounts) await idb().accounts.put(a);
    }
    if (depositChanged) {
      await idb().deposits.clear();
      if (split.deposits.length) await idb().deposits.bulkAdd(split.deposits);
    }
    if (split.promo.length !== promo.length) {
      await idb().promoSavings.clear();
      if (split.promo.length) await idb().promoSavings.bulkAdd(split.promo);
    }
  });
}

async function migrateAdhocFromPlannedTxs() {
  const txs = await idb().transactions.toArray();
  const regulars = await idb().recurring.toArray();
  const existing = await idb().adhocBudgets.toArray();
  const seen = new Set(existing.map((a) => `${a.date}|${a.amount}|${a.label}`));
  const candidates = txs.filter((t) => {
    if (!t.planned || t.recurringId || t.depositId || t.type === "miles" || t.type === "income" || t.type === "transfer") return false;
    const day = Number(t.date.slice(8, 10));
    return !regulars.some(
      (r) =>
        r.frequency === "monthly" &&
        r.type === t.type &&
        r.accountId === t.accountId &&
        Math.abs(r.amount - t.amount) < 0.01 &&
        chargedDayOf(r) === day,
    );
  });
  if (candidates.length) {
    await idb().transaction("rw", [idb().transactions, idb().adhocBudgets], async () => {
      for (const tx of candidates) {
        const key = `${tx.date}|${tx.amount}|${tx.payee}`;
        if (!seen.has(key)) {
          await idb().adhocBudgets.put({
            id: tx.id,
            label: tx.payee,
            labelZh: tx.payeeZh,
            amount: Math.abs(tx.amount),
            currency: tx.currency,
            month: tx.date.slice(0, 7),
            date: tx.date,
          });
          seen.add(key);
        }
        await idb().transactions.delete(tx.id);
      }
    });
  }
  for (const a of await idb().adhocBudgets.toArray()) {
    const day = Number(a.date.slice(8, 10));
    const match = regulars.some(
      (r) =>
        r.frequency === "monthly" &&
        isExpenseRegular(r) &&
        Math.abs(r.amount - a.amount) < 0.01 &&
        chargedDayOf(r) === day &&
        (r.label === a.label || r.labelZh === a.labelZh),
    );
    if (match) await idb().adhocBudgets.delete(a.id);
  }
}

async function syncRegularSchedules() {
  const rows = await idb().recurring.toArray();
  for (const r of rows) await upsertScheduledFor(r);
}


async function ensureTravelCategories() {
  const cats = await idb().categories.toArray();
  const [txs, recurring, budgets, adhoc, wishes, meta] = await Promise.all([
    idb().transactions.toArray(),
    idb().recurring.toArray(),
    idb().budgets.toArray(),
    idb().adhocBudgets.toArray(),
    idb().wishlist.toArray(),
    idb().meta.get("settings"),
  ]);
  const used = new Set<string>();
  for (const row of [...txs, ...recurring, ...budgets, ...adhoc, ...wishes]) {
    if (row.categoryId) used.add(row.categoryId);
  }
  if (meta?.depositCategoryId) used.add(meta.depositCategoryId);
  const { add, removeIds } = travelCategoryPatch(cats, seedCategories, used);
  if (!add.length && !removeIds.length) return;
  await idb().transaction("rw", idb().categories, async () => {
    for (const id of removeIds) await idb().categories.delete(id);
    for (const row of add) {
      if (await idb().categories.get(row.id)) continue;
      await idb().categories.add(row);
    }
  });
}

async function ensureMortgageCategories() {
  const cats = await idb().categories.toArray();
  let housing =
    cats.find((c) => c.id === "p-housing") ??
    cats.find((c) => !c.parentId && /房屋|housing|居住/i.test(`${c.name} ${c.nameZh}`));
  if (!housing) {
    const row = seedCategories.find((c) => c.id === "p-housing");
    if (row) {
      await idb().categories.add(row);
      housing = row;
    }
  }
  const parentId = housing?.id;
  if (missingMortgageLeaf(cats, "principal")) {
    const row = seedCategories.find((c) => c.id === "mortgage-p");
    if (row) await idb().categories.add({ ...row, parentId: parentId ?? row.parentId });
  }
  if (missingMortgageLeaf(cats, "interest")) {
    const row = seedCategories.find((c) => c.id === "mortgage-i");
    if (row) await idb().categories.add({ ...row, parentId: parentId ?? row.parentId });
  }
  if (parentId) {
    const latest = await idb().categories.toArray();
    for (const c of latest) {
      if (c.parentId === parentId) continue;
      if (!isMortgagePrincipalCategory(c) && !isMortgageInterestCategory(c)) continue;
      await idb().categories.put({ ...c, parentId });
    }
  }
}

async function ensureRegularLiving() {
  const cats = await idb().categories.toArray();
  const rows = await idb().recurring.toArray();
  for (const r of rows) {
    if (typeof r.living === "boolean") continue;
    if (!inferLivingRegular(r, cats)) continue;
    await idb().recurring.put({ ...r, living: true });
  }
}

async function bulkChunk<T>(add: (rows: T[]) => Promise<unknown>, rows: T[], size = 800) {
  for (let i = 0; i < rows.length; i += size) await add(rows.slice(i, i + size));
}

function syncMortgageOutstanding(m: Mortgage | null, accounts: Account[], destId?: string): Mortgage | null {
  if (!m) return m;
  const dest = destId ? accounts.find((a) => a.id === destId) : undefined;
  const loan =
    (dest && (dest.type === "mortgage" || dest.type === "loan") ? dest : undefined) ??
    accounts.find((a) => a.id === m.accountId) ??
    accounts.find((a) => a.type === "mortgage");
  if (!loan) return m;
  const outstanding = Math.abs(loan.balance);
  if (outstanding === m.outstanding && loan.id === m.accountId) return m;
  return { ...m, accountId: loan.id, outstanding };
}

function withLinkedCounterpart(accounts: Account[], row: Account): Account[] {
  if (row.linkedAccountId) {
    return accounts.map((x) => {
      if (x.id === row.id) return row;
      if (x.id === row.linkedAccountId) return { ...x, linkedAccountId: row.id };
      if (x.linkedAccountId === row.id) return { ...x, linkedAccountId: undefined };
      return x;
    });
  }
  return accounts.map((x) => (x.id === row.id ? row : x.linkedAccountId === row.id ? { ...x, linkedAccountId: undefined } : x));
}

function mortgageFromAccount(m: Mortgage | null, row: Account, accounts: Account[]): Mortgage | null {
  if (!m) return m;
  let next = m;
  if ((row.type === "mortgage" || row.type === "loan") && row.id === m.accountId) {
    next = {
      ...next,
      outstanding: Math.abs(row.balance),
      propertyAccountId: row.linkedAccountId ?? next.propertyAccountId,
    };
  } else if (row.type === "property" && row.linkedAccountId === m.accountId) {
    next = { ...next, propertyAccountId: row.id };
  }
  return syncMortgageOutstanding(next, accounts);
}

async function writeHoldings(
  holdings: Holding[],
  get: () => AppState,
  set: (p: Partial<AppState>) => void,
) {
  const accounts = applyHoldingBalances(get().accounts, holdings, get().fxRates);
  await idb().transaction("rw", [idb().holdings, idb().accounts], async () => {
    await idb().holdings.clear();
    if (holdings.length) await idb().holdings.bulkAdd(holdings);
    for (const a of accounts) {
      const before = get().accounts.find((x) => x.id === a.id);
      if (!before || before.balance !== a.balance) await idb().accounts.put(a);
    }
  });
  set({ holdings, accounts });
}

const MONTH_CAP_BUDGET: Pick<Budget, "id" | "label" | "labelZh" | "spent"> = {
  id: MONTH_TOTAL_BUDGET_ID,
  label: "Monthly total",
  labelZh: "本月總額",
  spent: 0,
};

async function writeLinkedMonthSpendCap(
  amount: number,
  get: () => { budgets: Budget[]; yearlyPlans: YearlyPlan[] },
  set: (p: { budgets: Budget[]; yearlyPlans: YearlyPlan[] }) => void,
) {
  const n = Number.isFinite(amount) ? Math.max(0, amount) : 0;
  const monthId = todayISO().slice(0, 7);
  const cap = get().budgets.find((b) => b.id === MONTH_TOTAL_BUDGET_ID);
  const nextCap: Budget = { ...(cap ?? MONTH_CAP_BUDGET), monthly: n };
  const prev = get().yearlyPlans.find((p) => p.id === monthId) ?? emptyYearlyPlan(monthId);
  const nextPlan: YearlyPlan = { ...prev, expense: n };
  await idb().transaction("rw", [idb().budgets, idb().yearlyPlans], async () => {
    await idb().budgets.put(nextCap);
    await idb().yearlyPlans.put(nextPlan);
  });
  await writeMeta({ budgetCapMonth: monthId }, { annualTravelBudget: 0, defaultCurrency: "HKD" });
  const s = get();
  set({
    budgets: s.budgets.some((x) => x.id === nextCap.id)
      ? s.budgets.map((x) => (x.id === nextCap.id ? nextCap : x))
      : [...s.budgets, nextCap],
    yearlyPlans: s.yearlyPlans.some((p) => p.id === monthId)
      ? s.yearlyPlans.map((p) => (p.id === monthId ? nextPlan : p))
      : [...s.yearlyPlans, nextPlan],
  });
}

async function reconcileLinkedMonthSpendCap(data: {
  budgets: Budget[];
  yearlyPlans: YearlyPlan[];
}): Promise<{ budgets: Budget[]; yearlyPlans: YearlyPlan[] }> {
  const monthId = todayISO().slice(0, 7);
  const meta = await idb().meta.get("settings");
  const capMonth = meta?.budgetCapMonth ?? "";
  const cap = data.budgets.find((b) => b.id === MONTH_TOTAL_BUDGET_ID);
  const plan = data.yearlyPlans.find((p) => p.id === monthId);
  const amount = monthSpendCapOnOpen({
    capMonth,
    monthId,
    budgetMonthly: cap?.monthly ?? 0,
    planExpense: plan?.expense ?? 0,
  });
  if ((cap?.monthly ?? 0) === amount && (plan?.expense ?? 0) === amount && capMonth === monthId) return data;
  const nextCap: Budget = { ...(cap ?? MONTH_CAP_BUDGET), monthly: amount };
  const nextPlan: YearlyPlan = { ...(plan ?? emptyYearlyPlan(monthId)), expense: amount };
  await idb().transaction("rw", [idb().budgets, idb().yearlyPlans], async () => {
    await idb().budgets.put(nextCap);
    await idb().yearlyPlans.put(nextPlan);
  });
  await writeMeta({ budgetCapMonth: monthId }, { annualTravelBudget: 0, defaultCurrency: "HKD" });
  return {
    budgets: data.budgets.some((x) => x.id === nextCap.id)
      ? data.budgets.map((x) => (x.id === nextCap.id ? nextCap : x))
      : [...data.budgets, nextCap],
    yearlyPlans: data.yearlyPlans.some((p) => p.id === monthId)
      ? data.yearlyPlans.map((p) => (p.id === monthId ? nextPlan : p))
      : [...data.yearlyPlans, nextPlan],
  };
}

let fxInflight: Promise<void> | null = null;
let quoteInflight: Promise<number> | null = null;


function travelCategoryIds(get: () => AppState): Set<string> {
  return new Set(travelThemedIds(get().categories));
}

let pairingAdhoc = false;

async function writeAdhocRow(row: AdhocBudget, get: () => AppState, set: (partial: Partial<AppState>) => void) {
  const prev = get().adhocBudgets.find((x) => x.id === row.id);
  const merged: AdhocBudget = {
    ...prev,
    ...row,
    txId: row.txId ?? prev?.txId,
    priceCards: row.priceCards ?? prev?.priceCards,
    valueCards: row.valueCards ?? prev?.valueCards,
  };
  await idb().adhocBudgets.put(merged);
  const list = get().adhocBudgets;
  set({
    adhocBudgets: list.some((x) => x.id === merged.id) ? list.map((x) => (x.id === merged.id ? merged : x)) : [...list, merged],
  });
  return merged;
}

async function removeAdhocRow(id: string, get: () => AppState, set: (partial: Partial<AppState>) => void) {
  await idb().adhocBudgets.delete(id);
  set({ adhocBudgets: get().adhocBudgets.filter((x) => x.id !== id) });
}

async function putTxLink(tx: Transaction, get: () => AppState, set: (partial: Partial<AppState>) => void) {
  await idb().transactions.put(tx);
  set({ transactions: get().transactions.map((t) => (t.id === tx.id ? tx : t)) });
}

function sameLinkedTx(a: Transaction, b: Transaction): boolean {
  return (
    a.payee === b.payee &&
    a.payeeZh === b.payeeZh &&
    a.amount === b.amount &&
    a.currency === b.currency &&
    a.date === b.date &&
    a.time === b.time &&
    a.categoryId === b.categoryId &&
    a.accountId === b.accountId &&
    a.tripId === b.tripId &&
    a.planned === b.planned &&
    a.adhoc === b.adhoc &&
    a.adhocId === b.adhocId
  );
}

/** Keep the budget one-off in step with its expense, and the other way around. */
async function pairAdhocFromTx(tx: Transaction, prev: Transaction | undefined, get: () => AppState, set: (partial: Partial<AppState>) => void) {
  if (pairingAdhoc) return tx;
  pairingAdhoc = true;
  try {
    if (!isOneOffTx(tx)) {
      if (prev?.adhoc || prev?.adhocId || tx.adhocId) {
        const linked = findPairedAdhoc(get().adhocBudgets, tx, prev);
        if (linked) await removeAdhocRow(linked.id, get, set);
      }
      if (tx.adhocId) {
        const cleared = { ...tx, adhocId: undefined };
        await putTxLink(cleared, get, set);
        return cleared;
      }
      return tx;
    }
    const existing = findPairedAdhoc(get().adhocBudgets, tx, prev);
    const saved = await writeAdhocRow(adhocFromTx(tx, existing, todayISO()), get, set);
    if (tx.adhocId === saved.id) return tx;
    const linked = { ...tx, adhocId: saved.id };
    await putTxLink(linked, get, set);
    return linked;
  } finally {
    pairingAdhoc = false;
  }
}

async function pairTxFromAdhoc(row: AdhocBudget, prev: AdhocBudget | undefined, get: () => AppState, set: (partial: Partial<AppState>) => void) {
  if (pairingAdhoc) return;
  const tx = findPairedTx(get().transactions, row, prev);
  if (!tx) return;
  const next = txFromAdhoc(tx, row);
  pairingAdhoc = true;
  try {
    if (!sameLinkedTx(tx, next)) await get().updateTransaction(next, tx);
    else if (tx.adhocId !== row.id) await putTxLink({ ...tx, adhoc: true, adhocId: row.id }, get, set);
    const current = get().adhocBudgets.find((a) => a.id === row.id);
    if (current && current.txId !== tx.id) await writeAdhocRow({ ...current, txId: tx.id }, get, set);
  } finally {
    pairingAdhoc = false;
  }
}

export const useApp = create<AppState>((set, get) => ({
  ready: false,
  accounts: [],
  categories: [],
  transactions: [],
  recurring: [],
  budgets: [],
  trips: [],
  goals: [],
  mortgage: null,
  retirement: null,
  allowances: [],
  oneOffs: [],
  adhocBudgets: [],
  deposits: [],
  promoSavings: [],
  fcConfirmedFacts: [],
  fcOpenGaps: [],
  yearlyPlans: [],
  wishlist: [],
  holdings: [],
  retirementAccounts: [],
  retirementAssetAccess: [],
  lifePlan: null,
  lastPostedTxId: null as string | null,
  fxRates: buildSample().fxRates,
  snapshots: [],
  annualTravelBudget: seedTravelBudget,
  defaultCurrency: "HKD",
  budgetTargetMode: "all" as BudgetTargetMode,
  depositCategoryId: undefined as string | undefined,
  lastFxSyncAt: undefined,

  realizePlanned: async () => {
    const posted = await postDuePlanned();
    if (!posted) return;
    const [transactions, accounts, mortgage, recurring] = await Promise.all([
      idb().transactions.toArray(),
      idb().accounts.toArray(),
      idb().mortgage.toArray(),
      idb().recurring.toArray(),
    ]);
    set({ transactions, accounts, mortgage: mortgage[0] ?? null, recurring });
  },
  hydrate: async () => {
    try {
      if (typeof navigator !== "undefined" && navigator.storage?.persist) void navigator.storage.persist();
      if (!getDb()) {
        set({ ready: true });
        return;
      }
      const n = await idb().accounts.count();
      const catN = await idb().categories.count();
      const txN = await idb().transactions.count();
      const ids = n ? ((await idb().accounts.toCollection().primaryKeys()) as string[]) : [];
      let demoRev = "";
      try {
        demoRev = localStorage.getItem(DEMO_REV_KEY) || "";
      } catch {
        /* ignore */
      }
      const builtinDemo = ids.includes("bochk");
      const emptyBook = n === 0 && txN === 0;
      if (!wantsBlankBook() && (emptyBook || (builtinDemo && demoRev !== DEMO_REV))) {
        // A brand-new empty book still gets the sample so the tour can offer it,
        // but the intro itself has to stay up until they pick empty or sample.
        await seedDb({ onboard: !emptyBook });
      } else if (n === 0 && catN === 0) {
        await seedSkeleton();
      } else {
        if (catN === 0) await idb().categories.bulkAdd(seedCategories);
        try {
          await ensureMortgageCategories();
          await ensureTravelCategories();
          await ensureRegularLiving();
          await migrateAdhocFromPlannedTxs();
          await migrateBaselineRows();
          await migrateAnnuityAllowances();
          await postDuePlanned();
          await syncRegularSchedules();
        } catch {
          /* still load the saved ledger */
        }
      }
      const data = await loadAll();
      try {
        if (typeof localStorage !== "undefined") {
          const repaired = countCashInNetWorth(data.accounts);
          const putBack = repaired.filter((a, i) => a !== data.accounts[i]);
          if (putBack.length) {
            await idb().transaction("rw", idb().accounts, async () => {
              for (const a of putBack) await idb().accounts.put(a);
            });
            data.accounts = repaired;
          }
        }
      } catch {
        /* keep the saved accounts */
      }
      if (!data.fxRates.length) {
        const fallbackFx = buildSample().fxRates;
        await idb().fxRates.bulkPut(fallbackFx);
        data.fxRates = fallbackFx;
      }
      const linked = await reconcileLinkedMonthSpendCap(data);
      data.budgets = linked.budgets;
      data.yearlyPlans = linked.yearlyPlans;
      const nw = netWorthNow(data.accounts, data.fxRates, data.deposits);
      const month = monthKey();
      // Refresh the current-month snapshot so it tracks live balances; freeze past months.
      const row = { month, net: nw.net, assets: nw.assets, liab: nw.liab };
      await idb().snapshots.put(row);
      data.snapshots = [...data.snapshots.filter((s) => s.month !== month), row];
      set({ ...data, ready: true });
      try {
        await persistTripLinks(get, set);
      } catch {
        /* ignore */
      }
    } catch {
      try {
        if (getDb()) {
          const data = await loadAll();
          set({ ...data, ready: true });
          return;
        }
      } catch {
        /* ignore */
      }
      set({ ready: true });
    }
  },

  addTransaction: async (partial) => {
    const ctx = { categories: get().categories, accounts: get().accounts };
    const tx: Transaction = applyAutoTrip(
      applyTxRules({ ...partial, id: partial.id ?? nid(), createdAt: partial.createdAt || new Date().toISOString() }, ctx),
      get().trips,
      travelCategoryIds(get),
    );
    const accounts = applyDeltas(get().accounts, balanceDeltas(tx, get().accounts, get().fxRates));
    const mortgage = syncMortgageOutstanding(get().mortgage, accounts, tx.toAccountId);
    await idb().transaction("rw", [idb().transactions, idb().accounts, idb().mortgage], async () => {
      await idb().transactions.add(tx);
      await Promise.all(accounts.map((a) => idb().accounts.put(a)));
      if (mortgage) await idb().mortgage.put(mortgage);
    });
    set({ transactions: [tx, ...get().transactions], accounts, mortgage, lastPostedTxId: tx.id });
    if (!tx.planned && tx.recurringId) {
      const rec = get().recurring.find((r) => r.id === tx.recurringId);
      const nextDate = rec ? advanceNonMonthly(rec, tx.date) : null;
      if (rec && nextDate && nextDate !== rec.nextDate) {
        const patched = { ...rec, nextDate };
        await idb().recurring.put(patched);
        set({ recurring: get().recurring.map((r) => (r.id === patched.id ? patched : r)) });
      }
    }
    return pairAdhocFromTx(tx, undefined, get, set);
  },

  undoLastTransaction: async () => {
    const id = get().lastPostedTxId;
    if (!id) return undefined;
    const prev = await get().deleteTransaction(id);
    set({ lastPostedTxId: null });
    return prev;
  },

  updateTransaction: async (tx, previous) => {
    const ctx = { categories: get().categories, accounts: get().accounts };
    const next = applyAutoTrip(applyTxRules(tx, ctx), get().trips, travelCategoryIds(get));
    const prev = previous ?? get().transactions.find((t) => t.id === next.id);
    let accounts = get().accounts;
    if (prev) accounts = applyDeltas(accounts, balanceDeltas(prev, accounts, get().fxRates), -1);
    accounts = applyDeltas(accounts, balanceDeltas(next, accounts, get().fxRates), 1);
    const mortgage = syncMortgageOutstanding(get().mortgage, accounts, next.toAccountId);
    await idb().transaction("rw", [idb().transactions, idb().accounts, idb().mortgage], async () => {
      await idb().transactions.put(next);
      await Promise.all(accounts.map((a) => idb().accounts.put(a)));
      if (mortgage) await idb().mortgage.put(mortgage);
    });
    set({ transactions: get().transactions.map((t) => (t.id === next.id ? next : t)), accounts, mortgage });
    if (next.recurringId) {
      const rec = get().recurring.find((r) => r.id === next.recurringId);
      if (rec) {
        const chargedDay = Math.min(31, Math.max(1, Number(next.date.slice(8, 10)) || chargedDayOf(rec)));
        const patched = {
          ...rec,
          type: next.type,
          amount: next.amount,
          currency: next.currency,
          accountId: next.accountId,
          toAccountId: next.toAccountId,
          destAmount: next.destAmount,
          categoryId: next.categoryId,
          label: next.payee || rec.label,
          labelZh: next.payeeZh || rec.labelZh,
          chargedDay,
          countsAsExpense: next.countsAsExpense,
        };
        await idb().recurring.put(patched);
        set({ recurring: get().recurring.map((r) => (r.id === patched.id ? patched : r)) });
      }
    }
    await pairAdhocFromTx(next, prev, get, set);
  },

  deleteTransaction: async (id) => {
    const prev = get().transactions.find((t) => t.id === id);
    if (!prev) return undefined;
    const accounts = applyDeltas(get().accounts, balanceDeltas(prev, get().accounts, get().fxRates), -1);
    const mortgage = syncMortgageOutstanding(get().mortgage, accounts, prev.toAccountId);
    await idb().transaction("rw", [idb().transactions, idb().accounts, idb().mortgage], async () => {
      await idb().transactions.delete(id);
      await Promise.all(accounts.map((a) => idb().accounts.put(a)));
      if (mortgage) await idb().mortgage.put(mortgage);
    });
    set({ transactions: get().transactions.filter((t) => t.id !== id), accounts, mortgage });
    if (!pairingAdhoc) {
      const linked = findPairedAdhoc(get().adhocBudgets, prev);
      if (linked) {
        pairingAdhoc = true;
        try {
          await removeAdhocRow(linked.id, get, set);
        } finally {
          pairingAdhoc = false;
        }
      }
    }
    return prev;
  },

  addAccount: async (a) => {
    const row = { ...a, sortOrder: a.sortOrder ?? nextSortOrder(get().accounts, a.group) };
    const accounts = withLinkedCounterpart([...get().accounts, row], row);
    const mortgage = mortgageFromAccount(get().mortgage, row, accounts);
    await idb().transaction("rw", [idb().accounts, idb().mortgage], async () => {
      for (const x of accounts) {
        const before = get().accounts.find((y) => y.id === x.id);
        if (before !== x) await idb().accounts.put(x);
      }
      if (mortgage) await idb().mortgage.put(mortgage);
    });
    set({ accounts, mortgage });
    await writeHoldings(get().holdings, get, set);
  },
  updateAccount: async (a) => {
    const accounts = withLinkedCounterpart(get().accounts, a);
    const mortgage = mortgageFromAccount(get().mortgage, a, accounts);
    await idb().transaction("rw", [idb().accounts, idb().mortgage], async () => {
      for (const x of accounts) {
        const before = get().accounts.find((y) => y.id === x.id);
        if (before !== x) await idb().accounts.put(x);
      }
      if (mortgage) await idb().mortgage.put(mortgage);
    });
    set({ accounts, mortgage });
    await writeHoldings(get().holdings, get, set);
  },
  deleteAccount: async (id) => {
    const used =
      get().transactions.some((t) => t.accountId === id || t.toAccountId === id) ||
      get().recurring.some((r) => r.accountId === id || r.toAccountId === id) ||
      get().deposits.some((d) => d.accountId === id);
    if (used) return false;
    await idb().accounts.delete(id);
    set({ accounts: get().accounts.filter((a) => a.id !== id) });
    return true;
  },
  moveAccount: async (id, dir) => {
    const accounts = get().accounts;
    const acc = accounts.find((a) => a.id === id);
    if (!acc) return;
    const rows = accountsInGroup(accounts, groupForType(acc.type));
    const i = rows.findIndex((a) => a.id === id);
    if (i < 0) return;
    let j = i + dir;
    if (j < 0 || j >= rows.length) return;
    const next = [...rows];
    const swap = next[i];
    next[i] = next[j];
    next[j] = swap;
    const patched = next.map((a, idx) => ({ ...a, sortOrder: idx }));
    await idb().transaction("rw", [idb().accounts], async () => {
      for (const a of patched) await idb().accounts.put(a);
    });
    const map = new Map(patched.map((a) => [a.id, a]));
    set({ accounts: accounts.map((a) => map.get(a.id) ?? a) });
  },
  reorderAccounts: (ids) => {
    const accounts = get().accounts;
    const next = accounts.map((a) => {
      const idx = ids.indexOf(a.id);
      return idx >= 0 ? { ...a, sortOrder: idx } : a;
    });
    set({ accounts: next });
    const patched = ids.flatMap((id) => {
      const row = next.find((a) => a.id === id);
      return row ? [row] : [];
    });
    return enqueueReorder(async () => {
      if (!patched.length) return;
      await idb().transaction("rw", [idb().accounts], async () => {
        for (const a of patched) await idb().accounts.put(a);
      });
    });
  },
  moveAccountToGroup: async (id, group) => {
    const accounts = get().accounts;
    const acc = accounts.find((a) => a.id === id);
    if (!acc) return;
    if (group === "fx") {
      if (acc.type === "fx") return;
      const row: Account = {
        ...acc,
        type: "fx",
        group: "cash",
        currency: acc.currency === "MILES" ? "USD" : acc.currency,
        includeInNetWorth: acc.includeInNetWorth,
        sortOrder: nextSortOrder(accounts, "cash"),
      };
      await idb().accounts.put(row);
      set({ accounts: accounts.map((a) => (a.id === id ? row : a)) });
      return;
    }
    const alreadyThere = acc.group === group && acc.type !== "fx";
    if (alreadyThere) return;
    const type = groupForType(acc.type) === group && acc.type !== "fx" ? acc.type : defaultTypeForGroup(group);
    const row: Account = {
      ...acc,
      group,
      type,
      currency: type === "miles" ? "MILES" : acc.currency === "MILES" ? "HKD" : acc.currency,
      includeInNetWorth: type === "miles" ? false : acc.includeInNetWorth,
      sortOrder: nextSortOrder(accounts, group),
    };
    await idb().accounts.put(row);
    set({ accounts: accounts.map((a) => (a.id === id ? row : a)) });
  },
  placeAccount: (id, group, beforeId) => {
    const accounts = get().accounts;
    const acc = accounts.find((a) => a.id === id);
    if (!acc || beforeId === id) return Promise.resolve();
    const fromGroup = groupForType(acc.type);
    const staying = fromGroup === group;
    const type = staying ? acc.type : defaultTypeForGroup(group);
    const moved: Account = staying
      ? acc
      : {
          ...acc,
          group,
          type,
          currency: type === "miles" ? "MILES" : acc.currency === "MILES" ? "HKD" : acc.currency,
          includeInNetWorth: type === "miles" ? false : acc.includeInNetWorth,
        };
    const pool = accounts.map((a) => (a.id === id ? moved : a));
    const destIds = accountsInGroup(pool, group)
      .map((a) => a.id)
      .filter((x) => x !== id);
    let at = beforeId ? destIds.indexOf(beforeId) : destIds.length;
    if (at < 0) at = destIds.length;
    destIds.splice(at, 0, id);
    const order = new Map<string, number>();
    destIds.forEach((x, i) => order.set(x, i));
    if (!staying) accountsInGroup(pool, fromGroup).forEach((a, i) => order.set(a.id, i));
    const changed = new Set(order.keys());
    const next = pool.map((a) => (order.has(a.id) ? { ...a, sortOrder: order.get(a.id) } : a));
    const same =
      staying &&
      accountsInGroup(accounts, group).map((a) => a.id).join() === destIds.join();
    if (same) return Promise.resolve();
    set({ accounts: next });
    const patched = next.filter((a) => changed.has(a.id));
    return enqueueReorder(async () => {
      if (!patched.length) return;
      await idb().transaction("rw", [idb().accounts], async () => {
        for (const a of patched) await idb().accounts.put(a);
      });
    });
  },
  addCategory: async (c) => {
    await idb().categories.add(c);
    set({ categories: [...get().categories, c] });
  },
  reorderCategories: (ids) => {
    const categories = get().categories;
    const next = categories.map((c) => {
      const idx = ids.indexOf(c.id);
      return idx >= 0 ? { ...c, sortOrder: idx } : c;
    });
    set({ categories: next });
    const patched = ids.flatMap((id, idx) => {
      const row = next.find((c) => c.id === id);
      return row ? [row] : [];
    });
    return enqueueReorder(async () => {
      if (!patched.length) return;
      await idb().transaction("rw", [idb().categories], async () => {
        for (const c of patched) await idb().categories.put(c);
      });
    });
  },
  reorderBudgets: (ids) => {
    const budgets = get().budgets;
    const next = budgets.map((b) => {
      const idx = ids.indexOf(b.id);
      return idx >= 0 ? { ...b, sortOrder: idx } : b;
    });
    set({ budgets: next });
    const patched = ids.flatMap((id) => {
      const row = next.find((b) => b.id === id);
      return row ? [row] : [];
    });
    return enqueueReorder(async () => {
      if (!patched.length) return;
      await idb().transaction("rw", [idb().budgets], async () => {
        for (const b of patched) await idb().budgets.put(b);
      });
    });
  },
  updateCategory: async (c) => {
    const prev = get().categories;
    const touched: Category[] = [c];
    let next = prev.map((x) => (x.id === c.id ? c : x));
    if (!c.parentId && c.theme === "travel") {
      next = next.map((x) => {
        if (x.parentId !== c.id || x.theme === "travel") return x;
        const row = { ...x, theme: "travel" as const };
        touched.push(row);
        return row;
      });
      const used = new Set<string>();
      for (const row of [...get().transactions, ...get().recurring, ...get().budgets, ...get().adhocBudgets, ...get().wishlist]) {
        if (row.categoryId) used.add(row.categoryId);
      }
      if (get().depositCategoryId) used.add(get().depositCategoryId);
      const { removeIds } = travelCategoryPatch(next, seedCategories, used);
      if (removeIds.length) next = next.filter((x) => !removeIds.includes(x.id));
      await idb().transaction("rw", idb().categories, async () => {
        for (const row of touched) await idb().categories.put(row);
        for (const id of removeIds) await idb().categories.delete(id);
      });
      set({ categories: next });
      return;
    }
    await idb().categories.put(c);
    set({ categories: next });
  },
  deleteCategory: async (id) => {
    const prev = get().categories;
    const next = prev.filter((c) => c.id !== id).map((c) => (c.parentId === id ? { ...c, parentId: undefined } : c));
    await idb().transaction("rw", [idb().categories], async () => {
      await idb().categories.delete(id);
      for (const c of next) {
        const before = prev.find((x) => x.id === c.id);
        if (before && before.parentId !== c.parentId) await idb().categories.put(c);
      }
    });
    set({ categories: next });
  },
  updateMortgage: async (m) => {
    const accounts = get().accounts.map((a) => (a.id === m.accountId ? { ...a, balance: -Math.abs(m.outstanding) } : a));
    await idb().transaction("rw", [idb().mortgage, idb().accounts], async () => {
      await idb().mortgage.put(m);
      const loan = accounts.find((a) => a.id === m.accountId);
      if (loan) await idb().accounts.put(loan);
    });
    set({ mortgage: m, accounts });
  },
  updateRetirement: async (r) => {
    await idb().retirement.put(r);
    set({ retirement: r });
  },
  updateBudget: async (b) => {
    if (b.id === MONTH_TOTAL_BUDGET_ID) {
      await writeLinkedMonthSpendCap(b.monthly, get, set);
      return;
    }
    await idb().budgets.put(b);
    set({
      budgets: get()
        .budgets.map((x) => (x.id === b.id ? b : x))
        .concat(get().budgets.some((x) => x.id === b.id) ? [] : [b]),
    });
  },
  deleteBudget: async (id) => {
    if (id === MONTH_TOTAL_BUDGET_ID) return;
    await idb().budgets.delete(id);
    set({ budgets: get().budgets.filter((b) => b.id !== id) });
  },
  addTrip: async (t) => {
    await idb().trips.add(t);
    set({ trips: [...get().trips, t] });
    await persistTripLinks(get, set);
  },
  updateTrip: async (t) => {
    await idb().trips.put(t);
    set({ trips: get().trips.map((x) => (x.id === t.id ? t : x)) });
    await persistTripLinks(get, set);
  },
  deleteTrip: async (id) => {
    await idb().trips.delete(id);
    set({ trips: get().trips.filter((t) => t.id !== id) });
    await persistTripLinks(get, set);
  },
  addRecurring: async (r) => {
    const row = applyTxRules(r, { categories: get().categories, accounts: get().accounts });
    await idb().recurring.put(row);
    await upsertScheduledFor(row);
    const data = await loadAll();
    set({ recurring: data.recurring, transactions: data.transactions });
  },
  updateRecurring: async (r) => {
    const row = applyTxRules(r, { categories: get().categories, accounts: get().accounts });
    await idb().recurring.put(row);
    await upsertScheduledFor(row);
    const data = await loadAll();
    set({ recurring: data.recurring, transactions: data.transactions });
  },
  deleteRecurring: async (id) => {
    const today = todayISO();
    const month = today.slice(0, 7);
    const linked = get().transactions.filter((t) => t.recurringId === id && t.planned && t.date.startsWith(month));
    await idb().transaction("rw", [idb().recurring, idb().transactions], async () => {
      await idb().recurring.delete(id);
      for (const tx of linked) await idb().transactions.delete(tx.id);
    });
    set({
      recurring: get().recurring.filter((x) => x.id !== id),
      transactions: get().transactions.filter((t) => !linked.some((x) => x.id === t.id)),
    });
  },
  setFxRates: async (rows) => {
    await idb().fxRates.bulkPut(rows);
    set({ fxRates: rows });
  },
  refreshFx: async () => {
    if (fxInflight) return fxInflight;
    fxInflight = (async () => {
      const rows = await fetchLiveFx(get().fxRates);
      const synced = new Date().toISOString();
      await idb().fxRates.bulkPut(rows);
      await writeMeta({ lastFxSyncAt: synced }, get());
      set({ fxRates: rows, lastFxSyncAt: synced });
    })().finally(() => {
      fxInflight = null;
    });
    return fxInflight;
  },
  setAnnualTravel: async (n) => {
    await writeMeta({ annualTravelBudget: n }, get());
    set({ annualTravelBudget: n });
  },
  setDefaultCurrency: async (c) => {
    await writeMeta({ defaultCurrency: c }, get());
    set({ defaultCurrency: c });
  },
  setBudgetTargetMode: async (m) => {
    await writeMeta({ budgetTargetMode: m }, get());
    set({ budgetTargetMode: m });
  },
  setDepositCategory: async (id) => {
    await writeMeta({ depositCategoryId: id }, get());
    set({ depositCategoryId: id });
    const linked = get().transactions.filter((t) => t.depositId);
    for (const tx of linked) {
      if (tx.categoryId === id) continue;
      await get().updateTransaction({ ...tx, categoryId: id }, tx);
    }
    for (const d of get().deposits) await syncLinkedInterest(get, d);
  },
  addAllowance: async (a) => {
    await idb().allowances.put(a);
    set({ allowances: get().allowances.some((x) => x.id === a.id) ? get().allowances.map((x) => (x.id === a.id ? a : x)) : [...get().allowances, a] });
  },
  updateAllowance: async (a) => {
    await get().addAllowance(a);
  },
  deleteAllowance: async (id) => {
    await idb().allowances.delete(id);
    set({ allowances: get().allowances.filter((x) => x.id !== id) });
  },
  addAdhocBudget: async (a) => {
    const prev = get().adhocBudgets.find((x) => x.id === a.id);
    const saved = await writeAdhocRow(a, get, set);
    if (!pairingAdhoc) await pairTxFromAdhoc(saved, prev, get, set);
  },
  updateAdhocBudget: async (a) => {
    await get().addAdhocBudget(a);
  },
  deleteAdhocBudget: async (id, opts) => {
    const row = get().adhocBudgets.find((a) => a.id === id);
    await removeAdhocRow(id, get, set);
    if (pairingAdhoc || !row) return;
    const tx = findPairedTx(get().transactions, row);
    if (!tx) return;
    if (opts?.keepPosted && !tx.planned) {
      pairingAdhoc = true;
      try {
        await get().updateTransaction({ ...tx, adhoc: false, adhocId: undefined }, tx);
      } finally {
        pairingAdhoc = false;
      }
      return;
    }
    pairingAdhoc = true;
    try {
      await get().deleteTransaction(tx.id);
    } finally {
      pairingAdhoc = false;
    }
  },
  addDeposit: async (partial) => {
    const row: TimeSaving = { ...partial, id: partial.id ?? nid() };
    await idb().deposits.put(row);
    set({ deposits: get().deposits.some((d) => d.id === row.id) ? get().deposits.map((d) => (d.id === row.id ? row : d)) : [...get().deposits, row] });
    await syncLinkedInterest(get, row);
    return row;
  },
  updateDeposit: async (row) => {
    await idb().deposits.put(row);
    set({ deposits: get().deposits.map((d) => (d.id === row.id ? row : d)) });
    await syncLinkedInterest(get, row);
  },
  deleteDeposit: async (id) => {
    const linked = get().transactions.find((t) => t.depositId === id);
    await idb().deposits.delete(id);
    set({ deposits: get().deposits.filter((d) => d.id !== id) });
    if (linked?.planned) await get().deleteTransaction(linked.id);
  },
  upsertPromoSaving: async (row) => {
    await idb().promoSavings.put(row);
    set({
      promoSavings: get().promoSavings.some((p) => p.id === row.id)
        ? get().promoSavings.map((p) => (p.id === row.id ? row : p))
        : [...get().promoSavings, row],
    });
    await queuePromoInterest(get, row);
  },
  deletePromoSaving: async (id) => {
    const linked = get().transactions.filter((t) => t.promoId === id);
    await idb().promoSavings.delete(id);
    set({ promoSavings: get().promoSavings.filter((p) => p.id !== id) });
    for (const tx of linked) {
      if (tx.planned) await get().deleteTransaction(tx.id);
    }
  },
  setFcNotes: async (confirmedFacts, openGaps) => {
    await writeMeta({ fcConfirmedFacts: confirmedFacts, fcOpenGaps: openGaps }, get());
    set({ fcConfirmedFacts: confirmedFacts, fcOpenGaps: openGaps });
  },
  syncPromoFromDeposits: async () => {
    await migrateBaselineRows();
    const loaded = await loadAll();
    set({
      accounts: loaded.accounts,
      deposits: loaded.deposits,
      promoSavings: loaded.promoSavings,
    });
  },
  setYearlyCell: async (year, month0, field, value) => {
    const id = `${year}-${String(month0 + 1).padStart(2, "0")}`;
    if (field === "expense" && id === todayISO().slice(0, 7)) {
      await writeLinkedMonthSpendCap(value, get, set);
      return;
    }
    const prev = get().yearlyPlans.find((p) => p.id === id) ?? emptyYearlyPlan(id);
    const next = { ...prev, [field]: value };
    await idb().yearlyPlans.put(next);
    set({
      yearlyPlans: get().yearlyPlans.some((p) => p.id === id)
        ? get().yearlyPlans.map((p) => (p.id === id ? next : p))
        : [...get().yearlyPlans, next],
    });
  },
  setYearlyDefaultsYear: async (year, defaults) => {
    const plans = applyYearlyDefaultsToPlans(get().yearlyPlans, year, defaults);
    const prefix = `${year}-`;
    for (const plan of plans) {
      if (!plan.id.startsWith(prefix)) continue;
      await idb().yearlyPlans.put(plan);
    }
    set({ yearlyPlans: plans });
  },
  addWishItem: async (row) => {
    await idb().wishlist.put(row);
    set({
      wishlist: get().wishlist.some((x) => x.id === row.id)
        ? get().wishlist.map((x) => (x.id === row.id ? row : x))
        : [...get().wishlist, row],
    });
  },
  updateWishItem: async (row) => {
    await get().addWishItem(row);
  },
  deleteWishItem: async (id) => {
    await idb().wishlist.delete(id);
    set({ wishlist: get().wishlist.filter((x) => x.id !== id) });
  },
  upsertHolding: async (row) => {
    const holdings = get().holdings.some((h) => h.id === row.id)
      ? get().holdings.map((h) => (h.id === row.id ? row : h))
      : [...get().holdings, row];
    await writeHoldings(holdings, get, set);
  },
  deleteHolding: async (id) => {
    await writeHoldings(
      get().holdings.filter((h) => h.id !== id),
      get,
      set,
    );
  },
  importHoldingsText: async (text, accountId) => {
    const { rows } = parseHoldingsFile(text);
    if (!rows.length) return 0;
    const withIds = rows.map((r) => ({
      ...r,
      id: nid(),
      accountId,
      lastPriceAt: r.lastPrice ? new Date().toISOString() : undefined,
    }));
    const holdings = mergeHoldings(get().holdings, withIds, accountId);
    await writeHoldings(holdings, get, set);
    return rows.length;
  },
  refreshHoldingPrices: async () => {
    if (quoteInflight) return quoteInflight;
    quoteInflight = (async () => {
      const rows = get().holdings;
      if (!rows.length) return 0;
      const quotes = await fetchHoldingQuotes(rows);
      const now = new Date().toISOString();
      const rates = get().fxRates;
      let n = 0;
      const holdings = rows.map((h) => {
        const hit = quotes.get(quoteKey(h.market, h.symbol));
        if (!hit) return h;
        n += 1;
        const named = hit.name && hit.name !== h.symbol ? hit.name : h.name;
        const px = quoteToCurrency(hit, h.currency, rates, inferredQuoteCurrency(h.market, h.symbol));
        return { ...h, lastPrice: px.price, name: named || h.name, lastPriceAt: now };
      });
      clearHoldingMoveCache();
      await writeHoldings(holdings, get, set);
      return n;
    })().finally(() => {
      quoteInflight = null;
    });
    return quoteInflight;
  },
  setHoldingBook: async (book, accountId) => {
    const accounts = applyHoldingBalances(
      assignHoldingBook(get().accounts, book, accountId),
      get().holdings,
      get().fxRates,
    );
    await idb().transaction("rw", [idb().accounts], async () => {
      for (const a of accounts) await idb().accounts.put(a);
    });
    set({ accounts });
  },
  upsertRetirementAccount: async (row) => {
    await idb().retirementAccounts.put(row);
    const rows = get().retirementAccounts;
    set({ retirementAccounts: rows.some((x) => x.id === row.id) ? rows.map((x) => (x.id === row.id ? row : x)) : [...rows, row] });
  },
  deleteRetirementAccount: async (id) => {
    await idb().retirementAccounts.delete(id);
    set({ retirementAccounts: get().retirementAccounts.filter((x) => x.id !== id) });
  },
  upsertRetirementAssetAccess: async (row) => {
    await idb().retirementAssetAccess.put(row);
    const rows = get().retirementAssetAccess;
    set({ retirementAssetAccess: rows.some((x) => x.assetId === row.assetId) ? rows.map((x) => (x.assetId === row.assetId ? row : x)) : [...rows, row] });
  },
  updateLifePlan: async (row) => {
    await idb().lifePlans.put(row);
    set({ lifePlan: row });
  },
  replaceAll: async (snap) => {
    await idb().transaction("rw", idb().tables, async () => {
      await Promise.all(idb().tables.map((t) => t.clear()));
      await bulkChunk((rows) => idb().accounts.bulkAdd(rows), snap.accounts);
      await bulkChunk((rows) => idb().categories.bulkAdd(rows), snap.categories);
      await bulkChunk((rows) => idb().transactions.bulkAdd(rows), snap.transactions);
      await bulkChunk((rows) => idb().recurring.bulkAdd(rows), snap.recurring);
      await bulkChunk((rows) => idb().budgets.bulkAdd(rows), snap.budgets);
      await bulkChunk((rows) => idb().trips.bulkAdd(rows), snap.trips);
      await bulkChunk((rows) => idb().goals.bulkAdd(rows), snap.goals);
      if (snap.mortgage.length) await idb().mortgage.bulkAdd(snap.mortgage);
      if (snap.retirement.length) await idb().retirement.bulkAdd(snap.retirement);
      await bulkChunk((rows) => idb().allowances.bulkAdd(rows), snap.allowances ?? []);
      await bulkChunk((rows) => idb().oneOffs.bulkAdd(rows), snap.oneOffs ?? []);
      await bulkChunk((rows) => idb().adhocBudgets.bulkAdd(rows), snap.adhocBudgets ?? []);
      await bulkChunk((rows) => idb().deposits.bulkAdd(rows), snap.deposits ?? []);
      await bulkChunk((rows) => idb().promoSavings.bulkAdd(rows), snap.promoSavings ?? []);
      await bulkChunk((rows) => idb().yearlyPlans.bulkAdd(rows), snap.yearlyPlans ?? []);
      await bulkChunk((rows) => idb().wishlist.bulkAdd(rows), snap.wishlist ?? []);
      await bulkChunk((rows) => idb().holdings.bulkAdd(rows), snap.holdings ?? []);
      await bulkChunk((rows) => idb().retirementAccounts.bulkAdd(rows), snap.retirementAccounts ?? []);
      await bulkChunk((rows) => idb().retirementAssetAccess.bulkAdd(rows), snap.retirementAssetAccess ?? []);
      await bulkChunk((rows) => idb().lifePlans.bulkAdd(rows), snap.lifePlan ?? []);
      await idb().fxRates.bulkPut(snap.fxRates.length ? snap.fxRates : buildSample().fxRates);
      if (snap.snapshots.length) await idb().snapshots.bulkPut(snap.snapshots);
      await idb().meta.put({
        key: "settings",
        annualTravelBudget: snap.annualTravelBudget,
        schemaVersion: 3,
        seededAt: snap.exportedAt,
        defaultCurrency: snap.defaultCurrency ?? "HKD",
        budgetTargetMode: snap.budgetTargetMode === "regular" ? "regular" : "all",
        depositCategoryId: snap.depositCategoryId,
        lastFxSyncAt: snap.lastFxSyncAt,
        fcConfirmedFacts: snap.fcConfirmedFacts,
        fcOpenGaps: snap.fcOpenGaps,
      });
    });
    await migrateAdhocFromPlannedTxs();
    await migrateAnnuityAllowances();
    await migrateBaselineRows();
    if (snap.tripLibrary) {
      const localAt = readTripEditedAt();
      const remoteAt = snap.tripLibrary.exportedAt || "";
      if (!localAt || !remoteAt || remoteAt >= localAt) writeTripLibrary(snap.tripLibrary);
    }
    const data = await loadAll();
    set({ ...data, ready: true });
  },
  exportSnapshot: () => {
    const s = get();
    return {
      schemaVersion: 3,
      exportedAt: new Date().toISOString(),
      accounts: s.accounts,
      categories: s.categories,
      transactions: s.transactions,
      recurring: s.recurring,
      budgets: s.budgets,
      trips: s.trips,
      goals: s.goals,
      mortgage: s.mortgage ? [s.mortgage] : [],
      retirement: s.retirement ? [s.retirement] : [],
      allowances: s.allowances,
      oneOffs: s.oneOffs,
      fxRates: s.fxRates,
      snapshots: s.snapshots,
      annualTravelBudget: s.annualTravelBudget,
      adhocBudgets: s.adhocBudgets,
      deposits: s.deposits,
      promoSavings: s.promoSavings,
      yearlyPlans: s.yearlyPlans,
      wishlist: s.wishlist,
      holdings: s.holdings,
      retirementAccounts: s.retirementAccounts,
      retirementAssetAccess: s.retirementAssetAccess,
      lifePlan: s.lifePlan ? [s.lifePlan] : [],
      defaultCurrency: s.defaultCurrency,
      budgetTargetMode: s.budgetTargetMode,
      depositCategoryId: s.depositCategoryId,
      lastFxSyncAt: s.lastFxSyncAt,
      fcConfirmedFacts: s.fcConfirmedFacts,
      fcOpenGaps: s.fcOpenGaps,
      tripLibrary: readTripLibrary() ?? undefined,
    };
  },
  resetSample: async () => {
    await seedDb();
    await migrateAdhocFromPlannedTxs();
    await postDuePlanned();
    await syncRegularSchedules();
    const data = await loadAll();
    set({ ...data, ready: true });
  },
  clearAll: async () => {
    markBlankBook();
    await seedSkeleton();
    const data = await loadAll();
    set({ ...data, ready: true });
  },
}));
