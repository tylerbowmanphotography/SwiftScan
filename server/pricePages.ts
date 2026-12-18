/**
 * Public price-check pages (/p/<barcode-or-slug>).
 *
 * A page is rendered only from a record stored at scan time (or backfilled from the scan cache).
 * Viewing one does not call Gemini and does not count against the scan quota.
 * Prices are SwiftScan estimates. Sitemap entries skip pages with no name or no price.
 */
import type { Express, Request, Response } from "express";
import { getStore, type Store } from "./db";
import { escapeHtml, hashShort } from "./util";
import { getAffiliateConfig } from "./monetization";
import { renderPriceOgPng } from "./ogCard";
import { PRICE_SITE, pricePageUrl, productSlug, slugifyName } from "../src/utils/pricePage";
import { SKIMLINKS_SNIPPET } from "../scripts/skimlinksSnippet.js";
import { observationKey, summarizeObservations, type ObservedPriceStats, type PriceObservation } from "../src/utils/priceStats";

export const PRICE_PAGE_TTL_SEC = 400 * 86400;
/** Same window as the scan cache: older estimates stay visible, with a refresh that runs a normal scan. */
export const PRICE_STALE_MS = 3 * 86400 * 1000;
export const SITEMAP_PAGE_SIZE = 5000;

const INDEX = "pricepages:v1";
const MODS = "pricepages:v1:mod";
const BACKFILL_LOCK = "pricepages:v1:backfill-lock";
const SCAN_CACHE_PREFIXES = ["scancache:v1:", "scancache:v2:"];
const pageKey = (slug: string) => `pricepage:v1:${slug}`;
const relKey = (group: string) => `pricepages:v1:rel:${group}`;
const REL_MAX = 80;

/** Small card kept per category and brand so a product page can link to related pages without a scan. */
export interface RelatedCard {
  slug: string;
  name: string;
  low?: number;
  high?: number;
  t: number;
  /** Set on output when the card came from the recent list, not a shared category or brand. */
  recent?: boolean;
}

export function relatedGroups(page: { category?: string; brand?: string }): string[] {
  const out: string[] = [];
  // Categories are free text ("Kitchen Appliances / Small Appliances"), so group by the broad part too.
  const broad = page.category ? slugifyName(page.category.split(/[\/>,|&]| and /i)[0] || "") : "";
  const cat = page.category ? slugifyName(page.category) : "";
  const brand = page.brand ? slugifyName(page.brand) : "";
  if (cat) out.push(`c:${cat}`.slice(0, 80));
  if (broad && broad !== cat) out.push(`c:${broad}`.slice(0, 80));
  if (brand) out.push(`b:${brand}`.slice(0, 80));
  // Everything also goes in one recent list, used to fill up when a page has few relatives.
  out.push("all");
  return out;
}

async function indexRelated(store: Store, page: PricePageRecord): Promise<void> {
  const range = estimateRange(page);
  const card: RelatedCard = { slug: page.slug, name: page.productName.slice(0, 120), t: page.checkedAt };
  if (range) {
    card.low = range.low;
    card.high = range.high;
  }
  for (const group of relatedGroups(page)) {
    const key = relKey(group);
    await store.hset(key, page.slug, card);
    const all = await store.hgetall<RelatedCard>(key);
    const entries = Object.entries(all || {});
    if (entries.length > REL_MAX) {
      const oldest = entries.sort((a, b) => (a[1]?.t || 0) - (b[1]?.t || 0)).slice(0, entries.length - REL_MAX);
      for (const [slug] of oldest) await store.hdel(key, slug);
    }
  }
}

/** Cheap backfill for pages published before related links existed: one hset per group, no trim. */
async function touchRelated(store: Store, page: PricePageRecord): Promise<void> {
  if (!isIndexable(page)) return;
  const range = estimateRange(page);
  const card: RelatedCard = { slug: page.slug, name: page.productName.slice(0, 120), t: page.checkedAt, ...(range ? { low: range.low, high: range.high } : {}) };
  for (const group of relatedGroups(page)) await store.hset(relKey(group), page.slug, card);
  // Views don't trim on every hit; one in ten keeps each list near REL_MAX.
  if (Math.random() < 0.1) await trimRelated(store, relatedGroups(page));
}

async function trimRelated(store: Store, groups: string[]): Promise<void> {
  for (const group of groups) {
    const key = relKey(group);
    const entries = Object.entries((await store.hgetall<RelatedCard>(key)) || {});
    if (entries.length <= REL_MAX) continue;
    const oldest = entries.sort((a, b) => (a[1]?.t || 0) - (b[1]?.t || 0)).slice(0, entries.length - REL_MAX);
    for (const [slug] of oldest) await store.hdel(key, slug);
  }
}

async function unindexRelated(store: Store, page: { slug: string; category?: string; brand?: string }): Promise<void> {
  for (const group of relatedGroups(page)) await store.hdel(relKey(group), page.slug);
}

/** Up to `limit` other pages in the same category first, then the same brand. Newest first. */
export async function relatedPages(store: Store, page: PricePageRecord, limit = 6): Promise<RelatedCard[]> {
  const seen = new Set<string>([page.slug]);
  const out: RelatedCard[] = [];
  for (const group of relatedGroups(page)) {
    const all = await store.hgetall<RelatedCard>(relKey(group));
    const cards = Object.values(all || {})
      .filter((c): c is RelatedCard => !!c && typeof c.slug === "string" && typeof c.name === "string" && !!c.name)
      .sort((a, b) => (b.t || 0) - (a.t || 0));
    for (const c of cards) {
      if (out.length >= limit) return out;
      if (seen.has(c.slug)) continue;
      seen.add(c.slug);
      out.push(group === "all" ? { ...c, recent: true } : c);
    }
  }
  return out;
}

