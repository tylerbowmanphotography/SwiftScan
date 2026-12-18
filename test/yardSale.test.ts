import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  addYardSaleItem,
  formatYardSaleCsv,
  formatYardSaleText,
  parseYardSaleItems,
  removeYardSaleItem,
  summarizeYardSale,
  updateYardAsking,
  updateYardFlip,
  updateYardQuantity,
  yardSaleItemFromScan,
  yardSaleScanGate,
  buildHaulCard,
  formatHaulCardText,
  MAX_YARD_ITEMS,
  MAX_YARD_QTY,
  type YardSaleItem,
} from '../src/utils/yardSale';
import { buildHaulCard as mobileHaulCard, formatHaulCardText as mobileHaulText } from '../mobile/src/lib/yardSale';
import type { ProductScanResult } from '../src/types';

function makeScan(partial: Partial<ProductScanResult> & { productName: string }): ProductScanResult {
  return {
    productName: partial.productName,
    brand: partial.brand || '',
    category: partial.category || 'General',
    msrp: partial.msrp,
    goodPrice: partial.goodPrice,
    greatDealPrice: partial.greatDealPrice,
    priceRating: partial.priceRating,
    priceAdvice: '',
    verdict: '',
    pros: [],
    cons: [],
    keySpecs: [],
    topReviews: [],
    summary: '',
    priceComparison: partial.priceComparison || [],
  };
}

test('yard sale fair price is only the scan good price, and unknown prices stay out of the total', () => {
  const lamp = yardSaleItemFromScan(
    makeScan({ productName: 'Ceramic Lamp', brand: 'IKEA', goodPrice: 12.5, msrp: 40 }),
    1000,
  );
  const mystery = yardSaleItemFromScan(
    makeScan({
      productName: 'Mystery Box',
      msrp: 80,
      greatDealPrice: 15,
      priceComparison: [{ retailer: 'Amazon', price: 22, inStock: true, url: 'https://www.amazon.com/dp/1' }],
    }),
    1001,
  );
  assert.ok(lamp);
  assert.equal(lamp?.fairPrice, 12.5);
  assert.equal(mystery?.fairPrice, undefined);
  assert.equal(yardSaleItemFromScan(makeScan({ productName: 'Freebie', goodPrice: 0 }))?.fairPrice, undefined);

  let list = addYardSaleItem([], lamp!);
  list = addYardSaleItem(list, mystery!);
  list = updateYardQuantity(list, lamp!.id, 2);
  list = updateYardAsking(list, lamp!.id, 10);

  const summary = summarizeYardSale(list);
  assert.equal(summary.itemCount, 3);
  assert.equal(summary.rowCount, 2);
  assert.equal(summary.fairTotal, 25);
  assert.equal(summary.askingTotal, 20);
  assert.equal(summary.unknownCount, 1);
  assert.equal(summary.pricedCount, 2);
  assert.equal(summary.items.find((row) => row.productName === 'Mystery Box')?.lineFair, null);

  const text = formatYardSaleText(list);
  assert.match(text, /Fair total: \$25\.00/);
  assert.match(text, /Mystery Box: fair unknown/);
  assert.doesNotMatch(text, /\$0\.00/);
  assert.doesNotMatch(text, /\$80/);
  assert.doesNotMatch(text, /\$22/);

  const csv = formatYardSaleCsv(list);
  assert.match(csv, /^Item,Buy Cost,Est\. Resale,Platform,Fees,Est\. Net Profit,ROI %,Notes,Link/m);
  assert.match(csv, /Ceramic Lamp x2,20\.00,25\.00,eBay,/);
  assert.match(csv, /Mystery Box,,,,,,,,https:\/\/www\.ebay\.com\/sch\/i\.html/);
  assert.doesNotMatch(csv, /Mystery Box,[^,\n]*0\.00/);
  assert.equal(summary.buyTotal, 20);
  assert.equal(summary.resaleTotal, 25);
  assert.equal(summary.netTotal, 1.08);
  assert.equal(summary.bestFlip?.productName, 'Ceramic Lamp');
  assert.equal(summary.bestFlip?.netProfit, 1.08);
});

