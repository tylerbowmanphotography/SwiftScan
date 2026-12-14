/**
 * Claude is a fallback only. These tests mock both providers: no network, no API keys.
 * Run: npx tsx --test test/ai-fallback.test.ts
 */
import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

process.env.VERCEL = "1";
delete process.env.GEMINI_API_KEY;
delete process.env.GOOGLE_API_KEY;
delete process.env.GoogleAIStudio;
delete process.env.ANTHROPIC_API_KEY;
delete process.env.ANTHROPIC_MODEL;
delete process.env.GEMINI_SEARCH;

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

function counts() {
  return { gemini: 0, claude: 0 };
}

describe("Claude fallback", { concurrency: 1 }, () => {

test("default model is the current cheapest Haiku with vision", () => {
  assert.equal(ai.DEFAULT_ANTHROPIC_MODEL, "claude-haiku-5-5");
  delete process.env.ANTHROPIC_MODEL;
  assert.equal(ai.anthropicModel(), "claude-haiku-5-5");
  process.env.ANTHROPIC_MODEL = " claude-haiku-4-5 ";
  assert.equal(ai.anthropicModel(), "claude-haiku-4-5");
  delete process.env.ANTHROPIC_MODEL;
});

test("Gemini success does not call Claude", async () => {
  const n = counts();
  const logs: string[] = [];
  const result = await ai.runAiFallback({
    purpose: "scan",
    anthropicKey: "sk-ant-test",
    log: (line) => logs.push(line),
    accept: (text) => ai.extractAndParseJSON(text),
    geminiAttempts: [
      async () => {
        n.gemini++;
        return PRODUCT_JSON;
      },
    ],
    claude: async () => {
      n.claude++;
      return PRODUCT_JSON;
    },
  });
  assert.equal(result.provider, "gemini");
  assert.equal(result.text, PRODUCT_JSON);
  assert.equal(n.gemini, 1);
  assert.equal(n.claude, 0);
  assert.match(logs.join("\n"), /provider=gemini/);
  assert.doesNotMatch(logs.join("\n"), /provider=anthropic/);
  assert.doesNotMatch(logs.join("\n"), /sk-ant/);
});

test("Gemini failure falls through to Claude once", async () => {
  const n = counts();
  const logs: string[] = [];
  const failures = [
    Object.assign(new Error("429 Too Many Requests"), { status: 429 }),
    new Error("timeout"),
    Object.assign(new Error("503 upstream"), { status: 503 }),
  ];
  const result = await ai.runAiFallback({
    purpose: "scan",
    anthropicKey: "sk-ant-test",
    log: (line) => logs.push(line),
    accept: (text) => ai.extractAndParseJSON(text),
    geminiAttempts: failures.map((err) => async () => {
      n.gemini++;
      throw err;
    }),
    claude: async () => {
      n.claude++;
      return PRODUCT_JSON;
    },
  });
  assert.equal(result.provider, "anthropic");
  assert.equal(ai.extractAndParseJSON(result.text).productName, "Sony WH-1000XM5");
  assert.equal(n.gemini, failures.length);
  assert.equal(n.claude, 1);
  assert.match(logs.join("\n"), /provider=anthropic/);
  assert.match(logs.join("\n"), /model=claude-haiku-5-5|model=/);
  assert.doesNotMatch(logs.join("\n"), /sk-ant/);
});

test("unparseable Gemini response falls through to Claude, validated the same way", async () => {
  const n = counts();
  const seen: string[] = [];
  const result = await ai.runAiFallback({
    purpose: "scan",
    anthropicKey: "sk-ant-test",
    accept: (text) => {
      seen.push(text);
      ai.extractAndParseJSON(text);
    },
    geminiAttempts: [async () => {
      n.gemini++;
      return "sorry, I cannot help with that";
    }],
    claude: async () => {
      n.claude++;
      return "```json\n" + PRODUCT_JSON + "\n```";
    },
  });
  assert.equal(n.claude, 1);
  assert.equal(result.provider, "anthropic");
  assert.equal(seen.length, 2);
  assert.equal(ai.extractAndParseJSON(result.text).brand, "Sony");
});

test("both providers failing throws and does not retry Claude", async () => {
  const n = counts();
  await assert.rejects(
    () => ai.runAiFallback({
      purpose: "scan",
      anthropicKey: "sk-ant-test",
      accept: (text) => ai.extractAndParseJSON(text),
      geminiAttempts: [async () => {
        n.gemini++;
        throw new Error("Gemini quota exceeded");
      }],
      claude: async () => {
        n.claude++;
        return "not json";
      },
    }),
    /Could not parse JSON|not json|Empty AI/,
  );
  assert.equal(n.gemini, 1);
  assert.equal(n.claude, 1);
});

test("no ANTHROPIC_API_KEY does not call Claude", async () => {
  const n = counts();
  await assert.rejects(
    () => ai.runAiFallback({
      purpose: "scan",
      anthropicKey: undefined,
      geminiAttempts: [async () => {
        n.gemini++;
        throw new Error("All Gemini models failed");
      }],
      claude: async () => {
        n.claude++;
        return PRODUCT_JSON;
      },
    }),
    /All Gemini models failed/,
  );
  assert.equal(n.claude, 0);
});

test("missing Gemini configuration does not fall back to Claude", async () => {
  const n = counts();
  await assert.rejects(
    () => ai.runAiFallback({
      purpose: "scan",
      anthropicKey: "sk-ant-test",
      geminiAttempts: [async () => {
        n.gemini++;
        throw new ai.GeminiNotConfiguredError();
      }],
      claude: async () => {
        n.claude++;
        return PRODUCT_JSON;
      },
    }),
    /GEMINI_API_KEY/,
  );
  assert.equal(n.claude, 0);
});

test("Claude is not used when an earlier Gemini attempt succeeds", async () => {
  const n = counts();
  const result = await ai.runAiFallback({
    purpose: "price-estimate",
    anthropicKey: "sk-ant-test",
    accept: (text) => ai.extractAndParseJSON(text),
    geminiAttempts: [
      async () => {
        n.gemini++;
        throw new Error("search grounding off");
      },
      async () => {
        n.gemini++;
        return PRODUCT_JSON;
      },
      async () => {
        n.gemini++;
        throw new Error("should not run");
      },
    ],
    claude: async () => {
      n.claude++;
      return PRODUCT_JSON;
    },
  });
  assert.equal(result.provider, "gemini");
  assert.equal(n.gemini, 2);
  assert.equal(n.claude, 0);
});

test("image and text inputs map to Anthropic content blocks", () => {
  const blocks = ai.toAnthropicUserContent({
    parts: [
      { inlineData: { mimeType: "image/jpg", data: "QUJDRA==" } },
      { text: "Identify this product" },
    ],
  });
  assert.deepEqual(blocks, [
    { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "QUJDRA==" } },
    { type: "text", text: "Identify this product" },
  ]);
  assert.deepEqual(ai.toAnthropicUserContent("just text"), [{ type: "text", text: "just text" }]);
});

test("Claude request uses ANTHROPIC_MODEL, sends images, and hides the key", async () => {
  process.env.ANTHROPIC_API_KEY = "sk-ant-secret-key";
  process.env.ANTHROPIC_MODEL = "claude-haiku-5-5";
  const calls: { url: string; init: any }[] = [];
  const fetchImpl = (async (url: any, init?: any) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({
      content: [{ type: "thinking", thinking: "hidden" }, { type: "text", text: PRODUCT_JSON }],
    }), { status: 200 });
  }) as typeof fetch;
  const text = await ai.callAnthropic({
    parts: [
      { inlineData: { mimeType: "image/png", data: "aGVsbG8=" } },
      { text: "price this" },
    ],
  }, undefined, fetchImpl);
  assert.equal(text, PRODUCT_JSON);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.anthropic.com/v1/messages");
  const headers = calls[0].init.headers;
  assert.equal(headers["x-api-key"], "sk-ant-secret-key");
  assert.equal(headers["anthropic-version"], "2023-06-01");
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.model, "claude-haiku-5-5");
  assert.equal(body.max_tokens, 4096);
  assert.equal(body.thinking.type, "disabled");
  assert.equal(body.messages[0].content[0].type, "image");
  assert.equal(body.messages[0].content[0].source.media_type, "image/png");
  assert.equal(body.messages[0].content[1].text, "price this");
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_MODEL;
});

