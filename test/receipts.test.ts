import test from "node:test";
import assert from "node:assert/strict";
import {
  FREE_RECEIPT_LIMIT,
  addDays,
  addMonths,
  daysRemaining,
  deadlineItems,
  draftFromSeed,
  filterDeadlines,
  fitReceiptsForStorage,
  icsForDeadline,
  parseReceipts,
  prefillFromReceiptScan,
  priceAdjustment,
  priceDropSavings,
  priceDropWatch,
  readReceiptDate,
  receiptsToCsv,
  recordCheckedPrice,
  recordedPriceFromScan,
  reminderYmd,
  removeReceipt,
  returnDeadline,
  upsertReceipt,
  warrantyDeadline,
  type Receipt,
  type ReceiptDraft,
} from "../src/utils/receipts";

const noon = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12).getTime();

function draft(patch: Partial<ReceiptDraft> = {}): ReceiptDraft {
  return {
    storeName: "Target",
    itemTitle: "Towels",
    purchaseDate: "2026-12-01",
    purchasePrice: 100,
    returnPreset: "target",
    warrantyPreset: "none",
    ...patch,
  };
}

function saved(patch: Partial<ReceiptDraft> = {}, opts: { isPro?: boolean; now?: number; id?: string } = {}): Receipt {
  const res = upsertReceipt([], draft(patch), { isPro: opts.isPro ?? true, now: opts.now ?? noon(2026, 12, 1), id: opts.id });
  assert.equal(res.error, undefined);
  return res.receipts[0];
}

test("return and warranty deadlines use calendar days and clamp month ends", () => {
  const bought = saved();
  assert.equal(returnDeadline(bought), "2027-03-01"); // Target 90 days from Dec 1
  assert.equal(daysRemaining("2027-03-01", noon(2026, 12, 1)), 90);
  assert.equal(daysRemaining("2026-12-01", noon(2026, 12, 1)), 0);
  assert.ok((daysRemaining("2026-11-30", noon(2026, 12, 1)) ?? 0) < 0);

  assert.equal(returnDeadline(saved({ returnPreset: "amazon" })), "2026-12-31");
  assert.equal(returnDeadline(saved({ returnPreset: "walmart" })), "2027-03-01");
  assert.equal(returnDeadline(saved({ returnPreset: "bestbuy" })), "2026-12-16");
  assert.equal(returnDeadline(saved({ returnPreset: "costco-electronics" })), "2027-03-01");
  assert.equal(returnDeadline(saved({ returnPreset: "homedepot" })), "2027-03-01");
  assert.equal(returnDeadline(saved({ returnPreset: "apple" })), "2026-12-15");
  assert.equal(returnDeadline(saved({ storeName: "Corner shop", returnPreset: "custom", returnDays: 10 })), "2026-12-11");
  assert.equal(addDays("2026-02-31", 1), null);

  assert.equal(warrantyDeadline(saved({ warrantyPreset: "none" })), null);
  assert.equal(warrantyDeadline(saved({ warrantyPreset: "90d" })), addDays("2026-12-01", 90));
  assert.equal(warrantyDeadline(saved({ warrantyPreset: "1y" })), "2027-12-01");
  assert.equal(warrantyDeadline(saved({ warrantyPreset: "2y" })), "2028-12-01");
  assert.equal(warrantyDeadline(saved({ warrantyPreset: "3y" })), "2029-12-01");
  assert.equal(warrantyDeadline(saved({ warrantyPreset: "custom", warrantyMonths: 18 })), "2028-06-01");
  assert.equal(warrantyDeadline(saved({ warrantyPreset: "custom", warrantyEndDate: "2028-06-15", warrantyMonths: 1 })), "2028-06-15");
  assert.equal(addMonths("2024-02-29", 12), "2025-02-28");
  assert.equal(addMonths("2026-01-31", 1), "2026-02-28");
  assert.equal(reminderYmd("2026-12-31"), "2026-12-28");
});

