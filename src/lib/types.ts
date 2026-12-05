export type Locale = "en" | "zh-HK";
export type ThemeMode = "dark" | "light";
export type Currency =
  | "HKD"
  | "USD"
  | "JPY"
  | "CNY"
  | "TWD"
  | "THB"
  | "GBP"
  | "EUR"
  | "AUD"
  | "SGD"
  | "CHF"
  | "MOP"
  | "KRW"
  | "CAD"
  | "NZD"
  | "INR";
export type MoneyUnit = Currency | "MILES";
export type TxType = "expense" | "income" | "transfer" | "miles";
export type LifeTheme = "living" | "travel" | "retirement" | "other";
export type TodayView = "day" | "week" | "month";
export type BudgetTargetMode = "all" | "regular";
export type AccountGroup = "cash" | "credit" | "assets" | "housing" | "loyalty";
export type AccountType =
  | "cash"
  | "current"
  | "savings"
  | "fx"
  | "ewallet"
  | "debit"
  | "credit"
  | "loan"
  | "investment"
  | "mpf"
  | "property"
  | "mortgage"
  | "miles"
  | "other_asset";

export const CURRENCIES: Currency[] = [
  "HKD",
  "USD",
  "JPY",
  "CNY",
  "TWD",
  "THB",
  "GBP",
  "EUR",
  "AUD",
  "SGD",
  "CHF",
  "MOP",
  "KRW",
  "CAD",
  "NZD",
  "INR",
];

export const ACCOUNT_TYPE_OPTIONS: { id: AccountType; en: string; zh: string }[] = [
  { id: "current", en: "Current", zh: "往來" },
  { id: "savings", en: "Savings", zh: "儲蓄" },
  { id: "cash", en: "Cash", zh: "現金" },
  { id: "fx", en: "FX", zh: "外幣" },
  { id: "ewallet", en: "E-wallet", zh: "電子錢包" },
  { id: "debit", en: "Debit card", zh: "扣帳卡" },
  { id: "credit", en: "Credit card", zh: "信用卡" },
  { id: "loan", en: "Loan", zh: "貸款" },
  { id: "investment", en: "Investment", zh: "投資" },
  { id: "mpf", en: "MPF", zh: "強積金" },
  { id: "property", en: "Property", zh: "物業" },
  { id: "mortgage", en: "Mortgage", zh: "按揭" },
  { id: "miles", en: "Asia Miles", zh: "亞洲萬里通" },
  { id: "other_asset", en: "Other asset", zh: "其他資產" },
];

export function groupForType(type: AccountType): AccountGroup {
  if (type === "credit" || type === "loan") return "credit";
  if (type === "investment" || type === "mpf" || type === "other_asset") return "assets";
  if (type === "property" || type === "mortgage") return "housing";
  if (type === "miles") return "loyalty";
  return "cash";
}

export function defaultTypeForGroup(group: AccountGroup): AccountType {
  if (group === "credit") return "credit";
  if (group === "assets") return "investment";
  if (group === "housing") return "property";
  if (group === "loyalty") return "miles";
  return "current";
}

export function typesInGroup(group: AccountGroup): AccountType[] {
  return ACCOUNT_TYPE_OPTIONS.map((o) => o.id).filter((id) => groupForType(id) === group);
}

export type BalanceBasis = "bank_total_incl_deposits" | "available_ex_deposits" | "holdings_derived" | "unverified";

export type Account = {
  id: string;
  name: string;
  nameZh: string;
  type: AccountType;
  currency: MoneyUnit;
  balance: number;
  includeInNetWorth: boolean;
  group: AccountGroup;
  hidden?: boolean;
  institution?: string;
  notes?: string;
  notesZh?: string;
  sortOrder?: number;
  linkedAccountId?: string;
  expectedReturn?: number;
  retireInclude?: boolean;
  /** When set, this investment account’s balance follows matching holdings. */
  stockBook?: "hk" | "us" | "all";
  holdingSync?: boolean;
  /** What the stored balance includes. Missing means not yet confirmed. */
  balanceBasis?: BalanceBasis;
  ownership?: "sole" | "joint";
  /** How much of this balance to treat as available for household planning. */
  planningAvailability?: "full_household" | "haircut_50" | "custom";
};

