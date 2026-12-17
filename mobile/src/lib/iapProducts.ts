/** Apple subscription product IDs. Annual is requested, then shown only if StoreKit returns it. */
export const MONTHLY_PRO_PRODUCT_ID = 'store.swiftscan.app.pro.monthly';
export const ANNUAL_PRO_PRODUCT_ID = 'store.swiftscan.app.pro.annual';

/** Server list, plus the two known Pro products, without duplicates. Monthly stays first when present. */
export function appleProductIds(fromServer?: string[] | null): string[] {
  const incoming = (fromServer || []).map((id) => id.trim()).filter(Boolean);
  const out: string[] = [];
  for (const id of [...incoming, MONTHLY_PRO_PRODUCT_ID, ANNUAL_PRO_PRODUCT_ID]) {
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

export function findAnnualProduct<T extends { id: string }>(products: T[]): T | null {
  return products.find((p) => p.id === ANNUAL_PRO_PRODUCT_ID) ?? null;
}

export function findMonthlyProduct<T extends { id: string }>(products: T[]): T | null {
  return products.find((p) => p.id === MONTHLY_PRO_PRODUCT_ID) ?? products.find((p) => p.id !== ANNUAL_PRO_PRODUCT_ID) ?? null;
}
