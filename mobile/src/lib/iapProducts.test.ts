import assert from 'node:assert/strict';
import test from 'node:test';
import { ANNUAL_PRO_PRODUCT_ID, MONTHLY_PRO_PRODUCT_ID, appleProductIds, findAnnualProduct, findMonthlyProduct } from './iapProducts';

test('annual is requested with monthly and only matches the real annual product id', () => {
  assert.deepEqual(appleProductIds(undefined), [MONTHLY_PRO_PRODUCT_ID, ANNUAL_PRO_PRODUCT_ID]);
  assert.deepEqual(appleProductIds([MONTHLY_PRO_PRODUCT_ID]), [MONTHLY_PRO_PRODUCT_ID, ANNUAL_PRO_PRODUCT_ID]);
  assert.deepEqual(appleProductIds(['custom.sku', MONTHLY_PRO_PRODUCT_ID]), ['custom.sku', MONTHLY_PRO_PRODUCT_ID, ANNUAL_PRO_PRODUCT_ID]);

  const products = [{ id: MONTHLY_PRO_PRODUCT_ID }, { id: 'store.swiftscan.app.pro.yearly' }];
  assert.equal(findAnnualProduct(products), null);
  assert.equal(findMonthlyProduct(products)?.id, MONTHLY_PRO_PRODUCT_ID);
  assert.equal(findAnnualProduct([...products, { id: ANNUAL_PRO_PRODUCT_ID }])?.id, ANNUAL_PRO_PRODUCT_ID);
});
