/**
 * Gemini cost routing: lite-first escalation, ratings only when cited,
 * no model for autocomplete or local stores, and cache TTL.
 * Run: npx tsx --test test/ai-cost.test.ts
 */
import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { encode, decode } from "jpeg-js";

process.env.VERCEL = "1";
delete process.env.GEMINI_API_KEY;
delete process.env.GOOGLE_API_KEY;
delete process.env.GoogleAIStudio;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.GEMINI_SEARCH;
delete process.env.GEMINI_MODEL;
delete process.env.SCAN_CACHE_DAYS;

const {
  LITE_MODEL,
  STRONG_MODEL,
  couponCacheSeconds,
  dealsCacheSeconds,
  hasUsablePrice,
  isSoftAiFailure,
  mapsSearchUrl,
  modelsForScan,
  photoUnreadable,
  scanCacheSeconds,
  suggestProducts,
  summarizeGeminiCall,
} = await import("../server/cost.ts");
const { readStats } = await import("../server/stats.ts");
const { downscaleJpegBase64 } = await import("../server/photo.ts");
const ai = await import("../server/ai.ts");
const { default: app } = await import("../server.ts");
const { MemoryStore, setStoreForTests } = await import("../server/db.ts");

const PRODUCT_JSON = JSON.stringify({
  productName: "Sony WH-1000XM5",
  brand: "Sony",
  category: "Headphones",
  summary: "Wireless noise-cancelling headphones.",
  msrp: 399.99,
  goodPrice: 328,
  greatDealPrice: 278,
  priceRating: "GOOD_DEAL",
  priceAdvice: "Prices are estimates.",
  pros: ["Noise cancelling"],
  cons: ["Price"],
  keySpecs: [{ label: "Type", value: "Over-ear" }],
  priceComparison: [{ retailer: "Amazon", price: 328, inStock: true, url: "https://www.amazon.com/s?k=sony" }],
  historicalPriceRange: { lowestEver: 278, averagePrice: 348, highestPrice: 399.99 },
  verdict: "Estimate only.",
  geminiDescription: "Over-ear wireless headphones.",
});

const NO_PRICE_JSON = JSON.stringify({
  productName: "No Price Gadget",
  brand: "Acme",
  summary: "A gadget with no price in the reply.",
});

function withRating(extra: Record<string, unknown>) {
  return JSON.stringify({ ...JSON.parse(PRODUCT_JSON), ...extra });
}

function solidJpeg(width: number, height: number): string {
  const data = new Uint8Array(width * height * 4);
  data.fill(180);
  return Buffer.from(encode({ data, width, height }, 70).data).toString("base64");
}

test("modelsForScan starts text on the lite model and photos on the strong model", () => {
  assert.equal(modelsForScan(false)[0], LITE_MODEL);
  assert.equal(modelsForScan(false)[1], STRONG_MODEL);
  assert.equal(modelsForScan(true)[0], STRONG_MODEL);
  assert.equal(modelsForScan(true)[1], LITE_MODEL);
  assert.equal(modelsForScan(false, "custom-model")[0], "custom-model");
  assert.equal(modelsForScan(false, "custom-model").filter((m) => m === LITE_MODEL).length, 1);
});

test("scan cache TTL defaults to 21 days and stays inside 14–30", () => {
  assert.equal(scanCacheSeconds(undefined), 21 * 86400);
  assert.equal(scanCacheSeconds(""), 21 * 86400);
  assert.equal(scanCacheSeconds("21"), 21 * 86400);
  assert.equal(scanCacheSeconds("3"), 14 * 86400);
  assert.equal(scanCacheSeconds("100"), 30 * 86400);
});

test("coupon and deals cache TTL stays inside 12–24 hours", () => {
  const prevC = process.env.COUPON_CACHE_HOURS;
  const prevD = process.env.DEALS_CACHE_HOURS;
  delete process.env.COUPON_CACHE_HOURS;
  delete process.env.DEALS_CACHE_HOURS;
  assert.equal(couponCacheSeconds(), 18 * 3600);
  assert.equal(dealsCacheSeconds(), 18 * 3600);
  process.env.COUPON_CACHE_HOURS = "6";
  process.env.DEALS_CACHE_HOURS = "48";
  assert.equal(couponCacheSeconds(), 12 * 3600);
  assert.equal(dealsCacheSeconds(), 24 * 3600);
  if (prevC === undefined) delete process.env.COUPON_CACHE_HOURS;
  else process.env.COUPON_CACHE_HOURS = prevC;
  if (prevD === undefined) delete process.env.DEALS_CACHE_HOURS;
  else process.env.DEALS_CACHE_HOURS = prevD;
});

