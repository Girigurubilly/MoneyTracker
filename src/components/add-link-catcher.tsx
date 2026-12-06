import { useEffect, useRef, useState } from "react";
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

/**
 * Opens the add-transaction sheet from a Shortcuts link or a copied `mtadd` line.
 * Never auto-saves. iOS drops ? and # when opening the Home Screen icon, so that
 * path uses the clipboard.
 */
export function AddLinkCatcher() {
  const t = useT();
  const ready = useApp((s) => s.ready);
  const accounts = useApp((s) => s.accounts);
  const openAdd = useUi((s) => s.openAdd);
  const lastApplied = useRef<string | null>(null);
  const [offerPaste, setOfferPaste] = useState(false);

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
    setOfferPaste(false);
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

    apply();
    if (standaloneApp() && !lastApplied.current) setOfferPaste(true);
    const hide = window.setTimeout(() => setOfferPaste(false), 20000);
    const queue = (window as Window & { launchQueue?: { setConsumer: (cb: (launch: { targetURL?: string }) => void) => void } }).launchQueue;
    queue?.setConsumer((launch) => {
      if (launch.targetURL) stashAddLinkSearch(launch.targetURL);
      apply();
    });
    window.addEventListener("pageshow", apply);
    window.addEventListener("focus", apply);
    return () => {
      window.clearTimeout(hide);
      window.removeEventListener("pageshow", apply);
      window.removeEventListener("focus", apply);
    };
  }, [ready, accounts, openAdd]);

  async function pasteNow() {
    try {
      const text = await navigator.clipboard.readText();
      const q = addLinkQueryFromText(text);
      if (!applyRaw(q)) toast(t.add.pasteShortcutMiss);
    } catch {
      toast(t.add.pasteShortcutMiss);
    }
  }

  if (!offerPaste) return null;
  return (
    <button
      type="button"
      className="fixed left-1/2 top-[max(0.6rem,env(safe-area-inset-top))] z-[80] -translate-x-1/2 rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent"
      onClick={() => void pasteNow()}
    >
      {t.add.pasteShortcut}
    </button>
  );
}