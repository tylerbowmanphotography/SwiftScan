import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkSale, saleInputFromScan } from "../src/utils/saleCheck";

const base = { msrp: 100, goodPrice: 80, greatDealPrice: 65, averagePrice: 90, highestPrice: 110 };

test("great price at or below the great-deal price", () => {
  const r = checkSale({ ...base, tagPrice: 60 });
  assert.equal(r?.verdict, "GREAT");
});
test("good price at or below fair price", () => {
  assert.equal(checkSale({ ...base, tagPrice: 78 })?.verdict, "GOOD");
});
test("about normal near the typical price", () => {
  assert.equal(checkSale({ ...base, tagPrice: 92 })?.verdict, "FAIR");
});
test("higher than usual when well above typical", () => {
  assert.equal(checkSale({ ...base, tagPrice: 130 })?.verdict, "HIGH");
});
test("inflated was price on a mediocre deal", () => {
  const r = checkSale({ ...base, tagPrice: 95, wasPrice: 200 });
  assert.equal(r?.verdict, "INFLATED");
  assert.equal(r?.claimedPct, 53);
  assert.equal(r?.wasLooksInflated, true);
});
test("inflated was price does not downgrade a genuinely good price", () => {
  const r = checkSale({ ...base, tagPrice: 70, wasPrice: 200 });
  assert.equal(r?.verdict, "GOOD");
  assert.equal(r?.wasLooksInflated, true);
  assert.match(r!.detail, /looks high/);
});
test("a sensible was price is not flagged", () => {
  assert.equal(checkSale({ ...base, tagPrice: 95, wasPrice: 110 })?.wasLooksInflated, false);
});
test("bad input returns null", () => {
  assert.equal(checkSale({ ...base, tagPrice: 0 }), null);
  assert.equal(checkSale({ ...base, tagPrice: NaN }), null);
});

test("no known price: says it can't tell instead of calling it too high", () => {
  assert.equal(checkSale({ tagPrice: 50 })?.verdict, "UNKNOWN");
  const r = checkSale({ tagPrice: 50, similarPrices: [129, 60] });
  assert.equal(r?.verdict, "UNKNOWN");
  assert.match(r!.detail, /Similar items we found run \$60\.00 to \$129/);
});
test("with only a typical price, how far below it decides", () => {
  assert.equal(checkSale({ msrp: 100, tagPrice: 70 })?.verdict, "GREAT");
  assert.equal(checkSale({ msrp: 100, tagPrice: 88 })?.verdict, "GOOD");
  assert.equal(checkSale({ msrp: 100, tagPrice: 98 })?.verdict, "FAIR");
  assert.equal(checkSale({ msrp: 100, tagPrice: 120 })?.verdict, "HIGH");
});
test("found prices feed the check, and resale is labeled", () => {
  const scan = { msrp: 300, goodPrice: 250, priceSearch: "found", priceComparison: [{ price: 250, dealTag: "Resale" }, { price: 350, dealTag: "Resale" }] };
  const r = checkSale({ ...saleInputFromScan(scan), tagPrice: 200 });
  assert.equal(r?.verdict, "GREAT");
  assert.match(r!.detail, /resale asking prices/);
  assert.doesNotMatch(checkSale({ ...saleInputFromScan({ msrp: 100 }), tagPrice: 90 })!.detail, /resale/);
});
test("web and iPhone share the same check", () => {
  assert.equal(readFileSync("src/utils/saleCheck.ts", "utf8"), readFileSync("mobile/src/lib/saleCheck.ts", "utf8"));
});
test("eas.json already holds what the release step writes, so updates match the App Store build", () => {
  // eas.json is part of the runtime fingerprint. A build and an update must see identical bytes.
  const raw = readFileSync("mobile/eas.json", "utf8");
  const cfg = JSON.parse(raw);
  assert.equal(cfg.submit.production.ios.ascAppId, "6823987573");
  assert.equal(raw, JSON.stringify(cfg, null, 2));
});
