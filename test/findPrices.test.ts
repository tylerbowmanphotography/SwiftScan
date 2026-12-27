/** Price finder: stores first, then resale and similar items. Run: npm test */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cleanFoundPrices, findEbayPrices, findPrices, priceInText, resetEbayTokenForTests, storeSearchUrl, titleMatches } from "../server/priceFinder";
import { withBackup } from "../server/hedge";
import { normalizeProductScanResult } from "../server/normalizeScan";
import { hasItemPrice, mergeFoundPrices, needsPriceSearch, type FoundPrice } from "../src/utils/findPrices";

const src = (...d: string[]) => ({ domains: new Set(d), redirects: new Map<string, string>() });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const base: Parameters<typeof mergeFoundPrices>[0] = { priceAdvice: "x", priceComparison: [{ retailer: "Amazon", inStock: true }], priceRating: "GOOD_DEAL" };
const row = (kind: FoundPrice["kind"], price: number, item?: string): FoundPrice => ({ retailer: "S", kind, price, url: "https://x.com", ...(item ? { item } : {}) });

test("keeps only prices written in the answer from sites Google returned", () => {
  const answer = "Macy's has it for $1,198.00 and Amazon for $98.";
  const rows = cleanFoundPrices({ prices: [
    { retailer: "Macy's", price: 1198, site: "macys.com" },
    { retailer: "Amazon", price: 98, site: "https://www.amazon.com/dp/1" },
    { retailer: "Invented", price: 98, site: "made-up.example" },
    { retailer: "Macy's", price: 55, site: "macys.com" },
    { retailer: "Bad", price: null, site: "macys.com" },
  ] }, "store", "Bag", answer, src("macys.com", "amazon.com"));
  assert.deepEqual(rows.map((r) => [r.retailer, r.price, r.kind]), [["Macy's", 1198, "store"], ["Amazon", 98, "store"]]);
  assert.equal(rows[1].url, "https://www.amazon.com/s?k=Bag");
  assert.deepEqual(cleanFoundPrices({ prices: [{ price: 98, site: "amazon.com" }] }, "store", "Bag", answer, src()), []);
});

test("resale sites in a store search count as resale; similar items need a name", () => {
  const s = src("poshmark.com", "macys.com");
  assert.equal(cleanFoundPrices({ prices: [{ price: 40, site: "poshmark.com" }] }, "store", "Bag", "$40", s)[0].kind, "resale");
  assert.equal(cleanFoundPrices({ prices: [{ price: 40, site: "macys.com" }] }, "similar", "Bag", "$40", s).length, 0);
  assert.equal(cleanFoundPrices({ prices: [{ price: 40, site: "macys.com", item: "Other Bag" }] }, "similar", "Bag", "$40", s)[0].item, "Other Bag");
});

test("price text matching and store links", () => {
  assert.ok(priceInText(1298, "about $1,298 today"));
  assert.ok(!priceInText(29, "about $129 today"));
  assert.match(storeSearchUrl("macys.com", "Red Bag"), /google\.com\/search\?q=Red%20Bag%20macys\.com/);
});

test("looks wider only when no store has the item", async () => {
  const asked: string[] = [];
  const run = (stores: FoundPrice[], ebay: FoundPrice[] = []) => findPrices(async (s) => { asked.push(s); return s === "store" ? stores : [row(s, 10, s === "similar" ? "Z" : undefined)]; }, async () => ebay);
  assert.equal((await run([row("store", 5)])).prices.length, 1);
  assert.deepEqual(asked.splice(0), ["store"]);
  assert.deepEqual((await run([])).prices.map((p) => p.kind), ["resale", "similar"]);
  assert.deepEqual(asked.splice(0), ["store", "resale", "similar"]);
  await run([], [row("resale", 9)]);
  assert.deepEqual(asked, ["store", "similar"]);
});

test("a failed search is reported so it isn't remembered as nothing found", async () => {
  const out = await findPrices(async () => { throw new Error("down"); }, async () => []);
  assert.deepEqual(out, { prices: [], complete: false });
});

test("merge: store prices set typical and low, and never a deal rating", () => {
  const r = mergeFoundPrices(base, { prices: [row("store", 100), row("store", 80), row("store", 120), row("resale", 20)] });
  assert.equal(r.msrp, 100);
  assert.equal(r.goodPrice, 80);
  assert.equal(r.priceRating, undefined);
  assert.equal(r.priceSearch, "found");
  assert.equal(r.priceComparison.length, 5);
});

test("merge: similar items never set this item's price; nothing found is recorded", () => {
  const similar = mergeFoundPrices(base, { prices: [row("similar", 50, "Other bag")] });
  assert.equal(hasItemPrice(similar), false);
  assert.match(similar.priceAdvice, /similar items/);
  assert.match(mergeFoundPrices(base, { prices: [row("resale", 50)] }).priceAdvice, /1 resale asking price, not sold/);
  const none = mergeFoundPrices(base, { prices: [] });
  assert.equal(none.priceSearch, "none");
  assert.equal(needsPriceSearch(base), true);
  assert.equal(needsPriceSearch(none), false);
});