test("Claude HTTP errors do not echo the API key", async () => {
  process.env.ANTHROPIC_API_KEY = "sk-ant-secret-key";
  const fetchImpl = (async () => new Response("invalid x-api-key sk-ant-secret-key", { status: 401 })) as typeof fetch;
  await assert.rejects(
    () => ai.callAnthropic("hello", undefined, fetchImpl),
    (err: any) => {
      assert.match(String(err.message), /401/);
      assert.doesNotMatch(String(err.message), /sk-ant-secret-key/);
      return true;
    },
  );
  delete process.env.ANTHROPIC_API_KEY;
});

test("a thinking-mode 400 is retried once without thinking, not on 429", async () => {
  process.env.ANTHROPIC_API_KEY = "sk-ant-secret-key";
  let n = 0;
  const fetchImpl = (async (_url: any, init?: any) => {
    n++;
    const body = JSON.parse(init.body);
    if (body.thinking) return new Response('{"error":{"message":"thinking is not supported"}}', { status: 400 });
    return new Response(JSON.stringify({ content: [{ type: "text", text: "ok" }] }), { status: 200 });
  }) as typeof fetch;
  assert.equal(await ai.callAnthropic("hello", undefined, fetchImpl), "ok");
  assert.equal(n, 2);

  let limitedCalls = 0;
  const limited = (async () => {
    limitedCalls++;
    return new Response("rate limited", { status: 429 });
  }) as typeof fetch;
  await assert.rejects(() => ai.callAnthropic("hello", undefined, limited), /429/);
  assert.equal(limitedCalls, 1);
  delete process.env.ANTHROPIC_API_KEY;
});

