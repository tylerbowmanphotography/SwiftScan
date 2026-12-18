/**
 * Side-by-side flip comparison for 2 or 3 scanned items.
 * Missing prices stay empty. A copy lives in mobile/src/lib/flipCompare.ts; keep them identical.
 */
import { COMPARE_MARKETPLACE_ID, marketplaceById } from './haggle';

export interface CompareScan {
  productName?: string;
  brand?: string;
  msrp?: number | null;
  goodPrice?: number | null;
  observedPrices?: { avg?: number; count?: number } | null;
  priceComparison?: { retailer?: string; price?: number | null }[] | null;
}

export interface FlipCompareInput {
  id: string;
  name: string;
  brand?: string;
  retail: number | null;
  average: number | null;
  cheapest: { retailer: string; price: number } | null;
  resale: number | null;
  cost: number | null;
}

export type FlipVerdict = 'Buy' | 'Negotiate' | 'Pass';

export interface FlipCompareRow {
  id: string;
  name: string;
  brand?: string;
  retail: number | null;
  average: number | null;
  cheapest: { retailer: string; price: number } | null;
  net: number | null;
  roi: number | null;
  verdict: FlipVerdict | null;
}

const cents = (n: number) => Math.round(n * 100) / 100;

function money(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 100_000) return null;
  return cents(value);
}

export function cheapestStore(scan: CompareScan | null | undefined): { retailer: string; price: number } | null {
  let best: { retailer: string; price: number } | null = null;
  for (const row of scan?.priceComparison || []) {
    const price = money(row?.price);
    const retailer = (row?.retailer || '').trim();
    if (price == null || !retailer) continue;
    if (!best || price < best.price) best = { retailer, price };
  }
  return best;
}

export function compareInputFromScan(id: string, scan: CompareScan, cost?: number | null): FlipCompareInput {
  const observed = scan.observedPrices;
  const average = observed && typeof observed.count === 'number' && observed.count >= 2 ? money(observed.avg) : null;
  return {
    id,
    name: (scan.productName || '').trim() || 'Untitled',
    brand: scan.brand?.trim() || undefined,
    retail: money(scan.msrp),
    average,
    cheapest: cheapestStore(scan),
    resale: money(scan.goodPrice),
    cost: money(cost),
  };
}

export function compareInputFromYard(
  item: { id: string; productName: string; brand?: string; fairPrice?: number; askingPrice?: number },
  scan?: CompareScan | null,
): FlipCompareInput {
  const base = scan
    ? compareInputFromScan(item.id, scan, item.askingPrice)
    : compareInputFromScan(item.id, { productName: item.productName, brand: item.brand, goodPrice: item.fairPrice }, item.askingPrice);
  return {
    ...base,
    name: item.productName.trim() || base.name,
    brand: item.brand?.trim() || base.brand,
    resale: base.resale ?? money(item.fairPrice),
    cost: money(item.askingPrice),
  };
}

/**
 * Net and ROI use the eBay fee (13.25% + $0.30) and the shipping passed in (default $0).
 * Buy at 50% return or better, Negotiate from 15%, otherwise Pass.
 * A missing resale estimate or buy price leaves the verdict empty.
 */
export function flipCompareRows(
  items: FlipCompareInput[],
  opts: { shipping?: number; feeRate?: number; flatFee?: number } = {},
): FlipCompareRow[] {
  const picked = items.filter((item) => item && item.name).slice(0, 3);
  if (picked.length < 2) return [];
  const market = marketplaceById(COMPARE_MARKETPLACE_ID);
  const feeRate = opts.feeRate ?? market.feeRate;
  const flatFee = opts.flatFee ?? market.flatFee;
  const shipping = opts.shipping && opts.shipping > 0 ? opts.shipping : 0;
  return picked.map((item) => {
    const blank: FlipCompareRow = {
      id: item.id,
      name: item.name,
      brand: item.brand,
      retail: item.retail,
      average: item.average,
      cheapest: item.cheapest,
      net: null,
      roi: null,
      verdict: null,
    };
    if (item.resale == null || item.cost == null) return blank;
    const payout = cents(item.resale * (1 - feeRate) - flatFee - shipping);
    const net = cents(payout - item.cost);
    const roi = Math.round((net / item.cost) * 1000) / 10;
    const verdict: FlipVerdict = roi >= 50 ? 'Buy' : roi >= 15 ? 'Negotiate' : 'Pass';
    return { ...blank, net, roi, verdict };
  });
}
