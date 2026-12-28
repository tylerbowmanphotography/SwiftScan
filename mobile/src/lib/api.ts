/**
 * Client for the SwiftScan backend (the same Express API the web app uses).
 * Requests go to the live site; the session cookie (HttpOnly) is stored by the
 * native networking layer, so sign-in, saved items and quotas work like the web.
 */
import { setAffiliateConfig, type AffiliateConfig } from './affiliate';
import type { FoundPrices } from './findPrices';
import type { ProductScanResult, SavedScanItem } from './types';

export const API_BASE = (process.env.EXPO_PUBLIC_API_BASE || 'https://www.swiftscan.store').replace(/\/$/, '');
export const SITE_URL = API_BASE;

export interface Usage {
  isPro: boolean;
  limit: number | null;
  used: number;
  remaining: number | null;
  exhausted: boolean;
  /** Unused referral bonus scans stacked on today's free limit. */
  bonus?: number;
}

export interface AccountUser {
  email: string;
  isPro: boolean;
  /** Where Pro comes from: only "apple" has an App Store subscription to manage. */
  proSource?: 'apple' | 'stripe' | 'owner' | 'pass' | null;
  /** Owner account: can see usage stats. */
  isAdmin?: boolean;
}


export interface AppConfig {
  affiliate: AffiliateConfig;
  paid: { enabled: boolean; comingSoon: boolean };
  /** Apple In-App Purchase for Pro (server can switch it off without an app update). */
  iap?: { apple?: { enabled: boolean; productIds: string[] } };
  accounts?: { enabled: boolean };
  /** Offer "watch a short ad for extra scans" now (free, not used today, allowed in this region). */
  adReward?: boolean;
  user?: AccountUser | null;
  usage: Usage;
}

// linkBarcode: a barcode that wasn't in any database; the server remembers it for the product
// this photo/search identifies, so the next scan of that barcode is an instant match.
export type ScanInput = (
  | { barcode: string }
  | { textQuery: string }
  | { imageBase64: string; mimeType: string; imageBase64Hi?: string }
  | { imageBase64?: string; textQuery: string; correctionHint: string }
) & { linkBarcode?: string; /** This screen looks prices up in a second step, so answer the photo sooner. */ priceLookup?: boolean };

export type ScanOutcome =
  | { kind: 'found'; data: ProductScanResult; usage?: Usage }
  | { kind: 'notFound'; barcode: string; message: string; lookupIncomplete?: boolean; usage?: Usage }
  | { kind: 'limit'; message: string; usage?: Usage }
  | { kind: 'error'; message: string; code?: string; usage?: Usage; network?: boolean };

type Json = Record<string, any>;

async function request(path: string, init: RequestInit = {}, timeoutMs = 30000): Promise<{ ok: boolean; status: number; data: Json }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(API_BASE + path, {
      credentials: 'include',
      ...init,
      headers: { Accept: 'application/json', 'X-SwiftScan-Client': 'ios', ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.headers || {}) },
      signal: controller.signal,
    });
    const data: Json = await res.json().catch(() => ({}));
    return { ok: res.ok && data?.success !== false, status: res.status, data };
  } catch (e: any) {
    const timedOut = e?.name === 'AbortError';
    return {
      ok: false,
      status: 0,
      data: {
        error: timedOut ? 'That took too long. Check your connection and try again.' : 'Network error. Check your connection and try again.',
        network: !timedOut,
      },
    };
  } finally {
    clearTimeout(timer);
  }
}

const post = (path: string, body: unknown, timeoutMs?: number) =>
  request(path, { method: 'POST', body: JSON.stringify(body ?? {}) }, timeoutMs);
const put = (path: string, body: unknown) => request(path, { method: 'PUT', body: JSON.stringify(body ?? {}) });

export async function loadConfig(): Promise<AppConfig | null> {
  const r = await request('/api/config');
  if (r.status !== 200 || !r.data?.usage) return null;
  setAffiliateConfig(r.data.affiliate);
  return r.data as AppConfig;
}

