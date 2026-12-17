import assert from 'node:assert/strict';
import test from 'node:test';
import { buildHaulCard, formatHaulCardText, type YardSaleItem } from './yardSale';

test('haul card profit is resale minus what you paid, and a losing row is not the best flip', () => {
  const items: YardSaleItem[] = [
    { id: 'a', productName: 'Vase', fairPrice: 10, askingPrice: 4, quantity: 2, addedAt: 1 },
    { id: 'b', productName: 'Book', fairPrice: 3, askingPrice: 5, quantity: 1, addedAt: 2 },
  ];
  const card = buildHaulCard(items);
  assert.equal(card.totalPaid, 13);
  assert.equal(card.resaleValue, 23);
  assert.equal(card.netProfit, 10);
  assert.deepEqual(card.bestFlip, { name: 'Vase × 2', profit: 12 });
  assert.equal(card.partial, false);
  assert.match(formatHaulCardText(card), /Est\. net profit: \$10\.00/);
  assert.doesNotMatch(formatHaulCardText(card), /left out/);
});
