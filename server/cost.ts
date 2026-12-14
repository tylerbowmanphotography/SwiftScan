/**
 * Cost controls for Gemini: which model runs first, how long results are reused,
 * and a per-person limit on the endpoints that are not a product scan.
 */
import type { Request, Response } from "express";
import { readSessionEmail } from "./auth";
import { SEARCH_GROUNDING_PRICE_USD, estimatedCostUsd, groundedQueryCount, usageFromGeminiResponse } from "./compare";
import { getStore } from "./db";
import { clientIp, hashShort } from "./util";

export const LITE_MODEL = "gemini-3.5-flash-lite";
export const STRONG_MODEL = "gemini-3.8-flash";
export const OVERFLOW_MODELS = ["gemini-3.6-flash", "gemini-3.1-flash-lite"] as const;

export const PHOTO_FIRST_EDGE = 768;
export const PHOTO_RETRY_EDGE = 1280;

/** Photos start on the stronger model. A known barcode or typed text starts on the lite model. */
export function modelsForScan(photo: boolean, envModel = process.env.GEMINI_MODEL): string[] {
  const base = photo
    ? [STRONG_MODEL, LITE_MODEL, ...OVERFLOW_MODELS]
    : [LITE_MODEL, STRONG_MODEL, ...OVERFLOW_MODELS];
  const override = envModel?.trim();
  const list = override ? [override, ...base] : [...base];
  return list.filter((m, i) => !!m && list.indexOf(m) === i);
}

export function hasUsablePrice(raw: any): boolean {
  const n = (v: unknown) => {
    const x = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : Number.NaN;
    return Number.isFinite(x) && x > 0 && x <= 100_000;
  };
  return !!(raw && typeof raw === "object" && (n(raw.goodPrice) || n(raw.msrp)));
}

/** A photo reply that did not actually identify the item. Missing confidence is not unreadability. */
export function photoUnreadable(raw: any): boolean {
  if (!raw || typeof raw !== "object") return true;
  const name = String(raw.productName || raw.name || "").trim();
  if (name.length < 3) return true;
  if (/^(scanned (product|item)|unknown( product)?|unidentified)$/i.test(name)) return true;
  const summary = String(raw.summary || "");
  if (/cannot (read|identify|tell)|not sure what|unreadable|unable to (read|identify)/i.test(summary)) return true;
  const c = raw.confidence;
  if (typeof c === "number" && Number.isFinite(c)) {
    const norm = c > 1 ? c / 100 : c;
    if (norm < 0.35) return true;
  }
  return false;
}

/** Empty, unparseable, or a photo the model could not read. Quota and timeouts are not soft. */
export function isSoftAiFailure(err: unknown): boolean {
  const m = err instanceof Error ? err.message : String(err ?? "");
  if (/429|quota|rate.?limit|timeout|timed out|aborted|unavailable|503|502|500|not configured|ran out of time|ECONN|fetch failed|socket/i.test(m)) {
    return false;
  }
  return /parse|json|empty|unreadable|missing a price/i.test(m);
}

function clamp(n: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** Repeat barcode and text price checks. Default 21 days, always between 14 and 30. */
export function scanCacheSeconds(raw = process.env.SCAN_CACHE_DAYS): number {
  return Math.round(clamp(Number(raw), 14, 30, 21) * 86400);
}

/** Coupon and deals searches. Default 18 hours, always between 12 and 24. */
export function hoursCacheSeconds(raw: string | undefined, fallbackHours = 18): number {
  return Math.round(clamp(Number(raw), 12, 24, fallbackHours) * 3600);
}

export function couponCacheSeconds(): number {
  return hoursCacheSeconds(process.env.COUPON_CACHE_HOURS, 18);
}

export function dealsCacheSeconds(): number {
  return hoursCacheSeconds(process.env.DEALS_CACHE_HOURS, 18);
}

export function auxAiPerHour(kind: "model" | "light" = "model"): number {
  const raw = kind === "light" ? process.env.AI_AUX_LIGHT_PER_HOUR : process.env.AI_AUX_PER_HOUR;
  const n = Number(raw);
  const fallback = kind === "light" ? 180 : 40;
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(1000, Math.round(n));
}

const memoryHits = new Map<string, { n: number; exp: number }>();

/** Test-only reset for the in-memory limiter used when no database is configured. */
export function resetAuxBudgetForTests() {
  memoryHits.clear();
}

/** True when this id is over the limit (the call is counted either way). */
export async function consumeAuxBudget(id: string, max: number, windowSec = 3600): Promise<boolean> {
  const key = `rl:aux:${id}`;
  const store = getStore();
  if (store) {
    try {
      return (await store.incr(key, windowSec)) > max;
    } catch {
      return false;
    }
  }
  const now = Date.now();
  const e = memoryHits.get(key);
  if (!e || e.exp <= now) {
    memoryHits.set(key, { n: 1, exp: now + windowSec * 1000 });
    return false;
  }
  e.n += 1;
  return e.n > max;
}

export function auxCallerId(req: Request): string {
  const email = readSessionEmail(req);
  if (email) return `u:${hashShort(email)}`;
  return `ip:${hashShort(clientIp(req))}`;
}

/** Sends 429 and returns true when this IP or signed-in user is over the aux limit. */
export async function blockAuxAi(req: Request, res: Response, kind: "model" | "light" = "model"): Promise<boolean> {
  const blocked = await consumeAuxBudget(`${kind}:${auxCallerId(req)}`, auxAiPerHour(kind));
  if (!blocked) return false;
  res.status(429).json({
    success: false,
    error: "Too many requests. Please wait a bit and try again.",
    suggestions: [],
  });
  return true;
}

/** Names SwiftScan already knows, plus a short static list. Not a model. */
export const SUGGESTION_CATALOG = [
  "Apple AirPods Pro",
  "Apple iPhone",
  "Bose QuietComfort headphones",
  "Coca-Cola",
  "Cheerios",
  "Dyson vacuum",
  "Instant Pot",
  "Kindle Paperwhite",
  "KitchenAid mixer",
  "LEGO set",
  "Logitech MX Master",
  "Nike Air Force 1",
  "Nintendo Switch",
  "Oral-B toothbrush",
  "PlayStation 5",
  "Samsung Galaxy",
  "Sony WH-1000XM5",
  "Sony headphones",
  "Tide pods",
  "Xbox Series X",
  "Yeti tumbler",
];

export const SUGGEST_CATALOG_KEY = "suggest:catalog:v1";

export function suggestProducts(query: string, extra: string[] = []): string[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, " ");
  if (q.length < 2) return [];
  const words = q.split(" ").filter(Boolean);
  const seen = new Set<string>();
  const ranked: { s: string; rank: number }[] = [];
  for (const raw of [...extra, ...SUGGESTION_CATALOG]) {
    const s = String(raw || "").trim().replace(/\s+/g, " ");
    const key = s.toLowerCase();
    if (key.length < 2 || seen.has(key)) continue;
    const starts = key.startsWith(q);
    const hit = starts || key.includes(q) || words.every((w) => key.includes(w));
    if (!hit) continue;
    seen.add(key);
    ranked.push({ s, rank: starts ? 0 : 1 });
  }
  ranked.sort((a, b) => a.rank - b.rank || a.s.length - b.s.length);
  return ranked.slice(0, 6).map((r) => r.s);
}

