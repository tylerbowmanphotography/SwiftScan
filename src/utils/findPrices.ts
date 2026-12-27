/**
 * Prices found by the follow-up search (/api/prices), and how they merge into a scan result.
 * Kept identical in src/utils/findPrices.ts (web) and mobile/src/lib/findPrices.ts (iPhone).
 */
export type FoundPriceKind = 'store' | 'resale' | 'similar';

export interface FoundPrice {
  retailer: string;
  price: number;
  kind: FoundPriceKind;
  /** Name of the similar item. Only for kind 'similar'. */
  item?: string;
  url: string;
}

export interface FoundPrices {
  prices: FoundPrice[];
}

export type PriceSearchState = 'found' | 'similar' | 'none';

interface PricedResult {
  msrp?: number;
  goodPrice?: number;
  greatDealPrice?: number;
  priceRating?: string;
  priceAdvice: string;
  priceComparison: { retailer: string; price?: number; inStock: boolean; dealTag?: string; url?: string }[];
  priceSearch?: PriceSearchState;
  /** Photo scan whose prices are only the AI's guess until the search runs. */
  pricesPending?: boolean;
  historicalPriceRange?: unknown;
}

const ok = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;

/** The scan has a price for this item. Without one there is nothing to call a good deal. */
export function hasItemPrice(r: Pick<PricedResult, 'msrp' | 'goodPrice' | 'greatDealPrice'>): boolean {
  return ok(r.msrp) || ok(r.goodPrice) || ok(r.greatDealPrice);
}

export function needsPriceSearch(r: PricedResult): boolean {
  if (r.priceSearch) return false;
  return !!r.pricesPending || (!hasItemPrice(r) && !(r.priceComparison || []).some((p) => ok(p.price)));
}

const TAGS: Record<FoundPriceKind, string> = { store: 'Found online', resale: 'Resale', similar: 'Similar item' };
const cents = (n: number) => Math.round(n * 100) / 100;

export function mergeFoundPrices<T extends PricedResult>(r: T, found: FoundPrices): T {
  const rows = (found.prices || []).filter((p) => ok(p.price));
  if (!rows.length) return { ...r, priceSearch: 'none' };
  // Only prices for this exact item set the typical and good prices. Stores beat resale.
  const stores = rows.filter((p) => p.kind === 'store');
  const resale = rows.filter((p) => p.kind === 'resale');
  const basis = stores.length ? stores : resale;
  const sorted = basis.map((p) => p.price).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const typical = sorted.length ? cents(sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2) : 0;
  const low = sorted[0];
  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
  const advice = !sorted.length
    ? `We couldn't find a price for this exact item online. ${hasItemPrice(r) ? 'The typical price is an AI estimate. ' : ''}Store prices below are for similar items.`
    : stores.length
      ? `Based on ${count(stores.length, 'store price')} found online. Check the store before you buy.`
      : `No store price found. Based on ${count(resale.length, 'resale asking price')}, not sold prices.`;
  return {
    ...r,
    // Real prices replace every number the AI guessed. With only similar items, a guess stays a guess.
    ...(typical ? { msrp: typical, goodPrice: low < typical ? low : undefined, greatDealPrice: undefined, historicalPriceRange: undefined } : {}),
    priceRating: undefined,
    priceAdvice: advice,
    priceComparison: [
      ...rows.map((p) => ({ retailer: p.item ? `${p.retailer}: ${p.item}` : p.retailer, price: p.price, inStock: true, dealTag: TAGS[p.kind], url: p.url })),
      ...(r.priceComparison || []).filter((p) => !(typical && ok(p.price)) && !rows.some((f) => f.retailer.toLowerCase().startsWith(p.retailer.toLowerCase()))),
    ],
    priceSearch: sorted.length ? 'found' : 'similar',
  };
}
