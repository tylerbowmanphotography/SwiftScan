import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../server/db';
import { recordObservedPrices } from '../server/observedPrices';
import {
  appendObservations,
  currentDealPrice,
  dealMeter,
  normalizeUpc,
  observationKey,
  observedPricesFromScan,
  summarizeObservations,
} from '../src/utils/priceStats';
import { clampRoiPercent, maxOffer, maxOfferForMarketplace } from '../src/utils/haggle';
import { clampTargetRoi, quoteFlip } from '../src/utils/reseller';
import {
  addFlip,
  formatFlipsCsv,
  FREE_ACTIVE_FLIP_LIMIT,
  markFlipSold,
  parseFlips,
  summarizeFlips,
} from '../src/utils/flips';
import {
  enqueueScan,
  flushOfflineQueue,
  isNetworkLoss,
  parseQueue,
  prepareQueuedScan,
  removeQueuedScan,
} from '../src/utils/offlineQueue';
import { compareInputFromScan, compareInputFromYard, flipCompareRows } from '../src/utils/flipCompare';

test('price history records real scan prices and stays quiet without a store', async () => {
  assert.equal(normalizeUpc('0036000291452'), '036000291452');
  assert.equal(normalizeUpc('036000291452'), '036000291452');
  assert.equal(observationKey('0036000291452', 'Other name'), observationKey('036000291452', 'Ignored'));
  assert.equal(observationKey('nope', 'Sony Headphones'), 'n:sony headphones');
  assert.equal(observationKey('', 'ab'), null);

  const stores = observedPricesFromScan({
    priceComparison: [
      { price: 18 },
      { price: 18 },
      { price: 22.5 },
      { price: 0 },
    ],
    goodPrice: 40,
  });
  assert.deepEqual(stores, [18, 22.5]);
  assert.equal(observedPricesFromScan({ goodPrice: 19.99 }).join(','), '19.99');
  assert.deepEqual(observedPricesFromScan({ goodPrice: 0, priceComparison: [] }), []);
  assert.equal(currentDealPrice({ priceComparison: [{ price: 22.5 }, { price: 18 }], goodPrice: 40 }), 18);

  assert.equal(await recordObservedPrices(null, 'u:12345678905', { goodPrice: 10 }), null);
  const store = new MemoryStore();
  const t0 = Date.UTC(2026, 5, 1, 12);
  assert.equal(await recordObservedPrices(store, null, { goodPrice: 10 }, t0), null);
  assert.equal(await recordObservedPrices(store, 'u:12345678905', { goodPrice: 20 }, t0), null);
  const again = await recordObservedPrices(store, 'u:12345678905', { goodPrice: 20 }, t0 + 60_000);
  assert.equal(again, null);

  const stats = await recordObservedPrices(
    store,
    'u:12345678905',
    { priceComparison: [{ price: 10 }, { price: 30 }] },
    t0 + 13 * 3600_000,
  );
  assert.ok(stats);
  assert.equal(stats!.count, 3);
  assert.equal(stats!.min, 10);
  assert.equal(stats!.max, 30);
  assert.equal(stats!.avg, 20);
  assert.equal(stats!.days, 1);
  assert.equal(await recordObservedPrices(store, 'u:999', { goodPrice: 8 }, t0), null);

  const points = appendObservations(
    [
      { t: t0, price: 10 },
      { t: t0 + 40 * 86400_000, price: 30 },
    ],
    [],
  );
  const span = summarizeObservations(points);
  assert.equal(span?.days, 40);
  assert.equal(summarizeObservations([{ t: t0, price: 10 }]), null);

  const low = dealMeter(10, stats!);
  assert.equal(low?.label, 'Lowest seen in 1 day');
  assert.equal(low?.position, 0);
  const below = dealMeter(16.4, { min: 10, avg: 20, max: 30, count: 4, days: 30 });
  assert.equal(below?.label, '18% below average');
  const above = dealMeter(22.4, { min: 10, avg: 20, max: 30, count: 4, days: 30 });
  assert.equal(above?.label, '12% above average');
  assert.equal(dealMeter(30, { min: 10, avg: 20, max: 30, count: 2, days: 30 })?.label, 'Highest seen in 30 days');
  assert.equal(dealMeter(20, { min: 10, avg: 20, max: 30, count: 2, days: 30 })?.label, 'About average');
  assert.equal(dealMeter(null, stats!), null);
  assert.equal(dealMeter(12, { min: 10, avg: 12, max: 14, count: 1, days: 1 }), null);
});

