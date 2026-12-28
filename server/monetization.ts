/**
 * Monetization: affiliate config, free-scan quota, Stripe Checkout / billing portal / webhook.
 *
 * With a database (Upstash Redis) + email sign-in configured:
 *   - Pro entitlement lives in the DB, keyed by the signed-in user's email (portable across devices)
 *   - the free-scan quota is enforced server-side (per signed-in user, per device cookie and per IP)
 * Without them everything degrades to the previous behaviour: signed-cookie quota + cookie Pro flag.
 */
import crypto from "crypto";
import type { Express, Request, Response, NextFunction } from "express";
import { getStore, type Store } from "./db";
import { isAuthEnabled, readSessionEmail, upsertUser, getUser } from "./auth";
import { clean, hmac, safeEqual, readCookie, setCookie, clientIp, hashShort, appOrigin, today, normalizeEmail } from "./util";
import { appleProProductIds, appleTxStatus, getAppleVerifier } from "./apple";
import { tellOwner } from "./admin";
import { isAdminEmail, readStats, recordOpen, recordPurchaseStat, recordScanStat } from "./stats";
import { countsAsBillableScan } from "./scanCount";
import { consumeBonusScan, creditReferralOnFirstScan, readBonusAllowance } from "./referral";
import { applyEbayPartner, ebaySearchUrl } from "../src/utils/reseller";
import { adBonusToday, adRewardAllowedHere, canEarnAdReward, registerRewardedAdRoutes } from "./rewardedAds";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

export function getAffiliateConfig() {
  const prefix = (name: string) => {
    const v = clean(process.env[name]);
    return /^https:\/\//i.test(v) ? v : "";
  };
  return {
    amazonTag: clean(process.env.AMAZON_ASSOCIATE_TAG),
    ebayCampaignId: clean(process.env.EBAY_CAMPAIGN_ID),
    // Impact-style deep-link prefixes, e.g. https://goto.walmart.com/c/123456/568844/9383
    walmartLinkPrefix: prefix("WALMART_IMPACT_LINK_PREFIX"),
    targetLinkPrefix: prefix("TARGET_IMPACT_LINK_PREFIX"),
    bestBuyLinkPrefix: prefix("BESTBUY_IMPACT_LINK_PREFIX"),
    // Optional Skimlinks Publisher ID for non-Amazon stores without direct Impact/EPN links
    skimlinksId: clean(process.env.SKIMLINKS_PUBLISHER_ID),
  };
}

export function getFreeScanLimit(): number {
  const raw = clean(process.env.FREE_SCANS_PER_DAY).toLowerCase();
  if (raw === "unlimited" || raw === "-1") return Infinity;
  const n = Number(raw);
  return raw !== "" && Number.isInteger(n) && n >= 0 ? n : 5;
}

function getIpLimit(limit: number): number {
  if (!Number.isFinite(limit)) return Infinity;
  const raw = Number(clean(process.env.FREE_SCANS_PER_IP_PER_DAY));
  // Shared Wi-Fi / mobile carrier NAT means many people can share one IP, so the IP
  // backstop is looser than the per-device limit by default.
  return Number.isInteger(raw) && raw >= limit ? raw : Math.max(limit * 3, limit);
}

const stripeConfig = () => ({
  secretKey: clean(process.env.STRIPE_SECRET_KEY),
  priceId: clean(process.env.STRIPE_PRICE_ID),
  annualPriceId: clean(process.env.STRIPE_ANNUAL_PRICE_ID),
  weekendPriceId: clean(process.env.STRIPE_WEEKEND_PASS_PRICE_ID),
  webhookSecret: clean(process.env.STRIPE_WEBHOOK_SECRET),
});

export const isStripeEnabled = () => {
  const c = stripeConfig();
  return !!(c.secretKey && (c.priceId || c.annualPriceId || c.weekendPriceId));
};

/** One-time 48-hour Pro pass. Not a subscription. */
export const WEEKEND_PASS_MS = 48 * 60 * 60 * 1000;

export interface StripePriceInfo {
  amount: number;
  currency: string;
  interval: string | null;
}

const proPriceCache = new Map<string, { at: number; value: StripePriceInfo | null }>();

async function lookupPriceById(priceId: string): Promise<StripePriceInfo | null> {
  if (!priceId || !stripeConfig().secretKey) return null;
  const cached = proPriceCache.get(priceId);
  if (cached && Date.now() - cached.at < 10 * 60_000) return cached.value;
  try {
    const stripe = await getStripe();
    const price = await stripe.prices.retrieve(priceId);
    const cents = typeof price?.unit_amount === "number" ? price.unit_amount : Number(price?.unit_amount_decimal);
    const amount = Number.isFinite(cents) && cents > 0 ? Math.round(cents) / 100 : null;
    const value = amount
      ? {
          amount,
          currency: String(price.currency || "usd"),
          interval: price.recurring?.interval ? String(price.recurring.interval) : null,
        }
      : null;
    proPriceCache.set(priceId, { at: Date.now(), value });
    return value;
  } catch (err: any) {
    console.warn("Pro price lookup failed:", err?.message || err);
    return cached?.value ?? null;
  }
}

/** Public Stripe price (amount in major units, billing interval). Null when Stripe is unset or the lookup fails. */
export async function lookupProPrice(): Promise<StripePriceInfo | null> {
  return lookupPriceById(stripeConfig().priceId);
}

/** Optional annual Stripe price. Null when STRIPE_ANNUAL_PRICE_ID is unset, Stripe is off, or lookup fails. */
export async function lookupAnnualProPrice(): Promise<StripePriceInfo | null> {
  return lookupPriceById(stripeConfig().annualPriceId);
}

