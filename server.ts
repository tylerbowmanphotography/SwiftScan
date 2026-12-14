import express from "express";
import path from "path";
import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";
import { registerMonetizationRoutes, scanQuota } from "./server/monetization";
import { registerAuthRoutes } from "./server/auth";
import { registerAccountRoutes } from "./server/account";
import { registerAlertRoutes, type PriceEstimate } from "./server/alerts";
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
import { buildRatingPrompt, cleanRating, ratingCacheKey, type ProductRating } from "./server/ratings";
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
app.use(express.urlencoded({ extended: true, limit: "50mb" }));

// Gemini models, tried in order (gemini-2.5-flash was removed: Google no longer serves it to this key).
// Override with GEMINI_MODEL.
const GEMINI_MODELS: string[] = [
  process.env.GEMINI_MODEL,
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite",
  // More free-tier models. Each has its own daily allowance, so they act as overflow;
  // an ID Google doesn't serve to this key just fails fast and is skipped.
  "gemini-3.6-flash",
  "gemini-3.1-flash-lite",
].filter((m, i, arr): m is string => !!m && arr.indexOf(m) === i);

let lastGeminiError = "";

// Vercel stops a function at 60s (vercel.json maxDuration). Keep every AI chain inside that,
// so a slow model falls through to the next one instead of the whole request timing out.
const AI_BUDGET_MS = 50_000;
const SCAN_CACHE_SECONDS = 3 * 86400;
// Google Search grounding isn't available on the free Gemini API tier, and each failed grounded
// attempt still uses up free requests. Only turn it on (GEMINI_SEARCH=1) once the key has billing.
const SEARCH_GROUNDING = process.env.GEMINI_SEARCH === "1";
const AI_PER_MODEL_MS = 25_000;
// Default model thinking level for every AI call (AI_THINKING=off to use each model's default).
const AI_THINKING = ((v) => (v === "off" ? "" : v || "low"))(String(process.env.AI_THINKING || "").trim().toLowerCase());

// Gemini only. Claude is a separate last step (runAiFallback), so a grounded retry
// still uses Gemini before any paid call. Throws the last error if every model fails.
async function generateWithFallback(
  params: { contents: any; config?: any },
  opts: { deadline?: number; perModelMs?: number; purpose?: string; accept?: (text: string) => void } = {},
): Promise<string> {
  return (await generateWithFallbackRaw(params, opts)).text;
}

