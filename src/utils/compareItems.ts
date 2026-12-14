/**
 * Side-by-side product comparison helper (Aisle Mode).
 * Compares two scanned items without ever inventing missing prices, unit sizes, or ratings.
 * (A copy lives in mobile/src/lib/compareItems.ts; keep the two identical.)
 */
import type { ProductScanResult } from '../types';
import { parseQuantity, unitPriceLabel, type NormalizedUnit } from './unitPrice';

export interface ComparableSnapshot {
  name: string;
  brand?: string;
  price: number | null;
  msrp: number | null;
  unitLabel: string | null;
  unitPrice: number | null;
  unitName: NormalizedUnit | null;
  bestStore: { retailer: string; price: number } | null;
  rating: number | null;
  reviewCount: number | null;
}

export interface ProductComparison {
  a: ComparableSnapshot;
  b: ComparableSnapshot;
  cheaperSide: 'a' | 'b' | null;
  betterUnitSide: 'a' | 'b' | null;
}

function finiteMoney(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
}

export function snapshotProduct(r: ProductScanResult): ComparableSnapshot {
  const pricedStores = (r.priceComparison || [])
    .map((p) => ({ retailer: p.retailer, price: finiteMoney(p.price) }))
    .filter((p): p is { retailer: string; price: number } => !!p.retailer && p.price !== null)
    .sort((x, y) => x.price - y.price);
  const bestStore = pricedStores[0] ?? null;
  const price = finiteMoney(r.goodPrice) ?? bestStore?.price ?? finiteMoney(r.msrp);
  const msrp = finiteMoney(r.msrp);
  const q = parseQuantity(r.productName);
  const unitPrice = price !== null && q && q.amount > 0 ? price / q.amount : null;
  const unitName = q?.unit ?? null;
  const unitLabel = unitPriceLabel(price, r.productName);
  const grounded = r.starRating && r.starRating.sourceUrl && Number.isFinite(r.starRating.stars);

  return {
    name: r.productName,
    brand: r.brand || undefined,
    price,
    msrp,
    unitLabel,
    unitPrice,
    unitName,
    bestStore,
    rating: grounded ? Math.round(r.starRating!.stars * 10) / 10 : null,
    reviewCount: grounded && typeof r.starRating?.count === 'number' && r.starRating.count > 0 ? r.starRating.count : null,
  };
}

export function compareProducts(aResult: ProductScanResult, bResult: ProductScanResult): ProductComparison {
  const a = snapshotProduct(aResult);
  const b = snapshotProduct(bResult);
  const cheaperSide =
    a.price !== null && b.price !== null && Math.abs(a.price - b.price) > 1e-4 ? (a.price < b.price ? 'a' : 'b') : null;
  const betterUnitSide =
    a.unitPrice !== null &&
    b.unitPrice !== null &&
    a.unitName !== null &&
    a.unitName === b.unitName &&
    Math.abs(a.unitPrice - b.unitPrice) > 1e-6
      ? a.unitPrice < b.unitPrice
        ? 'a'
        : 'b'
      : null;
  return { a, b, cheaperSide, betterUnitSide };
}