test("deadline filters keep open windows and expiring soon is 7 days", () => {
  const now = noon(2026, 12, 10);
  const soon = saved({ itemTitle: "Soon", returnPreset: "bestbuy", warrantyPreset: "90d" }); // return Dec 16 (6 days), warranty later
  const later = saved({ itemTitle: "Later", storeName: "Amazon", returnPreset: "amazon", warrantyPreset: "1y" });
  const closed = saved({ itemTitle: "Closed", storeName: "Apple", returnPreset: "apple", purchaseDate: "2026-11-01" });
  const items = deadlineItems([soon, later, closed], now);
  const soonOnly = filterDeadlines(items, "soon");
  assert.ok(soonOnly.some((d) => d.itemTitle === "Soon" && d.kind === "return"));
  assert.equal(soonOnly.some((d) => d.itemTitle === "Later"), false);
  assert.equal(soonOnly.some((d) => d.daysLeft < 0), false);
  assert.ok(filterDeadlines(items, "returns").every((d) => d.kind === "return" && d.daysLeft >= 0));
  assert.ok(filterDeadlines(items, "warranties").every((d) => d.kind === "warranty" && d.daysLeft >= 0));
  assert.equal(filterDeadlines(items, "all").some((d) => d.itemTitle === "Closed"), false);
  assert.ok(filterDeadlines(items, "all").some((d) => d.itemTitle === "Later" && d.kind === "warranty"));
});

test("ics export is a valid all-day event and escapes text", () => {
  const ics = icsForDeadline(
    { receiptId: "r_abc", kind: "return", itemTitle: "Mixer, red; 5qt", storeName: "Target", dateYmd: "2026-12-31", purchasePrice: 99.5 },
    noon(2026, 12, 1),
  );
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /DTSTART;VALUE=DATE:20261231\r\n/);
  assert.match(ics, /DTEND;VALUE=DATE:20270101\r\n/);
  assert.match(ics, /SUMMARY:Return deadline: Mixer\\, red\\; 5qt at Target/);
  assert.match(ics, /END:VCALENDAR\r\n$/);
  const warranty = icsForDeadline(
    { receiptId: "r_abc", kind: "warranty", itemTitle: "Mixer", storeName: "Target", dateYmd: "2027-12-01" },
    noon(2026, 12, 1),
  );
  assert.match(warranty, /SUMMARY:Warranty ends: Mixer \(Target\)/);
  assert.equal(icsForDeadline({ receiptId: "r", kind: "return", itemTitle: "X", storeName: "Y", dateYmd: "nope" }), "");
});

test("price-match eligibility uses the store window and never invents a drop", () => {
  const now = noon(2026, 12, 10);
  const target = saved({ latestPrice: 82, latestPriceSource: "history" });
  const hit = priceAdjustment(target, now);
  assert.equal(hit.eligible, true);
  assert.equal(hit.savings, 18);
  assert.equal(hit.deadlineYmd, "2026-12-15"); // 14-day Target price match, not the 90-day return
  assert.equal(hit.message, "Dropped $18 — eligible for price adjustment before Dec 15");

  const afterMatch = priceAdjustment(target, noon(2026, 12, 20));
  assert.equal(afterMatch.eligible, false);
  assert.equal(afterMatch.message, null);

  assert.equal(priceAdjustment(saved({ latestPrice: 100 }), now).message, null);
  assert.equal(priceAdjustment(saved({ latestPrice: 140 }), now).message, null);
  assert.equal(priceAdjustment(saved(), now).message, null);
  assert.equal(priceDropSavings(100, undefined), null);
  assert.equal(priceDropSavings(100, 0), null);

  const cents = priceAdjustment(saved({ purchasePrice: 49.99, latestPrice: 31.5 }), now);
  assert.equal(cents.savings, 18.49);
  assert.match(cents.message || "", /Dropped \$18\.49/);

  const walmart = priceAdjustment(
    saved({ storeName: "Walmart", returnPreset: "walmart", purchaseDate: "2026-12-01", latestPrice: 80 }),
    noon(2027, 1, 15),
  );
  assert.equal(walmart.eligible, true);
  assert.equal(walmart.kind, "return-rebuy");
  assert.equal(walmart.deadlineYmd, "2027-03-01");
  assert.match(walmart.message || "", /before Mar 1$/);

  const bestBuyClosed = priceAdjustment(
    saved({ storeName: "Best Buy", returnPreset: "bestbuy", latestPrice: 40 }),
    noon(2026, 12, 20),
  );
  assert.equal(bestBuyClosed.eligible, false);

  const local = priceAdjustment(
    saved({ storeName: "Corner shop", returnPreset: "custom", returnDays: 14, latestPrice: 70, purchaseDate: "2026-12-01" }),
    now,
  );
  assert.equal(local.eligible, true);
  assert.equal(local.deadlineYmd, "2026-12-15");
  assert.equal(local.kind, "return-rebuy");

  assert.equal(priceAdjustment(saved({ storeName: "Costco", latestPrice: 10, purchaseDate: "2026-12-01" }), now).deadlineYmd, "2026-12-31");
  assert.equal(priceAdjustment(saved({ storeName: "Home Depot", latestPrice: 10, purchaseDate: "2026-12-01" }), now).deadlineYmd, "2026-12-31");
  assert.equal(priceAdjustment(saved({ storeName: "Amazon", returnPreset: "amazon", latestPrice: 10 }), now).kind, "return-rebuy");
});