test("a lite reply needs a real price; a low-confidence photo is unreadable", () => {
  assert.equal(hasUsablePrice(JSON.parse(PRODUCT_JSON)), true);
  assert.equal(hasUsablePrice(JSON.parse(NO_PRICE_JSON)), false);
  assert.equal(hasUsablePrice({ goodPrice: "328" }), true);
  assert.equal(photoUnreadable(JSON.parse(PRODUCT_JSON)), false);
  assert.equal(photoUnreadable({ productName: "Blurry thing", summary: "ok", confidence: 0.1 }), true);
  assert.equal(isSoftAiFailure(new Error("Could not parse JSON")), true);
  assert.equal(isSoftAiFailure(new Error("429 quota")), false);
});

test("suggestions come from names we know, and maps is a search URL", () => {
  assert.deepEqual(suggestProducts("zebox", ["Zebox Widget 9000"]), ["Zebox Widget 9000"]);
  assert.ok(suggestProducts("sony").some((s) => /sony/i.test(s)));
  assert.deepEqual(suggestProducts("z"), []);
  const url = mapsSearchUrl("Sony WH-1000XM5", "Austin");
  assert.match(url, /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=/);
  assert.match(decodeURIComponent(url), /Sony WH-1000XM5/);
  assert.match(decodeURIComponent(url), /Austin/);
});

test("downscaleJpegBase64 shrinks the longest side to the requested edge", () => {
  const big = solidJpeg(160, 80);
  const out = downscaleJpegBase64(big, 40);
  assert.equal(out.shrunk, true);
  const back = decode(Buffer.from(out.data, "base64"), { useTArray: true });
  assert.ok(Math.max(back.width, back.height) <= 40);
  assert.equal(downscaleJpegBase64("A".repeat(80), 768).shrunk, false);
});

class RecordingStore extends MemoryStore {
  writes: { key: string; ex?: number }[] = [];
  override async set(key: string, value: any, opts?: { ex?: number; nx?: boolean }) {
    this.writes.push({ key, ex: opts?.ex });
    return super.set(key, value, opts);
  }
}

const realFetch = globalThis.fetch;
let server: http.Server;
let base = "";

