import type { Account, Currency, TxType } from "./types";

/** Query keys Shortcuts / deep links may pass. */
export const ADD_LINK_KEYS = ["add", "amount", "merchant", "payee", "card", "note", "currency", "date"] as const;

const PENDING_ADD = "money-pending-add-search";

export type AddLinkDraft = {
  type: Extract<TxType, "expense" | "income">;
  /** Digits for the amount field (no currency symbol). Empty if amount missing/invalid. */
  amountText: string;
  amount: number | null;
  merchant: string;
  cardHint: string;
  note: string;
  currency?: Currency;
  date?: string;
};

export type AddPrefill = {
  amount?: string;
  payee?: string;
  currency?: Currency;
  date?: string;
};

const CURRENCY_RE = /^(HKD|USD|JPY|CNY|TWD|THB|GBP|EUR|AUD|SGD|CAD|CHF|MOP|KRW)$/i;

function searchParamsFrom(search: string | URLSearchParams): URLSearchParams {
  if (typeof search !== "string") return new URLSearchParams(search);
  const raw = search.trim();
  if (!raw) return new URLSearchParams();
  return new URLSearchParams(raw.startsWith("?") ? raw.slice(1) : raw);
}

export function hasAddLinkParam(search: string | URLSearchParams): boolean {
  const params = searchParamsFrom(search);
  const add = (params.get("add") || "").trim().toLowerCase();
  return add === "expense" || add === "income" || add === "1" || add === "true";
}

/** Strip control chars and limit length; never execute URL content. */
export function sanitizeAddText(raw: string | null | undefined, maxLen = 120): string {
  if (!raw) return "";
  return String(raw)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/[\t\n\r\f\v]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

/**
 * Parse an amount from Shortcuts / URL text.
 * Accepts plain numbers, decimals, optional thousands separators and currency symbols.
 */
export function parseAddAmount(raw: string | null | undefined): number | null {
  if (raw == null) return null;
  let s = String(raw)
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xff10 + 48))
    .replace(/[．，]/g, (ch) => (ch === "．" ? "." : ","))
    .replace(/\u00a0/g, " ")
    .trim();
  if (!s) return null;
  s = s
    .replace(/^(HKD|USD|JPY|CNY|EUR|GBP|AUD|SGD|CAD|CHF|MOP|KRW|TWD|THB)\s*/i, "")
    .replace(/[€£¥￥₩]/g, "")
    .replace(/HK\s*\$/gi, "")
    .replace(/\$/g, "")
    .replace(/\s+/g, "")
    .replace(/,/g, "");
  if (!s || !/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) return null;
  // Keep cents-ish precision without floating noise for display.
  const rounded = Math.round(n * 10000) / 10000;
  return rounded;
}

export function formatAddAmountText(amount: number): string {
  if (!Number.isFinite(amount)) return "";
  if (Number.isInteger(amount)) return String(amount);
  return String(amount);
}

function parseAddType(raw: string | null): AddLinkDraft["type"] | null {
  const v = (raw || "").trim().toLowerCase();
  if (v === "expense" || v === "1" || v === "true") return "expense";
  if (v === "income") return "income";
  return null;
}

function parseAddDate(raw: string | null): string | undefined {
  const s = sanitizeAddText(raw, 32);
  if (!s) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return undefined;
}

function parseAddCurrency(raw: string | null): Currency | undefined {
  const s = sanitizeAddText(raw, 8);
  if (!s || !CURRENCY_RE.test(s)) return undefined;
  return s.toUpperCase() as Currency;
}

/** Parse `?add=expense&amount=…&merchant=…&card=…` (also accepts URLSearchParams). */
export function parseAddLinkSearch(search: string | URLSearchParams): AddLinkDraft | null {
  const params = searchParamsFrom(search);
  const type = parseAddType(params.get("add"));
  if (!type) return null;

  const amount = parseAddAmount(params.get("amount"));
  const merchant = sanitizeAddText(params.get("merchant") || params.get("payee"));
  const cardHint = sanitizeAddText(params.get("card"));
  const note = sanitizeAddText(params.get("note"));
  const currency = parseAddCurrency(params.get("currency"));
  const date = parseAddDate(params.get("date"));

  // Need at least one useful field so a bare ?add=expense does not spam the sheet.
  if (amount == null && !merchant && !cardHint && !note) return null;

  return {
    type,
    amount,
    amountText: amount == null ? "" : formatAddAmountText(amount),
    merchant,
    cardHint,
    note,
    currency,
    date,
  };
}

/**
 * Match a Wallet card/pass name to an account only when the name clearly matches.
 * No "first credit card" fallback — unmatched card stays as a note.
 */