test("receipt ledger enforces the free cap, ignores junk, and exports CSV", () => {
  let list: Receipt[] = [];
  for (let i = 0; i < FREE_RECEIPT_LIMIT; i++) {
    const res = upsertReceipt(list, draft({ itemTitle: `Item ${i}`, storeName: "Amazon", returnPreset: "amazon" }), { isPro: false, now: noon(2026, 12, 1) + i });
    assert.equal(res.error, undefined);
    list = res.receipts;
  }
  const blocked = upsertReceipt(list, draft({ itemTitle: "Sixth" }), { isPro: false });
  assert.equal(blocked.error, "free_limit");
  assert.equal(blocked.receipts.length, FREE_RECEIPT_LIMIT);
  const edited = upsertReceipt(list, draft({ itemTitle: "Renamed", storeName: "Amazon", returnPreset: "amazon" }), { isPro: false, id: list[0].id });
  assert.equal(edited.error, undefined);
  assert.equal(edited.receipts.length, FREE_RECEIPT_LIMIT);
  assert.equal(edited.receipts[0].itemTitle, "Renamed");

  const pro = upsertReceipt(list, draft({ itemTitle: "Sixth", storeName: "Amazon", returnPreset: "amazon" }), { isPro: true });
  assert.equal(pro.receipts.length, FREE_RECEIPT_LIMIT + 1);

  assert.equal(upsertReceipt([], draft({ itemTitle: "", purchasePrice: 5 }), { isPro: true }).error, "invalid");
  assert.equal(upsertReceipt([], draft({ purchasePrice: 0 }), { isPro: true }).error, "invalid");
  assert.equal(upsertReceipt([], draft({ purchaseDate: "2026-02-31" }), { isPro: true }).error, "invalid");
  assert.equal(removeReceipt(pro.receipts, pro.receipts[0].id).length, FREE_RECEIPT_LIMIT);

  assert.deepEqual(parseReceipts("nope"), []);
  assert.deepEqual(parseReceipts(JSON.stringify([{ id: "r_x", storeName: "A", itemTitle: "B", purchasePrice: 0 }])), []);
  const roundTrip = parseReceipts(JSON.stringify(pro.receipts));
  assert.equal(roundTrip.length, pro.receipts.length);

  const withDrop = saved({
    itemTitle: 'Mixer, "red"',
    notes: "line\n2",
    latestPrice: 82,
    lineItems: [{ title: "Mixer", price: 100 }],
  });
  const csv = receiptsToCsv([withDrop]);
  assert.match(csv, /^Store,Item,Purchase date,Purchase price,Return deadline,Warranty deadline,Latest price,Savings,Items,Notes\r\n/);
  assert.match(csv, /"Mixer, ""red"""/);
  assert.match(csv, /"line\n2"/);
  assert.match(csv, /,18\.00,/);
  const noDrop = receiptsToCsv([saved({ itemTitle: "Plain" })]);
  assert.match(noDrop, /Plain,2026-12-01,100\.00,/);
  assert.doesNotMatch(noDrop.split("\r\n")[1], /,18\.00,/);

  const unchanged = recordCheckedPrice([saved()], "missing", 10);
  assert.equal(unchanged[0].latestPrice, undefined);
  const one = saved();
  const checked = recordCheckedPrice([one], one.id, 0);
  assert.equal(checked[0].latestPrice, undefined);
  const next = recordCheckedPrice([one], one.id, 64.5, noon(2026, 12, 12));
  assert.equal(next[0].latestPrice, 64.5);
  assert.equal(next[0].latestPriceSource, "check");
});

