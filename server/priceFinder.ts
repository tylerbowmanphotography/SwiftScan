/**
 * Finds prices when a scan came back without one. Looks in stores first, then (only if no store
 * had it) resale sites and similar items. Prices are kept only when they appear in the search
 * answer and name a site Google Search returned. eBay listings come from eBay's own API when
 * EBAY_CLIENT_ID and EBAY_CLIENT_SECRET are set.
 */
import { domainOf, type GroundedSources } from "./coupons";
import { readPrice } from "../src/utils/prices";
import type { FoundPrice, FoundPriceKind, FoundPrices } from "../src/utils/findPrices";

export type SearchStage = "store" | "resale" | "similar";
const MAX_ROWS = 6;

export const priceCacheKey = (productName: string, brand?: string) =>
  `${productName} | ${brand || ""}`.trim().toLowerCase().replace(/\s+/g, " ");

/** Step 1: a plain question. Models skip the search when the prompt asks for JSON up front. */
export function buildPriceSearchPrompt(stage: SearchStage, name: string, brand?: string): string {
  const item = `${name}${brand && !name.toLowerCase().includes(brand.toLowerCase()) ? ` by ${brand}` : ""}`;
  const end = "Search the web. List each price in US dollars with the site it is on. Only give prices you read in the search results. If you find none, say so.";
  if (stage === "resale") return `What are used or resale asking prices for ${item} on eBay, Poshmark, Mercari, Facebook Marketplace, ThredUp, The RealReal or Etsy right now? ${end}`;
  if (stage === "similar") return `I can't find a price for ${item}. What do the closest similar items (same brand and type if possible) cost in US stores right now? Name each item exactly. ${end}`;
  return `What does ${item} cost right now at US stores, such as the brand's own site, Amazon, Walmart, Target, Macy's, Best Buy or other retailers that carry it? It must be this exact product. ${end}`;
}

/** Step 2: turn the answer into JSON. No search, no new facts. */
export function buildPriceFormatPrompt(stage: SearchStage, name: string, answer: string, sites: string[]): string {
  return `Product: ${name}
Search answer:
"""
${answer.slice(0, 4000)}
"""
Sites the search returned: ${sites.join(", ") || "none"}

Copy up to ${MAX_ROWS} prices from the search answer into JSON. Use only prices written in the answer. "site" must be one of the sites listed above.${
    stage === "similar" ? ' "item" is the exact name of the similar item.' : " Leave out prices for a different product, size or model."
  } Leave out shipping costs, monthly payments, discounts and price ranges. Do not add or guess anything.
Reply with ONLY this JSON:
{"prices":[{"retailer":"Store name","item":"item name","price":12.34,"site":"example.com"}]}
or {"prices":[]}`;
}

function siteIn(domain: string, allowed: Set<string>): boolean {
  for (const a of allowed) if (domain === a || domain.endsWith("." + a) || a.endsWith("." + domain)) return true;
  return false;
}

/** True when this exact amount is written in the text ("$1,298", "98.00", "98"). */
export function priceInText(price: number, text: string): boolean {
  for (const m of String(text).matchAll(/\d[\d,]*(?:\.\d{1,2})?/g)) {
    if (Math.abs(Number(m[0].replace(/,/g, "")) - price) < 0.005) return true;
  }
  return false;
}

/** A search on the store itself, so the link always opens. Model-written page links often don't. */
export function storeSearchUrl(site: string, query: string): string {
  const q = encodeURIComponent(query);
  const known: Record<string, string> = {
    "amazon.com": `https://www.amazon.com/s?k=${q}`,
    "walmart.com": `https://www.walmart.com/search?q=${q}`,
    "target.com": `https://www.target.com/s?searchTerm=${q}`,
    "ebay.com": `https://www.ebay.com/sch/i.html?_nkw=${q}`,
    "poshmark.com": `https://poshmark.com/search?query=${q}`,
    "mercari.com": `https://www.mercari.com/search/?keyword=${q}`,
    "etsy.com": `https://www.etsy.com/search?q=${q}`,
    "bestbuy.com": `https://www.bestbuy.com/site/searchpage.jsp?st=${q}`,
  };
  for (const [host, url] of Object.entries(known)) if (site === host || site.endsWith("." + host)) return url;
  return `https://www.google.com/search?q=${encodeURIComponent(`${query} ${site}`)}`;
}

const RESALE_SITES = new Set(["ebay.com", "poshmark.com", "mercari.com", "etsy.com", "facebook.com", "thredup.com", "therealreal.com", "depop.com", "vestiairecollective.com", "offerup.com", "whatnot.com", "stockx.com", "grailed.com"]);