export function matchAccountForAddLink(cardHint: string, accounts: Account[]): string | undefined {
  const hint = sanitizeAddText(cardHint, 160);
  if (!hint) return undefined;
  const h = hint.toLowerCase();
  const last4 = hint.match(/\*(\d{4})/)?.[1] ?? hint.match(/(?:^|\D)(\d{4})\s*$/)?.[1];

  const scored = accounts
    .filter((a) => !a.hidden)
    .map((a) => {
      const n = `${a.name} ${a.nameZh} ${a.institution ?? ""}`.toLowerCase().trim();
      if (!n) return { id: a.id, score: 0 };
      let score = 0;
      const compactH = h.replace(/\s+/g, "");
      const compactN = n.replace(/\s+/g, "");
      if (compactN && (compactH === compactN || compactH.includes(compactN) || compactN.includes(compactH))) score += 5;
      if (a.name && h === a.name.toLowerCase()) score += 5;
      if (a.nameZh && h === a.nameZh.toLowerCase()) score += 5;
      if (/hsbc|滙豐/.test(h) && /hsbc|滙豐/.test(n)) score += 3;
      if (/hang seng|恒生/.test(h) && /hang seng|恒生/.test(n)) score += 3;
      if (/standard chartered|渣打/.test(h) && /渣打|standard/.test(n)) score += 3;
      if (/國泰|cathay/.test(h) && /國泰|cathay/.test(n)) score += 4;
      if (/万事達|萬事達|mastercard/.test(h) && /万事達|萬事達|master/.test(n)) score += 2;
      if (/boc|中銀|bank of china/.test(h) && /中銀|boc/.test(n)) score += 3;
      if (/aeon|永旺/.test(h) && /aeon|永旺/.test(n)) score += 3;
      if (/citi|花旗/.test(h) && /citi|花旗/.test(n)) score += 3;
      if (/octopus|八達通/.test(h) && /octopus|八達通/.test(n)) score += 4;
      if (/visa/.test(h) && /visa/.test(n)) score += 1;
      if (/credit|信用卡/.test(h) && (a.type === "credit" || /credit|信用卡/.test(n))) score += 1;
      if (last4 && (n.includes(last4) || (a.name || "").includes(last4))) score += 3;
      return { id: a.id, score };
    })
    .sort((a, b) => b.score - a.score);

  const best = scored[0];
  // Require a clear match; do not guess the first credit card.
  if (!best || best.score < 3) return undefined;
  if (scored[1] && scored[1].score === best.score) return undefined;
  return best.id;
}

/** Build the composer note/payee: merchant, plus unmatched card or extra note. */
export function buildAddLinkPayee(draft: Pick<AddLinkDraft, "merchant" | "cardHint" | "note">, accountMatched: boolean): string {
  const parts: string[] = [];
  if (draft.merchant) parts.push(draft.merchant);
  if (draft.cardHint && !accountMatched) parts.push(draft.cardHint);
  if (draft.note) parts.push(draft.note);
  return sanitizeAddText(parts.join(" · "), 160);
}

export function addPrefillFromDraft(draft: AddLinkDraft, accountId?: string): { accountId?: string; prefill: AddPrefill } {
  const matched = Boolean(accountId);
  return {
    accountId,
    prefill: {
      amount: draft.amountText || undefined,
      payee: buildAddLinkPayee(draft, matched) || undefined,
      currency: draft.currency,
      date: draft.date,
    },
  };
}

/** Pull `add=…` from a query string, a `#add=…` hash, or a clipboard line starting with `mtadd`. */
export function addLinkQueryFromText(text: string): string {
  const raw = String(text || "").trim();
  if (!raw) return "";
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    /* keep the raw text */
  }
  const fromUrl = addLinkQueryFromHref(decoded);
  if (fromUrl) return fromUrl;
  const body = decoded.replace(/^mtadd[:\s]+/i, "").trim();
  const q = body.startsWith("?") ? body : `?${body}`;
  return hasAddLinkParam(q) ? q : "";
}

export function addLinkQueryFromHref(href: string): string {
  const raw = String(href || "");
  if (!raw) return "";
  try {
    const u = new URL(raw, "https://girigurubilly.github.io/MoneyTracker/");
    if (hasAddLinkParam(u.search)) return u.search;
    const hash = u.hash.startsWith("#") ? u.hash.slice(1) : u.hash;
    if (hash && hasAddLinkParam(hash.startsWith("?") ? hash : `?${hash}`)) {
      return hash.startsWith("?") ? hash : `?${hash}`;
    }
  } catch {
    /* fall through to a raw scan */
  }
  const match = raw.match(/(?:^|[?#&])(add=(?:expense|income|1|true)(?:&[^#\s]*)?)/i);
  if (!match) return "";
  const q = match[1].startsWith("?") ? match[1] : `?${match[1]}`;
  return hasAddLinkParam(q) ? q : "";
}

export function stashAddLinkSearch(search: string): void {
  if (typeof sessionStorage === "undefined") return;
  const q = addLinkQueryFromText(search);
  if (!q) return;
  try {
    sessionStorage.setItem(PENDING_ADD, q.startsWith("?") ? q : `?${q}`);
  } catch {
    /* ignore */
  }
}

export function pendingAddLinkSearch(): string {
  if (typeof window === "undefined") return "";
  const live = addLinkQueryFromText(window.location.href);
  if (live) return live;
  try {
    return sessionStorage.getItem(PENDING_ADD) || "";
  } catch {
    return "";
  }
}

export function clearPendingAddLinkSearch(): void {
  try {
    sessionStorage.removeItem(PENDING_ADD);
  } catch {
    /* ignore */
  }
}

/** Drop add-link keys from a URL; returns pathname + search + hash. */
export function stripAddLinkFromUrl(href?: string): string {
  const u = new URL(href || (typeof window !== "undefined" ? window.location.href : "https://example.com/"));
  for (const key of ADD_LINK_KEYS) u.searchParams.delete(key);
  const hash = u.hash.startsWith("#") ? u.hash.slice(1) : u.hash;
  if (hash && hasAddLinkParam(hash.startsWith("?") ? hash : `?${hash}`)) u.hash = "";
  const q = u.searchParams.toString();
  return `${u.pathname}${q ? `?${q}` : ""}${u.hash}`;
}

/** Example Open URL for the Home Screen icon. `webapp://` keeps `#` and drops `?`. */
export function addLinkOpenUrlTemplate(originPath = "https://girigurubilly.github.io/MoneyTracker/"): string {
  const base = originPath.replace(/^https?:\/\//, "").replace(/\/$/, "");
  return `webapp://${base}/#add=expense&amount=AMOUNT&merchant=MERCHANT&card=CARD`;
}
