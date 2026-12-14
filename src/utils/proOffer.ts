/** Headline for the Go Pro modal. The limit line is only for zero scans left. */
export function upgradeHeadline(remaining: number | null | undefined): string {
  if (remaining === 0) return "You've hit today's free scan limit";
  return "Unlimited scans with SwiftScan Pro";
}

export interface ProPrice {
  amount: number;
  currency?: string | null;
  interval?: string | null;
}

export interface FormattedProPrice {
  amount: string;
  interval: string | null;
  /** Button text fragment, e.g. "$4.99/month". Comes from the server, not a hardcoded price. */
  label: string;
}

export function formatProPrice(price: ProPrice | null | undefined): FormattedProPrice | null {
  if (!price || !(price.amount > 0) || !Number.isFinite(price.amount)) return null;
  const currency = (price.currency || "usd").toUpperCase();
  let amount: string;
  try {
    amount = new Intl.NumberFormat("en-US", { style: "currency", currency }).format(price.amount);
  } catch {
    amount = `$${price.amount.toFixed(2)}`;
  }
  const interval = price.interval === "month" || price.interval === "year" || price.interval === "week" || price.interval === "day"
    ? price.interval
    : null;
  return { amount, interval, label: interval ? `${amount}/${interval}` : amount };
}

/** Integer savings percent comparing annual vs 12x monthly in the same currency, or null when not comparable. */
export function annualSavingsPct(
  monthly: ProPrice | null | undefined,
  annual: ProPrice | null | undefined,
): number | null {
  if (!monthly || !annual) return null;
  if (!Number.isFinite(monthly.amount) || monthly.amount <= 0) return null;
  if (!Number.isFinite(annual.amount) || annual.amount <= 0) return null;
  if (monthly.interval !== "month" || annual.interval !== "year") return null;
  const curA = (monthly.currency || "usd").toLowerCase();
  const curB = (annual.currency || "usd").toLowerCase();
  if (curA !== curB) return null;
  const yearlyMonthly = monthly.amount * 12;
  if (!(annual.amount < yearlyMonthly)) return null;
  const pct = Math.round(((yearlyMonthly - annual.amount) / yearlyMonthly) * 100);
  return pct > 0 ? pct : null;
}