/** Prices for a scan that came back without one, or null when the search itself failed. */
export async function findPrices(productName: string, brand?: string): Promise<FoundPrices | null> {
  const r = await post('/api/prices', { productName, brand }, 65000);
  return r.ok && Array.isArray(r.data?.prices) ? { prices: r.data.prices } : null;
}

/** Identify a product and get its price check. Scans can take up to a minute on the server. */
export async function scan(input: ScanInput): Promise<ScanOutcome> {
  const r = await post('/api/scan', input, 75000);
  const usage: Usage | undefined = r.data?.usage;
  if (r.status === 429 && r.data?.code === 'FREE_LIMIT_REACHED') {
    return { kind: 'limit', message: r.data.error || "You've used today's free scans.", usage };
  }
  if (r.ok && r.data?.found === false) {
    return {
      kind: 'notFound',
      barcode: r.data.barcode,
      message: r.data.message || "We couldn't identify this barcode.",
      lookupIncomplete: r.data.lookupIncomplete,
      usage,
    };
  }
  if (r.ok && r.data?.data) return { kind: 'found', data: r.data.data as ProductScanResult, usage };
  if (r.status === 0) {
    return { kind: 'error', message: r.data?.error || 'Network error. Check your connection and try again.', network: !!r.data?.network, usage };
  }
  return {
    kind: 'error',
    code: r.data?.code,
    message:
      r.data?.error ||
      r.data?.message ||
      (r.status === 413
        ? 'That photo is too large. Try again.'
        : r.status === 504
          ? 'The price check took too long on our server. Try again in a moment.'
          : 'Scan failed. Please try again.'),
    usage,
  };
}

export interface BarcodeLookupProduct {
  name: string;
  brand?: string;
  category?: string;
  imageUrl?: string;
  source?: string;
}

export async function lookupBarcode(barcode: string): Promise<BarcodeLookupProduct | null> {
  const r = await post('/api/lookup', { barcode }, 10000);
  if (r.ok && r.data?.found && r.data?.product?.name) {
    return r.data.product as BarcodeLookupProduct;
  }
  return null;
}

export async function readTag(
  imageBase64: string,
  mimeType = 'image/jpeg',
): Promise<{ ok: boolean; tagPrice: number | null; wasPrice: number | null; error?: string }> {
  const r = await post('/api/read-tag', { imageBase64, mimeType }, 30000);
  if (r.ok && r.data?.success) {
    return {
      ok: true,
      tagPrice: typeof r.data.tagPrice === 'number' && Number.isFinite(r.data.tagPrice) ? r.data.tagPrice : null,
      wasPrice: typeof r.data.wasPrice === 'number' && Number.isFinite(r.data.wasPrice) ? r.data.wasPrice : null,
    };
  }
  return { ok: false, tagPrice: null, wasPrice: null, error: r.data?.error || "Couldn't read the tag, type it in" };
}

export interface ShelfItem {
  name: string;
  price: number | null;
  wasPrice: number | null;
}

export async function readShelf(
  imageBase64: string,
  mimeType = 'image/jpeg',
): Promise<{ ok: boolean; items: ShelfItem[]; error?: string }> {
  const r = await post('/api/read-shelf', { imageBase64, mimeType }, 30000);
  if (r.ok && r.data?.success && Array.isArray(r.data.items)) {
    const items: ShelfItem[] = r.data.items
      .filter((x: any) => x && typeof x.name === 'string' && x.name.trim())
      .map((x: any) => ({
        name: String(x.name).trim(),
        price: typeof x.price === 'number' && Number.isFinite(x.price) ? x.price : null,
        wasPrice: typeof x.wasPrice === 'number' && Number.isFinite(x.wasPrice) ? x.wasPrice : null,
      }));
    return { ok: true, items };
  }
  return { ok: false, items: [], error: r.data?.error || "Couldn't read items from that photo." };
}

export async function autocomplete(query: string): Promise<string[]> {
  const r = await post('/api/autocomplete', { query }, 10000);
  return Array.isArray(r.data?.suggestions) ? r.data.suggestions : [];
}

export async function askQuestion(p: ProductScanResult, question: string): Promise<{ answer?: string; error?: string }> {
  const r = await post(
    '/api/ask',
    { productName: p.productName, brand: p.brand, category: p.category, summary: p.summary, question },
    60000,
  );
  return r.ok && r.data?.answer ? { answer: r.data.answer } : { error: r.data?.error || "Couldn't get an answer. Try again." };
}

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
  error?: string;
}

