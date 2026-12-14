const MAX_PRICE = 100_000;

/** A real positive price, in cents. Missing, zero, and junk become null. Never invents a fallback. */
export function readPrice(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(n) || n <= 0 || n > MAX_PRICE) return null;
  return Math.round(n * 100) / 100;
}

export interface PriceTiers {
  /** Typical / list price. Highest of the prices we actually have. */
  msrp: number | null;
  /** Good deal. Never above typical, never below a great deal. */
  goodPrice: number | null;
  /** Great deal. The lowest of the prices we actually have. */
  greatDealPrice: number | null;
}

/**
 * Put known prices into Typical >= Good deal >= Great deal.
 * A missing price stays null. Nothing is filled in with a percentage or a placeholder.
 */
export function orderPriceTiers(msrp: number | null, good: number | null, great: number | null): PriceTiers {
  const slots: (keyof PriceTiers)[] = [];
  if (msrp != null) slots.push("msrp");
  if (good != null) slots.push("goodPrice");
  if (great != null) slots.push("greatDealPrice");
  const values = [msrp, good, great].filter((n): n is number => n != null).sort((a, b) => b - a);
  const out: PriceTiers = { msrp: null, goodPrice: null, greatDealPrice: null };
  slots.forEach((key, i) => {
    out[key] = values[i];
  });
  return out;
}