/** Optional 48-hour pass price. Null when STRIPE_WEEKEND_PASS_PRICE_ID is unset or the lookup fails. */
export async function lookupWeekendPassPrice(): Promise<StripePriceInfo | null> {
  return lookupPriceById(stripeConfig().weekendPriceId);
}

const hostIs = (host: string, domain: string) => host === domain || host.endsWith("." + domain);

/** Amazon search with AMAZON_ASSOCIATE_TAG when that env var is set. */
export function amazonLookupUrl(productName: string): string {
  const url = new URL("https://www.amazon.com/s");
  url.searchParams.set("k", productName);
  const tag = getAffiliateConfig().amazonTag;
  if (tag) url.searchParams.set("tag", tag);
  return url.toString();
}

/** eBay search. EPN params are added only when EBAY_CAMPAIGN_ID is set. */
export function ebayLookupUrl(productName: string): string {
  return ebaySearchUrl(productName, getAffiliateConfig().ebayCampaignId);
}

/** Adds the Amazon tag or eBay Partner Network params when the URL is one of those stores. */
export function decorateRetailUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return raw;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return raw;
  const host = url.hostname.toLowerCase();
  const cfg = getAffiliateConfig();
  if (hostIs(host, "amazon.com")) {
    url.searchParams.delete("tag");
    if (cfg.amazonTag) url.searchParams.set("tag", cfg.amazonTag);
    return url.toString();
  }
  if (hostIs(host, "ebay.com")) {
    applyEbayPartner(url, cfg.ebayCampaignId);
    return url.toString();
  }
  return url.toString();
}

/**
 * Whether new Pro upgrades are sold. Off unless PRO_SALES=on (and Stripe is configured).
 * Turning sales off doesn't touch existing subscribers: their Pro status, the billing portal and
 * the Stripe webhook keep working, so they can still manage or cancel.
 */
export const isProSalesOpen = () => isStripeEnabled() && clean(process.env.PRO_SALES).toLowerCase() === "on";

/** Whether the iPhone app offers Pro through Apple In-App Purchase. On unless APPLE_IAP=off. */
export const isAppleIapOpen = () => clean(process.env.APPLE_IAP).toLowerCase() !== "off" && isAuthEnabled();

/** Accounts (sign-in + stored Pro status) are on only when both the DB and the email provider are configured. */
export const accountsEnabled = () => isAuthEnabled();

// Stripe client factory (overridable in tests).
let stripeOverride: any;
export function setStripeForTests(s: any) {
  stripeOverride = s;
}
async function getStripe(): Promise<any> {
  if (stripeOverride) return stripeOverride;
  const { default: Stripe } = await import("stripe");
  return new Stripe(stripeConfig().secretKey);
}

// ---------------------------------------------------------------------------
// Pro entitlement (database)
// ---------------------------------------------------------------------------

export interface ProRecord {
  status: string; // Stripe subscription status, or "canceled"; Apple: "active" | "past_due" | "canceled"
  /** Where Pro was bought. Missing on older records = Stripe. */
  source?: "stripe" | "apple";
  customerId?: string;
  /** Stripe subscription ID, or for Apple the original transaction ID. */
  subscriptionId?: string;
  appleEnvironment?: string;
  periodEnd?: number; // ms
  graceUntil?: number; // ms; set when a payment fails
  updatedAt: number;
}

const PAST_DUE_GRACE_MS = 3 * 86400_000;

/**
 * Comped accounts: emails in UNLIMITED_EMAILS (comma-separated, set on the host) always get Pro
 * (unlimited scans, Pro alert limits) once signed in with that email. No payment record needed.
 */
export function isUnlimitedEmail(email: string | null | undefined): boolean {
  const e = normalizeEmail(email);
  if (!e) return false;
  return clean(process.env.UNLIMITED_EMAILS)
    .split(/[,\s]+/)
    .map((x) => normalizeEmail(x))
    .includes(e);
}

// Apple renewals can land a little after the old period ends; don't drop Pro in that gap.
const APPLE_EXPIRY_SLACK_MS = 6 * 3600_000;

/**
 * Where an active Pro comes from, so apps only offer the matching "manage" screen.
 * "owner" = unlimited account, "pass" = weekend pass or trial (nothing to manage).
 */
export async function proSourceFor(email: string): Promise<"apple" | "stripe" | "owner" | "pass"> {
  if (isUnlimitedEmail(email)) return "owner";
  try {
    const rec = await getStore()?.get<ProRecord>(`pro:${email}`);
    if (rec && proRecordActive(rec)) return rec.source === "apple" ? "apple" : "stripe";
  } catch {}
  return "pass";
}

export function proRecordActive(rec: ProRecord | null | undefined, now = Date.now()): boolean {
  if (!rec) return false;
  // Apple: trust the period end we verified, in case a cancel/expire notification never arrives.
  if (rec.source === "apple" && rec.status === "active" && rec.periodEnd && rec.periodEnd + APPLE_EXPIRY_SLACK_MS < now) return false;
  if (rec.status === "active" || rec.status === "trialing") return true;
  if (rec.status === "past_due") return !!rec.graceUntil && rec.graceUntil > now;
  return false;
}

async function getProRecord(email: string): Promise<ProRecord | null> {
  const s = getStore();
  return s ? s.get<ProRecord>(`pro:${email}`) : null;
}