/** Real prices recorded on completed scans of this product. Null until two exist. No model calls. */
export async function pageHistory(store: Store, page: PricePageRecord): Promise<ObservedPriceStats | null> {
  const key = observationKey(page.barcode, page.productName);
  if (!key) return null;
  const points = (await store.get<PriceObservation[]>(`pobs:v1:${key}`)) || [];
  return Array.isArray(points) ? summarizeObservations(points) : null;
}

export interface StoreLink {
  retailer: string;
  url: string;
  price?: number;
}

export interface GroundedRating {
  rating: number;
  reviewCount?: number;
  source: string;
  sourceUrl: string;
}

export interface PricePageRecord {
  slug: string;
  productName: string;
  brand?: string;
  category?: string;
  barcode?: string;
  imageUrl?: string;
  summary?: string;
  msrp?: number;
  goodPrice?: number;
  greatDealPrice?: number;
  low?: number;
  high?: number;
  checkedAt: number;
  pricesAreEstimates: true;
  links: StoreLink[];
  /** Present only when a real grounded rating (source URL) was stored with the result. */
  rating?: GroundedRating;
}

export interface PriceLinkConfig {
  amazonTag?: string;
  ebayCampaignId?: string;
  walmartLinkPrefix?: string;
  targetLinkPrefix?: string;
  bestBuyLinkPrefix?: string;
  skimlinksId?: string;
}

/** Store coupon pages already listed in sitemap-core.xml. Anchor text on product pages is "check this store". */
export const STORE_PAGES: { name: string; slug: string; test: (retailer: string) => boolean }[] = [
  { name: "Amazon", slug: "amazon", test: (r) => /\bamazon\b/i.test(r) },
  { name: "Walmart", slug: "walmart", test: (r) => /\bwalmart\b/i.test(r) },
  { name: "Target", slug: "target", test: (r) => /\btarget\b/i.test(r) },
  { name: "Best Buy", slug: "best-buy", test: (r) => /\bbest\s*buy\b/i.test(r) },
  { name: "Home Depot", slug: "home-depot", test: (r) => /\bhome\s*depot\b/i.test(r) },
  { name: "Lowe's", slug: "lowes", test: (r) => /\blowe'?s\b/i.test(r) },
  { name: "Costco", slug: "costco", test: (r) => /\bcostco\b/i.test(r) },
  { name: "Kohl's", slug: "kohls", test: (r) => /\bkohl'?s\b/i.test(r) },
  { name: "Nike", slug: "nike", test: (r) => /\bnike\b/i.test(r) },
  { name: "Apple", slug: "apple", test: (r) => /\bapple\b/i.test(r) },
];

const isMoney = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0 && n < 1e6;

export function money(n: number): string {
  return `$${n.toFixed(2)}`;
}

export function formatChecked(ms: number): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" }).format(new Date(ms));
}

export function lastmodFrom(ms: number): string {
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? new Date().toISOString().slice(0, 10) : d.toISOString().slice(0, 10);
}

export function isStale(checkedAt: number, now = Date.now()): boolean {
  return !Number.isFinite(checkedAt) || now - checkedAt >= PRICE_STALE_MS;
}

export function estimateRange(page: { low?: number; high?: number; goodPrice?: number; greatDealPrice?: number; msrp?: number }): { low: number; high: number } | null {
  const lows = [page.low, page.greatDealPrice, page.goodPrice].filter(isMoney);
  const highs = [page.high, page.msrp, page.goodPrice].filter(isMoney);
  const all = [...lows, ...highs];
  if (!all.length) return null;
  return { low: Math.min(...all), high: Math.max(...all) };
}

export function isIndexable(page: { productName?: string; goodPrice?: number; msrp?: number; greatDealPrice?: number; low?: number; high?: number }): boolean {
  const name = (page.productName || "").trim();
  if (name.length < 2) return false;
  return [page.goodPrice, page.msrp, page.greatDealPrice, page.low, page.high].some(isMoney);
}

export function publicImage(url?: string): string | undefined {
  if (!url || url.length > 500) return;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return;
    return u.toString();
  } catch {
    return;
  }
}

export function groundedRating(raw: any): GroundedRating | undefined {
  // Scan results store a grounded rating as starRating: { stars, count, source, sourceUrl }.
  // A bare rating number is not a source, so it is ignored.
  const embedded = raw?.starRating && typeof raw.starRating === "object" ? raw.starRating : null;
  const legacy = !embedded && raw?.rating && typeof raw.rating === "object" ? raw.rating : null;
  const r = embedded || legacy;
  if (!r) return;
  const stars = embedded ? r.stars : r.rating;
  const rating = typeof stars === "number" ? stars : Number(stars);
  const sourceUrl = typeof r.sourceUrl === "string" ? r.sourceUrl.trim() : "";
  let parsed: URL;
  try {
    parsed = new URL(sourceUrl);
  } catch {
    return;
  }
  if (parsed.protocol !== "https:") return;
  if (!Number.isFinite(rating) || rating < 1 || rating > 5) return;
  const source = String(r.source || parsed.hostname).trim().slice(0, 40);
  if (!source) return;
  const countRaw = embedded ? r.count : r.reviewCount;
  const reviewCount = Number.isInteger(countRaw) && countRaw > 0 ? countRaw : undefined;
  return { rating: Math.round(rating * 10) / 10, reviewCount, source, sourceUrl };
}

