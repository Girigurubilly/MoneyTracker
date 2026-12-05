import { latestTxnCreatedAt, pickSyncSide } from "@/lib/sync-side";
import { localEditedAt } from "@/lib/drive-sync";
import { isAppSnapshot } from "@/lib/import-btp";
import type { AppSnapshot } from "@/store/app";
import type { SyncResult } from "@/lib/drive-sync";

type NativeReply = {
  ok?: boolean;
  error?: string;
  icloud?: boolean;
  editedAt?: string;
  snapshot?: AppSnapshot | null;
};

type Pending = {
  resolve: (reply: NativeReply) => void;
  timer: number;
};

const pending = new Map<string, Pending>();
let seq = 0;
let inflight: Promise<SyncResult> | null = null;

declare global {
  interface Window {
    __moneyNativeDone?: (id: string, reply: NativeReply) => void;
    webkit?: {
      messageHandlers?: {
        money?: { postMessage: (body: unknown) => void };
      };
    };
  }
}

export function isNativeApp(): boolean {
  if (typeof document !== "undefined" && document.documentElement.dataset.native === "ios") return true;
  return typeof navigator !== "undefined" && /MyMoneyTracker/.test(navigator.userAgent);
}

function ensureBridge() {
  if (typeof window === "undefined" || window.__moneyNativeDone) return;
  window.__moneyNativeDone = (id, reply) => {
    const job = pending.get(id);
    if (!job) return;
    window.clearTimeout(job.timer);
    pending.delete(id);
    job.resolve(reply);
  };
}

function nativeCall(action: "load" | "save", payload?: string, icloud = true): Promise<NativeReply> {
  ensureBridge();
  const handler = window.webkit?.messageHandlers?.money;
  if (!handler) return Promise.resolve({ ok: false, error: "bridge" });
  const id = `n${++seq}`;
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      pending.delete(id);
      resolve({ ok: false, error: "timeout" });
    }, 20000);
    pending.set(id, { resolve, timer });
    handler.postMessage({ id, action, payload, icloud });
  });
}

function demoBook(accounts: { id: string }[], edited: string): boolean {
  return !edited && accounts.some((a) => a.id === "bochk");
}

/** Keep a full copy in the app, and the same copy in iCloud when the phone is signed in. */
export function syncNativeStore(opts: {
  exportSnapshot: () => AppSnapshot;
  replaceAll: (snap: AppSnapshot) => Promise<void>;
  accounts: { id: string }[];
  transactions: { createdAt?: string; date: string; planned?: boolean }[];
  force?: "pull" | "push";
}): Promise<SyncResult> {
  if (!isNativeApp()) return Promise.resolve("off");
  if (inflight) return inflight;
  inflight = syncNativeOnce(opts).finally(() => {
    inflight = null;
  });
  return inflight;
}

async function syncNativeOnce(opts: {
  exportSnapshot: () => AppSnapshot;
  replaceAll: (snap: AppSnapshot) => Promise<void>;
  accounts: { id: string }[];
  transactions: { createdAt?: string; date: string; planned?: boolean }[];
  force?: "pull" | "push";
}): Promise<SyncResult> {
  const loaded = await nativeCall("load");
  if (!loaded.ok && loaded.error === "bridge") return "off";
  const remote = loaded.snapshot && isAppSnapshot(loaded.snapshot) ? loaded.snapshot : null;
  const remoteAt = loaded.editedAt || remote?.exportedAt || "";
  const edited = localEditedAt() || latestTxnCreatedAt(opts.transactions);
  const demo = demoBook(opts.accounts, edited);
  if (remote && (opts.force === "pull" || demo || pickSyncSide(edited, remoteAt) === "pull")) {
    await opts.replaceAll(remote);
    return "pulled";
  }
  if (opts.force === "pull") return "fail";
  const snap = opts.exportSnapshot();
  const body = JSON.stringify({ editedAt: edited || snap.exportedAt, snapshot: snap });
  const saved = await nativeCall("save", body, opts.force === "push" || !(demo && !remote));
  if (!saved.ok) return "fail";
  return saved.icloud ? "pushed" : "ok";
}

let pushTimer = 0;

export function scheduleNativePush(exportSnapshot: () => AppSnapshot) {
  if (!isNativeApp()) return;
  window.clearTimeout(pushTimer);
  pushTimer = window.setTimeout(() => {
    const snap = exportSnapshot();
    const body = JSON.stringify({ editedAt: localEditedAt() || snap.exportedAt, snapshot: snap });
    void nativeCall("save", body, true);
  }, 1200);
}