// Same, but also returns the raw response (e.g. for Google Search grounding metadata).
async function generateWithFallbackRaw(
  params: { contents: any; config?: any },
  opts: { deadline?: number; perModelMs?: number; purpose?: string; accept?: (text: string) => void } = {},
): Promise<{ text: string; response: any; model: string }> {
  // Fail once, before spending the model loop, when Gemini itself is not configured.
  if (!aiProviderHooks()?.gemini) getGeminiClient();
  const deadline = opts.deadline ?? Date.now() + AI_BUDGET_MS;
  const perModelMs = opts.perModelMs ?? AI_PER_MODEL_MS;
  let lastErr: any = null;
  for (const model of GEMINI_MODELS) {
    const left = deadline - Date.now();
    if (left < 3000) {
      lastErr = lastErr || new Error("AI request ran out of time");
      break;
    }
    try {
      const abortSignal = AbortSignal.timeout(Math.min(perModelMs, left));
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
            opts.accept(text);
          } catch (parseErr: any) {
            lastErr = parseErr;
            const detail = redactSecrets(String(parseErr?.message || parseErr)).slice(0, 300);
            lastGeminiError = `${model}: ${detail}`;
            console.warn(`Gemini model ${model} returned unparseable text:`, detail);
            continue;
          }
        }
        if (opts.purpose) console.log(`AI provider=gemini purpose=${opts.purpose}`);
        return { text, response, model };
      }
      lastErr = new Error(`Model ${model} returned an empty response`);
    } catch (err: any) {
      if (err instanceof GeminiNotConfiguredError) throw err;
      lastErr = err;
      const detail = redactSecrets(String(err?.message || err)).slice(0, 300);
      lastGeminiError = `${model}: ${detail}`;
      console.warn(`Gemini model ${model} failed:`, detail);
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

function acceptJsonArray(text: string, label: string) {
  const parsed = JSON.parse(text);
  if (!Array.isArray(parsed)) throw new Error(`${label} response was not a JSON array`);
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
registerAuthRoutes(app);
registerAccountRoutes(app);
registerMonetizationRoutes(app);

// Health check endpoint
app.get(["/api/health", "/api/health/"], (req, res) => {
  res.json({
    status: "ok",
    geminiConfigured: !!resolveGeminiKey().key,
    geminiKeySource: resolveGeminiKey().source,
    models: GEMINI_MODELS,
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

async function recordPriceHistory(productKey: string, r: { goodPrice?: number; greatDealPrice?: number; msrp?: number }) {
  const store = getStore();
  const good = Number(r.goodPrice) || 0;
  if (!store || good <= 0) return null;
  try {
    const key = priceHistoryKey(productKey);
    const points = ((await store.get<PricePoint[]>(key)) || []).filter((p) => p && p.good > 0);
    const last = points[points.length - 1];
    const now = Date.now();
    // One point per 12 hours, and only when the price moved or a week has passed.
    if (!last || (now - last.t > 12 * 3600_000 && (last.good !== good || now - last.t > 7 * 86400_000))) {
      points.push({ t: now, good, great: Number(r.greatDealPrice) || 0, msrp: Number(r.msrp) || 0 });
      await store.set(key, points.slice(-PRICE_HISTORY_MAX), { ex: 400 * 86400 });
    }
    if (points.length < 2) return { checks: points.length };
    const goods = points.map((p) => p.good);
    return { checks: points.length, since: points[0].t, low: Math.min(...goods), high: Math.max(...goods) };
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
  if (!resolveGeminiKey().key || !SEARCH_GROUNDING) return null;
  const alt = code.length === 12 ? "0" + code : code.length === 13 && code.startsWith("0") ? code.slice(1) : "";
  const prompt = `Search the web for the retail product barcode (UPC/EAN/GTIN) ${code}${alt ? ` (also written ${alt})` : ""}.
Try searches like "${code}", "UPC ${code}"${alt ? ` and "${alt}"` : ""}; barcode sites (upcitemdb, barcodelookup, go-upc, ean-search) and retailers (Walmart, Target, Amazon, Home Depot) often list it.
Only answer with a product if you find a page (retailer, manufacturer or barcode database) that lists exactly this number (${code}${alt ? ` or ${alt}` : ""}) for that product.
Reply with ONLY this JSON, no other text:
{"found": true or false, "name": "full product name with size/variant", "brand": "brand", "category": "short category", "evidence": "domain of the page that lists ${code}"}
If you cannot find this exact number, reply {"found": false}.`;
  try {
    const text = await generateWithFallback({ contents: prompt, config: { tools: [{ googleSearch: {} }] } }, { deadline, perModelMs: 18_000, purpose: "barcode-web" });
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

// Helper to normalize and ensure all product scan properties are valid types.
// Ratings, review counts and review quotes are NOT invented: the app has no real
// review data source, so those fields are only passed through if truly absent => omitted.
function normalizeProductScanResult(
  raw: any,
  fallbackQuery: string,
  identification: Identification,
  groundTruth?: BarcodeProduct | null,
): any {
  if (!raw || typeof raw !== 'object') {
    throw new Error("AI response was not a product object");
  }

  // A database hit is ground truth: the AI may never rename the identified product.
  const name = String(groundTruth?.name || raw.productName || raw.name || fallbackQuery || "Scanned Product").trim();
  const brand = String(groundTruth?.brand || raw.brand || "Unknown brand").trim();
  const category = String(groundTruth?.category || raw.category || "General Retail").trim();

  const msrp = typeof raw.msrp === 'number' && !isNaN(raw.msrp) ? raw.msrp : (parseFloat(raw.msrp) || 29.99);
  const goodPrice = typeof raw.goodPrice === 'number' && !isNaN(raw.goodPrice) ? raw.goodPrice : (parseFloat(raw.goodPrice) || msrp * 0.85);
  const greatDealPrice = typeof raw.greatDealPrice === 'number' && !isNaN(raw.greatDealPrice) ? raw.greatDealPrice : (parseFloat(raw.greatDealPrice) || msrp * 0.7);

  const validRatings = ['STEAL', 'GOOD_DEAL', 'FAIR', 'OVERPRICED'];
  const priceRating = validRatings.includes(raw.priceRating) ? raw.priceRating : (goodPrice < msrp * 0.8 ? 'GOOD_DEAL' : 'FAIR');

  const pros = Array.isArray(raw.pros) ? raw.pros.map((p: any) => String(p)).filter(Boolean) : [];
  const cons = Array.isArray(raw.cons) ? raw.cons.map((c: any) => String(c)).filter(Boolean) : [];

  const keySpecs = Array.isArray(raw.keySpecs) && raw.keySpecs.length > 0
    ? raw.keySpecs.map((s: any) => ({ label: String(s.label || "Specification"), value: String(s.value || "Standard") }))
    : [
        { label: "Category", value: category },
        { label: "Brand", value: brand },
      ];

  const priceComparison = Array.isArray(raw.priceComparison) && raw.priceComparison.length > 0
    ? raw.priceComparison.map((p: any) => ({
        retailer: String(p.retailer || "Online Retailer"),
        price: typeof p.price === 'number' && !isNaN(p.price) ? p.price : (parseFloat(p.price) || goodPrice),
        inStock: p.inStock !== false,
        dealTag: p.dealTag ? String(p.dealTag) : undefined,
        url: p.url ? String(p.url) : `https://www.google.com/search?q=${encodeURIComponent(name + ' ' + (p.retailer || 'buy'))}`,
      }))
    : retailerSearchLinks(name, goodPrice, msrp);

  const historicalPriceRange = raw.historicalPriceRange && typeof raw.historicalPriceRange === 'object'
    ? {
        lowestEver: typeof raw.historicalPriceRange.lowestEver === 'number' ? raw.historicalPriceRange.lowestEver : greatDealPrice,
        averagePrice: typeof raw.historicalPriceRange.averagePrice === 'number' ? raw.historicalPriceRange.averagePrice : goodPrice,
        highestPrice: typeof raw.historicalPriceRange.highestPrice === 'number' ? raw.historicalPriceRange.highestPrice : msrp,
      }
    : { lowestEver: greatDealPrice, averagePrice: goodPrice, highestPrice: msrp };

  // Confidence is only meaningful for AI photo identification, and is capped there.
  // Database matches are exact; search/correction are whatever the user typed.
  let confidence: number | undefined;
  if (identification.method === "photo") {
    const c = typeof raw.confidence === 'number' && !isNaN(raw.confidence) ? raw.confidence : 0.5;
    confidence = Math.min(0.7, Math.max(0.1, c > 1 ? c / 100 : c));
  }

  const finalIdentification: Identification = { ...identification };
  if (groundTruth?.imageUrl) finalIdentification.imageUrl = groundTruth.imageUrl;

  return {
    productName: name,
    brand,
    category,
    confidence,
    identification: finalIdentification,
    pricesAreEstimates: true,
    summary: String(raw.summary || `${name} (${brand}) in ${category}.`),
    geminiDescription: String(raw.geminiDescription || raw.summary || `${name} (${brand}).`),
    msrp: Number(msrp.toFixed(2)),
    goodPrice: Number(goodPrice.toFixed(2)),
    greatDealPrice: Number(greatDealPrice.toFixed(2)),
    priceRating,
    priceAdvice: String(raw.priceAdvice || "Prices shown are AI estimates. Check the retailer links for current prices."),
    pros,
    cons,
    keySpecs,
    topReviews: [],
    priceComparison,
    historicalPriceRange,
    verdict: String(raw.verdict || "Price estimate only. Verify current prices at the retailer before buying."),
  };
}

function retailerSearchLinks(name: string, goodPrice: number, msrp: number) {
  return [
    { retailer: "Amazon", price: goodPrice, inStock: true, dealTag: "Estimate", url: `https://www.amazon.com/s?k=${encodeURIComponent(name)}` },
    { retailer: "Walmart", price: msrp, inStock: true, dealTag: "Estimate", url: `https://www.walmart.com/search?q=${encodeURIComponent(name)}` },
    { retailer: "Target", price: msrp, inStock: true, dealTag: "Estimate", url: `https://www.target.com/s?searchTerm=${encodeURIComponent(name)}` },
  ];
}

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
        if (!SEARCH_GROUNDING) throw new Error("search grounding off");
        return generateWithFallback({ contents: prompt, config: { tools: [{ googleSearch: {} }] } }, { deadline, accept });
      },
      () => generateWithFallback({ contents: prompt, config: { responseMimeType: "application/json" } }, { deadline, accept }),
    ],
    claude: () => callAnthropic(prompt, claudeSignal()),
  });
  const parsed = extractAndParseJSON(text);
  const price = Number(parsed?.lowestPrice ?? parsed?.goodPrice);
  if (!Number.isFinite(price) || price <= 0 || price > 100000) return null;
  const url = typeof parsed.url === "string" && /^https?:\/\//i.test(parsed.url) ? parsed.url : undefined;
  return { price: Number(price.toFixed(2)), retailer: parsed.retailer ? String(parsed.retailer).slice(0, 60) : undefined, url };
}

// Saved-item sync, price alerts, and the daily alert cron
registerAlertRoutes(app, estimateCurrentPrice, (name, brand) => findCouponsForAlert(name, brand));
registerPushRoutes(app);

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
  "msrp": 29.99,
  "goodPrice": 24.99,
  "greatDealPrice": 19.99,
  "priceRating": "GOOD_DEAL",
  "priceAdvice": "Short advice on buying now vs waiting. Say these are estimates.",
  "pros": ["short pro"],
  "cons": ["short con"],
  "keySpecs": [{"label": "Size / Type", "value": "value"}],
  "priceComparison": [
    {"retailer": "Retailer Name", "price": 24.99, "inStock": true, "dealTag": "Estimate", "url": "https://www.retailer.com/search?q=product"}
  ],
  "historicalPriceRange": {"lowestEver": 19.99, "averagePrice": 26.99, "highestPrice": 34.99},
  "verdict": "One-line buying verdict.",
  "geminiDescription": "A few sentences of factual detail about the product."
}

Rules: prices are USD numbers and are estimates; only include specs you are confident about. Do NOT include customer ratings, review counts or review quotes. If you are not sure about a value, leave it out rather than inventing it.`;
}

// Main Product Scan API endpoint
app.post(["/api/scan", "/api/scan/"], scanQuota, async (req, res) => {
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
        error: "Barcode misread, try again. The digits we read (" + rawBarcode + ") don't pass the barcode check-digit test, so the scanner probably read it wrong. Hold the camera steady and re-scan, or type the number from under the barcode.",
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
    ? `scancache:v1:${normalizedCode ? "b:" + normalizedCode : "q:" + hashShort(String(textQuery || "").trim().toLowerCase(), 32)}`
    : null;
  const cache = cacheKey ? getStore() : null;
  const historyKey = cacheKey ? cacheKey.replace(/^scancache:v1:/, "") : null;
  if (cache && cacheKey) {
    try {
      const hit = await cache.get<any>(cacheKey);
      if (hit?.productName) {
        if (linkCode?.ok) await rememberBarcode(linkCode.code, hit);
        const history = historyKey ? await recordPriceHistory(historyKey, hit) : null;
        return res.json({ success: true, found: true, data: history ? { ...hit, priceHistory: history } : hit, cached: true, ...(history ? { history } : {}) });
      }
    } catch (err: any) {
      console.warn("Scan cache read failed:", err?.message || err);
    }
  }

  if (!resolveGeminiKey().key) {
    return res.status(503).json({
      success: false,
      error: "The scanning service is not configured: no Gemini API key is set on the server (GEMINI_API_KEY).",
    });
  }

  try {
    const parts: any[] = [];
    if (hasPhoto) {
      parts.push({ inlineData: { mimeType: detectedMimeType, data: cleanBase64 } });
    }
    parts.push({ text: promptText });

    let responseText = "";
    let aiError = "";
    // One time budget for the whole scan. Grounded search is still Gemini; Claude runs
    // only after grounded and plain JSON Gemini both fail. scanQuota counts the response
    // once, so a fallback does not consume a second daily scan.
    const contents = { parts };
    const scanDeadline = geminiBudgetDeadline(startedAt + AI_BUDGET_MS);
    const acceptScan = (text: string) => {
      normalizeProductScanResult(extractAndParseJSON(text), queryTerm, identification, groundTruth);
    };

    try {
      const result = await runAiFallback({
        purpose: "scan",
        anthropicKey: anthropicApiKey(),
        accept: acceptScan,
        geminiAttempts: [
          async () => {
            // JSON response mode and search tools can't be combined, so grounded replies are parsed from text.
            if (!SEARCH_GROUNDING) throw new Error("search grounding off");
            return generateWithFallback({
              contents,
              config: { tools: [{ googleSearch: {} }] },
            }, { deadline: Math.min(scanDeadline, Date.now() + 30_000), accept: acceptScan });
          },
          () => generateWithFallback({
            contents,
            config: { responseMimeType: "application/json" },
          }, { deadline: scanDeadline, perModelMs: 20_000, accept: acceptScan }),
        ],
        claude: () => callAnthropic(contents, claudeSignal()),
      });
      responseText = result.text;
    } catch (aiErr: any) {
      aiError = redactSecrets(String(aiErr?.message || aiErr)).slice(0, 300);
      console.warn("Scan AI failed:", aiError);
    }

    if (responseText) {
      try {
        const parsed = extractAndParseJSON(responseText);
        const normalized = normalizeProductScanResult(parsed, queryTerm, identification, groundTruth);
        if (cache && cacheKey) {
          // Awaited: a serverless function can be frozen right after it responds.
          await cache.set(cacheKey, normalized, { ex: SCAN_CACHE_SECONDS }).catch((err: any) => console.warn("Scan cache write failed:", err?.message || err));
        }
        if (linkCode?.ok) await rememberBarcode(linkCode.code, normalized);
        const history = historyKey ? await recordPriceHistory(historyKey, normalized) : null;
        return res.json({ success: true, found: true, data: history ? { ...normalized, priceHistory: history } : normalized, ...(history ? { history } : {}) });
      } catch (jsonErr) {
        console.warn("JSON parse error:", jsonErr);
        aiError = aiError || "The AI returned a response that could not be read.";
      }
    }

    const known = groundTruth ? ` The barcode matched "${groundTruth.name}" (${groundTruth.source}), but` : "";
    return res.status(502).json({
      success: false,
      error: groundTruth
        ? `${known.trim()} price analysis is unavailable right now (${aiError || "AI service unavailable"}). Please try again.`
        : `Could not analyze this item right now (${aiError || "AI service unavailable"}). Please try again, or search by product name.`,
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

  try {
    const promptText = `You are PriceLens AI, an expert, objective product advisor and buyer assistant.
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
        () => generateWithFallback({ contents: promptText }, { deadline: geminiBudgetDeadline(Date.now() + AI_BUDGET_MS) }),
      ],
      claude: () => callAnthropic(promptText, claudeSignal()),
    });

    return res.json({ success: true, answer: answerText || "No response generated." });
  } catch (error: any) {
    console.error("Ask API error:", error?.message || error);
    // Provide a helpful fallback answer if quota/rate limits occur
    return res.json({
      success: true,
      answer: `Based on standard specifications for ${productName} (${brand}), it generally delivers reliable performance in the ${category} category. For detailed specifics on "${question}", we recommend checking the official manufacturer specifications sheet or user manual.`
    });
  }
});