export async function findCoupons(p: ProductScanResult): Promise<CouponSearch> {
  const r = await post('/api/coupons', { productName: p.productName, brand: p.brand, category: p.category }, 50000);
  if (!r.ok || !r.data?.success) return { coupons: [], links: [], searched: false, error: r.data?.error || "Couldn't search for coupons." };
  return {
    coupons: Array.isArray(r.data.coupons) ? r.data.coupons : [],
    links: Array.isArray(r.data.links) ? r.data.links : [],
    searched: !!r.data.searched,
  };
}

export interface ProductRating {
  rating: number;
  reviewCount?: number;
  source: string;
  sourceUrl: string;
}

/** A real star rating found on the web, or null. Never throws: ratings are optional. */
export async function findRating(p: ProductScanResult): Promise<ProductRating | null> {
  try {
    const r = await post('/api/rating', { productName: p.productName, brand: p.brand }, 45000);
    const v = r.ok && r.data?.success ? r.data.rating : null;
    return v && typeof v.rating === 'number' ? v : null;
  } catch {
    return null;
  }
}

export const DEAL_STORES = ['Amazon', 'Walmart', 'Target', 'Best Buy', 'Home Depot', "Lowe's", 'Costco', "Kohl's", 'Nike', 'Apple'] as const;

export async function fetchDeals(store: string): Promise<CouponSearch> {
  const r = await request(`/api/deals?store=${encodeURIComponent(store)}`, {}, 55000);
  if (!r.ok || !r.data?.success) return { coupons: [], links: [], searched: false, error: r.data?.error || "Couldn't load deals." };
  return {
    coupons: Array.isArray(r.data.coupons) ? r.data.coupons : [],
    links: Array.isArray(r.data.links) ? r.data.links : [],
    searched: !!r.data.searched,
  };
}

// ---- account (email one-time code) ------------------------------------------------------

export async function requestCode(email: string) {
  const r = await post('/api/auth/request', { email });
  return { ok: r.ok, error: r.ok ? undefined : r.data?.error || 'Could not send the code.' };
}

export async function verifyCode(email: string, code: string, ref?: string) {
  const r = await post('/api/auth/verify', { email, code, ...(ref ? { ref } : {}) });
  return { ok: r.ok, error: r.ok ? undefined : r.data?.error || 'Could not verify the code.', referral: r.data?.referral as string | undefined };
}

export interface ReferralStatus {
  code: string;
  url: string;
  bonus: number;
  monthEarned: number;
  monthCap: number;
  perReferral: number;
  appliedCode: string | null;
  status: string | null;
  canApply: boolean;
}

export async function fetchReferral(): Promise<ReferralStatus | null> {
  const r = await request('/api/referral');
  if (!r.ok || typeof r.data?.code !== 'string') return null;
  return r.data as ReferralStatus;
}

export async function applyReferral(code: string): Promise<{ ok: boolean; error?: string; message?: string }> {
  const r = await post('/api/referral/apply', { code });
  return { ok: r.ok, error: r.ok ? undefined : r.data?.error, message: r.data?.message };
}

export async function logout() {
  await post('/api/auth/logout', {});
}

// ---- Pro via Apple In-App Purchase --------------------------------------------------------

export type AppleVerifyResult =
  | { ok: true; usage?: Usage }
  | { ok: false; code?: string; error: string; retryable: boolean };

/** Send StoreKit's signed transaction to the server, which checks it with Apple and unlocks Pro. */
export async function verifyApplePurchase(signedTransaction: string): Promise<AppleVerifyResult> {
  const r = await post('/api/iap/apple', { signedTransaction }, 30000);
  if (r.ok && r.data?.success) return { ok: true, usage: r.data.usage };
  const code: string | undefined = r.data?.code;
  return {
    ok: false,
    code,
    error: r.data?.error || "Couldn't confirm your purchase. Tap Restore purchases to try again.",
    // Server/network trouble: keep the transaction unfinished so StoreKit delivers it again.
    retryable: r.status === 0 || r.status >= 500,
  };
}

