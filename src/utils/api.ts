import type { FoundPrices } from './findPrices';
import type { CouponSearch } from '../types';
import { setAffiliateConfig, AffiliateConfig } from './affiliate';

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
  /** Owner account: can see usage stats. */
  isAdmin?: boolean;
}



export interface ProPriceInfo {
  amount: number;
  currency: string;
  interval: string | null;
}

export interface AppConfig {
  affiliate: AffiliateConfig;
  paid: {
    enabled: boolean;
    comingSoon: boolean;
    price?: ProPriceInfo | null;
    annualPrice?: ProPriceInfo | null;
    weekendPass?: ProPriceInfo | null;
    plans?: { monthly?: boolean; annual?: boolean; weekend?: boolean };
  };
  accounts?: { enabled: boolean };
  user?: AccountUser | null;
  usage: Usage;
}

export const USAGE_EVENT = 'swiftscan:usage';
export const LIMIT_EVENT = 'swiftscan:limit';

/** fetch('/api/scan') that also reports quota usage / limit-reached to the app via window events. */
export async function scanFetch(body: unknown): Promise<Response> {
  const res = await fetch('/api/scan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(body),
  });
  try {
    const data = await res.clone().json();
    if (data?.usage) window.dispatchEvent(new CustomEvent(USAGE_EVENT, { detail: data.usage }));
    if (res.status === 429 && data?.code === 'FREE_LIMIT_REACHED') {
      window.dispatchEvent(new CustomEvent(LIMIT_EVENT, { detail: { usage: data.usage, message: data.error, upgradeAvailable: !!data?.upgrade?.available } }));
    }
  } catch {
    /* non-JSON response; the caller handles it */
  }
  return res;
}

export async function loadConfig(): Promise<AppConfig | null> {
  try {
    const res = await fetch('/api/config', { credentials: 'same-origin' });
    if (!res.ok) return null;
    const cfg = (await res.json()) as AppConfig;
    setAffiliateConfig(cfg.affiliate);
    return cfg;
  } catch {
    return null;
  }
}

export async function startCheckout(plan?: 'monthly' | 'annual' | 'weekend'): Promise<{ url?: string; comingSoon?: boolean; signInRequired?: boolean; error?: string }> {
  try {
    const res = await fetch('/api/checkout', {
      method: 'POST',
      credentials: 'same-origin',
      headers: plan ? { 'Content-Type': 'application/json' } : undefined,
      body: plan ? JSON.stringify({ plan }) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.url) return { url: data.url };
    return { comingSoon: !!data.comingSoon, signInRequired: data.code === 'SIGN_IN_REQUIRED', error: data.error || 'Checkout is unavailable right now.' };
  } catch {
    return { error: 'Network error. Please try again.' };
  }
}

export async function verifyCheckout(sessionId: string): Promise<{ ok: boolean; signInRequired?: boolean; error?: string }> {
  try {
    const res = await fetch(`/api/checkout/verify?session_id=${encodeURIComponent(sessionId)}`, { credentials: 'same-origin' });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) {
      window.dispatchEvent(new CustomEvent(USAGE_EVENT, { detail: data.usage }));
      return { ok: true };
    }
    return { ok: false, signInRequired: data.code === 'SIGN_IN_REQUIRED', error: data.error || 'Could not confirm payment.' };
  } catch {
    return { ok: false, error: 'Network error.' };
  }
}

// ---------------------------------------------------------------------------
// Accounts, billing portal, synced items and price alerts
// ---------------------------------------------------------------------------

async function postJson(url: string, method: string, body?: unknown): Promise<{ ok: boolean; status: number; data: any }> {
  try {
    const res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok && data?.success !== false, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: 'Network error. Please try again.' } };
  }
}

export async function requestSignInCode(email: string): Promise<{ ok: boolean; error?: string }> {
  const r = await postJson('/api/auth/request', 'POST', { email });
  return { ok: r.ok, error: r.ok ? undefined : r.data?.error || 'Could not send the code.' };
}