// Coupon finder: on demand from the result screen ("Find coupons"). Uses Google Search grounding,
// keeps only coupons whose source page Google actually returned, and caches answers for a day.
// Claude is not a fallback here (or for ratings and store deals): those replies are kept only
// when Google Search grounding cites the source page, which Claude cannot supply.
const COUPON_CACHE_SECONDS = 86400;
// Less model "thinking" keeps the search fast; override with COUPON_THINKING (e.g. "medium").
const COUPON_THINKING = process.env.COUPON_THINKING || "low";
app.post(["/api/coupons", "/api/coupons/"], async (req, res) => {
  const productName = typeof req.body?.productName === "string" ? req.body.productName.trim().slice(0, 200) : "";
  const brand = typeof req.body?.brand === "string" ? req.body.brand.trim().slice(0, 80) : "";
  const category = typeof req.body?.category === "string" ? req.body.category.trim().slice(0, 80) : "";
  if (productName.length < 2) {
    return res.status(400).json({ success: false, error: "Product name required." });
  }
  const links = fallbackCouponLinks(productName, brand);
  const empty: CouponResult = { coupons: [], links, searchedAt: new Date().toISOString() };
  // Without billing/search grounding there is no trustworthy source for coupons: just give links.
  if (!resolveGeminiKey().key || !SEARCH_GROUNDING) {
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
    const ask = () =>
      generateWithFallbackRaw(
        {
          contents: buildCouponPrompt(productName, brand, category),
          config: { tools: [{ googleSearch: {} }], thinkingConfig: { thinkingLevel: COUPON_THINKING } },
        },
        { deadline, perModelMs: 40_000, purpose: "coupons" },
      );
    let { text, response } = await ask();
    // The model sometimes answers without searching at all; its answer is then worthless. Retry once.
    if (groundedSources(response).domains.size === 0 && deadline - Date.now() > 15_000) {
      ({ text, response } = await ask());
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
    // "Nothing found" is re-checked sooner than a real result.
    if (store) await store.set(key, result, { ex: coupons.length ? COUPON_CACHE_SECONDS : 6 * 3600 }).catch(() => {});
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
  if (!resolveGeminiKey().key || !SEARCH_GROUNDING) return res.json({ success: true, rating: null });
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
    const ask = () =>
      generateWithFallbackRaw(
        { contents: buildRatingPrompt(productName, brand), config: { tools: [{ googleSearch: {} }], thinkingConfig: { thinkingLevel: COUPON_THINKING } } },
        { deadline, perModelMs: 30_000, purpose: "rating" },
      );
    let { text, response } = await ask();
    if (groundedSources(response).domains.size === 0 && deadline - Date.now() > 12_000) ({ text, response } = await ask());
    const grounded = groundedSources(response);
    const rating = cleanRating(extractAndParseJSON(text), grounded.domains, grounded.redirects);
    if (db) await db.set(key, { rating }, { ex: rating ? 7 * 86400 : 86400 }).catch(() => {});
    return res.json({ success: true, rating });
  } catch (err: any) {
    console.warn("Rating search failed:", err?.message || err);
    return res.json({ success: true, rating: null });
  }
});

/** Coupon search for the weekly coupon alerts. Shares the product coupon finder's day-long cache and checks. */
async function findCouponsForAlert(productName: string, brand?: string) {
  if (!resolveGeminiKey().key || !SEARCH_GROUNDING) return [];
  const db = getStore();
  const key = `coupons:v5:${hashShort(couponCacheKey(productName, brand), 32)}`;
  if (db) {
    try {
      const hit = await db.get<CouponResult>(key);
      if (hit && Array.isArray(hit.coupons)) return hit.coupons;
    } catch {}
  }
  const deadline = Date.now() + 52_000;
  const ask = () =>
    generateWithFallbackRaw(
      { contents: buildCouponPrompt(productName, brand), config: { tools: [{ googleSearch: {} }], thinkingConfig: { thinkingLevel: COUPON_THINKING } } },
      { deadline, perModelMs: 40_000, purpose: "coupon-alert" },
    );
  let { text, response } = await ask();
  if (groundedSources(response).domains.size === 0 && deadline - Date.now() > 15_000) ({ text, response } = await ask());
  const grounded = groundedSources(response);
  const coupons = cleanCoupons(extractAndParseJSON(text), grounded.domains, new Date(), grounded.redirects);
  if (db) await db.set(key, { coupons, links: fallbackCouponLinks(productName, brand), searchedAt: new Date().toISOString() } as CouponResult, { ex: coupons.length ? COUPON_CACHE_SECONDS : 6 * 3600 }).catch(() => {});
  return coupons;
}

// Deals page: current coupons for a store from a fixed list, same grounded search and checks as the
// product coupon finder. Cached for 12 hours so page views don't each pay for a search.
const DEALS_CACHE_SECONDS = 12 * 3600;
app.get(["/api/deals", "/api/deals/"], async (req, res) => {
  const storeName = dealStore(req.query.store);
  if (!storeName) return res.status(400).json({ success: false, error: "Pick one of the listed stores.", stores: DEAL_STORES });
  const empty: CouponResult = { coupons: [], links: fallbackCouponLinks(`${storeName} promo code`), searchedAt: new Date().toISOString() };
  if (!resolveGeminiKey().key || !SEARCH_GROUNDING) return res.json({ success: true, ...empty, store: storeName, searched: false });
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
    const ask = () =>
      generateWithFallbackRaw(
        { contents: buildStoreDealsPrompt(storeName), config: { tools: [{ googleSearch: {} }], thinkingConfig: { thinkingLevel: COUPON_THINKING } } },
        { deadline, perModelMs: 40_000, purpose: "deals" },
      );
    let { text, response } = await ask();
    if (groundedSources(response).domains.size === 0 && deadline - Date.now() > 15_000) ({ text, response } = await ask());
    const grounded = groundedSources(response);
    const coupons = cleanCoupons(extractAndParseJSON(text), grounded.domains, new Date(), grounded.redirects);
    const result: CouponResult = { coupons, links: empty.links, searchedAt: new Date().toISOString() };
    if (db) await db.set(key, result, { ex: coupons.length ? DEALS_CACHE_SECONDS : 3 * 3600 }).catch(() => {});
    return res.json({ success: true, ...result, store: storeName, searched: true });
  } catch (err: any) {
    console.warn("Deals search failed:", err?.message || err);
    return res.json({ success: true, ...empty, store: storeName, searched: false });
  }
});

