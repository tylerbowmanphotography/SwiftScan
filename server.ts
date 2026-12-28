import express from "express";
import path from "path";
import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";
import { grantProDays, planInfo, registerMonetizationRoutes, removeGrantedPro, scanQuota } from "./server/monetization";
import { ADS_TXT_BODY, APP_ADS_TXT_BODY } from "./server/adsTxt";
import { registerAuthRoutes } from "./server/auth";
import { registerReferralRoutes } from "./server/referral";
import { registerAccountRoutes } from "./server/account";
import { registerAlertRoutes, type PriceEstimate } from "./server/alerts";
import { registerDeadlineRoutes } from "./server/deadlines";
import { registerPushRoutes } from "./server/push";
import { getStore } from "./server/db";
import { hashShort } from "./server/util";
import {
  buildCouponPrompt,
  buildStoreDealsPrompt,
  DEAL_STORES,
  dealStore,
  cleanCoupons,
  couponCacheKey,
  domainOf,
  fallbackCouponLinks,
  groundedSources,
  type CouponResult,
} from "./server/coupons";
import { buildRatingFormatPrompt, buildRatingPrompt, buildRatingSearchPrompt, cleanEmbeddedRating, cleanRating, ratingCacheKey, type ProductRating } from "./server/ratings";
import { registerPricePageRoutes, sharePayload } from "./server/pricePages";
import { normalizeProductScanResult } from "./server/normalizeScan";
import { registerAdminRoutes, trackPrices, trackScan, webSearchAllowed, withSwitches } from "./server/admin";
import { addBonusScans, readBonusAllowance } from "./server/referral";
import { registerAssistantRoutes } from "./server/assistant";
import { withBackup } from "./server/hedge";
import { buildPriceFormatPrompt, buildPriceSearchPrompt, cleanFoundPrices, findEbayPrices, findPrices, priceCacheKey, type SearchStage } from "./server/priceFinder";
import type { FoundPrices } from "./src/utils/findPrices";
import { readPrice } from "./src/utils/prices";
import { readReceiptDate } from "./src/utils/receipts";
import { attachObservedPrices } from "./server/observedPrices";
import {
  CLAUDE_RESERVE_MS,
  GeminiNotConfiguredError,
  aiProviderHooks,
  anthropicApiKey,
  anthropicModel,
  callAnthropic,
  callAnthropicDetailed,
  extractAndParseJSON,
  geminiDeadline,
  redactSecrets,
  runAiFallback,
} from "./server/ai";
import {
  LITE_MODEL,
  PHOTO_FIRST_EDGE,
  SUGGEST_CATALOG_KEY,
  blockAuxAi,
  couponCacheSeconds,
  dealsCacheSeconds,
  isSoftAiFailure,
  mapsSearchUrl,
  modelsForScan,
  hasUsablePrice,
  photoUnreadable,
  scanCacheSeconds,
   suggestProducts,
  summarizeGeminiCall,
} from "./server/cost";
import { recordAiCallStat, recordCachedScanStat } from "./server/stats";
import { downscaleJpegBase64 } from "./server/photo";
import {
  adminCompareToken,
  bearerMatches,
  compareFailure,
  estimatedCostUsd,
  takeCompareSlot,
  usageFromGeminiResponse,
  type ProviderCompareResult,
} from "./server/compare";

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// CORS & Preflight headers middleware for browser cross-origin/iframe requests
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS, PATCH");
  res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept, Authorization");
  res.header("Access-Control-Max-Age", "86400");
  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }
  next();
});

// Increase limits to handle high-resolution image uploads safely
app.use(express.json({
  limit: "50mb",
  // Stripe webhook signature verification needs the exact raw bytes.
  verify: (req: any, _res, buf) => {
    if (typeof req.originalUrl === "string" && req.originalUrl.startsWith("/api/stripe-webhook")) req.rawBody = buf;
  },
}));
// A photo sent as the request body itself (assistant connection only).
app.use("/api/v1/check", express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));

// Default order is the photo order (strong model first). Text and known barcodes pass
// their own list: lite first, then the strong model. GEMINI_MODEL still overrides.

let lastGeminiError = "";

// Vercel stops a function at 60s (vercel.json maxDuration). Keep every AI chain inside that,
// so a slow model falls through to the next one instead of the whole request timing out.
const AI_BUDGET_MS = 50_000;
// Google Search grounding isn't available on the free Gemini API tier, and each failed grounded
// attempt still uses up free requests. Only turn it on (GEMINI_SEARCH=1) once the key has billing.
function searchGrounding(): boolean {
  return process.env.GEMINI_SEARCH === "1" && webSearchAllowed();
}
const AI_PER_MODEL_MS = 25_000;
// A photo scan that is still waiting after this long also asks the fast model.
const photoBackupMs = () => Number(process.env.AI_BACKUP_MS) || 7_000;
// Default model thinking level for every AI call (AI_THINKING=off to use each model's default).
const AI_THINKING = ((v) => (v === "off" ? "" : v || "low"))(String(process.env.AI_THINKING || "").trim().toLowerCase());

// Gemini only. Claude is a separate last step (runAiFallback), so a grounded retry
// still uses Gemini before any paid call. Throws the last error if every model fails.
async function generateWithFallback(
  params: { contents: any; config?: any },
  opts: { deadline?: number; perModelMs?: number; purpose?: string; models?: string[]; accept?: (text: string, model?: string) => void } = {},
): Promise<string> {
  return (await generateWithFallbackRaw(params, opts)).text;
}

// Same, but also returns the raw response (e.g. for Google Search grounding metadata).
async function generateWithFallbackRaw(
  params: { contents: any; config?: any },
  opts: { deadline?: number; perModelMs?: number; purpose?: string; models?: string[]; accept?: (text: string, model?: string) => void; signal?: AbortSignal } = {},
): Promise<{ text: string; response: any; model: string }> {
  // Fail once, before spending the model loop, when Gemini itself is not configured.
  if (!aiProviderHooks()?.gemini) getGeminiClient();
  const deadline = opts.deadline ?? Date.now() + AI_BUDGET_MS;
  const perModelMs = opts.perModelMs ?? AI_PER_MODEL_MS;
  let lastErr: any = null;
  const models = opts.models?.length ? opts.models : modelsForScan(true);
  for (const model of models) {
    if (opts.signal?.aborted) {
      lastErr = lastErr || new Error("AI request aborted");
      break;
    }
    const left = deadline - Date.now();
    if (left < 3000) {
      lastErr = lastErr || new Error("AI request ran out of time");
      break;
    }
    try {
      const timeout = AbortSignal.timeout(Math.min(perModelMs, left));
      const abortSignal = opts.signal ? AbortSignal.any([timeout, opts.signal]) : timeout;
      // Less "thinking" by default: these are lookups, not puzzles, and full thinking made each
      // scan take 15-20s. A call can still ask for more with its own thinkingConfig.
      const baseConfig = { ...(params.config || {}), abortSignal };
      const config = baseConfig.thinkingConfig || !AI_THINKING ? baseConfig : { ...baseConfig, thinkingConfig: { thinkingLevel: AI_THINKING } };
      let response: any;
      const hooks = aiProviderHooks();
      if (hooks?.gemini) {
        const wrapped = await hooks.gemini(model, params, abortSignal);
        // Tests return { text, response } where response is the raw model payload (usage, grounding).
        response = wrapped?.response ?? wrapped;
        if (wrapped && typeof wrapped.text === "string") response = { ...response, text: wrapped.text };
      } else {
        const ai = getGeminiClient();
        try {
          response = await ai.models.generateContent({ model, ...params, config });
        } catch (err: any) {
          // A model that doesn't accept a thinking level is retried once without it.
          if (config !== baseConfig && /thinking/i.test(String(err?.message || err)) && !abortSignal.aborted) {
            response = await ai.models.generateContent({ model, ...params, config: baseConfig });
          } else throw err;
        }
      }
      const text = response?.text || "";
      if (text) {
        // Unparseable text is a failed model, not a successful Gemini call. Try the next
        // Gemini model before any Claude fallback so a bad reply does not spend Anthropic credit.
        if (opts.accept) {
          try {
            opts.accept(text, model);
          } catch (parseErr: any) {
            lastErr = parseErr;
            const detail = redactSecrets(String(parseErr?.message || parseErr)).slice(0, 300);
            lastGeminiError = `${model}: ${detail}`;
            console.warn(`Gemini model ${model} returned unparseable text:`, detail);
            const badCost = summarizeGeminiCall({ model, purpose: opts.purpose, ok: false, contents: params.contents, outputText: text, response });
            console.log(badCost.logLine);
            recordAiCallStat({
              provider: "gemini",
              model,
              purpose: opts.purpose || "ai",
              ok: false,
              inputTokens: badCost.inputTokens,
              outputTokens: badCost.outputTokens,
              thoughtsTokens: badCost.thoughtsTokens,
              searchQueries: badCost.searchQueries,
              tokenUsd: badCost.tokenUsd,
              searchUsd: badCost.searchUsd,
            });
            continue;
          }
        }
        const okCost = summarizeGeminiCall({ model, purpose: opts.purpose, ok: true, contents: params.contents, outputText: text, response });
        console.log(okCost.logLine);
        recordAiCallStat({
          provider: "gemini",
          model,
          purpose: opts.purpose || "ai",
          ok: true,
          inputTokens: okCost.inputTokens,
          outputTokens: okCost.outputTokens,
          thoughtsTokens: okCost.thoughtsTokens,
          searchQueries: okCost.searchQueries,
          tokenUsd: okCost.tokenUsd,
          searchUsd: okCost.searchUsd,
        });
        return { text, response, model };
      }
      lastErr = new Error(`Model ${model} returned an empty response`);
      const emptyCost = summarizeGeminiCall({ model, purpose: opts.purpose, ok: false, contents: params.contents, outputText: "", response });
      console.log(emptyCost.logLine);
      recordAiCallStat({
        provider: "gemini",
        model,
        purpose: opts.purpose || "ai",
        ok: false,
        inputTokens: emptyCost.inputTokens,
        outputTokens: emptyCost.outputTokens,
        thoughtsTokens: emptyCost.thoughtsTokens,
        searchQueries: emptyCost.searchQueries,
        tokenUsd: emptyCost.tokenUsd,
        searchUsd: emptyCost.searchUsd,
      });
    } catch (err: any) {
      if (err instanceof GeminiNotConfiguredError) throw err;
      lastErr = err;
      const detail = redactSecrets(String(err?.message || err)).slice(0, 300);
      if (opts.signal?.aborted) {
        console.log(`Gemini model ${model} stopped: the other model answered first`);
      } else {
        lastGeminiError = `${model}: ${detail}`;
        console.warn(`Gemini model ${model} failed:`, detail);
      }
      const errCost = summarizeGeminiCall({ model, purpose: opts.purpose, ok: false, contents: params.contents, outputText: "" });
      console.log(errCost.logLine);
      recordAiCallStat({
        provider: "gemini",
        model,
        purpose: opts.purpose || "ai",
        ok: false,
        inputTokens: errCost.inputTokens,
        outputTokens: errCost.outputTokens,
        thoughtsTokens: errCost.thoughtsTokens,
        searchQueries: 0,
        tokenUsd: errCost.tokenUsd,
        searchUsd: 0,
      });
    }
  }
  throw lastErr || new Error("All Gemini models failed");
}

