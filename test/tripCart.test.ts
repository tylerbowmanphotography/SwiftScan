import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  itemVerdict,
  parseTripItems,
  removeTripItem,
  summarizeTrip,
  tripItemFromScan,
  updateTripShelf,
  upsertTripItem,
} from '../src/utils/tripCart';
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

test('tripCart computes verdicts and comparable savings accurately without inventing missing prices', () => {
  const itemA = tripItemFromScan(
    makeScan({
      productName: 'Paper Towels 12-Pack',
      goodPrice: 22.0,
      priceComparison: [{ retailer: 'Amazon', price: 19.5, url: 'https://www.amazon.com/dp/1', inStock: true }],
    }),
    25.0,
    1000,
  );
  const itemB = tripItemFromScan(
    makeScan({
      productName: 'Dish Soap 24 oz',
      goodPrice: 4.5,
      priceComparison: [{ retailer: 'Target', price: 4.99, url: 'https://www.target.com/p/2', inStock: true }],
    }),
    3.5,
    1001,
  );
  const itemC = tripItemFromScan(makeScan({ productName: 'Unpriced Gadget' }), 15.0, 1002);

  assert.equal(itemVerdict(itemA), 'order_online');
  assert.equal(itemVerdict(itemB), 'buy_here');
  assert.equal(itemVerdict(itemC), 'no_online_price');

  const summary = summarizeTrip([itemA, itemB, itemC]);
  assert.equal(summary.itemCount, 3);
  assert.equal(summary.shelfTotal, 43.5);
  assert.equal(summary.onlineTotal, 24.49);
  // Item C has no online price, so comparable sums exclude it ($28.50 shelf vs $24.49 online = +$4.01 online savings).
  assert.equal(summary.comparableShelfTotal, 28.5);
  assert.equal(summary.comparableOnlineTotal, 24.49);
  assert.equal(summary.onlineSavings, 4.01);
});

test('upsertTripItem preserves shelf price on duplicate add and update/remove/parse behave cleanly', () => {
  const base = tripItemFromScan(makeScan({ productName: 'Widget X', goodPrice: 20 }), 24, 1000);
  let list = upsertTripItem([], base);
  list = upsertTripItem(list, tripItemFromScan(makeScan({ productName: 'widget x ', goodPrice: 18 }), undefined, 2000));
  assert.equal(list.length, 1);
  assert.equal(list[0].shelfPrice, 24);
  assert.equal(list[0].onlinePrice, 18);

  list = updateTripShelf(list, list[0].id, 16);
  assert.equal(list[0].shelfPrice, 16);
  assert.equal(itemVerdict(list[0]), 'buy_here');

  const reparsed = parseTripItems(JSON.stringify(list));
  assert.equal(reparsed.length, 1);
  assert.equal(reparsed[0].shelfPrice, 16);

  assert.deepEqual(parseTripItems('not json'), []);
  assert.equal(removeTripItem(list, list[0].id).length, 0);
});
