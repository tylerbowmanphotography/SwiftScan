import assert from 'node:assert/strict';
import test from 'node:test';
import { buildHaulCard, formatHaulCardText, summarizeYardSale, type YardSaleItem } from './yardSale';

test('haul card uses the flip totals, and a losing row is not the best flip', () => {
  const items: YardSaleItem[] = [
    { id: 'a', productName: 'Vase', fairPrice: 10, askingPrice: 4, quantity: 2, addedAt: 1 },
    { id: 'b', productName: 'Book', fairPrice: 3, askingPrice: 5, quantity: 1, addedAt: 2 },
  ];
  const card = buildHaulCard(items);
  const summary = summarizeYardSale(items);
  assert.equal(card.totalPaid, summary.buyTotal);
  assert.equal(card.resaleValue, summary.resaleTotal);
  assert.equal(card.netProfit, summary.netTotal);
  assert.equal(card.partial, false);
  assert.equal(card.bestFlip?.name, 'Vase');
  assert.ok((card.bestFlip?.profit ?? 0) > 0);
  assert.ok((card.netProfit ?? 0) < (card.resaleValue ?? 0) - (card.totalPaid ?? 0));
  assert.match(formatHaulCardText(card), /Best flip: Vase/);
  assert.doesNotMatch(formatHaulCardText(card), /left out/);
});