export type CategoryIconName =
  | "utensils"
  | "shopping"
  | "train"
  | "car"
  | "home"
  | "wrench"
  | "zap"
  | "wifi"
  | "heart"
  | "shield"
  | "graduation"
  | "film"
  | "sparkles"
  | "plane"
  | "building"
  | "map"
  | "ticket"
  | "umbrella"
  | "bag"
  | "landmark"
  | "piggy"
  | "repeat"
  | "wallet"
  | "gift"
  | "coins"
  | "trending"
  | "briefcase"
  | "gamepad"
  | "user"
  | "broom"
  | "tent"
  | "cup"
  | "book"
  | "file"
  | "clock"
  | "dollar"
  | "card"
  | "banknote"
  | "receipt"
  | "percent"
  | "calculator"
  | "vault"
  | "cart"
  | "store"
  | "tag"
  | "package"
  | "barcode"
  | "pizza"
  | "icecream"
  | "wine"
  | "beer"
  | "cake"
  | "apple"
  | "sandwich"
  | "salad"
  | "sofa"
  | "key"
  | "lamp"
  | "hammer"
  | "droplets"
  | "bed"
  | "bath"
  | "plug"
  | "paw"
  | "bird"
  | "fish"
  | "cat"
  | "dog"
  | "rabbit"
  | "bone"
  | "baby"
  | "milk"
  | "palmtree"
  | "luggage"
  | "ferris"
  | "sun"
  | "snow"
  | "moon"
  | "pill"
  | "activity"
  | "stethoscope"
  | "pulse"
  | "cross"
  | "bus"
  | "bike"
  | "ship"
  | "fuel"
  | "factory"
  | "hotel"
  | "shirt"
  | "glasses"
  | "watch"
  | "gem"
  | "scissors"
  | "users"
  | "handshake"
  | "presentation"
  | "scale"
  | "gavel"
  | "drama"
  | "clapper"
  | "popcorn"
  | "phone"
  | "laptop"
  | "tv"
  | "headphones"
  | "speaker"
  | "printer"
  | "battery"
  | "tablet"
  | "cpu"
  | "palette"
  | "library"
  | "church"
  | "dice"
  | "puzzle"
  | "joystick"
  | "music"
  | "mic"
  | "disc"
  | "radio"
  | "guitar"
  | "globe"
  | "signal"
  | "cloud"
  | "mail"
  | "share"
  | "camera"
  | "image"
  | "aperture"
  | "trophy"
  | "medal"
  | "run"
  | "dumbbell"
  | "calendar"
  | "hourglass"
  | "timer"
  | "alarm"
  | "bell"
  | "newspaper"
  | "podcast"
  | "play"
  | "crown"
  | "rss"
  | "leaf"
  | "tree"
  | "mountain"
  | "flower"
  | "waves"
  | "tram"
  | "taxi"
  | "parking"
  | "cookie"
  | "soup"
  | "pen"
  | "highlighter"
  | "chart"
  | "candle"
  | "atom"
  | "orbit"
  | "flame"
  | "wand"
  | "star"
  | "clover"
  | "sprout"
  | "sailboat"
  | "pie"
  | "bars"
  | "cards"
  | "more";

export type CategoryIconGroupId =
  | "financial"
  | "ecommerce"
  | "food"
  | "house"
  | "animal"
  | "baby"
  | "holiday"
  | "health"
  | "transport"
  | "city"
  | "clothes"
  | "business"
  | "drama"
  | "devices"
  | "culture"
  | "gaming"
  | "music"
  | "network"
  | "photo"
  | "sport"
  | "times"
  | "subscriptions"
  | "nature"
  | "themes";

