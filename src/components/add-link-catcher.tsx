import { useEffect, useRef } from "react";
import { useApp } from "@/store/app";
import { useUi } from "@/store/ui";
import {
  addPrefillFromDraft,
  clearPendingAddLinkSearch,
  matchAccountForAddLink,
  parseAddLinkSearch,
  pendingAddLinkSearch,
  stashAddLinkSearch,
  stripAddLinkFromUrl,
} from "@/lib/add-link";

/**
 * Opens the add-transaction sheet from a Shortcuts / deep-link query
 * (`?add=expense&amount=…&merchant=…&card=…`). Never auto-saves.
 */
export function AddLinkCatcher() {
  const ready = useApp((s) => s.ready);
  const accounts = useApp((s) => s.accounts);
  const openAdd = useUi((s) => s.openAdd);
  const lastApplied = useRef<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    // Keep the query across onboarding redirects (same idea as trip hashes).
    stashAddLinkSearch(window.location.href);
  }, []);

  useEffect(() => {
    if (!ready || typeof window === "undefined") return;

    const apply = () => {
      stashAddLinkSearch(window.location.href);
      const raw = pendingAddLinkSearch();
      if (!raw) {
        lastApplied.current = null;
        return;
      }
      if (lastApplied.current === raw) return;
      const draft = parseAddLinkSearch(raw);
      if (!draft) {
        clearPendingAddLinkSearch();
        return;
      }
      lastApplied.current = raw;
      const accountId = matchAccountForAddLink(draft.cardHint, accounts);
      const { prefill, accountId: matched } = addPrefillFromDraft(draft, accountId);
      openAdd(draft.type, matched, prefill);
      clearPendingAddLinkSearch();
      const clean = stripAddLinkFromUrl();
      window.history.replaceState(window.history.state, "", clean);
    };

    apply();
    const queue = (window as Window & { launchQueue?: { setConsumer: (cb: (launch: { targetURL?: string }) => void) => void } }).launchQueue;
    queue?.setConsumer((launch) => {
      if (launch.targetURL) stashAddLinkSearch(launch.targetURL);
      apply();
    });
    window.addEventListener("pageshow", apply);
    window.addEventListener("focus", apply);
    return () => {
      window.removeEventListener("pageshow", apply);
      window.removeEventListener("focus", apply);
    };
  }, [ready, accounts, openAdd]);

  return null;
}
