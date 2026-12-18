/**
 * Thrift / reseller math and marketplace links.
 * Pure functions: no network and no model calls.
 * A copy lives in mobile/src/lib/reseller.ts; keep the two in sync.
 */

export const BUY_ROI_PCT = 50;

export type FlipPlatform =
  | 'ebay'
  | 'poshmark'
  | 'mercari'
  | 'facebook_local'
  | 'facebook_shipped'
  | 'amazon'
  | 'depop'
  | 'whatnot'
  | 'etsy'
  | 'custom';

export interface PlatformPreset {
  id: FlipPlatform;
  label: string;
  shortLabel: string;
  /** Percent of the resale price. Custom uses the typed percent instead. */
  feePct: number;
  /** Flat fee added after the percent. eBay's $0.30 per order. */
  flatFee: number;
  /** Full sentence shown instead of the generic percent line. */
  hint?: string;
}

export const FLIP_PLATFORMS: PlatformPreset[] = [
  { id: 'ebay', label: 'eBay', shortLabel: 'eBay', feePct: 13.25, flatFee: 0.3 },
  { id: 'poshmark', label: 'Poshmark', shortLabel: 'Poshmark', feePct: 20, flatFee: 0 },
  { id: 'mercari', label: 'Mercari', shortLabel: 'Mercari', feePct: 10, flatFee: 0 },
  { id: 'facebook_local', label: 'FB Marketplace Local', shortLabel: 'FB Local', feePct: 0, flatFee: 0 },
  { id: 'facebook_shipped', label: 'FB Marketplace Shipped', shortLabel: 'FB Ship', feePct: 10, flatFee: 0 },
  { id: 'amazon', label: 'Amazon', shortLabel: 'Amazon', feePct: 15, flatFee: 0 },
  { id: 'depop', label: 'Depop', shortLabel: 'Depop', feePct: 3.3, flatFee: 0.45, hint: 'Depop Payments is 3.3% + $0.45 of the resale price. Boosted Listings are not included. Shipping you pay comes off after that.' },
  { id: 'whatnot', label: 'Whatnot', shortLabel: 'Whatnot', feePct: 10.9, flatFee: 0.3, hint: 'Whatnot is an 8% commission plus 2.9% + $0.30 payment processing, both on the resale price. A lower category rate is not included. Shipping you pay comes off after that.' },
  { id: 'etsy', label: 'Etsy', shortLabel: 'Etsy', feePct: 9.5, flatFee: 0.45, hint: 'Etsy is 6.5% plus 3% + $0.45 for the listing and payment fee, on the resale price. Offsite Ads are not included. Shipping you pay comes off after that.' },
  { id: 'custom', label: 'Custom %', shortLabel: 'Custom', feePct: 0, flatFee: 0 },
];

export const DEFAULT_FLIP_PLATFORM: FlipPlatform = 'ebay';

const MAX_MONEY = 100_000;

export function platformById(id: unknown): PlatformPreset | null {
  if (typeof id !== 'string') return null;
  return FLIP_PLATFORMS.find((p) => p.id === id) ?? null;
}

/** A non-negative dollar amount. Zero is allowed (a free item, or $0 shipping). */
export function readCost(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(n) || n < 0 || n > MAX_MONEY) return null;
  return Math.round(n * 100) / 100;
}

/** A positive resale price. Zero and blanks stay unknown. */
export function readResale(value: unknown): number | null {
  const n = readCost(value);
  if (n == null || n <= 0) return null;
  return n;
}

/** Custom fee percent, 0 through 100. */
export function readFeePct(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(n) || n < 0 || n > 100) return null;
  return Math.round(n * 100) / 100;
}

export const ROI_TARGET_MIN = 10;
export const ROI_TARGET_MAX = 200;
export const ROI_TARGET_CHIPS = [30, 50, 100] as const;

/** Target return for the max-offer price. Missing or junk values stay at the 50% buy line. */
export function clampTargetRoi(value: unknown): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(n)) return BUY_ROI_PCT;
  return Math.min(ROI_TARGET_MAX, Math.max(ROI_TARGET_MIN, Math.round(n)));
}

