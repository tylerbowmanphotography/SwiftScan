/**
 * Usage stats: how many people use SwiftScan, on the website and the iPhone app.
 *
 * Counted on the server, so the iPhone app (which never loads the website) is included.
 * Per day and per platform we keep: unique devices that opened SwiftScan, unique devices that
 * scanned, number of scans, and Pro purchases. Device IDs are the existing anonymous device
 * cookie, hashed again here; no emails or IPs are stored.
 */
import type { Request } from "express";
import { getStore } from "./db";
import { accountFor } from "./linked";
import { clean, hashShort, readCookie, today } from "./util";

export type Platform = "ios" | "web";
const TTL = 60 * 60 * 24 * 400; // keep ~13 months

/** iPhone app requests come from React Native's networking (CFNetwork), not a browser. */
export function platformOf(req: Request): Platform {
  const hint = String(req.headers["x-swiftscan-client"] || "").toLowerCase();
  if (hint === "ios") return "ios";
  if (hint === "web") return "web";
  const ua = String(req.headers["user-agent"] || "");
  return /CFNetwork|Darwin/i.test(ua) && !/Mozilla/i.test(ua) ? "ios" : "web";
}

function visitorKey(req: Request): string | null {
  const dev = readCookie(req, "ss_d");
  if (!dev) return null;
  return hashShort("stats:" + dev.split(".")[0], 16);
}

async function bump(kind: "opens" | "scans", req: Request) {
  const store = getStore();
  if (!store) return;
  const day = today();
  const p = platformOf(req);
  const who = visitorKey(req);
  const jobs: Promise<unknown>[] = [store.sadd("stats:days", day)];
  if (kind === "scans") jobs.push(store.incr(`stats:${day}:scans:${p}`, TTL));
  if (who) {
    // A hash per day keeps one entry per device; we only need the count of fields.
    jobs.push(store.hset(`stats:${day}:${kind === "opens" ? "openers" : "scanners"}:${p}`, who, 1));
  }
  await Promise.all(jobs);
}

/** Never let stats slow down or break a request. */
export function recordOpen(req: Request) {
  bump("opens", req).catch(() => {});
}
export function recordScanStat(req: Request) {
  bump("scans", req).catch(() => {});
}
export function recordPurchaseStat(source: "apple" | "stripe") {
  const store = getStore();
  if (!store) return;
  store.incr(`stats:${today()}:purchases:${source}`, TTL).catch(() => {});
}

export interface AiCallStatInput {
  provider: "gemini" | "anthropic";
  model: string;
  purpose: string;
  ok: boolean;
  inputTokens: number | null;
  outputTokens: number | null;
  thoughtsTokens?: number | null;
  searchQueries?: number;
  tokenUsd: number | null;
  searchUsd?: number;
}

export interface DayAiStats {
  calls: number;
  failedCalls: number;
  scanCalls: number;
  cachedScans: number;
  groundedCalls: number;
  inputTokens: number;
  outputTokens: number;
  thoughtsTokens: number;
  tokenCostUsd: number;
  paidSearchCostUsd: number;
  avgTokenCostPerScanUsd: number | null;
  avgTotalCostPerScanUsd: number | null;
}

const NANO_USD = 1_000_000_000;

export function recordCachedScanStat() {
  const store = getStore();
  if (!store) return;
  const day = today();
  Promise.all([
    store.sadd("stats:days", day),
    store.incr(`stats:${day}:ai:cached_scans`, TTL),
  ]).catch(() => {});
}

export function recordAiCallStat(entry: AiCallStatInput) {
  if (entry.purpose === "compare") return;
  const store = getStore();
  if (!store) return;
  const day = today();
  const jobs: Promise<unknown>[] = [
    store.sadd("stats:days", day),
    store.incr(`stats:${day}:ai:calls`, TTL),
  ];
  if (!entry.ok) jobs.push(store.incr(`stats:${day}:ai:failed`, TTL));
  if (entry.purpose === "scan") jobs.push(store.incr(`stats:${day}:ai:scan_calls`, TTL));
  if ((entry.searchQueries || 0) > 0) jobs.push(store.incr(`stats:${day}:ai:grounded`, TTL));
  if (entry.inputTokens && entry.inputTokens > 0) jobs.push(store.incrby(`stats:${day}:ai:in_tok`, entry.inputTokens, TTL));
  if (entry.outputTokens && entry.outputTokens > 0) jobs.push(store.incrby(`stats:${day}:ai:out_tok`, entry.outputTokens, TTL));
  if (entry.thoughtsTokens && entry.thoughtsTokens > 0) jobs.push(store.incrby(`stats:${day}:ai:thought_tok`, entry.thoughtsTokens, TTL));
  if (entry.tokenUsd && entry.tokenUsd > 0) jobs.push(store.incrby(`stats:${day}:ai:tok_nusd`, Math.round(entry.tokenUsd * NANO_USD), TTL));
  if (entry.searchUsd && entry.searchUsd > 0) jobs.push(store.incrby(`stats:${day}:ai:search_nusd`, Math.round(entry.searchUsd * NANO_USD), TTL));
  Promise.all(jobs).catch(() => {});
}