test('my flips ledger, free cap, profit, and CSV export', () => {
  const now = new Date(2026, 11, 18, 12).getTime();
  let list = [] as ReturnType<typeof parseFlips>;
  for (let i = 0; i < FREE_ACTIVE_FLIP_LIMIT; i++) {
    const added = addFlip(list, { productName: `Item ${i}`, buyPrice: 10, boughtAt: now }, false, now + i);
    assert.equal(added.ok, true);
    if (added.ok) list = added.flips;
  }
  const blocked = addFlip(list, { productName: 'One more', buyPrice: 5 }, false, now);
  assert.deepEqual(blocked, { ok: false, reason: 'limit' });
  const invalid = addFlip(list, { productName: ' ', buyPrice: 0 }, true, now);
  assert.deepEqual(invalid, { ok: false, reason: 'invalid' });
  const pro = addFlip(list, { productName: 'Pro lamp', buyPrice: 15, source: 'Goodwill' }, true, now);
  assert.equal(pro.ok, true);

  const soldAt = new Date(2026, 11, 4, 12).getTime();
  const older = new Date(2026, 10, 4, 12).getTime();
  const first = list[0];
  list = markFlipSold(list, first.id, { salePrice: 0 }, soldAt);
  assert.equal(list[0].status, 'active');
  list = markFlipSold(list, first.id, { salePrice: 22, marketplace: 'eBay', fees: 3, shipping: 2, soldAt }, soldAt);
  const second = list.find((flip) => flip.status === 'active' && flip.productName === 'Item 1');
  assert.ok(second);
  list = markFlipSold(list, second!.id, { salePrice: 10, fees: 0, shipping: 0, soldAt: older }, older);

  const summary = summarizeFlips(list, now);
  assert.equal(summary.soldCount, 2);
  assert.equal(summary.activeCount, 8);
  assert.equal(summary.activeValue, 80);
  assert.equal(summary.monthNet, 7);
  assert.equal(summary.overallRoi, 35);

  const opened = addFlip([], { productName: 'Mug', buyPrice: 4, boughtAt: now }, false, now);
  assert.equal(opened.ok, true);
  if (!opened.ok) return;
  const afterSale = markFlipSold(opened.flips, opened.flips[0].id, { salePrice: 9, soldAt }, soldAt);
  assert.equal(addFlip(afterSale, { productName: 'Next', buyPrice: 3 }, false, now).ok, true);

  const csv = formatFlipsCsv(list);
  assert.match(csv.split('\n')[0], /^Product,Status,Buy price/);
  assert.match(csv, /Item 9,sold,10\.00/);
  assert.match(csv, /,eBay,3\.00,2\.00,/);
  assert.match(csv, /,7\.00,70\.0/);
  const quoted = formatFlipsCsv([
    {
      id: 'a',
      productName: 'Lamp, "brass"',
      buyPrice: 8,
      boughtAt: now,
      status: 'active',
    },
  ]);
  assert.match(quoted, /"Lamp, ""brass"""/);

  const parsed = parseFlips(JSON.stringify(list));
  assert.equal(parsed.length, list.length);
  assert.equal(parseFlips('not json').length, 0);
  assert.equal(parseFlips(JSON.stringify([{ productName: 'x', buyPrice: 1, status: 'nope' }])).length, 0);
});

test('offline queue keeps scans that failed on the network and flushes when it returns', async () => {
  assert.equal(isNetworkLoss({ online: false, status: 200 }), true);
  assert.equal(isNetworkLoss({ status: 0, error: new Error('Network error. Check your connection and try again.') }), true);
  assert.equal(isNetworkLoss({ status: 0, error: 'That took too long. Check your connection and try again.' }), false);
  assert.equal(isNetworkLoss({ status: 502, error: 'Bad gateway' }), false);
  assert.equal(isNetworkLoss({ error: new TypeError('Failed to fetch') }), true);

  assert.equal(prepareQueuedScan({}), null);
  const photo = prepareQueuedScan({ imageBase64: 'a'.repeat(100), imageBase64Hi: 'huge', textQuery: 'Blue lamp' });
  assert.equal(photo?.kind, 'photo');
  assert.equal(photo && 'imageBase64Hi' in photo.body, false);
  assert.equal(prepareQueuedScan({ imageBase64: 'a'.repeat(1_500_001) }), null);

  let queue = enqueueScan([], { barcode: '012345678905' }, 1000);
  assert.ok(queue);
  queue = enqueueScan(queue!, { textQuery: 'desk lamp' }, 2000);
  assert.equal(queue!.length, 2);
  assert.equal(queue![0].kind, 'text');
  const kept = removeQueuedScan(queue!, queue![0].id);
  assert.equal(kept.length, 1);
  assert.equal(parseQueue(JSON.stringify(queue)).length, 2);
  assert.equal(parseQueue('{').length, 0);

  const calls: string[] = [];
  const flushed = await flushOfflineQueue(queue!, async (body) => {
    calls.push(String(body.barcode || body.textQuery));
    if (body.barcode) return { type: 'stop' };
    return { type: 'found', data: { productName: 'desk lamp' } };
  });
  assert.deepEqual(calls, ['012345678905']);
  assert.equal(flushed.found.length, 0);
  assert.equal(flushed.remaining.length, 2);

  const done = await flushOfflineQueue(queue!, async (body) => {
    if (body.textQuery) return { type: 'found', data: { productName: 'desk lamp' } };
    return { type: 'done' };
  });
  assert.equal(done.remaining.length, 0);
  assert.equal(done.found.length, 1);
  assert.equal(done.found[0].kind, 'text');

  const limited = await flushOfflineQueue(queue!, async () => ({ type: 'limit' }));
  assert.equal(limited.remaining.length, 2);
});

