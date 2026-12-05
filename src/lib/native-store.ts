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
  reason?: string;
  detail?: string;
};

type Pending = {
  resolve: (reply: NativeReply) => void;
  timer: number;
};

const pending = new Map<string, Pending>();
let seq = 0;
let tail: Promise<unknown> = Promise.resolve();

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

function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const run = tail.then(job, job);
  tail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function nativeCall(action: "load" | "save" | "cloud", payload?: string, icloud = true): Promise<NativeReply> {
  ensureBridge();
  const handler = window.webkit?.messageHandlers?.money;
  if (!handler) return Promise.resolve({ ok: false, error: "bridge" });
  const id = `n${++seq}`;
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      pending.delete(id);
      resolve({ ok: false, error: "timeout" });
    }, 45000);
    pending.set(id, { resolve, timer });
    handler.postMessage({ id, action, payload, icloud });
  });
}

function demoBook(accounts: { id: string }[], edited: string): boolean {
  return !edited && accounts.some((a) => a.id === "bochk");
}

export type BackupStatus = "pulled" | "pushed" | "local" | "fail" | "off" | "signed-out" | "no-container" | "write-failed" | "empty";

export type BackupReport = { status: BackupStatus; detail?: string };

function saveStatus(saved: NativeReply): BackupReport {
  if (saved.error === "bridge") return { status: "off" };
  if (!saved.ok) return { status: "fail", detail: saved.detail || saved.error || saved.reason };
  if (saved.icloud) return { status: "pushed" };
  if (saved.reason === "signed-out") return { status: "signed-out" };
  if (saved.reason === "no-container") return { status: "no-container" };
  if (saved.reason === "write-failed") return { status: "write-failed", detail: saved.detail };
  return { status: "local", detail: saved.detail };
}

async function pushSnapshot(snap: AppSnapshot, editedAt: string): Promise<BackupReport> {
  const body = JSON.stringify({ editedAt, snapshot: snap });
  return saveStatus(await nativeCall("save", body, true));
}

/** Manual save always uploads. Manual restore reads the iCloud file only, not the copy already on this iPhone. */
export function backupToICloud(opts: {
  exportSnapshot: () => AppSnapshot;
  replaceAll: (snap: AppSnapshot) => Promise<void>;
  force: "pull" | "push";
}): Promise<BackupReport> {
  if (!isNativeApp()) return Promise.resolve({ status: "off" });
  return enqueue(() => backupOnce(opts));
}

async function backupOnce(opts: {
  exportSnapshot: () => AppSnapshot;
  replaceAll: (snap: AppSnapshot) => Promise<void>;
  force: "pull" | "push";
}): Promise<BackupReport> {
  if (opts.force === "pull") {
    const loaded = await nativeCall("cloud");
    if (loaded.error === "bridge") return { status: "off" };
    if (!loaded.ok) return { status: "fail", detail: loaded.error };
    if (loaded.reason === "signed-out") return { status: "signed-out" };
    if (loaded.reason === "no-container") return { status: "no-container" };
    const snap = loaded.snapshot && isAppSnapshot(loaded.snapshot) ? loaded.snapshot : null;
    if (!snap) return { status: "empty" };
    await opts.replaceAll(snap);
    return { status: "pulled" };
  }
  return pushSnapshot(opts.exportSnapshot(), new Date().toISOString());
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
  return enqueue(() => syncNativeOnce(opts));
}

async function syncNativeOnce(opts: {
  exportSnapshot: () => AppSnapshot;
  replaceAll: (snap: AppSnapshot) => Promise<void>;
  accounts: { id: string }[];
  transactions: { createdAt?: string; date: string; planned?: boolean }[];
  force?: "pull" | "push";
}): Promise<SyncResult> {
  if (opts.force === "push") {
    const report = await pushSnapshot(opts.exportSnapshot(), new Date().toISOString());
    if (report.status === "pushed") return "pushed";
    if (report.status === "off") return "off";
    if (report.status === "local" || report.status === "signed-out" || report.status === "no-container") return "ok";
    return "fail";
  }
  if (opts.force === "pull") {
    const report = await backupOnce({ ...opts, force: "pull" });
    if (report.status === "pulled") return "pulled";
    if (report.status === "off") return "off";
    return "fail";
  }
  const loaded = await nativeCall("load");
  if (!loaded.ok && loaded.error === "bridge") return "off";
  if (!loaded.ok) return "fail";
  const remote = loaded.snapshot && isAppSnapshot(loaded.snapshot) ? loaded.snapshot : null;
  const remoteAt = loaded.editedAt || remote?.exportedAt || "";
  const edited = localEditedAt() || latestTxnCreatedAt(opts.transactions);
  const demo = demoBook(opts.accounts, edited);
  if (remote && (demo || pickSyncSide(edited, remoteAt) === "pull")) {
    await opts.replaceAll(remote);
    return "pulled";
  }
  const snap = opts.exportSnapshot();
  const body = JSON.stringify({ editedAt: edited || snap.exportedAt, snapshot: snap });
  const saved = await nativeCall("save", body, !(demo && !remote));
  if (!saved.ok) return "fail";
  return saved.icloud ? "pushed" : "ok";
}

let pushTimer = 0;

export function scheduleNativePush(exportSnapshot: () => AppSnapshot) {
  if (!isNativeApp()) return;
  window.clearTimeout(pushTimer);
  pushTimer = window.setTimeout(() => {
    void enqueue(async () => {
      const snap = exportSnapshot();
      const body = JSON.stringify({ editedAt: localEditedAt() || snap.exportedAt, snapshot: snap });
      await nativeCall("save", body, true);
    });
  }, 1200);
}