test("Gemini deadline keeps time for Claude only when Claude is configured and the budget allows it", () => {
  const now = 1_000_000;
  const outer = now + 50_000;
  assert.equal(ai.geminiDeadline(outer, now, false), outer);
  assert.equal(ai.geminiDeadline(outer, now, true), outer - ai.CLAUDE_RESERVE_MS);
  const tight = now + 10_000;
  assert.equal(ai.geminiDeadline(tight, now, true), tight);
});

// ---- /api/scan: same response shape, one quota charge, mocked providers ----

const realFetch = globalThis.fetch;
let server: http.Server;
let base = "";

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
});
beforeEach(() => {
  setStoreForTests(new MemoryStore());
  process.env.FREE_SCANS_PER_DAY = "2";
  process.env.GEMINI_API_KEY = "test-gemini-key";
  ai.setAiProvidersForTests(null);
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_MODEL;
});

async function postScan(body: any) {
  const res = await realFetch(base + "/api/scan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json: any;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: res.status, json, text };
}

test("scan: Gemini success does not call Claude and counts one scan", async () => {
  let claude = 0;
  let gemini = 0;
  ai.setAiProvidersForTests({
    gemini: async () => {
      gemini++;
      return { text: PRODUCT_JSON, response: {} };
    },
    anthropic: async () => {
      claude++;
      return PRODUCT_JSON;
    },
  });
  process.env.ANTHROPIC_API_KEY = "sk-ant-test";
  const r = await postScan({ textQuery: "Sony WH-1000XM5" });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.success, true);
  assert.equal(r.json.data.productName, "Sony WH-1000XM5");
  assert.equal(r.json.data.brand, "Sony");
  assert.equal(r.json.data.pricesAreEstimates, true);
  assert.equal(r.json.usage.used, 1);
  assert.equal(gemini, 1);
  assert.equal(claude, 0);
});