// Autocomplete / Search Suggestions (Low Latency)
app.post(["/api/autocomplete", "/api/autocomplete/"], async (req, res) => {
  const { query } = req.body || {};
  
  const q = typeof query === "string" ? query.trim().toLowerCase().slice(0, 80) : "";
  // Suggestions use the same AI allowance as scans, so wait for 3 letters and reuse answers for a week.
  if (q.length < 3) {
    return res.json({ suggestions: [] });
  }
  const store = getStore();
  const key = `suggest:v1:${hashShort(q, 32)}`;
  if (store) {
    try {
      const hit = await store.get<string[]>(key);
      if (Array.isArray(hit)) return res.json({ suggestions: hit });
    } catch {}
  }

  const prompt = `You are a fast product search autocomplete engine. Given the partial query "${query}", provide a JSON array of 5 popular product search strings that start with or relate to this query. Focus on consumer electronics, home goods, or apparel. Only return a JSON array of strings. Example: ["sony headphones", "sony tv 4k", "sony camera"]`;
  try {
    const { text: suggestionsText } = await runAiFallback({
      purpose: "autocomplete",
      anthropicKey: anthropicApiKey(),
      accept: (text) => acceptJsonArray(text, "Autocomplete"),
      geminiAttempts: [
        () => generateWithFallback({
          contents: prompt,
          config: { responseMimeType: "application/json" },
        }, {
          deadline: geminiBudgetDeadline(Date.now() + AI_BUDGET_MS),
          accept: (text) => acceptJsonArray(text, "Autocomplete"),
        }),
      ],
      claude: () => callAnthropic(prompt, claudeSignal()),
    });
    const parsed = JSON.parse(suggestionsText);
    const suggestions = Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string").slice(0, 6) : [];
    if (store && suggestions.length) await store.set(key, suggestions, { ex: 7 * 86400 }).catch(() => {});
    return res.json({ suggestions });
  } catch (error) {
    return res.json({ suggestions: generateFallbackSuggestions(query) });
  }
});

