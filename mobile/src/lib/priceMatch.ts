/**
 * Price-match helper and "you could save" math for a scan result.
 * A copy lives in mobile/src/lib/priceMatch.ts; keep them identical.
 * Prices are SwiftScan estimates, so every screen that uses these tells people to open the live page.
 */

export interface PriceRow {
  retailer: string;
  price?: number;
  inStock?: boolean;
  url?: string;
}

/** Big retailers whose own listings stores commonly accept for a competitor price match. Marketplaces are left out. */
const MATCHABLE_SOURCES: { label: string; re: RegExp }[] = [
  { label: 'Amazon', re: /\bamazon\b/i },
  { label: 'Walmart', re: /\bwalmart\b/i },
  { label: 'Target', re: /\btarget\b/i },
  { label: 'Best Buy', re: /\bbest\s*buy\b/i },
  { label: 'Home Depot', re: /\bhome\s*depot\b/i },
  { label: "Lowe's", re: /\blowe'?s\b/i },
];

/** Stores that publish a competitor price-match policy. Policies change and have exclusions, so screens say to ask. */
export const PRICE_MATCH_STORES = ['Target', 'Best Buy', 'Home Depot', "Lowe's"] as const;

const MIN_SAVING = 1;
const MIN_PCT = 3;

const real = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0 && n < 100_000;
const round = (n: number) => Math.round(n * 100) / 100;

function sourceLabel(retailer: string): string | null {
  return MATCHABLE_SOURCES.find((s) => s.re.test(retailer))?.label ?? null;
}

export interface PriceMatchOffer {
  /** The cheaper listing to show the cashier. */
  source: string;
  price: number;
  url?: string;
  /** Stores in the result that may match it, with their own price when we have one. */
  matchAt: { store: string; price?: number; saving?: number }[];
}

/**
 * The lowest in-stock price from a major retailer, and the price-matching stores that are higher or unpriced.
 * Null when there's nothing worth matching.
 */
export function priceMatchOffer(rows: PriceRow[] | null | undefined): PriceMatchOffer | null {
  const list = (rows || []).filter((r) => r && typeof r.retailer === 'string');
  const candidates = list
    .filter((r) => real(r.price) && r.inStock !== false && sourceLabel(r.retailer))
    .sort((a, b) => (a.price as number) - (b.price as number));
  const best = candidates[0];
  if (!best) return null;
  const source = sourceLabel(best.retailer)!;
  const low = round(best.price as number);
  const matchAt: PriceMatchOffer['matchAt'] = [];
  for (const store of PRICE_MATCH_STORES) {
    if (store === source) continue;
    const row = list.find((r) => sourceLabel(r.retailer) === store);
    if (!row) continue;
    if (real(row.price)) {
      const saving = round(row.price - low);
      if (saving >= MIN_SAVING && (saving / row.price) * 100 >= MIN_PCT) matchAt.push({ store, price: round(row.price), saving });
    } else {
      matchAt.push({ store });
    }
  }
  if (!matchAt.length) return null;
  return { source, price: low, url: best.url, matchAt };
}

/**
 * How much less the lowest real store price is than the highest real one (or the MSRP when higher).
 * Null below $5 or 5%, so we only celebrate a real saving.
 */
export function potentialSaving(result: { msrp?: number | null; priceComparison?: PriceRow[] | null }): { amount: number; pct: number; low: number; from: number } | null {
  const prices = (result.priceComparison || []).map((r) => r?.price).filter(real);
  if (!prices.length) return null;
  const low = Math.min(...prices);
  const highStore = prices.length > 1 ? Math.max(...prices) : 0;
  const msrp = real(result.msrp) ? result.msrp : 0;
  const from = Math.max(highStore, msrp);
  if (!(from > low)) return null;
  const amount = round(from - low);
  const pct = Math.round((amount / from) * 100);
  return amount >= 5 && pct >= 5 ? { amount, pct, low: round(low), from: round(from) } : null;
}

/** One-line share text for a saving. Says it's an estimate. */
export function savingShareText(productName: string, s: { amount: number; low: number }, money: (n: number) => string): string {
  return `${productName}: SwiftScan found it for about ${money(s.low)}, about ${money(s.amount)} less than elsewhere (estimate). Check yours:`;
}