function cleanBrand(brand?: string): string | undefined {
  const b = (brand || "").trim();
  if (!b || /^unknown\b/i.test(b)) return;
  return b.slice(0, 80);
}

function cleanCategory(category?: string): string | undefined {
  const c = (category || "").trim();
  if (!c || /^(general retail|unknown)\b/i.test(c)) return;
  return c.slice(0, 80);
}

function sameProduct(existing: PricePageRecord, name: string, barcode?: string): boolean {
  if (barcode && existing.barcode) return existing.barcode === barcode;
  return existing.productName.trim().toLowerCase() === name.trim().toLowerCase();
}

export function disambiguatedSlug(base: string, name: string): string {
  const root = (slugifyName(name) || base).replace(/-+$/g, "").slice(0, 72);
  return `${root}-${hashShort(name.trim().toLowerCase(), 6)}`;
}

function httpsUrl(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > 800) return "";
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return "";
    u.protocol = "https:";
    return u.toString();
  } catch {
    return "";
  }
}

function collectLinks(raw: any, productName: string): StoreLink[] {
  const rows = Array.isArray(raw?.priceComparison) ? raw.priceComparison : Array.isArray(raw?.links) ? raw.links : [];
  const out: StoreLink[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const retailer = String(row.retailer || "").trim().slice(0, 40);
    if (!retailer) continue;
    const url = httpsUrl(row.url) || defaultSearchUrl(retailer, productName);
    if (!url) continue;
    const price = isMoney(row.price) ? Number(row.price) : isMoney(Number(row.price)) ? Number(row.price) : undefined;
    out.push({ retailer, url, price });
    if (out.length >= 12) break;
  }
  return out;
}

function defaultSearchUrl(retailer: string, productName: string): string {
  const q = encodeURIComponent(productName);
  if (/\bamazon\b/i.test(retailer)) return `https://www.amazon.com/s?k=${q}`;
  if (/\bwalmart\b/i.test(retailer)) return `https://www.walmart.com/search?q=${q}`;
  if (/\btarget\b/i.test(retailer)) return `https://www.target.com/s?searchTerm=${q}`;
  if (/\bbest\s*buy\b/i.test(retailer)) return `https://www.bestbuy.com/site/searchpage.jsp?st=${q}`;
  return "";
}

function num(raw: unknown): number | undefined {
  const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() ? Number(raw) : NaN;
  return isMoney(n) ? Number(n.toFixed(2)) : undefined;
}

export function buildPricePage(raw: any, slug: string, opts: { barcode?: string; checkedAt?: number } = {}): PricePageRecord | null {
  const productName = String(raw?.productName || raw?.name || "").trim().slice(0, 200);
  if (productName.length < 2 || !/^[a-z0-9-]{2,100}$/.test(slug)) return null;
  const barcode = productSlug(productName, opts.barcode || raw?.identification?.upc || raw?.barcode) ;
  const code = barcode && /^\d{8,14}$/.test(barcode) ? barcode : undefined;
  const hist = raw?.historicalPriceRange && typeof raw.historicalPriceRange === "object" ? raw.historicalPriceRange : {};
  const image = publicImage(raw?.imageUrl || raw?.identification?.imageUrl);
  const summary = typeof raw?.summary === "string" ? raw.summary.replace(/\s+/g, " ").trim().slice(0, 500) : undefined;
  return {
    slug,
    productName,
    brand: cleanBrand(raw?.brand),
    category: cleanCategory(raw?.category),
    barcode: code,
    imageUrl: image,
    summary: summary || undefined,
    msrp: num(raw?.msrp),
    goodPrice: num(raw?.goodPrice),
    greatDealPrice: num(raw?.greatDealPrice),
    low: num(hist.lowestEver),
    high: num(hist.highestPrice),
    checkedAt: opts.checkedAt ?? (Number.isFinite(raw?.checkedAt) ? Number(raw.checkedAt) : Date.now()),
    pricesAreEstimates: true,
    links: collectLinks(raw, productName),
    rating: groundedRating(raw),
  };
}

export async function publishPricePage(
  store: Store,
  raw: any,
  opts: { barcode?: string; onlyIfMissing?: boolean; checkedAt?: number } = {},
): Promise<PricePageRecord | null> {
  const name = String(raw?.productName || raw?.name || "").trim();
  const barcode = String(opts.barcode || raw?.identification?.upc || raw?.barcode || "").replace(/[\s-]/g, "") || undefined;
  let slug = productSlug(name, barcode);
  if (!slug) return null;
  let existing = await store.get<PricePageRecord>(pageKey(slug));
  if (existing?.productName && !sameProduct(existing, name, barcode && /^\d{8,14}$/.test(barcode) ? barcode : undefined)) {
    slug = disambiguatedSlug(slug, name);
    existing = await store.get<PricePageRecord>(pageKey(slug));
    if (existing?.productName && !sameProduct(existing, name, barcode && /^\d{8,14}$/.test(barcode) ? barcode : undefined)) {
      slug = `${slug}-${hashShort(name + "|" + (barcode || ""), 4)}`;
      existing = await store.get<PricePageRecord>(pageKey(slug));
    }
  }
  if (opts.onlyIfMissing && existing?.productName) return existing;
  const page = buildPricePage(raw, slug, { barcode, checkedAt: opts.checkedAt ?? Date.now() });
  if (!page) return null;
  await store.set(pageKey(slug), page, { ex: PRICE_PAGE_TTL_SEC });
  if (isIndexable(page)) {
    await store.sadd(INDEX, slug);
    await store.hset(MODS, slug, lastmodFrom(page.checkedAt));
    await indexRelated(store, page).catch((err: any) => console.warn("Related index failed:", err?.message || err));
  } else {
    await store.srem(INDEX, slug);
    await store.hdel(MODS, slug);
    await unindexRelated(store, page).catch(() => {});
  }
  return page;
}

