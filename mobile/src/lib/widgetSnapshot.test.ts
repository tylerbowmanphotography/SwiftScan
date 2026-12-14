import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Usage } from './api';
import type { ProductScanResult, SavedScanItem } from './types';
import { priceWidgetProps, scansLeftLabel } from './widgetSnapshot';

function usage(patch: Partial<Usage>): Usage {
  return { isPro: false, limit: 5, used: 0, remaining: 5, exhausted: false, ...patch };
}

function item(productName: string, goodPrice: number, timestamp: number): SavedScanItem {
  return {
    id: `s_${timestamp}`,
    timestamp,
    scanResult: { productName, goodPrice } as ProductScanResult,
  };
}

test('Pro shows Unlimited even when the free counter is zero', () => {
  assert.equal(scansLeftLabel(usage({ isPro: true, limit: null, remaining: 0, used: 8 })), 'Unlimited');
});

test('free quota is scans left today', () => {
  assert.equal(scansLeftLabel(usage({ remaining: 3, used: 2 })), '3 left today');
  assert.equal(scansLeftLabel(usage({ remaining: 1, used: 4 })), '1 left today');
  assert.equal(scansLeftLabel(usage({ remaining: 0, used: 5, exhausted: true })), '0 left today');
});

test('missing quota stays blank so the widget does not invent a number', () => {
  assert.equal(scansLeftLabel(null), '');
  assert.equal(scansLeftLabel(undefined), '');
  assert.equal(scansLeftLabel(usage({ remaining: null })), '');
});

test('snapshot uses the newest named product and its fair price', () => {
  const props = priceWidgetProps(
    [item('Newer headphones', 199, 20), item('Older shoes', 80, 10), item('   ', 10, 30)],
    usage({ remaining: 4, used: 1 }),
  );
  assert.equal(props.productName, 'Newer headphones');
  assert.equal(props.fairPrice, '$199');
  assert.equal(props.scansLeft, '4 left today');
});

test('a price of zero is not shown as a fair estimate', () => {
  const props = priceWidgetProps([item('Unknown barcode', 0, 1)], usage({ isPro: true, limit: null, remaining: null }));
  assert.equal(props.productName, 'Unknown barcode');
  assert.equal(props.fairPrice, '');
  assert.equal(props.scansLeft, 'Unlimited');
});

test('no scans yet still publishes the quota', () => {
  const props = priceWidgetProps([], usage({ remaining: 5, used: 0 }));
  assert.deepEqual(props, { productName: '', fairPrice: '', scansLeft: '5 left today' });
});
