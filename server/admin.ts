/**
 * Owner dashboard (ADMIN_EMAILS only): how the app is doing, what went wrong, who signed up, and a
 * few controls. Recent checks are kept without saying who made them.
 */
import type { Express, NextFunction, Request, Response } from "express";
import { getStore, type Store } from "./db";
import { readSessionEmail, type UserRecord } from "./auth";
import { accountFor } from "./linked";
import { isAdminEmail, platformOf, readStats, type DayStats } from "./stats";
import { countsAsBillableScan } from "./scanCount";
import { appOrigin, clean, escapeHtml, isEmailConfigured, normalizeEmail, sendEmail, today } from "./util";

const TTL = 400 * 86400;
const RECENT_MAX = 60;
const LOG_MAX = 50;
const USD = (n: number) => `$${n.toFixed(2)}`;

// ---- switches -------------------------------------------------------------------------------

export interface Switches {
  /** Offer the "watch an ad for 3 scans" card. */
  ads: boolean;
  /** Paid web searches: real prices, coupons, ratings. Off = AI estimates only. */
  webSearch: boolean;
  /** Muse's connection. */
  assistant: boolean;
  /** Email the owner a summary each morning. */
  dailyEmail: boolean;
  /** Email the owner when scans keep failing. */
  problemEmail: boolean;
  /** Email the owner about each new account and Pro sale. */
  eventEmail: boolean;
  /** Stop paid web searches for the day past this many dollars of AI cost. 0 = no limit. */
  dailyLimitUsd: number;
}
const DEFAULTS: Switches = { ads: true, webSearch: true, assistant: true, dailyEmail: true, problemEmail: true, eventEmail: true, dailyLimitUsd: 0 };
const SWITCH_KEY = "adm:switches";
let current: Switches = { ...DEFAULTS };
let overLimit = false;
let loadedAt = 0;

export const switches = () => current;
export const webSearchAllowed = () => current.webSearch && !overLimit;

async function aiSpendToday(s: Store): Promise<number> {
  const day = today();
  const [a, b] = await Promise.all([s.get(`stats:${day}:ai:tok_nusd`), s.get(`stats:${day}:ai:search_nusd`)]);
  return (Number(a || 0) + Number(b || 0)) / 1e9;
}

/** Re-read at most every 30 seconds. If the database is down, the last known settings stand. */
export async function refreshSwitches(force = false): Promise<void> {
  const s = getStore();
  if (!s) {
    current = { ...DEFAULTS };
    overLimit = false;
    return;
  }
  if (!force && Date.now() - loadedAt < 30_000) return;
  try {
    current = { ...DEFAULTS, ...((await s.get<Partial<Switches>>(SWITCH_KEY)) || {}) };
    overLimit = current.dailyLimitUsd > 0 && (await aiSpendToday(s)) >= current.dailyLimitUsd;
    loadedAt = Date.now();
  } catch (err: any) {
    console.warn("Switches read failed:", err?.message || err);
  }
}
export const withSwitches = (_req: Request, _res: Response, next: NextFunction) => void refreshSwitches().finally(() => next());

// ---- counting what happens ------------------------------------------------------------------

const METRICS = ["signups", "deletes", "photo", "barcode", "search", "failed", "notfound", "noprice", "ms", "timed", "p_store", "p_resale", "p_similar", "p_none", "p_error", "ads", "assistant"] as const;
type Metric = (typeof METRICS)[number];
const metricKey = (day: string, m: Metric) => `adm:${day}:${m}`;

export function count(m: Metric, by = 1): Promise<void> {
  const s = getStore();
  if (!s || by <= 0) return Promise.resolve();
  return s.incrby(metricKey(today(), m), Math.round(by), TTL).then(() => {}, () => {});
}

interface Recent { t: number; name: string; how: string; from: string; ms: number; result: "priced" | "no price" | "not found" | "failed"; error?: string }

async function pushTo<T>(key: string, row: T, max: number) {
  const s = getStore();
  if (!s) return;
  const list = (await s.get<T[]>(key)) || [];
  await s.set(key, [row, ...list].slice(0, max), { ex: 60 * 86400 });
}

