/**
 * "Watch a short ad for 3 extra scans today" (free users, iPhone app, once a day).
 *
 * Flow: the app asks POST /api/ads/reward-token for a one-time token, shows an AdMob rewarded ad with
 * that token as the server-side-verification custom_data, and Google calls GET /api/ads/reward-callback
 * with a signed query. Only a callback whose ECDSA signature checks out against Google's published keys
 * grants the scans, so the app can't fake a reward.
 */
import { count, switches } from "./admin";
import crypto from "crypto";
import type { Express, Request, Response } from "express";
import { getStore, type Store } from "./db";
import { clean, hashShort, today } from "./util";

export const AD_REWARD_SCANS = 3;
export const AD_REWARDS_PER_DAY = 1;
/** The rewarded ad unit for SwiftScan in AdMob. */
export const ADMOB_REWARDED_UNIT = "ca-app-pub-4192645455774507/1484216754";
const TOKEN_TTL_SEC = 60 * 30;
const DAY_TTL_SEC = 60 * 60 * 48;
const KEYS_URL = "https://www.gstatic.com/admob/reward/verifier-keys.json";

export interface RewardOwner {
  /** Signed device id from the quota cookie, when there is one. */
  device?: string;
  /** Hashed account email, when signed in. */
  user?: string;
}

/**
 * Google requires a certified consent screen before ads in the EEA, UK and Switzerland. The app has none,
 * so the offer is simply not made there. AD_REWARDS_DISABLED=1 turns it off everywhere without an app update.
 */
const CONSENT_COUNTRIES = new Set(
  "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO GB CH".split(" "),
);

export function adRewardAllowedHere(req: Request): boolean {
  if (clean(process.env.AD_REWARDS_DISABLED) === "1" || !switches().ads) return false;
  const country = clean(String(req.headers["x-vercel-ip-country"] || "")).toUpperCase();
  return !CONSENT_COUNTRIES.has(country);
}

const grantKeys = (day: string, o: RewardOwner) =>
  [o.device ? `adr:${day}:d:${o.device}` : "", o.user ? `adr:${day}:u:${o.user}` : ""].filter(Boolean);

/** Extra scans earned from ads today (0 or AD_REWARD_SCANS per watched ad, capped). */
export async function adBonusToday(store: Store, owner: RewardOwner, day = today()): Promise<number> {
  let best = 0;
  for (const k of grantKeys(day, owner)) best = Math.max(best, Number(await store.get<number>(k)) || 0);
  return Math.min(best, AD_REWARDS_PER_DAY) * AD_REWARD_SCANS;
}

export async function canEarnAdReward(store: Store, owner: RewardOwner, day = today()): Promise<boolean> {
  return (await adBonusToday(store, owner, day)) < AD_REWARDS_PER_DAY * AD_REWARD_SCANS;
}

/** A one-time token tying the coming ad view to this device/account. Null when today's reward is used. */
export async function issueRewardToken(store: Store, owner: RewardOwner, day = today()): Promise<string | null> {
  if (!owner.device && !owner.user) return null;
  if (!(await canEarnAdReward(store, owner, day))) return null;
  const token = crypto.randomBytes(18).toString("base64url");
  await store.set(`adtok:${token}`, { ...owner, day }, { ex: TOKEN_TTL_SEC });
  return token;
}

/** Applies a verified reward. Idempotent per transaction id and per token. */
export async function grantReward(store: Store, token: string, transactionId: string): Promise<"granted" | "duplicate" | "unknown" | "capped"> {
  const tx = `adtx:${hashShort(transactionId, 32)}`;
  if (await store.get(tx)) return "duplicate";
  const t = await store.get<RewardOwner & { day: string }>(`adtok:${token}`);
  if (!t) return "unknown";
  await store.set(tx, 1, { ex: DAY_TTL_SEC * 15 });
  await store.del(`adtok:${token}`);
  if (!(await canEarnAdReward(store, t, t.day))) return "capped";
  for (const k of grantKeys(t.day, t)) await store.incr(k, DAY_TTL_SEC);
  await count("ads");
  return "granted";
}

// --- Google server-side verification -----------------------------------------------------------