export interface FlipQuoteInput {
  buyCost?: number | null;
  resale?: number | null;
  shipping?: number | null;
  platform?: FlipPlatform | string | null;
  customFeePct?: number | null;
  /** Return used only for max buy. Omit it to keep the 50% buy line. */
  targetRoiPct?: number | null;
}

export type FlipVerdict = 'buy' | 'negotiate' | 'pass';

export interface FlipQuote {
  platform: FlipPlatform;
  platformLabel: string;
  feePct: number;
  buyCost: number | null;
  resale: number | null;
  shipping: number;
  /** Platform fee for one unit. Null until there is a resale price. */
  fees: number | null;
  netProfit: number | null;
  roiPct: number | null;
  /** Null until a buy cost is entered. An empty buy cost is not a Pass. */
  verdict: FlipVerdict | null;
  /** Highest buy cost that still earns a Buy (ROI at or above 50%). */
  maxBuy: number | null;
}

export interface FlipDraft {
  buyCost: number | null;
  resalePrice: number | null;
  platform: FlipPlatform;
  shipping: number | null;
  customFeePct: number | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const floor2 = (n: number) => Math.floor(n * 100 + 1e-8) / 100;

function verdictFor(net: number, roi: number | null, buy: number): FlipVerdict {
  if (!(net > 0)) return 'pass';
  if (!(buy > 0)) return 'buy';
  if (roi != null && roi + 1e-9 >= BUY_ROI_PCT) return 'buy';
  return 'negotiate';
}

/**
 * One item's flip.
 * Fees come only from the platform preset (or the custom percent) plus shipping the caller typed.
 * Nothing is filled in when the resale price is missing.
 */
export function quoteFlip(input: FlipQuoteInput): FlipQuote {
  const preset = platformById(input.platform) ?? platformById(DEFAULT_FLIP_PLATFORM)!;
  const customPct = readFeePct(input.customFeePct);
  const feePct = preset.id === 'custom' ? (customPct ?? 0) : preset.feePct;
  const flat = preset.id === 'custom' ? 0 : preset.flatFee;
  const resale = readResale(input.resale);
  const buy = readCost(input.buyCost);
  const shipping = readCost(input.shipping) ?? 0;
  const fees = resale == null ? null : round2(resale * (feePct / 100) + flat);
  const pocket = resale == null || fees == null ? null : round2(resale - fees - shipping);
  const targetRoi = input.targetRoiPct == null ? BUY_ROI_PCT : clampTargetRoi(input.targetRoiPct);
  const maxBuy = pocket == null ? null : pocket <= 0 ? null : floor2(pocket / (1 + targetRoi / 100)) || null;
  const net = buy == null || pocket == null ? null : round2(pocket - buy);
  const roi = net == null || buy == null || !(buy > 0) ? null : Math.round((net / buy) * 1000) / 10;
  return {
    platform: preset.id,
    platformLabel: preset.label,
    feePct,
    buyCost: buy,
    resale,
    shipping,
    fees,
    netProfit: net,
    roiPct: roi,
    verdict: net == null || buy == null ? null : verdictFor(net, roi, buy),
    maxBuy,
  };
}

export interface HaulRow {
  productName: string;
  quantity: number;
  buyCost?: number | null;
  resale?: number | null;
  shipping?: number | null;
  platform?: FlipPlatform | string | null;
  customFeePct?: number | null;
}

export interface HaulSummary {
  itemCount: number;
  buyTotal: number | null;
  resaleTotal: number | null;
  netTotal: number | null;
  bestFlip: { productName: string; netProfit: number } | null;
}

/** Live haul totals. Rows missing a price are left out of that total, never counted as $0. */
export function summarizeHaul(rows: HaulRow[]): HaulSummary {
  let itemCount = 0;
  let buySum = 0;
  let buyLines = 0;
  let resaleSum = 0;
  let resaleLines = 0;
  let netSum = 0;
  let netLines = 0;
  let best: { productName: string; netProfit: number } | null = null;

  for (const row of rows) {
    const quantity = Number.isFinite(row.quantity) && row.quantity > 0 ? Math.round(row.quantity) : 1;
    itemCount += quantity;
    const quote = quoteFlip(row);
    if (quote.buyCost != null) {
      buySum += quote.buyCost * quantity;
      buyLines++;
    }
    if (quote.resale != null) {
      resaleSum += quote.resale * quantity;
      resaleLines++;
    }
    if (quote.netProfit != null) {
      const lineNet = round2(quote.netProfit * quantity);
      netSum += lineNet;
      netLines++;
      if (lineNet > 0 && (!best || lineNet > best.netProfit)) {
        best = { productName: row.productName, netProfit: lineNet };
      }
    }
  }

  return {
    itemCount,
    buyTotal: buyLines > 0 ? round2(buySum) : null,
    resaleTotal: resaleLines > 0 ? round2(resaleSum) : null,
    netTotal: netLines > 0 ? round2(netSum) : null,
    bestFlip: best,
  };
}

/** eBay Partner Network campaign id. Anything else is ignored so it cannot land in a URL. */
export function cleanCampaignId(raw: unknown): string {
  const v = typeof raw === 'string' ? raw.trim() : '';
  return /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v : '';
}

/** Standard eBay Partner Network query params, including SwiftScan's custom id. */
export function applyEbayPartner(url: URL, campaignId: string): void {
  const id = cleanCampaignId(campaignId);
  if (!id) return;
  url.searchParams.set('mkcid', '1');
  url.searchParams.set('mkrid', '711-53200-19255-0');
  url.searchParams.set('siteid', '0');
  url.searchParams.set('campid', id);
  url.searchParams.set('customid', 'swiftscan');
  url.searchParams.set('toolid', '10001');
  url.searchParams.set('mkevt', '1');
}

/** Sold and completed eBay listings for a scanned name. Clean URL when no campaign id is set. */
export function ebaySoldUrl(query: string, campaignId?: string | null): string {
  const url = new URL('https://www.ebay.com/sch/i.html');
  url.searchParams.set('_nkw', query.trim());
  url.searchParams.set('LH_Sold', '1');
  url.searchParams.set('LH_Complete', '1');
  applyEbayPartner(url, campaignId || '');
  return url.toString();
}

export function ebaySearchUrl(query: string, campaignId?: string | null): string {
  const url = new URL('https://www.ebay.com/sch/i.html');
  url.searchParams.set('_nkw', query.trim());
  applyEbayPartner(url, campaignId || '');
  return url.toString();
}

export function mercariSearchUrl(query: string): string {
  return `https://www.mercari.com/search/?keyword=${encodeURIComponent(query.trim())}`;
}

export function poshmarkSearchUrl(query: string): string {
  return `https://poshmark.com/search?query=${encodeURIComponent(query.trim())}&type=listings`;
}

export interface ResellerListingInput {
  productName: string;
  brand?: string;
  specs?: { label: string; value: string }[];
  goodPrice?: number | null;
  msrp?: number | null;
  greatDealPrice?: number | null;
}

const money = (n: number) => `$${n.toFixed(2)}`;

/** Title plus a short bulleted description, ready to paste into a marketplace listing. */
export function buildResellerListing(input: ResellerListingInput): string {
  const name = input.productName.trim();
  const brand = input.brand?.trim() || '';
  const title = brand && name && !name.toLowerCase().includes(brand.toLowerCase()) ? `${brand} ${name}` : name;
  const lines: string[] = [title];
  const bullets: string[] = [];
  if (brand) bullets.push(`Brand: ${brand}`);
  for (const spec of input.specs || []) {
    const label = spec.label?.trim();
    const value = spec.value?.trim();
    if (!label || !value) continue;
    bullets.push(`${label}: ${value}`);
    if (bullets.length >= 6) break;
  }
  const prices = [input.greatDealPrice, input.goodPrice, input.msrp]
    .map((n) => readResale(n))
    .filter((n): n is number => n != null);
  const unique = [...new Set(prices)];
  if (unique.length) {
    const low = Math.min(...unique);
    const high = Math.max(...unique);
    bullets.push(low === high ? `Suggested price: around ${money(low)}` : `Suggested price: ${money(low)}–${money(high)}`);
  }
  if (bullets.length) {
    lines.push('');
    for (const b of bullets) lines.push(`• ${b}`);
  }
  return lines.join('\n');
}

/** Resale prefill from a scan. Good-deal estimate first, then typical, then great-deal. Never invented. */
export function defaultResaleFromPrices(good?: number | null, msrp?: number | null, great?: number | null): number | null {
  return readResale(good) ?? readResale(msrp) ?? readResale(great);
}