export async function sharePayload<T extends { productName?: string; identification?: { upc?: string } }>(
  data: T,
  opts: { barcode?: string; onlyIfMissing?: boolean; checkedAt?: number } = {},
): Promise<T & { shareUrl?: string }> {
  const store = getStore();
  if (!store || !data?.productName) return data;
  try {
    const page = await publishPricePage(store, data, {
      barcode: opts.barcode || data.identification?.upc,
      onlyIfMissing: opts.onlyIfMissing,
      checkedAt: opts.checkedAt,
    });
    return page ? { ...data, shareUrl: pricePageUrl(page.slug) } : data;
  } catch (err: any) {
    console.warn("Price page publish failed:", err?.message || err);
    return data;
  }
}

/** Publish scan-cache entries that predate public pages. One pass, then a short lock. */
export async function backfillScanCache(store: Store, limit = 200): Promise<number> {
  if (await store.get(BACKFILL_LOCK)) return 0;
  await store.set(BACKFILL_LOCK, 1, { ex: 10 * 60 });
  let keys: string[] = [];
  try {
    for (const prefix of SCAN_CACHE_PREFIXES) keys.push(...await store.keys(`${prefix}*`));
  } catch (err: any) {
    console.warn("Price page backfill scan failed:", err?.message || err);
    return 0;
  }
  let n = 0;
  const started = Date.now();
  for (const key of keys) {
    if (n >= limit || Date.now() - started > 8000) break;
    const prefix = SCAN_CACHE_PREFIXES.find((p) => key.startsWith(p));
    if (!prefix) continue;
    const hit = await store.get<any>(key);
    if (!hit?.productName) continue;
    const id = key.slice(prefix.length);
    const barcode = id.startsWith("b:") ? id.slice(2) : undefined;
    const page = await publishPricePage(store, hit, { barcode, onlyIfMissing: true });
    if (page && isIndexable(page)) n++;
  }
  return n;
}

export async function listPricePageEntries(store: Store): Promise<{ slug: string; lastmod: string }[]> {
  const [slugs, mods] = await Promise.all([store.smembers(INDEX), store.hgetall<string>(MODS)]);
  const today = new Date().toISOString().slice(0, 10);
  return slugs
    .filter((slug) => /^[a-z0-9-]{2,100}$/.test(slug))
    .map((slug) => {
      const raw = String(mods[slug] || "");
      const lastmod = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : today;
      return { slug, lastmod };
    })
    .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
}

export function paginateSitemap<T>(entries: T[], pageSize = SITEMAP_PAGE_SIZE): T[][] {
  const size = Math.max(1, pageSize);
  if (!entries.length) return [];
  const pages: T[][] = [];
  for (let i = 0; i < entries.length; i += size) pages.push(entries.slice(i, i + size));
  return pages;
}

export function productUrlset(entries: { slug: string; lastmod: string }[]): string {
  const urls = entries
    .filter((e) => /^[a-z0-9-]{2,100}$/.test(e.slug) && /^\d{4}-\d{2}-\d{2}$/.test(e.lastmod))
    .map((e) => `  <url><loc>${PRICE_SITE}/p/${e.slug}</loc><lastmod>${e.lastmod}</lastmod></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}

export function buildSitemapIndex(productPageCount: number, productLastmods: string[] = []): string {
  const today = new Date().toISOString().slice(0, 10);
  const items = [`  <sitemap><loc>${PRICE_SITE}/sitemap-core.xml</loc><lastmod>${today}</lastmod></sitemap>`];
  for (let i = 1; i <= productPageCount; i++) {
    const lm = /^\d{4}-\d{2}-\d{2}$/.test(productLastmods[i - 1] || "") ? productLastmods[i - 1] : today;
    items.push(`  <sitemap><loc>${PRICE_SITE}/sitemap-products-${i}.xml</loc><lastmod>${lm}</lastmod></sitemap>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${items.join("\n")}\n</sitemapindex>\n`;
}

const hostIs = (host: string, domain: string) => host === domain || host.endsWith("." + domain);

export function decorateStoreUrl(url: string, retailer: string, productName: string, cfg: PriceLinkConfig): string {
  const fallback = defaultSearchUrl(retailer, productName);
  let u: URL;
  try {
    u = new URL(url || fallback);
  } catch {
    if (!fallback) return "";
    try {
      u = new URL(fallback);
    } catch {
      return "";
    }
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return "";
  u.protocol = "https:";
  const host = u.hostname.toLowerCase();
  if (hostIs(host, "amazon.com")) {
    u.searchParams.delete("tag");
    if (cfg.amazonTag) u.searchParams.set("tag", cfg.amazonTag);
    return u.toString();
  }
  if (hostIs(host, "ebay.com") && cfg.ebayCampaignId) {
    u.searchParams.set("mkcid", "1");
    u.searchParams.set("mkrid", "711-53200-19255-0");
    u.searchParams.set("siteid", "0");
    u.searchParams.set("campid", cfg.ebayCampaignId);
    u.searchParams.set("customid", "swiftscan");
    u.searchParams.set("toolid", "10001");
    u.searchParams.set("mkevt", "1");
    return u.toString();
  }
  const prefix = hostIs(host, "walmart.com")
    ? cfg.walmartLinkPrefix
    : hostIs(host, "target.com")
      ? cfg.targetLinkPrefix
      : hostIs(host, "bestbuy.com")
        ? cfg.bestBuyLinkPrefix
        : "";
  const dest = u.toString();
  if (prefix && /^https:\/\//i.test(prefix)) {
    return `${prefix}${prefix.includes("?") ? "&" : "?"}u=${encodeURIComponent(dest)}`;
  }
  if (cfg.skimlinksId && !hostIs(host, "amazon.com")) {
    return `https://go.skimresources.com/?id=${encodeURIComponent(cfg.skimlinksId)}&url=${encodeURIComponent(dest)}`;
  }
  return dest;
}