describe("scan cost routing", { concurrency: 1 }, () => {
  let store: RecordingStore;

  before(async () => {
    server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as any).port}`;
  });
  after(() => {
    server.close();
    ai.setAiProvidersForTests(null);
    delete process.env.GEMINI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.GEMINI_SEARCH;
  });
  beforeEach(() => {
    store = new RecordingStore();
    setStoreForTests(store);
    process.env.FREE_SCANS_PER_DAY = "20";
    process.env.GEMINI_API_KEY = "test-gemini-key";
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.GEMINI_SEARCH;
    delete process.env.GEMINI_MODEL;
    delete process.env.SCAN_CACHE_DAYS;
    delete process.env.AI_AUX_PER_HOUR;
    delete process.env.AI_AUX_LIGHT_PER_HOUR;
    ai.setAiProvidersForTests(null);
  });

  async function post(path: string, body?: unknown) {
    const res = await realFetch(base + path, {
      method: body === undefined && path.includes("?") ? "GET" : "POST",
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* keep text */ }
    return { status: res.status, json, text };
  }

  test("typed text uses the lite model once when it returns a price, and logs model plus tokens", async () => {
    const models: string[] = [];
    const logs: string[] = [];
    const orig = console.log;
    console.log = (...args: unknown[]) => {
      logs.push(args.map((a) => String(a)).join(" "));
    };
    ai.setAiProvidersForTests({
      gemini: async (model) => {
        models.push(model);
        return { text: PRODUCT_JSON, response: {} };
      },
    });
    try {
      const r = await post("/api/scan", { textQuery: "Sony WH-1000XM5" });
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.data.productName, "Sony WH-1000XM5");
      assert.equal(r.json.data.starRating, undefined);
      assert.deepEqual(models, [LITE_MODEL]);
      assert.match(logs.join("\n"), new RegExp(`provider=gemini model=${LITE_MODEL} purpose=scan tokens~\\d+ ok=1`));
    } finally {
      console.log = orig;
    }
  });

  test("price search: no store has it, so resale and similar items are checked, then cached", async () => {
    process.env.GEMINI_SEARCH = "1";
    let calls = 0;
    const cited = (text: string, site: string) => ({ text, candidates: [{ groundingMetadata: { groundingChunks: [{ web: { uri: `https://${site}/x`, title: site } }] } }] });
    ai.setAiProvidersForTests({
      gemini: async (_m, params) => {
        calls++;
        const p = String(params.contents);
        if (p.startsWith("Product:")) {
          return p.includes("$45") ? { text: '{"prices":[{"retailer":"Poshmark","price":45,"site":"poshmark.com"}]}' }
            : p.includes("$60") ? { text: '{"prices":[{"retailer":"Macys","item":"Other Bag","price":60,"site":"macys.com"}]}' } : { text: '{"prices":[]}' };
        }
        if (p.startsWith("What are used")) return cited("Poshmark: $45", "poshmark.com");
        if (p.startsWith("I can't find")) return cited("Other Bag is $60 at Macys", "macys.com");
        return cited("I found no price.", "macys.com");
      },
    });
    const r = await post("/api/prices", { productName: "Rhinestone Shoulder Bag", brand: "Michael Kors" });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.json.prices.map((p: any) => [p.kind, p.price]), [["resale", 45], ["similar", 60]]);
    assert.equal(calls, 6);
    const again = await post("/api/prices", { productName: "Rhinestone Shoulder Bag", brand: "Michael Kors" });
    assert.equal(again.json.cached, true);
    assert.equal(calls, 6);
    ai.setAiProvidersForTests({ gemini: async () => { throw new Error("down"); } });
    assert.equal((await post("/api/prices", { productName: "Another Thing" })).status, 502);
    assert.equal((await post("/api/prices", {})).status, 400);
  });

  test("a slow photo model is overtaken by the fast one", async () => {
    process.env.AI_BACKUP_MS = "20";
    try {
      ai.setAiProvidersForTests({
        gemini: (model, _p, signal) => model === STRONG_MODEL
          ? new Promise((_, no) => signal.addEventListener("abort", () => no(new Error("aborted"))))
          : Promise.resolve({ text: PRODUCT_JSON, response: {} }),
      });
      const started = Date.now();
      const r = await post("/api/scan", { imageBase64: solidJpeg(1000, 800), priceLookup: true });
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.data.productName, "Sony WH-1000XM5");
      assert.ok(Date.now() - started < 5000);
    } finally {
      delete process.env.AI_BACKUP_MS;
    }
  });

  test("lite result with no price escalates to the strong model and then stops", async () => {
    const models: string[] = [];
    ai.setAiProvidersForTests({
      gemini: async (model) => {
        models.push(model);
        if (model === LITE_MODEL) return { text: NO_PRICE_JSON, response: {} };
        return { text: PRODUCT_JSON, response: {} };
      },
    });
    const r = await post("/api/scan", { textQuery: "Sony WH-1000XM5" });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.data.goodPrice, 328);
    assert.deepEqual(models, [LITE_MODEL, STRONG_MODEL]);
  });

  test("a cited rating from the grounded price call is kept, and an uncited one is omitted", async () => {
    process.env.GEMINI_SEARCH = "1";
    const rated = withRating({
      rating: { stars: 4.6, count: 1200, source: "Amazon", sourceUrl: "https://www.amazon.com/dp/B0TEST" },
    });
    const grounding = {
      text: rated,
      candidates: [{ groundingMetadata: { groundingChunks: [{ web: { uri: "https://www.amazon.com/dp/B0TEST", title: "amazon.com" } }] } }],
    };
    ai.setAiProvidersForTests({
      gemini: async () => grounding,
    });
    const kept = await post("/api/scan", { textQuery: "Sony WH-1000XM5 rated" });
    assert.equal(kept.status, 200, kept.text);
    assert.deepEqual(kept.json.data.starRating, {
      stars: 4.6,
      count: 1200,
      source: "Amazon",
      sourceUrl: "https://www.amazon.com/dp/B0TEST",
    });

    store.writes = [];
    ai.setAiProvidersForTests({
      gemini: async () => ({ text: rated, candidates: [{}] }),
    });
    const dropped = await post("/api/scan", { textQuery: "Sony WH-1000XM5 uncited" });
    assert.equal(dropped.status, 200, dropped.text);
    assert.equal(dropped.json.data.starRating, undefined);
  });

  test("a rating in a plain JSON reply is omitted because it was not grounded", async () => {
    const rated = withRating({
      rating: { stars: 4.9, count: 10, source: "Amazon", sourceUrl: "https://www.amazon.com/dp/B0TEST" },
    });
    ai.setAiProvidersForTests({
      gemini: async () => ({ text: rated, response: {} }),
    });
    const r = await post("/api/scan", { textQuery: "plain rating" });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.data.starRating, undefined);
  });

  test("photos start on the strong model and retry a larger image only when unreadable", async () => {
    const seen: { model: string; bytes: number }[] = [];
    ai.setAiProvidersForTests({
      gemini: async (model, params) => {
        const data = params.contents?.parts?.find((p: any) => p.inlineData)?.inlineData?.data || "";
        seen.push({ model, bytes: String(data).length });
        if (seen.length === 1) {
          return {
            text: JSON.stringify({ productName: "Blurry thing", brand: "Unknown", summary: "Hard to read.", confidence: 0.1, msrp: 10, goodPrice: 9 }),
            response: {},
          };
        }
        return { text: PRODUCT_JSON, response: {} };
      },
    });
    const jpeg = solidJpeg(900, 400);
    const r = await post("/api/scan", { imageBase64: jpeg, mimeType: "image/jpeg" });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.data.productName, "Sony WH-1000XM5");
    assert.equal(seen.length, 2);
    assert.equal(seen[0].model, STRONG_MODEL);
    assert.equal(seen[1].model, STRONG_MODEL);
    assert.ok(seen[1].bytes > seen[0].bytes);
  });

  test("a readable photo does not take a second model call", async () => {
    let n = 0;
    ai.setAiProvidersForTests({
      gemini: async (model) => {
        n++;
        assert.equal(model, STRONG_MODEL);
        return { text: PRODUCT_JSON, response: {} };
      },
    });
    const r = await post("/api/scan", { imageBase64: solidJpeg(900, 400), mimeType: "image/jpeg" });
    assert.equal(r.status, 200, r.text);
    assert.equal(n, 1);
  });

  test("barcode and text results are cached for the configured TTL and the second lookup does not call a model", async () => {
    process.env.SCAN_CACHE_DAYS = "30";
    let n = 0;
    ai.setAiProvidersForTests({
      gemini: async () => {
        n++;
        return { text: withRating({ productName: "Zebox Widget 9000" }), response: {} };
      },
    });
    const first = await post("/api/scan", { textQuery: "Zebox Widget 9000" });
    assert.equal(first.status, 200, first.text);
    assert.equal(n, 1);
    const cachedWrite = store.writes.find((w) => w.key.startsWith("scancache:v2:"));
    assert.equal(cachedWrite?.ex, 30 * 86400);
    const second = await post("/api/scan", { textQuery: "Zebox Widget 9000" });
    assert.equal(second.status, 200, second.text);
    assert.equal(second.json.cached, true);
    assert.equal(n, 1);
    const suggest = await post("/api/autocomplete", { query: "zebox" });
    assert.equal(suggest.status, 200, suggest.text);
    assert.ok(suggest.json.suggestions.includes("Zebox Widget 9000"));
    assert.equal(n, 1);
  });

  test("autocomplete and local stores do not call a model", async () => {
    let n = 0;
    ai.setAiProvidersForTests({
      gemini: async () => {
        n++;
        return { text: "[]", response: {} };
      },
      anthropic: async () => {
        n++;
        return "[]";
      },
    });
    process.env.ANTHROPIC_API_KEY = "sk-ant-test";
    const suggest = await post("/api/autocomplete", { query: "sony" });
    assert.equal(suggest.status, 200, suggest.text);
    assert.ok(suggest.json.suggestions.length > 0);
    const stores = await post("/api/local-stores", { productName: "Sony WH-1000XM5", location: "Austin" });
    assert.equal(stores.status, 200, stores.text);
    assert.deepEqual(stores.json.stores, []);
    assert.match(stores.json.mapsUrl, /google\.com\/maps\/search/);
    assert.match(decodeURIComponent(stores.json.mapsUrl), /Sony WH-1000XM5/);
    assert.equal(n, 0);
  });

  test("ask returns an error instead of a made-up success when the model fails", async () => {
    ai.setAiProvidersForTests({
      gemini: async () => {
        throw new Error("Gemini unavailable");
      },
    });
    const r = await post("/api/ask", { productName: "Sony WH-1000XM5", brand: "Sony", category: "Headphones", question: "Is it loud?" });
    assert.equal(r.status, 502, r.text);
    assert.equal(r.json.success, false);
    assert.match(r.json.error, /try again/i);
    assert.doesNotMatch(r.text, /generally delivers reliable performance/);
  });

  test("non-scan endpoints are rate limited per caller", async () => {
    process.env.AI_AUX_LIGHT_PER_HOUR = "2";
    const a = await post("/api/autocomplete", { query: "sony" });
    const b = await post("/api/autocomplete", { query: "sony" });
    const c = await post("/api/autocomplete", { query: "sony" });
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal(c.status, 429);
    assert.equal(c.json.success, false);
  });

  test("coupon results are cached inside the 12–24 hour window", async () => {
    process.env.GEMINI_SEARCH = "1";
    process.env.COUPON_CACHE_HOURS = "18";
    const models: string[] = [];
    ai.setAiProvidersForTests({
      gemini: async (model) => {
        models.push(model);
        return { text: '{"coupons":[]}', response: { candidates: [{ groundingMetadata: { groundingChunks: [{ web: { uri: "https://www.amazon.com/b", title: "amazon.com" } }] } }] } };
      },
    });
    const r = await post("/api/coupons", { productName: "Sony WH-1000XM5", brand: "Sony" });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(models, [LITE_MODEL]);
    const write = store.writes.find((w) => w.key.startsWith("coupons:"));
    assert.equal(write?.ex, 18 * 3600);
  });

  test("text-only ask, rating, and deals start on the lite model instead of 3.8-flash", async () => {
    process.env.GEMINI_SEARCH = "1";
    const calls: { model: string; purpose?: string }[] = [];
    ai.setAiProvidersForTests({
      gemini: async (model) => {
        calls.push({ model });
        return {
          text: '{"rating":null,"coupons":[]}',
          response: { candidates: [{ groundingMetadata: { groundingChunks: [{ web: { uri: "https://www.target.com/p/1", title: "target.com" } }] } }] },
        };
      },
    });
    const ratingRes = await post("/api/rating", { productName: "Sony WH-1000XM5", brand: "Sony" });
    assert.equal(ratingRes.status, 200, ratingRes.text);
    const dealsRes = await post("/api/deals?store=Target");
    assert.equal(dealsRes.status, 200, dealsRes.text);
    const askRes = await post("/api/ask", { productName: "Sony WH-1000XM5", brand: "Sony", category: "Headphones", question: "Battery life?" });
    assert.equal(askRes.status, 200, askRes.text);
    // rating = search call + format call (both lite), then deals, then ask.
    assert.deepEqual(calls.map((c) => c.model), [LITE_MODEL, LITE_MODEL, LITE_MODEL, LITE_MODEL]);
  });

  test("per-call usage logs split input/output/thinking tokens, grounded searches, USD cost, and roll up daily per-scan cost", async () => {
    const summary = summarizeGeminiCall({
      model: LITE_MODEL,
      purpose: "scan",
      ok: true,
      contents: "test prompt",
      outputText: PRODUCT_JSON,
      now: new Date("2026-12-14T12:00:00Z"),
      response: {
        usageMetadata: { promptTokenCount: 500, candidatesTokenCount: 600, thoughtsTokenCount: 200, totalTokenCount: 1300 },
        candidates: [{ groundingMetadata: { webSearchQueries: ["Sony WH-1000XM5 price", "Sony WH-1000XM5 msrp"] } }],
      },
    });
    assert.equal(summary.inputTokens, 500);
    assert.equal(summary.outputTokens, 800);
    assert.equal(summary.thoughtsTokens, 200);
    assert.equal(summary.searchQueries, 2);
    // 500 * $0.30/1M + 800 * $2.50/1M = $0.00015 + $0.00200 = $0.00215
    assert.equal(summary.tokenUsd, 0.00215);
    assert.equal(summary.searchUsd, 0.014);
    assert.match(summary.logLine, /provider=gemini model=gemini-3\.5-flash-lite purpose=scan tokens~1300 ok=1 in=500 out=800 thoughts=200 searchQueries=2 tokenUsd=0\.002150 searchUsd=0\.014000/);

    process.env.GEMINI_SEARCH = "1";
    ai.setAiProvidersForTests({
      gemini: async () => ({
        text: PRODUCT_JSON,
        usageMetadata: { promptTokenCount: 500, candidatesTokenCount: 600, thoughtsTokenCount: 200, totalTokenCount: 1300 },
        candidates: [{ groundingMetadata: { webSearchQueries: ["Sony WH-1000XM5 price"] } }],
      }),
    });
    const first = await post("/api/scan", { textQuery: "Sony WH-1000XM5 cost rollup" });
    assert.equal(first.status, 200, first.text);
    const second = await post("/api/scan", { textQuery: "Sony WH-1000XM5 cost rollup" });
    assert.equal(second.status, 200, second.text);
    assert.equal(second.json.cached, true);
    await new Promise((r) => setTimeout(r, 30));

    const [todayStats] = await readStats(1);
    assert.equal(todayStats.ai.scanCalls, 1);
    assert.equal(todayStats.ai.cachedScans, 1);
    assert.equal(todayStats.ai.groundedCalls, 1);
    assert.equal(todayStats.ai.inputTokens, 500);
    assert.equal(todayStats.ai.outputTokens, 800);
    assert.equal(todayStats.ai.thoughtsTokens, 200);
    assert.equal(todayStats.ai.tokenCostUsd, 0.00215);
    assert.equal(todayStats.ai.paidSearchCostUsd, 0.014);
    // 2 delivered scans (1 model call + 1 cache hit): $0.00215 / 2 = $0.001075 per scan
    assert.equal(todayStats.ai.avgTokenCostPerScanUsd, 0.001075);
    assert.equal(todayStats.ai.avgTotalCostPerScanUsd, 0.008075);
  });

  test("POST /api/lookup returns remembered barcode without calling a model, validates check digit, and rate limits", async () => {
    let modelCalls = 0;
    ai.setAiProvidersForTests({
      gemini: async () => {
        modelCalls++;
        return { text: PRODUCT_JSON, response: {} };
      },
      anthropic: async () => {
        modelCalls++;
        return PRODUCT_JSON;
      },
    });
    const invalid = await post("/api/lookup", { barcode: "123456789019" });
    assert.equal(invalid.status, 422);
    assert.equal(invalid.json.code, "BARCODE_MISREAD");

    await store.set("upcmem:012345678905", {
      name: "Sony WH-1000XM5",
      brand: "Sony",
      category: "Headphones",
      imageUrl: "https://images.example.com/wh1000.jpg",
      source: "Open Products Facts",
    });
    const found = await post("/api/lookup", { barcode: "012345678905" });
    assert.equal(found.status, 200, found.text);
    assert.equal(found.json.success, true);
    assert.equal(found.json.found, true);
    assert.equal(found.json.product.name, "Sony WH-1000XM5");
    assert.equal(found.json.product.imageUrl, "https://images.example.com/wh1000.jpg");
    assert.equal(modelCalls, 0);

    process.env.AI_AUX_LIGHT_PER_HOUR = "2";
    const limited = await post("/api/lookup", { barcode: "012345678905" });
    assert.equal(limited.status, 429);
    assert.equal(limited.json.success, false);
  });

  test("POST /api/read-tag parses printed tag prices lite-first, keeps nulls on garbage, and rate limits", async () => {
    const models: string[] = [];
    let claudeCalled = false;
    ai.setAiProvidersForTests({
      gemini: async (model) => {
        models.push(model);
        if (models.length === 1) return { text: JSON.stringify({ tagPrice: 19.99, wasPrice: 29.99 }), response: {} };
        return { text: JSON.stringify({ tagPrice: "not a price", wasPrice: -5 }), response: {} };
      },
      anthropic: async () => {
        claudeCalled = true;
        return JSON.stringify({ tagPrice: 1, wasPrice: 2 });
      },
    });
    const jpeg = solidJpeg(200, 100);
    const ok = await post("/api/read-tag", { imageBase64: jpeg, mimeType: "image/jpeg" });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.json.success, true);
    assert.equal(ok.json.tagPrice, 19.99);
    assert.equal(ok.json.wasPrice, 29.99);
    assert.deepEqual(models, [LITE_MODEL]);
    assert.equal(claudeCalled, false);

    const garbage = await post("/api/read-tag", { imageBase64: jpeg, mimeType: "image/jpeg" });
    assert.equal(garbage.status, 200, garbage.text);
    assert.equal(garbage.json.tagPrice, null);
    assert.equal(garbage.json.wasPrice, null);

    process.env.AI_AUX_PER_HOUR = "2";
    const blocked = await post("/api/read-tag", { imageBase64: jpeg, mimeType: "image/jpeg" });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.json.success, false);
  });

  test("POST /api/read-shelf validates photo, calls Gemini once with read-shelf, and never invents prices", async () => {
    const missing = await post("/api/read-shelf", {});
    assert.equal(missing.status, 400);
    assert.equal(missing.json.success, false);

    const models: string[] = [];
    let claudeCalled = false;
    ai.setAiProvidersForTests({
      gemini: async (model) => {
        models.push(model);
        return {
          text: JSON.stringify({
            items: [
              { name: "Clearance Blender 48 oz", price: 24.99, wasPrice: 49.99 },
              { name: "Toaster", price: "unclear", wasPrice: null },
              { name: "   ", price: 9.99, wasPrice: null },
            ],
          }),
          response: {},
        };
      },
      anthropic: async () => {
        claudeCalled = true;
        return JSON.stringify({ items: [] });
      },
    });

    const jpeg = solidJpeg(200, 100);
    const res = await post("/api/read-shelf", { imageBase64: jpeg, mimeType: "image/jpeg" });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.success, true);
    assert.deepEqual(res.json.items, [
      { name: "Clearance Blender 48 oz", price: 24.99, wasPrice: 49.99 },
      { name: "Toaster", price: null, wasPrice: null },
    ]);
    assert.deepEqual(models, [LITE_MODEL]);
    assert.equal(claudeCalled, false);
  });

  test("POST /api/read-receipt extracts only printed fields and drops guessed dates and totals", async () => {
    const missing = await post("/api/read-receipt", {});
    assert.equal(missing.status, 400);
    assert.equal(missing.json.success, false);

    const models: string[] = [];
    let sawReceiptPrompt = false;
    let claudeCalled = false;
    ai.setAiProvidersForTests({
      gemini: async (model, params) => {
        models.push(model);
        sawReceiptPrompt = JSON.stringify(params?.contents || "").includes("store receipt");
        return {
          text: JSON.stringify({
            storeName: "  Target  ",
            purchaseDate: "12/01/2026",
            items: [
              { name: "Paper Towels", price: 8.49 },
              { name: "Mystery", price: "unclear" },
              { name: "   ", price: 1 },
            ],
            total: "not printed",
          }),
          response: {},
        };
      },
      anthropic: async () => {
        claudeCalled = true;
        return JSON.stringify({ storeName: "Invented", total: 99 });
      },
    });
    const jpeg = solidJpeg(200, 100);
    const res = await post("/api/read-receipt", { imageBase64: jpeg, mimeType: "image/jpeg" });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.success, true);
    assert.equal(res.json.storeName, "Target");
    assert.equal(res.json.purchaseDate, "2026-12-01");
    assert.equal(res.json.total, null);
    assert.deepEqual(res.json.items, [
      { name: "Paper Towels", price: 8.49 },
      { name: "Mystery", price: null },
    ]);
    assert.deepEqual(models, [LITE_MODEL]);
    assert.equal(sawReceiptPrompt, true);
    assert.equal(claudeCalled, false);

    ai.setAiProvidersForTests({
      gemini: async () => ({
        text: JSON.stringify({ storeName: "Unknown", purchaseDate: "tomorrow", items: [], total: null }),
        response: {},
      }),
    });
    const vague = await post("/api/read-receipt", { imageBase64: jpeg, mimeType: "image/jpeg" });
    assert.equal(vague.status, 200, vague.text);
    assert.equal(vague.json.storeName, null);
    assert.equal(vague.json.purchaseDate, null);
    assert.equal(vague.json.total, null);
  });
});