test("scan: unparseable Gemini text tries the next Gemini model before Claude", async () => {
  let claude = 0;
  let gemini = 0;
  ai.setAiProvidersForTests({
    gemini: async () => {
      gemini++;
      if (gemini === 1) return { text: "not json", response: {} };
      return { text: PRODUCT_JSON, response: {} };
    },
    anthropic: async () => {
      claude++;
      return PRODUCT_JSON;
    },
  });
  process.env.ANTHROPIC_API_KEY = "sk-ant-test";
  const r = await postScan({ textQuery: "Sony WH-1000XM5" });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.data.productName, "Sony WH-1000XM5");
  assert.equal(r.json.usage.used, 1);
  assert.equal(gemini, 2);
  assert.equal(claude, 0);
});

test("scan: Gemini failure uses Claude once and still counts a single scan", async () => {
  let claude = 0;
  let gemini = 0;
  let sawImage = false;
  ai.setAiProvidersForTests({
    gemini: async () => {
      gemini++;
      throw Object.assign(new Error("429 quota"), { status: 429 });
    },
    anthropic: async (contents: any) => {
      claude++;
      const parts = contents?.parts || [];
      sawImage = parts.some((p: any) => p.inlineData?.data);
      return PRODUCT_JSON;
    },
  });
  process.env.ANTHROPIC_API_KEY = "sk-ant-test";
  const image = "A".repeat(80);
  const r = await postScan({ imageBase64: image, mimeType: "image/jpeg" });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.data.productName, "Sony WH-1000XM5");
  assert.equal(r.json.data.geminiDescription, "Over-ear wireless headphones.");
  assert.equal(r.json.usage.used, 1);
  assert.ok(gemini >= 1);
  assert.equal(claude, 1);
  assert.equal(sawImage, true);
});

test("scan: both providers failing keeps the existing error and does not charge a scan", async () => {
  let claude = 0;
  ai.setAiProvidersForTests({
    gemini: async () => {
      throw new Error("Gemini unavailable");
    },
    anthropic: async () => {
      claude++;
      throw new Error("Claude unavailable");
    },
  });
  process.env.ANTHROPIC_API_KEY = "sk-ant-test";
  const r = await postScan({ textQuery: "mystery gadget" });
  assert.equal(r.status, 502, r.text);
  assert.equal(r.json.success, false);
  assert.match(r.json.error, /Could not analyze this item/);
  assert.equal(r.json.usage.used, 0);
  assert.equal(claude, 1);
});

test("scan: no ANTHROPIC_API_KEY does not call Claude", async () => {
  let claude = 0;
  ai.setAiProvidersForTests({
    gemini: async () => {
      throw new Error("All Gemini models failed");
    },
    anthropic: async () => {
      claude++;
      return PRODUCT_JSON;
    },
  });
  delete process.env.ANTHROPIC_API_KEY;
  const r = await postScan({ textQuery: "mystery gadget" });
  assert.equal(r.status, 502, r.text);
  assert.match(r.json.error, /All Gemini models failed|AI service unavailable/);
  assert.equal(claude, 0);
  assert.equal(r.json.usage.used, 0);
});

test("scan: no Gemini key is unchanged even if Claude is configured", async () => {
  let claude = 0;
  ai.setAiProvidersForTests({
    anthropic: async () => {
      claude++;
      return PRODUCT_JSON;
    },
  });
  delete process.env.GEMINI_API_KEY;
  process.env.ANTHROPIC_API_KEY = "sk-ant-test";
  const r = await postScan({ textQuery: "Sony WH-1000XM5" });
  assert.equal(r.status, 503, r.text);
  assert.match(r.json.error, /temporarily unavailable/);
  assert.equal(r.json.error.includes("GEMINI_API_KEY"), false);
  assert.equal(claude, 0);
});

});