export const CATEGORY_ICON_GROUPS: { id: CategoryIconGroupId; icons: CategoryIconName[] }[] = [
  { id: "financial", icons: ["wallet", "coins", "dollar", "piggy", "landmark", "trending", "card", "banknote", "receipt", "percent", "calculator", "vault"] },
  { id: "ecommerce", icons: ["shopping", "bag", "gift", "cart", "store", "tag", "package", "barcode"] },
  { id: "food", icons: ["utensils", "cup", "pizza", "icecream", "wine", "beer", "cake", "apple", "sandwich", "salad", "cookie", "soup"] },
  { id: "house", icons: ["home", "wrench", "zap", "broom", "sofa", "key", "lamp", "hammer", "droplets", "bed", "bath", "plug"] },
  { id: "animal", icons: ["paw", "bird", "fish", "cat", "dog", "rabbit", "bone"] },
  { id: "baby", icons: ["baby", "milk", "user"] },
  { id: "holiday", icons: ["plane", "tent", "ticket", "sparkles", "umbrella", "palmtree", "luggage", "ferris", "sun", "snow", "moon"] },
  { id: "health", icons: ["heart", "shield", "pill", "activity", "stethoscope", "pulse", "cross"] },
  { id: "transport", icons: ["train", "car", "bus", "bike", "ship", "fuel", "tram", "taxi", "parking"] },
  { id: "city", icons: ["building", "map", "factory", "hotel"] },
  { id: "clothes", icons: ["shirt", "glasses", "watch", "gem", "scissors"] },
  { id: "business", icons: ["briefcase", "file", "users", "handshake", "presentation", "scale", "gavel"] },
  { id: "drama", icons: ["film", "drama", "clapper", "popcorn"] },
  { id: "devices", icons: ["phone", "laptop", "tv", "headphones", "speaker", "printer", "battery", "tablet", "cpu"] },
  { id: "culture", icons: ["graduation", "book", "palette", "library", "church"] },
  { id: "gaming", icons: ["gamepad", "dice", "puzzle", "joystick"] },
  { id: "music", icons: ["music", "mic", "disc", "radio", "guitar"] },
  { id: "network", icons: ["wifi", "globe", "signal", "cloud", "mail", "share"] },
  { id: "photo", icons: ["camera", "image", "aperture"] },
  { id: "sport", icons: ["trophy", "medal", "run", "dumbbell"] },
  { id: "times", icons: ["clock", "calendar", "hourglass", "timer", "alarm", "bell"] },
  { id: "subscriptions", icons: ["repeat", "newspaper", "podcast", "play", "crown", "rss"] },
  { id: "nature", icons: ["leaf", "tree", "mountain", "flower", "waves"] },
  {
    id: "themes",
    icons: ["pen", "highlighter", "chart", "candle", "atom", "orbit", "flame", "wand", "star", "clover", "sprout", "sailboat", "pie", "bars", "cards", "more"],
  },
];

export const CATEGORY_ICONS: CategoryIconName[] = CATEGORY_ICON_GROUPS.flatMap((g) => g.icons);

export type FireSpendKind = "work" | "core" | "flex" | "irregular";

/** Behaviour this category drives in reports / the add sheet. `none` turns heuristics off. */
export type CategorySpecial = "none" | "housing" | "mortgagePrincipal" | "mortgageInterest" | "mortgageSplit";

export type Category = {
  id: string;
  name: string;
  nameZh: string;
  theme: LifeTheme;
  kind: "expense" | "income";
  icon: CategoryIconName;
  essential?: boolean;
  adhocDefault?: boolean;
  defaultAccountId?: string;
  parentId?: string;
  /** Order among siblings in the add-expense icon grid. */
  sortOrder?: number;
  fireSpendKind?: FireSpendKind;
  /** Housing / mortgage behaviour. Unset = infer from name until the category is saved. */
  special?: CategorySpecial;
  /** Exclude from Trends “exclude tax”. Unset = infer from name. */
  tax?: boolean;
};

export const MONTH_TOTAL_BUDGET_ID = "b-month-total";

