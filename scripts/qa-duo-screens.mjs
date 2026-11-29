#!/usr/bin/env node
/**
 * Capture MoneyTracker layouts at official Safari 27.1 iPhone Duo viewports
 * plus a normal Pro-class phone, a short phone landscape, and desktop.
 * Does not deploy or bump the service worker.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";

const BASE = process.env.QA_BASE_URL || "http://127.0.0.1:8080";
const OUT = process.env.QA_OUT_DIR || "/workspace/MoneyTracker/qa-duo";

const VIEWPORTS = [
  { id: "phone-390", width: 390, height: 844, note: "Existing QA / typical iPhone" },
  { id: "phone-pro-393", width: 393, height: 852, note: "Pro-class portrait" },
  { id: "duo-outer-portrait", width: 382, height: 580, note: "Duo outer portrait (svh)" },
  { id: "duo-outer-landscape", width: 594, height: 368, note: "Duo outer landscape (svh)" },
  { id: "duo-inner-portrait", width: 669, height: 867, note: "Duo inner portrait, one tab (svh)" },
  { id: "duo-inner-landscape", width: 951, height: 585, note: "Duo inner landscape, one tab (svh)" },
  { id: "duo-split", width: 385, height: 571, note: "Duo inner two windows (svh)" },
  { id: "desktop", width: 1280, height: 800, note: "Desktop regression" },
  { id: "phone-landscape", width: 852, height: 390, note: "Short phone landscape — must not get sidebar" },
];

const PAGES = [
  { id: "today", path: "/" },
  { id: "budget", path: "/budget" },
  { id: "assets", path: "/assets" },
  { id: "reports", path: "/reports" },
  { id: "retirement", path: "/reports/retirement" },
];

mkdirSync(OUT, { recursive: true });

function expectedChrome({ width, height }) {
  const roomy = width >= 560;
  const rail = width >= 900 && height >= 520;
  const short = height <= 480;
  return { roomy, rail, short, phoneChrome: !rail };
}

async function boot(page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem("hk-life-money-onboarded", "1");
    } catch {
      /* ignore */
    }
  });
}

async function layoutProbe(page) {
  return page.evaluate(() => {
    const shell = document.querySelector(".app-shell");
    const main = document.querySelector(".app-main");
    const nav = document.querySelector(".app-nav-dock");
    const rail = document.querySelector(".app-rail");
    const fab = document.querySelector(".app-fab");
    const spread = document.querySelector(".today-spread, .page-spread");
    const cs = (el) => (el ? getComputedStyle(el) : null);
    const shellCs = cs(shell);
    const mainCs = cs(main);
    const navCs = cs(nav);
    const railCs = cs(rail);
    const fabCs = cs(fab);
    const spreadCs = cs(spread);
    const visible = (style) => Boolean(style) && style.display !== "none" && style.visibility !== "hidden";
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      shellWidth: shell ? Math.round(shell.getBoundingClientRect().width) : 0,
      mainMarginLeft: mainCs ? Math.round(parseFloat(mainCs.marginLeft) || 0) : 0,
      bottomNav: visible(navCs),
      sidebar: visible(railCs),
      fab: visible(fabCs),
      spreadDisplay: spreadCs?.display ?? "none",
      spreadColumns: spreadCs?.gridTemplateColumns ?? "",
      overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
      scrollWidth: document.documentElement.scrollWidth,
    };
  });
}

const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const report = [];

try {
  for (const vp of VIEWPORTS) {
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    await boot(page);

    const row = { ...vp, expected: expectedChrome(vp), shots: [], probe: null, issues: [] };

    for (const scr of PAGES) {
      const resp = await page.goto(`${BASE}${scr.path}`, { waitUntil: "domcontentloaded", timeout: 30000 });
      await page.locator(".app-shell").waitFor({ timeout: 15000 });
      await page.waitForTimeout(scr.id === "today" ? 600 : 400);
      const probe = await layoutProbe(page);
      if (!row.probe) row.probe = probe;

      const name = `${vp.id}--${scr.id}`;
      const path = `${OUT}/${name}.png`;
      await page.screenshot({ path, fullPage: false });
      row.shots.push({ name, path, status: resp?.status() ?? 0 });

      const exp = row.expected;
      if (scr.id === "today") {
        if (probe.sidebar !== exp.rail) row.issues.push(`sidebar ${probe.sidebar} expected ${exp.rail}`);
        if (probe.bottomNav !== exp.phoneChrome) row.issues.push(`bottomNav ${probe.bottomNav} expected ${exp.phoneChrome}`);
        if (exp.phoneChrome && probe.fab !== true) {
          // FAB only renders on Today and not when a sheet is open
          row.issues.push(`fab missing on today with phone chrome`);
        }
        if (!exp.phoneChrome && probe.fab) row.issues.push("fab visible in rail chrome");
        if (exp.rail && probe.mainMarginLeft < 200) row.issues.push(`main margin ${probe.mainMarginLeft} expected ~224`);
        if (!exp.rail && probe.mainMarginLeft > 8) row.issues.push(`main margin ${probe.mainMarginLeft} expected 0`);
        if (!exp.rail && probe.shellWidth > vp.width + 1) row.issues.push(`shell wider than viewport (${probe.shellWidth})`);
        if (exp.roomy && !exp.rail && probe.shellWidth < Math.min(vp.width, 560) - 2) {
          row.issues.push(`shell still clamped (${probe.shellWidth}) on roomy width`);
        }
        if (!exp.roomy && probe.shellWidth > 512 + 1) row.issues.push(`narrow shell exceeded max-w-lg (${probe.shellWidth})`);
        if (probe.overflowX) row.issues.push(`horizontal overflow ${probe.scrollWidth}px`);
        if (exp.roomy && scr.id === "today" && !String(probe.spreadDisplay).includes("grid")) {
          row.issues.push(`today spread is ${probe.spreadDisplay}, expected grid`);
        }
        if (!exp.roomy && probe.spreadDisplay === "grid") {
          row.issues.push("today spread is grid on a narrow phone width");
        }
      }
    }

    if (vp.id === "duo-outer-landscape" || vp.id === "phone-landscape") {
      await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(600);
      const addBtn = page.getByRole("button", { name: /新增|Add|記一筆|支出|Expense/i }).first();
      try {
        await addBtn.click({ timeout: 4000 });
        await page.waitForTimeout(500);
        const name = `${vp.id}--today-add`;
        const path = `${OUT}/${name}.png`;
        await page.screenshot({ path, fullPage: false });
        row.shots.push({ name, path, status: 200 });
        await page.keyboard.press("Escape");
        await page.waitForTimeout(200);
      } catch (err) {
        row.issues.push(`add sheet shot failed: ${err.message}`);
      }
    }

    report.push(row);
    await context.close();
    const flag = row.issues.length ? "ISSUES" : "ok";
    console.log(
      `${vp.id.padEnd(22)} ${vp.width}x${vp.height}  rail=${row.probe?.sidebar} nav=${row.probe?.bottomNav} shell=${row.probe?.shellWidth} ml=${row.probe?.mainMarginLeft}  ${flag}`,
    );
    for (const issue of row.issues) console.log(`  - ${issue}`);
  }
} finally {
  await browser.close();
}

writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
const failed = report.filter((r) => r.issues.length);
console.log(`\nWrote ${OUT} (${report.reduce((n, r) => n + r.shots.length, 0)} shots). ${failed.length} viewport(s) with issues.`);
if (failed.length) process.exitCode = 1;