test('scanning the same name increases quantity and never replaces a known fair price with unknown', () => {
  const first = yardSaleItemFromScan(makeScan({ productName: 'Widget X', goodPrice: 20 }), 1000)!;
  let list = addYardSaleItem([], first);
  list = updateYardAsking(list, first.id, 18);
  list = addYardSaleItem(list, yardSaleItemFromScan(makeScan({ productName: 'widget x ' }), 2000)!);
  assert.equal(list.length, 1);
  assert.equal(list[0].quantity, 2);
  assert.equal(list[0].fairPrice, 20);
  assert.equal(list[0].askingPrice, 18);
  assert.equal(list[0].addedAt, 2000);

  list = addYardSaleItem(list, yardSaleItemFromScan(makeScan({ productName: 'Widget X', goodPrice: 19 }), 3000)!);
  assert.equal(list[0].fairPrice, 19);
  assert.equal(list[0].quantity, 3);
  assert.equal(list[0].askingPrice, 18);
});

test('quantity, asking price, remove, and localStorage parse never invent prices', () => {
  const item = yardSaleItemFromScan(makeScan({ productName: 'Mug', goodPrice: 4 }), 1000)!;
  let list = addYardSaleItem([], item);
  list = updateYardQuantity(list, item.id, 0);
  assert.equal(list[0].quantity, 1);
  list = updateYardQuantity(list, item.id, 150);
  assert.equal(list[0].quantity, MAX_YARD_QTY);
  list = updateYardAsking(list, item.id, 0);
  assert.equal(list[0].askingPrice, undefined);
  list = updateYardAsking(list, item.id, 3.5);
  assert.equal(list[0].askingPrice, 3.5);
  list = updateYardAsking(list, item.id, undefined);
  assert.equal(list[0].askingPrice, undefined);

  const raw = JSON.stringify([
    { productName: 'Mug', fairPrice: '4.50', quantity: 2, askingPrice: 'nope', brand: 'Heath' },
    { productName: '   ', fairPrice: 9 },
    { fairPrice: 9 },
    { productName: '=cmd', fairPrice: 'about 12', quantity: '3' },
  ]);
  const parsed = parseYardSaleItems(raw);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].fairPrice, 4.5);
  assert.equal(parsed[0].quantity, 2);
  assert.equal(parsed[0].askingPrice, undefined);
  assert.equal(parsed[0].brand, 'Heath');
  assert.equal(parsed[1].fairPrice, undefined);
  assert.equal(parsed[1].quantity, 3);
  assert.equal(summarizeYardSale(parsed).fairTotal, 9);
  assert.match(formatYardSaleCsv(parsed), /'=cmd x3,/);

  assert.deepEqual(parseYardSaleItems('not json'), []);
  assert.deepEqual(parseYardSaleItems(null), []);
  assert.equal(removeYardSaleItem(parsed, parsed[0].id).length, 1);
});

test('the list stops at the cap and an empty list has no fake zero total', () => {
  let list: ReturnType<typeof addYardSaleItem> = [];
  for (let i = 0; i < MAX_YARD_ITEMS + 5; i++) {
    list = addYardSaleItem(list, yardSaleItemFromScan(makeScan({ productName: `Item ${i}`, goodPrice: 1 }), i)!);
  }
  assert.equal(list.length, MAX_YARD_ITEMS);
  assert.equal(list[0].productName, `Item ${MAX_YARD_ITEMS + 4}`);

  const empty = summarizeYardSale([]);
  assert.equal(empty.itemCount, 0);
  assert.equal(empty.fairTotal, null);
  assert.equal(empty.askingTotal, null);
  assert.equal(empty.buyTotal, null);
  assert.equal(empty.netTotal, null);
  assert.equal(empty.bestFlip, null);
  assert.equal(formatYardSaleText([]), 'SwiftScan yard sale\n0 items\nFair total: unknown\n');
});