/** Wraps /api/scan: timing, outcome and what was looked up. Never who. */
export function trackScan(req: Request, res: Response, next: NextFunction) {
  const started = Date.now();
  const b = req.body || {};
  const how = b.imageBase64 ? "photo" : b.barcode ? "barcode" : "search";
  const send = res.json.bind(res);
  let done = false;
  (res as any).json = (body: any) => {
    if (done || (res.statusCode < 500 && !body?.success)) return send(body); // refused input or out of scans
    done = true;
    const ms = Date.now() - started;
    const result: Recent["result"] = res.statusCode >= 500 ? "failed" : body?.found === false ? "not found" : countsAsBillableScan(body) ? "priced" : "no price";
    const row: Recent = {
      t: started,
      name: String(body?.data?.productName || (how === "barcode" ? `Barcode ${body?.barcode || b.barcode}` : how === "photo" ? "Photo" : "Search")).slice(0, 120),
      how,
      from: platformOf(req),
      ms,
      result,
      ...(result === "failed" ? { error: String(body?.error || "").slice(0, 200) } : {}),
    };
    const jobs = [count(how), count("ms", ms), count("timed"), pushTo("adm:recent", row, RECENT_MAX)];
    if (result === "failed") jobs.push(count("failed"), problem(row.error || "Scan failed", appOrigin(req)));
    if (result === "not found") jobs.push(count("notfound"));
    if (result === "no price") jobs.push(count("noprice"));
    // Waited for: a serverless function can be frozen right after it answers.
    Promise.race([Promise.allSettled(jobs), new Promise((r) => setTimeout(r, 1500))]).then(() => send(body));
    return res;
  };
  next();
}

export function trackPrices(kinds: string[], complete: boolean): Promise<void> {
  const m: Metric = kinds.includes("store") ? "p_store" : kinds.includes("resale") ? "p_resale" : kinds.includes("similar") ? "p_similar" : complete ? "p_none" : "p_error";
  return count(m);
}

const ownerEmails = () => [...new Set(clean(process.env.ADMIN_EMAILS).split(/[,\s]+/).map((e) => normalizeEmail(e)).filter((e): e is string => !!e).map(accountFor))];

async function emailOwner(subject: string, lines: string[], origin: string) {
  if (!isEmailConfigured()) return;
  const text = `${lines.join("\n")}\n\nOpen the owner dashboard: ${origin}/?owner=1`;
  const html = `<div style="font-family:system-ui,sans-serif;max-width:480px"><h2 style="margin:0 0 12px">${escapeHtml(subject)}</h2>${lines.map((l) => `<p style="margin:6px 0">${escapeHtml(l)}</p>`).join("")}<p><a href="${origin}/?owner=1">Open the owner dashboard</a></p></div>`;
  for (const to of ownerEmails()) await sendEmail({ to, subject, text, html });
}

/** Five failed scans in an hour: one email, then quiet for six hours. */
async function problem(message: string, origin: string) {
  const s = getStore();
  if (!s) return;
  await refreshSwitches();
  const n = await s.incr(`adm:failhour:${new Date().toISOString().slice(0, 13)}`, 7200);
  if (n < 5 || !current.problemEmail || !(await s.set("adm:problem-sent", 1, { ex: 6 * 3600, nx: true }))) return;
  await emailOwner("SwiftScan: scans are failing", [`${n} scans have failed in the last hour.`, `Latest error: ${message}`, "You won't get another of these for 6 hours."], origin);
}

/** New account or Pro sale. Never breaks what caused it, and stops at 20 a day. */
export async function tellOwner(subject: string, line: string): Promise<void> {
  try {
    const s = getStore();
    if (!s) return;
    await refreshSwitches();
    if (!current.eventEmail || (await s.incr(`adm:events:${today()}`, 2 * 86400)) > 20) return;
    await emailOwner(subject, [line], clean(process.env.APP_URL) || "https://www.swiftscan.store");
  } catch (err: any) {
    console.warn("Owner notice failed:", err?.message || err);
  }
}

// ---- reading it back ------------------------------------------------------------------------

