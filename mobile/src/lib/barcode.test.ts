import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyScan } from './barcode';

const product = (code: string) => ({ kind: 'product', code });

test('real product barcodes pass', () => {
  assert.deepEqual(classifyScan('196021443497', 'upc_a'), product('196021443497'));
  assert.deepEqual(classifyScan('0196021443497', 'ean13'), product('0196021443497'));
  assert.deepEqual(classifyScan('9780306406157', 'ean13'), product('9780306406157'));
  assert.deepEqual(classifyScan('96385074', 'ean8'), product('96385074'));
  assert.deepEqual(classifyScan('0-306-40615-2'), product('0306406152'));
  assert.deepEqual(classifyScan('080442957X'), product('080442957X'));
});

test('small UPC-E codes are written out in full', () => {
  assert.deepEqual(classifyScan('04252614', 'upc_e'), product('042100005264'));
});

test("a store's own tag code is not called a misread", () => {
  assert.deepEqual(classifyScan('000158021752', 'code128'), { kind: 'store' });
  assert.deepEqual(classifyScan('12345678901', 'code128'), { kind: 'store' });
  assert.deepEqual(classifyScan('00012345678901234567', 'code128'), { kind: 'store' });
});

test('letters are never squeezed out to fake a product number', () => {
  assert.deepEqual(classifyScan('SKU196021443497', 'code39'), { kind: 'store' });
});

test('noise is ignored', () => {
  assert.equal(classifyScan(''), null);
  assert.equal(classifyScan('12'), null);
});