export function cleanFoundPrices(raw: any, stage: SearchStage, name: string, answer: string, sources: GroundedSources): FoundPrice[] {
  const list = Array.isArray(raw?.prices) ? raw.prices : [];
  const seen = new Set<string>();
  const out: FoundPrice[] = [];
  for (const p of list) {
    const price = readPrice(p?.price);
    const site = domainOf(/^https?:/i.test(String(p?.site || "")) ? p.site : `https://${String(p?.site || "").trim()}`);
    if (price == null || !site || !siteIn(site, sources.domains) || !priceInText(price, answer)) continue;
    const item = stage === "similar" ? String(p?.item || "").trim().slice(0, 120) : "";
    if (stage === "similar" && item.length < 3) continue;
    const key = `${site}|${item.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // A resale site that turns up in the store search is still a resale price.
    const kind: FoundPriceKind = stage === "store" && siteIn(site, RESALE_SITES) ? "resale" : stage;
    out.push({
      retailer: String(p?.retailer || site).trim().slice(0, 60) || site,
      price,
      kind,
      ...(item ? { item } : {}),
      url: storeSearchUrl(site, item || name),
    });
    if (out.length >= MAX_ROWS) break;
  }
  return out;
}

// ---- eBay listings (official Browse API) ----------------------------------------------------

export const ebayConfigured = () => !!(process.env.EBAY_CLIENT_ID?.trim() && process.env.EBAY_CLIENT_SECRET?.trim());
let ebayToken: { value: string; until: number } | null = null;
export const resetEbayTokenForTests = () => { ebayToken = null; };

async function getEbayToken(fetchImpl: typeof fetch, signal: AbortSignal): Promise<string> {
  if (ebayToken && ebayToken.until > Date.now()) return ebayToken.value;
  const auth = Buffer.from(`${process.env.EBAY_CLIENT_ID!.trim()}:${process.env.EBAY_CLIENT_SECRET!.trim()}`).toString("base64");
  const res = await fetchImpl("https://api.ebay.com/identity/v1/oauth2/token", {
    method: "POST",
    headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials&scope=" + encodeURIComponent("https://api.ebay.com/oauth/api_scope"),
    signal,
  });
  if (!res.ok) throw new Error(`eBay sign-in HTTP ${res.status}`);
  const j: any = await res.json();
  if (!j?.access_token) throw new Error("eBay sign-in returned no token");
  ebayToken = { value: j.access_token, until: Date.now() + Math.max(60, Number(j.expires_in || 7200) - 300) * 1000 };
  return ebayToken.value;
}

const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9]{2,}/g) || []);

/** Listing titles must share most of the product's words, so a strap isn't priced as the bag. */
export function titleMatches(title: string, name: string): boolean {
  const want = [...words(name)];
  if (!want.length || /\b(replacement|strap only|box only|for parts|empty box|dust bag only)\b/i.test(title)) return false;
  const have = words(title);
  return want.filter((w) => have.has(w)).length / want.length >= 0.6;
}

/** Current eBay asking prices. Never throws: a failure just means no eBay rows. */
export async function findEbayPrices(name: string, fetchImpl: typeof fetch = fetch): Promise<FoundPrice[]> {
  if (!ebayConfigured()) return [];
  try {
    const signal = AbortSignal.timeout(8000);
    const token = await getEbayToken(fetchImpl, signal);
    const campaign = process.env.EBAY_CAMPAIGN_ID?.trim();
    const q = new URLSearchParams({ q: name.slice(0, 100), limit: "25", filter: "buyingOptions:{FIXED_PRICE},priceCurrency:USD" });
    const res = await fetchImpl(`https://api.ebay.com/buy/browse/v1/item_summary/search?${q}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        "X-EBAY-C-MARKETPLACE-ID": "EBAY_US",
        ...(campaign ? { "X-EBAY-C-ENDUSERCTX": `affiliateCampaignId=${campaign}` } : {}),
      },
      signal,
    });
    if (!res.ok) throw new Error(`eBay search HTTP ${res.status}`);
    const j: any = await res.json();
    const rows: FoundPrice[] = [];
    for (const it of Array.isArray(j?.itemSummaries) ? j.itemSummaries : []) {
      const price = readPrice(it?.price?.value);
      const url = String(it?.itemAffiliateWebUrl || it?.itemWebUrl || "");
      if (price == null || it?.price?.currency !== "USD" || !/^https:\/\/([a-z0-9-]+\.)*ebay\.com\//i.test(url)) continue;
      if (!titleMatches(String(it?.title || ""), name)) continue;
      const condition = String(it?.condition || "").trim().slice(0, 30);
      rows.push({ retailer: condition ? `eBay (${condition})` : "eBay", price, kind: "resale", url });
    }
    return rows.sort((a, b) => a.price - b.price).slice(0, MAX_ROWS);
  } catch (err: any) {
    console.warn("eBay price search failed:", String(err?.message || err).slice(0, 200));
    return [];
  }
}

/** Stores first. Resale and similar items are searched together, only when no store had it. */
export async function findPrices(
  search: (stage: SearchStage) => Promise<FoundPrice[]>,
  ebay: () => Promise<FoundPrice[]>,
): Promise<FoundPrices & { complete: boolean }> {
  let failed = 0;
  const safe = (stage: SearchStage) => search(stage).catch((err: any) => {
    failed++;
    console.warn(`Price search failed stage=${stage}:`, String(err?.message || err).slice(0, 200));
    return [] as FoundPrice[];
  });
  const [stores, listings] = await Promise.all([safe("store"), ebay()]);
  let rows = [...stores, ...listings];
  if (!stores.some((r) => r.kind === "store")) {
    const [resale, similar] = await Promise.all([rows.length ? Promise.resolve([]) : safe("resale"), safe("similar")]);
    rows = [...rows, ...resale, ...similar];
  }
  return { prices: rows, complete: failed === 0 };
}