function storePageFor(retailer: string): { name: string; slug: string } | undefined {
  return STORE_PAGES.find((s) => s.test(retailer));
}

function rangeText(range: { low: number; high: number } | null): string {
  if (!range) return "";
  return range.low === range.high ? money(range.low) : `${money(range.low)}–${money(range.high)}`;
}

function clip(s: string, n: number): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length <= n ? t : t.slice(0, n - 1).trimEnd() + "…";
}

function jsonLd(page: PricePageRecord, desc: string, canonical: string, range: { low: number; high: number } | null): string {
  const ld: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: page.productName,
    description: desc,
    url: canonical,
  };
  if (page.imageUrl) ld.image = page.imageUrl;
  if (page.brand) ld.brand = { "@type": "Brand", name: page.brand };
  if (page.category) ld.category = page.category;
  if (page.barcode) {
    const len = page.barcode.length;
    const key = len === 8 ? "gtin8" : len === 12 ? "gtin12" : len === 13 ? "gtin13" : len === 14 ? "gtin14" : "";
    if (key) ld[key] = page.barcode;
    ld.sku = page.barcode;
  }
  if (range) {
    ld.additionalProperty = range.low === range.high
      ? [{ "@type": "PropertyValue", name: "Price (AI estimate)", value: range.low.toFixed(2), unitText: "USD" }]
      : [
          { "@type": "PropertyValue", name: "Low price (AI estimate)", value: range.low.toFixed(2), unitText: "USD" },
          { "@type": "PropertyValue", name: "High price (AI estimate)", value: range.high.toFixed(2), unitText: "USD" },
        ];
  }
  // aggregateRating only for a stored rating that cites a real page and a real review count.
  if (page.rating && page.rating.sourceUrl && page.rating.reviewCount) {
    ld.aggregateRating = {
      "@type": "AggregateRating",
      ratingValue: page.rating.rating,
      reviewCount: page.rating.reviewCount,
      bestRating: 5,
      worstRating: 1,
    };
  }
  return JSON.stringify(ld).replace(/</g, "\\u003c");
}

export interface RenderOpts extends PriceLinkConfig {
  now?: number;
  /** Other public pages to link to (same category or brand). */
  related?: RelatedCard[];
  /** Real prices recorded on completed scans of this product. */
  history?: ObservedPriceStats | null;
}

function historyHtml(h: ObservedPriceStats | null | undefined): string {
  if (!h || h.count < 2) return "";
  const days = h.days === 1 ? "1 day" : `${h.days} days`;
  return `<h2>Price history</h2>
<p>Across ${h.count} SwiftScan price checks over ${escapeHtml(days)}, prices found ran from <strong>${escapeHtml(money(h.min))}</strong> to <strong>${escapeHtml(money(h.max))}</strong>, averaging ${escapeHtml(money(h.avg))}.</p>
<p class="note">These are prices our checks found, not a full store price history. Store prices change often.</p>`;
}

function relatedHtml(cards: RelatedCard[] | undefined, category?: string, onlyRecent = false): string {
  if (!cards || !cards.length) return "";
  const items = cards
    .map((c) => {
      const range = isMoney(c.low) && isMoney(c.high) ? ` <small>${escapeHtml(rangeText({ low: c.low!, high: c.high! }))}</small>` : "";
      return `<li><a href="/p/${escapeHtml(c.slug)}">${escapeHtml(clip(c.name, 90))}</a>${range}</li>`;
    })
    .join("\n");
  const mixed = cards.some((c) => c.recent);
  const heading = onlyRecent ? "Recent price checks" : category && !mixed ? `More ${escapeHtml(clip(category, 40))} price checks` : "Related price checks";
  return `<h2>${heading}</h2>
<ul>
${items}
</ul>
<p><a href="/prices">Browse all price checks</a></p>`;
}

