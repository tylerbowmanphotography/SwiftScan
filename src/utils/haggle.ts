/**
 * Max offer for a flip: the highest buy price that still hits a target return
 * after the marketplace fee and shipping. A copy lives in mobile/src/lib/haggle.ts; keep them identical.
 */

export interface Marketplace {
  id: string;
  name: string;
  /** Seller fee as a fraction of the sale price. Typical rate used for the offer math, not a live quote. */
  feeRate: number;
  /** Flat fee taken from the payout, in dollars. */
  flatFee: number;
}

export const MARKETPLACES: readonly Marketplace[] = [
  { id: 'local', name: 'Local cash', feeRate: 0, flatFee: 0 },
  { id: 'facebook', name: 'Facebook (shipped)', feeRate: 0.05, flatFee: 0 },
  { id: 'ebay', name: 'eBay', feeRate: 0.1325, flatFee: 0.3 },
  { id: 'mercari', name: 'Mercari', feeRate: 0.1, flatFee: 0 },
  { id: 'poshmark', name: 'Poshmark', feeRate: 0.2, flatFee: 0 },
  { id: 'offerup', name: 'OfferUp', feeRate: 0.129, flatFee: 0 },
  { id: 'amazon', name: 'Amazon', feeRate: 0.15, flatFee: 0 },
];

export const COMPARE_MARKETPLACE_ID = 'ebay';
export const ROI_CHIPS = [30, 50, 100] as const;
export const ROI_SLIDER_MIN = 10;
export const ROI_SLIDER_MAX = 200;

const cents = (n: number) => Math.round(n * 100) / 100;

export function marketplaceById(id: string | null | undefined): Marketplace {
  return MARKETPLACES.find((m) => m.id === id) || MARKETPLACES[0];
}

export function clampRoiPercent(value: number): number {
  if (!Number.isFinite(value)) return 50;
  return Math.min(ROI_SLIDER_MAX, Math.max(ROI_SLIDER_MIN, Math.round(value)));
}

export interface MaxOfferInput {
  salePrice: number;
  feeRate: number;
  flatFee?: number;
  shipping?: number;
  /** Target return as a fraction. 0.5 is 50%. */
  targetRoi: number;
}

/**
 * offer = (sale × (1 − fee) − flat fee − shipping) / (1 + target return).
 * Null when the sale cannot cover fees, shipping, and a positive offer.
 */
export function maxOffer(input: MaxOfferInput): number | null {
  const sale = input.salePrice;
  const feeRate = input.feeRate;
  const flat = input.flatFee ?? 0;
  const shipping = input.shipping ?? 0;
  const roi = input.targetRoi;
  if (!(sale > 0) || !(sale <= 100_000)) return null;
  if (!(feeRate >= 0) || feeRate >= 1 || flat < 0 || shipping < 0 || !(roi >= 0) || roi > 20) return null;
  const payout = sale * (1 - feeRate) - flat - shipping;
  if (!(payout > 0)) return null;
  const offer = payout / (1 + roi);
  if (!(offer > 0)) return null;
  return cents(offer);
}

export function maxOfferForMarketplace(
  salePrice: number,
  marketplaceId: string,
  shipping: number,
  targetRoiPercent: number,
): number | null {
  const market = marketplaceById(marketplaceId);
  const pct = clampRoiPercent(targetRoiPercent);
  return maxOffer({
    salePrice,
    feeRate: market.feeRate,
    flatFee: market.flatFee,
    shipping: shipping > 0 ? shipping : 0,
    targetRoi: pct / 100,
  });
}
