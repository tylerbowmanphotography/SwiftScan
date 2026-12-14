import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareProducts } from '../src/utils/compareItems';
import type { ProductScanResult } from '../src/types';

function makeProduct(partial: Partial<ProductScanResult> & { productName: string }): ProductScanResult {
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
    starRating: partial.starRating,
  };
}

test('compareProducts picks cheaper item and better unit price only when units match', () => {
  const small = makeProduct({
    productName: 'Tide Liquid Detergent 46 fl oz',
    goodPrice: 6.99,
    priceComparison: [{ retailer: 'Walmart', price: 6.97, url: 'https://www.walmart.com/ip/1', inStock: true }],
  });
  const big = makeProduct({
    productName: 'Tide Liquid Detergent 92 fl oz',
    goodPrice: 11.99,
    priceComparison: [{ retailer: 'Target', price: 11.99, url: 'https://www.target.com/p/2', inStock: true }],
  });

  const cmp = compareProducts(small, big);
  assert.equal(cmp.cheaperSide, 'a');
  assert.equal(cmp.betterUnitSide, 'b');
  assert.equal(cmp.a.unitName, 'fl oz');
  assert.equal(cmp.b.unitName, 'fl oz');
});

test('compareProducts converts lb vs oz for unit comparison and rejects cross-unit comparison', () => {
  const lb = makeProduct({ productName: 'Whole Bean Coffee 2 lb', goodPrice: 14.0 });
  const oz = makeProduct({ productName: 'Whole Bean Coffee 12 oz', goodPrice: 9.0 });
  const cmpSame = compareProducts(lb, oz);
  assert.equal(cmpSame.cheaperSide, 'b');
  assert.equal(cmpSame.betterUnitSide, 'a');

  const water = makeProduct({ productName: 'Spring Water 1 L', goodPrice: 1.5 });
  const cmpDiff = compareProducts(oz, water);
  assert.equal(cmpDiff.betterUnitSide, null);
});

test('compareProducts never invents missing prices or ungrounded ratings', () => {
  const unknown = makeProduct({
    productName: 'Mystery Gadget',
    starRating: { stars: 4.9, source: 'Nowhere', sourceUrl: '' },
  });
  const known = makeProduct({
    productName: 'USB-C Cable 2-Pack',
    priceComparison: [{ retailer: 'Amazon', price: 12.99, url: 'https://www.amazon.com/dp/1', inStock: true }],
    starRating: { stars: 4.7, count: 520, source: 'Amazon', sourceUrl: 'https://www.amazon.com/dp/1' },
  });

  const cmp = compareProducts(unknown, known);
  assert.equal(cmp.a.price, null);
  assert.equal(cmp.a.rating, null);
  assert.equal(cmp.b.price, 12.99);
  assert.equal(cmp.b.bestStore?.retailer, 'Amazon');
  assert.equal(cmp.b.rating, 4.7);
  assert.equal(cmp.cheaperSide, null);
});