export type Transaction = {
  id: string;
  type: TxType;
  amount: number;
  currency: MoneyUnit;
  accountId: string;
  toAccountId?: string;
  destAmount?: number;
  categoryId?: string;
  date: string;
  /** Local time HH:mm. A planned row is posted once this moment has passed. */
  time?: string;
  payee: string;
  payeeZh: string;
  note?: string;
  noteZh?: string;
  tags?: string[];
  tripId?: string;
  tripManual?: boolean;
  /** TripPlanner item key when this row came from a trip proposal. */
  plannerKey?: string;
  milesType?: "earn" | "burn" | "adjust" | "expiry";
  planned?: boolean;
  recurringId?: string;
  depositId?: string;
  /** Marathon / promo saving that owns this planned interest row. */
  promoId?: string;
  countsAsExpense?: boolean;
  housing?: boolean;
  adhoc?: boolean;
  /** Budget one-off paired with this expense. */
  adhocId?: string;
  fxToHkd?: number;
  /** When this row was entered on a device. Missing on older records. */
  createdAt?: string;
};

export type Recurring = {
  id: string;
  type: TxType;
  label: string;
  labelZh: string;
  amount: number;
  currency: MoneyUnit;
  accountId: string;
  toAccountId?: string;
  categoryId?: string;
  frequency: "weekly" | "monthly" | "quarterly" | "yearly";
  nextDate: string;
  chargedDay?: number;
  essential?: boolean;
  variable?: boolean;
  living?: boolean;
  countsAsExpense?: boolean;
  housing?: boolean;
  splitWithId?: string;
  destAmount?: number;
};

export type TimeSaving = {
  id: string;
  bank: string;
  startDate: string;
  endDate: string;
  rate: number;
  currency: Currency;
  amount: number;
  interest: number;
  accountId: string;
  /** Where principal+interest go at maturity (free text). */
  proceedsDestination?: string | null;
};

export type PromoAccessibility = "accessible" | "restricted" | "unknown";

export type PromoSaving = {
  id: string;
  accountId: string;
  /** Principal in `currency` (default HKD). It stays on the linked account — not a second asset. */
  residualHkd: number;
  currency?: Currency;
  rateSchedule: { from: string; to: string; rate: number }[];
  arrangementEnd: string;
  accessibility: PromoAccessibility;
  distinctFromTd: true;
  name?: string;
  nameZh?: string;
  /** Booked monthly interest when the user changed the estimate. */
  interestAdjustments?: { month: string; amount: number }[];
};

export type YearlyPlan = {
  id: string;
  salary: number;
  other: number;
  expense: number;
};

export type WishCard = {
  id: string;
  text: string;
};

export type AdhocBudget = {
  id: string;
  label: string;
  labelZh: string;
  amount: number;
  currency: MoneyUnit;
  month: string;
  date: string;
  time?: string;
  paidOn?: string;
  categoryId?: string;
  accountId?: string;
  tripId?: string;
  /** Ledger expense this one-off is paired with. */
  txId?: string;
  /** TripPlanner item key when this one-off came from a trip proposal. */
  plannerKey?: string;
  priceCards?: WishCard[];
  valueCards?: WishCard[];
};

export type Budget = {
  id: string;
  categoryId?: string;
  theme?: LifeTheme;
  label: string;
  labelZh: string;
  monthly: number;
  spent: number;
  /** Order on the budget screen. Unset keeps the saved order. */
  sortOrder?: number;
};

export type Trip = {
  id: string;
  name: string;
  nameZh: string;
  destination: string;
  start: string;
  end: string;
  status: "planning" | "booked" | "completed" | "cancelled";
  cashBudget: number;
  cashSaved: number;
  milesTarget: number;
  milesSaved: number;
  monthlyCash: number;
  /** TripPlanner book id, set from the trip’s link setup. */
  plannerId?: string;
  plannerTitle?: string;
  /** Last estimate sent from TripPlanner's 費用 view, in HKD at the rates of that moment. */
  plannerEstimate?: { amount: number; at: string; count: number };
};

export type WishItem = {
  id: string;
  name: string;
  price: number;
  currency: Currency;
  note?: string;
  categoryId?: string;
  priceCards?: WishCard[];
  valueCards?: WishCard[];
};