async function putProRecord(email: string, patch: Partial<ProRecord>) {
  const s = getStore();
  if (!s) throw new Error("No database configured");
  const prev = (await s.get<ProRecord>(`pro:${email}`)) || ({} as ProRecord);
  const next: ProRecord = { ...prev, ...patch, updatedAt: Date.now() };
  if (next.status === "past_due") next.graceUntil = next.graceUntil && prev.status === "past_due" ? next.graceUntil : Date.now() + PAST_DUE_GRACE_MS;
  else delete next.graceUntil;
  await s.set(`pro:${email}`, next);
  if (next.customerId) {
    await s.set(`cust:${next.customerId}`, email);
    await upsertUser(email, { stripeCustomerId: next.customerId });
  }
}

/**
 * Used when an account is deleted: stops any Stripe subscription right away (so nobody keeps
 * paying for an account that no longer exists) and removes the stored Pro + customer records.
 */
export async function endProForDeletedAccount(email: string): Promise<void> {
  const s = getStore();
  if (!s) return;
  const rec = await getProRecord(email);
  if (rec?.subscriptionId && rec.status !== "canceled" && isStripeEnabled()) {
    const stripe = await getStripe();
    try {
      await stripe.subscriptions.cancel(rec.subscriptionId);
    } catch (err: any) {
      // Already canceled/missing on Stripe is fine; anything else must stop the deletion.
      if (err?.code !== "resource_missing") throw err;
    }
  }
  if (rec?.customerId) await s.del(`cust:${rec.customerId}`);
  // Apple subscriptions can't be canceled by us (the person cancels in iPhone Settings); just unlink.
  if (rec?.source === "apple" && rec.subscriptionId) await s.del(`appleotx:${rec.subscriptionId}`);
  await s.del(`pro:${email}`);
  await s.del(`weekend:${email}`);
}

async function emailForCustomer(customerId: string | undefined, hint?: string | null): Promise<string | null> {
  const fromHint = normalizeEmail(hint);
  if (fromHint) return fromHint;
  if (!customerId) return null;
  const s = getStore();
  const mapped = s ? await s.get<string>(`cust:${customerId}`) : null;
  if (mapped) return mapped;
  try {
    const stripe = await getStripe();
    const c = await stripe.customers.retrieve(customerId);
    return normalizeEmail((c as any)?.email);
  } catch (err: any) {
    console.warn("Stripe customer lookup failed:", err?.message || err);
    return null;
  }
}

const idOf = (v: any): string | undefined => (typeof v === "string" ? v : v?.id) || undefined;

function periodEndMs(sub: any): number | undefined {
  const sec = sub?.current_period_end ?? sub?.items?.data?.[0]?.current_period_end;
  return typeof sec === "number" ? sec * 1000 : undefined;
}

export interface WeekendPassRecord {
  expiresAt: number;
  customerId?: string;
  sessionId?: string;
  /** Given by the owner rather than bought. */
  granted?: boolean;
  updatedAt: number;
}

export async function readWeekendPass(email: string): Promise<WeekendPassRecord | null> {
  const s = getStore();
  if (!s) return null;
  return s.get<WeekendPassRecord>(`weekend:${email}`);
}

export async function weekendPassActive(email: string | null | undefined, now = Date.now()): Promise<boolean> {
  if (!email) return false;
  const rec = await readWeekendPass(email);
  return !!rec && typeof rec.expiresAt === "number" && rec.expiresAt > now;
}

/** Grants 48 hours of Pro. The same Checkout session does not extend the pass twice. */
export async function grantWeekendPass(
  email: string,
  opts: { customerId?: string; sessionId?: string; now?: number } = {},
): Promise<WeekendPassRecord> {
  const s = getStore();
  if (!s) throw new Error("No database configured");
  const now = opts.now ?? Date.now();
  const prev = await readWeekendPass(email);
  if (opts.sessionId && prev?.sessionId === opts.sessionId) return prev;
  const next: WeekendPassRecord = {
    // Never shorten longer time the owner gave.
    expiresAt: Math.max(now + WEEKEND_PASS_MS, prev?.expiresAt || 0),
    customerId: opts.customerId || prev?.customerId,
    sessionId: opts.sessionId,
    updatedAt: now,
  };
  await s.set(`weekend:${email}`, next, { ex: Math.ceil((next.expiresAt - now) / 1000) + 86400 });
  return next;
}

/** Free Pro from the owner. Uses the pass record, so it runs out by itself and never touches billing. */
export async function grantProDays(email: string, days: number): Promise<void> {
  const s = getStore();
  if (!s) throw new Error("No database configured");
  const now = Date.now();
  const prev = await readWeekendPass(email);
  const expiresAt = Math.max(now, prev?.expiresAt || 0) + days * 86400_000;
  await s.set(`weekend:${email}`, { ...prev, expiresAt, updatedAt: now, granted: true }, { ex: Math.ceil((expiresAt - now) / 1000) + 86400 });
}

/** Ends time the owner gave. A pass somebody paid for is left alone. */
export async function removeGrantedPro(email: string): Promise<void> {
  const rec = await readWeekendPass(email);
  if (rec?.granted && !rec.sessionId) await getStore()?.del(`weekend:${email}`);
}

export async function planInfo(email: string): Promise<{ plan: "free" | "apple" | "stripe" | "owner" | "pass"; until: number | null }> {
  if (isUnlimitedEmail(email)) return { plan: "owner", until: null };
  const rec = await getProRecord(email);
  if (proRecordActive(rec)) return { plan: rec?.source === "apple" ? "apple" : "stripe", until: rec?.periodEnd ?? null };
  const pass = await readWeekendPass(email);
  return pass && pass.expiresAt > Date.now() ? { plan: "pass", until: pass.expiresAt } : { plan: "free", until: null };
}