function generateFallbackSuggestions(query: string): string[] {
  const q = query.toLowerCase().trim();
  return [
    `${q} best deals`,
    `${q} price comparison`,
    `${q} reviews & specs`,
    `${q} latest model`,
    `${q} sale prices`
  ];
}

// Find Local Stores
app.post(["/api/local-stores", "/api/local-stores/"], async (req, res) => {
  const { productName, location } = req.body || {};
  
  if (!productName) {
    return res.status(400).json({ success: false, error: "Product name required" });
  }

  const locString = location || "nearby retail hubs";
  const prompt = `Find 3-5 major retail store chains near ${locString} that typically carry "${productName}". Provide store name, sample address, and why they carry it. Return JSON array with keys: name, address, reason.`;

  try {
    const { text: storesText } = await runAiFallback({
      purpose: "local-stores",
      anthropicKey: anthropicApiKey(),
      accept: (text) => acceptJsonArray(text, "Local stores"),
      geminiAttempts: [
        () => generateWithFallback({
          contents: prompt,
          config: { responseMimeType: "application/json" },
        }, {
          deadline: geminiBudgetDeadline(Date.now() + AI_BUDGET_MS),
          accept: (text) => acceptJsonArray(text, "Local stores"),
        }),
      ],
      claude: () => callAnthropic(prompt, claudeSignal()),
    });
    return res.json({ success: true, stores: JSON.parse(storesText) });
  } catch (error: any) {
    console.error("Local stores error:", error?.message || error);
    return res.json({ success: true, stores: getDefaultLocalStores(productName) });
  }
});

function getDefaultLocalStores(productName: string) {
  return [
    { name: "Best Buy", address: "100 Retail Pkwy", reason: `Carries top brands in consumer tech & ${productName}.` },
    { name: "Target", address: "250 Shopping Plaza", reason: "In-stock inventory for popular electronics and home goods." },
    { name: "Walmart Supercenter", address: "500 Commercial Rd", reason: "Competitive in-store pricing and everyday low rates." }
  ];
}

function sendApiNotFound(req: express.Request, res: express.Response) {
  res.status(404).json({
    success: false,
    error: `API route not found: ${req.method} ${req.originalUrl || req.url}`,
    availableEndpoints: [
      "/api/health",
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
        error: "Barcode misread, try again. The digits we read (" + rawBarcode + ") don't pass the barcode check-digit test, so the scanner probably read it wrong. Hold the camera steady and re-scan, or type the number from under the barcode.",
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
        gemini: compareFailure(GEMINI_MODELS[0] || "", 0, skipped),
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
    const fallbackModel = provider === "gemini" ? (GEMINI_MODELS[0] || "") : anthropicModel();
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
      const raw = SEARCH_GROUNDING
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