export function renderPricePage(page: PricePageRecord, opts: RenderOpts = {}): string {
  const now = opts.now ?? Date.now();
  const canonical = pricePageUrl(page.slug);
  const range = estimateRange(page);
  const shown = rangeText(range);
  const checked = formatChecked(page.checkedAt);
  const stale = isStale(page.checkedAt, now);
  const indexable = isIndexable(page);
  const title = `${clip(page.productName, 70)} price check | SwiftScan`;
  const desc = clip(
    shown
      ? `${page.productName}: AI estimate ${shown}. Checked ${checked}. Not a live store price.`
      : `${page.productName} price check on SwiftScan. No price estimate is stored for this item yet.`,
    170,
  );
  const cfg: PriceLinkConfig = opts;
  let links = page.links.length
    ? page.links
    : (["Amazon", "Walmart", "Target"] as const).map((retailer) => ({ retailer, url: defaultSearchUrl(retailer, page.productName) }));
  const seenStores = new Set<string>();
  const rows = links
    .map((link) => {
      const href = decorateStoreUrl(link.url, link.retailer, page.productName, cfg);
      if (!href) return "";
      const store = storePageFor(link.retailer);
      const storeLink = store && !seenStores.has(store.slug) ? (seenStores.add(store.slug), `<a href="/deals/${store.slug}">check this store</a>`) : "";
      const priceBit = isMoney(link.price) ? ` <span class="est">AI estimate ${escapeHtml(money(link.price))}</span>` : "";
      return `<li><a href="${escapeHtml(href)}" rel="sponsored noopener noreferrer">${escapeHtml(link.retailer)}</a>${priceBit}${storeLink ? " · " + storeLink : ""}</li>`;
    })
    .filter(Boolean)
    .join("\n");
  const refreshHref = page.barcode ? `/?barcode=${page.barcode}` : `/?q=${encodeURIComponent(page.productName)}`;
  const showRefresh = stale || !range;
  const image = page.imageUrl ? `<img class="product" src="${escapeHtml(page.imageUrl)}" alt="${escapeHtml(page.productName)}">` : "";
  const ratingHtml = page.rating
    ? `<p>Rated ${escapeHtml(String(page.rating.rating))}/5${page.rating.reviewCount ? ` from ${page.rating.reviewCount.toLocaleString("en-US")} reviews` : ""} on <a href="${escapeHtml(page.rating.sourceUrl)}" rel="noopener noreferrer">${escapeHtml(page.rating.source)}</a>.</p>`
    : "";
  const ld = jsonLd(page, desc, canonical, range);
  const ogImage = `${PRICE_SITE}/p/${page.slug}/og.png`;
  const imageMeta = `<meta property="og:image" content="${escapeHtml(ogImage)}">\n<meta property="og:image:width" content="1200">\n<meta property="og:image:height" content="630">\n<meta name="twitter:image" content="${escapeHtml(ogImage)}">`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(desc)}">