type DayMetrics = Record<Metric, number>;
async function readMetrics(s: Store, days: string[]): Promise<Record<string, DayMetrics>> {
  const rows = await Promise.all(days.map(async (d) => [d, Object.fromEntries(await Promise.all(METRICS.map(async (m) => [m, Number((await s.get(metricKey(d, m))) || 0)]))) as DayMetrics] as const));
  return Object.fromEntries(rows);
}

const INDEX = "users:index";
export const indexUser = (s: Store, email: string) => s.sadd(INDEX, email);
async function allUsers(s: Store): Promise<string[]> {
  const known = new Set(await s.smembers(INDEX));
  // Accounts made before the index existed are found by key, once.
  if (!(await s.get("adm:users-indexed"))) {
    for (const k of await s.keys("user:*")) {
      const e = k.slice(5);
      if (!known.has(e)) await indexUser(s, e);
      known.add(e);
    }
    await s.set("adm:users-indexed", 1);
  }
  return [...known];
}

async function userCard(s: Store, email: string, plan: (e: string) => Promise<PlanInfo>) {
  const [u, p, items, alerts, bonus] = await Promise.all([
    s.get<UserRecord>(`user:${email}`),
    plan(email),
    s.get<any[]>(`items:${email}`),
    s.hgetall(`alerts:${email}`),
    p_bonus(email),
  ]);
  return u ? { email, joined: u.createdAt, ...p, savedScans: items?.length || 0, alerts: Object.keys(alerts).length, bonusScans: bonus } : null;
}
let p_bonus: (email: string) => Promise<number> = async () => 0;

export interface PlanInfo { plan: "free" | "apple" | "stripe" | "owner" | "pass"; until: number | null }
export interface AdminDeps {
  plan: (email: string) => Promise<PlanInfo>;
  grantPro: (email: string, days: number) => Promise<void>;
  removeGrant: (email: string) => Promise<void>;
  addBonus: (email: string, scans: number) => Promise<void>;
  bonus: (email: string) => Promise<number>;
  lastAiError: () => string;
}

const sum = <T,>(list: T[], f: (x: T) => number) => list.reduce((n, x) => n + f(x), 0);
const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "none yet");

