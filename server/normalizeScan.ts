import { orderPriceTiers, readPrice } from "../src/utils/prices";

export interface ScanIdentification {
  method: "database" | "photo" | "search" | "correction";
  verified: boolean;
  source?: string;
  upc?: string;
  imageUrl?: string;
}

export interface ScanGroundTruth {
  name?: string;
  brand?: string;
  category?: string;
  imageUrl?: string;
  source?: string;
}

const RATINGS = ["STEAL", "GOOD_DEAL", "FAIR", "OVERPRICED"] as const;

function retailerSearchLinks(name: string) {
  const q = encodeURIComponent(name);
  return [
    { retailer: "Amazon", inStock: true, url: `https://www.amazon.com/s?k=${q}` },
    { retailer: "Walmart", inStock: true, url: `https://www.walmart.com/search?q=${q}` },
    { retailer: "Target", inStock: true, url: `https://www.target.com/s?searchTerm=${q}` },
  ];
}

function cleanComparison(raw: unknown, name: string) {
  const rows = Array.isArray(raw) ? raw : [];
  const cleaned = rows
    .map((p: any) => {
      const retailer = String(p?.retailer || "").trim();
      if (!retailer) return null;
      const price = readPrice(p?.price);
      return {
        retailer,
        ...(price != null ? { price } : {}),
        inStock: p?.inStock !== false,
        ...(p?.dealTag ? { dealTag: String(p.dealTag) } : {}),
        url: p?.url ? String(p.url) : `https://www.google.com/search?q=${encodeURIComponent(name + " " + retailer)}`,
      };
    })
    .filter(Boolean);
  return cleaned.length > 0 ? cleaned : retailerSearchLinks(name);
}

function cleanHistory(raw: unknown) {
  if (!raw || typeof raw !== "object") return undefined;
  const row = raw as { lowestEver?: unknown; averagePrice?: unknown; highestPrice?: unknown };
  const lowestEver = readPrice(row.lowestEver);
  const averagePrice = readPrice(row.averagePrice);
  const highestPrice = readPrice(row.highestPrice);
  if (lowestEver == null && averagePrice == null && highestPrice == null) return undefined;
  const known = [lowestEver, averagePrice, highestPrice].filter((n): n is number => n != null).sort((a, b) => a - b);
  const range: { lowestEver?: number; averagePrice?: number; highestPrice?: number } = {};
  if (lowestEver != null) range.lowestEver = known[0];
  if (highestPrice != null) range.highestPrice = known[known.length - 1];
  if (averagePrice != null) range.averagePrice = averagePrice;
  if (range.lowestEver != null && range.highestPrice != null && range.averagePrice != null) {
    range.averagePrice = Math.min(range.highestPrice, Math.max(range.lowestEver, range.averagePrice));
  }
  return range;
}

/**
 * Normalize a model scan. Prices are passed through only when the model actually
 * returned a number. Missing prices stay omitted (no $29.99, no 85%/70% fill-ins).
 */
export function normalizeProductScanResult(
  raw: any,
  fallbackQuery: string,
  identification: ScanIdentification,
  groundTruth?: ScanGroundTruth | null,
  starRating?: { rating: number; reviewCount?: number; source: string; sourceUrl: string } | null,
): any {
  if (!raw || typeof raw !== "object") {
    throw new Error("AI response was not a product object");
  }

  const name = String(groundTruth?.name || raw.productName || raw.name || fallbackQuery || "Scanned Product").trim();
  const brand = String(groundTruth?.brand || raw.brand || "Unknown brand").trim();
  const category = String(groundTruth?.category || raw.category || "General Retail").trim();

  const tiers = orderPriceTiers(readPrice(raw.msrp), readPrice(raw.goodPrice), readPrice(raw.greatDealPrice));
  // A rating with no price behind it means nothing, so it is dropped.
  const hasPrice = tiers.msrp != null || tiers.goodPrice != null || tiers.greatDealPrice != null;
  const priceRating = hasPrice && RATINGS.includes(raw.priceRating) ? raw.priceRating : undefined;

  const pros = Array.isArray(raw.pros) ? raw.pros.map((p: any) => String(p)).filter(Boolean) : [];
  const cons = Array.isArray(raw.cons) ? raw.cons.map((c: any) => String(c)).filter(Boolean) : [];

  const keySpecs = Array.isArray(raw.keySpecs) && raw.keySpecs.length > 0
    ? raw.keySpecs.map((s: any) => ({ label: String(s.label || "Specification"), value: String(s.value || "Standard") }))
    : [
        { label: "Category", value: category },
        { label: "Brand", value: brand },
      ];

  let confidence: number | undefined;
  if (identification.method === "photo") {
    const c = typeof raw.confidence === "number" && !isNaN(raw.confidence) ? raw.confidence : 0.5;
    confidence = Math.min(0.7, Math.max(0.1, c > 1 ? c / 100 : c));
  }

  const finalIdentification: ScanIdentification = { ...identification };
  if (groundTruth?.imageUrl) finalIdentification.imageUrl = groundTruth.imageUrl;

  const history = cleanHistory(raw.historicalPriceRange);

  return {
    productName: name,
    brand,
    category,
    ...(confidence != null ? { confidence } : {}),
    identification: finalIdentification,
    pricesAreEstimates: true,
    summary: String(raw.summary || `${name} (${brand}) in ${category}.`),
    geminiDescription: String(raw.geminiDescription || raw.summary || `${name} (${brand}).`),
    ...(tiers.msrp != null ? { msrp: tiers.msrp } : {}),
    ...(tiers.goodPrice != null ? { goodPrice: tiers.goodPrice } : {}),
    ...(tiers.greatDealPrice != null ? { greatDealPrice: tiers.greatDealPrice } : {}),
    ...(priceRating ? { priceRating } : {}),
    priceAdvice: String(raw.priceAdvice || "Prices are shown only when we have an estimate. Check the retailer links for current prices."),
    pros,
    cons,
    keySpecs,
    topReviews: [],
    priceComparison: cleanComparison(raw.priceComparison, name),
    ...(history ? { historicalPriceRange: history } : {}),
    verdict: String(raw.verdict || "Verify the product and the current price at the retailer before buying."),
    // Attached only after a grounded citation check. The model's raw rating is never copied through.
    ...(starRating
      ? { starRating: { stars: starRating.rating, count: starRating.reviewCount, source: starRating.source, sourceUrl: starRating.sourceUrl } }
      : {}),
  };
}
