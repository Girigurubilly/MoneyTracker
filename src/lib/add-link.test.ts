import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  addLinkOpenUrlTemplate,
  addLinkQueryFromHref,
  addLinkQueryFromText,
  addPrefillFromDraft,
  buildAddLinkPayee,
  hasAddLinkParam,
  matchAccountForAddLink,
  parseAddAmount,
  parseAddLinkSearch,
  sanitizeAddText,
  stripAddLinkFromUrl,
} from "./add-link.ts";
import type { Account } from "./types.ts";

const accounts: Account[] = [
  {
    id: "hsbc-red",
    name: "HSBC Red",
    nameZh: "滙豐 Red 信用卡",
    type: "credit",
    currency: "HKD",
    balance: 0,
    includeInNetWorth: true,
    group: "credit",
    sortOrder: 1,
  },
  {
    id: "scb-cathay",
    name: "SCB Cathay MC",
    nameZh: "國泰萬事達卡",
    type: "credit",
    currency: "HKD",
    balance: 0,
    includeInNetWorth: true,
    group: "credit",
    sortOrder: 2,
  },
  {
    id: "cash",
    name: "Cash",
    nameZh: "現金",
    type: "cash",
    currency: "HKD",
    balance: 0,
    includeInNetWorth: true,
    group: "cash",
    sortOrder: 0,
  },
];

describe("parseAddAmount", () => {
  it("reads plain numbers, decimals, separators and currency symbols", () => {
    assert.equal(parseAddAmount("12.5"), 12.5);
    assert.equal(parseAddAmount("HK$443.60"), 443.6);
    assert.equal(parseAddAmount("HKD 1,234.50"), 1234.5);
    assert.equal(parseAddAmount("$9"), 9);
    assert.equal(parseAddAmount("  88  "), 88);
    assert.equal(parseAddAmount("１２.５"), 12.5);
  });

  it("ignores empty or invalid amounts", () => {
    assert.equal(parseAddAmount(""), null);
    assert.equal(parseAddAmount(null), null);
    assert.equal(parseAddAmount("abc"), null);
    assert.equal(parseAddAmount("-3"), null);
  });
});

describe("parseAddLinkSearch", () => {
  it("parses expense deep links for Shortcuts", () => {
    const draft = parseAddLinkSearch(
      "?add=expense&amount=12.50&merchant=Starbucks&card=HSBC%20Red",
    );
    assert.ok(draft);
    assert.equal(draft!.type, "expense");
    assert.equal(draft!.amount, 12.5);
    assert.equal(draft!.amountText, "12.5");
    assert.equal(draft!.merchant, "Starbucks");
    assert.equal(draft!.cardHint, "HSBC Red");
  });

  it("accepts payee as merchant alias and add=1 as expense", () => {
    const draft = parseAddLinkSearch("add=1&amount=20&payee=MTR");
    assert.equal(draft?.type, "expense");
    assert.equal(draft?.merchant, "MTR");
    assert.equal(draft?.amount, 20);
  });

  it("sanitizes text and drops control characters", () => {
    const draft = parseAddLinkSearch("?add=expense&merchant=Hi\u0000there&amount=1");
    assert.equal(draft?.merchant, "Hithere");
    assert.equal(sanitizeAddText("a\nb\tc"), "a b c");
  });

  it("returns null without add= or without useful fields", () => {
    assert.equal(parseAddLinkSearch("?amount=12&merchant=X"), null);
    assert.equal(parseAddLinkSearch("?add=expense"), null);
    assert.equal(parseAddLinkSearch("?add=transfer&amount=1"), null);
    assert.equal(hasAddLinkParam("?add=expense&amount=1"), true);
    assert.equal(hasAddLinkParam("?foo=1"), false);
  });

  it("reads the same fields from a webapp:// hash", () => {
    const q = addLinkQueryFromHref(
      "webapp://girigurubilly.github.io/MoneyTracker/#add=expense&amount=12.5&merchant=Cafe%20de%20Coral&card=HSBC",
    );
    const draft = parseAddLinkSearch(q);
    assert.equal(draft?.amount, 12.5);
    assert.equal(draft?.merchant, "Cafe de Coral");
    assert.equal(draft?.cardHint, "HSBC");
  });

  it("reads a clipboard line that does not need a URL", () => {
    const q = addLinkQueryFromText("mtadd add=expense&amount=38&merchant=Cafe de Coral&card=HSBC");
    const draft = parseAddLinkSearch(q);
    assert.equal(draft?.amount, 38);
    assert.equal(draft?.merchant, "Cafe de Coral");
    assert.equal(draft?.cardHint, "HSBC");
  });

  it("builds a prefill and never marks the draft as saved", () => {
    const draft = parseAddLinkSearch("?add=expense&amount=9&merchant=Cafe&card=Unknown%20Card");
    assert.ok(draft);
    const accountId = matchAccountForAddLink(draft!.cardHint, accounts);
    assert.equal(accountId, undefined);
    const { prefill } = addPrefillFromDraft(draft!, accountId);
    assert.equal(prefill.amount, "9");
    assert.equal(prefill.payee, "Cafe · Unknown Card");
    // Parser only returns a draft; saving stays in the composer confirm path.
    assert.equal("id" in draft!, false);
    assert.equal((draft as { saved?: boolean }).saved, undefined);
  });
});

describe("matchAccountForAddLink", () => {
  it("matches a clear card name and refuses weak guesses", () => {
    assert.equal(matchAccountForAddLink("HSBC Red Credit Card", accounts), "hsbc-red");
    assert.equal(matchAccountForAddLink("國泰萬事達卡", accounts), "scb-cathay");
    assert.equal(matchAccountForAddLink("Random Visa", accounts), undefined);
    assert.equal(matchAccountForAddLink("", accounts), undefined);
  });
});

describe("buildAddLinkPayee", () => {
  it("keeps unmatched card as note text", () => {
    assert.equal(buildAddLinkPayee({ merchant: "Park", cardHint: "Other Card", note: "" }, false), "Park · Other Card");
    assert.equal(buildAddLinkPayee({ merchant: "Park", cardHint: "HSBC Red", note: "" }, true), "Park");
  });
});

describe("stripAddLinkFromUrl", () => {
  it("removes add-link keys so refresh does not reopen the sheet", () => {
    const cleaned = stripAddLinkFromUrl(
      "https://girigurubilly.github.io/MoneyTracker/?add=expense&amount=12&merchant=A&card=B&keep=1#x",
    );
    assert.equal(cleaned, "/MoneyTracker/?keep=1#x");
    assert.equal(addLinkOpenUrlTemplate().includes("add=expense"), true);
  });
});