test("storage fit drops photos before receipts, and scans do not invent prices", () => {
  const photo = "data:image/jpeg;base64," + "a".repeat(2000);
  const list = [1, 2, 3].map((i) => saved({ itemTitle: `P${i}`, photo, storeName: "Amazon", returnPreset: "amazon" }, { id: `r_photo${i}`, now: i }));
  const fitted = fitReceiptsForStorage(list, 1800);
  assert.ok(JSON.stringify(fitted).length <= 1800);
  assert.ok(fitted.length >= 1);
  assert.ok(fitted.every((r) => !r.photo));

  const pre = prefillFromReceiptScan({
    storeName: "Target",
    purchaseDate: "December 1, 2026",
    total: null,
    items: [
      { name: "Towels", price: 12 },
      { name: "Soap", price: 3 },
    ],
  });
  assert.equal(pre.purchaseDate, "2026-12-01");
  assert.equal(pre.purchasePrice, undefined);
  assert.equal(pre.itemTitle, "Towels + 1 more");
  assert.equal(readReceiptDate("tomorrow"), null);
  assert.equal(readReceiptDate("02/31/2026"), null);
  assert.equal(readReceiptDate("12/01/2026"), "2026-12-01");

  const one = prefillFromReceiptScan({ storeName: "Best Buy", purchaseDate: "2026-12-02", total: 199.99, items: [{ name: "TV", price: 180 }] });
  assert.equal(one.purchasePrice, 199.99);
  assert.equal(one.itemTitle, "TV");
  const seeded = draftFromSeed({ source: "scan", itemTitle: "Headphones", latestPrice: 80, storeName: "Target" }, noon(2026, 12, 3));
  assert.equal(seeded.returnPreset, "target");
  assert.equal(seeded.latestPrice, 80);
  assert.equal(seeded.purchasePrice, 0);

  assert.equal(recordedPriceFromScan(null), null);
  assert.equal(recordedPriceFromScan({ goodPrice: 0 }), null);
  assert.deepEqual(recordedPriceFromScan({ goodPrice: 40 }), { price: 40 });
  assert.deepEqual(
    recordedPriceFromScan({ goodPrice: 40, priceHistory: { points: [{ t: 1, price: 90 }, { t: 5, price: 70 }] } }),
    { price: 70, at: 5 },
  );
});

test("price-drop watch runs to the store's price-match window, needs a paid price, and ends when the window closes", () => {
  const target = saved({ storeName: "Target", purchaseDate: "2026-12-01" });
  assert.deepEqual(priceDropWatch(target, noon(2026, 12, 5)), { deadlineYmd: "2026-12-15" });
  assert.equal(priceDropWatch(target, noon(2026, 12, 20)), null);
  const other = saved({ storeName: "Corner Shop", returnPreset: "custom", returnDays: 30, purchaseDate: "2026-12-01" } as any);
  assert.equal(priceDropWatch(other, noon(2026, 12, 5))?.deadlineYmd, "2026-12-31");
  assert.equal(priceDropWatch({ ...target, purchasePrice: 0 }, noon(2026, 12, 5)), null);
});