<link rel="canonical" href="${escapeHtml(canonical)}">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(desc)}">
<meta property="og:url" content="${escapeHtml(canonical)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="SwiftScan">
${imageMeta}
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escapeHtml(title)}">
<meta name="twitter:description" content="${escapeHtml(desc)}">
<meta name="robots" content="${indexable ? "index,follow" : "noindex,follow"}">
<meta name="apple-itunes-app" content="app-id=6823987573">
<meta name="theme-color" content="#db2777">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<script type="application/ld+json">${ld}</script>
<style>
:root{--bg:#f8fafc;--fg:#1e293b;--muted:#475569;--card:#fff;--line:#e2e8f0;--brand:#be185d}
@media(prefers-color-scheme:dark){:root{--bg:#070b19;--fg:#e2e8f0;--muted:#94a3b8;--card:#0b1124;--line:rgba(255,255,255,.09);--brand:#f9a8d4}}
*{box-sizing:border-box}
body{margin:0;font-family:ui-sans-serif,-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",Roboto,sans-serif;line-height:1.6;color:var(--fg);background:var(--bg)}
.bar{border-bottom:1px solid var(--line);background:var(--card)}
.bar div{max-width:760px;margin:0 auto;padding:14px 20px;display:flex;align-items:center;justify-content:space-between}
.brand{font-weight:900;font-size:20px;letter-spacing:-.02em;color:var(--fg);text-decoration:none}.brand span{color:var(--brand)}
main{max-width:760px;margin:28px auto 64px;padding:28px 22px 36px;background:var(--card);border:1px solid var(--line);border-radius:24px}
@media(max-width:800px){main{margin:16px 12px 48px;padding:22px 18px}}
h1{font-size:32px;line-height:1.15;letter-spacing:-.025em;font-weight:900;margin:0 0 8px}
.est{display:inline-block;font-size:12px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:var(--brand)}
.range{font-size:36px;font-weight:900;letter-spacing:-.03em;margin:4px 0 8px}
img.product{display:block;max-width:240px;max-height:240px;border-radius:16px;margin:12px 0}
a{color:var(--brand)}
.cta{display:inline-block;margin:10px 8px 0 0;padding:14px 18px;border-radius:14px;background:#db2777;color:#fff;font-weight:800;text-decoration:none;font-size:16px}
.ghost{background:transparent;color:var(--brand);border:2px solid #db2777}
ul{padding-left:1.1rem}li{margin:8px 0}
small,p.note{color:var(--muted);font-size:14px}
:focus-visible{outline:2px solid #db2777;outline-offset:2px}
</style></head><body>
<header class="bar"><div><a class="brand" href="/">Swift<span>Scan</span></a><a href="/?scan=1">Scanner</a></div></header>
<main>
<h1>${escapeHtml(page.productName)}</h1>
${page.brand ? `<p>${escapeHtml(page.brand)}${page.category ? " · " + escapeHtml(page.category) : ""}</p>` : ""}
${image}
${shown ? `<p class="est">AI estimate</p><p class="range">${escapeHtml(shown)}</p>` : `<p>No price estimate is stored for this item yet.</p>`}
<p>Checked ${escapeHtml(checked)}.</p>
${stale ? `<p class="note">This estimate is from ${escapeHtml(checked)} and may be out of date.</p>` : ""}
<p><a class="cta" href="/?scan=1">Check another price</a>${showRefresh ? `<a class="cta ghost" href="${escapeHtml(refreshHref)}">Refresh price</a>` : ""}<a class="cta ghost" href="https://apps.apple.com/app/id6823987573" rel="noopener noreferrer">Get the iPhone app</a></p>
${ratingHtml}
${page.summary ? `<p>${escapeHtml(page.summary)}</p>` : ""}
<h2>Stores</h2>
<ul>
${rows}
</ul>
<p class="note">Prices shown are AI estimates, not live store prices. Always confirm the final price at the retailer.</p>
${historyHtml(opts.history)}
${relatedHtml(opts.related, page.category, !!opts.related?.length && opts.related.every((c) => c.recent))}
${opts.amazonTag ? `<p class="note">As an Amazon Associate I earn from qualifying purchases.</p>` : ""}
</main>
${SKIMLINKS_SNIPPET}
</body></html>
`;
}

export function renderNotFound(): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Price check not found | SwiftScan</title>
<meta name="robots" content="noindex">
<meta name="theme-color" content="#db2777">
</head><body style="font-family:system-ui,sans-serif;max-width:440px;margin:15vh auto;padding:0 20px">
<h1>Price check not found</h1>
<p>This price check isn't available.</p>
<p><a href="/?scan=1">Check another price</a></p>
</body></html>`;
}

function xml(res: Response, body: string, status = 200) {
  res.status(status).set("Cache-Control", "public, max-age=3600").type("application/xml").send(body);
}

export function renderPricesHub(pages: PricePageRecord[]): string {
  const canonical = `${PRICE_SITE}/prices`;
  const rows = pages
    .map((page) => {
      const shown = rangeText(estimateRange(page));
      const checked = formatChecked(page.checkedAt);
      return `<li><a href="/p/${escapeHtml(page.slug)}"><strong>${escapeHtml(page.productName)}</strong></a>${shown ? ` · <span class="est">AI estimate</span> ${escapeHtml(shown)}` : ""} <small>(${escapeHtml(checked)})</small></li>`;
    })
    .join("\n");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Recent price checks | SwiftScan</title>
<meta name="description" content="Recent product price checks from SwiftScan with AI-estimated price ranges and store links.">
<link rel="canonical" href="${escapeHtml(canonical)}">
<meta name="robots" content="index,follow">
<meta name="apple-itunes-app" content="app-id=6823987573">
<meta name="theme-color" content="#db2777">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<style>
:root{--bg:#f8fafc;--fg:#1e293b;--muted:#475569;--card:#fff;--line:#e2e8f0;--brand:#be185d}
@media(prefers-color-scheme:dark){:root{--bg:#070b19;--fg:#e2e8f0;--muted:#94a3b8;--card:#0b1124;--line:rgba(255,255,255,.09);--brand:#f9a8d4}}
*{box-sizing:border-box}
body{margin:0;font-family:ui-sans-serif,-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",Roboto,sans-serif;line-height:1.6;color:var(--fg);background:var(--bg)}
.bar{border-bottom:1px solid var(--line);background:var(--card)}
.bar div{max-width:760px;margin:0 auto;padding:14px 20px;display:flex;align-items:center;justify-content:space-between}
.brand{font-weight:900;font-size:20px;letter-spacing:-.02em;color:var(--fg);text-decoration:none}.brand span{color:var(--brand)}
main{max-width:760px;margin:28px auto 64px;padding:28px 22px 36px;background:var(--card);border:1px solid var(--line);border-radius:24px}
@media(max-width:800px){main{margin:16px 12px 48px;padding:22px 18px}}
h1{font-size:32px;line-height:1.15;letter-spacing:-.025em;font-weight:900;margin:0 0 8px}
a{color:var(--brand)}
.est{font-size:12px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;color:var(--brand)}
.cta{display:inline-block;margin:10px 8px 0 0;padding:14px 18px;border-radius:14px;background:#db2777;color:#fff;font-weight:800;text-decoration:none;font-size:16px}
.ghost{background:transparent;color:var(--brand);border:2px solid #db2777}
ul{padding-left:1.1rem;margin-top:20px}li{margin:10px 0}
small,p.note{color:var(--muted);font-size:14px}
</style></head><body>
<header class="bar"><div><a class="brand" href="/">Swift<span>Scan</span></a><a href="/?scan=1">Scanner</a></div></header>
<main>
<h1>Recent price checks</h1>
<p>Estimated price ranges from recent SwiftScan scans. Viewing a stored check never uses AI or your daily scan limit.</p>
<h2>Reseller fee calculators</h2>
<p>Estimate seller fees and net profit before you list. The math stays in your browser and does not use a price check or AI.</p>
<ul>
<li><a href="/tools/ebay-fee-calculator">eBay fee calculator</a></li>
<li><a href="/tools/poshmark-fee-calculator">Poshmark fee calculator</a></li>
<li><a href="/tools/mercari-fee-calculator">Mercari fee calculator</a></li>
<li><a href="/tools/depop-fee-calculator">Depop fee calculator</a></li>
<li><a href="/tools/whatnot-fee-calculator">Whatnot fee calculator</a></li>
<li><a href="/tools/etsy-fee-calculator">Etsy fee calculator</a></li>
<li><a href="/tools/reseller-profit-calculator">Reseller profit calculator</a> (eBay, Poshmark, Mercari, Facebook Marketplace, and Amazon)</li>
</ul>
<p><a class="cta" href="/?scan=1">Scan an item</a><a class="cta ghost" href="https://apps.apple.com/app/id6823987573" rel="noopener noreferrer">Get the iPhone app</a></p>
${pages.length ? `<ul>\n${rows}\n</ul>` : `<p class="note">No public price checks stored yet. Scan an item to publish the first page.</p>`}
<p class="note">Prices shown are AI estimates, not live store prices. Always confirm the final price at the retailer.</p>
</main>
${SKIMLINKS_SNIPPET}
</body></html>
`;
}

export function registerPricePageRoutes(app: Express) {
  app.get(["/prices", "/prices/"], async (_req: Request, res: Response) => {
    const store = getStore();
    const pages: PricePageRecord[] = [];
    if (store) {
      try {
        const entries = (await listPricePageEntries(store))
          .sort((a, b) => b.lastmod.localeCompare(a.lastmod) || a.slug.localeCompare(b.slug))
          .slice(0, 60);
        const records = await Promise.all(entries.map((e) => store.get<PricePageRecord>(pageKey(e.slug))));
        for (const raw of records) {
          if (!raw?.productName) continue;
          const record: PricePageRecord = { ...raw, pricesAreEstimates: true, links: Array.isArray(raw.links) ? raw.links : [] };
          if (isIndexable(record)) pages.push(record);
        }
      } catch (err: any) {
        console.warn("Prices hub read failed:", err?.message || err);
      }
    }
    return res.status(200).set("Cache-Control", "public, max-age=600").type("html").send(renderPricesHub(pages));
  });

  app.get(["/p/:slug/og.png"], async (req: Request, res: Response) => {
    const slug = String(req.params.slug || "").trim().toLowerCase();
    if (!/^[a-z0-9-]{2,100}$/.test(slug)) return res.status(404).type("text/plain").send("Not found");
    const store = getStore();
    if (!store) return res.status(404).type("text/plain").send("Not found");
    try {
      const raw = await store.get<PricePageRecord>(pageKey(slug));
      if (!raw?.productName) return res.status(404).type("text/plain").send("Not found");
      const page: PricePageRecord = { ...raw, slug, pricesAreEstimates: true, links: Array.isArray(raw.links) ? raw.links : [] };
      const png = await renderPriceOgPng(page);
      return res.status(200).set("Cache-Control", "public, max-age=86400").type("image/png").send(png);
    } catch (err: any) {
      console.warn("OG card render failed:", err?.message || err);
      return res.status(500).type("text/plain").send("OG card unavailable");
    }
  });

  app.get(["/p/:slug", "/p/:slug/"], async (req: Request, res: Response) => {
    const slug = String(req.params.slug || "").trim().toLowerCase();
    if (!/^[a-z0-9-]{2,100}$/.test(slug)) {
      return res.status(404).set("X-Robots-Tag", "noindex").type("html").send(renderNotFound());
    }
    const store = getStore();
    if (!store) return res.status(404).set("X-Robots-Tag", "noindex").type("html").send(renderNotFound());
    try {
      const raw = await store.get<PricePageRecord>(pageKey(slug));
      if (!raw?.productName) {
        await store.srem(INDEX, slug).catch(() => {});
        await store.hdel(MODS, slug).catch(() => {});
        return res.status(404).set("X-Robots-Tag", "noindex").type("html").send(renderNotFound());
      }
      const page: PricePageRecord = { ...raw, slug, pricesAreEstimates: true, links: Array.isArray(raw.links) ? raw.links : [] };
      const a = getAffiliateConfig();
      const [related, history] = await Promise.all([
        relatedPages(store, page).catch(() => [] as RelatedCard[]),
        pageHistory(store, page).catch(() => null),
        touchRelated(store, page).catch(() => {}),
      ]);
      const html = renderPricePage(page, {
        related,
        history,
        amazonTag: a.amazonTag,
        ebayCampaignId: a.ebayCampaignId,
        walmartLinkPrefix: a.walmartLinkPrefix,
        targetLinkPrefix: a.targetLinkPrefix,
        bestBuyLinkPrefix: a.bestBuyLinkPrefix,
        skimlinksId: a.skimlinksId,
      });
      const indexable = isIndexable(page);
      return res
        .status(200)
        .set("Cache-Control", "public, max-age=600")
        .set("X-Robots-Tag", indexable ? "index, follow" : "noindex, follow")
        .type("html")
        .send(html);
    } catch (err: any) {
      console.warn("Price page read failed:", err?.message || err);
      return res.status(500).type("html").send(renderNotFound());
    }
  });

  app.get(["/sitemap.xml", "/sitemap.xml/"], async (_req, res) => {
    const store = getStore();
    let entries: { slug: string; lastmod: string }[] = [];
    if (store) {
      try {
        await backfillScanCache(store);
        entries = await listPricePageEntries(store);
      } catch (err: any) {
        console.warn("Sitemap read failed:", err?.message || err);
      }
    }
    const pages = paginateSitemap(entries);
    const lastmods = pages.map((chunk) => chunk.reduce((m, e) => (e.lastmod > m ? e.lastmod : m), chunk[0].lastmod));
    xml(res, buildSitemapIndex(pages.length, lastmods));
  });

  app.get(/^\/sitemap-products-(\d+)\.xml\/?$/, async (req, res) => {
    const pageNum = Number((req.params as unknown as Record<string, string>)[0]);
    if (!Number.isInteger(pageNum) || pageNum < 1) return res.status(404).type("text/plain").send("Not found");
    const store = getStore();
    let entries: { slug: string; lastmod: string }[] = [];
    if (store) {
      try {
        entries = await listPricePageEntries(store);
      } catch (err: any) {
        console.warn("Product sitemap read failed:", err?.message || err);
      }
    }
    const chunk = paginateSitemap(entries)[pageNum - 1];
    if (!chunk) return res.status(404).type("text/plain").send("Not found");
    xml(res, productUrlset(chunk));
  });
}
