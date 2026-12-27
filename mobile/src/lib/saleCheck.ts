/**
 * "Is it a good deal?" Compares the price on the tag (and the crossed-out "was" price, if any)
 * with SwiftScan's own estimates for the product. Runs on the device: no AI call, no cost.
 * Wording is deliberately about SwiftScan's estimate, never a claim about the store.
 * (A copy lives in mobile/src/lib/saleCheck.ts; keep the two identical.)
 */
export type SaleVerdict = 'GREAT' | 'GOOD' | 'FAIR' | 'HIGH' | 'INFLATED' | 'UNKNOWN';

export interface SaleCheckInput {
  tagPrice: number;
  wasPrice?: number;
  msrp?: number;
  goodPrice?: number;
  greatDealPrice?: number;
  /** Average of the estimated range */
  averagePrice?: number;
  /** Highest of the estimated range */
  highestPrice?: number;
  /** Prices of similar items, used only when this item's own price is unknown */
  similarPrices?: number[];
  /** The typical price comes from resale listings, not stores */
  resaleOnly?: boolean;
}

export interface SaleCheckResult {
  verdict: SaleVerdict;
  headline: string;
  detail: string;
  /** Discount the tag claims, in percent (only when a "was" price was given) */
  claimedPct: number | null;
  /** Discount against SwiftScan's typical price, in percent (negative = above typical) */
  realPct: number | null;
  wasLooksInflated: boolean;
}

const pos = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0);
const money = (n: number) => (n >= 100 ? `$${Math.round(n)}` : `$${n.toFixed(2)}`);

export function checkSale(input: SaleCheckInput): SaleCheckResult | null {
  const tag = pos(input.tagPrice);
  if (!tag) return null;
  const was = pos(input.wasPrice);
  const good = pos(input.goodPrice);
  const great = pos(input.greatDealPrice);
  const typical = pos(input.averagePrice) || pos(input.msrp) || good;
  const ceiling = Math.max(pos(input.highestPrice), pos(input.msrp), typical);

  // Nothing to compare with: say so instead of calling every price too high.
  if (!typical && !great) {
    const similar = (input.similarPrices || []).map(pos).filter(Boolean).sort((a, b) => a - b);
    const low = similar[0];
    const high = similar[similar.length - 1];
    const range = !similar.length ? '' : low === high ? ` The similar item we found is ${money(low)}.` : ` Similar items we found run ${money(low)} to ${money(high)}.`;
    return {
      verdict: 'UNKNOWN',
      headline: "Can't tell yet",
      detail: `We don't have a price for this exact item, so we can't say if ${money(tag)} is a good deal.${range}`,
      claimedPct: was > tag ? Math.round(((was - tag) / was) * 100) : null,
      realPct: null,
      wasLooksInflated: false,
    };
  }

  const claimedPct = was > tag ? Math.round(((was - tag) / was) * 100) : null;
  const realPct = typical ? Math.round(((typical - tag) / typical) * 100) : null;
  // The crossed-out price is well above anything SwiftScan expects this product to cost.
  const wasLooksInflated = was > tag && ceiling > 0 && was > ceiling * 1.1;

  let verdict: SaleVerdict;
  if (great && tag <= great) verdict = 'GREAT';
  // Without a great-deal price, judge by how far below typical it is.
  else if (!great && typical && tag <= typical * 0.75) verdict = 'GREAT';
  else if (good && tag <= good) verdict = 'GOOD';
  else if (!good && typical && tag <= typical * 0.9) verdict = 'GOOD';
  else if (typical && tag <= typical * 1.05) verdict = 'FAIR';
  else verdict = 'HIGH';
  if (wasLooksInflated && (verdict === 'FAIR' || verdict === 'HIGH')) verdict = 'INFLATED';

  const inflatedNote = wasLooksInflated
    ? ` The "was" price of ${money(was)} looks high compared with what SwiftScan expects (up to about ${money(ceiling)}), so the advertised ${claimedPct}% off may overstate the saving.`
    : '';
  const vs = realPct === null ? '' : realPct >= 0 ? ` That is about ${realPct}% below SwiftScan's typical price of ${money(typical)}.` : ` That is about ${Math.abs(realPct)}% above SwiftScan's typical price of ${money(typical)}.`;

  const resaleNote = input.resaleOnly ? ' That is based on resale asking prices, not store prices.' : '';
  const out = (headline: string, detail: string): SaleCheckResult => ({ verdict, headline, detail: detail + resaleNote, claimedPct, realPct, wasLooksInflated });

  switch (verdict) {
    case 'GREAT':
      return out('Great deal', `${great ? `${money(tag)} is at or below SwiftScan's great-deal price of ${money(great)}.` : `${money(tag)} is well below what this usually costs.`}${vs}${inflatedNote}`);
    case 'GOOD':
      return out('Good deal', `${good ? `${money(tag)} is at or below SwiftScan's good price of ${money(good)}.` : `${money(tag)} is below what this usually costs.`}${vs}${inflatedNote}`);
    case 'FAIR':
      return out('About normal', `${money(tag)} is close to what SwiftScan expects this to cost.${vs}${good ? ` A good price would be ${money(good)} or less.` : ''}`);
    case 'INFLATED':
      return out('Sale looks inflated', `${money(tag)} is not a bargain by SwiftScan's estimate.${vs}${inflatedNote}${good ? ` A good price would be ${money(good)} or less.` : ''}`);
    default:
      return out('Not a good deal', `${money(tag)} is above what SwiftScan expects.${vs}${good ? ` A good price would be ${money(good)} or less.` : ''}`);
  }
}

/** The comparison prices from a scan result. */
export function saleInputFromScan(r: {
  msrp?: number;
  goodPrice?: number;
  greatDealPrice?: number;
  historicalPriceRange?: { averagePrice?: number; highestPrice?: number };
  priceSearch?: string;
  priceComparison?: { price?: number; dealTag?: string }[];
}): Omit<SaleCheckInput, 'tagPrice' | 'wasPrice'> {
  const tagged = (tag: string) => (r.priceComparison || []).filter((p) => p.dealTag === tag && pos(p.price)).map((p) => p.price as number);
  return {
    msrp: r.msrp,
    goodPrice: r.goodPrice,
    greatDealPrice: r.greatDealPrice,
    averagePrice: r.historicalPriceRange?.averagePrice,
    highestPrice: r.historicalPriceRange?.highestPrice,
    similarPrices: tagged('Similar item'),
    resaleOnly: r.priceSearch === 'found' && !tagged('Found online').length,
  };
}