export async function verifySignInCode(email: string, code: string, ref?: string): Promise<{ ok: boolean; error?: string; referral?: string }> {
  let codeRef = ref?.trim();
  if (!codeRef) {
    try {
      codeRef = localStorage.getItem('ss_ref') || undefined;
    } catch {
      /* private mode */
    }
  }
  const r = await postJson('/api/auth/verify', 'POST', { email, code, ...(codeRef ? { ref: codeRef } : {}) });
  return { ok: r.ok, error: r.ok ? undefined : r.data?.error || 'Could not verify the code.', referral: r.data?.referral };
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
  try {
    const res = await fetch('/api/referral', { credentials: 'same-origin' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.code) return null;
    return data as ReferralStatus;
  } catch {
    return null;
  }
}

export async function applyReferral(code: string): Promise<{ ok: boolean; error?: string; message?: string }> {
  const r = await postJson('/api/referral/apply', 'POST', { code });
  return { ok: r.ok, error: r.ok ? undefined : r.data?.error, message: r.data?.message };
}

export async function captureReferral(code: string): Promise<void> {
  await postJson('/api/referral/capture', 'POST', { code });
}

export async function signOut(): Promise<void> {
  await postJson('/api/auth/logout', 'POST', {});
}

export async function openBillingPortal(): Promise<{ url?: string; error?: string }> {
  const r = await postJson('/api/billing-portal', 'POST', {});
  return r.ok && r.data?.url ? { url: r.data.url } : { error: r.data?.error || 'Could not open billing right now.' };
}

export async function fetchServerItems(): Promise<any[] | null> {
  try {
    const res = await fetch('/api/items', { credentials: 'same-origin' });
    if (!res.ok) return null;
    const data = await res.json();
    return Array.isArray(data.items) ? data.items : null;
  } catch {
    return null;
  }
}

export async function pushServerItems(items: unknown[]): Promise<boolean> {
  return (await postJson('/api/items', 'PUT', { items })).ok;
}

export async function saveServerAlert(productName: string, brand: string | undefined, targetPrice: number): Promise<{ ok: boolean; error?: string }> {
  const r = await postJson('/api/alerts', 'PUT', { productName, brand, targetPrice });
  return { ok: r.ok, error: r.ok ? undefined : r.data?.error || 'Could not save the alert.' };
}

export async function removeServerAlert(productName: string): Promise<void> {
  await postJson('/api/alerts/remove', 'POST', { productName });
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
  try {
    const res = await fetch('/api/read-receipt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ imageBase64, mimeType }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) return { ok: false, ...empty, error: data.error || "Couldn't read that receipt." };
    const items = Array.isArray(data.items)
      ? data.items.filter((row: any) => row && typeof row.name === 'string').map((row: any) => ({
          name: String(row.name),
          price: typeof row.price === 'number' ? row.price : null,
        }))
      : [];
    return {
      ok: true,
      storeName: typeof data.storeName === 'string' ? data.storeName : null,
      purchaseDate: typeof data.purchaseDate === 'string' ? data.purchaseDate : null,
      total: typeof data.total === 'number' ? data.total : null,
      items,
    };
  } catch {
    return { ok: false, ...empty, error: 'Network error. Please try again.' };
  }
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
  const r = await postJson('/api/deadline-reminders', 'PUT', body);
  if (r.data?.emailConfigured === false) {
    return { ok: true, saved: false, message: r.data.message || "Email reminders aren't available right now. Add the date to your calendar instead." };
  }
  if (!r.ok) return { ok: false, saved: false, error: r.data?.error || "Couldn't save the reminder.", code: r.data?.code };
  return { ok: true, saved: r.data?.saved !== false };
}

export async function findCoupons(productName: string, brand?: string, category?: string): Promise<CouponSearch> {
  const res = await fetch('/api/coupons', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ productName, brand, category }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) throw new Error(data.error || 'Could not search for coupons.');
  return { coupons: data.coupons || [], links: data.links || [], searched: !!data.searched };
}

/** Prices for a scan that came back without one, or null when the search itself failed. */
export async function findPrices(productName: string, brand?: string): Promise<FoundPrices | null> {
  try {
    const res = await fetch('/api/prices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ productName, brand }),
    });
    const data = await res.json().catch(() => ({}));
    return res.ok && data.success && Array.isArray(data.prices) ? { prices: data.prices } : null;
  } catch {
    return null;
  }
}

export interface ProductRating {
  rating: number;
  reviewCount?: number;
  source: string;
  sourceUrl: string;
}

/** A real star rating found on the web, or null. Never throws: ratings are optional. */
export async function findRating(productName: string, brand?: string): Promise<ProductRating | null> {
  try {
    const res = await fetch('/api/rating', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ productName, brand }),
    });
    const data = await res.json().catch(() => ({}));
    return res.ok && data.success && data.rating && typeof data.rating.rating === 'number' ? data.rating : null;
  } catch {
    return null;
  }
}

export const DEAL_STORES = ['Amazon', 'Walmart', 'Target', 'Best Buy', 'Home Depot', "Lowe's", 'Costco', "Kohl's", 'Nike', 'Apple'] as const;

export async function fetchDeals(store: string): Promise<CouponSearch> {
  const res = await fetch(`/api/deals?store=${encodeURIComponent(store)}`, { credentials: 'same-origin' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) throw new Error(data.error || 'Could not load deals.');
  return { coupons: data.coupons || [], links: data.links || [], searched: !!data.searched };
}

export interface AssistantKey {
  id: string;
  name: string;
  hint: string;
  createdAt: number;
}

export async function fetchAssistantKeys(): Promise<AssistantKey[] | null> {
  const r = await postJson('/api/keys', 'GET');
  return r.ok && Array.isArray(r.data?.keys) ? r.data.keys : null;
}

/** The key itself comes back once, here. The server keeps only a hash. */
export async function createAssistantKey(name: string): Promise<{ key?: string; error?: string }> {
  const r = await postJson('/api/keys', 'POST', { name });
  return r.ok ? { key: r.data?.key } : { error: r.data?.error };
}

export async function revokeAssistantKey(id: string): Promise<boolean> {
  return (await postJson('/api/keys/revoke', 'POST', { id })).ok;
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
  const r = await postJson(`/api/admin/overview?days=${days}`, 'GET');
  return r.ok && Array.isArray(r.data?.tiles) ? (r.data as OwnerOverview) : null;
}

export async function findOwnerUser(email: string): Promise<OwnerResult<'user', OwnerUser>> {
  const r = await postJson(`/api/admin/user?email=${encodeURIComponent(email)}`, 'GET');
  return r.ok ? { user: r.data.user } : { error: r.data?.error || 'Could not look that up.' };
}

export async function changeOwnerUser(email: string, action: 'grantPro' | 'removeGrant' | 'addScans', amount?: number): Promise<OwnerResult<'user', OwnerUser>> {
  const r = await postJson('/api/admin/user', 'POST', { email, action, amount });
  return r.ok ? { user: r.data.user } : { error: r.data?.error || 'That did not work.' };
}

export async function saveOwnerSwitches(patch: Partial<OwnerSwitches>): Promise<OwnerResult<'switches', OwnerSwitches>> {
  const r = await postJson('/api/admin/switches', 'POST', patch);
  return r.ok ? { switches: r.data.switches } : { error: r.data?.error || 'Could not save that.' };
}
