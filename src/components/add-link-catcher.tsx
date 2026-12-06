import { useEffect, useRef, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { useApp } from "@/store/app";
import { useT, useUi } from "@/store/ui";
import {
  addLinkQueryFromText,
  addPrefillFromDraft,
  clearPendingAddLinkSearch,
  matchAccountForAddLink,
  parseAddLinkSearch,
  pendingAddLinkSearch,
  stashAddLinkSearch,
  stripAddLinkFromUrl,
} from "@/lib/add-link";

function standaloneApp(): boolean {
  if (typeof window === "undefined") return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true || window.matchMedia("(display-mode: standalone)").matches;
}

let pasteOffered = false;
const pasteSubs = new Set<() => void>();

function setPasteOffered(on: boolean) {
  if (pasteOffered === on) return;
  pasteOffered = on;
  pasteSubs.forEach((fn) => fn());
}

export function shortcutPasteOffered(): boolean {
  return pasteOffered;
}

export function subscribeShortcutPaste(fn: () => void): () => void {
  pasteSubs.add(fn);
  return () => pasteSubs.delete(fn);
}

export function useShortcutPaste(): boolean {
  return useSyncExternalStore(subscribeShortcutPaste, shortcutPasteOffered, () => false);
}

export function requestShortcutPaste() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event("money-shortcut-paste"));
}

/**
 * Opens the add-transaction sheet from a Shortcuts link or a copied `mtadd` line.
 * Never auto-saves. iOS drops ? and # when opening the Home Screen icon, so that
 * path uses the clipboard. The Today header + button runs the paste.
 */
export function AddLinkCatcher() {
  const t = useT();
  const ready = useApp((s) => s.ready);
  const accounts = useApp((s) => s.accounts);
  const openAdd = useUi((s) => s.openAdd);
  const lastApplied = useRef<string | null>(null);

  const applyRaw = (raw: string) => {
    if (!raw || lastApplied.current === raw) return false;
    const draft = parseAddLinkSearch(raw);
    if (!draft) return false;
    lastApplied.current = raw;
    const accountId = matchAccountForAddLink(draft.cardHint, accounts);
    const { prefill, accountId: matched } = addPrefillFromDraft(draft, accountId);
    openAdd(draft.type, matched, prefill);
    clearPendingAddLinkSearch();
    const clean = stripAddLinkFromUrl();
    window.history.replaceState(window.history.state, "", clean);
    setPasteOffered(false);
    return true;
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    stashAddLinkSearch(window.location.href);
  }, []);

  useEffect(() => {
    if (!ready || typeof window === "undefined") return;

    const apply = () => {
      stashAddLinkSearch(window.location.href);
      const raw = pendingAddLinkSearch();
      if (!raw) return;
      applyRaw(raw);
    };

    const pasteNow = () => {
      void (async () => {
        try {
          const text = await navigator.clipboard.readText();
          const q = addLinkQueryFromText(text);
          if (!applyRaw(q)) toast(t.add.pasteShortcutMiss);
        } catch {
          toast(t.add.pasteShortcutMiss);
        }
      })();
    };

    apply();
    if (standaloneApp() && !lastApplied.current) setPasteOffered(true);
    const hide = window.setTimeout(() => setPasteOffered(false), 20000);
    const queue = (window as Window & { launchQueue?: { setConsumer: (cb: (launch: { targetURL?: string }) => void) => void } }).launchQueue;
    queue?.setConsumer((launch) => {
      if (launch.targetURL) stashAddLinkSearch(launch.targetURL);
      apply();
    });
    window.addEventListener("pageshow", apply);
    window.addEventListener("focus", apply);
    window.addEventListener("money-shortcut-paste", pasteNow);
    return () => {
      window.clearTimeout(hide);
      window.removeEventListener("pageshow", apply);
      window.removeEventListener("focus", apply);
      window.removeEventListener("money-shortcut-paste", pasteNow);
    };
  }, [ready, accounts, openAdd, t]);

  return null;
}