export type HoldingSource = "aastocks" | "ibkr" | "manual";
export type HoldingMarket = "hk" | "us";

export type Holding = {
  id: string;
  symbol: string;
  name: string;
  market: HoldingMarket;
  source: HoldingSource;
  quantity: number;
  currency: Currency;
  lastPrice: number;
  avgCost?: number;
  lastPriceAt?: string;
  accountId?: string;
  /** Free-text policy for FC, e.g. hold_only / no_add. */
  policyNote?: string;
};

export type Goal = {
  id: string;
  name: string;
  nameZh: string;
  current: number;
  target: number;
  currency: MoneyUnit;
  change30?: number;
};

export type Mortgage = {
  id: string;
  name: string;
  nameZh: string;
  accountId: string;
  original: number;
  startDate?: string;
  termYears?: number;
  outstanding: number;
  rate: number;
  pRate?: number;
  spread?: number;
  remainingMonths: number;
  paymentDay: number;
  type: "p" | "h" | "fixed";
  livingMode?: "own-mortgage" | "own-outright" | "rent" | "other";
  propertyAccountId?: string;
  paymentOverride?: number;
  /** Optional savings/current account whose balance backs or links to the mortgage rate package. */
  rateLinkedSavingsAccountId?: string | null;
  /** Manual interest and principal for YYYY-MM, instead of the formula. */
  scheduleEdits?: Record<string, { interest: number; principal: number }>;
};

export type Allowance = {
  id: string;
  label: string;
  labelZh: string;
  monthly: number;
  startAge: number;
  endAge?: number;
  payoutYears?: number;
  kind: "oaa" | "annuity" | "other";
  inflationAdjusted: boolean;
};

export type OneOff = {
  id: string;
  label: string;
  labelZh: string;
  amount: number;
  age: number;
};

export type FxRate = {
  currency: Currency;
  perHkd: number;
  asOf: string;
  source: string;
};

export type RetirementAccountType =
  | "MPF"
  | "ORSO"
  | "TVC"
  | "QDAP"
  | "PENSION"
  | "ANNUITY"
  | "OTHER_LOCKED_RETIREMENT";

export type ContributionFrequency = "monthly" | "quarterly" | "annual" | "one_off";

export type RetirementWithdrawalStrategy =
  | "lump_sum"
  | "annual_drawdown"
  | "scheduled_income"
  | "do_not_use_in_projection";

export type RetirementAccount = {
  id: string;
  name: string;
  type: RetirementAccountType;
  provider?: string;
  accountReferenceMasked?: string;
  currency: Currency;
  currentBalance: number;
  balanceAsOf: string;
  status: "active" | "contribution_stopped" | "withdrawal_phase" | "closed";
  accessibleAge: number;
  accessRule: "age_based" | "scheduled_income" | "manual";
  contributionFrequency: ContributionFrequency;
  employeeContributionAmount: number;
  employerContributionAmount: number;
  voluntaryContributionAmount: number;
  contributionStartDate?: string;
  contributionEndDate?: string;
  employeeContributionGrowthRate: number;
  employerContributionGrowthRate: number;
  voluntaryContributionGrowthRate: number;
  expectedAnnualReturnRate: number;
  annualFeeRate?: number;
  annualContributionChargeRate?: number;
  withdrawalStrategy: RetirementWithdrawalStrategy;
  plannedAnnualWithdrawal?: number;
  plannedWithdrawalStartAge?: number;
  plannedWithdrawalEndAge?: number;
  scheduledAnnualIncome?: number;
  scheduledIncomeStartAge?: number;
  scheduledIncomeEndAge?: number;
  scheduledIncomeGrowthRate?: number;
  scheduledMonthlyIncome?: number;
  scheduledIncomeYears?: number;
  includeInRetirementProjection: boolean;
  notes?: string;
  linkedAccountId?: string;
  createdAt: string;
  updatedAt: string;
};

