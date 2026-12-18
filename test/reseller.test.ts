import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ADS_TXT_BODY } from '../server/adsTxt';
import {
  buildResellerListing,
  ebaySoldUrl,
  mercariSearchUrl,
  poshmarkSearchUrl,
  quoteFlip,
  summarizeHaul,
} from '../src/utils/reseller';

test('flip quote uses the platform fee, shipping, and a 50% ROI buy line', () => {
  const ebay = quoteFlip({ buyCost: 10, resale: 30, platform: 'ebay', shipping: 0 });
  assert.equal(ebay.fees, 4.28);
  assert.equal(ebay.netProfit, 15.72);
  assert.equal(ebay.roiPct, 157.2);
  assert.equal(ebay.verdict, 'buy');
  assert.equal(ebay.maxBuy, 17.14);
  assert.equal(quoteFlip({ buyCost: 17.14, resale: 30, platform: 'ebay' }).verdict, 'buy');
  assert.equal(quoteFlip({ buyCost: 20, resale: 30, platform: 'ebay' }).verdict, 'negotiate');
  assert.equal(quoteFlip({ buyCost: 26, resale: 30, platform: 'ebay' }).verdict, 'pass');

  const local = quoteFlip({ buyCost: 5, resale: 20, platform: 'facebook_local', shipping: 4 });
  assert.equal(local.fees, 0);
  assert.equal(local.netProfit, 11);
  assert.equal(local.verdict, 'buy');

  const custom = quoteFlip({ buyCost: 10, resale: 20, platform: 'custom', customFeePct: 10 });
  assert.equal(custom.fees, 2);
  assert.equal(custom.netProfit, 8);
  assert.equal(custom.roiPct, 80);

  const blank = quoteFlip({ platform: 'mercari' });
  assert.equal(blank.fees, null);
  assert.equal(blank.netProfit, null);
  assert.equal(blank.verdict, null);
  assert.equal(blank.maxBuy, null);

  const free = quoteFlip({ buyCost: 0, resale: 15, platform: 'amazon' });
  assert.equal(free.fees, 2.25);
  assert.equal(free.netProfit, 12.75);
  assert.equal(free.roiPct, null);
  assert.equal(free.verdict, 'buy');

  const depop = quoteFlip({ buyCost: 12, resale: 40, platform: 'depop' });
  assert.equal(depop.fees, 1.77);
  assert.equal(depop.netProfit, 26.23);
  assert.equal(depop.roiPct, 218.6);
  assert.equal(depop.verdict, 'buy');
  assert.equal(depop.maxBuy, 25.48);

  const whatnot = quoteFlip({ buyCost: 12, resale: 40, platform: 'whatnot' });
  assert.equal(whatnot.fees, 4.66);
  assert.equal(whatnot.netProfit, 23.34);
  assert.equal(whatnot.verdict, 'buy');

  const etsy = quoteFlip({ buyCost: 12, resale: 40, platform: 'etsy', shipping: 0 });
  assert.equal(etsy.fees, 4.25);
  assert.equal(etsy.netProfit, 23.75);
  assert.equal(etsy.verdict, 'buy');
  assert.equal(etsy.maxBuy, 23.83);
});

test('haul totals skip missing prices and highlight the best positive flip', () => {
  const haul = summarizeHaul([
    { productName: 'Lamp', quantity: 2, buyCost: 10, resale: 30, platform: 'facebook_local' },
    { productName: 'Mystery', quantity: 1 },
    { productName: 'Mug', quantity: 1, buyCost: 8, resale: 9, platform: 'facebook_local' },
  ]);
  assert.equal(haul.itemCount, 4);
  assert.equal(haul.buyTotal, 28);
  assert.equal(haul.resaleTotal, 69);
  assert.equal(haul.netTotal, 41);
  assert.deepEqual(haul.bestFlip, { productName: 'Lamp', netProfit: 40 });
  assert.equal(summarizeHaul([]).netTotal, null);
  assert.equal(summarizeHaul([]).bestFlip, null);
});

test('sold-comp links add eBay partner params only when a campaign id is set', () => {
  const sold = new URL(ebaySoldUrl('Nike Dunk', '123456'));
  assert.equal(sold.origin + sold.pathname, 'https://www.ebay.com/sch/i.html');
  assert.equal(sold.searchParams.get('_nkw'), 'Nike Dunk');
  assert.equal(sold.searchParams.get('LH_Sold'), '1');
  assert.equal(sold.searchParams.get('LH_Complete'), '1');
  assert.equal(sold.searchParams.get('mkcid'), '1');
  assert.equal(sold.searchParams.get('mkrid'), '711-53200-19255-0');
  assert.equal(sold.searchParams.get('siteid'), '0');
  assert.equal(sold.searchParams.get('campid'), '123456');
  assert.equal(sold.searchParams.get('customid'), 'swiftscan');
  assert.equal(sold.searchParams.get('toolid'), '10001');
  assert.equal(sold.searchParams.get('mkevt'), '1');

  const plain = new URL(ebaySoldUrl('Nike Dunk', ' '));
  assert.equal(plain.searchParams.get('LH_Sold'), '1');
  assert.equal(plain.searchParams.get('campid'), null);
  assert.equal(plain.searchParams.get('customid'), null);

  assert.match(mercariSearchUrl('Nike Dunk'), /^https:\/\/www\.mercari\.com\/search\/\?keyword=Nike%20Dunk$/);
  assert.match(poshmarkSearchUrl('Nike Dunk'), /^https:\/\/poshmark\.com\/search\?query=Nike%20Dunk/);
});

test('reseller listing uses only the scan name, brand, specs, and known prices', () => {
  const text = buildResellerListing({
    productName: 'Wool Coat',
    brand: 'Everlane',
    specs: [{ label: 'Size', value: 'M' }],
    goodPrice: 80,
    msrp: 120,
  });
  assert.match(text, /^Everlane Wool Coat/);
  assert.match(text, /• Brand: Everlane/);
  assert.match(text, /• Size: M/);
  assert.match(text, /Suggested price: \$80\.00–\$120\.00/);
  const bare = buildResellerListing({ productName: 'Unknown bowl' });
  assert.equal(bare, 'Unknown bowl');
  assert.doesNotMatch(bare, /\$/);
});

test('ads.txt matches the AdSense line and flip math makes no model calls', () => {
  assert.equal(readFileSync(new URL('../public/ads.txt', import.meta.url), 'utf8'), ADS_TXT_BODY);
  const src = readFileSync(new URL('../src/utils/reseller.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /fetch\(|generateContent|gemini/i);
});