type KeyMap = Map<string, crypto.KeyObject>;
let keyCache: { at: number; keys: KeyMap } | null = null;

export function parseVerifierKeys(json: any): KeyMap {
  const out: KeyMap = new Map();
  for (const k of json?.keys || []) {
    if (!k?.keyId || !k?.pem) continue;
    try {
      out.set(String(k.keyId), crypto.createPublicKey(k.pem));
    } catch {}
  }
  return out;
}

async function verifierKeys(fetchImpl: typeof fetch = fetch): Promise<KeyMap> {
  if (keyCache && Date.now() - keyCache.at < 6 * 3600_000 && keyCache.keys.size) return keyCache.keys;
  const res = await fetchImpl(KEYS_URL);
  if (!res.ok) throw new Error(`verifier keys HTTP ${res.status}`);
  keyCache = { at: Date.now(), keys: parseVerifierKeys(await res.json()) };
  return keyCache.keys;
}

export function _setVerifierKeysForTests(keys: KeyMap | null) {
  keyCache = keys ? { at: Date.now(), keys } : null;
}

/**
 * Checks Google's signature on the raw callback query: everything before "&signature=" is signed
 * with ECDSA/SHA-256, the signature is base64url DER, and key_id names the key.
 */
export async function verifyCallbackQuery(rawQuery: string, fetchImpl?: typeof fetch): Promise<boolean> {
  const i = rawQuery.indexOf("&signature=");
  if (i <= 0) return false;
  const message = rawQuery.slice(0, i);
  const rest = new URLSearchParams(rawQuery.slice(i + 1));
  const sig = rest.get("signature");
  const keyId = rest.get("key_id");
  if (!sig || !keyId) return false;
  let keys: KeyMap;
  try {
    keys = await verifierKeys(fetchImpl);
  } catch (err: any) {
    console.warn("AdMob verifier keys unavailable:", err?.message || err);
    return false;
  }
  const key = keys.get(keyId);
  if (!key) return false;
  try {
    return crypto.verify("sha256", Buffer.from(message), key, Buffer.from(sig, "base64url"));
  } catch {
    return false;
  }
}

export function registerRewardedAdRoutes(app: Express, ownerOf: (req: Request, res: Response) => Promise<RewardOwner & { isPro: boolean }>) {
  app.post(["/api/ads/reward-token", "/api/ads/reward-token/"], async (req, res) => {
    const s = getStore();
    if (!s) return res.status(503).json({ success: false, error: "Rewards are unavailable right now." });
    try {
      const owner = await ownerOf(req, res);
      if (owner.isPro) return res.status(400).json({ success: false, error: "Pro already has unlimited scans." });
      if (!adRewardAllowedHere(req)) return res.status(403).json({ success: false, error: "Ad rewards aren't available in your region." });
      const token = await issueRewardToken(s, owner);
      if (!token) return res.status(429).json({ success: false, error: "You've used today's ad reward. It resets tomorrow." });
      res.json({ success: true, token, adUnitId: ADMOB_REWARDED_UNIT, scans: AD_REWARD_SCANS });
    } catch (err: any) {
      console.warn("Reward token failed:", err?.message || err);
      res.status(500).json({ success: false, error: "Could not start the ad. Try again." });
    }
  });

  // Called by Google's servers. Must answer 200 for valid and for AdMob's own verification ping.
  app.get(["/api/ads/reward-callback", "/api/ads/reward-callback/"], async (req, res) => {
    const raw = (req.originalUrl.split("?")[1] || "").trim();
    if (!raw) return res.status(200).send("ok"); // AdMob's setup check calls the URL with no query
    const s = getStore();
    try {
      if (!(await verifyCallbackQuery(raw))) return res.status(403).send("bad signature");
      const q = new URLSearchParams(raw);
      const token = clean(q.get("custom_data") || "");
      const tx = clean(q.get("transaction_id") || "");
      if (!s || !token || !tx) return res.status(200).send("ignored");
      const result = await grantReward(s, token, tx);
      console.log(`Ad reward ${result}`);
      res.status(200).send(result);
    } catch (err: any) {
      console.warn("Reward callback failed:", err?.message || err);
      res.status(500).send("error");
    }
  });
}
