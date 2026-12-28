/**
 * "Give 5 scans, get 5 scans."
 * Codes and balances live in Redis/KV. No model calls.
 * A new account can attach one code. Both people get 5 bonus scans after that
 * account's first billable price check. Self-referrals are ignored, each referred
 * account credits once, and a referrer can earn at most 50 bonus scans per month.
 */
import crypto from "crypto";
import type { Express, Request, Response } from "express";
import { getStore, type Store } from "./db";
import { getUser, isAuthEnabled, readSessionEmail, upsertUser } from "./auth";
import { clean, clientIp, hashShort, hmac, readCookie, safeEqual, setCookie, today } from "./util";

export const REFERRAL_BONUS = 5;
export const REFERRAL_MONTHLY_CAP = 50;
export const REFERRAL_SITE = "https://www.swiftscan.store";
const REF_COOKIE = "ss_ref";
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const MONTH_TTL = 40 * 24 * 60 * 60;
const DAY_TTL = 60 * 60 * 48;

export type AttachResult = "attached" | "invalid" | "self" | "already" | "late";

const codeKey = (code: string) => `ref:code:${code}`;
const bonusKey = (email: string) => `ref:bonus:${hashShort(email)}`;
const spentKey = (email: string, day: string) => `ref:bday:${hashShort(email)}:${day}`;
const firstKey = (email: string) => `ref:first:${hashShort(email)}`;
const monthKey = (email: string, month: string) => `ref:month:${hashShort(email)}:${month}`;

export function normalizeReferralCode(raw: unknown): string | null {
  const code = clean(String(raw ?? "")).toLowerCase();
  return /^[a-z0-9]{4,12}$/.test(code) ? code : null;
}

export function referrerGrant(alreadyEarned: number, bonus = REFERRAL_BONUS, cap = REFERRAL_MONTHLY_CAP): number {
  const earned = Math.max(0, Math.floor(Number(alreadyEarned) || 0));
  return Math.max(0, Math.min(bonus, cap - earned));
}

