import assert from 'node:assert/strict';
import { test } from 'node:test';
import { productSlug, publicPriceUrl, slugifyName } from './pricePage';

test('barcode scans share the barcode page', () => {
  assert.equal(productSlug('Sony WH-1000XM5', '012345678905'), '012345678905');
  assert.equal(publicPriceUrl({ productName: 'Sony WH-1000XM5', identification: { upc: '012345678905' } }), 'https://www.swiftscan.store/p/012345678905');
});

test('name scans share a slug, and a stored share URL wins', () => {
  assert.equal(slugifyName("De'Longhi Dedica & Deluxe"), 'de-longhi-dedica-and-deluxe');
  assert.equal(publicPriceUrl({ productName: 'Sony WH-1000XM5' }), 'https://www.swiftscan.store/p/sony-wh-1000xm5');
  assert.equal(
    publicPriceUrl({ productName: 'Other', shareUrl: 'https://www.swiftscan.store/p/stored-slug' }),
    'https://www.swiftscan.store/p/stored-slug',
  );
});

test('a homepage or junk share URL falls back to the product page', () => {
  assert.equal(publicPriceUrl({ productName: 'Nike Air', shareUrl: 'https://www.swiftscan.store/' }), 'https://www.swiftscan.store/p/nike-air');
  assert.equal(publicPriceUrl({ productName: 'A' }), 'https://www.swiftscan.store/');
});
