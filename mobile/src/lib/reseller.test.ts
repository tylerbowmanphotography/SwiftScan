import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ebaySoldUrl, quoteFlip } from './reseller';

test('iphone flip math matches the web fee table', () => {
  const ebay = quoteFlip({ buyCost: 10, resale: 30, platform: 'ebay' });
  assert.equal(ebay.fees, 4.28);
  assert.equal(ebay.verdict, 'buy');
  assert.equal(ebay.maxBuy, 17.14);
  const sold = new URL(ebaySoldUrl('Lamp', '44'));
  assert.equal(sold.searchParams.get('LH_Sold'), '1');
  assert.equal(sold.searchParams.get('LH_Complete'), '1');
  assert.equal(sold.searchParams.get('campid'), '44');
  assert.equal(sold.searchParams.get('customid'), 'swiftscan');
  const plain = new URL(ebaySoldUrl('Lamp', ''));
  assert.equal(plain.searchParams.get('campid'), null);

  const depop = quoteFlip({ buyCost: 12, resale: 40, platform: 'depop' });
  assert.equal(depop.fees, 1.77);
  assert.equal(depop.netProfit, 26.23);
  assert.equal(depop.verdict, 'buy');
  assert.equal(depop.maxBuy, 25.48);
  const whatnot = quoteFlip({ buyCost: 12, resale: 40, platform: 'whatnot' });
  assert.equal(whatnot.fees, 4.66);
  const etsy = quoteFlip({ buyCost: 12, resale: 40, platform: 'etsy' });
  assert.equal(etsy.fees, 4.25);
  assert.equal(etsy.maxBuy, 23.83);
});
