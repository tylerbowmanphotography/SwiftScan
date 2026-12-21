import assert from 'node:assert/strict';
import test from 'node:test';
import { ANNUAL_PRO_PRODUCT_ID, MONTHLY_PRO_PRODUCT_ID, YEARLY_PRO_PRODUCT_ID, appleProductIds, findAnnualProduct, findMonthlyProduct } from './iapProducts';

test('both yearly IDs are requested with monthly, and either counts as the annual plan', () => {
  assert.deepEqual(appleProductIds(undefined), [MONTHLY_PRO_PRODUCT_ID, YEARLY_PRO_PRODUCT_ID, ANNUAL_PRO_PRODUCT_ID]);
  assert.deepEqual(appleProductIds(['custom.sku', MONTHLY_PRO_PRODUCT_ID]), ['custom.sku', MONTHLY_PRO_PRODUCT_ID, YEARLY_PRO_PRODUCT_ID, ANNUAL_PRO_PRODUCT_ID]);

  const products = [{ id: YEARLY_PRO_PRODUCT_ID }, { id: MONTHLY_PRO_PRODUCT_ID }];
  assert.equal(findAnnualProduct(products)?.id, YEARLY_PRO_PRODUCT_ID);
  assert.equal(findMonthlyProduct(products)?.id, MONTHLY_PRO_PRODUCT_ID, 'the yearly plan is never shown as monthly');
  assert.equal(findAnnualProduct([{ id: ANNUAL_PRO_PRODUCT_ID }])?.id, ANNUAL_PRO_PRODUCT_ID);
  assert.equal(findMonthlyProduct([{ id: YEARLY_PRO_PRODUCT_ID }]), null);
  assert.equal(findAnnualProduct([{ id: MONTHLY_PRO_PRODUCT_ID }]), null);
});