/** Deadline for the Gemini portion of a request. Leaves room for Claude only when that key is set. */
function geminiBudgetDeadline(outerDeadlineMs: number): number {
  return geminiDeadline(outerDeadlineMs, Date.now(), !!anthropicApiKey());
}

function claudeSignal(): AbortSignal {
  return AbortSignal.timeout(CLAUDE_RESERVE_MS);
}

// Initialize Gemini client lazily or when endpoint is called
const KEY_VAR_NAMES = ["GEMINI_API_KEY", "GoogleAIStudio", "GOOGLE_API_KEY"] as const;
function resolveGeminiKey(): { key: string | undefined; source: string | undefined } {
  for (const name of KEY_VAR_NAMES) {
    const v = process.env[name];
    if (v) return { key: v, source: name };
  }
  return { key: undefined, source: undefined };
}

function scrubSecrets(message: string): string {
  return String(message || "")
    .replace(/\b(?:GEMINI_API_KEY|GOOGLE_API_KEY|GoogleAIStudio|STRIPE_SECRET_KEY|STRIPE_WEBHOOK_SECRET|STRIPE_PRICE_ID|AUTH_SECRET|CRON_SECRET|RESEND_API_KEY)\b/g, "")
    .replace(/\(\s*\)/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function getGeminiClient() {
  const apiKey = resolveGeminiKey().key;
  if (!apiKey) {
    throw new GeminiNotConfiguredError();
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

// Accounts + monetization: /api/auth/*, /api/config, /api/checkout*, /api/billing-portal, /api/stripe-webhook
app.use(["/api/config", "/api/scan", "/api/prices", "/api/coupons", "/api/deals", "/api/rating", "/api/ads", "/api/v1", "/api/cron"], withSwitches);
registerAuthRoutes(app);
registerReferralRoutes(app);
registerAccountRoutes(app);
registerAdminRoutes(app, {
  plan: planInfo,
  grantPro: grantProDays,
  removeGrant: removeGrantedPro,
  addBonus: addBonusScans,
  bonus: async (email) => (await readBonusAllowance(email)).balance,
  lastAiError: () => lastGeminiError,
});
registerAssistantRoutes(app, (name, brand, deadline) => lookUpPrices(name, brand, deadline));
registerMonetizationRoutes(app);

// Health check endpoint
app.get(["/app-ads.txt", "/app-ads.txt/"], (_req, res) => {
  res.set("Content-Type", "text/plain; charset=utf-8");
  res.set("Cache-Control", "public, max-age=3600");
  res.status(200).send(APP_ADS_TXT_BODY);
});

app.get(["/ads.txt", "/ads.txt/"], (_req, res) => {
  res.set("Content-Type", "text/plain; charset=utf-8");
  res.set("Cache-Control", "public, max-age=3600");
  res.status(200).send(ADS_TXT_BODY);
});

app.get(["/api/health", "/api/health/"], (req, res) => {
  res.json({
    status: "ok",
    geminiConfigured: !!resolveGeminiKey().key,
    geminiKeySource: resolveGeminiKey().source,
    models: modelsForScan(true),
    textScanModels: modelsForScan(false),
    photoScanModels: modelsForScan(true),
    lastGeminiError: lastGeminiError || undefined,
    timestamp: new Date().toISOString(),
  });
});

// ---------------------------------------------------------------------------
// Barcode normalization + real database lookup
// ---------------------------------------------------------------------------

interface BarcodeProduct {
  name: string;
  brand?: string;
  category?: string;
  imageUrl?: string;
  source: string;
}

// GTIN (EAN-8 / UPC-A / EAN-13 / GTIN-14) check digit validation.
function isValidGtin(code: string): boolean {
  if (!/^\d+$/.test(code) || ![8, 12, 13, 14].includes(code.length)) return false;
  const digits = code.split("").map(Number);
  const check = digits.pop() as number;
  let sum = 0;
  for (let i = digits.length - 1, w = 3; i >= 0; i--, w = w === 3 ? 1 : 3) {
    sum += digits[i] * w;
  }
  return (10 - (sum % 10)) % 10 === check;
}

function isValidIsbn10(code: string): boolean {
  if (!/^\d{9}[\dXx]$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const c = code[i];
    sum += (c === "X" || c === "x" ? 10 : Number(c)) * (10 - i);
  }
  return sum % 11 === 0;
}

function isbn10To13(code: string): string {
  const body = "978" + code.slice(0, 9);
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(body[i]) * (i % 2 === 0 ? 1 : 3);
  return body + ((10 - (sum % 10)) % 10);
}

type NormalizedBarcode =
  | { ok: true; code: string; variants: string[] }
  | { ok: false; reason: string };

// Returns the canonical code plus every variant worth querying (with/without leading 0).
function normalizeBarcode(raw: string): NormalizedBarcode {
  let code = String(raw || "").replace(/[\s-]/g, "");
  if (isValidIsbn10(code)) code = isbn10To13(code.toUpperCase());
  if (!isValidGtin(code)) {
    return { ok: false, reason: "invalid" };
  }
  const variants: string[] = [];
  const add = (c: string) => { if (c && !variants.includes(c)) variants.push(c); };
  const stripped = code.replace(/^0+/, "");
  add(code);
  // UPC-A (12) <-> EAN-13 (13, leading 0) <-> GTIN-14 (leading 00)
  if (stripped.length <= 12) add(stripped.padStart(12, "0"));
  if (stripped.length <= 13) add(stripped.padStart(13, "0"));
  if (stripped.length <= 14) add(stripped.padStart(14, "0"));
  if (code.length === 14 && code.startsWith("0")) add(code.slice(1));
  const sorted = variants.filter((v) => [12, 13].includes(v.length) || v === code);
  return { ok: true, code, variants: sorted.length ? sorted : variants };
}

const LOOKUP_UA = "SwiftScan/1.0 (https://scan-app-seven.vercel.app)";
const LOOKUP_TIMEOUT_MS = 3500;

async function fetchJson(url: string): Promise<any> {
  const res = await fetch(url, {
    headers: { "User-Agent": LOOKUP_UA, Accept: "application/json" },
    signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
  });
  const text = await res.text();
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`HTTP ${res.status}: non-JSON response`);
  }
  if (!res.ok && res.status !== 404 && !data?.status_verbose) {
    throw new Error(`HTTP ${res.status}${data?.code ? " " + data.code : ""}`);
  }
  return data;
}

// Open Food Facts family (Food / Beauty / Products share one API shape).
async function lookupOpenFactsFamily(host: string, label: string, code: string): Promise<BarcodeProduct | null> {
  const data = await fetchJson(`https://${host}/api/v2/product/${code}.json?fields=code,product_name,product_name_en,generic_name,brands,brand_owner,categories,quantity,image_front_url,image_url`);
  if (data?.status !== 1 || !data.product) return null;
  const p = data.product;
  const baseName = String(p.product_name || p.product_name_en || p.generic_name || "").trim();
  if (!baseName) return null;
  const brand = String(p.brands || p.brand_owner || "").split(",")[0].trim();
  let name = brand && !baseName.toLowerCase().includes(brand.toLowerCase()) ? `${brand} ${baseName}` : baseName;
  if (p.quantity && !name.toLowerCase().includes(String(p.quantity).toLowerCase())) name += ` (${p.quantity})`;
  const category = String(p.categories || "").split(",").map((s: string) => s.trim()).filter(Boolean).pop() || "";
  return { name, brand, category, imageUrl: p.image_front_url || p.image_url || undefined, source: label };
}

async function lookupOpenLibrary(code: string): Promise<BarcodeProduct | null> {
  if (!/^97[89]\d{10}$/.test(code)) return null;
  const data = await fetchJson(`https://openlibrary.org/api/books?bibkeys=ISBN:${code}&format=json&jscmd=data`);
  const b = data?.[`ISBN:${code}`];
  if (!b?.title) return null;
  const author = b.authors?.[0]?.name || "";
  return {
    name: `${b.title}${author ? " by " + author : ""}`,
    brand: author || b.publishers?.[0]?.name || "",
    category: "Books",
    imageUrl: b.cover?.medium || b.cover?.large || undefined,
    source: "Open Library",
  };
}

async function lookupUpcItemDb(code: string): Promise<BarcodeProduct | null> {
  const data = await fetchJson(`https://api.upcitemdb.com/prod/trial/lookup?upc=${code}`);
  if (data?.code && data.code !== "OK") {
    // e.g. EXCEED_LIMIT (free trial is rate limited) or INVALID_UPC
    if (data.code === "INVALID_UPC" || data.code === "NOT_FOUND") return null;
    throw new Error(`UPCitemdb ${data.code}`);
  }
  const item = data?.items?.[0];
  if (!item?.title) return null;
  return {
    name: String(item.title).trim(),
    brand: item.brand || "",
    category: item.category || "",
    imageUrl: Array.isArray(item.images) && item.images[0] ? item.images[0] : undefined,
    source: "UPCitemdb",
  };
}

interface BarcodeLookupOutcome {
  product: BarcodeProduct | null;
  // true if at least one database could not be queried (timeout, rate limit...)
  incomplete: boolean;
  errors: string[];
}

// Query free databases in order; the first real hit wins. Never guesses.
// ---- Barcode memory -------------------------------------------------------------------------
// When a barcode isn't in any database, the app asks the user for a photo or a name search and
// sends the barcode along ("linkBarcode"). Once that identifies the product, the barcode is
// remembered here, so the next person who scans it gets an instant match without any AI.
const MEMORY_SOURCE = "SwiftScan users";
const barcodeMemoryKey = (code: string) => `upcmem:${code}`;

// Database and web-search hits are remembered too (keeping their original source), so a barcode
// found once answers instantly afterwards, even when a rate-limited database (UPCitemdb) is out.
async function recallBarcode(variants: string[]): Promise<BarcodeProduct | null> {
  const store = getStore();
  if (!store) return null;
  try {
    const hits = await Promise.all(variants.slice(0, 3).map((v) => store.get<BarcodeProduct>(barcodeMemoryKey(v))));
    const hit = hits.find((h) => h?.name);
    return hit ? { ...hit, source: hit.source || MEMORY_SOURCE } : null;
  } catch (err: any) {
    console.warn("Barcode memory read failed:", err?.message || err);
    return null;
  }
}

async function rememberBarcode(
  code: string,
  product: { productName?: string; name?: string; brand?: string; category?: string; imageUrl?: string },
  source: string = MEMORY_SOURCE,
) {
  const store = getStore();
  const name = String(product.productName || product.name || "").trim();
  if (!store || name.length < 3) return;
  const rec: BarcodeProduct = { name, brand: product.brand, category: product.category, source };
  if (product.imageUrl) rec.imageUrl = product.imageUrl;
  await store
    .set(barcodeMemoryKey(code), rec, { ex: 365 * 86400 })
    .catch((err: any) => console.warn("Barcode memory write failed:", err?.message || err));
}


// ---- Price history --------------------------------------------------------------------------
// Every price check leaves a small record (the fair and deal prices SwiftScan found that day), so
// results can show "lowest seen" over time. These are SwiftScan's own estimates, not shelf prices.
const PRICE_HISTORY_MAX = 60;
type PricePoint = { t: number; good: number; great: number; msrp: number };
const priceHistoryKey = (productKey: string) => `phist:v1:${productKey}`;

const cents = (n: number) => Math.round(n * 100) / 100;

async function recordPriceHistory(productKey: string, r: { goodPrice?: number; greatDealPrice?: number; msrp?: number }) {
  const store = getStore();
  const good = cents(Number(r.goodPrice) || 0);
  if (!store || good <= 0) return null;
  try {
    const key = priceHistoryKey(productKey);
    const points = ((await store.get<PricePoint[]>(key)) || []).filter((p) => p && p.good > 0);
    const last = points[points.length - 1];
    const now = Date.now();
    // One point per 12 hours, and only when the price moved or a week has passed.
    // Keep cents: $379.99 must not be stored as $380.
    if (!last || (now - last.t > 12 * 3600_000 && (last.good !== good || now - last.t > 7 * 86400_000))) {
      points.push({ t: now, good, great: cents(Number(r.greatDealPrice) || 0), msrp: cents(Number(r.msrp) || 0) });
      await store.set(key, points.slice(-PRICE_HISTORY_MAX), { ex: 400 * 86400 });
    }
    if (points.length < 2) return { checks: points.length };
    const goods = points.map((p) => cents(p.good));
    return {
      checks: points.length,
      since: points[0].t,
      low: Math.min(...goods),
      high: Math.max(...goods),
      points: points.map((p) => ({ t: p.t, price: cents(p.good) })),
    };
  } catch (err: any) {
    console.warn("Price history failed:", err?.message || err);
    return null;
  }
}

async function lookupBarcode(variants: string[], opts: { persist?: boolean } = {}): Promise<BarcodeLookupOutcome> {
  const errors: string[] = [];
  const sources: { label: string; run: (code: string) => Promise<BarcodeProduct | null> }[] = [
    { label: "Open Food Facts", run: (c) => lookupOpenFactsFamily("world.openfoodfacts.org", "Open Food Facts", c) },
    { label: "Open Beauty Facts", run: (c) => lookupOpenFactsFamily("world.openbeautyfacts.org", "Open Beauty Facts", c) },
    { label: "Open Products Facts", run: (c) => lookupOpenFactsFamily("world.openproductsfacts.org", "Open Products Facts", c) },
    { label: "Open Pet Food Facts", run: (c) => lookupOpenFactsFamily("world.openpetfoodfacts.org", "Open Pet Food Facts", c) },
    { label: "Open Library", run: lookupOpenLibrary },
    { label: "UPCitemdb", run: lookupUpcItemDb },
  ];

  const runSource = async (source: (typeof sources)[number]): Promise<BarcodeProduct | null> => {
    // Open*Facts normalize leading zeros themselves, so one request is enough there;
    // UPCitemdb is strict, so try each variant (but stop on rate limiting / errors).
    const tryVariants = source.label === "UPCitemdb" ? variants.slice(0, 2) : variants.slice(0, 1);
    for (const v of tryVariants) {
      try {
        const hit = await source.run(v);
        if (hit) return hit;
      } catch (e: any) {
        errors.push(`${source.label}: ${String(e?.message || e).slice(0, 120)}`);
        console.warn(`Barcode lookup via ${source.label} failed for ${v}:`, e?.message || e);
        break;
      }
    }
    return null;
  };

  // Barcodes already identified (see rememberBarcode) answer first, for free.
  const remembered = await recallBarcode(variants);
  if (remembered) return { product: remembered, incomplete: false, errors };

  // The free open databases are queried at once (the slowest one sets the wait, about a second,
  // instead of adding them up) and picked in priority order: Food, Beauty, Products, Pet Food,
  // Open Library. UPCitemdb only allows ~100 lookups a day, so it is saved for the misses.
  const hits = await Promise.all(sources.slice(0, 5).map(runSource));
  const hit = hits.find((h) => !!h) || (await runSource(sources[5])) || null;
  if (hit && opts.persist !== false) await rememberBarcode(variants[0], hit, hit.source);
  return { product: hit, incomplete: errors.length > 0, errors };
}

// Last resort for barcodes missing from the open databases: ask Gemini to find the code on the
// web (Google Search grounding). Only accepted when the model reports it found the exact code
// on a product page; the result is shown as unverified ("matched by web search").
// Claude is not used: without Google's cited page, a model guess must not become a barcode match.
const WEB_LOOKUP_SOURCE = "Web search";
async function identifyBarcodeOnWeb(code: string, deadline: number): Promise<BarcodeProduct | null> {
  if (!resolveGeminiKey().key || !searchGrounding()) return null;
  const alt = code.length === 12 ? "0" + code : code.length === 13 && code.startsWith("0") ? code.slice(1) : "";
  const prompt = `Search the web for the retail product barcode (UPC/EAN/GTIN) ${code}${alt ? ` (also written ${alt})` : ""}.
Try searches like "${code}", "UPC ${code}"${alt ? ` and "${alt}"` : ""}; barcode sites (upcitemdb, barcodelookup, go-upc, ean-search) and retailers (Walmart, Target, Amazon, Home Depot) often list it.
Only answer with a product if you find a page (retailer, manufacturer or barcode database) that lists exactly this number (${code}${alt ? ` or ${alt}` : ""}) for that product.
Reply with ONLY this JSON, no other text:
{"found": true or false, "name": "full product name with size/variant", "brand": "brand", "category": "short category", "evidence": "domain of the page that lists ${code}"}
If you cannot find this exact number, reply {"found": false}.`;
  try {
    const text = await generateWithFallback(
      { contents: prompt, config: { tools: [{ googleSearch: {} }] } },
      { deadline, perModelMs: 18_000, purpose: "barcode-web", models: modelsForScan(false) },
    );
    const j = extractAndParseJSON(text);
    const name = typeof j?.name === "string" ? j.name.trim() : "";
    if (j?.found !== true || name.length < 3 || !j?.evidence) return null;
    return {
      name,
      brand: typeof j.brand === "string" && j.brand.trim() ? j.brand.trim() : undefined,
      category: typeof j.category === "string" && j.category.trim() ? j.category.trim() : undefined,
      source: WEB_LOOKUP_SOURCE,
    };
  } catch (err: any) {
    console.warn(`Web barcode lookup failed for ${code}:`, err?.message || err);
    return null;
  }
}

interface Identification {
  method: "database" | "photo" | "search" | "correction";
  verified: boolean;
  source?: string;
  upc?: string;
  imageUrl?: string;
}

// Product fields are normalized in server/normalizeScan.ts. Prices are never filled in
// with a placeholder when the model omits them.

// Price estimate used by the daily price-alert cron. Same Gemini (+ Google Search grounding) stack as
// /api/scan. These are estimates, not live store prices, and alert emails say so.
// Claude runs only after both Gemini strategies fail, and this path does not touch scan quota.
async function estimateCurrentPrice(productName: string, brand?: string): Promise<PriceEstimate | null> {
  if (!resolveGeminiKey().key) throw new Error("No Gemini API key configured");
  const label = brand && !productName.toLowerCase().includes(brand.toLowerCase()) ? `${brand} ${productName}` : productName;
  const prompt = `Find the lowest typical current US retail price (new, in stock, USD) for this exact product: "${label}".
Use web search if available. Return ONLY valid JSON (no markdown):
{"lowestPrice": 24.99, "retailer": "Retailer Name", "url": "https://www.retailer.com/product", "goodPrice": 24.99}
These are estimates. If you cannot find a credible price, return {"lowestPrice": null}.`;
  const deadline = geminiBudgetDeadline(Date.now() + AI_BUDGET_MS);
  const accept = (value: string) => { extractAndParseJSON(value); };
  const { text } = await runAiFallback({
    purpose: "price-estimate",
    anthropicKey: anthropicApiKey(),
    accept,
    geminiAttempts: [
      async () => {
        if (!searchGrounding()) throw new Error("search grounding off");
        return generateWithFallback({ contents: prompt, config: { tools: [{ googleSearch: {} }] } }, { deadline, accept, purpose: "price-estimate", models: modelsForScan(false) });
      },
      () => generateWithFallback({ contents: prompt, config: { responseMimeType: "application/json" } }, { deadline, accept, purpose: "price-estimate", models: modelsForScan(false) }),
    ],
    claude: () => callAnthropicDetailed(prompt, claudeSignal()),
  });
  const parsed = extractAndParseJSON(text);
  const price = Number(parsed?.lowestPrice ?? parsed?.goodPrice);
  if (!Number.isFinite(price) || price <= 0 || price > 100000) return null;
  const url = typeof parsed.url === "string" && /^https?:\/\//i.test(parsed.url) ? parsed.url : undefined;
  return { price: Number(price.toFixed(2)), retailer: parsed.retailer ? String(parsed.retailer).slice(0, 60) : undefined, url };
}

// Saved-item sync, price alerts, and the daily alert cron
registerAlertRoutes(app, estimateCurrentPrice, (name, brand) => findCouponsForAlert(name, brand));
registerDeadlineRoutes(app);
registerPushRoutes(app);

function cleanImageField(value: unknown): string {
  if (typeof value !== "string") return "";
  const data = (value.includes(",") ? value.split(",").pop() || "" : value).replace(/\s/g, "");
  return data.length >= 50 ? data : "";
}

/** Product names from real scans, used by autocomplete instead of a model. */
async function rememberSuggestion(...names: Array<string | undefined>) {
  const store = getStore();
  if (!store) return;
  try {
    const cur = (await store.get<string[]>(SUGGEST_CATALOG_KEY)) || [];
    const next = [...cur];
    for (const raw of names) {
      const s = String(raw || "").trim().replace(/\s+/g, " ").slice(0, 120);
      if (s.length < 2) continue;
      const i = next.findIndex((x) => x.toLowerCase() === s.toLowerCase());
      if (i >= 0) next.splice(i, 1);
      next.unshift(s);
    }
    if (next.length) await store.set(SUGGEST_CATALOG_KEY, next.slice(0, 300), { ex: 30 * 86400 });
  } catch (err: any) {
    console.warn("Suggestion catalog write failed:", err?.message || err);
  }
}

async function suggestionCatalog(): Promise<string[]> {
  const store = getStore();
  if (!store) return [];
  try {
    const cur = await store.get<string[]>(SUGGEST_CATALOG_KEY);
    return Array.isArray(cur) ? cur : [];
  } catch {
    return [];
  }
}

function readScanImage(imageBase64: unknown, mimeType: unknown):
  | { ok: true; hasPhoto: false }
  | { ok: true; hasPhoto: true; cleanBase64: string; detectedMimeType: string }
  | { ok: false; status: number; body: { success: false; error: string } } {
  if (!imageBase64) return { ok: true, hasPhoto: false };
  if (typeof imageBase64 !== "string") {
    return { ok: false, status: 400, body: { success: false, error: "Invalid image format: Image payload must be a base64 encoded string." } };
  }
  let cleanBase64 = imageBase64;
  let detectedMimeType = typeof mimeType === "string" && mimeType ? mimeType : "image/jpeg";
  if (imageBase64.includes(",")) {
    const parts = imageBase64.split(",");
    const header = parts[0];
    cleanBase64 = parts[1] || "";
    const mimeMatch = header.match(/^data:([^;]+);base64/);
    if (mimeMatch && mimeMatch[1]) detectedMimeType = mimeMatch[1];
  }
  cleanBase64 = cleanBase64.replace(/\s/g, "");
  if (cleanBase64.length < 50) {
    return { ok: false, status: 400, body: { success: false, error: "Invalid image data: The image data is too small or truncated." } };
  }
  return { ok: true, hasPhoto: true, cleanBase64, detectedMimeType };
}

function buildScanInstruction(args: {
  correctionHint?: string;
  hasPhoto: boolean;
  groundTruth: BarcodeProduct | null;
  normalizedCode: string | null;
  textQuery?: string;
}): string {
  const { correctionHint, hasPhoto, groundTruth, normalizedCode, textQuery } = args;
  if (correctionHint) {
    return `The user says the product is: '${correctionHint}'.
Analyze that exact product ('${correctionHint}'). Return productName as '${correctionHint}' or its official full model name.`;
  }
  if (hasPhoto) {
    return `EXAMINE THE PROVIDED PRODUCT PHOTO VERY CAREFULLY.
Read all visible text, brand logos, model numbers, packaging details, tags and labels.
Identify the EXACT, SPECIFIC product shown. If you cannot read enough to be sure, say so in the summary and set a LOW confidence (below 0.5). Never invent a brand or model that is not visible.`;
  }
  if (groundTruth) {
    return `The product has ALREADY been identified from its barcode (source: ${groundTruth.source}), UPC ${normalizedCode}:
- Title: ${groundTruth.name}
- Brand: ${groundTruth.brand || "(not listed)"}
- Category: ${groundTruth.category || "(not listed)"}
This identification is GROUND TRUTH. You MUST NOT change, rename, second-guess or substitute the product. Use the title above verbatim as productName. Use web search if available to find realistic current US pricing and a short summary for THIS product only.`;
  }
  return `Analyze product search query: '${textQuery}'. Identify the most likely matching product, its official MSRP, a fair deal price, and typical retail prices.`;
}

function buildScanPrompt(instruction: string): string {
  return `${instruction}

Return ONLY a valid JSON object (no markdown) with this exact structure:
{
  "productName": "Full Official Product Name",
  "brand": "Brand Name",
  "category": "e.g. Health & Medicine / Headphones / Grocery / Footwear / Books",
  "confidence": 0.5,
  "summary": "2-3 sentence factual summary of what this item is and who it is for.",
  "msrp": null,
  "goodPrice": null,
  "greatDealPrice": null,
  "priceRating": null,
  "priceAdvice": "Short advice on buying now vs waiting. Say these are estimates.",
  "pros": ["short pro"],
  "cons": ["short con"],
  "keySpecs": [{"label": "Size / Type", "value": "value"}],
  "priceComparison": [
    {"retailer": "Retailer Name", "price": null, "inStock": true, "dealTag": "Estimate", "url": "https://www.retailer.com/search?q=product"}
  ],
  "historicalPriceRange": {"lowestEver": null, "averagePrice": null, "highestPrice": null},
  "verdict": "One-line buying verdict.",
  "geminiDescription": "A few sentences of factual detail about the product.",
  "rating": {"stars": 4.6, "count": 1200, "source": "Amazon", "sourceUrl": "https://www.amazon.com/dp/example"}
}

Rules: prices are USD numbers and are estimates. If you do not know a real price, set that field to null. "priceRating" is "STEAL", "GOOD_DEAL", "FAIR" or "OVERPRICED", and must be null when you give no price. Never use a placeholder such as 29.99. Only include specs you are confident about. For rating, search the web and include stars (0 to 5), the review count, the site name, and the exact page URL only when you actually read that rating on a page in your search results. The rating must be for this exact product. If you cannot find one, set "rating" to null. Never estimate or invent a star rating, review count, or review quote. If you are not sure about any other value, leave it out rather than inventing it.`;
}

// Main Product Scan API endpoint
app.post(["/api/scan", "/api/scan/"], trackScan, scanQuota, async (req, res) => {
  const startedAt = Date.now();
  const { imageBase64, mimeType = "image/jpeg", textQuery, barcode, correctionHint, linkBarcode } = req.body || {};
  // Barcode the user scanned before this photo/search (it wasn't in any database).
  const linkCode = linkBarcode && (imageBase64 || textQuery || correctionHint) ? normalizeBarcode(String(linkBarcode)) : null;

  // Check if at least one input field is provided
  if (!imageBase64 && !textQuery && !barcode && !correctionHint) {
    return res.status(400).json({
      success: false,
      error: "Input validation error: Please provide either a photo, barcode, product name, or correction hint.",
    });
  }

  const image = readScanImage(imageBase64, mimeType);
  if (image.ok === false) return res.status(image.status).json(image.body);
  const cleanBase64 = image.hasPhoto ? image.cleanBase64 : "";
  const detectedMimeType = image.hasPhoto ? image.detectedMimeType : (mimeType || "image/jpeg");
  const hasPhoto = image.hasPhoto;

  const hiResBase64 = cleanImageField(req.body?.imageBase64Hi);

  // ---- 1. Work out what we're identifying -------------------------------------------------
  // A barcode may arrive explicitly, or as an all-digit search query.
  const rawBarcode = barcode ? String(barcode).trim() : (textQuery && /^\d{8,14}$/.test(String(textQuery).trim()) ? String(textQuery).trim() : null);

  let groundTruth: BarcodeProduct | null = null;
  let normalizedCode: string | null = null;

  if (rawBarcode && !hasPhoto && !correctionHint) {
    const norm = normalizeBarcode(rawBarcode);
    if (!norm.ok) {
      return res.status(422).json({
        success: false,
        found: false,
        code: "BARCODE_MISREAD",
        barcode: rawBarcode,
        error: "That number (" + rawBarcode + ") isn\'t a product barcode. It may be the store\'s own tag code, which only that store can look up. Take a photo of the item or its brand tag, search by name, or check the number under the barcode if you typed it.",
      });
    }
    normalizedCode = norm.code;

    // ---- 2. REAL database lookup BEFORE any AI is involved --------------------------------
    const outcome = await lookupBarcode(norm.variants);
    if (!outcome.product) {
      // A barcode nobody could find in the last few hours is answered at once instead of
      // re-running the slow web search.
      const missKey = `upcmiss:${norm.code}`;
      const store = getStore();
      const recentMiss = store ? await store.get<number>(missKey).catch(() => null) : null;
      const web = recentMiss ? null : await identifyBarcodeOnWeb(norm.code, startedAt + 24_000);
      if (web) {
        outcome.product = web;
        await rememberBarcode(norm.code, web, WEB_LOOKUP_SOURCE);
        console.log(`Barcode ${norm.code} not in databases; matched by web search: ${web.name}`);
      } else if (store && !recentMiss && !outcome.incomplete) {
        await store.set(missKey, 1, { ex: 6 * 3600 }).catch(() => {});
      }
    }
    if (!outcome.product) {
      // Never present a guess as verified: report "not identified" so the UI can ask for a photo.
      console.log(`Barcode ${norm.code} not found. Lookup issues: ${outcome.errors.join("; ") || "none"}`);
      return res.json({
        success: true,
        found: false,
        barcode: norm.code,
        lookupIncomplete: outcome.incomplete,
        message: outcome.incomplete
          ? "We couldn't identify this barcode. Some product databases were unavailable, so you can try again in a minute, or take a photo of the product front, or search by name."
          : "We couldn't identify this barcode. It isn't in the product databases we check. Take a photo of the product front or search by name instead.",
      });
    }
    groundTruth = outcome.product;
    console.log(`Barcode '${norm.code}' found in ${groundTruth.source}:`, groundTruth.name);
  }

  const webMatched = groundTruth?.source === WEB_LOOKUP_SOURCE || groundTruth?.source === MEMORY_SOURCE;
  const method: Identification["method"] = correctionHint ? "correction" : hasPhoto ? "photo" : groundTruth && !webMatched ? "database" : "search";
  const identification: Identification = {
    method,
    verified: method === "database",
    source: groundTruth?.source,
    upc: normalizedCode || undefined,
  };

  // ---- 3. Build the prompt: DB result is ground truth, AI only enriches ---------------------
  const promptText = buildScanPrompt(buildScanInstruction({
    correctionHint,
    hasPhoto,
    groundTruth,
    normalizedCode,
    textQuery,
  }));
  const queryTerm = correctionHint || groundTruth?.name || textQuery || "Scanned Item";

  // Repeat lookups of the same barcode or search are answered from a short-lived cache
  // (prices are estimates anyway), so popular items come back in about a second.
  // Photos and corrections always get a fresh analysis.
  const cacheKey = !hasPhoto && !correctionHint
    ? `scancache:v2:${normalizedCode ? "b:" + normalizedCode : "q:" + hashShort(String(textQuery || "").trim().toLowerCase(), 32)}`
    : null;
  const cache = cacheKey ? getStore() : null;
  const historyKey = cacheKey ? cacheKey.replace(/^scancache:v2:/, "") : null;
  if (cache && cacheKey) {
    try {
      const hit = await cache.get<any>(cacheKey);
      if (hit?.productName) {
        if (linkCode?.ok) await rememberBarcode(linkCode.code, hit);
        recordCachedScanStat();
        const history = historyKey ? await recordPriceHistory(historyKey, hit) : null;
        const body = history ? { ...hit, priceHistory: history } : hit;
        // Cache hit keeps the original checked date. A missing page is created from the stored result (no Gemini).
        const shared = await sharePayload(body, { barcode: normalizedCode || hit?.identification?.upc, onlyIfMissing: true });
        const data = await attachObservedPrices(shared, normalizedCode || (linkCode?.ok ? linkCode.code : undefined) || hit?.identification?.upc);
        return res.json({ success: true, found: true, data, cached: true, ...(history ? { history } : {}) });
      }
    } catch (err: any) {
      console.warn("Scan cache read failed:", err?.message || err);
    }
  }

  if (!resolveGeminiKey().key) {
    return res.status(503).json({
      success: false,
      error: "Scanning is temporarily unavailable. Please try again later.",
    });
  }

  try {
    let responseText = "";
    let aiError = "";
    let provider: "gemini" | "anthropic" = "gemini";
    // One time budget for the whole scan. Grounded search is still Gemini; Claude runs
    // only after grounded and plain JSON Gemini both fail. scanQuota counts the response
    // once, so a fallback does not consume a second daily scan.
    const scanDeadline = geminiBudgetDeadline(startedAt + AI_BUDGET_MS);
    const smallPhoto = hasPhoto ? downscaleJpegBase64(cleanBase64, PHOTO_FIRST_EDGE) : null;
    const firstImage = hasPhoto ? (smallPhoto!.shrunk ? smallPhoto!.data : cleanBase64) : null;
    const firstMime = smallPhoto?.shrunk ? "image/jpeg" : detectedMimeType;
    const retryImage = hiResBase64 || (smallPhoto?.shrunk ? cleanBase64 : "");
    const retryMime = hiResBase64 ? "image/jpeg" : detectedMimeType;
    const canRetry = !!hasPhoto && !!retryImage && retryImage !== firstImage;
    let photoUpgraded = false;
    let ratingGrounded = false;
    let ratingResponse: any = null;

    const imageParts = (data: string | null, mime: string) => {
      const parts: any[] = [];
      if (data) parts.push({ inlineData: { mimeType: mime, data } });
      parts.push({ text: promptText });
      return { parts };
    };
    // Claude sees whatever image the last Gemini attempt used.
    let scanContents = imageParts(firstImage, firstMime);

    const acceptScan = (text: string, model?: string, rejectUnreadable = false) => {
      const parsed = extractAndParseJSON(text);
      // Lite is cheap. A reply with no price is not good enough: try the stronger model.
      if (!hasPhoto && model === LITE_MODEL && !hasUsablePrice(parsed)) throw new Error("Result missing a price");
      normalizeProductScanResult(parsed, queryTerm, identification, groundTruth);
      if (rejectUnreadable && photoUnreadable(parsed)) throw new Error("photo unreadable");
    };

    const runScanGemini = async (config: any, deadline: number, perModelMs?: number) => {
      const attempt = (image: string | null, mime: string, models: string[], rejectUnreadable: boolean, signal?: AbortSignal) => {
        scanContents = imageParts(image, mime);
        return generateWithFallbackRaw(
          { contents: scanContents, config },
          {
            deadline,
            perModelMs,
            models,
            purpose: "scan",
            signal,
            accept: (text, model) => acceptScan(text, model, rejectUnreadable),
          },
        );
      };
      if (!hasPhoto) return attempt(null, detectedMimeType, modelsForScan(false), false);
      const image = photoUpgraded && retryImage ? retryImage : firstImage;
      const mime = photoUpgraded && retryImage ? retryMime : firstMime;
      const models = !photoUpgraded && canRetry ? [modelsForScan(true)[0]] : modelsForScan(true);
      try {
        const reject = !photoUpgraded && canRetry;
        if (models[0] === LITE_MODEL) return await attempt(image, mime, models, reject);
        // The backup must be able to name the item, or we keep waiting for the stronger model.
        return await withBackup(
          (signal) => attempt(image, mime, models, reject, signal),
          (signal) => attempt(image, mime, [LITE_MODEL], true, signal),
          photoBackupMs(),
        );
      } catch (err) {
        if (photoUpgraded || !canRetry || !isSoftAiFailure(err)) {
          if (!photoUpgraded && canRetry && !isSoftAiFailure(err)) {
            // Quota or timeout: keep going through the other models at this size.
            return attempt(firstImage, firstMime, modelsForScan(true).slice(1), false);
          }
          throw err;
        }
        photoUpgraded = true;
        console.log("AI scan photo retry at higher resolution");
        return attempt(retryImage, retryMime, [modelsForScan(true)[0]], false);
      }
    };

    console.log(`AI scan route=${hasPhoto ? "photo" : "lite-first"}`);

    try {
      const result = await runAiFallback({
        purpose: "scan",
        anthropicKey: anthropicApiKey(),
        accept: (text) => acceptScan(text),
        geminiAttempts: [
          async () => {
            // JSON response mode and search tools can't be combined, so grounded replies are parsed from text.
            // This app looks prices up in a second step, so the photo itself is answered sooner.
            if (!searchGrounding() || (hasPhoto && req.body?.priceLookup === true)) throw new Error("search grounding off");
            const out = await runScanGemini({ tools: [{ googleSearch: {} }] }, Math.min(scanDeadline, Date.now() + 30_000));
            ratingGrounded = true;
            ratingResponse = out.response;
            return out.text;
          },
          async () => {
            const out = await runScanGemini({ responseMimeType: "application/json" }, scanDeadline, 20_000);
            ratingGrounded = false;
            ratingResponse = null;
            return out.text;
          },
        ],
        claude: () => callAnthropicDetailed(scanContents, claudeSignal()),
      });
      responseText = result.text;
      provider = result.provider;
    } catch (aiErr: any) {
      aiError = redactSecrets(String(aiErr?.message || aiErr)).slice(0, 300);
      console.warn("Scan AI failed:", aiError);
    }

    if (responseText) {
      try {
        const parsed = extractAndParseJSON(responseText);
        const grounded = ratingGrounded && provider === "gemini" ? groundedSources(ratingResponse) : null;
        const starRating = grounded ? cleanEmbeddedRating(parsed, grounded.domains, grounded.redirects) : null;
        const normalized = normalizeProductScanResult(parsed, queryTerm, identification, groundTruth, starRating);
        await rememberSuggestion(normalized.productName, typeof textQuery === "string" ? textQuery : "");
        if (cache && cacheKey) {
          // Awaited: a serverless function can be frozen right after it responds.
          await cache.set(cacheKey, normalized, { ex: scanCacheSeconds() }).catch((err: any) => console.warn("Scan cache write failed:", err?.message || err));
        }
        if (linkCode?.ok) await rememberBarcode(linkCode.code, normalized);
        const history = historyKey ? await recordPriceHistory(historyKey, normalized) : null;
        const body = history ? { ...normalized, priceHistory: history } : normalized;
        const shared = await sharePayload(body, {
          barcode: normalizedCode || (linkCode?.ok ? linkCode.code : undefined) || normalized.identification?.upc,
        });
        const data = await attachObservedPrices(
          shared,
          normalizedCode || (linkCode?.ok ? linkCode.code : undefined) || normalized.identification?.upc,
        );
        const pending = hasPhoto && !correctionHint && req.body?.priceLookup === true && searchGrounding();
        return res.json({ success: true, found: true, data: pending ? { ...data, pricesPending: true } : data, ...(history ? { history } : {}) });
      } catch (jsonErr) {
        console.warn("JSON parse error:", jsonErr);
        aiError = aiError || "The AI returned a response that could not be read.";
      }
    }

    const known = groundTruth ? ` The barcode matched "${groundTruth.name}" (${groundTruth.source}), but` : "";
    const detail = scrubSecrets(aiError) || "the price service is unavailable";
    return res.status(502).json({
      success: false,
      error: groundTruth
        ? `${known.trim()} price analysis is unavailable right now (${detail}). Please try again.`
        : `Could not analyze this item right now (${detail}). Please try again, or search by product name.`,
    });
  } catch (error: any) {
    console.warn("Scan endpoint general error:", error?.message || error);
    return res.status(500).json({ success: false, error: "Scan failed on the server. Please try again." });
  }
});

// Product Q&A Endpoint powered by Google Gemini
app.post(["/api/ask", "/api/ask/"], async (req, res) => {
  const { productName, brand, category, summary, question } = req.body || {};

  if (!question || !productName) {
    return res.status(400).json({ success: false, error: "Missing product information or question." });
  }
  if (await blockAuxAi(req, res, "model")) return;

  try {
    const promptText = `You are SwiftScan, an expert, objective product advisor and buyer assistant.
The user is asking a specific question about the following product:
- Product: ${productName} (${brand})
- Category: ${category}
- Context/Summary: ${summary}

User Question: "${question}"

Provide a direct, accurate, and structured answer to the user's question. Include key practical insights, compatibility details, warranty or build considerations, or real-world user advice if applicable. Keep the answer clear, professional, and well-formatted.`;

    const { text: answerText } = await runAiFallback({
      purpose: "ask",
      anthropicKey: anthropicApiKey(),
      geminiAttempts: [
        () => generateWithFallback({ contents: promptText }, { deadline: geminiBudgetDeadline(Date.now() + AI_BUDGET_MS), purpose: "ask", models: modelsForScan(false) }),
      ],
      claude: () => callAnthropicDetailed(promptText, claudeSignal()),
    });
    const answer = typeof answerText === "string" ? answerText.trim() : "";
    if (!answer) {
      return res.status(502).json({ success: false, error: "Couldn't get an answer right now. Please try again." });
    }
    return res.json({ success: true, answer });
  } catch (error: any) {
    console.error("Ask API error:", error?.message || error);
    return res.status(502).json({ success: false, error: "Couldn't get an answer right now. Please try again." });
  }
});

// Coupon finder: on demand from the result screen ("Find coupons"). Uses Google Search grounding,
// keeps only coupons whose source page Google actually returned, and caches answers for 12–24 hours.
// Claude is not a fallback here (or for ratings and store deals): those replies are kept only
// when Google Search grounding cites the source page, which Claude cannot supply.
// Less model "thinking" keeps the search fast; override with COUPON_THINKING (e.g. "medium").
const COUPON_THINKING = process.env.COUPON_THINKING || "low";
app.post(["/api/coupons", "/api/coupons/"], async (req, res) => {
  const productName = typeof req.body?.productName === "string" ? req.body.productName.trim().slice(0, 200) : "";
  const brand = typeof req.body?.brand === "string" ? req.body.brand.trim().slice(0, 80) : "";
  const category = typeof req.body?.category === "string" ? req.body.category.trim().slice(0, 80) : "";
  if (productName.length < 2) {
    return res.status(400).json({ success: false, error: "Product name required." });
  }
  if (await blockAuxAi(req, res, "model")) return;
  const links = fallbackCouponLinks(productName, brand);
  const empty: CouponResult = { coupons: [], links, searchedAt: new Date().toISOString() };
  // Without billing/search grounding there is no trustworthy source for coupons: just give links.
  if (!resolveGeminiKey().key || !searchGrounding()) {
    return res.json({ success: true, ...empty, searched: false });
  }

  const store = getStore();
  const key = `coupons:v5:${hashShort(couponCacheKey(productName, brand), 32)}`;
  if (store) {
    try {
      const hit = await store.get<CouponResult>(key);
      if (hit && Array.isArray(hit.coupons)) return res.json({ success: true, ...hit, links, searched: true, cached: true });
    } catch {}
  }

  try {
    const deadline = Date.now() + 52_000;
    const ask = (strong = false) =>
      generateWithFallbackRaw(
        {
          contents: buildCouponPrompt(productName, brand, category),
          config: { tools: [{ googleSearch: {} }], thinkingConfig: { thinkingLevel: COUPON_THINKING } },
        },
        { deadline, perModelMs: 40_000, purpose: "coupons", models: modelsForScan(strong) },
      );
    let { text, response } = await ask();
    // The model sometimes answers without searching at all; its answer is then worthless. Retry once.
    if (groundedSources(response).domains.size === 0 && deadline - Date.now() > 15_000) {
      ({ text, response } = await ask(true));
    }
    const parsed = extractAndParseJSON(text);
    const grounded = groundedSources(response);
    const coupons = cleanCoupons(parsed, grounded.domains, new Date(), grounded.redirects);
    const rawCount = Array.isArray(parsed?.coupons) ? parsed.coupons.length : 0;
    if (rawCount !== coupons.length || coupons.length === 0) {
      const gm = response?.candidates?.[0]?.groundingMetadata;
      console.info(`Coupons for "${productName}": kept ${coupons.length} of ${rawCount}; grounded sites: ${[...grounded.domains].join(", ") || "none"}; sources: ${(parsed?.coupons || []).map((c: any) => domainOf(c?.sourceUrl) || "?").join(", ")}; metadata keys: ${gm ? Object.keys(gm).join(",") : "none"}; queries: ${JSON.stringify(gm?.webSearchQueries || [])}; chunks: ${Array.isArray(gm?.groundingChunks) ? gm.groundingChunks.length : 0}; candidates: ${response?.candidates?.length ?? 0}; sample chunk: ${JSON.stringify(gm?.groundingChunks?.[0] || null).slice(0, 200)}`);
    }
    const result: CouponResult = { coupons, links, searchedAt: new Date().toISOString() };
    if (store) await store.set(key, result, { ex: couponCacheSeconds() }).catch(() => {});
    return res.json({ success: true, ...result, searched: true });
  } catch (err: any) {
    console.warn("Coupon search failed:", err?.message || err);
    return res.json({ success: true, ...empty, searched: false });
  }
});

// Real star rating: found with Google Search grounding, kept only when it cites a page Google returned.
// Cached for a week (including "none found" for a day) so result screens don't each pay for a search.
app.post(["/api/rating", "/api/rating/"], async (req, res) => {
  const productName = typeof req.body?.productName === "string" ? req.body.productName.trim().slice(0, 200) : "";
  const brand = typeof req.body?.brand === "string" ? req.body.brand.trim().slice(0, 80) : "";
  if (productName.length < 2) return res.status(400).json({ success: false, error: "Product name required." });
  if (await blockAuxAi(req, res, "model")) return;
  if (!resolveGeminiKey().key || !searchGrounding()) return res.json({ success: true, rating: null });
  const db = getStore();
  const key = `rating:v1:${hashShort(ratingCacheKey(productName, brand), 32)}`;
  if (db) {
    try {
      const hit = await db.get<{ rating: ProductRating | null }>(key);
      if (hit && "rating" in hit) return res.json({ success: true, rating: hit.rating, cached: true });
    } catch {}
  }
  try {
    const deadline = Date.now() + 40_000;
    const ask = (strong = false) =>
      generateWithFallbackRaw(
        { contents: buildRatingSearchPrompt(productName, brand), config: { tools: [{ googleSearch: {} }], thinkingConfig: { thinkingLevel: COUPON_THINKING } } },
        { deadline, perModelMs: 30_000, purpose: "rating", models: modelsForScan(strong) },
      );
    let { text, response } = await ask();
    if (groundedSources(response).domains.size === 0 && deadline - Date.now() > 12_000) ({ text, response } = await ask(true));
    const grounded = groundedSources(response);
    let rating: ProductRating | null = null;
    if (grounded.domains.size > 0 && String(text).trim()) {
      // Step 2 reads the rating off the search answer. Only sites that Google Search returned can be cited.
      const formatted = await generateWithFallback(
        { contents: buildRatingFormatPrompt(productName, String(text), [...grounded.domains]), config: { responseMimeType: "application/json" } },
        { deadline: Math.max(deadline, Date.now() + 15_000), perModelMs: 15_000, purpose: "rating-format", models: modelsForScan(false) },
      );
      rating = cleanRating(extractAndParseJSON(formatted), grounded.domains, grounded.redirects);
    }
    if (!rating) console.info(`Rating none for "${productName.slice(0, 80)}": grounded sites: ${[...grounded.domains].join(", ") || "none"}; reply: ${redactSecrets(String(text)).replace(/\s+/g, " ").slice(0, 240)}`);
    if (db) await db.set(key, { rating }, { ex: rating ? 7 * 86400 : 86400 }).catch(() => {});
    return res.json({ success: true, rating });
  } catch (err: any) {
    console.warn("Rating search failed:", err?.message || err);
    return res.json({ success: true, rating: null });
  }
});

/** Prices for a product: stores, then resale sites and similar items. Shared by the apps and the assistant connection. */
async function lookUpPrices(productName: string, rawBrand: string, deadline: number): Promise<FoundPrices & { complete: boolean; cached?: boolean }> {
  const brand = /^unknown/i.test(rawBrand) ? "" : rawBrand;
  const db = getStore();
  const key = `foundprices:v1:${hashShort(priceCacheKey(productName, brand), 32)}`;
  if (db) {
    try {
      const hit = await db.get<FoundPrices>(key);
      if (hit && Array.isArray(hit.prices)) return { prices: hit.prices, complete: true, cached: true };
    } catch {}
  }
  const canSearch = (!!resolveGeminiKey().key || !!aiProviderHooks()?.gemini) && searchGrounding();
  const search = async (stage: SearchStage) => {
    if (!canSearch) throw new Error("search grounding off");
    // Leave the store search half the time, so the wider search always gets a turn.
    const stageDeadline = stage === "store" ? Math.min(deadline, Date.now() + 24_000) : deadline;
    const ask = (strong: boolean) =>
      generateWithFallbackRaw(
        { contents: buildPriceSearchPrompt(stage, productName, brand), config: { tools: [{ googleSearch: {} }] } },
        { deadline: stageDeadline - 5_000, perModelMs: 12_000, purpose: `prices-${stage}`, models: modelsForScan(strong).slice(0, 2) },
      );
    let { text, response } = await ask(false);
    if (groundedSources(response).domains.size === 0 && stageDeadline - Date.now() > 14_000) ({ text, response } = await ask(true));
    const sources = groundedSources(response);
    if (!sources.domains.size || !String(text).trim()) return [];
    const formatted = await generateWithFallback(
      { contents: buildPriceFormatPrompt(stage, productName, String(text), [...sources.domains]), config: { responseMimeType: "application/json" } },
      { deadline: stageDeadline, perModelMs: 8_000, purpose: "prices-format", models: modelsForScan(false).slice(0, 2) },
    );
    return cleanFoundPrices(extractAndParseJSON(formatted), stage, productName, String(text), sources);
  };
  const { prices, complete } = await findPrices(search, () => findEbayPrices(productName));
  console.log(`Prices for "${productName.slice(0, 80)}": ${prices.map((p) => p.kind).join(",") || "none"}`);
  await trackPrices(prices.map((p) => p.kind), complete);
  // "Nothing found" is remembered briefly, so a new listing shows up the same day.
  if (db && complete) await db.set(key, { prices }, { ex: prices.length ? 12 * 3600 : 2 * 3600 }).catch(() => {});
  return { prices, complete };
}

// Second step for a scan that found no price, or whose prices are only the AI's guess.
app.post(["/api/prices", "/api/prices/"], async (req, res) => {
  const productName = typeof req.body?.productName === "string" ? req.body.productName.trim().slice(0, 200) : "";
  const brand = typeof req.body?.brand === "string" ? req.body.brand.trim().slice(0, 80) : "";
  if (productName.length < 3) return res.status(400).json({ success: false, error: "Product name required." });
  if (await blockAuxAi(req, res, "model")) return;
  const { prices, complete, cached } = await lookUpPrices(productName, brand, Date.now() + 50_000);
  if (!prices.length && !complete) return res.status(502).json({ success: false, error: "Couldn't search for prices right now. Please try again." });
  return res.json({ success: true, prices, ...(cached ? { cached } : {}) });
});

/** Coupon search for the weekly coupon alerts. Shares the product coupon finder's day-long cache and checks. */
async function findCouponsForAlert(productName: string, brand?: string) {
  if (!resolveGeminiKey().key || !searchGrounding()) return [];
  const db = getStore();
  const key = `coupons:v5:${hashShort(couponCacheKey(productName, brand), 32)}`;
  if (db) {
    try {
      const hit = await db.get<CouponResult>(key);
      if (hit && Array.isArray(hit.coupons)) return hit.coupons;
    } catch {}
  }
  const deadline = Date.now() + 52_000;
  const ask = (strong = false) =>
    generateWithFallbackRaw(
      { contents: buildCouponPrompt(productName, brand), config: { tools: [{ googleSearch: {} }], thinkingConfig: { thinkingLevel: COUPON_THINKING } } },
      { deadline, perModelMs: 40_000, purpose: "coupon-alert", models: modelsForScan(strong) },
    );
  let { text, response } = await ask();
  if (groundedSources(response).domains.size === 0 && deadline - Date.now() > 15_000) ({ text, response } = await ask(true));
  const grounded = groundedSources(response);
  const coupons = cleanCoupons(extractAndParseJSON(text), grounded.domains, new Date(), grounded.redirects);
  if (db) await db.set(key, { coupons, links: fallbackCouponLinks(productName, brand), searchedAt: new Date().toISOString() } as CouponResult, { ex: couponCacheSeconds() }).catch(() => {});
  return coupons;
}

// Deals page: current coupons for a store from a fixed list, same grounded search and checks as the
// product coupon finder. Cached for 12–24 hours so page views don't each pay for a search.
app.get(["/api/deals", "/api/deals/"], async (req, res) => {
  const storeName = dealStore(req.query.store);
  if (!storeName) return res.status(400).json({ success: false, error: "Pick one of the listed stores.", stores: DEAL_STORES });
  if (await blockAuxAi(req, res, "model")) return;
  const empty: CouponResult = { coupons: [], links: fallbackCouponLinks(`${storeName} promo code`), searchedAt: new Date().toISOString() };
  if (!resolveGeminiKey().key || !searchGrounding()) return res.json({ success: true, ...empty, store: storeName, searched: false });
  const db = getStore();
  const key = `deals:v1:${storeName.toLowerCase().replace(/[^a-z]/g, "")}`;
  if (db) {
    try {
      const hit = await db.get<CouponResult>(key);
      if (hit && Array.isArray(hit.coupons)) return res.json({ success: true, ...hit, links: empty.links, store: storeName, searched: true, cached: true });
    } catch {}
  }
  try {
    const deadline = Date.now() + 52_000;
    const ask = (strong = false) =>
      generateWithFallbackRaw(
        { contents: buildStoreDealsPrompt(storeName), config: { tools: [{ googleSearch: {} }], thinkingConfig: { thinkingLevel: COUPON_THINKING } } },
        { deadline, perModelMs: 40_000, purpose: "deals", models: modelsForScan(strong) },
      );
    let { text, response } = await ask();
    if (groundedSources(response).domains.size === 0 && deadline - Date.now() > 15_000) ({ text, response } = await ask(true));
    const grounded = groundedSources(response);
    const coupons = cleanCoupons(extractAndParseJSON(text), grounded.domains, new Date(), grounded.redirects);
    const result: CouponResult = { coupons, links: empty.links, searchedAt: new Date().toISOString() };
    if (db) await db.set(key, result, { ex: dealsCacheSeconds() }).catch(() => {});
    return res.json({ success: true, ...result, store: storeName, searched: true });
  } catch (err: any) {
    console.warn("Deals search failed:", err?.message || err);
    return res.json({ success: true, ...empty, store: storeName, searched: false });
  }
});

// Autocomplete from names SwiftScan has already priced, plus a short static list. No model call.
app.post(["/api/autocomplete", "/api/autocomplete/"], async (req, res) => {
  if (await blockAuxAi(req, res, "light")) return;
  const q = typeof req.body?.query === "string" ? req.body.query.trim().slice(0, 80) : "";
  if (q.length < 2) return res.json({ suggestions: [] });
  const suggestions = suggestProducts(q, await suggestionCatalog());
  return res.json({ suggestions });
});

// Local stores no longer call a model. The app links out to a maps search.
app.post(["/api/local-stores", "/api/local-stores/"], async (req, res) => {
  if (await blockAuxAi(req, res, "light")) return;
  const productName = typeof req.body?.productName === "string" ? req.body.productName.trim().slice(0, 200) : "";
  const location = typeof req.body?.location === "string" ? req.body.location.trim().slice(0, 120) : "";
  if (!productName) return res.status(400).json({ success: false, error: "Product name required" });
  return res.json({ success: true, stores: [], mapsUrl: mapsSearchUrl(productName, location) });
});

// Instant barcode lookup (Redis memory + free open databases only, no AI call, no scan quota).
app.post(["/api/lookup", "/api/lookup/"], async (req, res) => {
  if (await blockAuxAi(req, res, "light")) return;
  const rawBarcode = typeof req.body?.barcode === "string" ? req.body.barcode.trim() : "";
  const norm = normalizeBarcode(rawBarcode);
  if (!norm.ok) {
    return res.status(422).json({
      success: false,
      found: false,
      code: "BARCODE_MISREAD",
      barcode: rawBarcode,
      error: "That number (" + rawBarcode + ") isn\'t a product barcode. It may be the store\'s own tag code, which only that store can look up. Take a photo of the item or its brand tag, search by name, or check the number under the barcode if you typed it.",
    });
  }
  const outcome = await lookupBarcode(norm.variants);
  if (!outcome.product) return res.json({ success: true, found: false });
  const { name, brand, category, imageUrl, source } = outcome.product;
  return res.json({ success: true, found: true, product: { name, brand, category, imageUrl, source } });
});

// Shelf tag price reader: reads only printed tag/was prices from a photo. Lite-first, no search, no Claude.
app.post(["/api/read-tag", "/api/read-tag/"], async (req, res) => {
  if (await blockAuxAi(req, res, "model")) return;
  const image = readScanImage(req.body?.imageBase64, req.body?.mimeType);
  if (image.ok === false) return res.status(image.status).json(image.body);
  if (!image.hasPhoto) {
    return res.status(400).json({ success: false, error: "Photo required." });
  }
  if (!resolveGeminiKey().key && !aiProviderHooks()?.gemini) {
    return res.status(503).json({ success: false, error: "Scanning is temporarily unavailable. Please try again later." });
  }
  const small = downscaleJpegBase64(image.cleanBase64, PHOTO_FIRST_EDGE);
  const data = small.shrunk ? small.data : image.cleanBase64;
  const mime = small.shrunk ? "image/jpeg" : image.detectedMimeType;
  const prompt = `Read ONLY the prices printed on this shelf tag or price label photo.
- "tagPrice": the current / sale price the shopper would pay right now.
- "wasPrice": the crossed-out / "was" / regular / compare-at price, if printed on the tag.
Rules:
- Only report a price clearly printed and legible on the tag. Never guess, calculate, or invent a price.
- If a price is missing or not clearly visible, set it to null.
Return ONLY valid JSON: {"tagPrice": null, "wasPrice": null}`;
  try {
    const { text } = await generateWithFallbackRaw(
      { contents: { parts: [{ inlineData: { mimeType: mime, data } }, { text: prompt }] }, config: { responseMimeType: "application/json" } },
      {
        deadline: Date.now() + 25_000,
        perModelMs: 15_000,
        models: modelsForScan(false),
        purpose: "read-tag",
        accept: (t) => { extractAndParseJSON(t); },
      },
    );
    const parsed = extractAndParseJSON(text);
    return res.json({
      success: true,
      tagPrice: readPrice(parsed?.tagPrice),
      wasPrice: readPrice(parsed?.wasPrice),
    });
  } catch (err: any) {
    if (err instanceof GeminiNotConfiguredError) {
      return res.status(503).json({ success: false, error: "Scanning is temporarily unavailable. Please try again later." });
    }
    console.warn("Read tag failed:", redactSecrets(String(err?.message || err)).slice(0, 200));
    return res.status(502).json({ success: false, error: "Couldn't read the tag, type it in." });
  }
});

app.post(["/api/read-shelf", "/api/read-shelf/"], async (req, res) => {
  if (await blockAuxAi(req, res, "model")) return;
  const image = readScanImage(req.body?.imageBase64, req.body?.mimeType);
  if (image.ok === false) return res.status(image.status).json(image.body);
  if (!image.hasPhoto) {
    return res.status(400).json({ success: false, error: "Photo required." });
  }
  if (!resolveGeminiKey().key && !aiProviderHooks()?.gemini) {
    return res.status(503).json({ success: false, error: "Scanning is temporarily unavailable. Please try again later." });
  }
  const small = downscaleJpegBase64(image.cleanBase64, PHOTO_FIRST_EDGE);
  const data = small.shrunk ? small.data : image.cleanBase64;
  const mime = small.shrunk ? "image/jpeg" : image.detectedMimeType;
  const prompt = `List up to 12 clearly legible products and their printed prices from this store shelf, endcap, or receipt photo.
For each visible item:
- "name": the product name or receipt description as printed (clean text, max 120 chars).
- "price": the current / sale / paid price printed for that item, or null if not clearly visible.
- "wasPrice": the crossed-out / "was" / regular price if printed, otherwise null.
Rules:
- Only report products and prices clearly visible and legible in the photo. Never guess, calculate, or invent an item or price.
Return ONLY valid JSON: {"items": [{"name": "Example Product", "price": 12.99, "wasPrice": null}]}`;
  try {
    const { text } = await generateWithFallbackRaw(
      { contents: { parts: [{ inlineData: { mimeType: mime, data } }, { text: prompt }] }, config: { responseMimeType: "application/json" } },
      {
        deadline: Date.now() + 25_000,
        perModelMs: 15_000,
        models: modelsForScan(false),
        purpose: "read-shelf",
        accept: (t) => { extractAndParseJSON(t); },
      },
    );
    const parsed = extractAndParseJSON(text);
    const rawItems = Array.isArray(parsed?.items) ? parsed.items : [];
    const items: { name: string; price: number | null; wasPrice: number | null }[] = [];
    for (const row of rawItems) {
      if (!row || typeof row !== "object") continue;
      const name = typeof row.name === "string" ? row.name.replace(/\s+/g, " ").trim().slice(0, 120) : "";
      if (!name) continue;
      items.push({
        name,
        price: readPrice(row.price) ?? null,
        wasPrice: readPrice(row.wasPrice) ?? null,
      });
      if (items.length >= 12) break;
    }
    return res.json({ success: true, items });
  } catch (err: any) {
    if (err instanceof GeminiNotConfiguredError) {
      return res.status(503).json({ success: false, error: "Scanning is temporarily unavailable. Please try again later." });
    }
    console.warn("Read shelf failed:", redactSecrets(String(err?.message || err)).slice(0, 200));
    return res.status(502).json({ success: false, error: "Couldn't read the shelf photo. Try getting closer to the tags." });
  }
});

app.post(["/api/read-receipt", "/api/read-receipt/"], async (req, res) => {
  if (await blockAuxAi(req, res, "model")) return;
  const image = readScanImage(req.body?.imageBase64, req.body?.mimeType);
  if (image.ok === false) return res.status(image.status).json(image.body);
  if (!image.hasPhoto) {
    return res.status(400).json({ success: false, error: "Photo required." });
  }
  if (!resolveGeminiKey().key && !aiProviderHooks()?.gemini) {
    return res.status(503).json({ success: false, error: "Scanning is temporarily unavailable. Please try again later." });
  }
  const small = downscaleJpegBase64(image.cleanBase64, PHOTO_FIRST_EDGE);
  const data = small.shrunk ? small.data : image.cleanBase64;
  const mime = small.shrunk ? "image/jpeg" : image.detectedMimeType;
  const prompt = `Read this store receipt photo. Extract only what is clearly printed.
- "storeName": the store or merchant name printed on the receipt, or null if it is not clearly visible.
- "purchaseDate": the purchase date printed on the receipt. Prefer YYYY-MM-DD. If the year is not printed, use null. Never guess a year.
- "items": up to 12 line items that are clearly printed. Each has "name" (the printed description, max 120 characters) and "price" (the amount printed on that line, or null).
- "total": the printed total, grand total, or amount paid, or null if it is not clearly visible.
Rules:
- Never guess, calculate, or invent a store, date, item, or price.
- Do not add tax or sum the lines to create a total.
- If a field is missing, blurry, or ambiguous, use null.
Return ONLY valid JSON: {"storeName": null, "purchaseDate": null, "items": [{"name": "Example", "price": 12.99}], "total": null}`;
  try {
    const { text } = await generateWithFallbackRaw(
      { contents: { parts: [{ inlineData: { mimeType: mime, data } }, { text: prompt }] }, config: { responseMimeType: "application/json" } },
      {
        deadline: Date.now() + 25_000,
        perModelMs: 15_000,
        models: modelsForScan(false),
        purpose: "read-receipt",
        accept: (t) => { extractAndParseJSON(t); },
      },
    );
    const parsed = extractAndParseJSON(text) || {};
    const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
    const items: { name: string; price: number | null }[] = [];
    for (const row of rawItems) {
      if (!row || typeof row !== "object") continue;
      const name = typeof row.name === "string" ? row.name.replace(/\s+/g, " ").trim().slice(0, 120) : "";
      if (!name) continue;
      items.push({ name, price: readPrice(row.price) ?? null });
      if (items.length >= 12) break;
    }
    const storeName = typeof parsed.storeName === "string" ? parsed.storeName.replace(/\s+/g, " ").trim().slice(0, 80) : "";
    const storeOk = storeName.length >= 2 && !/^(unknown|n\/a|null|none|store)$/i.test(storeName);
    return res.json({
      success: true,
      storeName: storeOk ? storeName : null,
      purchaseDate: readReceiptDate(parsed.purchaseDate),
      items,
      total: readPrice(parsed.total) ?? null,
    });
  } catch (err: any) {
    if (err instanceof GeminiNotConfiguredError) {
      return res.status(503).json({ success: false, error: "Scanning is temporarily unavailable. Please try again later." });
    }
    console.warn("Read receipt failed:", redactSecrets(String(err?.message || err)).slice(0, 200));
    return res.status(502).json({ success: false, error: "Couldn't read that receipt. You can type it in." });
  }
});

// Public price-check pages and product sitemaps. HTML comes from storage (no Gemini, no scan quota).
registerPricePageRoutes(app);

function sendApiNotFound(req: express.Request, res: express.Response) {
  res.status(404).json({
    success: false,
    error: `API route not found: ${req.method} ${req.originalUrl || req.url}`,
    availableEndpoints: [
      "/api/health",
      "/api/lookup",
      "/api/read-tag",
      "/api/read-shelf",
      "/api/read-receipt",
      "/api/scan",
      "/api/ask",
      "/api/coupons",
      "/api/rating",
      "/api/deals",
      "/api/autocomplete",
      "/api/local-stores",
      "/api/config",
      "/api/auth/request",
      "/api/auth/verify",
    ],
  });
}

const COMPARE_BUDGET_MS = 45_000;

function finishCompare(
  provider: "gemini" | "anthropic",
  model: string,
  started: number,
  inputTokens: number | null,
  outputTokens: number | null,
  result: unknown,
): ProviderCompareResult {
  return {
    ok: true,
    model,
    latencyMs: Date.now() - started,
    inputTokens,
    outputTokens,
    estimatedCostUsd: estimatedCostUsd(provider, model, inputTokens, outputTokens),
    result,
    error: null,
  };
}

// Admin-only. Hidden (404) unless ADMIN_COMPARE_TOKEN is set and the bearer matches.
// Does not use scanQuota, and does not read or write the scan cache, price history, or barcode memory.
app.post(["/api/admin/compare-ai", "/api/admin/compare-ai/"], async (req, res) => {
  const token = adminCompareToken();
  if (!token || !bearerMatches(req.header("authorization"), token)) return sendApiNotFound(req, res);
  if (!takeCompareSlot()) {
    return res.status(429).json({ success: false, error: "Compare limit reached (30 per hour)." });
  }

  const { imageBase64, mimeType = "image/jpeg", textQuery, barcode, correctionHint } = req.body || {};
  if (!imageBase64 && !textQuery && !barcode && !correctionHint) {
    return res.status(400).json({
      success: false,
      error: "Input validation error: Please provide either a photo, barcode, product name, or correction hint.",
    });
  }
  const image = readScanImage(imageBase64, mimeType);
  if (image.ok === false) return res.status(image.status).json(image.body);

  const hasPhoto = image.hasPhoto;
  const rawBarcode = barcode ? String(barcode).trim() : (textQuery && /^\d{8,14}$/.test(String(textQuery).trim()) ? String(textQuery).trim() : null);
  let groundTruth: BarcodeProduct | null = null;
  let normalizedCode: string | null = null;
  if (rawBarcode && !hasPhoto && !correctionHint) {
    const norm = normalizeBarcode(rawBarcode);
    if (!norm.ok) {
      return res.status(422).json({
        success: false,
        found: false,
        code: "BARCODE_MISREAD",
        barcode: rawBarcode,
        error: "That number (" + rawBarcode + ") isn\'t a product barcode. It may be the store\'s own tag code, which only that store can look up. Take a photo of the item or its brand tag, search by name, or check the number under the barcode if you typed it.",
      });
    }
    normalizedCode = norm.code;
    // Read-only: no barcode memory, miss cache, or web-search write.
    const outcome = await lookupBarcode(norm.variants, { persist: false });
    groundTruth = outcome.product;
    if (!groundTruth) {
      const skipped = "Barcode was not identified, so a scan would not call a model.";
      return res.json({
        success: true,
        gemini: compareFailure(modelsForScan(false)[0] || "", 0, skipped),
        claude: compareFailure(anthropicModel(), 0, skipped),
      });
    }
  }

  const identification: Identification = {
    method: correctionHint ? "correction" : hasPhoto ? "photo" : groundTruth ? "database" : "search",
    verified: !correctionHint && !hasPhoto && !!groundTruth && groundTruth.source !== WEB_LOOKUP_SOURCE && groundTruth.source !== MEMORY_SOURCE,
    source: groundTruth?.source,
    upc: normalizedCode || undefined,
  };
  const queryTerm = correctionHint || groundTruth?.name || textQuery || "Scanned Item";
  const promptText = buildScanPrompt(buildScanInstruction({
    correctionHint: typeof correctionHint === "string" ? correctionHint : undefined,
    hasPhoto,
    groundTruth,
    normalizedCode,
    textQuery: typeof textQuery === "string" ? textQuery : undefined,
  }));
  const parts: any[] = [];
  if (image.hasPhoto) parts.push({ inlineData: { mimeType: image.detectedMimeType, data: image.cleanBase64 } });
  parts.push({ text: promptText });
  const contents = { parts };
  const accept = (text: string) => {
    normalizeProductScanResult(extractAndParseJSON(text), queryTerm, identification, groundTruth);
  };

  const parseSide = async (
    provider: "gemini" | "anthropic",
    run: () => Promise<{ text: string; model: string; inputTokens: number | null; outputTokens: number | null }>,
  ): Promise<ProviderCompareResult> => {
    const started = Date.now();
    const fallbackModel = provider === "gemini" ? (modelsForScan(false)[0] || "") : anthropicModel();
    try {
      const got = await run();
      const parsed = normalizeProductScanResult(extractAndParseJSON(got.text), queryTerm, identification, groundTruth);
      return finishCompare(provider, got.model, started, got.inputTokens, got.outputTokens, parsed);
    } catch (err: any) {
      return compareFailure(fallbackModel, Date.now() - started, redactSecrets(String(err?.message || err)).slice(0, 300));
    }
  };

  // Independent calls, started together. Claude is not a fallback here.
  const [gemini, claude] = await Promise.all([
    parseSide("gemini", async () => {
      const deadline = Date.now() + COMPARE_BUDGET_MS;
      const runJson = () => generateWithFallbackRaw(
        { contents, config: { responseMimeType: "application/json" } },
        { deadline, perModelMs: 20_000, accept, purpose: "compare" },
      );
      const raw = searchGrounding()
        ? await generateWithFallbackRaw(
            { contents, config: { tools: [{ googleSearch: {} }] } },
            { deadline: Math.min(deadline, Date.now() + 30_000), accept, purpose: "compare" },
          ).catch(() => runJson())
        : await runJson();
      const usage = usageFromGeminiResponse(raw.response);
      return { text: raw.text, model: raw.model, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens };
    }),
    parseSide("anthropic", async () => {
      if (!anthropicApiKey() && !aiProviderHooks()?.anthropic) throw new Error("ANTHROPIC_API_KEY is not configured");
      const detailed = await callAnthropicDetailed(contents, AbortSignal.timeout(COMPARE_BUDGET_MS));
      accept(detailed.text);
      return { text: detailed.text, model: anthropicModel(), inputTokens: detailed.inputTokens, outputTokens: detailed.outputTokens };
    }),
  ]);
  console.log(`AI compare gemini=${gemini.ok ? "ok" : "fail"} claude=${claude.ok ? "ok" : "fail"}`);
  return res.json({ success: true, gemini, claude });
});

// Explicit 404 handler for unknown /api routes. The compare route is omitted on purpose.
app.all("/api/*", (req, res) => {
  sendApiNotFound(req, res);
});

async function startServer() {
  // Static legal pages (on Vercel these are served from /public by the platform)
  for (const name of ["privacy", "terms"]) {
    app.get(`/${name}`, (_req, res) => res.sendFile(path.join(process.cwd(), "public", `${name}.html`)));
  }
  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

// On Vercel the app is imported by api/index.ts as a serverless function
// (static files are served by Vercel itself), so only listen when run directly.
if (!process.env.VERCEL) {
  startServer();
}

export default app;
