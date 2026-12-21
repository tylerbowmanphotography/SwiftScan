/** Apple subscription product IDs. Annual is requested, then shown only if StoreKit returns it. */
export const MONTHLY_PRO_PRODUCT_ID = 'store.swiftscan.app.pro.monthly';
export const ANNUAL_PRO_PRODUCT_ID = 'store.swiftscan.app.pro.annual';
/** The yearly plan as created in App Store Connect. Product IDs can't be renamed, so both are accepted. */
export const YEARLY_PRO_PRODUCT_ID = 'store.swiftscan.app.pro.yearly';
const ANNUAL_IDS = [YEARLY_PRO_PRODUCT_ID, ANNUAL_PRO_PRODUCT_ID];

/** Server list, plus the two known Pro products, without duplicates. Monthly stays first when present. */
export function appleProductIds(fromServer?: string[] | null): string[] {
  const incoming = (fromServer || []).map((id) => id.trim()).filter(Boolean);
  const out: string[] = [];
  for (const id of [...incoming, MONTHLY_PRO_PRODUCT_ID, ...ANNUAL_IDS]) {
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

export function findAnnualProduct<T extends { id: string }>(products: T[]): T | null {
  for (const id of ANNUAL_IDS) {
    const hit = products.find((p) => p.id === id);
    if (hit) return hit;
  }
  return null;
}

export function findMonthlyProduct<T extends { id: string }>(products: T[]): T | null {
  return products.find((p) => p.id === MONTHLY_PRO_PRODUCT_ID) ?? products.find((p) => !ANNUAL_IDS.includes(p.id)) ?? null;
}