export type RetirementAssetBucket =
  | "emergency_reserve"
  | "near_term_cash"
  | "pre_retirement_growth"
  | "early_retirement_bridge"
  | "mpf_orso_locked"
  | "annuity_or_pension_income"
  | "property_equity"
  | "other";

export type RetirementAssetAccess = {
  assetId: string;
  assetType: "account" | "holding" | "property" | "retirement_account";
  bucket: RetirementAssetBucket;
  accessibleFromAge?: number;
  reserveAmount?: number;
  canFundRetirementSpending: boolean;
  canFundBridgePeriod: boolean;
  includeInRetirementProjection: boolean;
};

export type RetirementPhaseExpenseRule = {
  phase: "pre_retirement" | "early_retirement" | "age_65_plus" | "mortgage_free" | "later_life";
  essentialSpendMultiplier: number;
  discretionarySpendMultiplier: number;
  travelSpendMultiplier: number;
  healthcareSpendMultiplier: number;
  irregularSpendMultiplier: number;
  propertyMaintenanceMultiplier: number;
  inflationRateOverride?: number;
};

export type LifePlanReturnMode = "nominal" | "real";

export type LifePlanSpendingStage = {
  id: string;
  label: string;
  startAge: number | null;
  endAge: number | null;
  monthlyLivingCostInTodayMoney: number | null;
  followsInflation: boolean;
  isEssential: boolean;
  notes: string;
};

export type RetirementLifePlan = {
  id: string;
  version: number;
  personal: {
    dateOfBirth: string | null;
    planStartDate: string | null;
    planEndAge: number | null;
    targetTerminalFinancialAssets: number | null;
  };
  currentJob: {
    enabled: boolean;
    endDate: string | null;
    grossMonthlyIncome: number | null;
    actualMonthlySpending: number | null;
    monthlySavingsOverride: number | null;
    annualIncomeGrowthRate: number | null;
    /** True when the income figure is already take-home (e.g. a ledger average). */
    incomeIsNet?: boolean;
  };
  lowerStressJob: {
    enabled: boolean;
    startDate: string | null;
    endDate: string | null;
    grossMonthlyIncome: number | null;
    estimatedNetMonthlyIncomeOverride: number | null;
    annualIncomeGrowthRate: number | null;
    monthlyLivingCost: number | null;
    livingCostFollowsInflation: boolean;
  };
  retirement: {
    startDate: string | null;
    annualInvestmentReturn: number | null;
    /** Return used while still working. Falls back to annualInvestmentReturn. */
    annualInvestmentReturnPre?: number | null;
    annualInflationRate: number | null;
    returnMode: LifePlanReturnMode;
    cashReserveMonths: number | null;
  };
  spendingStages: LifePlanSpendingStage[];
  mortgage: {
    enabled: boolean;
    outstandingBalance: number | null;
    monthlyPayment: number | null;
    endDate: string | null;
    annualInterestRate: number | null;
    paymentIncludedInCurrentSpending: boolean;
    paymentIncludedInRetirementLivingCost: boolean;
    earlyRepaymentPenaltyNotes: string;
  };
  assets: {
    financialAssets: number | null;
    selfOccupiedPropertyValue: number | null;
    selfOccupiedPropertyGrowthRate: number | null;
  };
  inheritedProperty: {
    enabled: boolean;
    expectedValue: number | null;
    expectedDate: string | null;
    annualGrowthRate: number | null;
    sell: boolean;
    sellDate: string | null;
    sellCostsRate: number | null;
    buyAnnuity?: boolean;
    annuityPremium?: number | null;
    annuityMonthly?: number | null;
    annuityStartAge?: number | null;
  };
  publicAnnuity: {
    enabled: boolean;
    purchaseDate: string | null;
    purchaseAmount: number | null;
    useInheritedSaleProceeds: boolean;
    monthlyPayout: number | null;
    payoutStartAge: number | null;
    payoutYears: number | null;
  };
  reverseMortgage: {
    enabled: boolean;
    startAge: number | null;
    ltv: number | null;
    monthlyPayout: number | null;
  };
};

