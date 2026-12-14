import test from "node:test";
import assert from "node:assert/strict";
import { resolveDark } from "../src/utils/theme";
import { formatUsd } from "../src/utils/money";
import { orderPriceTiers, readPrice } from "../src/utils/prices";
import { annualSavingsPct, formatProPrice, upgradeHeadline } from "../src/utils/proOffer";
import { toPublicError } from "../src/utils/publicError";
import { searchQueryForPreset } from "../src/utils/searchQuery";
import { normalizeProductScanResult } from "../server/normalizeScan";
import { countsAsBillableScan } from "../server/scanCount";
import { normalizeScannedCode } from "../mobile/src/lib/barcode";

const ident = { method: "search" as const, verified: false };

test("theme follows an explicit choice, otherwise the OS", () => {
  assert.equal(resolveDark("dark", false), true);
  assert.equal(resolveDark("light", true), false);
  assert.equal(resolveDark(null, true), true);
  assert.equal(resolveDark(null, false), false);
  assert.equal(resolveDark("system", true), true);
});

test("upgrade headline is the limit line only at zero scans", () => {
  assert.equal(upgradeHeadline(0), "You've hit today's free scan limit");
  assert.match(upgradeHeadline(5), /Unlimited scans/);
  assert.doesNotMatch(upgradeHeadline(5), /free scan limit/);
  assert.doesNotMatch(upgradeHeadline(null), /free scan limit/);
  assert.doesNotMatch(upgradeHeadline(undefined), /free scan limit/);
});

test("pro price label comes from the amount passed in", () => {
  assert.equal(formatProPrice({ amount: 4.99, currency: "usd", interval: "month" })?.label, "$4.99/month");
  assert.equal(formatProPrice(null), null);
  assert.equal(formatProPrice({ amount: 0, interval: "month" }), null);
});

test("annualSavingsPct computes savings only from comparable positive month and year prices", () => {
  assert.equal(
    annualSavingsPct({ amount: 4.99, currency: "usd", interval: "month" }, { amount: 29.99, currency: "usd", interval: "year" }),
    50,
  );
  assert.equal(
    annualSavingsPct({ amount: 4.99, currency: "usd", interval: "month" }, { amount: 29.99, currency: "eur", interval: "year" }),
    null,
  );
  assert.equal(
    annualSavingsPct({ amount: 4.99, currency: "usd", interval: "month" }, { amount: 59.88, currency: "usd", interval: "year" }),
    null,
  );
  assert.equal(
    annualSavingsPct({ amount: 4.99, currency: "usd", interval: "week" }, { amount: 29.99, currency: "usd", interval: "year" }),
    null,
  );
  assert.equal(annualSavingsPct(null, { amount: 29.99, currency: "usd", interval: "year" }), null);
});

test("normalizeProductScanResult does not invent prices", () => {
  const empty = normalizeProductScanResult({}, "Widget", ident);
  assert.equal(empty.msrp, undefined);
  assert.equal(empty.goodPrice, undefined);
  assert.equal(empty.greatDealPrice, undefined);
  assert.equal(empty.historicalPriceRange, undefined);
  assert.equal(JSON.stringify(empty).includes("29.99"), false);
  for (const row of empty.priceComparison) assert.equal(row.price, undefined);

  const kept = normalizeProductScanResult({ msrp: 400, goodPrice: 379.99, greatDealPrice: 349.5 }, "Headphones", ident);
  assert.equal(kept.msrp, 400);
  assert.equal(kept.goodPrice, 379.99);
  assert.equal(kept.greatDealPrice, 349.5);
});

test("price tiers stay ordered and cents are preserved", () => {
  const swapped = orderPriceTiers(100, 40, 80);
  assert.equal(swapped.msrp, 100);
  assert.equal(swapped.goodPrice, 80);
  assert.equal(swapped.greatDealPrice, 40);
  assert.ok((swapped.goodPrice as number) >= (swapped.greatDealPrice as number));
  assert.equal(readPrice(379.99), 379.99);
  assert.equal(formatUsd(379.99), "$379.99");
  assert.equal(formatUsd(379.99).includes("380"), false);
  const partial = orderPriceTiers(null, null, null);
  assert.deepEqual(partial, { msrp: null, goodPrice: null, greatDealPrice: null });
});

test("a scan counts only for a real priced product", () => {
  assert.equal(countsAsBillableScan({ success: true, found: true, data: { productName: "Widget", goodPrice: 12 } }), true);
  assert.equal(countsAsBillableScan({ success: true, found: false, barcode: "012345678905" }), false);
  assert.equal(countsAsBillableScan({ success: true, found: true, data: { productName: "No Price" } }), false);
  assert.equal(countsAsBillableScan({ success: true }), false);
  assert.equal(countsAsBillableScan({ success: false, error: "nope" }), false);
});

test("sample search does not repeat a brand already in the name", () => {
  assert.equal(searchQueryForPreset("Sony", "Sony WH-1000XM5 Wireless Headphones"), "Sony WH-1000XM5 Wireless Headphones");
  assert.equal(searchQueryForPreset("Acme", "Widget"), "Acme Widget");
});

test("user-facing errors do not include env var names", () => {
  const shown = toPublicError("The scanning service is not configured: no Gemini API key is set on the server (GEMINI_API_KEY).");
  assert.equal(shown.includes("GEMINI_API_KEY"), false);
  assert.match(shown, /not configured/);
});

test("ISBN-10 trailing X is kept and other junk is not a barcode", () => {
  assert.equal(normalizeScannedCode("0-8044-2957-X"), "080442957X");
  assert.equal(normalizeScannedCode("012345678905"), "012345678905");
  assert.equal(normalizeScannedCode("Sony WH-1000XM5"), null);
});