/** Applies one verified Stripe event to the database. Returns a short description (for logs/tests). */
export async function applyStripeEvent(event: any): Promise<string> {
  const obj = event?.data?.object || {};
  switch (event?.type) {
    case "checkout.session.completed": {
      const weekend = obj.mode === "payment" && obj.metadata?.plan === "weekend";
      if (obj.mode && obj.mode !== "subscription" && !weekend) return "ignored (not a subscription)";
      const paid = obj.payment_status === "paid" || obj.payment_status === "no_payment_required";
      const customerId = idOf(obj.customer);
      const email = await emailForCustomer(customerId, obj.client_reference_id || obj.metadata?.email || obj.customer_details?.email || obj.customer_email);
      if (!email) return "no email for session";
      if (!paid) return "session not paid yet";
      if (weekend) {
        await grantWeekendPass(email, { customerId, sessionId: typeof obj.id === "string" ? obj.id : undefined });
        recordPurchaseStat("stripe");
      await tellOwner("SwiftScan: new Pro sale", "Someone just bought Pro on the website.");
        return `weekend pass: ${email}`;
      }
      await putProRecord(email, { status: "active", customerId, subscriptionId: idOf(obj.subscription) });
      recordPurchaseStat("stripe");
      await tellOwner("SwiftScan: new Pro sale", "Someone just bought Pro on the website.");
      return `pro on: ${email}`;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const customerId = idOf(obj.customer);
      const email = await emailForCustomer(customerId, obj.metadata?.email);
      if (!email) return "no email for subscription";
      const status = event.type === "customer.subscription.deleted" ? "canceled" : String(obj.status || "unknown");
      await putProRecord(email, { status, customerId, subscriptionId: obj.id, periodEnd: periodEndMs(obj) });
      return `subscription ${status}: ${email}`;
    }
    case "invoice.payment_failed": {
      const customerId = idOf(obj.customer);
      const email = await emailForCustomer(customerId, obj.customer_email);
      if (!email) return "no email for invoice";
      const existing = await getProRecord(email);
      // Only meaningful if this person has (or had) Pro; keep Pro through a short grace window while Stripe retries.
      if (!existing) return "no pro record";
      if (existing.status === "canceled") return "already canceled";
      await putProRecord(email, { status: "past_due", customerId });
      return `payment failed (grace): ${email}`;
    }
    default:
      return "ignored";
  }
}

// ---------------------------------------------------------------------------
// Cookie-based fallback (no database): signed cookie Pro flag + quota cookie + per-instance IP counter
// ---------------------------------------------------------------------------

const ipCounts = new Map<string, { day: string; count: number }>();
const ipKey = (req: Request) => hashShort(clientIp(req));

function readCookieCount(req: Request, day: string): number {
  const raw = readCookie(req, "ss_q");
  if (!raw) return 0;
  const [d, c, sig] = raw.split(".");
  if (d !== day || !/^\d+$/.test(c || "") || !sig || !safeEqual(sig, hmac(`${d}.${c}`))) return 0;
  return Number(c);
}

function readMemoryIpCount(req: Request, day: string): number {
  const e = ipCounts.get(ipKey(req));
  return e && e.day === day ? e.count : 0;
}

function cookieIsPro(req: Request): boolean {
  const raw = readCookie(req, "ss_pro");
  if (!raw) return false;
  const [exp, sig] = raw.split(".");
  return !!sig && /^\d+$/.test(exp || "") && Number(exp) > Date.now() && safeEqual(sig, hmac(`pro.${exp}`));
}

function recordCookieScan(req: Request, res: Response, day: string) {
  const next = readCookieCount(req, day) + 1;
  setCookie(req, res, "ss_q", `${day}.${next}.${hmac(`${day}.${next}`)}`, 60 * 60 * 36);
  const key = ipKey(req);
  const e = ipCounts.get(key);
  ipCounts.set(key, { day, count: (e && e.day === day ? e.count : 0) + 1 });
  if (ipCounts.size > 20000) {
    for (const [k, v] of ipCounts) if (v.day !== day) ipCounts.delete(k);
    if (ipCounts.size > 20000) ipCounts.clear();
  }
}

// ---------------------------------------------------------------------------
// Usage / quota
// ---------------------------------------------------------------------------

export interface Usage {
  isPro: boolean;
  limit: number | null;
  used: number;
  remaining: number | null;
  exhausted: boolean;
  /** Unused referral bonus scans. Included in limit and remaining. Omitted when zero. */
  bonus?: number;
}

const DEVICE_COOKIE = "ss_d";

function deviceId(req: Request, res?: Response): string | null {
  const raw = readCookie(req, DEVICE_COOKIE);
  if (raw) {
    const [id, sig] = raw.split(".");
    if (id && sig && safeEqual(sig, hmac("dev." + id, 16))) return id;
  }
  if (!res) return null;
  const id = crypto.randomBytes(12).toString("hex");
  setCookie(req, res, DEVICE_COOKIE, `${id}.${hmac("dev." + id, 16)}`, 60 * 60 * 24 * 400);
  // make it visible to the rest of this request too
  req.headers.cookie = `${req.headers.cookie ? req.headers.cookie + "; " : ""}${DEVICE_COOKIE}=${encodeURIComponent(`${id}.${hmac("dev." + id, 16)}`)}`;
  return id;
}

/** Who an ad reward belongs to: this device (signed quota cookie) and, when signed in, the account. */
function rewardOwner(req: Request, email: string | null): { device?: string; user?: string } {
  const dev = deviceId(req);
  return { ...(dev ? { device: dev } : {}), ...(email ? { user: hashShort(email) } : {}) };
}

async function adRewardOpen(req: Request, email: string | null): Promise<boolean> {
  const s = getStore();
  if (!s) return false;
  return canEarnAdReward(s, rewardOwner(req, email)).catch(() => false);
}

const QUOTA_TTL = 60 * 60 * 48;
type QuotaKeys = { device?: string; ip: string; user?: string };