export async function overview(s: Store, deps: AdminDeps, span: number) {
  const stats = await readStats(span);
  const metrics = await readMetrics(s, stats.map((d) => d.day));
  const m = (d: DayStats) => metrics[d.day];
  const people = (d: DayStats) => d.web.visitors + d.ios.visitors;
  const scans = (d: DayStats) => d.web.scans + d.ios.scans;
  const cost = (d: DayStats) => d.ai.tokenCostUsd + d.ai.paidSearchCostUsd;
  const all = (k: Metric) => sum(stats, (d) => m(d)[k]);

  const emails = await allUsers(s);
  const users = (await Promise.all(emails.slice(0, 500).map(async (e) => ({ email: e, joined: (await s.get<UserRecord>(`user:${e}`))?.createdAt || 0, ...(await deps.plan(e)) })))).filter((u) => u.joined);
  const paying = users.filter((u) => u.plan === "apple" || u.plan === "stripe");

  const lookups = all("p_store") + all("p_resale") + all("p_similar") + all("p_none") + all("p_error");
  const tried = all("photo") + all("barcode") + all("search");
  const [recent, log, cron, spend] = await Promise.all([
    s.get<Recent[]>("adm:recent"),
    s.get<any[]>("adm:log"),
    s.get<{ t: number; ok: boolean }>("adm:cron"),
    aiSpendToday(s),
  ]);
  const has = (...k: string[]) => k.every((x) => !!clean(process.env[x]));
  const cronLate = !cron || Date.now() - cron.t > 26 * 3600_000;
  const ai = deps.lastAiError();

  return {
    span,
    tiles: [
      { label: "People today", value: String(people(stats[0])) },
      { label: "Scans today", value: String(scans(stats[0])) },
      { label: "AI cost today", value: USD(spend) },
      { label: "Accounts", value: String(users.length), note: `${all("signups")} new` },
      { label: "Paying for Pro", value: String(paying.length), note: `${sum(stats, (d) => d.purchases.apple + d.purchases.stripe)} sales` },
      { label: "AI cost", value: USD(sum(stats, cost)), note: `${span} days` },
      { label: "Real price found", value: pct(all("p_store") + all("p_resale"), lookups), note: `of ${lookups} searches` },
      { label: "Failed scans", value: pct(all("failed"), tried), note: `${all("failed")} of ${tried}` },
      { label: "Average scan", value: all("timed") ? `${(all("ms") / all("timed") / 1000).toFixed(1)}s` : "none yet" },
      { label: "Ads watched", value: String(all("ads")) },
      { label: "Muse checks", value: String(all("assistant")) },
      { label: "Barcodes unknown", value: String(all("notfound")) },
    ],
    split: [
      { label: "Photo", value: all("photo") },
      { label: "Barcode", value: all("barcode") },
      { label: "Search", value: all("search") },
    ],
    prices: [
      { label: "Store price", value: all("p_store") },
      { label: "Resale only", value: all("p_resale") },
      { label: "Similar items only", value: all("p_similar") },
      { label: "Nothing found", value: all("p_none") },
      { label: "Search error", value: all("p_error") },
    ],
    days: stats.map((d) => ({ day: d.day, iphone: d.ios.visitors, web: d.web.visitors, scans: scans(d), signups: m(d).signups, sales: d.purchases.apple + d.purchases.stripe, failed: m(d).failed, cost: Number(cost(d).toFixed(4)) })),
    health: [
      { name: "Database", ok: true, detail: "Answering" },
      { name: "AI", ok: has("GoogleAIStudio") || has("GEMINI_API_KEY"), detail: ai ? `Last error: ${ai.slice(0, 160)}` : "No recent errors" },
      { name: "Backup AI", ok: has("ANTHROPIC_API_KEY"), detail: has("ANTHROPIC_API_KEY") ? "Ready" : "No key set" },
      { name: "Web price search", ok: process.env.GEMINI_SEARCH === "1" && webSearchAllowed(), detail: overLimit ? "Paused: today's spending limit was reached" : !current.webSearch ? "Turned off by you" : process.env.GEMINI_SEARCH === "1" ? "On" : "Off on the host" },
      { name: "eBay listings", ok: has("EBAY_CLIENT_ID", "EBAY_CLIENT_SECRET"), detail: has("EBAY_CLIENT_ID", "EBAY_CLIENT_SECRET") ? "Keys set" : "Waiting for eBay keys" },
      { name: "Email", ok: isEmailConfigured(), detail: isEmailConfigured() ? "Ready" : "Not set up" },
      { name: "Website payments", ok: has("STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"), detail: "Stripe" },
      { name: "iPhone payments", ok: clean(process.env.APPLE_IAP).toLowerCase() === "on", detail: "App Store" },
      { name: "Daily job", ok: !!cron?.ok && !cronLate, detail: cron ? `Last ran ${new Date(cron.t).toISOString()}${cron.ok ? "" : ", with an error"}` : "Not seen yet. It runs each morning." },
    ],
    recent: recent || [],
    users: users.sort((a, b) => b.joined - a.joined).slice(0, 25),
    switches: current,
    overLimit,
    log: log || [],
  };
}

export async function sendDailySummary(origin: string): Promise<boolean> {
  const s = getStore();
  if (!s) return false;
  await refreshSwitches(true);
  if (!current.dailyEmail) return false;
  const d = (await readStats(2))[1];
  if (!(await s.set(`adm:summary:${d.day}`, 1, { ex: 3 * 86400, nx: true }))) return false;
  const m = (await readMetrics(s, [d.day]))[d.day];
  const found = m.p_store + m.p_resale;
  const looked = found + m.p_similar + m.p_none + m.p_error;
  await emailOwner(`SwiftScan on ${d.day}`, [
    `People: ${d.ios.visitors} on iPhone, ${d.web.visitors} on the website`,
    `Scans: ${d.ios.scans + d.web.scans}. Failed: ${m.failed}`,
    `Real prices found: ${found} of ${looked} searches`,
    `New accounts: ${m.signups}. Pro sales: ${d.purchases.apple + d.purchases.stripe}. Ads watched: ${m.ads}`,
    `AI cost: ${USD(d.ai.tokenCostUsd + d.ai.paidSearchCostUsd)}`,
  ], origin);
  return true;
}

