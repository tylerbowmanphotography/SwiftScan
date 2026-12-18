/** Price-match helper and potential-saving math. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { potentialSaving, priceMatchOffer, savingShareText } from "../src/utils/priceMatch";

test("web and iPhone copies stay identical", () => {
  const web = readFileSync("src/utils/priceMatch.ts", "utf8");
  const ios = readFileSync("mobile/src/lib/priceMatch.ts", "utf8");
  assert.equal(ios, web);
});

test("offers the lowest in-stock big-store price to stores that may match it", () => {
  const offer = priceMatchOffer([
    { retailer: "Best Buy", price: 349.99, inStock: true },
    { retailer: "Amazon.com", price: 299, inStock: true, url: "https://www.amazon.com/dp/B1" },
    { retailer: "eBay", price: 250, inStock: true },
    { retailer: "Walmart", price: 280, inStock: false },
    { retailer: "Target", inStock: true },
  ]);
  assert.ok(offer);
  assert.equal(offer.source, "Amazon");
  assert.equal(offer.price, 299);
  assert.equal(offer.url, "https://www.amazon.com/dp/B1");
  assert.deepEqual(offer.matchAt, [{ store: "Target" }, { store: "Best Buy", price: 349.99, saving: 50.99 }]);
});

test("no offer when the cheapest is already the matching store, the gap is tiny, or nothing is priced", () => {
  assert.equal(priceMatchOffer([{ retailer: "Target", price: 10 }, { retailer: "Amazon", price: 12 }]), null);
  assert.equal(priceMatchOffer([{ retailer: "Amazon", price: 100 }, { retailer: "Best Buy", price: 100.5 }]), null);
  assert.equal(priceMatchOffer([{ retailer: "Amazon" }, { retailer: "Target" }]), null);
  assert.equal(priceMatchOffer(null), null);
});

test("potential saving needs $5 and 5% between real prices or the MSRP", () => {
  assert.deepEqual(potentialSaving({ msrp: 400, priceComparison: [{ retailer: "A", price: 300 }, { retailer: "B", price: 350 }] }), { amount: 100, pct: 25, low: 300, from: 400 });
  assert.deepEqual(potentialSaving({ priceComparison: [{ retailer: "A", price: 90 }, { retailer: "B", price: 100 }] }), { amount: 10, pct: 10, low: 90, from: 100 });
  assert.equal(potentialSaving({ priceComparison: [{ retailer: "A", price: 97 }, { retailer: "B", price: 100 }] }), null);
  assert.equal(potentialSaving({ msrp: 20, priceComparison: [{ retailer: "A", price: 16 }] }), null);
  assert.equal(potentialSaving({ msrp: 500, priceComparison: [] }), null);
  const text = savingShareText("Lamp", { amount: 10, low: 90 }, (n) => `$${n.toFixed(2)}`);
  assert.match(text, /about \$90\.00, about \$10\.00 less than elsewhere \(estimate\)/);
});