function quotaKeys(req: Request, res: Response | undefined, day: string, email: string | null): QuotaKeys {
  const dev = deviceId(req, res);
  return {
    device: dev ? `q:${day}:d:${dev}` : undefined,
    ip: `q:${day}:i:${ipKey(req)}`,
    user: email ? `q:${day}:u:${hashShort(email)}` : undefined,
  };
}

async function readNum(s: Store, key?: string): Promise<number> {
  if (!key) return 0;
  const v = await s.get<number | string>(key);
  return Number(v) || 0;
}

interface UsageDetail extends Usage {
  email: string | null;
  source: "db" | "cookie";
}

function buildUsage(pro: boolean, used: number, ipUsed: number, allow?: { balance: number; spentToday: number }, adBonus = 0): Usage {
  const base = getFreeScanLimit() + (pro ? 0 : Math.max(0, adBonus));
  const balance = Math.max(0, Math.floor(allow?.balance || 0));
  const spentToday = !pro && Number.isFinite(base) ? Math.max(0, Math.floor(allow?.spentToday || 0)) : 0;
  // spentToday keeps the daily cap stable after a bonus scan is moved out of the balance.
  const extra = !pro && Number.isFinite(base) ? balance + spentToday : 0;
  const limit = Number.isFinite(base) ? base + extra : base;
  const ipBase = getIpLimit(Number.isFinite(base) ? base : limit);
  const ipLimit = Number.isFinite(ipBase) ? ipBase + extra : ipBase;
  const exhausted = !pro && ((Number.isFinite(limit) && used >= limit) || (Number.isFinite(ipLimit) && ipUsed >= ipLimit));
  const usage: Usage = {
    isPro: pro,
    limit: Number.isFinite(limit) ? limit : null,
    used,
    remaining: pro || !Number.isFinite(limit) ? null : exhausted ? 0 : Math.max(limit - used, 0),
    exhausted,
  };
  if (!pro && balance > 0) usage.bonus = balance;
  return usage;
}

export async function getUsageDetail(req: Request, res?: Response): Promise<UsageDetail> {
  const day = today();
  const store = getStore();
  const email = isAuthEnabled() ? readSessionEmail(req) : null;
  if (store) {
    try {
      const pro =
        isUnlimitedEmail(email) ||
        (email ? proRecordActive(await getProRecord(email)) || (await weekendPassActive(email)) : false) ||
        cookieIsPro(req);
      const keys = quotaKeys(req, res, day, email);
      const [d, i, u, allow, ad] = await Promise.all([
        readNum(store, keys.device),
        readNum(store, keys.ip),
        readNum(store, keys.user),
        readBonusAllowance(email, day),
        adBonusToday(store, rewardOwner(req, email), day),
      ]);
      return { ...buildUsage(pro, Math.max(d, u), i, allow, ad), email, source: "db" };
    } catch (err: any) {
      console.warn("Quota DB read failed, falling back to cookies:", err?.message || err);
    }
  }
  return { ...buildUsage(cookieIsPro(req), readCookieCount(req, day), readMemoryIpCount(req, day)), email, source: "cookie" };
}

export async function getUsage(req: Request, res?: Response): Promise<Usage> {
  const { email: _e, source: _s, ...usage } = await getUsageDetail(req, res);
  return usage;
}

async function recordScan(req: Request, res: Response, before: UsageDetail): Promise<Usage> {
  const day = today();
  const store = getStore();
  if (store && before.source === "db") {
    try {
      const keys = quotaKeys(req, res, day, before.email);
      const [d, , u] = await Promise.all([
        keys.device ? store.incr(keys.device, QUOTA_TTL) : Promise.resolve(0),
        store.incr(keys.ip, QUOTA_TTL),
        keys.user ? store.incr(keys.user, QUOTA_TTL) : Promise.resolve(0),
      ]);
      const newUsed = Math.max(d, u);
      const ad = await adBonusToday(store, rewardOwner(req, before.email), day);
      const allow = before.email ? await consumeBonusScan(before.email, day, newUsed, getFreeScanLimit() + ad) : undefined;
      return buildUsage(false, newUsed, 0, allow, ad);
    } catch (err: any) {
      console.warn("Quota DB write failed, using cookie counter:", err?.message || err);
    }
  }
  recordCookieScan(req, res, day);
  return buildUsage(false, readCookieCount(req, day) + 1, 0);
}

