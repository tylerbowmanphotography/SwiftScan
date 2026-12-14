function positivePrice(value: unknown): boolean {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) && n > 0;
}

/**
 * A free scan is spent only when the response is a real product that includes a price.
 * Unknown barcodes (`found: false`) and empty successes do not count.
 */
export function countsAsBillableScan(body: unknown): boolean {
  if (!body || typeof body !== "object") return false;
  const b = body as { success?: unknown; found?: unknown; data?: unknown };
  if (b.success !== true || b.found === false) return false;
  const data = b.data;
  if (!data || typeof data !== "object") return false;
  const row = data as { productName?: unknown; msrp?: unknown; goodPrice?: unknown; greatDealPrice?: unknown; priceComparison?: unknown };
  const name = typeof row.productName === "string" ? row.productName.trim() : "";
  if (name.length < 2) return false;
  if ([row.msrp, row.goodPrice, row.greatDealPrice].some(positivePrice)) return true;
  if (Array.isArray(row.priceComparison) && row.priceComparison.some((p) => positivePrice((p as { price?: unknown })?.price))) return true;
  return false;
}
