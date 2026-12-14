/** Private Gemini vs Claude compare. Mocks both providers; no network and no real tokens. */
import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

process.env.VERCEL = "1";
delete process.env.ADMIN_COMPARE_TOKEN;
delete process.env.GEMINI_MODEL;
delete process.env.ANTHROPIC_MODEL;
delete process.env.GEMINI_SEARCH;

const compare = await import("../server/compare.ts");
const ai = await import("../server/ai.ts");
const { default: app } = await import("../server.ts");
const { MemoryStore, setStoreForTests } = await import("../server/db.ts");

const TOKEN = "compare-secret-token-xyz";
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

describe("compare-ai", { concurrency: 1 }, () => {
  test("published prices: Gemini intro rate, later rate, lite models, and Haiku long prompts", () => {
    const before = new Date("2026-12-14T00:00:00Z");
    const afterChange = new Date("2027-01-01T00:00:00Z");
    assert.equal(compare.estimatedCostUsd("gemini", "gemini-3.8-flash", 1_000_000, 0, before), 0.75);
    assert.equal(compare.estimatedCostUsd("gemini", "gemini-3.6-flash", 0, 1_000_000, before), 3.75);
    assert.equal(compare.estimatedCostUsd("gemini", "gemini-3.8-flash", 1_000_000, 0, afterChange), 1.5);
    assert.equal(compare.estimatedCostUsd("gemini", "gemini-3.5-flash-lite", 1_000_000, 1_000_000, before), 2.8);
    assert.equal(compare.estimatedCostUsd("gemini", "gemini-3.1-flash-lite", 1_000_000, 1_000_000, before), 1.75);
    assert.equal(compare.estimatedCostUsd("anthropic", "claude-haiku-5-5", 1_000, 2_000, before), 0.0011);
    assert.equal(compare.estimatedCostUsd("anthropic", "claude-haiku-5-5", 100_001, 0, before), 0.0500005);
    assert.equal(compare.estimatedCostUsd("gemini", "gemini-unknown", 10, 10, before), null);
    assert.equal(compare.estimatedCostUsd("gemini", "gemini-3.8-flash", null, 10, before), null);
  });

  test("bearer compare does not treat a different length as a match", () => {
    assert.equal(compare.bearerMatches("Bearer " + TOKEN, TOKEN), true);
    assert.equal(compare.bearerMatches("Bearer wrong", TOKEN), false);
    assert.equal(compare.bearerMatches(undefined, TOKEN), false);
    assert.equal(compare.bearerMatches("Token " + TOKEN, TOKEN), false);
  });

  const realFetch = globalThis.fetch;
  let server: http.Server;
  let base = "";
  let geminiCalls = 0;
  let claudeCalls = 0;
  let geminiMode: "ok" | "fail" = "ok";
  let claudeMode: "ok" | "fail" = "ok";
  let seenGeminiPrompt = "";
  let seenClaudePrompt = "";
  let sawImage = false;

  before(async () => {
    server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, r));
    base = `http://127.0.0.1:${(server.address() as any).port}`;
  });
  after(() => {
    server.close();
    ai.setAiProvidersForTests(null);
    delete process.env.ADMIN_COMPARE_TOKEN;
  });
  beforeEach(() => {
    setStoreForTests(new MemoryStore());
    process.env.FREE_SCANS_PER_DAY = "2";
    process.env.GEMINI_API_KEY = "test-gemini-key";
    process.env.ADMIN_COMPARE_TOKEN = TOKEN;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_MODEL;
    compare.resetCompareRateLimitForTests();
    geminiCalls = 0;
    claudeCalls = 0;
    geminiMode = "ok";
    claudeMode = "ok";
    seenGeminiPrompt = "";
    seenClaudePrompt = "";
    sawImage = false;
    ai.setAiProvidersForTests({
      gemini: async (_model, params) => {
        geminiCalls++;
        const parts = params.contents?.parts || [];
        seenGeminiPrompt = parts.map((p: any) => p.text || "").join("\n");
        if (parts.some((p: any) => p.inlineData?.data)) sawImage = true;
        if (geminiMode === "fail") throw new Error("Gemini quota exceeded");
        return {
          text: PRODUCT_JSON,
          response: { usageMetadata: { promptTokenCount: 1_000_000, candidatesTokenCount: 0, thoughtsTokenCount: 0 } },
        };
      },
      anthropic: async (contents: any) => {
        claudeCalls++;
        const parts = contents?.parts || [];
        seenClaudePrompt = parts.map((p: any) => p.text || "").join("\n");
        if (parts.some((p: any) => p.inlineData?.data)) sawImage = true;
        if (claudeMode === "fail") throw new Error("Claude unavailable sk-ant-should-not-leak");
        return { text: PRODUCT_JSON, inputTokens: 1_000, outputTokens: 2_000 };
      },
    });
  });

  async function postCompare(body: any, authorization?: string | null) {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (authorization !== null) headers.authorization = authorization === undefined ? `Bearer ${TOKEN}` : authorization;
    const res = await realFetch(base + "/api/admin/compare-ai", {
      method: "POST",
      headers,
      body: JSON.stringify(body ?? {}),
    });
    const text = await res.text();
    let json: any;
    try { json = JSON.parse(text); } catch { json = null; }
    return { status: res.status, json, text };
  }

  test("unset token, missing token, and wrong token all 404 and do not call providers", async () => {
    delete process.env.ADMIN_COMPARE_TOKEN;
    const hidden = await postCompare({ textQuery: "Sony WH-1000XM5" });
    assert.equal(hidden.status, 404);
    assert.match(hidden.json.error, /not found/i);
    assert.equal(hidden.json.availableEndpoints.includes("/api/admin/compare-ai"), false);
    assert.equal(hidden.text.includes(TOKEN), false);

    process.env.ADMIN_COMPARE_TOKEN = TOKEN;
    const missing = await postCompare({ textQuery: "Sony WH-1000XM5" }, null);
    assert.equal(missing.status, 404);
    assert.match(missing.json.error, /not found/i);
    const wrong = await postCompare({ textQuery: "Sony WH-1000XM5" }, "Bearer not-the-token");
    assert.equal(wrong.status, 404);
    assert.equal(wrong.text.includes(TOKEN), false);
    assert.equal(wrong.text.includes("not-the-token"), false);
    assert.equal(geminiCalls, 0);
    assert.equal(claudeCalls, 0);
  });

  test("both providers run on the same scan prompt and do not charge a scan", async () => {
    const logs: string[] = [];
    const orig = console.log;
    console.log = (...args: any[]) => { logs.push(args.map(String).join(" ")); };
    try {
      const image = "A".repeat(80);
      const r = await postCompare({ textQuery: "Sony WH-1000XM5", imageBase64: image, mimeType: "image/jpeg" });
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.success, true);
      assert.equal(geminiCalls, 1);
      assert.equal(claudeCalls, 1);
      assert.equal(sawImage, true);
      assert.match(seenGeminiPrompt, /EXAMINE THE PROVIDED PRODUCT PHOTO/);
      assert.match(seenGeminiPrompt, /geminiDescription/);
      assert.equal(seenClaudePrompt, seenGeminiPrompt);
      const textOnly = await postCompare({ textQuery: "Sony WH-1000XM5" });
      assert.equal(textOnly.status, 200, textOnly.text);
      assert.match(seenGeminiPrompt, /Sony WH-1000XM5/);
      assert.equal(seenClaudePrompt, seenGeminiPrompt);
      assert.equal(r.json.gemini.ok, true);
      assert.equal(r.json.gemini.model, "gemini-3.8-flash");
      assert.equal(r.json.gemini.inputTokens, 1_000_000);
      assert.equal(r.json.gemini.outputTokens, 0);
      assert.equal(r.json.gemini.estimatedCostUsd, 0.75);
      assert.equal(r.json.gemini.result.productName, "Sony WH-1000XM5");
      assert.equal(r.json.gemini.error, null);
      assert.ok(r.json.gemini.latencyMs >= 0);
      assert.equal(r.json.claude.ok, true);
      assert.equal(r.json.claude.model, "claude-haiku-5-5");
      assert.equal(r.json.claude.inputTokens, 1_000);
      assert.equal(r.json.claude.outputTokens, 2_000);
      assert.equal(r.json.claude.estimatedCostUsd, 0.0011);
      assert.equal(r.json.claude.result.productName, "Sony WH-1000XM5");
      assert.equal(r.json.claude.error, null);
      assert.equal(r.text.includes(TOKEN), false);
      assert.equal(logs.join("\n").includes(TOKEN), false);
      const cfg = await realFetch(base + "/api/config");
      const usage = await cfg.json();
      assert.equal(usage.usage.used, 0);
    } finally {
      console.log = orig;
    }
  });

  test("one provider failing still returns the other", async () => {
    geminiMode = "fail";
    const geminiDown = await postCompare({ textQuery: "Sony WH-1000XM5" });
    assert.equal(geminiDown.status, 200, geminiDown.text);
    assert.equal(geminiDown.json.gemini.ok, false);
    assert.match(geminiDown.json.gemini.error, /quota/);
    assert.equal(geminiDown.json.gemini.result, null);
    assert.equal(geminiDown.json.claude.ok, true);
    assert.equal(geminiDown.json.claude.result.brand, "Sony");
    assert.equal(claudeCalls, 1);

    geminiMode = "ok";
    claudeMode = "fail";
    geminiCalls = 0;
    claudeCalls = 0;
    const claudeDown = await postCompare({ textQuery: "Sony WH-1000XM5" });
    assert.equal(claudeDown.status, 200, claudeDown.text);
    assert.equal(claudeDown.json.claude.ok, false);
    assert.match(claudeDown.json.claude.error, /Claude unavailable/);
    assert.equal(claudeDown.json.claude.error.includes("sk-ant-should-not-leak"), false);
    assert.equal(claudeDown.json.gemini.ok, true);
    assert.equal(claudeDown.json.gemini.result.productName, "Sony WH-1000XM5");
    assert.equal(geminiCalls, 1);
  });

  test("stops at 30 comparisons per hour without calling providers again", async () => {
    for (let i = 0; i < compare.COMPARE_LIMIT_PER_HOUR; i++) {
      const r = await postCompare({ textQuery: "Sony WH-1000XM5" });
      assert.equal(r.status, 200, `call ${i}: ${r.text}`);
    }
    const calls = geminiCalls;
    const blocked = await postCompare({ textQuery: "Sony WH-1000XM5" });
    assert.equal(blocked.status, 429);
    assert.match(blocked.json.error, /30 per hour/);
    assert.equal(geminiCalls, calls);
    assert.equal(blocked.text.includes(TOKEN), false);
  });
});
