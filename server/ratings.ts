/**
 * Real star ratings for a product, found with Google Search grounding. A rating is kept only when
 * it cites a page that Google Search actually returned. Nothing is ever estimated by the model.
 */
import { domainOf } from "./coupons";

export interface ProductRating {
  rating: number; // 1.0 to 5.0
  reviewCount?: number;
  source: string; // site name, e.g. "Amazon"
  sourceUrl: string;
}

export function ratingCacheKey(productName: string, brand?: string): string {
  return `${productName} | ${brand || ""}`.trim().toLowerCase().replace(/\s+/g, " ");
}

export function buildRatingPrompt(productName: string, brand?: string): string {
  return `Search the web for the real customer star rating of this exact product:
- Product: ${productName}
- Brand: ${brand || "unknown"}

You MUST run at least one Google Search for "${productName} reviews rating" before answering, even if you think you know the answer. Open or read a major retailer or review page (Amazon, Best Buy, Walmart, Target, Home Depot, etc.) for this exact product, and base the answer only on what those results show.
Rules:
- Only report a rating you actually read on a web page in your search results, and give that page's exact URL.
- The rating must be for this product, not a different model or a similar item.
- If you cannot find a real rating, return null. Never estimate or invent a rating or review count.

Reply with ONLY this JSON, no other text:
{"rating":4.6,"reviewCount":12430,"source":"site name","sourceUrl":"https://... page where you read it"}
or {"rating":null}`;
}

/** Step 1: a plain search question (models skip search when the prompt asks for JSON up front). */
export function buildRatingSearchPrompt(productName: string, brand?: string): string {
  return `What is the average customer star rating and the number of customer reviews for ${productName}${brand ? ` by ${brand}` : ""} on Amazon, Best Buy, Walmart or Target right now? Search the web and name the page you read it on, with its URL. If you cannot find it on a page, say you could not find it.`;
}

/** Step 2: turn the search answer into JSON. No search, no new facts. */
export function buildRatingFormatPrompt(productName: string, searchAnswer: string, sites: string[]): string {
  return `Product: ${productName}
Search answer:
"""
${searchAnswer.slice(0, 2500)}
"""
Sites the search returned: ${sites.join(", ") || "none"}

Copy the rating from the search answer into JSON. Use only numbers and a page URL that appear in the answer. If the answer does not give a star rating and a review count for this exact product, reply {"rating":null}. Do not add or guess anything.
Reply with ONLY this JSON:
{"rating":4.6,"reviewCount":12430,"source":"site name","sourceUrl":"https://... page URL from the answer"}
or {"rating":null}`;
}

function sameSite(domain: string, allowed: Set<string>): boolean {
  for (const a of allowed) if (domain === a || domain.endsWith("." + a) || a.endsWith("." + domain)) return true;
  return false;
}

/**
 * Rating block from a price-check JSON object.
 * Accepts `{ stars, count, source, sourceUrl }` or the standalone rating shape.
 * A missing block becomes a rating of null, which cleanRating drops.
 */
export function embeddedRatingInput(raw: any): any {
  if (!raw || typeof raw !== "object") return null;
  const block = raw.rating && typeof raw.rating === "object" ? raw.rating : raw;
  const stars = typeof block.stars === "number" ? block.stars : block.rating;
  return {
    rating: stars,
    reviewCount: typeof block.count === "number" ? block.count : block.reviewCount,
    source: block.source,
    sourceUrl: typeof block.sourceUrl === "string" ? block.sourceUrl : block.url,
  };
}

/** Keep a rating from the price call only when it cites a page Google actually returned. */
export function cleanEmbeddedRating(raw: any, allowed: Set<string>, redirects: Map<string, string> = new Map()): ProductRating | null {
  return cleanRating(embeddedRatingInput(raw), allowed, redirects);
}

/** Validate the model's answer. Returns null unless it is a plausible rating from a grounded page. */
export function cleanRating(raw: any, allowed: Set<string>, redirects: Map<string, string> = new Map()): ProductRating | null {
  if (!raw || typeof raw !== "object") return null;
  const rating = typeof raw.rating === "number" ? raw.rating : Number.NaN;
  if (!Number.isFinite(rating) || rating < 1 || rating > 5) return null;
  const url = typeof raw.sourceUrl === "string" ? raw.sourceUrl.trim() : "";
  const rawDomain = domainOf(url);
  const isRedirect = !!rawDomain && rawDomain.endsWith("vertexaisearch.cloud.google.com");
  const domain = isRedirect ? redirects.get(url) ?? null : rawDomain;
  if (!domain || allowed.size === 0 || !sameSite(domain, allowed)) return null;
  const count = typeof raw.reviewCount === "number" && Number.isInteger(raw.reviewCount) && raw.reviewCount > 0 ? raw.reviewCount : undefined;
  const source = String(raw.source || domain).trim().slice(0, 40) || domain;
  return { rating: Math.round(rating * 10) / 10, reviewCount: count, source, sourceUrl: url };
}