function randomCode(len = 7): string {
  const bytes = crypto.randomBytes(len);
  let out = "";
  for (let i = 0; i < len; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}

export function readReferralCookie(req: Request): string | null {
  const raw = readCookie(req, REF_COOKIE);
  if (!raw) return null;
  const dot = raw.lastIndexOf(".");
  if (dot <= 0) return null;
  const code = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  if (!sig || !safeEqual(sig, hmac(`ref.${code}`, 20))) return null;
  return normalizeReferralCode(code);
}

export function setReferralCookie(req: Request, res: Response, code: string) {
  setCookie(req, res, REF_COOKIE, `${code}.${hmac(`ref.${code}`, 20)}`, 60 * 60 * 24 * 30);
}

async function addBonus(store: Store, email: string, n: number) {
  const add = Math.floor(n);
  if (add <= 0) return;
  const key = bonusKey(email);
  const cur = Math.max(0, Math.floor(Number(await store.get(key)) || 0));
  await store.set(key, cur + add);
}

/** Bonus scans handed out by the owner. */
export async function addBonusScans(email: string, n: number): Promise<void> {
  const store = getStore();
  if (store) await addBonus(store, email, n);
}

export async function readBonusAllowance(email: string | null, day = today()): Promise<{ balance: number; spentToday: number }> {
  const store = getStore();
  if (!store || !email) return { balance: 0, spentToday: 0 };
  const [balance, spent] = await Promise.all([store.get(bonusKey(email)), store.get(spentKey(email, day))]);
  return {
    balance: Math.max(0, Math.floor(Number(balance) || 0)),
    spentToday: Math.max(0, Math.floor(Number(spent) || 0)),
  };
}

/** Spend one banked bonus scan when today's use has gone past the free daily limit. */
export async function consumeBonusScan(email: string, day: string, newUsed: number, baseLimit: number) {
  const empty = { balance: 0, spentToday: 0 };
  const store = getStore();
  if (!store || !email) return empty;
  const allow = await readBonusAllowance(email, day);
  if (!Number.isFinite(baseLimit)) return allow;
  const over = Math.max(0, newUsed - baseLimit);
  if (over > allow.spentToday && allow.balance > 0) {
    const balance = allow.balance - 1;
    const spentToday = allow.spentToday + 1;
    await store.set(bonusKey(email), balance);
    await store.set(spentKey(email, day), spentToday, { ex: DAY_TTL });
    return { balance, spentToday };
  }
  return allow;
}

export async function ensureReferralCode(email: string): Promise<string> {
  const store = getStore();
  if (!store) throw new Error("No database configured");
  const user = await getUser(email);
  if (user?.referralCode) {
    const owner = await store.get<string>(codeKey(user.referralCode));
    if (owner === email) return user.referralCode;
  }
  for (let i = 0; i < 8; i++) {
    const code = randomCode();
    const ok = await store.set(codeKey(code), email, { nx: true });
    if (!ok) continue;
    await upsertUser(email, { referralCode: code });
    return code;
  }
  throw new Error("Could not allocate a referral code");
}

export async function attachReferral(email: string, raw: unknown): Promise<AttachResult> {
  const code = normalizeReferralCode(raw);
  if (!code) return "invalid";
  const store = getStore();
  if (!store) return "invalid";
  const user = await getUser(email);
  if (!user) return "invalid";
  if (user.referralStatus === "credited" || user.referredBy) return "already";
  if (await store.get(firstKey(email))) return "late";
  const owner = await store.get<string>(codeKey(code));
  if (!owner) return "invalid";
  if (owner === email) return "self";
  await upsertUser(email, { referredBy: code, referralStatus: "pending" });
  return "attached";
}

async function grantReferrer(store: Store, ownerEmail: string): Promise<number> {
  const key = monthKey(ownerEmail, today().slice(0, 7));
  const current = Math.max(0, Math.floor(Number(await store.get(key)) || 0));
  const grant = referrerGrant(current);
  if (grant <= 0) return 0;
  await store.incrby(key, grant, MONTH_TTL);
  await addBonus(store, ownerEmail, grant);
  return grant;
}

/** Call on the referred account's first billable scan. Safe to call on every scan. */
export async function creditReferralOnFirstScan(email: string | null): Promise<void> {
  const store = getStore();
  if (!store || !email) return;
  const won = await store.set(firstKey(email), Date.now(), { nx: true });
  if (!won) return;
  try {
    const user = await getUser(email);
    if (!user || user.referralStatus !== "pending" || !user.referredBy) return;
    const owner = await store.get<string>(codeKey(user.referredBy));
    if (!owner || owner === email) {
      await upsertUser(email, { referralStatus: "rejected" });
      return;
    }
    await addBonus(store, email, REFERRAL_BONUS);
    await grantReferrer(store, owner);
    await upsertUser(email, { referralStatus: "credited" });
  } catch (err) {
    await store.del(firstKey(email));
    throw err;
  }
}

export async function removeReferralCode(email: string): Promise<void> {
  const store = getStore();
  if (!store) return;
  const user = await store.get<{ referralCode?: string }>(`user:${email}`);
  if (user?.referralCode) await store.del(codeKey(user.referralCode));
  await store.del(bonusKey(email));
  await store.del(firstKey(email));
}

export async function referralStatus(email: string) {
  const store = getStore();
  if (!store) throw new Error("No database configured");
  const code = await ensureReferralCode(email);
  const user = await getUser(email);
  const allow = await readBonusAllowance(email);
  const monthEarned = Math.max(0, Math.floor(Number(await store.get(monthKey(email, today().slice(0, 7)))) || 0));
  const scanned = !!(await store.get(firstKey(email)));
  const canApply = !scanned && !user?.referredBy && user?.referralStatus !== "credited" && user?.referralStatus !== "rejected";
  return {
    code,
    url: `${REFERRAL_SITE}/?ref=${code}`,
    bonus: allow.balance,
    monthEarned,
    monthCap: REFERRAL_MONTHLY_CAP,
    perReferral: REFERRAL_BONUS,
    appliedCode: user?.referredBy || null,
    status: user?.referralStatus || null,
    canApply,
  };
}

const ATTACH_COPY: Record<AttachResult, string> = {
  attached: "Referral saved. You both get 5 bonus scans after your first price check.",
  invalid: "That referral code isn't valid.",
  self: "You can't use your own referral code.",
  already: "A referral is already saved on this account.",
  late: "Referral codes work on a new account before the first price check.",
};

async function tooMany(key: string, max: number, ttlSec: number): Promise<boolean> {
  const store = getStore();
  if (!store) return false;
  return (await store.incr(key, ttlSec)) > max;
}

export function registerReferralRoutes(app: Express) {
  app.post(["/api/referral/capture", "/api/referral/capture/"], (req, res) => {
    const code = normalizeReferralCode(req.body?.code);
    if (!code) return res.status(400).json({ success: false, error: "That referral code doesn't look right." });
    setReferralCookie(req, res, code);
    return res.json({ success: true });
  });

  app.get(["/api/referral", "/api/referral/"], async (req, res) => {
    if (!isAuthEnabled()) return res.status(503).json({ success: false, error: "Referrals aren't available right now." });
    const email = readSessionEmail(req);
    if (!email) return res.status(401).json({ success: false, code: "SIGN_IN_REQUIRED", error: "Sign in to get your referral link." });
    try {
      return res.json({ success: true, ...(await referralStatus(email)) });
    } catch (err: any) {
      console.warn("Referral status failed:", err?.message || err);
      return res.status(500).json({ success: false, error: "Couldn't load your referral link." });
    }
  });

  app.post(["/api/referral/apply", "/api/referral/apply/"], async (req, res) => {
    if (!isAuthEnabled()) return res.status(503).json({ success: false, error: "Referrals aren't available right now." });
    const email = readSessionEmail(req);
    if (!email) return res.status(401).json({ success: false, code: "SIGN_IN_REQUIRED", error: "Sign in to use a referral code." });
    try {
      if (await tooMany(`rl:ref:${hashShort(email)}`, 20, 60 * 60) || await tooMany(`rl:refip:${hashShort(clientIp(req))}`, 60, 60 * 60)) {
        return res.status(429).json({ success: false, error: "Too many referral attempts. Please wait and try again." });
      }
      const result = await attachReferral(email, req.body?.code);
      const message = ATTACH_COPY[result];
      if (result !== "attached") return res.status(400).json({ success: false, result, error: message });
      return res.json({ success: true, result, message });
    } catch (err: any) {
      console.warn("Referral apply failed:", err?.message || err);
      return res.status(500).json({ success: false, error: "Couldn't save that referral code." });
    }
  });
}