test('thrift haul card matches the flip totals and the iPhone copy', () => {
  const items: YardSaleItem[] = [
    { id: 'a', productName: 'Jacket', fairPrice: 40, askingPrice: 8, quantity: 1, addedAt: 1 },
    { id: 'b', productName: 'Mugs', fairPrice: 12, askingPrice: 2, quantity: 3, addedAt: 2 },
    { id: 'c', productName: 'Lamp', fairPrice: 30, quantity: 1, addedAt: 3 },
  ];
  const card = buildHaulCard(items);
  const summary = summarizeYardSale(items);
  assert.equal(card.itemCount, 5);
  assert.equal(card.totalPaid, summary.buyTotal);
  assert.equal(card.resaleValue, summary.resaleTotal);
  assert.equal(card.netProfit, summary.netTotal);
  assert.equal(card.partial, true);
  assert.deepEqual(card.bestFlip, summary.bestFlip ? { name: summary.bestFlip.productName, profit: summary.bestFlip.netProfit } : null);
  const text = formatHaulCardText(card);
  assert.match(text, /Today's Thrift Haul/);
  assert.match(text, /Items scanned: 5/);
  assert.match(text, /Best flip: Jacket/);
  assert.match(text, /swiftscan\.store/);
  assert.equal(text, mobileHaulText(card));
  assert.deepEqual(mobileHaulCard(items), card);

  const blank = buildHaulCard([{ id: 'x', productName: 'Unknown', quantity: 2, addedAt: 1 }]);
  assert.equal(blank.totalPaid, null);
  assert.equal(blank.resaleValue, null);
  assert.equal(blank.netProfit, null);
  assert.equal(blank.bestFlip, null);
  assert.match(formatHaulCardText(blank), /add what you paid/);
});

test('flip fields survive a rescan and round-trip through local storage', () => {
  const first = yardSaleItemFromScan(makeScan({ productName: 'Denim Jacket', goodPrice: 40 }), 1000)!;
  let list = addYardSaleItem([], first);
  list = updateYardFlip(list, first.id, {
    buyCost: 12,
    resalePrice: 40,
    platform: 'poshmark',
    shipping: 8,
    customFeePct: null,
    notes: 'small stain',
  });
  list = addYardSaleItem(list, yardSaleItemFromScan(makeScan({ productName: 'denim jacket' }), 2000)!);
  assert.equal(list.length, 1);
  assert.equal(list[0].quantity, 2);
  assert.equal(list[0].buyCost, 12);
  assert.equal(list[0].platform, 'poshmark');
  assert.equal(list[0].shipping, 8);
  assert.equal(list[0].notes, 'small stain');
  assert.equal(list[0].fairPrice, 40);

  const parsed = parseYardSaleItems(JSON.stringify(list));
  assert.equal(parsed[0].buyCost, 12);
  assert.equal(parsed[0].platform, 'poshmark');
  assert.equal(parsed[0].notes, 'small stain');
  const summary = summarizeYardSale(parsed);
  assert.equal(summary.buyTotal, 24);
  assert.ok(summary.netTotal != null && summary.netTotal > 0);
});

test('free users can try yard sale until the same daily limit, and the module makes no model calls', () => {
  assert.equal(yardSaleScanGate(null), 'scan');
  assert.equal(yardSaleScanGate(undefined), 'scan');
  assert.equal(yardSaleScanGate({ isPro: true, exhausted: true }), 'scan');
  assert.equal(yardSaleScanGate({ isPro: false, exhausted: false }), 'scan');
  assert.equal(yardSaleScanGate({ isPro: false, exhausted: true }), 'upgrade');
  assert.equal(yardSaleScanGate({ exhausted: true }), 'upgrade');

  const src = readFileSync(new URL('../src/utils/yardSale.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /fetch\(|generateContent|gemini|\/api\//i);
});