export interface DayStats {
  day: string;
  web: { visitors: number; scanners: number; scans: number };
  ios: { visitors: number; scanners: number; scans: number };
  purchases: { apple: number; stripe: number };
  ai: DayAiStats;
}

const roundUsd = (nanos: number) => Number((nanos / NANO_USD).toFixed(6));

export async function readStats(days: number): Promise<DayStats[]> {
  const store = getStore();
  if (!store) return [];
  const out: DayStats[] = [];
  const now = Date.now();
  for (let i = 0; i < days; i++) {
    const d = new Date(now - i * 86400_000);
    const day = today(d);
    const count = async (k: string) => Object.keys((await store.hgetall(k)) || {}).length;
    const num = async (k: string) => Number((await store.get(k)) || 0);
    const [
      wv, ws, wn, iv, is, inn, pa, ps,
      aiCalls, aiFailed, aiScanCalls, aiCachedScans, aiGrounded,
      aiInTok, aiOutTok, aiThoughtTok, aiTokNanos, aiSearchNanos,
    ] = await Promise.all([
      count(`stats:${day}:openers:web`),
      count(`stats:${day}:scanners:web`),
      num(`stats:${day}:scans:web`),
      count(`stats:${day}:openers:ios`),
      count(`stats:${day}:scanners:ios`),
      num(`stats:${day}:scans:ios`),
      num(`stats:${day}:purchases:apple`),
      num(`stats:${day}:purchases:stripe`),
      num(`stats:${day}:ai:calls`),
      num(`stats:${day}:ai:failed`),
      num(`stats:${day}:ai:scan_calls`),
      num(`stats:${day}:ai:cached_scans`),
      num(`stats:${day}:ai:grounded`),
      num(`stats:${day}:ai:in_tok`),
      num(`stats:${day}:ai:out_tok`),
      num(`stats:${day}:ai:thought_tok`),
      num(`stats:${day}:ai:tok_nusd`),
      num(`stats:${day}:ai:search_nusd`),
    ]);
    const tokenCostUsd = roundUsd(aiTokNanos);
    const paidSearchCostUsd = roundUsd(aiSearchNanos);
    const deliveredScans = wn + inn > 0 ? wn + inn : aiScanCalls + aiCachedScans;
    out.push({
      day,
      web: { visitors: wv, scanners: ws, scans: wn },
      ios: { visitors: iv, scanners: is, scans: inn },
      purchases: { apple: pa, stripe: ps },
      ai: {
        calls: aiCalls,
        failedCalls: aiFailed,
        scanCalls: aiScanCalls,
        cachedScans: aiCachedScans,
        groundedCalls: aiGrounded,
        inputTokens: aiInTok,
        outputTokens: aiOutTok,
        thoughtsTokens: aiThoughtTok,
        tokenCostUsd,
        paidSearchCostUsd,
        avgTokenCostPerScanUsd: deliveredScans > 0 ? Number((tokenCostUsd / deliveredScans).toFixed(6)) : null,
        avgTotalCostPerScanUsd: deliveredScans > 0 ? Number(((tokenCostUsd + paidSearchCostUsd) / deliveredScans).toFixed(6)) : null,
      },
    });
  }
  return out;
}

/** Signed-in emails allowed to see stats (ADMIN_EMAILS, comma separated). */
export function isAdminEmail(email: string | null): boolean {
  if (!email) return false;
  const list = clean(process.env.ADMIN_EMAILS).toLowerCase().split(/[,\s]+/).filter(Boolean);
  return list.some((e) => accountFor(e) === accountFor(email.toLowerCase()));
}