// ---- saved items + price alerts (signed in) ----------------------------------------------

export async function fetchServerItems(): Promise<SavedScanItem[] | null> {
  const r = await request('/api/items');
  return r.ok && Array.isArray(r.data?.items) ? r.data.items : null;
}

export async function saveServerItems(items: SavedScanItem[]): Promise<boolean> {
  // Local photo files only exist on this phone, so they're not uploaded.
  const portable = items.map((i) => (i.thumbnailUrl?.startsWith('file:') ? { ...i, thumbnailUrl: undefined } : i));
  return (await put('/api/items', { items: portable })).ok;
}

export async function setPriceAlert(productName: string, brand: string, targetPrice: number) {
  const r = await put('/api/alerts', { productName, brand, targetPrice });
  return { ok: r.ok, signInRequired: r.status === 401, error: r.ok ? undefined : r.data?.error || 'Could not save the alert.' };
}

export async function registerPushToken(token: string): Promise<boolean> {
  return (await post('/api/push/register', { token })).ok;
}

export async function removePriceAlert(productName: string) {
  await post('/api/alerts/remove', { productName });
}


export async function deleteAccount() {
  const r = await post('/api/account/delete', { confirm: true });
  return { ok: r.ok, error: r.ok ? undefined : r.data?.error || "Couldn't delete your account. Please try again." };
}

export interface ScannedReceiptResponse {
  ok: boolean;
  storeName: string | null;
  purchaseDate: string | null;
  items: { name: string; price: number | null }[];
  total: number | null;
  error?: string;
}

/** Reads a receipt photo only when the shopper asks. Does not guess missing fields. */
export async function readReceipt(imageBase64: string, mimeType = 'image/jpeg'): Promise<ScannedReceiptResponse> {
  const empty = { storeName: null, purchaseDate: null, items: [] as { name: string; price: number | null }[], total: null };
  const r = await post('/api/read-receipt', { imageBase64, mimeType }, 30000);
  if (!r.ok || !r.data?.success) return { ok: false, ...empty, error: r.data?.error || "Couldn't read that receipt." };
  const items = Array.isArray(r.data.items)
    ? r.data.items.filter((row: any) => row && typeof row.name === 'string').map((row: any) => ({
        name: String(row.name),
        price: typeof row.price === 'number' ? row.price : null,
      }))
    : [];
  return {
    ok: true,
    storeName: typeof r.data.storeName === 'string' ? r.data.storeName : null,
    purchaseDate: typeof r.data.purchaseDate === 'string' ? r.data.purchaseDate : null,
    total: typeof r.data.total === 'number' ? r.data.total : null,
    items,
  };
}

export async function saveDeadlineReminder(body: {
  receiptId: string;
  kind: 'return' | 'warranty' | 'pricedrop';
  itemTitle: string;
  storeName: string;
  deadline: string;
  enabled: boolean;
  /** pricedrop only */
  paidPrice?: number;
  brand?: string;
}): Promise<{ ok: boolean; saved: boolean; message?: string; error?: string; code?: string }> {
  const r = await put('/api/deadline-reminders', body);
  if (r.data?.emailConfigured === false) {
    return { ok: true, saved: false, message: r.data.message || "Email reminders aren't available right now. Add the date to your calendar instead." };
  }
  if (!r.ok) return { ok: false, saved: false, error: r.data?.error || "Couldn't save the reminder.", code: r.data?.code };
  return { ok: true, saved: r.data?.saved !== false };
}

/** One-time token for a rewarded ad. Google's server callback, not the app, grants the scans. */
export async function rewardToken(): Promise<{ ok: true; token: string; adUnitId: string; scans: number } | { ok: false; error: string; used?: boolean }> {
  const r = await post('/api/ads/reward-token', {});
  if (r.ok && typeof r.data?.token === 'string' && typeof r.data?.adUnitId === 'string') {
    return { ok: true, token: r.data.token, adUnitId: r.data.adUnitId, scans: Number(r.data.scans) || 3 };
  }
  return { ok: false, error: String(r.data?.error || 'Could not start the ad. Try again.'), used: r.status === 429 };
}

