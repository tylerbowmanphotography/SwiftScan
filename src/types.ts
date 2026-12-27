export type PriceRating = 'OVERPRICED' | 'FAIR' | 'GOOD_DEAL' | 'STEAL';

export type ReviewSentiment = 'OVERWHELMINGLY_POSITIVE' | 'POSITIVE' | 'MIXED' | 'NEGATIVE';

export interface KeySpec {
  label: string;
  value: string;
}

export interface ProductReview {
  author: string;
  source: string;
  rating: number;
  comment: string;
  date: string;
}

export interface RetailerPrice {
  retailer: string;
  /** Omitted when we don't have a real price for this store. */
  price?: number;
  inStock: boolean;
  dealTag?: string;
  url?: string;
}

export interface HistoricalPriceRange {
  lowestEver?: number;
  averagePrice?: number;
  highestPrice?: number;
}

export interface PriceHistoryPoint {
  t: number;
  price: number;
}

export interface ProductIdentification {
  /** How the product was identified. Only 'database' is a verified match. */
  method: 'database' | 'photo' | 'search' | 'correction';
  verified: boolean;
  source?: string;
  upc?: string;
  imageUrl?: string;
}

export interface UnidentifiedBarcode {
  barcode: string;
  message: string;
  lookupIncomplete?: boolean;
}

export interface ProductScanResult {
  priceHistory?: { checks: number; since?: number; low?: number; high?: number; points?: PriceHistoryPoint[] };
  productName: string;
  brand: string;
  category: string;
  confidence?: number;
  summary: string;
  /** Omitted when the scan had no real price. Never a placeholder. */
  msrp?: number;
  goodPrice?: number;
  greatDealPrice?: number;
  priceRating?: PriceRating;
  /** Result of the follow-up price search. Absent when it hasn't run. */
  priceSearch?: 'found' | 'similar' | 'none';
  /** Photo scan whose prices are only the AI's guess until the search runs. */
  pricesPending?: boolean;
  priceAdvice: string;
  /** Only present when backed by a real source; the app has none yet, so normally omitted. */
  rating?: number;
  totalReviewsCount?: number;
  /** Average star rating read from a page Google Search cited. Omitted when it was not grounded. */
  starRating?: { stars: number; count?: number; source: string; sourceUrl: string };
  reviewSentiment?: ReviewSentiment;
  identification?: ProductIdentification;
  pricesAreEstimates?: boolean;
  pros: string[];
  cons: string[];
  keySpecs: KeySpec[];
  topReviews: ProductReview[];
  priceComparison: RetailerPrice[];
  historicalPriceRange?: HistoricalPriceRange;
  verdict: string;
  geminiDescription?: string;
  /** Public price-check page, set by the server after a scan. */
  shareUrl?: string;
  /**
   * Prices recorded from completed scans of this product.
   * Present only when at least two real observations exist. Never seeded.
   */
  observedPrices?: { min: number; avg: number; max: number; count: number; days: number };
}

export interface ProductQAMessage {
  id: string;
  sender: 'user' | 'gemini';
  text: string;
  timestamp: number;
}

export interface SavedScanItem {
  id: string;
  timestamp: number;
  thumbnailUrl?: string;
  scanResult: ProductScanResult;
  userNotes?: string;
  scanType?: 'barcode' | 'camera' | 'search' | 'preset';
  isBookmarked?: boolean;
  tags?: string[];
  targetPrice?: number;
}

export interface SampleProductPreset {
  id: string;
  name: string;
  brand: string;
  category: string;
  imageUrl: string;
  description: string;
}

/** /api/coupons — coupons found by web search for a scanned product. */
export interface Coupon {
  store: string;
  title: string;
  kind: 'code' | 'deal' | 'store_coupon' | 'manufacturer' | 'rebate';
  code?: string;
  expires?: string;
  sourceUrl: string;
  sourceDomain: string;
}

export interface CouponSearch {
  coupons: Coupon[];
  links: { label: string; url: string }[];
  searched: boolean;
}