export const recordCron = (ok: boolean) => getStore()?.set("adm:cron", { t: Date.now(), ok }).then(() => {}, () => {}) ?? Promise.resolve();

export function registerAdminRoutes(app: Express, deps: AdminDeps) {
  p_bonus = deps.bonus;
  const owner = (req: Request, res: Response): { s: Store; email: string } | null => {
    res.setHeader("Cache-Control", "no-store");
    const s = getStore();
    const email = s ? readSessionEmail(req) : null;
    if (s && email && isAdminEmail(email)) return { s, email };
    res.status(email ? 403 : 401).json({ success: false, error: "Not allowed." });
    return null;
  };
  const run = (fn: (req: Request, res: Response, o: { s: Store; email: string }) => Promise<unknown>) => (req: Request, res: Response) => {
    const o = owner(req, res);
    if (!o) return;
    fn(req, res, o).catch((err: any) => {
      console.error("Admin error:", err?.message || err);
      if (!res.headersSent) res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
    });
  };
  const note = (what: string) => pushTo("adm:log", { t: Date.now(), what }, LOG_MAX);

  app.get(["/api/admin/overview", "/api/admin/overview/"], run(async (req, res, { s }) => {
    await refreshSwitches(true);
    const span = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 7;
    res.json({ success: true, ...(await overview(s, deps, span)) });
  }));

  app.get(["/api/admin/user", "/api/admin/user/"], run(async (req, res, { s }) => {
    const email = normalizeEmail(req.query.email);
    const user = email ? await userCard(s, accountFor(email), deps.plan) : null;
    if (!user) return res.status(404).json({ success: false, error: "No account with that email." });
    res.json({ success: true, user });
  }));

  app.post(["/api/admin/user", "/api/admin/user/"], run(async (req, res, { s }) => {
    const raw = normalizeEmail(req.body?.email);
    const email = raw ? accountFor(raw) : null;
    if (!email || !(await s.get(`user:${email}`))) return res.status(404).json({ success: false, error: "No account with that email." });
    const n = Math.trunc(Number(req.body?.amount));
    const action = String(req.body?.action || "");
    if (action === "grantPro") {
      if (!(n >= 1 && n <= 365)) return res.status(400).json({ success: false, error: "Choose 1 to 365 days." });
      await deps.grantPro(email, n);
      await note(`Gave ${email} ${n} days of Pro`);
    } else if (action === "removeGrant") {
      await deps.removeGrant(email);
      await note(`Removed free Pro from ${email}`);
    } else if (action === "addScans") {
      if (!(n >= 1 && n <= 100)) return res.status(400).json({ success: false, error: "Choose 1 to 100 scans." });
      await deps.addBonus(email, n);
      await note(`Gave ${email} ${n} bonus scans`);
    } else return res.status(400).json({ success: false, error: "Unknown action." });
    res.json({ success: true, user: await userCard(s, email, deps.plan) });
  }));

  app.post(["/api/admin/switches", "/api/admin/switches/"], run(async (req, res, { s }) => {
    await refreshSwitches(true);
    const next: Switches = { ...current };
    const changed: string[] = [];
    for (const k of ["ads", "webSearch", "assistant", "dailyEmail", "problemEmail", "eventEmail"] as const) {
      if (typeof req.body?.[k] === "boolean" && req.body[k] !== next[k]) {
        next[k] = req.body[k];
        changed.push(`${k} ${next[k] ? "on" : "off"}`);
      }
    }
    if (req.body?.dailyLimitUsd !== undefined) {
      const usd = Number(req.body.dailyLimitUsd);
      if (!(usd >= 0 && usd <= 1000)) return res.status(400).json({ success: false, error: "Enter a limit from $0 to $1000. $0 means no limit." });
      next.dailyLimitUsd = Math.round(usd * 100) / 100;
      changed.push(usd ? `spending limit ${USD(usd)}` : "no spending limit");
    }
    await s.set(SWITCH_KEY, next);
    if (changed.length) await note(`Changed: ${changed.join(", ")}`);
    await refreshSwitches(true);
    res.json({ success: true, switches: current, overLimit });
  }));
}
