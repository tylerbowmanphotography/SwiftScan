/**
 * Observed prices from completed scans, and the deal-meter math.
 * Nothing here invents or seeds prices. A copy lives in mobile/src/lib/priceStats.ts; keep them identical.
 */

export interface PriceObservation {
  t: number;
  price: number;
}

export interface ObservedPriceStats {
  min: number;
  avg: number;
  max: number;
  count: number;
  days: number;
}

export interface DealMeter {
  /** 0 is the lowest recorded price, 1 is the highest. */
  position: number;
  label: string;
}

export const PRICE_OBS_MAX = 80;
export const PRICE_OBS_TTL_SEC = 400 * 86400;
const DEDUPE_MS = 12 * 3600_000;
const DAY_MS = 24 * 3600_000;
const MAX_PRICE = 100_000;

export const cents = (n: number) => Math.round(n * 100) / 100;

function realPrice(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > MAX_PRICE) return null;
  return cents(value);
}

/** UPC/EAN with a leading zero collapsed so the same barcode shares one history. */
export function normalizeUpc(raw: string | null | undefined): string | null {
  let digits = String(raw || '').replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 14) return null;
  if (digits.length === 13 && digits.startsWith('0')) digits = digits.slice(1);
  else if (digits.length === 14 && digits.startsWith('00')) digits = digits.slice(2);
  else if (digits.length === 14 && digits.startsWith('0')) digits = digits.slice(1);
  return digits.length >= 8 ? digits : null;
}

/** Redis/KV key: normalized UPC when we have one, otherwise the product name. */
export function observationKey(upc: string | null | undefined, productName: string | null | undefined): string | null {
  const code = normalizeUpc(upc);
  if (code) return `u:${code}`;
  const name = String(productName || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (name.length < 3) return null;
  return `n:${name.slice(0, 140)}`;
}

/**
 * Prices this scan actually returned.
 * Store rows win. The fair-price estimate is recorded only when the scan listed no store price.
 */
export function observedPricesFromScan(result: {
  priceComparison?: { price?: number | null }[] | null;
  goodPrice?: number | null;
}): number[] {
  const fromStores: number[] = [];
  for (const row of result.priceComparison || []) {
    const price = realPrice(row?.price);
    if (price != null && !fromStores.includes(price)) fromStores.push(price);
  }
  if (fromStores.length) return fromStores;
  const good = realPrice(result.goodPrice);
  return good != null ? [good] : [];
}

/** Lowest store price on this scan, or the fair-price estimate when no store price was listed. */
export function currentDealPrice(result: {
  priceComparison?: { price?: number | null }[] | null;
  goodPrice?: number | null;
}): number | null {
  const stores = observedPricesFromScan({ priceComparison: result.priceComparison, goodPrice: null });
  if (stores.length) return Math.min(...stores);
  return realPrice(result.goodPrice);
}

/**
 * Add this scan's prices. The same price inside 12 hours is not stored again,
 * so a cache hit cannot inflate the count. Different prices always count.
 */
export function appendObservations(existing: PriceObservation[], prices: number[], now = Date.now()): PriceObservation[] {
  const points = existing
    .filter((p) => p && typeof p.t === 'number' && p.t > 0 && realPrice(p.price) != null)
    .map((p) => ({ t: p.t, price: cents(p.price) }));
  for (const raw of prices) {
    const price = realPrice(raw);
    if (price == null) continue;
    const recentSame = points.some((p) => p.price === price && now >= p.t && now - p.t < DEDUPE_MS);
    if (recentSame) continue;
    points.push({ t: now, price });
  }
  return points.slice(-PRICE_OBS_MAX);
}

/** Null until two real observations exist. Days is the span between the oldest and newest, at least 1. */
export function summarizeObservations(points: PriceObservation[]): ObservedPriceStats | null {
  const clean = points.filter((p) => p && realPrice(p.price) != null && p.t > 0);
  if (clean.length < 2) return null;
  const prices = clean.map((p) => cents(p.price));
  const times = clean.map((p) => p.t);
  const span = Math.max(...times) - Math.min(...times);
  return {
    min: Math.min(...prices),
    avg: cents(prices.reduce((sum, price) => sum + price, 0) / prices.length),
    max: Math.max(...prices),
    count: clean.length,
    days: Math.max(1, Math.ceil(span / DAY_MS)),
  };
}

function near(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(0.01, Math.abs(b) * 0.005);
}

/** Where the current price sits against recorded history. Null when there is no real price or fewer than 2 observations. */
export function dealMeter(current: number | null | undefined, stats: ObservedPriceStats | null | undefined): DealMeter | null {
  if (!stats || stats.count < 2) return null;
  const price = realPrice(current);
  if (price == null) return null;
  const { min, avg, max, days } = stats;
  if (!(min > 0) || !(max > 0) || !(avg > 0)) return null;
  const span = max - min;
  const position = span > 0 ? Math.max(0, Math.min(1, (price - min) / span)) : 0.5;
  const dayWord = days === 1 ? 'day' : 'days';
  let label: string;
  if (price <= min || near(price, min)) label = `Lowest seen in ${days} ${dayWord}`;
  else if (price >= max || near(price, max)) label = `Highest seen in ${days} ${dayWord}`;
  else if (price < avg) {
    const pct = Math.round(((avg - price) / avg) * 100);
    label = pct >= 1 ? `${pct}% below average` : 'About average';
  } else if (price > avg) {
    const pct = Math.round(((price - avg) / avg) * 100);
    label = pct >= 1 ? `${pct}% above average` : 'About average';
  } else label = 'About average';
  return { position, label };
}