export interface AssistantKey {
  id: string;
  name: string;
  hint: string;
  createdAt: number;
}

export async function fetchAssistantKeys(): Promise<AssistantKey[] | null> {
  const r = await request('/api/keys');
  return r.ok && Array.isArray(r.data?.keys) ? r.data.keys : null;
}

/** The key itself comes back once, here. The server keeps only a hash. */
export async function createAssistantKey(name: string): Promise<{ key?: string; error?: string }> {
  const r = await post('/api/keys', { name });
  return r.ok ? { key: r.data?.key } : { error: r.data?.error };
}

export async function revokeAssistantKey(id: string): Promise<boolean> {
  return (await post('/api/keys/revoke', { id })).ok;
}

export interface OwnerUser {
  email: string;
  joined: number;
  plan: 'free' | 'apple' | 'stripe' | 'owner' | 'pass';
  until: number | null;
  savedScans?: number;
  alerts?: number;
  bonusScans?: number;
}

export interface OwnerSwitches {
  ads: boolean;
  webSearch: boolean;
  assistant: boolean;
  dailyEmail: boolean;
  problemEmail: boolean;
  eventEmail: boolean;
  dailyLimitUsd: number;
}

export interface OwnerOverview {
  tiles: { label: string; value: string; note?: string }[];
  split: { label: string; value: number }[];
  prices: { label: string; value: number }[];
  days: { day: string; iphone: number; web: number; scans: number; signups: number; sales: number; failed: number; cost: number }[];
  health: { name: string; ok: boolean; detail: string }[];
  recent: { t: number; name: string; how: string; from: string; ms: number; result: string; error?: string }[];
  users: OwnerUser[];
  switches: OwnerSwitches;
  overLimit: boolean;
  log: { t: number; what: string }[];
}

export const PLAN_NAMES: Record<OwnerUser['plan'], string> = { free: 'Free', apple: 'Pro (App Store)', stripe: 'Pro (website)', owner: 'Owner', pass: 'Pro pass' };

export const OWNER_SWITCHES: { key: Exclude<keyof OwnerSwitches, 'dailyLimitUsd'>; label: string; hint: string }[] = [
  { key: 'webSearch', label: 'Real price search', hint: 'Off saves money but shows AI estimates only.' },
  { key: 'ads', label: 'Ads for extra scans', hint: 'The optional ad in the free iPhone app.' },
  { key: 'assistant', label: 'Muse connection', hint: 'Off blocks her without removing the key.' },
  { key: 'dailyEmail', label: 'Morning summary email', hint: "Yesterday's numbers, sent to you." },
  { key: 'problemEmail', label: 'Problem alert email', hint: 'When 5 scans fail in an hour. At most one every 6 hours.' },
  { key: 'eventEmail', label: 'New account and sale emails', hint: 'One email each time, up to 20 a day.' },
];

type OwnerResult<K extends string, V> = { [k in K]?: V } & { error?: string };

export async function fetchOwnerOverview(days: number): Promise<OwnerOverview | null> {
  const r = await request(`/api/admin/overview?days=${days}`);
  return r.ok && Array.isArray(r.data?.tiles) ? (r.data as OwnerOverview) : null;
}

export async function findOwnerUser(email: string): Promise<OwnerResult<'user', OwnerUser>> {
  const r = await request(`/api/admin/user?email=${encodeURIComponent(email)}`);
  return r.ok ? { user: r.data.user } : { error: r.data?.error || 'Could not look that up.' };
}

export async function changeOwnerUser(email: string, action: 'grantPro' | 'removeGrant' | 'addScans', amount?: number): Promise<OwnerResult<'user', OwnerUser>> {
  const r = await post('/api/admin/user', { email, action, amount });
  return r.ok ? { user: r.data.user } : { error: r.data?.error || 'That did not work.' };
}

export async function saveOwnerSwitches(patch: Partial<OwnerSwitches>): Promise<OwnerResult<'switches', OwnerSwitches>> {
  const r = await post('/api/admin/switches', patch);
  return r.ok ? { switches: r.data.switches } : { error: r.data?.error || 'Could not save that.' };
}
