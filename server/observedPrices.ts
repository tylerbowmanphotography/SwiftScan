/**
 * Records prices a completed scan actually returned. No model calls.
 * With no KV/Redis, this does nothing and the response omits history.
 */
import { getStore, type Store } from "./db";
import {
  PRICE_OBS_MAX,
  PRICE_OBS_TTL_SEC,
  appendObservations,
  observationKey,
  observedPricesFromScan,
  summarizeObservations,
  type ObservedPriceStats,
  type PriceObservation,
} from "../src/utils/priceStats";

const storageKey = (productKey: string) => `pobs:v1:${productKey}`;

export async function recordObservedPrices(
  store: Store | null,
  productKey: string | null,
  scan: { priceComparison?: { price?: number | null }[] | null; goodPrice?: number | null },
  now = Date.now(),
): Promise<ObservedPriceStats | null> {
  if (!store || !productKey) return null;
  const prices = observedPricesFromScan(scan);
  if (!prices.length) return null;
  try {
    const key = storageKey(productKey);
    const existing = ((await store.get<PriceObservation[]>(key)) || []).filter((point) => point && point.price > 0 && point.t > 0);
    const next = appendObservations(existing, prices, now);
    if (next.length !== existing.length) {
      await store.set(key, next.slice(-PRICE_OBS_MAX), { ex: PRICE_OBS_TTL_SEC });
    }
    return summarizeObservations(next);
  } catch (err: any) {
    console.warn("Observed price history failed:", err?.message || err);
    return null;
  }
}

export async function attachObservedPrices<T extends { productName?: string; identification?: { upc?: string }; priceComparison?: { price?: number | null }[] | null; goodPrice?: number | null }>(
  data: T,
  upc?: string,
): Promise<T & { observedPrices?: ObservedPriceStats }> {
  const stats = await recordObservedPrices(getStore(), observationKey(upc || data?.identification?.upc, data?.productName), data);
  return stats ? { ...data, observedPrices: stats } : data;
}