test('haggle slider max offer uses marketplace fees and shipping', () => {
  assert.equal(clampRoiPercent(5), 10);
  assert.equal(clampRoiPercent(240), 200);
  assert.equal(clampRoiPercent(Number.NaN), 50);
  assert.equal(maxOfferForMarketplace(100, 'ebay', 5, 50), 54.3);
  assert.equal(maxOffer({ salePrice: 100, feeRate: 0, flatFee: 0, shipping: 0, targetRoi: 1 }), 50);
  assert.equal(maxOffer({ salePrice: 5, feeRate: 0.13, flatFee: 0, shipping: 10, targetRoi: 0.5 }), null);
  assert.equal(maxOffer({ salePrice: 40, feeRate: 1, flatFee: 0, shipping: 0, targetRoi: 0.3 }), null);
  assert.equal(maxOfferForMarketplace(80, 'local', 0, 30), 61.54);
});

test('side-by-side compare scores two or three items and leaves gaps empty', () => {
  const lamp = compareInputFromScan('a', {
    productName: 'Brass lamp',
    brand: 'IKEA',
    msrp: 40,
    goodPrice: 50,
    observedPrices: { avg: 36, count: 2 },
    priceComparison: [
      { retailer: 'Walmart', price: 28 },
      { retailer: 'Target', price: 32 },
    ],
  }, 20);
  assert.equal(lamp.retail, 40);
  assert.equal(lamp.average, 36);
  assert.deepEqual(lamp.cheapest, { retailer: 'Walmart', price: 28 });

  const noHistory = compareInputFromScan('b', { productName: 'Vase', msrp: 15, goodPrice: 18, observedPrices: { avg: 9, count: 1 } }, null);
  assert.equal(noHistory.average, null);
  assert.equal(noHistory.cost, null);

  const rows = flipCompareRows([
    lamp,
    { ...noHistory, cost: 30, resale: 50 },
    compareInputFromYard({ id: 'c', productName: 'Chair', fairPrice: 50, askingPrice: 40 }),
    compareInputFromScan('d', { productName: 'Ignored fourth', goodPrice: 10 }, 1),
  ]);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].net, 23.08);
  assert.equal(rows[0].roi, 115.4);
  assert.equal(rows[0].verdict, 'Buy');
  assert.equal(rows[1].verdict, 'Negotiate');
  assert.equal(rows[1].roi, 43.6);
  assert.equal(rows[2].verdict, 'Pass');
  assert.equal(rows[2].roi, 7.7);
  assert.equal(flipCompareRows([lamp]).length, 0);

  const unknown = flipCompareRows([lamp, noHistory]);
  assert.equal(unknown[1].verdict, null);
  assert.equal(unknown[1].net, null);
  assert.equal(unknown[1].retail, 15);
});

test('max offer follows the selected return and leaves the 50% default alone', () => {
  assert.equal(clampTargetRoi(5), 10);
  assert.equal(clampTargetRoi(240), 200);
  assert.equal(clampTargetRoi('nope'), 50);
  const atFifty = quoteFlip({ resale: 30, platform: 'ebay' });
  const atThirty = quoteFlip({ resale: 30, platform: 'ebay', targetRoiPct: 30 });
  const atHundred = quoteFlip({ resale: 30, platform: 'ebay', targetRoiPct: 100 });
  assert.equal(atFifty.maxBuy, 17.14);
  assert.ok(atThirty.maxBuy != null && atHundred.maxBuy != null && atThirty.maxBuy > atFifty.maxBuy! && atFifty.maxBuy! > atHundred.maxBuy);
});