export function mapsSearchUrl(productName: string, location?: string): string {
  const q = [productName, location].map((s) => String(s || "").trim()).filter(Boolean).join(" ");
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}

/** Rough token count for cost logs. Images use a flat tile estimate plus size. */
export function estimateTokens(contents: unknown, outputText = ""): number {
  let chars = outputText.length;
  let imageBytes = 0;
  const walk = (node: unknown, depth: number) => {
    if (depth > 8 || node == null) return;
    if (typeof node === "string") {
      chars += node.length;
      return;
    }
    if (typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const x of node) walk(x, depth + 1);
      return;
    }
    const data = (node as { inlineData?: { data?: unknown } }).inlineData?.data;
    if (typeof data === "string") imageBytes += Math.floor((data.length * 3) / 4);
    else for (const v of Object.values(node as Record<string, unknown>)) walk(v, depth + 1);
  };
  walk(contents, 0);
  const textTokens = Math.ceil(chars / 4);
  const imageTokens = imageBytes > 0 ? Math.max(258, Math.ceil(imageBytes / 750)) : 0;
  return textTokens + imageTokens;
}

export function reportedOrEstimatedTokens(contents: unknown, outputText: string, response?: any): number {
  const n = response?.usageMetadata?.totalTokenCount;
  if (typeof n === "number" && Number.isFinite(n) && n > 0) return Math.round(n);
  return estimateTokens(contents, outputText);
}

export interface GeminiCallCostSummary {
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  thoughtsTokens: number | null;
  exactTokens: boolean;
  searchQueries: number;
  tokenUsd: number | null;
  searchUsd: number;
  logLine: string;
}

export function summarizeGeminiCall(args: {
  model: string;
  purpose?: string;
  ok: boolean;
  contents: unknown;
  outputText: string;
  response?: any;
  now?: Date;
}): GeminiCallCostSummary {
  const purpose = args.purpose || "ai";
  const usage = usageFromGeminiResponse(args.response);
  const exactTokens = usage.inputTokens != null && usage.outputTokens != null;
  const inputTokens = usage.inputTokens ?? estimateTokens(args.contents, "");
  const outputTokens = usage.outputTokens ?? (args.outputText ? estimateTokens("", args.outputText) : 0);
  const totalTokens = exactTokens ? inputTokens + outputTokens : reportedOrEstimatedTokens(args.contents, args.outputText, args.response);
  const searchQueries = groundedQueryCount(args.response);
  const tokenUsd = estimatedCostUsd("gemini", args.model, inputTokens, outputTokens, args.now);
  const searchUsd = searchQueries > 0 ? SEARCH_GROUNDING_PRICE_USD : 0;
  const extras = [
    `in=${inputTokens}`,
    `out=${outputTokens}`,
    usage.thoughtsTokens != null ? `thoughts=${usage.thoughtsTokens}` : "",
    `searchQueries=${searchQueries}`,
    tokenUsd != null ? `tokenUsd=${tokenUsd.toFixed(6)}` : "",
    searchUsd > 0 ? `searchUsd=${searchUsd.toFixed(6)}` : "",
  ].filter(Boolean).join(" ");
  const logLine = `AI provider=gemini model=${args.model} purpose=${purpose} tokens~${totalTokens} ok=${args.ok ? 1 : 0} ${extras}`;
  return {
    totalTokens,
    inputTokens,
    outputTokens,
    thoughtsTokens: usage.thoughtsTokens,
    exactTokens,
    searchQueries,
    tokenUsd,
    searchUsd,
    logLine,
  };
}