/** Express middleware for /api/scan: blocks when the free limit is used up, counts successful scans. */
export async function scanQuota(req: Request, res: Response, next: NextFunction) {
  let before: UsageDetail;
  try {
    before = await getUsageDetail(req, res);
  } catch (err: any) {
    console.warn("Quota check failed, allowing scan:", err?.message || err);
    return next();
  }
  const { email: _e, source: _s, ...beforeUsage } = before;
  if (before.exhausted) {
    return res.status(429).json({
      success: false,
      code: "FREE_LIMIT_REACHED",
      error: isProSalesOpen()
        ? `You've used your ${before.limit} free scans for today. Upgrade to SwiftScan Pro for unlimited scans, or come back tomorrow.`
        : `You've used your ${before.limit} free scans for today. Your free scans reset tomorrow.`,
      usage: beforeUsage,
      upgrade: { available: isProSalesOpen() },
    });
  }
  const originalJson = res.json.bind(res);
  let done = false;
  (res as any).json = (body: any) => {
    if (done) return originalJson(body);
    done = true;
    const billable = res.statusCode === 200 && countsAsBillableScan(body);
    if (billable) recordScanStat(req);
    const counts = billable && !before.isPro;
    const credit = billable && before.email ? creditReferralOnFirstScan(before.email).catch((err) => {
      console.warn("Referral credit failed:", err?.message || err);
    }) : Promise.resolve();
    if (counts) {
      credit
        .then(() => recordScan(req, res, before))
        .then((usage) => originalJson({ ...body, usage }))
        .catch(() => originalJson({ ...body, usage: beforeUsage }));
      return res;
    }
    credit.finally(() => {
      const payload = body && typeof body === "object" && !("usage" in body) ? { ...body, usage: beforeUsage } : body;
      originalJson(payload);
    });
    return res;
  };
  next();
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

export const APPLE_MANAGE_SUBSCRIPTIONS_URL = "https://apps.apple.com/account/subscriptions";

function maskEmail(e: string): string {
  const [u, d] = e.split("@");
  return `${u.slice(0, 2)}***@${d}`;
}

/** Update Pro from a verified App Store Server Notification. Returns a short log line. */
export async function applyAppleNotification(n: any): Promise<string> {
  const type: string = n?.notificationType || "";
  const subtype: string = n?.subtype || "";
  if (type === "TEST") return "test notification";
  const signedTx = n?.data?.signedTransactionInfo;
  if (!signedTx) return "no transaction";
  const { tx } = await getAppleVerifier().transaction(signedTx);
  const otx = String(tx.originalTransactionId || tx.transactionId || "");
  const store = getStore();
  const email = otx && store ? await store.get<string>(`appleotx:${otx}`) : null;
  if (!email) return `no account linked to ${otx || "?"}`;
  const st = appleTxStatus(tx);
  let status: string;
  if (["REFUND", "REVOKE", "EXPIRED", "GRACE_PERIOD_EXPIRED"].includes(type) || tx.revocationDate) status = "canceled";
  else if (type === "DID_FAIL_TO_RENEW") status = subtype === "GRACE_PERIOD" ? "active" : "past_due";
  else status = st.active ? "active" : "canceled";
  let periodEnd = st.periodEnd;
  if (type === "DID_FAIL_TO_RENEW" && subtype === "GRACE_PERIOD" && n?.data?.signedRenewalInfo) {
    try {
      const renewal = await getAppleVerifier().renewal(n.data.signedRenewalInfo);
      if (renewal?.gracePeriodExpiresDate) periodEnd = renewal.gracePeriodExpiresDate;
    } catch {}
  }
  await putProRecord(email, { status, source: "apple", subscriptionId: otx, periodEnd });
  return `${email}: ${status}`;
}

export function registerMonetizationRoutes(app: Express) {
  registerRewardedAdRoutes(app, async (req, res) => {
    deviceId(req, res); // make sure a device id exists before the ad
    const detail = await getUsageDetail(req, res);
    return { ...rewardOwner(req, detail.email), isPro: detail.isPro };
  });
  // Public (non-secret) config for the UI: affiliate IDs are visible in links anyway.
  app.get(["/api/config", "/api/config/"], async (req, res) => {
    const a = getAffiliateConfig();
    const detail = await getUsageDetail(req, res);
    recordOpen(req);
    const { email, source: _s, ...usage } = detail;
    const cfg = stripeConfig();
    const [proPrice, annualPrice, weekendPass] = await Promise.all([
      lookupProPrice(),
      lookupAnnualProPrice(),
      lookupWeekendPassPrice(),
    ]);
    res.json({
      affiliate: {
        amazonTag: a.amazonTag || null,
        ebayCampaignId: a.ebayCampaignId || null,
        walmartLinkPrefix: a.walmartLinkPrefix || null,
        targetLinkPrefix: a.targetLinkPrefix || null,
        bestBuyLinkPrefix: a.bestBuyLinkPrefix || null,
        skimlinksId: a.skimlinksId || null,
      },
      // comingSoon stays false: with sales off the apps show no upgrade offer at all.
      // price is the live Stripe amount when the lookup works, otherwise null.
      paid: {
        enabled: isProSalesOpen(),
        comingSoon: false,
        price: proPrice,
        annualPrice,
        weekendPass,
        plans: {
          monthly: !!cfg.priceId,
          annual: !!cfg.annualPriceId,
          weekend: !!cfg.weekendPriceId,
        },
      },
      iap: { apple: { enabled: isAppleIapOpen(), productIds: appleProProductIds() } },
      accounts: { enabled: accountsEnabled() },
      // Whether to offer "watch a short ad for extra scans" right now (iPhone app).
      adReward: !usage.isPro && adRewardAllowedHere(req) && (await adRewardOpen(req, email)),
      user: email ? { email, isPro: usage.isPro, proSource: usage.isPro ? await proSourceFor(email) : null, ...(isAdminEmail(email) ? { isAdmin: true } : {}) } : null,
      usage,
    });
  });

  app.post(["/api/checkout", "/api/checkout/"], async (req, res) => {
    if (!isProSalesOpen()) {
      return res.status(503).json({
        success: false,
        enabled: false,
        comingSoon: false,
        error: "SwiftScan Pro upgrades aren't available.",
      });
    }
    try {
      const cfg = stripeConfig();
      const requested = req.body?.plan;
      const plan =
        requested === "weekend" && cfg.weekendPriceId
          ? "weekend"
          : requested === "annual" && cfg.annualPriceId
            ? "annual"
            : "monthly";
      const priceId = plan === "weekend" ? cfg.weekendPriceId : plan === "annual" ? cfg.annualPriceId : cfg.priceId;
      if (!priceId) {
        return res.status(503).json({ success: false, error: "That SwiftScan Pro plan isn't available." });
      }
      const params: any = {
        mode: plan === "weekend" ? "payment" : "subscription",
        line_items: [{ price: priceId, quantity: 1 }],
        allow_promotion_codes: true,
        metadata: { plan },
      };
      if (plan !== "weekend") params.subscription_data = { metadata: { plan } };
      const origin = appOrigin(req);
      params.success_url = `${origin}/?checkout=success&session_id={CHECKOUT_SESSION_ID}`;
      params.cancel_url = `${origin}/?checkout=cancel`;

      if (accountsEnabled()) {
        const email = readSessionEmail(req);
        if (!email) {
          return res.status(401).json({ success: false, code: "SIGN_IN_REQUIRED", error: "Sign in with your email first so Pro follows you to any device." });
        }
        const pro = await getProRecord(email);
        if (proRecordActive(pro)) {
          return res.status(409).json({ success: false, code: "ALREADY_PRO", error: "You already have SwiftScan Pro. Use Manage subscription." });
        }
        const user = await getUser(email);
        const customer = pro?.customerId || user?.stripeCustomerId;
        if (customer) params.customer = customer;
        else params.customer_email = email;
        params.client_reference_id = email;
        params.metadata = { email, plan };
        if (plan !== "weekend") params.subscription_data = { metadata: { email, plan } };
      }

      const stripe = await getStripe();
      const session = await stripe.checkout.sessions.create(params);
      return res.json({ success: true, url: session.url });
    } catch (err: any) {
      console.warn("Checkout error:", err?.message || err);
      return res.status(502).json({ success: false, error: "Couldn't start checkout right now. Please try again." });
    }
  });

  // After Stripe redirects back, confirm the session with Stripe. With accounts this records Pro in
  // the DB right away (the webhook does the same, idempotently); without them it sets a cookie.
  app.get(["/api/checkout/verify", "/api/checkout/verify/"], async (req, res) => {
    const sessionId = String(req.query.session_id || "");
    if (!isStripeEnabled()) return res.status(503).json({ success: false, enabled: false, comingSoon: true });
    if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return res.status(400).json({ success: false, error: "Invalid session." });
    try {
      const stripe = await getStripe();
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      const ok = session.status === "complete" && (session.payment_status === "paid" || session.payment_status === "no_payment_required");
      if (!ok) return res.status(402).json({ success: false, error: "Payment isn't complete yet." });
      const weekend = session.mode === "payment" && session.metadata?.plan === "weekend";
      if (session.mode === "payment" && !weekend) {
        return res.status(400).json({ success: false, error: "This payment doesn't include SwiftScan Pro." });
      }

      if (accountsEnabled()) {
        const email = readSessionEmail(req);
        if (!email) return res.status(401).json({ success: false, code: "SIGN_IN_REQUIRED", error: "Sign in to finish activating Pro." });
        const owner = normalizeEmail(session.client_reference_id || session.metadata?.email);
        if (owner && owner !== email) {
          return res.status(403).json({ success: false, error: "This payment belongs to a different account." });
        }
        if (weekend) {
          await grantWeekendPass(email, { customerId: idOf(session.customer), sessionId: session.id });
        } else {
          await putProRecord(email, { status: "active", customerId: idOf(session.customer), subscriptionId: idOf(session.subscription) });
        }
        return res.json({ success: true, usage: await getUsage(req, res) });
      }

      const exp = Date.now() + (weekend ? WEEKEND_PASS_MS : 1000 * 60 * 60 * 24 * 32);
      const maxAge = weekend ? 60 * 60 * 48 : 60 * 60 * 24 * 32;
      setCookie(req, res, "ss_pro", `${exp}.${hmac(`pro.${exp}`)}`, maxAge);
      return res.json({ success: true, usage: { ...(await getUsage(req, res)), isPro: true, exhausted: false, remaining: null } });
    } catch (err: any) {
      console.warn("Checkout verify error:", err?.message || err);
      return res.status(502).json({ success: false, error: "Couldn't confirm the payment. Please contact support." });
    }
  });

  // Stripe billing portal (update card, cancel, invoices). Needs the portal activated in the Stripe dashboard.
  app.post(["/api/billing-portal", "/api/billing-portal/"], async (req, res) => {
    if (!isStripeEnabled() || !accountsEnabled()) return res.status(503).json({ success: false, error: "Billing isn't available yet." });
    const email = readSessionEmail(req);
    if (!email) return res.status(401).json({ success: false, code: "SIGN_IN_REQUIRED", error: "Sign in first." });
    try {
      const pro = await getProRecord(email);
      if (pro?.source === "apple" && proRecordActive(pro)) {
        return res.status(409).json({
          success: false,
          code: "APPLE_MANAGED",
          url: APPLE_MANAGE_SUBSCRIPTIONS_URL,
          error: "Your Pro subscription was bought on iPhone. Manage or cancel it in iPhone Settings > your name > Subscriptions.",
        });
      }
      const user = await getUser(email);
      const customer = pro?.customerId || user?.stripeCustomerId;
      if (!customer) return res.status(404).json({ success: false, error: "No subscription found for this account." });
      const stripe = await getStripe();
      const session = await stripe.billingPortal.sessions.create({ customer, return_url: appOrigin(req) });
      return res.json({ success: true, url: session.url });
    } catch (err: any) {
      console.warn("Billing portal error:", err?.message || err);
      return res.status(502).json({ success: false, error: "Couldn't open the billing portal right now. Please try again later." });
    }
  });

  // Usage stats for the owner (ADMIN_EMAILS). ?days=1..90
  app.get(["/api/admin/stats", "/api/admin/stats/"], async (req, res) => {
    const email = readSessionEmail(req);
    if (!isAdminEmail(email)) return res.status(email ? 403 : 401).json({ success: false, error: "Not allowed." });
    const days = Math.min(90, Math.max(1, Number(req.query.days) || 30));
    res.json({ success: true, days: await readStats(days) });
  });

  // ---- Apple In-App Purchase (iPhone app) ----------------------------------------------------

  // The app sends StoreKit's signed transaction after a purchase or "Restore purchases".
  app.post(["/api/iap/apple", "/api/iap/apple/"], async (req, res) => {
    if (!accountsEnabled()) return res.status(503).json({ success: false, error: "Accounts aren't available right now." });
    const email = readSessionEmail(req);
    if (!email) return res.status(401).json({ success: false, code: "SIGN_IN_REQUIRED", error: "Sign in with your email first so Pro follows you to any device." });
    const jws = typeof req.body?.signedTransaction === "string" ? req.body.signedTransaction.trim() : "";
    if (!jws || jws.length > 20000) return res.status(400).json({ success: false, error: "Missing purchase data." });
    let verified;
    try {
      verified = await getAppleVerifier().transaction(jws);
    } catch (err: any) {
      console.warn("Apple transaction verification failed:", err?.message || err);
      return res.status(400).json({ success: false, code: "INVALID_RECEIPT", error: "We couldn't verify this purchase with Apple." });
    }
    const { tx, environment } = verified;
    const status = appleTxStatus(tx);
    const otx = String(tx.originalTransactionId || tx.transactionId || "");
    if (!otx) return res.status(400).json({ success: false, code: "INVALID_RECEIPT", error: "We couldn't verify this purchase with Apple." });
    if (!status.active) {
      return res.status(402).json({ success: false, code: "NOT_ACTIVE", error: status.reason === "expired" ? "This subscription has ended." : "This purchase doesn't include an active Pro subscription." });
    }
    const store = getStore();
    if (!store) return res.status(503).json({ success: false, error: "Database not configured." });
    try {
      // One Apple subscription unlocks one SwiftScan account.
      const owner = await store.get<string>(`appleotx:${otx}`);
      if (owner && owner !== email) {
        return res.status(409).json({ success: false, code: "OTHER_ACCOUNT", error: `This App Store subscription is already linked to another SwiftScan account (${maskEmail(owner)}). Sign in with that email to use Pro.` });
      }
      if (!owner) recordPurchaseStat("apple");
      await store.set(`appleotx:${otx}`, email);
      await putProRecord(email, { status: "active", source: "apple", subscriptionId: otx, periodEnd: status.periodEnd, appleEnvironment: environment });
      // Only a first purchase: restoring one comes through here too.
      if (!owner) await tellOwner("SwiftScan: new Pro sale", "Someone just bought Pro in the App Store.");
      return res.json({ success: true, usage: { ...(await getUsage(req, res)), isPro: true, exhausted: false, remaining: null } });
    } catch (err: any) {
      console.warn("Apple purchase save failed:", err?.message || err);
      return res.status(502).json({ success: false, error: "Couldn't save your purchase. Please tap Restore purchases." });
    }
  });

  // App Store Server Notifications V2 (renewals, billing problems, refunds, expirations).
  // Set this URL in App Store Connect > App Information > App Store Server Notifications.
  app.post(["/api/apple-notifications", "/api/apple-notifications/"], async (req, res) => {
    const signedPayload = typeof req.body?.signedPayload === "string" ? req.body.signedPayload : "";
    if (!signedPayload) return res.status(400).json({ received: false });
    let n;
    try {
      n = await getAppleVerifier().notification(signedPayload);
    } catch (err: any) {
      console.warn("Apple notification verification failed:", err?.message || err);
      return res.status(400).json({ received: false });
    }
    const store = getStore();
    if (!store) return res.status(503).json({ received: false });
    try {
      const result = await applyAppleNotification(n);
      console.log(`Apple notification ${n.notificationType}${n.subtype ? "/" + n.subtype : ""}: ${result}`);
      return res.json({ received: true });
    } catch (err: any) {
      console.warn("Apple notification processing error:", err?.message || err);
      return res.status(500).json({ received: false }); // Apple retries
    }
  });

  // Stripe webhook: verifies the signature, then updates Pro in the database.
  app.post(["/api/stripe-webhook", "/api/stripe-webhook/"], async (req, res) => {
    const { secretKey, webhookSecret } = stripeConfig();
    if (!secretKey || !webhookSecret) {
      return res.status(503).json({ received: false, enabled: false, comingSoon: true });
    }
    const raw: Buffer | undefined = (req as any).rawBody;
    const sig = req.headers["stripe-signature"];
    if (!raw || !sig) return res.status(400).json({ received: false, error: "Missing signature or body." });
    let event: any;
    try {
      const stripe = await getStripe();
      event = stripe.webhooks.constructEvent(raw, String(sig), webhookSecret);
    } catch (err: any) {
      console.warn("Stripe webhook signature failure:", err?.message || err);
      return res.status(400).json({ received: false, error: "Invalid signature." });
    }
    const store = getStore();
    if (!store) {
      // Ask Stripe to retry later rather than silently dropping a paid subscription.
      return res.status(503).json({ received: false, error: "Database not configured." });
    }
    try {
      const fresh = await store.set(`evt:${event.id}`, 1, { nx: true, ex: 7 * 86400 });
      if (!fresh) return res.json({ received: true, duplicate: true });
      try {
        const result = await applyStripeEvent(event);
        console.log(`Stripe webhook ${event.type} (${event.id}): ${result}`);
      } catch (err) {
        await store.del(`evt:${event.id}`);
        throw err;
      }
      return res.json({ received: true });
    } catch (err: any) {
      console.warn("Stripe webhook processing error:", err?.message || err);
      return res.status(500).json({ received: false, error: "Processing failed; will retry." });
    }
  });
}
