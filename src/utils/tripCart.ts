/**
 * In-store Cart Check list: collect items on a shopping trip, enter shelf prices,
 * and see at a glance what's cheaper in-store vs ordering online.
 * Plain data and arithmetic only; never invents missing prices.
 * (A copy lives in mobile/src/lib/tripCart.ts; keep the two identical.)
 */
import type { ProductScanResult } from '../types';
import { unitPriceLabel } from './unitPrice';

export interface TripItem {
  id: string;
  productName: string;
  brand?: string;
  shelfPrice?: number;
  onlinePrice?: number;
  onlineRetailer?: string;
  onlineUrl?: string;
  unitLabel?: string;
  addedAt: number;
}

export type TripItemVerdict = 'buy_here' | 'order_online' | 'needs_shelf_price' | 'no_online_price';

export const MAX_TRIP_ITEMS = 60;

const round2 = (n: number) => Math.round(n * 100) / 100;
const validPrice = (n: unknown): number | undefined =>
  typeof n === 'number' && Number.isFinite(n) && n > 0 && n < 100_000 ? round2(n) : undefined;

export function tripItemId(productName: string): string {
  return productName.trim().toLowerCase().slice(0, 120);
}

export function tripItemFromScan(result: ProductScanResult, shelfPrice?: number, now = Date.now()): TripItem {
  const pricedStores = (result.priceComparison || [])
    .map((p) => ({ retailer: p.retailer, url: p.url, price: validPrice(p.price) }))
    .filter((p): p is { retailer: string; url: string; price: number } => !!p.retailer && p.price !== undefined)
    .sort((a, b) => a.price - b.price);
  const bestStore = pricedStores[0];
  const fallbackStore = result.priceComparison?.[0];
  const onlinePrice = bestStore?.price ?? validPrice(result.goodPrice);
  const unitLabel = unitPriceLabel(onlinePrice, result.productName) ?? undefined;
  return {
    id: tripItemId(result.productName),
    productName: result.productName.trim(),
    brand: result.brand?.trim() || undefined,
    shelfPrice: validPrice(shelfPrice),
    onlinePrice,
    onlineRetailer: bestStore?.retailer || fallbackStore?.retailer || undefined,
    onlineUrl: bestStore?.url || fallbackStore?.url || undefined,
    unitLabel,
    addedAt: now,
  };
}

export function upsertTripItem(list: TripItem[], item: TripItem): TripItem[] {
  if (!item.id || !item.productName.trim()) return list;
  const existing = list.find((x) => x.id === item.id);
  const merged: TripItem = {
    ...item,
    shelfPrice: item.shelfPrice ?? existing?.shelfPrice,
  };
  return [merged, ...list.filter((x) => x.id !== item.id)].slice(0, MAX_TRIP_ITEMS);
}

export function updateTripShelf(list: TripItem[], id: string, shelfPrice?: number): TripItem[] {
  const clean = validPrice(shelfPrice);
  return list.map((item) => (item.id === id ? { ...item, shelfPrice: clean } : item));
}

export function removeTripItem(list: TripItem[], id: string): TripItem[] {
  return list.filter((item) => item.id !== id);
}

export function itemVerdict(item: TripItem): TripItemVerdict {
  const shelf = validPrice(item.shelfPrice);
  const online = validPrice(item.onlinePrice);
  if (shelf === undefined) return 'needs_shelf_price';
  if (online === undefined) return 'no_online_price';
  return online + 0.01 < shelf ? 'order_online' : 'buy_here';
}

export function summarizeTrip(items: TripItem[]) {
  let shelfSum = 0;
  let shelfCount = 0;
  let onlineSum = 0;
  let onlineCount = 0;
  let compShelf = 0;
  let compOnline = 0;
  let compCount = 0;

  const annotated = items.map((item) => {
    const shelf = validPrice(item.shelfPrice);
    const online = validPrice(item.onlinePrice);
    if (shelf !== undefined) {
      shelfSum += shelf;
      shelfCount++;
    }
    if (online !== undefined) {
      onlineSum += online;
      onlineCount++;
    }
    let diff: number | null = null;
    if (shelf !== undefined && online !== undefined) {
      compShelf += shelf;
      compOnline += online;
      compCount++;
      diff = round2(shelf - online);
    }
    return {
      ...item,
      verdict: itemVerdict(item),
      diff,
    };
  });

  return {
    itemCount: items.length,
    shelfTotal: shelfCount > 0 ? round2(shelfSum) : null,
    onlineTotal: onlineCount > 0 ? round2(onlineSum) : null,
    comparableShelfTotal: compCount > 0 ? round2(compShelf) : null,
    comparableOnlineTotal: compCount > 0 ? round2(compOnline) : null,
    onlineSavings: compCount > 0 ? round2(compShelf - compOnline) : null,
    items: annotated,
  };
}

export function parseTripItems(raw: string | null): TripItem[] {
  try {
    const parsed = raw ? JSON.parse(raw) : null;
    if (!Array.isArray(parsed)) return [];
    const valid: TripItem[] = [];
    for (const row of parsed) {
      if (!row || typeof row !== 'object' || typeof row.productName !== 'string' || !row.productName.trim()) continue;
      valid.push({
        id: typeof row.id === 'string' && row.id ? row.id : tripItemId(row.productName),
        productName: row.productName.trim(),
        brand: typeof row.brand === 'string' && row.brand ? row.brand : undefined,
        shelfPrice: validPrice(row.shelfPrice),
        onlinePrice: validPrice(row.onlinePrice),
        onlineRetailer: typeof row.onlineRetailer === 'string' && row.onlineRetailer ? row.onlineRetailer : undefined,
        onlineUrl: typeof row.onlineUrl === 'string' && row.onlineUrl ? row.onlineUrl : undefined,
        unitLabel: typeof row.unitLabel === 'string' && row.unitLabel ? row.unitLabel : undefined,
        addedAt: typeof row.addedAt === 'number' && Number.isFinite(row.addedAt) ? row.addedAt : 0,
      });
      if (valid.length >= MAX_TRIP_ITEMS) break;
    }
    return valid;
  } catch {
    return [];
  }
}