test("photo guesses are replaced by real prices, and kept only when none is found", () => {
  const guess = { ...base, msrp: 398, goodPrice: 198, greatDealPrice: 149, pricesPending: true, historicalPriceRange: { lowestEver: 1 }, priceComparison: [{ retailer: "Macy's", price: 300, inStock: true }, { retailer: "Amazon", inStock: true }] };
  assert.equal(needsPriceSearch(guess), true);
  assert.equal(needsPriceSearch({ ...guess, pricesPending: undefined }), false);
  const real = mergeFoundPrices(guess, { prices: [row("resale", 250), row("resale", 350)] });
  assert.deepEqual([real.msrp, real.goodPrice, real.greatDealPrice, real.historicalPriceRange], [300, 250, undefined, undefined]);
  assert.deepEqual(real.priceComparison.map((p) => p.retailer), ["S", "S", "Amazon"]);
  assert.equal(needsPriceSearch(real), false);
  assert.equal(mergeFoundPrices(guess, { prices: [row("resale", 250)] }).goodPrice, undefined);
  const none = mergeFoundPrices(guess, { prices: [] });
  assert.deepEqual([none.msrp, none.goodPrice, needsPriceSearch(none)], [398, 198, false]);
  const similar = mergeFoundPrices(guess, { prices: [row("similar", 50, "Other")] });
  assert.equal(similar.msrp, 398);
  assert.match(similar.priceAdvice, /AI estimate/);
});

test("no price means no Good deal", () => {
  const id = { method: "photo" as const, verified: false };
  assert.equal(normalizeProductScanResult({ productName: "Bag", priceRating: "GOOD_DEAL" }, "", id).priceRating, undefined);
  assert.equal(normalizeProductScanResult({ productName: "Bag", priceRating: "GOOD_DEAL", msrp: 90 }, "", id).priceRating, "GOOD_DEAL");
});

test("backup starts only when the first model is slow, and the loser is stopped", async () => {
  let backups = 0;
  assert.equal(await withBackup(async () => "a", async () => { backups++; return "b"; }, 20), "a");
  assert.equal(backups, 0);
  let stopped = false;
  const slow = (s: AbortSignal) => new Promise<string>((_, no) => s.addEventListener("abort", () => { stopped = true; no(new Error("aborted")); }));
  assert.equal(await withBackup(slow, async () => "b", 5), "b");
  assert.ok(stopped);
  assert.equal(await withBackup(async () => { await wait(30); return "a"; }, async () => { throw new Error("b"); }, 5), "a");
  await assert.rejects(withBackup(async () => { throw new Error("first"); }, async () => "b", 20), /first/);
  await assert.rejects(withBackup(async () => { await wait(15); throw new Error("first"); }, async () => { throw new Error("b"); }, 5), /first/);
});

test("eBay: off without keys, filters accessories, keeps asking prices", async () => {
  delete process.env.EBAY_CLIENT_ID;
  assert.deepEqual(await findEbayPrices("Michael Kors Rhinestone Shoulder Bag", (() => { throw new Error("called"); }) as any), []);
  assert.ok(!titleMatches("Michael Kors Rhinestone Shoulder Bag strap only", "Michael Kors Rhinestone Shoulder Bag"));
  process.env.EBAY_CLIENT_ID = "id";
  process.env.EBAY_CLIENT_SECRET = "s";
  resetEbayTokenForTests();
  try {
    const item = (title: string, value: string, url = "https://www.ebay.com/itm/1") => ({ title, price: { value, currency: "USD" }, itemWebUrl: url, condition: "Pre-owned" });
    const fake = (async (u: string) => new Response(JSON.stringify(String(u).includes("oauth2") ? { access_token: "t", expires_in: 7200 } : { itemSummaries: [
      item("Michael Kors Rhinestone Shoulder Bag Red", "120.00"), item("MICHAEL KORS rhinestone shoulder bag", "85.50"),
      item("Phone case", "5.00"), item("Michael Kors Rhinestone Shoulder Bag", "1.00", "https://evil.example/x"),
    ] }))) as any;
    const rows = await findEbayPrices("Michael Kors Rhinestone Shoulder Bag", fake);
    assert.deepEqual(rows.map((r) => [r.retailer, r.price, r.kind]), [["eBay (Pre-owned)", 85.5, "resale"], ["eBay (Pre-owned)", 120, "resale"]]);
    resetEbayTokenForTests();
    assert.deepEqual(await findEbayPrices("Bag", (async () => new Response("no", { status: 401 })) as any), []);
  } finally {
    delete process.env.EBAY_CLIENT_ID;
    delete process.env.EBAY_CLIENT_SECRET;
  }
});

test("web and iPhone share the same merge rules", () => {
  assert.equal(readFileSync("src/utils/findPrices.ts", "utf8"), readFileSync("mobile/src/lib/findPrices.ts", "utf8"));
});
