// server.ts
import express from "express";
import path from "path";
import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";

// server/monetization.ts
import crypto3 from "crypto";

// server/db.ts
import { Redis } from "@upstash/redis";
var clean = (v) => (v || "").trim();
function dbCredentials() {
  const url = clean(process.env.KV_REST_API_URL) || clean(process.env.UPSTASH_REDIS_REST_URL);
  const token = clean(process.env.KV_REST_API_TOKEN) || clean(process.env.UPSTASH_REDIS_REST_TOKEN);
  return url && token ? { url, token } : null;
}
var UpstashStore = class {
  constructor(url, token) {
    this.r = new Redis({ url, token, retry: { retries: 1, backoff: () => 200 } });
  }
  async get(key) {
    return await this.r.get(key) ?? null;
  }
  async set(key, value, opts) {
    let res;
    if (opts?.nx && opts?.ex) res = await this.r.set(key, value, { nx: true, ex: opts.ex });
    else if (opts?.nx) res = await this.r.set(key, value, { nx: true });
    else if (opts?.ex) res = await this.r.set(key, value, { ex: opts.ex });
    else res = await this.r.set(key, value);
    return res === "OK";
  }
  async del(key) {
    await this.r.del(key);
  }
  async incr(key, ttlSec) {
    const n = await this.r.incr(key);
    if (n === 1) await this.r.expire(key, ttlSec);
    return n;
  }
  async sadd(key, member) {
    await this.r.sadd(key, member);
  }
  async srem(key, member) {
    await this.r.srem(key, member);
  }
  async smembers(key) {
    return (await this.r.smembers(key)).map(String);
  }
  async hset(key, field, value) {
    await this.r.hset(key, { [field]: value });
  }
  async hdel(key, field) {
    await this.r.hdel(key, field);
  }
  async hgetall(key) {
    return await this.r.hgetall(key) || {};
  }
};
var override;
var cached;
function getStore() {
  if (override !== void 0) return override;
  if (cached !== void 0) return cached;
  const c = dbCredentials();
  cached = c ? new UpstashStore(c.url, c.token) : null;
  return cached;
}

// server/auth.ts
import crypto2 from "crypto";

// server/util.ts
import crypto from "crypto";
var clean2 = (v) => (v || "").trim();
function secret() {
  const explicit = clean2(process.env.AUTH_SECRET) || clean2(process.env.QUOTA_COOKIE_SECRET);
  if (explicit) return explicit;
  const base = clean2(process.env.STRIPE_SECRET_KEY) || clean2(process.env.GEMINI_API_KEY) || clean2(process.env.GoogleAIStudio) || clean2(process.env.GOOGLE_API_KEY) || "swiftscan-dev-secret";
  return crypto.createHash("sha256").update("swiftscan-quota:" + base).digest("hex");
}
var hmac = (payload, len = 32) => crypto.createHmac("sha256", secret()).update(payload).digest("hex").slice(0, len);
var safeEqual = (a, b) => {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
};
function readCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) return void 0;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0 && part.slice(0, idx).trim() === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return void 0;
      }
    }
  }
  return void 0;
}
function setCookie(req, res, name, value, maxAgeSec) {
  const secure = String(req.headers["x-forwarded-proto"] || req.protocol).split(",")[0] === "https";
  const cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
  const prev = res.getHeader("Set-Cookie");
  res.setHeader("Set-Cookie", prev ? [].concat(prev, cookie) : cookie);
}
var clearCookie = (req, res, name) => setCookie(req, res, name, "", 0);
function clientIp(req) {
  const xff = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return clean2(String(req.headers["x-real-ip"] || "")) || xff || req.socket?.remoteAddress || "unknown";
}
var hashShort = (s, len = 24) => crypto.createHash("sha256").update(s).digest("hex").slice(0, len);
function appOrigin(req) {
  const configured = clean2(process.env.APP_URL);
  if (/^https?:\/\//i.test(configured)) return configured.replace(/\/+$/, "");
  const proto = String(req.headers["x-forwarded-proto"] || req.protocol).split(",")[0];
  return `${proto}://${req.headers["x-forwarded-host"] || req.headers.host}`;
}
function today(at = /* @__PURE__ */ new Date()) {
  const tz = clean2(process.env.QUOTA_TIMEZONE) || "America/Chicago";
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
  } catch {
    return (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  }
}
var EMAIL_RE = /^[^\s@<>()"',;:]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?\.[A-Za-z]{2,}$/;
function normalizeEmail(raw) {
  const e = String(raw ?? "").trim().toLowerCase();
  return e.length <= 254 && EMAIL_RE.test(e) ? e : null;
}
var escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
var isEmailConfigured = () => !!clean2(process.env.RESEND_API_KEY);
async function sendEmail(msg) {
  const key = clean2(process.env.RESEND_API_KEY);
  if (!key) throw new Error("RESEND_API_KEY is not set");
  const from = clean2(process.env.RESEND_FROM) || "SwiftScan <onboarding@resend.dev>";
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [msg.to], subject: msg.subject, html: msg.html, text: msg.text }),
    signal: AbortSignal.timeout(1e4)
  });
  if (!res.ok) {
    const body = (await res.text().catch(() => "")).slice(0, 200);
    throw new Error(`Resend ${res.status}: ${body}`);
  }
}

// server/brand.ts
var BRAND_BUTTON = "#db2777";
var BRAND_LINK = "#be185d";

// server/auth.ts
var SESSION_COOKIE = "ss_sess";
var SESSION_DAYS = 30;
var CODE_TTL_SEC = 10 * 60;
var MAX_CODE_ATTEMPTS = 5;
var isAuthEnabled = () => !!getStore() && isEmailConfigured();
function createSessionToken(email, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ e: email, x: now + SESSION_DAYS * 864e5 })).toString("base64url");
  return `${payload}.${hmac("sess." + payload, 40)}`;
}
function readSessionEmail(req) {
  const raw = readCookie(req, SESSION_COOKIE);
  if (!raw) return null;
  const [payload, sig] = raw.split(".");
  if (!payload || !sig || !safeEqual(sig, hmac("sess." + payload, 40))) return null;
  try {
    const { e, x } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return typeof e === "string" && typeof x === "number" && x > Date.now() ? e : null;
  } catch {
    return null;
  }
}
function startSession(req, res, email) {
  setCookie(req, res, SESSION_COOKIE, createSessionToken(email), SESSION_DAYS * 86400);
}
function endSession(req, res) {
  clearCookie(req, res, SESSION_COOKIE);
}
async function getUser(email) {
  const s = getStore();
  return s ? s.get(`user:${email}`) : null;
}
async function upsertUser(email, patch = {}) {
  const s = getStore();
  if (!s) throw new Error("No database configured");
  const existing = await s.get(`user:${email}`);
  const next = { ...existing || { email, createdAt: Date.now() }, ...patch, email };
  await s.set(`user:${email}`, next);
  return next;
}
async function rateLimited(key, max, ttlSec) {
  const s = getStore();
  if (!s) return false;
  return await s.incr(key, ttlSec) > max;
}
function codeEmail(code) {
  const subject = `Your SwiftScan sign-in code: ${code}`;
  const text = `Your SwiftScan sign-in code is ${code}. It expires in 10 minutes.

If you didn't ask for this, you can ignore this email.`;
  const html = `<div style="font-family:system-ui,sans-serif;max-width:420px"><h2 style="margin:0 0 12px">SwiftScan sign-in</h2><p>Your sign-in code is:</p><p style="font-size:32px;font-weight:800;letter-spacing:6px;margin:8px 0;color:${BRAND_BUTTON}">${escapeHtml(code)}</p><p style="color:#555">It expires in 10 minutes. If you didn't ask for this, you can ignore this email.</p></div>`;
  return { subject, text, html };
}
function registerAuthRoutes(app2) {
  app2.post(["/api/auth/request", "/api/auth/request/"], async (req, res) => {
    if (!isAuthEnabled()) {
      return res.status(503).json({ success: false, error: "Sign-in isn't available yet." });
    }
    const email = normalizeEmail(req.body?.email);
    if (!email) return res.status(400).json({ success: false, error: "Enter a valid email address." });
    const s = getStore();
    try {
      if (await rateLimited(`rl:auth:e:${hashShort(email)}`, 5, 15 * 60) || await rateLimited(`rl:auth:ip:${hashShort(clientIp(req))}`, 20, 60 * 60)) {
        return res.status(429).json({ success: false, error: "Too many sign-in attempts. Please wait a few minutes and try again." });
      }
      const code = String(crypto2.randomInt(0, 1e6)).padStart(6, "0");
      await s.set(`code:${hashShort(email, 32)}`, { h: hmac(`code.${email}.${code}`, 40), a: 0 }, { ex: CODE_TTL_SEC });
      try {
        await sendEmail({ to: email, ...codeEmail(code) });
      } catch (err) {
        await s.del(`code:${hashShort(email, 32)}`);
        console.warn("Sign-in email failed:", err?.message || err);
        return res.status(502).json({ success: false, error: "Couldn't send the sign-in email right now. Please try again." });
      }
      return res.json({ success: true });
    } catch (err) {
      console.warn("Auth request error:", err?.message || err);
      return res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
    }
  });
  app2.post(["/api/auth/verify", "/api/auth/verify/"], async (req, res) => {
    if (!isAuthEnabled()) return res.status(503).json({ success: false, error: "Sign-in isn't available yet." });
    const email = normalizeEmail(req.body?.email);
    const code = clean2(String(req.body?.code ?? "")).replace(/\s/g, "");
    if (!email || !/^\d{6}$/.test(code)) {
      return res.status(400).json({ success: false, error: "Enter the 6-digit code from your email." });
    }
    const s = getStore();
    try {
      const key = `code:${hashShort(email, 32)}`;
      const rec = await s.get(key);
      if (!rec) return res.status(401).json({ success: false, error: "That code has expired. Request a new one." });
      if (rec.a >= MAX_CODE_ATTEMPTS) {
        await s.del(key);
        return res.status(401).json({ success: false, error: "Too many wrong attempts. Request a new code." });
      }
      if (!safeEqual(rec.h, hmac(`code.${email}.${code}`, 40))) {
        await s.set(key, { ...rec, a: rec.a + 1 }, { ex: CODE_TTL_SEC });
        return res.status(401).json({ success: false, error: "That code isn't right. Check the email and try again." });
      }
      await s.del(key);
      await upsertUser(email);
      startSession(req, res, email);
      return res.json({ success: true, user: { email } });
    } catch (err) {
      console.warn("Auth verify error:", err?.message || err);
      return res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
    }
  });
  app2.post(["/api/auth/logout", "/api/auth/logout/"], (req, res) => {
    endSession(req, res);
    res.json({ success: true });
  });
}

// server/apple.ts
import {
  Environment,
  SignedDataVerifier
} from "@apple/app-store-server-library";
var APPLE_ROOT_CA_G3 = "MIICQzCCAcmgAwIBAgIILcX8iNLFS5UwCgYIKoZIzj0EAwMwZzEbMBkGA1UEAwwSQXBwbGUgUm9vdCBDQSAtIEczMSYwJAYDVQQLDB1BcHBsZSBDZXJ0aWZpY2F0aW9uIEF1dGhvcml0eTETMBEGA1UECgwKQXBwbGUgSW5jLjELMAkGA1UEBhMCVVMwHhcNMTQwNDMwMTgxOTA2WhcNMzkwNDMwMTgxOTA2WjBnMRswGQYDVQQDDBJBcHBsZSBSb290IENBIC0gRzMxJjAkBgNVBAsMHUFwcGxlIENlcnRpZmljYXRpb24gQXV0aG9yaXR5MRMwEQYDVQQKDApBcHBsZSBJbmMuMQswCQYDVQQGEwJVUzB2MBAGByqGSM49AgEGBSuBBAAiA2IABJjpLz1AcqTtkyJygRMc3RCV8cWjTnHcFBbZDuWmBSp3ZHtfTjjTuxxEtX/1H7YyYl3J6YRbTzBPEVoA/VhYDKX1DyxNB0cTddqXl5dvMVztK517IDvYuVTZXpmkOlEKMaNCMEAwHQYDVR0OBBYEFLuw3qFYM4iapIqZ3r6966/ayySrMA8GA1UdEwEB/wQFMAMBAf8wDgYDVR0PAQH/BAQDAgEGMAoGCCqGSM49BAMDA2gAMGUCMQCD6cHEFl4aXTQY2e3v9GwOAEZLuN+yRhHFD/3meoyhpmvOwgPUnPWTxnS4at+qIxUCMG1mihDK1A3UT82NQz60imOlM27jbdoXt2QfyFMm+YhidDkLF1vLUagM6BgD56KyKA==";
var appleBundleId = () => clean2(process.env.APPLE_BUNDLE_ID) || "store.swiftscan.app";
var appleAppId = () => Number(clean2(process.env.APPLE_APP_ID)) || 6823987573;
var appleProProductIds = () => (clean2(process.env.APPLE_PRO_PRODUCT_IDS) || "store.swiftscan.app.pro.monthly").split(/[,\s]+/).filter(Boolean);
function realVerifier() {
  const roots = [Buffer.from(APPLE_ROOT_CA_G3, "base64")];
  const verifiers = [
    ["Production", new SignedDataVerifier(roots, true, Environment.PRODUCTION, appleBundleId(), appleAppId())],
    ["Sandbox", new SignedDataVerifier(roots, true, Environment.SANDBOX, appleBundleId())]
  ];
  const tryAll = async (fn) => {
    let last;
    for (const [env, v] of verifiers) {
      try {
        return [await fn(v), env];
      } catch (err) {
        last = err;
      }
    }
    throw last || new Error("Apple signature verification failed");
  };
  return {
    async transaction(jws) {
      const [tx, environment] = await tryAll((v) => v.verifyAndDecodeTransaction(jws));
      return { tx, environment };
    },
    async notification(signedPayload) {
      const [n] = await tryAll((v) => v.verifyAndDecodeNotification(signedPayload));
      return n;
    },
    async renewal(signedRenewalInfo) {
      const [r] = await tryAll((v) => v.verifyAndDecodeRenewalInfo(signedRenewalInfo));
      return r;
    }
  };
}
var override2 = null;
var cached2 = null;
function getAppleVerifier() {
  if (override2) return override2;
  return cached2 ||= realVerifier();
}
function appleTxStatus(tx, now = Date.now()) {
  if (tx.bundleId && tx.bundleId !== appleBundleId()) return { active: false, reason: "wrong app" };
  if (!tx.productId || !appleProProductIds().includes(tx.productId)) return { active: false, reason: "not a Pro product" };
  if (tx.revocationDate) return { active: false, periodEnd: tx.expiresDate, reason: "refunded or revoked" };
  if (!tx.expiresDate) return { active: false, reason: "no expiry" };
  return tx.expiresDate > now ? { active: true, periodEnd: tx.expiresDate } : { active: false, periodEnd: tx.expiresDate, reason: "expired" };
}

// server/stats.ts
var TTL = 60 * 60 * 24 * 400;
function platformOf(req) {
  const hint = String(req.headers["x-swiftscan-client"] || "").toLowerCase();
  if (hint === "ios") return "ios";
  if (hint === "web") return "web";
  const ua = String(req.headers["user-agent"] || "");
  return /CFNetwork|Darwin/i.test(ua) && !/Mozilla/i.test(ua) ? "ios" : "web";
}
function visitorKey(req) {
  const dev = readCookie(req, "ss_d");
  if (!dev) return null;
  return hashShort("stats:" + dev.split(".")[0], 16);
}
async function bump(kind, req) {
  const store = getStore();
  if (!store) return;
  const day = today();
  const p = platformOf(req);
  const who = visitorKey(req);
  const jobs = [store.sadd("stats:days", day)];
  if (kind === "scans") jobs.push(store.incr(`stats:${day}:scans:${p}`, TTL));
  if (who) {
    jobs.push(store.hset(`stats:${day}:${kind === "opens" ? "openers" : "scanners"}:${p}`, who, 1));
  }
  await Promise.all(jobs);
}
function recordOpen(req) {
  bump("opens", req).catch(() => {
  });
}
function recordScanStat(req) {
  bump("scans", req).catch(() => {
  });
}
function recordPurchaseStat(source) {
  const store = getStore();
  if (!store) return;
  store.incr(`stats:${today()}:purchases:${source}`, TTL).catch(() => {
  });
}
async function readStats(days) {
  const store = getStore();
  if (!store) return [];
  const out = [];
  const now = Date.now();
  for (let i = 0; i < days; i++) {
    const d = new Date(now - i * 864e5);
    const day = today(d);
    const count = async (k) => Object.keys(await store.hgetall(k) || {}).length;
    const num = async (k) => Number(await store.get(k) || 0);
    const [wv, ws, wn, iv, is, inn, pa, ps] = await Promise.all([
      count(`stats:${day}:openers:web`),
      count(`stats:${day}:scanners:web`),
      num(`stats:${day}:scans:web`),
      count(`stats:${day}:openers:ios`),
      count(`stats:${day}:scanners:ios`),
      num(`stats:${day}:scans:ios`),
      num(`stats:${day}:purchases:apple`),
      num(`stats:${day}:purchases:stripe`)
    ]);
    out.push({
      day,
      web: { visitors: wv, scanners: ws, scans: wn },
      ios: { visitors: iv, scanners: is, scans: inn },
      purchases: { apple: pa, stripe: ps }
    });
  }
  return out;
}
function isAdminEmail(email) {
  if (!email) return false;
  const list = clean2(process.env.ADMIN_EMAILS).toLowerCase().split(/[,\s]+/).filter(Boolean);
  return list.includes(email.toLowerCase());
}

// server/scanCount.ts
function positivePrice(value) {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) && n > 0;
}
function countsAsBillableScan(body) {
  if (!body || typeof body !== "object") return false;
  const b = body;
  if (b.success !== true || b.found === false) return false;
  const data = b.data;
  if (!data || typeof data !== "object") return false;
  const row = data;
  const name = typeof row.productName === "string" ? row.productName.trim() : "";
  if (name.length < 2) return false;
  if ([row.msrp, row.goodPrice, row.greatDealPrice].some(positivePrice)) return true;
  if (Array.isArray(row.priceComparison) && row.priceComparison.some((p) => positivePrice(p?.price))) return true;
  return false;
}

// server/monetization.ts
function getAffiliateConfig() {
  const prefix = (name) => {
    const v = clean2(process.env[name]);
    return /^https:\/\//i.test(v) ? v : "";
  };
  return {
    amazonTag: clean2(process.env.AMAZON_ASSOCIATE_TAG),
    ebayCampaignId: clean2(process.env.EBAY_CAMPAIGN_ID),
    // Impact-style deep-link prefixes, e.g. https://goto.walmart.com/c/123456/568844/9383
    walmartLinkPrefix: prefix("WALMART_IMPACT_LINK_PREFIX"),
    targetLinkPrefix: prefix("TARGET_IMPACT_LINK_PREFIX"),
    bestBuyLinkPrefix: prefix("BESTBUY_IMPACT_LINK_PREFIX")
  };
}
function getFreeScanLimit() {
  const raw = clean2(process.env.FREE_SCANS_PER_DAY).toLowerCase();
  if (raw === "unlimited" || raw === "-1") return Infinity;
  const n = Number(raw);
  return raw !== "" && Number.isInteger(n) && n >= 0 ? n : 5;
}
function getIpLimit(limit) {
  if (!Number.isFinite(limit)) return Infinity;
  const raw = Number(clean2(process.env.FREE_SCANS_PER_IP_PER_DAY));
  return Number.isInteger(raw) && raw >= limit ? raw : Math.max(limit * 3, limit);
}
var stripeConfig = () => ({
  secretKey: clean2(process.env.STRIPE_SECRET_KEY),
  priceId: clean2(process.env.STRIPE_PRICE_ID),
  webhookSecret: clean2(process.env.STRIPE_WEBHOOK_SECRET)
});
var isStripeEnabled = () => {
  const c = stripeConfig();
  return !!(c.secretKey && c.priceId);
};
var proPriceCache = null;
async function lookupProPrice() {
  if (!isStripeEnabled()) return null;
  if (proPriceCache && Date.now() - proPriceCache.at < 10 * 6e4) return proPriceCache.value;
  try {
    const stripe = await getStripe();
    const price = await stripe.prices.retrieve(stripeConfig().priceId);
    const cents2 = typeof price?.unit_amount === "number" ? price.unit_amount : Number(price?.unit_amount_decimal);
    const amount = Number.isFinite(cents2) && cents2 > 0 ? Math.round(cents2) / 100 : null;
    const value = amount ? {
      amount,
      currency: String(price.currency || "usd"),
      interval: price.recurring?.interval ? String(price.recurring.interval) : null
    } : null;
    proPriceCache = { at: Date.now(), value };
    return value;
  } catch (err) {
    console.warn("Pro price lookup failed:", err?.message || err);
    return proPriceCache?.value ?? null;
  }
}
var isProSalesOpen = () => isStripeEnabled() && clean2(process.env.PRO_SALES).toLowerCase() === "on";
var isAppleIapOpen = () => clean2(process.env.APPLE_IAP).toLowerCase() !== "off" && isAuthEnabled();
var accountsEnabled = () => isAuthEnabled();
var stripeOverride;
async function getStripe() {
  if (stripeOverride) return stripeOverride;
  const { default: Stripe } = await import("stripe");
  return new Stripe(stripeConfig().secretKey);
}
var PAST_DUE_GRACE_MS = 3 * 864e5;
function isUnlimitedEmail(email) {
  const e = normalizeEmail(email);
  if (!e) return false;
  return clean2(process.env.UNLIMITED_EMAILS).split(/[,\s]+/).map((x) => normalizeEmail(x)).includes(e);
}
var APPLE_EXPIRY_SLACK_MS = 6 * 36e5;
function proRecordActive(rec, now = Date.now()) {
  if (!rec) return false;
  if (rec.source === "apple" && rec.status === "active" && rec.periodEnd && rec.periodEnd + APPLE_EXPIRY_SLACK_MS < now) return false;
  if (rec.status === "active" || rec.status === "trialing") return true;
  if (rec.status === "past_due") return !!rec.graceUntil && rec.graceUntil > now;
  return false;
}
async function getProRecord(email) {
  const s = getStore();
  return s ? s.get(`pro:${email}`) : null;
}
async function putProRecord(email, patch) {
  const s = getStore();
  if (!s) throw new Error("No database configured");
  const prev = await s.get(`pro:${email}`) || {};
  const next = { ...prev, ...patch, updatedAt: Date.now() };
  if (next.status === "past_due") next.graceUntil = next.graceUntil && prev.status === "past_due" ? next.graceUntil : Date.now() + PAST_DUE_GRACE_MS;
  else delete next.graceUntil;
  await s.set(`pro:${email}`, next);
  if (next.customerId) {
    await s.set(`cust:${next.customerId}`, email);
    await upsertUser(email, { stripeCustomerId: next.customerId });
  }
}
async function endProForDeletedAccount(email) {
  const s = getStore();
  if (!s) return;
  const rec = await getProRecord(email);
  if (rec?.subscriptionId && rec.status !== "canceled" && isStripeEnabled()) {
    const stripe = await getStripe();
    try {
      await stripe.subscriptions.cancel(rec.subscriptionId);
    } catch (err) {
      if (err?.code !== "resource_missing") throw err;
    }
  }
  if (rec?.customerId) await s.del(`cust:${rec.customerId}`);
  if (rec?.source === "apple" && rec.subscriptionId) await s.del(`appleotx:${rec.subscriptionId}`);
  await s.del(`pro:${email}`);
}
async function emailForCustomer(customerId, hint) {
  const fromHint = normalizeEmail(hint);
  if (fromHint) return fromHint;
  if (!customerId) return null;
  const s = getStore();
  const mapped = s ? await s.get(`cust:${customerId}`) : null;
  if (mapped) return mapped;
  try {
    const stripe = await getStripe();
    const c = await stripe.customers.retrieve(customerId);
    return normalizeEmail(c?.email);
  } catch (err) {
    console.warn("Stripe customer lookup failed:", err?.message || err);
    return null;
  }
}
var idOf = (v) => (typeof v === "string" ? v : v?.id) || void 0;
function periodEndMs(sub) {
  const sec = sub?.current_period_end ?? sub?.items?.data?.[0]?.current_period_end;
  return typeof sec === "number" ? sec * 1e3 : void 0;
}
async function applyStripeEvent(event) {
  const obj = event?.data?.object || {};
  switch (event?.type) {
    case "checkout.session.completed": {
      if (obj.mode && obj.mode !== "subscription") return "ignored (not a subscription)";
      const paid = obj.payment_status === "paid" || obj.payment_status === "no_payment_required";
      const customerId = idOf(obj.customer);
      const email = await emailForCustomer(customerId, obj.client_reference_id || obj.metadata?.email || obj.customer_details?.email || obj.customer_email);
      if (!email) return "no email for session";
      if (!paid) return "session not paid yet";
      await putProRecord(email, { status: "active", customerId, subscriptionId: idOf(obj.subscription) });
      recordPurchaseStat("stripe");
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
      if (!existing) return "no pro record";
      if (existing.status === "canceled") return "already canceled";
      await putProRecord(email, { status: "past_due", customerId });
      return `payment failed (grace): ${email}`;
    }
    default:
      return "ignored";
  }
}
var ipCounts = /* @__PURE__ */ new Map();
var ipKey = (req) => hashShort(clientIp(req));
function readCookieCount(req, day) {
  const raw = readCookie(req, "ss_q");
  if (!raw) return 0;
  const [d, c, sig] = raw.split(".");
  if (d !== day || !/^\d+$/.test(c || "") || !sig || !safeEqual(sig, hmac(`${d}.${c}`))) return 0;
  return Number(c);
}
function readMemoryIpCount(req, day) {
  const e = ipCounts.get(ipKey(req));
  return e && e.day === day ? e.count : 0;
}
function cookieIsPro(req) {
  const raw = readCookie(req, "ss_pro");
  if (!raw) return false;
  const [exp, sig] = raw.split(".");
  return !!sig && /^\d+$/.test(exp || "") && Number(exp) > Date.now() && safeEqual(sig, hmac(`pro.${exp}`));
}
function recordCookieScan(req, res, day) {
  const next = readCookieCount(req, day) + 1;
  setCookie(req, res, "ss_q", `${day}.${next}.${hmac(`${day}.${next}`)}`, 60 * 60 * 36);
  const key = ipKey(req);
  const e = ipCounts.get(key);
  ipCounts.set(key, { day, count: (e && e.day === day ? e.count : 0) + 1 });
  if (ipCounts.size > 2e4) {
    for (const [k, v] of ipCounts) if (v.day !== day) ipCounts.delete(k);
    if (ipCounts.size > 2e4) ipCounts.clear();
  }
}
var DEVICE_COOKIE = "ss_d";
function deviceId(req, res) {
  const raw = readCookie(req, DEVICE_COOKIE);
  if (raw) {
    const [id2, sig] = raw.split(".");
    if (id2 && sig && safeEqual(sig, hmac("dev." + id2, 16))) return id2;
  }
  if (!res) return null;
  const id = crypto3.randomBytes(12).toString("hex");
  setCookie(req, res, DEVICE_COOKIE, `${id}.${hmac("dev." + id, 16)}`, 60 * 60 * 24 * 400);
  req.headers.cookie = `${req.headers.cookie ? req.headers.cookie + "; " : ""}${DEVICE_COOKIE}=${encodeURIComponent(`${id}.${hmac("dev." + id, 16)}`)}`;
  return id;
}
var QUOTA_TTL = 60 * 60 * 48;
function quotaKeys(req, res, day, email) {
  const dev = deviceId(req, res);
  return {
    device: dev ? `q:${day}:d:${dev}` : void 0,
    ip: `q:${day}:i:${ipKey(req)}`,
    user: email ? `q:${day}:u:${hashShort(email)}` : void 0
  };
}
async function readNum(s, key) {
  if (!key) return 0;
  const v = await s.get(key);
  return Number(v) || 0;
}
function buildUsage(pro, used, ipUsed) {
  const limit = getFreeScanLimit();
  const exhausted = !pro && (used >= limit || ipUsed >= getIpLimit(limit));
  return {
    isPro: pro,
    limit: Number.isFinite(limit) ? limit : null,
    used,
    remaining: pro || !Number.isFinite(limit) ? null : exhausted ? 0 : Math.max(limit - used, 0),
    exhausted
  };
}
async function getUsageDetail(req, res) {
  const day = today();
  const store = getStore();
  const email = isAuthEnabled() ? readSessionEmail(req) : null;
  if (store) {
    try {
      const pro = isUnlimitedEmail(email) || (email ? proRecordActive(await getProRecord(email)) : false) || cookieIsPro(req);
      const keys = quotaKeys(req, res, day, email);
      const [d, i, u] = await Promise.all([readNum(store, keys.device), readNum(store, keys.ip), readNum(store, keys.user)]);
      return { ...buildUsage(pro, Math.max(d, u), i), email, source: "db" };
    } catch (err) {
      console.warn("Quota DB read failed, falling back to cookies:", err?.message || err);
    }
  }
  return { ...buildUsage(cookieIsPro(req), readCookieCount(req, day), readMemoryIpCount(req, day)), email, source: "cookie" };
}
async function getUsage(req, res) {
  const { email: _e, source: _s, ...usage } = await getUsageDetail(req, res);
  return usage;
}
async function recordScan(req, res, before) {
  const day = today();
  const store = getStore();
  if (store && before.source === "db") {
    try {
      const keys = quotaKeys(req, res, day, before.email);
      const [d, , u] = await Promise.all([
        keys.device ? store.incr(keys.device, QUOTA_TTL) : Promise.resolve(0),
        store.incr(keys.ip, QUOTA_TTL),
        keys.user ? store.incr(keys.user, QUOTA_TTL) : Promise.resolve(0)
      ]);
      return buildUsage(false, Math.max(d, u), 0);
    } catch (err) {
      console.warn("Quota DB write failed, using cookie counter:", err?.message || err);
    }
  }
  recordCookieScan(req, res, day);
  return buildUsage(false, readCookieCount(req, day) + 1, 0);
}
async function scanQuota(req, res, next) {
  let before;
  try {
    before = await getUsageDetail(req, res);
  } catch (err) {
    console.warn("Quota check failed, allowing scan:", err?.message || err);
    return next();
  }
  const { email: _e, source: _s, ...beforeUsage } = before;
  if (before.exhausted) {
    return res.status(429).json({
      success: false,
      code: "FREE_LIMIT_REACHED",
      error: isProSalesOpen() ? `You've used your ${before.limit} free scans for today. Upgrade to SwiftScan Pro for unlimited scans, or come back tomorrow.` : `You've used your ${before.limit} free scans for today. Your free scans reset tomorrow.`,
      usage: beforeUsage,
      upgrade: { available: isProSalesOpen() }
    });
  }
  const originalJson = res.json.bind(res);
  let done = false;
  res.json = (body) => {
    if (done) return originalJson(body);
    done = true;
    const billable = res.statusCode === 200 && countsAsBillableScan(body);
    if (billable) recordScanStat(req);
    const counts = billable && !before.isPro;
    if (counts) {
      recordScan(req, res, before).then((usage) => originalJson({ ...body, usage })).catch(() => originalJson({ ...body, usage: beforeUsage }));
      return res;
    }
    if (body && typeof body === "object" && !("usage" in body)) body = { ...body, usage: beforeUsage };
    return originalJson(body);
  };
  next();
}
var APPLE_MANAGE_SUBSCRIPTIONS_URL = "https://apps.apple.com/account/subscriptions";
function maskEmail(e) {
  const [u, d] = e.split("@");
  return `${u.slice(0, 2)}***@${d}`;
}
async function applyAppleNotification(n) {
  const type = n?.notificationType || "";
  const subtype = n?.subtype || "";
  if (type === "TEST") return "test notification";
  const signedTx = n?.data?.signedTransactionInfo;
  if (!signedTx) return "no transaction";
  const { tx } = await getAppleVerifier().transaction(signedTx);
  const otx = String(tx.originalTransactionId || tx.transactionId || "");
  const store = getStore();
  const email = otx && store ? await store.get(`appleotx:${otx}`) : null;
  if (!email) return `no account linked to ${otx || "?"}`;
  const st = appleTxStatus(tx);
  let status;
  if (["REFUND", "REVOKE", "EXPIRED", "GRACE_PERIOD_EXPIRED"].includes(type) || tx.revocationDate) status = "canceled";
  else if (type === "DID_FAIL_TO_RENEW") status = subtype === "GRACE_PERIOD" ? "active" : "past_due";
  else status = st.active ? "active" : "canceled";
  let periodEnd = st.periodEnd;
  if (type === "DID_FAIL_TO_RENEW" && subtype === "GRACE_PERIOD" && n?.data?.signedRenewalInfo) {
    try {
      const renewal = await getAppleVerifier().renewal(n.data.signedRenewalInfo);
      if (renewal?.gracePeriodExpiresDate) periodEnd = renewal.gracePeriodExpiresDate;
    } catch {
    }
  }
  await putProRecord(email, { status, source: "apple", subscriptionId: otx, periodEnd });
  return `${email}: ${status}`;
}
function registerMonetizationRoutes(app2) {
  app2.get(["/api/config", "/api/config/"], async (req, res) => {
    const a = getAffiliateConfig();
    const detail = await getUsageDetail(req, res);
    recordOpen(req);
    const { email, source: _s, ...usage } = detail;
    const proPrice = await lookupProPrice();
    res.json({
      affiliate: {
        amazonTag: a.amazonTag || null,
        ebayCampaignId: a.ebayCampaignId || null,
        walmartLinkPrefix: a.walmartLinkPrefix || null,
        targetLinkPrefix: a.targetLinkPrefix || null,
        bestBuyLinkPrefix: a.bestBuyLinkPrefix || null
      },
      // comingSoon stays false: with sales off the apps show no upgrade offer at all.
      // price is the live Stripe amount when the lookup works, otherwise null.
      paid: { enabled: isProSalesOpen(), comingSoon: false, price: proPrice },
      iap: { apple: { enabled: isAppleIapOpen(), productIds: appleProProductIds() } },
      accounts: { enabled: accountsEnabled() },
      user: email ? { email, isPro: usage.isPro, ...isAdminEmail(email) ? { isAdmin: true } : {} } : null,
      usage
    });
  });
  app2.post(["/api/checkout", "/api/checkout/"], async (req, res) => {
    if (!isProSalesOpen()) {
      return res.status(503).json({
        success: false,
        enabled: false,
        comingSoon: false,
        error: "SwiftScan Pro upgrades aren't available."
      });
    }
    try {
      const params = {
        mode: "subscription",
        line_items: [{ price: stripeConfig().priceId, quantity: 1 }],
        allow_promotion_codes: true
      };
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
        params.metadata = { email };
        params.subscription_data = { metadata: { email } };
      }
      const stripe = await getStripe();
      const session = await stripe.checkout.sessions.create(params);
      return res.json({ success: true, url: session.url });
    } catch (err) {
      console.warn("Checkout error:", err?.message || err);
      return res.status(502).json({ success: false, error: "Couldn't start checkout right now. Please try again." });
    }
  });
  app2.get(["/api/checkout/verify", "/api/checkout/verify/"], async (req, res) => {
    const sessionId = String(req.query.session_id || "");
    if (!isStripeEnabled()) return res.status(503).json({ success: false, enabled: false, comingSoon: true });
    if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return res.status(400).json({ success: false, error: "Invalid session." });
    try {
      const stripe = await getStripe();
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      const ok = session.status === "complete" && (session.payment_status === "paid" || session.payment_status === "no_payment_required");
      if (!ok) return res.status(402).json({ success: false, error: "Payment isn't complete yet." });
      if (accountsEnabled()) {
        const email = readSessionEmail(req);
        if (!email) return res.status(401).json({ success: false, code: "SIGN_IN_REQUIRED", error: "Sign in to finish activating Pro." });
        const owner = normalizeEmail(session.client_reference_id || session.metadata?.email);
        if (owner && owner !== email) {
          return res.status(403).json({ success: false, error: "This payment belongs to a different account." });
        }
        await putProRecord(email, { status: "active", customerId: idOf(session.customer), subscriptionId: idOf(session.subscription) });
        return res.json({ success: true, usage: await getUsage(req, res) });
      }
      const exp = Date.now() + 1e3 * 60 * 60 * 24 * 32;
      setCookie(req, res, "ss_pro", `${exp}.${hmac(`pro.${exp}`)}`, 60 * 60 * 24 * 32);
      return res.json({ success: true, usage: { ...await getUsage(req, res), isPro: true, exhausted: false, remaining: null } });
    } catch (err) {
      console.warn("Checkout verify error:", err?.message || err);
      return res.status(502).json({ success: false, error: "Couldn't confirm the payment. Please contact support." });
    }
  });
  app2.post(["/api/billing-portal", "/api/billing-portal/"], async (req, res) => {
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
          error: "Your Pro subscription was bought on iPhone. Manage or cancel it in iPhone Settings > your name > Subscriptions."
        });
      }
      const user = await getUser(email);
      const customer = pro?.customerId || user?.stripeCustomerId;
      if (!customer) return res.status(404).json({ success: false, error: "No subscription found for this account." });
      const stripe = await getStripe();
      const session = await stripe.billingPortal.sessions.create({ customer, return_url: appOrigin(req) });
      return res.json({ success: true, url: session.url });
    } catch (err) {
      console.warn("Billing portal error:", err?.message || err);
      return res.status(502).json({ success: false, error: "Couldn't open the billing portal right now. Please try again later." });
    }
  });
  app2.get(["/api/admin/stats", "/api/admin/stats/"], async (req, res) => {
    const email = readSessionEmail(req);
    if (!isAdminEmail(email)) return res.status(email ? 403 : 401).json({ success: false, error: "Not allowed." });
    const days = Math.min(90, Math.max(1, Number(req.query.days) || 30));
    res.json({ success: true, days: await readStats(days) });
  });
  app2.post(["/api/iap/apple", "/api/iap/apple/"], async (req, res) => {
    if (!accountsEnabled()) return res.status(503).json({ success: false, error: "Accounts aren't available right now." });
    const email = readSessionEmail(req);
    if (!email) return res.status(401).json({ success: false, code: "SIGN_IN_REQUIRED", error: "Sign in with your email first so Pro follows you to any device." });
    const jws = typeof req.body?.signedTransaction === "string" ? req.body.signedTransaction.trim() : "";
    if (!jws || jws.length > 2e4) return res.status(400).json({ success: false, error: "Missing purchase data." });
    let verified;
    try {
      verified = await getAppleVerifier().transaction(jws);
    } catch (err) {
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
      const owner = await store.get(`appleotx:${otx}`);
      if (owner && owner !== email) {
        return res.status(409).json({ success: false, code: "OTHER_ACCOUNT", error: `This App Store subscription is already linked to another SwiftScan account (${maskEmail(owner)}). Sign in with that email to use Pro.` });
      }
      if (!owner) recordPurchaseStat("apple");
      await store.set(`appleotx:${otx}`, email);
      await putProRecord(email, { status: "active", source: "apple", subscriptionId: otx, periodEnd: status.periodEnd, appleEnvironment: environment });
      return res.json({ success: true, usage: { ...await getUsage(req, res), isPro: true, exhausted: false, remaining: null } });
    } catch (err) {
      console.warn("Apple purchase save failed:", err?.message || err);
      return res.status(502).json({ success: false, error: "Couldn't save your purchase. Please tap Restore purchases." });
    }
  });
  app2.post(["/api/apple-notifications", "/api/apple-notifications/"], async (req, res) => {
    const signedPayload = typeof req.body?.signedPayload === "string" ? req.body.signedPayload : "";
    if (!signedPayload) return res.status(400).json({ received: false });
    let n;
    try {
      n = await getAppleVerifier().notification(signedPayload);
    } catch (err) {
      console.warn("Apple notification verification failed:", err?.message || err);
      return res.status(400).json({ received: false });
    }
    const store = getStore();
    if (!store) return res.status(503).json({ received: false });
    try {
      const result = await applyAppleNotification(n);
      console.log(`Apple notification ${n.notificationType}${n.subtype ? "/" + n.subtype : ""}: ${result}`);
      return res.json({ received: true });
    } catch (err) {
      console.warn("Apple notification processing error:", err?.message || err);
      return res.status(500).json({ received: false });
    }
  });
  app2.post(["/api/stripe-webhook", "/api/stripe-webhook/"], async (req, res) => {
    const { secretKey, webhookSecret } = stripeConfig();
    if (!secretKey || !webhookSecret) {
      return res.status(503).json({ received: false, enabled: false, comingSoon: true });
    }
    const raw = req.rawBody;
    const sig = req.headers["stripe-signature"];
    if (!raw || !sig) return res.status(400).json({ received: false, error: "Missing signature or body." });
    let event;
    try {
      const stripe = await getStripe();
      event = stripe.webhooks.constructEvent(raw, String(sig), webhookSecret);
    } catch (err) {
      console.warn("Stripe webhook signature failure:", err?.message || err);
      return res.status(400).json({ received: false, error: "Invalid signature." });
    }
    const store = getStore();
    if (!store) {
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
    } catch (err) {
      console.warn("Stripe webhook processing error:", err?.message || err);
      return res.status(500).json({ received: false, error: "Processing failed; will retry." });
    }
  });
}

// server/account.ts
async function deleteAccountData(email) {
  const s = getStore();
  if (!s) throw new Error("No database configured");
  await endProForDeletedAccount(email);
  await s.del(`alerts:${email}`);
  await s.del(`push:${email}`);
  await s.srem("alerts:index", email);
  await s.del(`items:${email}`);
  await s.del(`user:${email}`);
}
function registerAccountRoutes(app2) {
  app2.post(["/api/account/delete", "/api/account/delete/"], async (req, res) => {
    const email = getStore() ? readSessionEmail(req) : null;
    if (!email) return res.status(401).json({ success: false, code: "SIGN_IN_REQUIRED", error: "Sign in to delete your account." });
    if (req.body?.confirm !== true) {
      return res.status(400).json({ success: false, error: "Confirm the deletion to continue." });
    }
    try {
      await deleteAccountData(email);
      endSession(req, res);
      return res.json({ success: true });
    } catch (err) {
      console.error("Account deletion failed:", err?.message || err);
      return res.status(500).json({
        success: false,
        error: "We couldn't delete your account right now. Please try again, or email us and we'll do it for you."
      });
    }
  });
}

// server/push.ts
var pushKey = (email) => `push:${email}`;
var TOKEN_RE = /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,}\]$/;
var MAX_TOKENS = 5;
var EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
async function listPushTokens(email) {
  const s = getStore();
  if (!s) return [];
  const all = await s.hgetall(pushKey(email));
  return Object.entries(all).sort((a, b) => (b[1]?.t || 0) - (a[1]?.t || 0)).map(([token]) => token);
}
async function sendPush(email, msg, fetcher = fetch) {
  const s = getStore();
  if (!s) return 0;
  try {
    const tokens = await listPushTokens(email);
    if (!tokens.length) return 0;
    const res = await fetcher(EXPO_PUSH_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(tokens.map((to) => ({ to, title: msg.title, body: msg.body, data: msg.data || {}, sound: "default" })))
    });
    if (!res.ok) return 0;
    const json = await res.json().catch(() => null);
    const results = Array.isArray(json?.data) ? json.data : [];
    let ok = 0;
    for (let i = 0; i < results.length; i++) {
      if (results[i]?.status === "ok") ok++;
      else if (results[i]?.details?.error === "DeviceNotRegistered") await s.hdel(pushKey(email), tokens[i]);
    }
    return ok;
  } catch (err) {
    console.warn("Push send failed:", err?.message || err);
    return 0;
  }
}
function registerPushRoutes(app2) {
  const user = (req, res) => {
    if (!accountsEnabled() || !getStore()) {
      res.status(503).json({ success: false, error: "Accounts aren't available yet." });
      return null;
    }
    const email = readSessionEmail(req);
    if (!email) {
      res.status(401).json({ success: false, code: "SIGN_IN_REQUIRED", error: "Sign in to use this." });
      return null;
    }
    return email;
  };
  app2.post(["/api/push/register", "/api/push/register/"], async (req, res) => {
    const email = user(req, res);
    if (!email) return;
    const token = String(req.body?.token ?? "").trim();
    if (!TOKEN_RE.test(token)) return res.status(400).json({ success: false, error: "Invalid push token." });
    try {
      const s = getStore();
      await s.hset(pushKey(email), token, { t: Date.now() });
      const all = await listPushTokens(email);
      for (const old of all.slice(MAX_TOKENS)) await s.hdel(pushKey(email), old);
      res.json({ success: true });
    } catch (err) {
      console.warn("Push register error:", err?.message || err);
      res.status(500).json({ success: false, error: "Couldn't save the push token." });
    }
  });
  app2.post(["/api/push/unregister", "/api/push/unregister/"], async (req, res) => {
    const email = user(req, res);
    if (!email) return;
    try {
      await getStore().hdel(pushKey(email), String(req.body?.token ?? "").trim());
      res.json({ success: true });
    } catch {
      res.status(500).json({ success: false, error: "Couldn't remove the push token." });
    }
  });
}

// server/alerts.ts
var INDEX_KEY = "alerts:index";
var alertsKey = (email) => `alerts:${email}`;
var alertId = (productName) => hashShort(productName.trim().toLowerCase(), 16);
var intEnv = (name, dflt) => {
  const raw = clean2(process.env[name]);
  const n = Number(raw);
  return raw !== "" && Number.isInteger(n) && n >= 0 ? n : dflt;
};
var maxAlertsFor = (pro) => pro ? intEnv("ALERTS_MAX_PRO", 25) : intEnv("ALERTS_MAX_FREE", 3);
async function listAlerts(email) {
  const s = getStore();
  if (!s) return [];
  const all = await s.hgetall(alertsKey(email));
  return Object.values(all).sort((a, b) => b.createdAt - a.createdAt);
}
async function removeAlert(email, id) {
  const s = getStore();
  if (!s) return;
  await s.hdel(alertsKey(email), id);
  if ((await listAlerts(email)).length === 0) await s.srem(INDEX_KEY, email);
}
var money = (n) => `$${n.toFixed(2)}`;
function unsubToken(email, id) {
  return `${Buffer.from(JSON.stringify({ e: email, i: id })).toString("base64url")}.${hmac(`unsub.${email}.${id}`, 32)}`;
}
function readUnsubToken(token) {
  const [p, sig] = String(token || "").split(".");
  if (!p || !sig) return null;
  try {
    const { e, i } = JSON.parse(Buffer.from(p, "base64url").toString("utf8"));
    if (typeof e !== "string" || typeof i !== "string") return null;
    return safeEqual(sig, hmac(`unsub.${e}.${i}`, 32)) ? { email: e, id: i } : null;
  } catch {
    return null;
  }
}
function amazonSearchUrl(productName) {
  const tag = getAffiliateConfig().amazonTag;
  return `https://www.amazon.com/s?k=${encodeURIComponent(productName)}${tag ? `&tag=${encodeURIComponent(tag)}` : ""}`;
}
function buildAlertEmail(email, alert, est, origin) {
  const unsub = `${origin}/api/alerts/unsubscribe?t=${unsubToken(email, alert.id)}`;
  const hasTag = !!getAffiliateConfig().amazonTag;
  const link = amazonSearchUrl(alert.productName);
  const subject = `Price alert: ${alert.productName} is around ${money(est.price)}`;
  const disclosure = hasTag ? "As an Amazon Associate I earn from qualifying purchases." : "";
  const text = [
    `${alert.productName} now looks to be around ${money(est.price)} (estimate), at or below your target of ${money(alert.targetPrice)}.`,
    "",
    "This is an AI/web-search estimate, not a live store price. Check the price at the store before you buy.",
    "",
    `Look it up: ${link}`,
    disclosure,
    "",
    `You're getting this because you set a price alert in SwiftScan. Stop this alert: ${unsub}`
  ].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n");
  const html = `<div style="font-family:system-ui,sans-serif;max-width:480px;line-height:1.5">
<h2 style="margin:0 0 8px">Price alert</h2>
<p><strong>${escapeHtml(alert.productName)}</strong> now looks to be around <strong>${money(est.price)}</strong>${est.retailer ? ` at ${escapeHtml(est.retailer)}` : ""} (estimate), at or below your target of ${money(alert.targetPrice)}.</p>
<p style="color:#555;font-size:13px">This is an AI/web-search estimate, not a live store price. Check the price at the store before you buy.</p>
<p><a href="${escapeHtml(link)}" style="display:inline-block;background:${BRAND_BUTTON};color:#fff;padding:10px 16px;border-radius:10px;text-decoration:none;font-weight:700">Look it up on Amazon</a></p>
${disclosure ? `<p style="color:#777;font-size:12px">${disclosure}</p>` : ""}
<p style="color:#777;font-size:12px">You're getting this because you set a price alert in SwiftScan. <a href="${escapeHtml(unsub)}" style="color:${BRAND_LINK}">Stop this alert</a></p>
</div>`;
  return { subject, text, html };
}
async function runAlertCheck(opts) {
  const s = getStore();
  const summary = { checked: 0, notified: 0, failed: 0, skipped: 0 };
  if (!s) return summary;
  const send = opts.send || sendEmail;
  const push = opts.push || ((email, msg) => sendPush(email, msg));
  const started = Date.now();
  const budget = opts.budgetMs ?? 45e3;
  const max = opts.maxAlerts ?? 60;
  const queue = [];
  for (const email of await s.smembers(INDEX_KEY)) {
    const list = await listAlerts(email);
    if (!list.length) await s.srem(INDEX_KEY, email);
    for (const alert of list) queue.push({ email, alert });
  }
  queue.sort((a, b) => (a.alert.lastChecked || 0) - (b.alert.lastChecked || 0));
  const work = queue.slice(0, max);
  summary.skipped = queue.length - work.length;
  let next = 0;
  const worker = async () => {
    while (next < work.length) {
      if (Date.now() - started > budget) {
        summary.skipped += work.length - next;
        return;
      }
      const { email, alert } = work[next++];
      try {
        const est = await opts.estimate(alert.productName, alert.brand);
        summary.checked++;
        const updated = { ...alert, lastChecked: Date.now() };
        if (est && Number.isFinite(est.price) && est.price > 0) {
          updated.lastPrice = est.price;
          if (!updated.baseline) updated.baseline = { price: est.price, t: Date.now() };
          if (est.price <= alert.targetPrice) {
            if (!alert.notified) {
              await send({ to: email, ...buildAlertEmail(email, alert, est, opts.origin) });
              await push(email, { title: `Price alert: ${alert.productName}`, body: `Looks to be around ${money(est.price)} (estimate), at or below your target of ${money(alert.targetPrice)}.`, data: { productName: alert.productName } });
              updated.notified = true;
              updated.notifiedAt = Date.now();
              summary.notified++;
            }
          } else {
            updated.notified = false;
          }
        }
        const current = await s.hgetall(alertsKey(email));
        const live = current[alert.id];
        if (live && live.targetPrice === alert.targetPrice) await s.hset(alertsKey(email), alert.id, updated);
      } catch (err) {
        summary.failed++;
        console.warn(`Alert check failed for ${alert.id}:`, err?.message || err);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? 4) }, worker));
  return summary;
}
var ALL_ALERTS = "*";
function buildDigestEmail(email, alerts, origin, kind) {
  const unsub = `${origin}/api/alerts/unsubscribe?t=${unsubToken(email, ALL_ALERTS)}`;
  const day = kind === "blackfriday" ? "Black Friday" : "Cyber Monday";
  const rows = alerts.slice(0, 25).map((a) => {
    const last = typeof a.lastPrice === "number" && a.lastPrice > 0 ? a.lastPrice : null;
    const status = last === null ? "not checked yet" : last <= a.targetPrice ? `around ${money(last)}, at or below your target` : `around ${money(last)}, ${money(last - a.targetPrice)} above your target`;
    return { name: a.productName, target: a.targetPrice, status, link: amazonSearchUrl(a.productName) };
  });
  const subject = `${day}: your SwiftScan price watches`;
  const hasTag = !!getAffiliateConfig().amazonTag;
  const disclosure = hasTag ? "As an Amazon Associate I earn from qualifying purchases." : "";
  const text = [
    `Here is where the items you're watching stand for ${day}. Prices are AI/web-search estimates, not live store prices, so check the store before you buy.`,
    "",
    ...rows.map((r) => `- ${r.name}: ${r.status} (target ${money(r.target)}). Look it up: ${r.link}`),
    "",
    `Check a sale price any time: ${origin}/black-friday`,
    disclosure,
    "",
    `You're getting this because you set price alerts in SwiftScan. Stop all alert emails: ${unsub}`
  ].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n");
  const html = `<div style="font-family:system-ui,sans-serif;max-width:480px;line-height:1.5">
<h2 style="margin:0 0 8px">${escapeHtml(day)}: your price watches</h2>
<p style="color:#555;font-size:13px">Prices are AI/web-search estimates, not live store prices. Check the store before you buy.</p>
<ul style="padding-left:18px">${rows.map((r) => `<li><strong>${escapeHtml(r.name)}</strong>: ${escapeHtml(r.status)} (target ${money(r.target)}). <a href="${escapeHtml(r.link)}" style="color:${BRAND_LINK}">Look it up</a></li>`).join("")}</ul>
<p><a href="${escapeHtml(origin)}/black-friday" style="display:inline-block;background:${BRAND_BUTTON};color:#fff;padding:10px 16px;border-radius:10px;text-decoration:none;font-weight:700">Is this deal real?</a></p>
${disclosure ? `<p style="color:#777;font-size:12px">${disclosure}</p>` : ""}
<p style="color:#777;font-size:12px">You're getting this because you set price alerts in SwiftScan. <a href="${escapeHtml(unsub)}" style="color:${BRAND_LINK}">Stop all alert emails</a></p>
</div>`;
  return { subject, text, html };
}
async function runDigest(opts) {
  const s = getStore();
  const out = { recipients: 0, sent: 0, failed: 0, sample: null };
  if (!s) return out;
  const sender = opts.sender || sendEmail;
  for (const email of await s.smembers(INDEX_KEY)) {
    const list = await listAlerts(email);
    if (!list.length) continue;
    out.recipients++;
    const mail = buildDigestEmail(email, list, opts.origin, opts.kind);
    if (!out.sample) out.sample = { subject: mail.subject, text: mail.text.replace(email, "you@example.com") };
    if (!opts.send) continue;
    try {
      await sender({ to: email, ...mail });
      out.sent++;
    } catch (err) {
      out.failed++;
      console.warn("Digest send failed:", err?.message || err);
    }
  }
  return out;
}
var WEEK_MS = 5 * 24 * 60 * 60 * 1e3;
var DROP_MIN_PCT = 5;
function findDrops(alerts, now = Date.now()) {
  const out = [];
  for (const a of alerts) {
    if (!a.baseline || !(a.lastPrice && a.lastPrice > 0) || now - a.baseline.t < WEEK_MS) continue;
    const pct = Math.round((a.baseline.price - a.lastPrice) / a.baseline.price * 100);
    if (pct >= DROP_MIN_PCT) out.push({ alert: a, from: a.baseline.price, to: a.lastPrice, pct });
  }
  return out.sort((x, y) => y.pct - x.pct);
}
function buildDropsEmail(email, drops, origin) {
  const unsub = `${origin}/api/alerts/unsubscribe?t=${unsubToken(email, ALL_ALERTS)}`;
  const hasTag = !!getAffiliateConfig().amazonTag;
  const disclosure = hasTag ? "As an Amazon Associate I earn from qualifying purchases." : "";
  const n = drops.length;
  const subject = `${n} item${n === 1 ? "" : "s"} you're watching look cheaper this week`;
  const rows = drops.slice(0, 25).map((d) => ({ name: d.alert.productName, line: `was around ${money(d.from)}, now around ${money(d.to)} (about ${d.pct}% lower)`, link: amazonSearchUrl(d.alert.productName) }));
  const text = [
    "SwiftScan's estimates for these items fell this week. Prices are AI/web-search estimates, not live store prices, so check the store before you buy.",
    "",
    ...rows.map((r) => `- ${r.name}: ${r.line}. Look it up: ${r.link}`),
    disclosure,
    "",
    `You're getting this because you set price alerts in SwiftScan. Stop all alert emails: ${unsub}`
  ].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n");
  const html = `<div style="font-family:system-ui,sans-serif;max-width:480px;line-height:1.5">
<h2 style="margin:0 0 8px">Cheaper this week</h2>
<p style="color:#555;font-size:13px">SwiftScan's estimates for these items fell this week. They are AI/web-search estimates, not live store prices. Check the store before you buy.</p>
<ul style="padding-left:18px">${rows.map((r) => `<li><strong>${escapeHtml(r.name)}</strong>: ${escapeHtml(r.line)}. <a href="${escapeHtml(r.link)}" style="color:${BRAND_LINK}">Look it up</a></li>`).join("")}</ul>
${disclosure ? `<p style="color:#777;font-size:12px">${disclosure}</p>` : ""}
<p style="color:#777;font-size:12px">You're getting this because you set price alerts in SwiftScan. <a href="${escapeHtml(unsub)}" style="color:${BRAND_LINK}">Stop all alert emails</a></p>
</div>`;
  return { subject, text, html };
}
async function runWeeklyDrops(opts) {
  const s = getStore();
  const out = { recipients: 0, sent: 0, failed: 0, sample: null };
  if (!s) return out;
  const sender = opts.sender || sendEmail;
  const now = opts.now ?? Date.now();
  for (const email of await s.smembers(INDEX_KEY)) {
    const list = await listAlerts(email);
    const drops = findDrops(list, now);
    if (drops.length) {
      out.recipients++;
      const mail = buildDropsEmail(email, drops, opts.origin);
      if (!out.sample) out.sample = { subject: mail.subject, text: mail.text.replace(email, "you@example.com") };
      if (opts.send) {
        try {
          await sender({ to: email, ...mail });
          out.sent++;
        } catch (err) {
          out.failed++;
          console.warn("Weekly drops send failed:", err?.message || err);
        }
      }
    }
    if (opts.send) {
      for (const a of list) {
        if (a.baseline && a.lastPrice && now - a.baseline.t >= WEEK_MS) await s.hset(alertsKey(email), a.id, { ...a, baseline: { price: a.lastPrice, t: now } });
      }
    }
  }
  return out;
}
var couponKey = (c) => `${c.store}|${c.code || c.title}`.toLowerCase().slice(0, 120);
var MAX_COUPONS_PER_ITEM = 3;
var MAX_SEEN = 40;
function newCoupons(alert, found) {
  const seen = new Set(alert.couponsSeen || []);
  return found.filter((c) => !seen.has(couponKey(c))).slice(0, MAX_COUPONS_PER_ITEM);
}
function buildCouponsEmail(email, items, origin) {
  const unsub = `${origin}/api/alerts/unsubscribe?t=${unsubToken(email, ALL_ALERTS)}`;
  const n = items.length;
  const subject = `New coupons for ${n} item${n === 1 ? "" : "s"} you're watching`;
  const lines = (c) => `${c.title}${c.code ? ` (code ${c.code})` : ""} at ${c.store}${c.expires ? `, ends ${c.expires}` : ""}`;
  const text = [
    "SwiftScan found these coupons on the web for items you're watching. They are not guaranteed, so check the terms at the store before you buy.",
    "",
    ...items.flatMap((i) => [i.alert.productName, ...i.coupons.map((c) => `- ${lines(c)}. ${c.sourceUrl}`), ""]),
    `You're getting this because you set price alerts in SwiftScan. Stop all alert emails: ${unsub}`
  ].join("\n");
  const html = `<div style="font-family:system-ui,sans-serif;max-width:480px;line-height:1.5">
<h2 style="margin:0 0 8px">New coupons</h2>
<p style="color:#555;font-size:13px">Found on the web for items you're watching. Not guaranteed. Check the terms at the store before you buy.</p>
${items.map((i) => `<p style="margin:12px 0 4px"><strong>${escapeHtml(i.alert.productName)}</strong></p><ul style="padding-left:18px;margin:0">${i.coupons.map((c) => `<li>${escapeHtml(lines(c))}. <a href="${escapeHtml(c.sourceUrl)}" style="color:${BRAND_LINK}">View deal</a></li>`).join("")}</ul>`).join("")}
<p style="color:#777;font-size:12px">You're getting this because you set price alerts in SwiftScan. <a href="${escapeHtml(unsub)}" style="color:${BRAND_LINK}">Stop all alert emails</a></p>
</div>`;
  return { subject, text, html };
}
async function runCouponAlerts(opts) {
  const s = getStore();
  const out = { searched: 0, recipients: 0, sent: 0, failed: 0, sample: null };
  if (!s) return out;
  const sender = opts.sender || sendEmail;
  const max = opts.maxSearches ?? intEnv("COUPON_ALERTS_MAX", 20);
  const found = /* @__PURE__ */ new Map();
  for (const email of await s.smembers(INDEX_KEY)) {
    const list = await listAlerts(email);
    const items = [];
    for (const a of list) {
      let coupons = found.get(a.id);
      if (!coupons) {
        if (out.searched >= max) continue;
        out.searched++;
        coupons = await opts.finder(a.productName, a.brand).catch(() => []);
        found.set(a.id, coupons);
      }
      const fresh = newCoupons(a, coupons);
      if (fresh.length) items.push({ alert: a, coupons: fresh });
    }
    if (!items.length) continue;
    out.recipients++;
    const mail = buildCouponsEmail(email, items, opts.origin);
    if (!out.sample) out.sample = { subject: mail.subject, text: mail.text.replace(email, "you@example.com") };
    if (!opts.send) continue;
    try {
      await sender({ to: email, ...mail });
      out.sent++;
      for (const i of items) {
        const seen = [...i.alert.couponsSeen || [], ...i.coupons.map(couponKey)].slice(-MAX_SEEN);
        await s.hset(alertsKey(email), i.alert.id, { ...i.alert, couponsSeen: seen });
      }
    } catch (err) {
      out.failed++;
      console.warn("Coupon alert send failed:", err?.message || err);
    }
  }
  return out;
}
function requireUser(req, res) {
  if (!accountsEnabled() || !getStore()) {
    res.status(503).json({ success: false, error: "Accounts aren't available yet." });
    return null;
  }
  const email = readSessionEmail(req);
  if (!email) {
    res.status(401).json({ success: false, code: "SIGN_IN_REQUIRED", error: "Sign in to use this." });
    return null;
  }
  return email;
}
var MAX_ITEMS = 150;
var MAX_ITEMS_BYTES = 9e5;
function sanitizeItems(raw) {
  if (!Array.isArray(raw)) return null;
  const items = raw.filter((it) => it && typeof it === "object" && typeof it.id === "string" && it.scanResult && typeof it.scanResult.productName === "string").map((it) => {
    const { thumbnailUrl, ...rest } = it;
    return typeof thumbnailUrl === "string" && /^https:\/\//.test(thumbnailUrl) && thumbnailUrl.length < 500 ? { ...rest, thumbnailUrl } : rest;
  }).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)).slice(0, MAX_ITEMS);
  while (items.length > 1 && JSON.stringify(items).length > MAX_ITEMS_BYTES) items.pop();
  return items;
}
function registerAlertRoutes(app2, estimate, findCoupons) {
  app2.get(["/api/items", "/api/items/"], async (req, res) => {
    const email = requireUser(req, res);
    if (!email) return;
    try {
      const items = await getStore().get(`items:${email}`) || [];
      res.json({ success: true, items });
    } catch (err) {
      console.warn("Items read error:", err?.message || err);
      res.status(500).json({ success: false, error: "Couldn't load your saved items." });
    }
  });
  app2.put(["/api/items", "/api/items/"], async (req, res) => {
    const email = requireUser(req, res);
    if (!email) return;
    const items = sanitizeItems(req.body?.items);
    if (!items) return res.status(400).json({ success: false, error: "Invalid items." });
    try {
      await getStore().set(`items:${email}`, items);
      res.json({ success: true, count: items.length });
    } catch (err) {
      console.warn("Items write error:", err?.message || err);
      res.status(500).json({ success: false, error: "Couldn't save your items." });
    }
  });
  app2.get(["/api/alerts", "/api/alerts/"], async (req, res) => {
    const email = requireUser(req, res);
    if (!email) return;
    try {
      res.json({ success: true, alerts: await listAlerts(email) });
    } catch (err) {
      console.warn("Alerts read error:", err?.message || err);
      res.status(500).json({ success: false, error: "Couldn't load your alerts." });
    }
  });
  app2.put(["/api/alerts", "/api/alerts/"], async (req, res) => {
    const email = requireUser(req, res);
    if (!email) return;
    const productName = clean2(String(req.body?.productName ?? "")).slice(0, 200);
    const brand = clean2(String(req.body?.brand ?? "")).slice(0, 100);
    const targetPrice = Number(req.body?.targetPrice);
    if (!productName) return res.status(400).json({ success: false, error: "Missing product name." });
    if (!Number.isFinite(targetPrice) || targetPrice <= 0 || targetPrice > 1e5) {
      return res.status(400).json({ success: false, error: "Enter a target price above $0." });
    }
    try {
      const s = getStore();
      const id = alertId(productName);
      const existing = await listAlerts(email);
      if (!existing.some((a) => a.id === id)) {
        const pro = isUnlimitedEmail(email) || proRecordActive(await s.get(`pro:${email}`));
        const cap = maxAlertsFor(pro);
        if (existing.length >= cap) {
          return res.status(403).json({
            success: false,
            code: "ALERT_LIMIT",
            error: pro ? `You can have up to ${cap} price alerts.` : `Free accounts can have up to ${cap} price alerts. Upgrade to Pro for more.`
          });
        }
      }
      const prev = existing.find((a) => a.id === id);
      const alert = {
        id,
        productName,
        brand: brand || void 0,
        targetPrice: Number(targetPrice.toFixed(2)),
        createdAt: prev?.createdAt || Date.now(),
        lastPrice: prev?.lastPrice,
        lastChecked: prev?.lastChecked,
        // changing the target re-arms the alert
        notified: prev && prev.targetPrice === Number(targetPrice.toFixed(2)) ? prev.notified : false,
        notifiedAt: prev?.notifiedAt,
        baseline: prev?.baseline
      };
      await s.hset(alertsKey(email), id, alert);
      await s.sadd(INDEX_KEY, email);
      res.json({ success: true, alert });
    } catch (err) {
      console.warn("Alert save error:", err?.message || err);
      res.status(500).json({ success: false, error: "Couldn't save the alert." });
    }
  });
  app2.post(["/api/alerts/remove", "/api/alerts/remove/"], async (req, res) => {
    const email = requireUser(req, res);
    if (!email) return;
    const productName = clean2(String(req.body?.productName ?? ""));
    if (!productName) return res.status(400).json({ success: false, error: "Missing product name." });
    try {
      await removeAlert(email, alertId(productName));
      res.json({ success: true });
    } catch (err) {
      console.warn("Alert remove error:", err?.message || err);
      res.status(500).json({ success: false, error: "Couldn't remove the alert." });
    }
  });
  app2.get(["/api/alerts/unsubscribe", "/api/alerts/unsubscribe/"], (req, res) => {
    const token = String(req.query.t || "");
    res.type("html");
    if (!readUnsubToken(token)) {
      return res.status(400).send(page("That link isn't valid", "This stop-alert link is invalid or expired. You can remove alerts inside SwiftScan."));
    }
    return res.send(page(readUnsubToken(token).id === ALL_ALERTS ? "Stop all price alert emails?" : "Stop this price alert?", "", `<form method="POST" action="/api/alerts/unsubscribe"><input type="hidden" name="t" value="${escapeHtml(token)}"><button style="padding:10px 16px;border-radius:10px;border:0;background:${BRAND_BUTTON};color:#fff;font-weight:700">Stop alert</button></form>`));
  });
  app2.post(["/api/alerts/unsubscribe", "/api/alerts/unsubscribe/"], async (req, res) => {
    const t = readUnsubToken(String(req.body?.t || req.query.t || ""));
    res.type("html");
    if (!t || !normalizeEmail(t.email)) {
      return res.status(400).send(page("That link isn't valid", "This stop-alert link is invalid or expired. You can remove alerts inside SwiftScan."));
    }
    try {
      if (t.id === ALL_ALERTS) {
        for (const a of await listAlerts(t.email)) await removeAlert(t.email, a.id);
        return res.send(page("Alerts stopped", "You won't get price alert or deal digest emails from SwiftScan anymore."));
      }
      await removeAlert(t.email, t.id);
      return res.send(page("Alert stopped", "You won't get emails for that price alert anymore."));
    } catch {
      return res.status(500).send(page("Something went wrong", "Please try again, or remove the alert inside SwiftScan."));
    }
  });
  app2.get(["/api/cron/coupon-alerts", "/api/cron/coupon-alerts/"], async (req, res) => {
    const cronSecret = clean2(process.env.CRON_SECRET);
    if (!cronSecret) return res.status(503).json({ success: false, error: "CRON_SECRET is not configured." });
    if (!safeEqual(String(req.headers.authorization || ""), `Bearer ${cronSecret}`)) return res.status(401).json({ success: false, error: "Unauthorized." });
    if (!getStore()) return res.status(503).json({ success: false, error: "Database not configured." });
    if (!findCoupons) return res.status(503).json({ success: false, error: "Coupon search is not available." });
    const wantSend = req.query.send === "1";
    const enabled = clean2(process.env.COUPON_ALERTS_ENABLED) === "1";
    try {
      const result = await runCouponAlerts({ origin: appOrigin(req), send: wantSend && enabled, finder: findCoupons });
      res.json({ success: true, dryRun: !(wantSend && enabled), sendBlocked: wantSend && !enabled ? "Set COUPON_ALERTS_ENABLED=1 to allow sending." : void 0, ...result });
    } catch (err) {
      console.warn("Coupon alerts error:", err?.message || err);
      res.status(500).json({ success: false, error: "Coupon alerts failed." });
    }
  });
  app2.get(["/api/cron/weekly-drops", "/api/cron/weekly-drops/"], async (req, res) => {
    const cronSecret = clean2(process.env.CRON_SECRET);
    if (!cronSecret) return res.status(503).json({ success: false, error: "CRON_SECRET is not configured." });
    if (!safeEqual(String(req.headers.authorization || ""), `Bearer ${cronSecret}`)) return res.status(401).json({ success: false, error: "Unauthorized." });
    if (!getStore()) return res.status(503).json({ success: false, error: "Database not configured." });
    const wantSend = req.query.send === "1";
    const enabled = clean2(process.env.WEEKLY_DROPS_ENABLED) === "1";
    try {
      const result = await runWeeklyDrops({ origin: appOrigin(req), send: wantSend && enabled });
      res.json({ success: true, dryRun: !(wantSend && enabled), sendBlocked: wantSend && !enabled ? "Set WEEKLY_DROPS_ENABLED=1 to allow sending." : void 0, ...result });
    } catch (err) {
      console.warn("Weekly drops error:", err?.message || err);
      res.status(500).json({ success: false, error: "Weekly drops failed." });
    }
  });
  app2.get(["/api/cron/bf-digest", "/api/cron/bf-digest/"], async (req, res) => {
    const cronSecret = clean2(process.env.CRON_SECRET);
    if (!cronSecret) return res.status(503).json({ success: false, error: "CRON_SECRET is not configured." });
    if (!safeEqual(String(req.headers.authorization || ""), `Bearer ${cronSecret}`)) return res.status(401).json({ success: false, error: "Unauthorized." });
    if (!getStore()) return res.status(503).json({ success: false, error: "Database not configured." });
    const kind = req.query.kind === "cybermonday" ? "cybermonday" : "blackfriday";
    const wantSend = req.query.send === "1";
    const enabled = clean2(process.env.BF_DIGEST_ENABLED) === "1";
    try {
      const result = await runDigest({ origin: appOrigin(req), kind, send: wantSend && enabled });
      res.json({ success: true, kind, dryRun: !(wantSend && enabled), sendBlocked: wantSend && !enabled ? "Set BF_DIGEST_ENABLED=1 to allow sending." : void 0, ...result });
    } catch (err) {
      console.warn("Digest error:", err?.message || err);
      res.status(500).json({ success: false, error: "Digest failed." });
    }
  });
  app2.get(["/api/cron/check-alerts", "/api/cron/check-alerts/"], async (req, res) => {
    const cronSecret = clean2(process.env.CRON_SECRET);
    if (!cronSecret) return res.status(503).json({ success: false, error: "CRON_SECRET is not configured." });
    const header = String(req.headers.authorization || "");
    if (!safeEqual(header, `Bearer ${cronSecret}`)) return res.status(401).json({ success: false, error: "Unauthorized." });
    if (!getStore()) return res.status(503).json({ success: false, error: "Database not configured." });
    try {
      const summary = await runAlertCheck({ estimate, origin: appOrigin(req) });
      console.log("Alert check:", JSON.stringify(summary));
      res.json({ success: true, ...summary });
    } catch (err) {
      console.warn("Alert cron error:", err?.message || err);
      res.status(500).json({ success: false, error: "Alert check failed." });
    }
  });
}
function page(title, body, extraHtml = "") {
  return `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} - SwiftScan</title><body style="font-family:system-ui,sans-serif;max-width:440px;margin:15vh auto;padding:0 20px"><h2>${escapeHtml(title)}</h2>${body ? `<p>${escapeHtml(body)}</p>` : ""}${extraHtml}<p><a href="/" style="color:${BRAND_LINK}">Back to SwiftScan</a></p></body>`;
}

// server/coupons.ts
var KINDS = ["code", "deal", "store_coupon", "manufacturer", "rebate"];
var MAX_COUPONS = 8;
function couponCacheKey(productName, brand) {
  return `${productName} | ${brand || ""}`.trim().toLowerCase().replace(/\s+/g, " ");
}
function buildCouponPrompt(productName, brand, category) {
  const today2 = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  return `Today is ${today2}. Search the web for coupons and deals a US shopper can use RIGHT NOW to buy this product:
- Product: ${productName}
- Brand: ${brand || "unknown"}
- Category: ${category || "unknown"}

You MUST use Google Search before answering. Run 2 or 3 quick searches, for example "${productName} coupon" and "${brand || productName} promo code".

Look for: promo codes, store coupons (Amazon clip coupons, Target Circle, Walmart, Best Buy, etc.), manufacturer coupons, mail-in or instant rebates, and current sales on this product or its brand.
Rules:
- Only include a deal you actually found on a web page in your search results, and give that page's exact URL.
- Skip anything expired, anything for a different product, and generic "sign up for emails" offers.
- If you find nothing current, return an empty list. Never invent a code.

Reply with ONLY this JSON, no other text:
{"coupons":[{"store":"retailer or brand","title":"short description, e.g. $20 off or 15% off","kind":"code|deal|store_coupon|manufacturer|rebate","code":"promo code if one is needed, else omit","expires":"YYYY-MM-DD if stated, else omit","sourceUrl":"https://... page where you found it"}]}`;
}
function domainOf(url) {
  if (typeof url !== "string") return null;
  try {
    const u = new URL(url.trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return u.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}
var isGoogleRedirect = (d) => !!d && d.endsWith("vertexaisearch.cloud.google.com");
function groundedSources(response) {
  const domains = /* @__PURE__ */ new Set();
  const redirects = /* @__PURE__ */ new Map();
  const chunks = response?.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return { domains, redirects };
  for (const c of chunks) {
    const title = typeof c?.web?.title === "string" ? c.web.title.trim().toLowerCase().replace(/^www\./, "") : "";
    const uri = typeof c?.web?.uri === "string" ? c.web.uri.trim() : "";
    const d = domainOf(uri);
    const site = title && title.includes(".") && !title.includes(" ") ? title : !isGoogleRedirect(d) ? d : null;
    if (!site) continue;
    domains.add(site);
    if (isGoogleRedirect(d)) redirects.set(uri, site);
  }
  return { domains, redirects };
}
function sameSite(domain, allowed) {
  for (const a of allowed) {
    if (domain === a || domain.endsWith("." + a) || a.endsWith("." + domain)) return true;
  }
  return false;
}
function cleanCoupons(raw, allowed, now = /* @__PURE__ */ new Date(), redirects = /* @__PURE__ */ new Map()) {
  const list = Array.isArray(raw?.coupons) ? raw.coupons : Array.isArray(raw) ? raw : [];
  const today2 = now.toISOString().slice(0, 10);
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const c of list) {
    if (!c || typeof c !== "object") continue;
    const url = typeof c.sourceUrl === "string" ? c.sourceUrl.trim() : "";
    const rawDomain = domainOf(url);
    const sourceDomain = isGoogleRedirect(rawDomain) ? redirects.get(url) ?? null : rawDomain;
    if (!sourceDomain) continue;
    if (allowed.size > 0 && !sameSite(sourceDomain, allowed)) continue;
    const title = String(c.title || "").trim().slice(0, 140);
    const store = String(c.store || sourceDomain).trim().slice(0, 60);
    if (title.length < 3) continue;
    const kind = KINDS.includes(c.kind) ? c.kind : "deal";
    const code = typeof c.code === "string" && /^[A-Za-z0-9_-]{3,30}$/.test(c.code.trim()) ? c.code.trim().toUpperCase() : void 0;
    const expires = typeof c.expires === "string" && /^\d{4}-\d{2}-\d{2}$/.test(c.expires.trim()) ? c.expires.trim() : void 0;
    if (expires && expires < today2) continue;
    const key = `${store.toLowerCase()}|${(code || title).toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ store, title, kind: code ? "code" : kind, code, expires, sourceUrl: url, sourceDomain });
    if (out.length >= MAX_COUPONS) break;
  }
  return out;
}
function fallbackCouponLinks(productName, brand) {
  const q = (s) => `https://www.google.com/search?q=${encodeURIComponent(s)}`;
  const b = brand && !/^unknown/i.test(brand) ? brand.trim() : "";
  const links = [{ label: `Coupons for ${productName}`.slice(0, 80), url: q(`${productName} coupon promo code`) }];
  if (b) links.push({ label: `${b} promo codes`, url: q(`${b} promo code`) });
  links.push({ label: "Rebates", url: q(`${productName} rebate`) });
  return links;
}
var DEAL_STORES = [
  "Amazon",
  "Walmart",
  "Target",
  "Best Buy",
  "Home Depot",
  "Lowe's",
  "Costco",
  "Kohl's",
  "Nike",
  "Apple"
];
function dealStore(raw) {
  if (typeof raw !== "string") return null;
  const q = raw.trim().toLowerCase();
  return DEAL_STORES.find((s) => s.toLowerCase() === q) ?? null;
}
function buildStoreDealsPrompt(store) {
  const today2 = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  return `Today is ${today2}. Search the web for the best coupons, promo codes and sitewide sales a US shopper can use RIGHT NOW at ${store}.

You MUST use Google Search before answering. Run 2 or 3 quick searches, for example "${store} promo code" and "${store} coupons this week".

Rules:
- Only include a deal you actually found on a web page in your search results, and give that page's exact URL.
- Skip anything expired and generic "sign up for emails" offers.
- If you find nothing current, return an empty list. Never invent a code.

Reply with ONLY this JSON, no other text:
{"coupons":[{"store":"${store}","title":"short description, e.g. 20% off sitewide","kind":"code|deal|store_coupon|manufacturer|rebate","code":"promo code if one is needed, else omit","expires":"YYYY-MM-DD if stated, else omit","sourceUrl":"https://... page where you found it"}]}`;
}

// server/ratings.ts
function ratingCacheKey(productName, brand) {
  return `${productName} | ${brand || ""}`.trim().toLowerCase().replace(/\s+/g, " ");
}
function buildRatingPrompt(productName, brand) {
  return `Search the web for the real customer star rating of this exact product:
- Product: ${productName}
- Brand: ${brand || "unknown"}

You MUST use Google Search before answering. Look at a major retailer or review page (Amazon, Best Buy, Walmart, Target, Home Depot, etc.) for this exact product.
Rules:
- Only report a rating you actually read on a web page in your search results, and give that page's exact URL.
- The rating must be for this product, not a different model or a similar item.
- If you cannot find a real rating, return null. Never estimate or invent a rating or review count.

Reply with ONLY this JSON, no other text:
{"rating":4.6,"reviewCount":12430,"source":"site name","sourceUrl":"https://... page where you read it"}
or {"rating":null}`;
}
function sameSite2(domain, allowed) {
  for (const a of allowed) if (domain === a || domain.endsWith("." + a) || a.endsWith("." + domain)) return true;
  return false;
}
function cleanRating(raw, allowed, redirects = /* @__PURE__ */ new Map()) {
  if (!raw || typeof raw !== "object") return null;
  const rating = typeof raw.rating === "number" ? raw.rating : Number.NaN;
  if (!Number.isFinite(rating) || rating < 1 || rating > 5) return null;
  const url = typeof raw.sourceUrl === "string" ? raw.sourceUrl.trim() : "";
  const rawDomain = domainOf(url);
  const isRedirect = !!rawDomain && rawDomain.endsWith("vertexaisearch.cloud.google.com");
  const domain = isRedirect ? redirects.get(url) ?? null : rawDomain;
  if (!domain || allowed.size === 0 || !sameSite2(domain, allowed)) return null;
  const count = typeof raw.reviewCount === "number" && Number.isInteger(raw.reviewCount) && raw.reviewCount > 0 ? raw.reviewCount : void 0;
  const source = String(raw.source || domain).trim().slice(0, 40) || domain;
  return { rating: Math.round(rating * 10) / 10, reviewCount: count, source, sourceUrl: url };
}

// src/utils/prices.ts
var MAX_PRICE = 1e5;
function readPrice(value) {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(n) || n <= 0 || n > MAX_PRICE) return null;
  return Math.round(n * 100) / 100;
}
function orderPriceTiers(msrp, good, great) {
  const slots = [];
  if (msrp != null) slots.push("msrp");
  if (good != null) slots.push("goodPrice");
  if (great != null) slots.push("greatDealPrice");
  const values = [msrp, good, great].filter((n) => n != null).sort((a, b) => b - a);
  const out = { msrp: null, goodPrice: null, greatDealPrice: null };
  slots.forEach((key, i) => {
    out[key] = values[i];
  });
  return out;
}

// server/normalizeScan.ts
var RATINGS = ["STEAL", "GOOD_DEAL", "FAIR", "OVERPRICED"];
function retailerSearchLinks(name) {
  const q = encodeURIComponent(name);
  return [
    { retailer: "Amazon", inStock: true, url: `https://www.amazon.com/s?k=${q}` },
    { retailer: "Walmart", inStock: true, url: `https://www.walmart.com/search?q=${q}` },
    { retailer: "Target", inStock: true, url: `https://www.target.com/s?searchTerm=${q}` }
  ];
}
function cleanComparison(raw, name) {
  const rows = Array.isArray(raw) ? raw : [];
  const cleaned = rows.map((p) => {
    const retailer = String(p?.retailer || "").trim();
    if (!retailer) return null;
    const price = readPrice(p?.price);
    return {
      retailer,
      ...price != null ? { price } : {},
      inStock: p?.inStock !== false,
      ...p?.dealTag ? { dealTag: String(p.dealTag) } : {},
      url: p?.url ? String(p.url) : `https://www.google.com/search?q=${encodeURIComponent(name + " " + retailer)}`
    };
  }).filter(Boolean);
  return cleaned.length > 0 ? cleaned : retailerSearchLinks(name);
}
function cleanHistory(raw) {
  if (!raw || typeof raw !== "object") return void 0;
  const row = raw;
  const lowestEver = readPrice(row.lowestEver);
  const averagePrice = readPrice(row.averagePrice);
  const highestPrice = readPrice(row.highestPrice);
  if (lowestEver == null && averagePrice == null && highestPrice == null) return void 0;
  const known = [lowestEver, averagePrice, highestPrice].filter((n) => n != null).sort((a, b) => a - b);
  const range = {};
  if (lowestEver != null) range.lowestEver = known[0];
  if (highestPrice != null) range.highestPrice = known[known.length - 1];
  if (averagePrice != null) range.averagePrice = averagePrice;
  if (range.lowestEver != null && range.highestPrice != null && range.averagePrice != null) {
    range.averagePrice = Math.min(range.highestPrice, Math.max(range.lowestEver, range.averagePrice));
  }
  return range;
}
function normalizeProductScanResult(raw, fallbackQuery, identification, groundTruth) {
  if (!raw || typeof raw !== "object") {
    throw new Error("AI response was not a product object");
  }
  const name = String(groundTruth?.name || raw.productName || raw.name || fallbackQuery || "Scanned Product").trim();
  const brand = String(groundTruth?.brand || raw.brand || "Unknown brand").trim();
  const category = String(groundTruth?.category || raw.category || "General Retail").trim();
  const tiers = orderPriceTiers(readPrice(raw.msrp), readPrice(raw.goodPrice), readPrice(raw.greatDealPrice));
  const priceRating = RATINGS.includes(raw.priceRating) ? raw.priceRating : void 0;
  const pros = Array.isArray(raw.pros) ? raw.pros.map((p) => String(p)).filter(Boolean) : [];
  const cons = Array.isArray(raw.cons) ? raw.cons.map((c) => String(c)).filter(Boolean) : [];
  const keySpecs = Array.isArray(raw.keySpecs) && raw.keySpecs.length > 0 ? raw.keySpecs.map((s) => ({ label: String(s.label || "Specification"), value: String(s.value || "Standard") })) : [
    { label: "Category", value: category },
    { label: "Brand", value: brand }
  ];
  let confidence;
  if (identification.method === "photo") {
    const c = typeof raw.confidence === "number" && !isNaN(raw.confidence) ? raw.confidence : 0.5;
    confidence = Math.min(0.7, Math.max(0.1, c > 1 ? c / 100 : c));
  }
  const finalIdentification = { ...identification };
  if (groundTruth?.imageUrl) finalIdentification.imageUrl = groundTruth.imageUrl;
  const history = cleanHistory(raw.historicalPriceRange);
  return {
    productName: name,
    brand,
    category,
    ...confidence != null ? { confidence } : {},
    identification: finalIdentification,
    pricesAreEstimates: true,
    summary: String(raw.summary || `${name} (${brand}) in ${category}.`),
    geminiDescription: String(raw.geminiDescription || raw.summary || `${name} (${brand}).`),
    ...tiers.msrp != null ? { msrp: tiers.msrp } : {},
    ...tiers.goodPrice != null ? { goodPrice: tiers.goodPrice } : {},
    ...tiers.greatDealPrice != null ? { greatDealPrice: tiers.greatDealPrice } : {},
    ...priceRating ? { priceRating } : {},
    priceAdvice: String(raw.priceAdvice || "Prices are shown only when we have an estimate. Check the retailer links for current prices."),
    pros,
    cons,
    keySpecs,
    topReviews: [],
    priceComparison: cleanComparison(raw.priceComparison, name),
    ...history ? { historicalPriceRange: history } : {},
    verdict: String(raw.verdict || "Verify the product and the current price at the retailer before buying.")
  };
}

// server/ai.ts
var DEFAULT_ANTHROPIC_MODEL = "claude-haiku-5-5";
var ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";
var ANTHROPIC_VERSION = "2023-06-01";
var CLAUDE_RESERVE_MS = 15e3;
var MIN_GEMINI_BEFORE_RESERVE_MS = 8e3;
var GeminiNotConfiguredError = class extends Error {
  constructor() {
    super("GEMINI_API_KEY environment variable is not configured");
    this.name = "GeminiNotConfiguredError";
  }
};
function anthropicApiKey() {
  const v = process.env.ANTHROPIC_API_KEY?.trim();
  return v || void 0;
}
function anthropicModel() {
  return process.env.ANTHROPIC_MODEL?.trim() || DEFAULT_ANTHROPIC_MODEL;
}
function redactSecrets(text) {
  return text.replace(/sk-ant-[A-Za-z0-9_\-]+/g, "[redacted]").replace(/AIza[0-9A-Za-z_\-]{10,}/g, "[redacted]").replace(/([?&]key=)[^&\s]+/gi, "$1[redacted]");
}
function geminiDeadline(outerDeadlineMs, now, claudeConfigured, reserveMs = CLAUDE_RESERVE_MS) {
  if (!claudeConfigured) return outerDeadlineMs;
  const left = outerDeadlineMs - now;
  if (left <= reserveMs + MIN_GEMINI_BEFORE_RESERVE_MS) return outerDeadlineMs;
  return outerDeadlineMs - reserveMs;
}
var providerHooks = null;
function aiProviderHooks() {
  return providerHooks;
}
var ANTHROPIC_IMAGE_TYPES = /* @__PURE__ */ new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
function anthropicImageType(mime) {
  const m = String(mime || "image/jpeg").toLowerCase().split(";")[0].trim();
  if (m === "image/jpg" || m === "image/pjpeg" || m === "image/x-jpeg") return "image/jpeg";
  if (ANTHROPIC_IMAGE_TYPES.has(m)) return m;
  throw new Error(`Unsupported image type for Claude fallback: ${m || "unknown"}`);
}
function toAnthropicUserContent(contents) {
  if (typeof contents === "string") return [{ type: "text", text: contents }];
  const parts = Array.isArray(contents) ? contents : contents && typeof contents === "object" && Array.isArray(contents.parts) ? contents.parts : null;
  if (!parts) {
    const text = contents && typeof contents === "object" && typeof contents.text === "string" ? contents.text : "";
    if (text) return [{ type: "text", text }];
    throw new Error("No content to send to Claude");
  }
  const blocks = [];
  for (const part of parts) {
    const data = part?.inlineData?.data;
    if (typeof data === "string" && data.length > 0) {
      blocks.push({
        type: "image",
        source: { type: "base64", media_type: anthropicImageType(part.inlineData.mimeType), data }
      });
    } else if (typeof part?.text === "string" && part.text) {
      blocks.push({ type: "text", text: part.text });
    }
  }
  if (!blocks.length) throw new Error("No content to send to Claude");
  return blocks;
}
function errText(err) {
  if (err instanceof Error) return err.message || err.name;
  return String(err ?? "unknown error");
}
async function runAiFallback(opts) {
  const log = opts.log ?? ((line) => console.log(line));
  let lastErr;
  for (const attempt of opts.geminiAttempts) {
    try {
      const text2 = await attempt();
      if (!text2 || !String(text2).trim()) throw new Error("Empty AI response text");
      opts.accept?.(text2);
      log(`AI provider=gemini purpose=${opts.purpose}`);
      return { text: text2, provider: "gemini" };
    } catch (err) {
      if (err instanceof GeminiNotConfiguredError) throw err;
      lastErr = err;
      if (!/search grounding off/i.test(errText(err))) {
        log(`Gemini attempt failed purpose=${opts.purpose}: ${redactSecrets(errText(err)).slice(0, 300)}`);
      }
    }
  }
  if (!opts.anthropicKey?.trim()) {
    if (lastErr instanceof Error) throw lastErr;
    throw new Error(lastErr ? redactSecrets(errText(lastErr)) : "All Gemini models failed");
  }
  log(`Gemini failed, trying Claude fallback purpose=${opts.purpose}: ${redactSecrets(errText(lastErr)).slice(0, 300)}`);
  let text = "";
  try {
    text = await opts.claude();
  } catch (err) {
    log(`AI provider=anthropic failed purpose=${opts.purpose}: ${redactSecrets(errText(err)).slice(0, 300)}`);
    throw err instanceof Error ? err : new Error(redactSecrets(errText(err)));
  }
  if (!text || !String(text).trim()) {
    const empty = new Error("Empty AI response text");
    log(`AI provider=anthropic failed purpose=${opts.purpose}: ${empty.message}`);
    throw empty;
  }
  try {
    opts.accept?.(text);
  } catch (err) {
    log(`AI provider=anthropic unparseable purpose=${opts.purpose}: ${redactSecrets(errText(err)).slice(0, 300)}`);
    throw err instanceof Error ? err : new Error(redactSecrets(errText(err)));
  }
  log(`AI provider=anthropic model=${anthropicModel()} purpose=${opts.purpose}`);
  return { text, provider: "anthropic" };
}
function anthropicText(body) {
  const blocks = Array.isArray(body?.content) ? body.content : [];
  return blocks.filter((b) => b && b.type === "text" && typeof b.text === "string").map((b) => b.text).join("\n").trim();
}
function finiteToken(value) {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}
async function postAnthropic(body, key, signal, fetchImpl) {
  const res = await fetchImpl(ANTHROPIC_API_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": key,
      "anthropic-version": ANTHROPIC_VERSION
    },
    body: JSON.stringify(body),
    signal
  });
  const raw = await res.text();
  if (!res.ok) {
    const err = new Error(redactSecrets(`Anthropic HTTP ${res.status}: ${raw.slice(0, 300)}`));
    err.status = res.status;
    err.thinkingRejected = res.status === 400 && /thinking/i.test(raw);
    throw err;
  }
  let json;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new Error("Anthropic returned unparseable JSON");
  }
  const text = anthropicText(json);
  if (!text) throw new Error("Empty AI response text");
  return {
    text,
    inputTokens: finiteToken(json?.usage?.input_tokens),
    outputTokens: finiteToken(json?.usage?.output_tokens)
  };
}
async function callAnthropicDetailed(contents, signal, fetchImpl) {
  if (!fetchImpl && providerHooks?.anthropic) {
    const value = await providerHooks.anthropic(contents, signal);
    if (typeof value === "string") return { text: value, inputTokens: null, outputTokens: null };
    const text = String(value?.text || "");
    if (!text.trim()) throw new Error("Empty AI response text");
    return { text, inputTokens: finiteToken(value?.inputTokens), outputTokens: finiteToken(value?.outputTokens) };
  }
  const key = anthropicApiKey();
  if (!key) throw new Error("ANTHROPIC_API_KEY is not configured");
  const content = toAnthropicUserContent(contents);
  const base = {
    model: anthropicModel(),
    max_tokens: 4096,
    output_config: { effort: "medium" },
    messages: [{ role: "user", content }]
  };
  const fetchFn = fetchImpl ?? globalThis.fetch;
  try {
    return await postAnthropic({ ...base, thinking: { type: "disabled" } }, key, signal, fetchFn);
  } catch (err) {
    if (err?.thinkingRejected && !signal?.aborted) {
      return postAnthropic(base, key, signal, fetchFn);
    }
    throw err;
  }
}
async function callAnthropic(contents, signal, fetchImpl) {
  return (await callAnthropicDetailed(contents, signal, fetchImpl)).text;
}
function extractAndParseJSON(text) {
  if (!text) throw new Error("Empty AI response text");
  try {
    return JSON.parse(text);
  } catch {
    const codeBlockMatch = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
    if (codeBlockMatch && codeBlockMatch[1]) {
      return JSON.parse(codeBlockMatch[1].trim());
    }
    const braceMatch = text.match(/\{[\s\S]*\}/);
    if (braceMatch) {
      return JSON.parse(braceMatch[0].trim());
    }
    throw new Error("Could not parse JSON from model response: " + text.slice(0, 100));
  }
}

// server/compare.ts
import crypto4 from "crypto";
var COMPARE_LIMIT_PER_HOUR = 30;
var HOUR_MS = 36e5;
var PRICE_CHANGE_MS = Date.UTC(2027, 0, 1);
var CLAUDE_LONG_PROMPT_TOKENS = 1e5;
function adminCompareToken() {
  const v = process.env.ADMIN_COMPARE_TOKEN?.trim();
  return v || void 0;
}
function bearerMatches(authorization, expected) {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(authorization || "");
  const provided = match ? match[1] : "";
  const a = crypto4.createHash("sha256").update(provided, "utf8").digest();
  const b = crypto4.createHash("sha256").update(expected, "utf8").digest();
  return crypto4.timingSafeEqual(a, b);
}
var compareHits = [];
function takeCompareSlot(now = Date.now()) {
  const cutoff = now - HOUR_MS;
  while (compareHits.length && compareHits[0] <= cutoff) compareHits.shift();
  if (compareHits.length >= COMPARE_LIMIT_PER_HOUR) return false;
  compareHits.push(now);
  return true;
}
function finite(value) {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}
function usageFromGeminiResponse(response) {
  const u = response?.usageMetadata || response?.usage_metadata;
  if (!u || typeof u !== "object") return { inputTokens: null, outputTokens: null };
  const input = finite(u.promptTokenCount ?? u.prompt_token_count);
  const candidates = finite(u.candidatesTokenCount ?? u.candidates_token_count);
  const thoughts = finite(u.thoughtsTokenCount ?? u.thoughts_token_count);
  const output = candidates == null && thoughts == null ? null : (candidates || 0) + (thoughts || 0);
  return { inputTokens: input, outputTokens: output };
}
function pricePerMillion(provider, model, inputTokens, now = /* @__PURE__ */ new Date()) {
  if (provider === "anthropic") {
    const long = inputTokens > CLAUDE_LONG_PROMPT_TOKENS;
    if (model === "claude-haiku-5-5" || model.startsWith("claude-haiku-5")) {
      return long ? { input: 0.5, output: 2.5 } : { input: 0.1, output: 0.5 };
    }
    return null;
  }
  const intro = now.getTime() < PRICE_CHANGE_MS;
  if (model === "gemini-3.8-flash" || model === "gemini-3.6-flash") {
    return intro ? { input: 0.75, output: 3.75 } : { input: 1.5, output: 7.5 };
  }
  if (model === "gemini-3.5-flash-lite") return { input: 0.3, output: 2.5 };
  if (model === "gemini-3.1-flash-lite") return { input: 0.25, output: 1.5 };
  return null;
}
function estimatedCostUsd(provider, model, inputTokens, outputTokens, now = /* @__PURE__ */ new Date()) {
  if (inputTokens == null || outputTokens == null) return null;
  const price = pricePerMillion(provider, model, inputTokens, now);
  if (!price) return null;
  const cost = (inputTokens * price.input + outputTokens * price.output) / 1e6;
  return Number(cost.toFixed(8));
}
function compareFailure(model, latencyMs, error) {
  return {
    ok: false,
    model,
    latencyMs,
    inputTokens: null,
    outputTokens: null,
    estimatedCostUsd: null,
    result: null,
    error
  };
}

// server.ts
dotenv.config();
var app = express();
var PORT = Number(process.env.PORT) || 3e3;
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS, PATCH");
  res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept, Authorization");
  res.header("Access-Control-Max-Age", "86400");
  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }
  next();
});
app.use(express.json({
  limit: "50mb",
  // Stripe webhook signature verification needs the exact raw bytes.
  verify: (req, _res, buf) => {
    if (typeof req.originalUrl === "string" && req.originalUrl.startsWith("/api/stripe-webhook")) req.rawBody = buf;
  }
}));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));
var GEMINI_MODELS = [
  process.env.GEMINI_MODEL,
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite",
  // More free-tier models. Each has its own daily allowance, so they act as overflow;
  // an ID Google doesn't serve to this key just fails fast and is skipped.
  "gemini-3.6-flash",
  "gemini-3.1-flash-lite"
].filter((m, i, arr) => !!m && arr.indexOf(m) === i);
var lastGeminiError = "";
var AI_BUDGET_MS = 5e4;
var SCAN_CACHE_SECONDS = 3 * 86400;
var SEARCH_GROUNDING = process.env.GEMINI_SEARCH === "1";
var AI_PER_MODEL_MS = 25e3;
var AI_THINKING = /* @__PURE__ */ ((v) => v === "off" ? "" : v || "low")(String(process.env.AI_THINKING || "").trim().toLowerCase());
async function generateWithFallback(params, opts = {}) {
  return (await generateWithFallbackRaw(params, opts)).text;
}
async function generateWithFallbackRaw(params, opts = {}) {
  if (!aiProviderHooks()?.gemini) getGeminiClient();
  const deadline = opts.deadline ?? Date.now() + AI_BUDGET_MS;
  const perModelMs = opts.perModelMs ?? AI_PER_MODEL_MS;
  let lastErr = null;
  for (const model of GEMINI_MODELS) {
    const left = deadline - Date.now();
    if (left < 3e3) {
      lastErr = lastErr || new Error("AI request ran out of time");
      break;
    }
    try {
      const abortSignal = AbortSignal.timeout(Math.min(perModelMs, left));
      const baseConfig = { ...params.config || {}, abortSignal };
      const config = baseConfig.thinkingConfig || !AI_THINKING ? baseConfig : { ...baseConfig, thinkingConfig: { thinkingLevel: AI_THINKING } };
      let response;
      const hooks = aiProviderHooks();
      if (hooks?.gemini) {
        const wrapped = await hooks.gemini(model, params, abortSignal);
        response = wrapped?.response ?? wrapped;
        if (wrapped && typeof wrapped.text === "string") response = { ...response, text: wrapped.text };
      } else {
        const ai = getGeminiClient();
        try {
          response = await ai.models.generateContent({ model, ...params, config });
        } catch (err) {
          if (config !== baseConfig && /thinking/i.test(String(err?.message || err)) && !abortSignal.aborted) {
            response = await ai.models.generateContent({ model, ...params, config: baseConfig });
          } else throw err;
        }
      }
      const text = response?.text || "";
      if (text) {
        if (opts.accept) {
          try {
            opts.accept(text);
          } catch (parseErr) {
            lastErr = parseErr;
            const detail = redactSecrets(String(parseErr?.message || parseErr)).slice(0, 300);
            lastGeminiError = `${model}: ${detail}`;
            console.warn(`Gemini model ${model} returned unparseable text:`, detail);
            continue;
          }
        }
        if (opts.purpose) console.log(`AI provider=gemini purpose=${opts.purpose}`);
        return { text, response, model };
      }
      lastErr = new Error(`Model ${model} returned an empty response`);
    } catch (err) {
      if (err instanceof GeminiNotConfiguredError) throw err;
      lastErr = err;
      const detail = redactSecrets(String(err?.message || err)).slice(0, 300);
      lastGeminiError = `${model}: ${detail}`;
      console.warn(`Gemini model ${model} failed:`, detail);
    }
  }
  throw lastErr || new Error("All Gemini models failed");
}
function geminiBudgetDeadline(outerDeadlineMs) {
  return geminiDeadline(outerDeadlineMs, Date.now(), !!anthropicApiKey());
}
function claudeSignal() {
  return AbortSignal.timeout(CLAUDE_RESERVE_MS);
}
function acceptJsonArray(text, label) {
  const parsed = JSON.parse(text);
  if (!Array.isArray(parsed)) throw new Error(`${label} response was not a JSON array`);
}
var KEY_VAR_NAMES = ["GEMINI_API_KEY", "GoogleAIStudio", "GOOGLE_API_KEY"];
function resolveGeminiKey() {
  for (const name of KEY_VAR_NAMES) {
    const v = process.env[name];
    if (v) return { key: v, source: name };
  }
  return { key: void 0, source: void 0 };
}
function scrubSecrets(message) {
  return String(message || "").replace(/\b(?:GEMINI_API_KEY|GOOGLE_API_KEY|GoogleAIStudio|STRIPE_SECRET_KEY|STRIPE_WEBHOOK_SECRET|STRIPE_PRICE_ID|AUTH_SECRET|CRON_SECRET|RESEND_API_KEY)\b/g, "").replace(/\(\s*\)/g, "").replace(/\s{2,}/g, " ").trim();
}
function getGeminiClient() {
  const apiKey = resolveGeminiKey().key;
  if (!apiKey) {
    throw new GeminiNotConfiguredError();
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build"
      }
    }
  });
}
registerAuthRoutes(app);
registerAccountRoutes(app);
registerMonetizationRoutes(app);
app.get(["/api/health", "/api/health/"], (req, res) => {
  res.json({
    status: "ok",
    geminiConfigured: !!resolveGeminiKey().key,
    geminiKeySource: resolveGeminiKey().source,
    models: GEMINI_MODELS,
    lastGeminiError: lastGeminiError || void 0,
    timestamp: (/* @__PURE__ */ new Date()).toISOString()
  });
});
function isValidGtin(code) {
  if (!/^\d+$/.test(code) || ![8, 12, 13, 14].includes(code.length)) return false;
  const digits = code.split("").map(Number);
  const check = digits.pop();
  let sum = 0;
  for (let i = digits.length - 1, w = 3; i >= 0; i--, w = w === 3 ? 1 : 3) {
    sum += digits[i] * w;
  }
  return (10 - sum % 10) % 10 === check;
}
function isValidIsbn10(code) {
  if (!/^\d{9}[\dXx]$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const c = code[i];
    sum += (c === "X" || c === "x" ? 10 : Number(c)) * (10 - i);
  }
  return sum % 11 === 0;
}
function isbn10To13(code) {
  const body = "978" + code.slice(0, 9);
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(body[i]) * (i % 2 === 0 ? 1 : 3);
  return body + (10 - sum % 10) % 10;
}
function normalizeBarcode(raw) {
  let code = String(raw || "").replace(/[\s-]/g, "");
  if (isValidIsbn10(code)) code = isbn10To13(code.toUpperCase());
  if (!isValidGtin(code)) {
    return { ok: false, reason: "invalid" };
  }
  const variants = [];
  const add = (c) => {
    if (c && !variants.includes(c)) variants.push(c);
  };
  const stripped = code.replace(/^0+/, "");
  add(code);
  if (stripped.length <= 12) add(stripped.padStart(12, "0"));
  if (stripped.length <= 13) add(stripped.padStart(13, "0"));
  if (stripped.length <= 14) add(stripped.padStart(14, "0"));
  if (code.length === 14 && code.startsWith("0")) add(code.slice(1));
  const sorted = variants.filter((v) => [12, 13].includes(v.length) || v === code);
  return { ok: true, code, variants: sorted.length ? sorted : variants };
}
var LOOKUP_UA = "SwiftScan/1.0 (https://scan-app-seven.vercel.app)";
var LOOKUP_TIMEOUT_MS = 3500;
async function fetchJson(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": LOOKUP_UA, Accept: "application/json" },
    signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS)
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`HTTP ${res.status}: non-JSON response`);
  }
  if (!res.ok && res.status !== 404 && !data?.status_verbose) {
    throw new Error(`HTTP ${res.status}${data?.code ? " " + data.code : ""}`);
  }
  return data;
}
async function lookupOpenFactsFamily(host, label, code) {
  const data = await fetchJson(`https://${host}/api/v2/product/${code}.json?fields=code,product_name,product_name_en,generic_name,brands,brand_owner,categories,quantity,image_front_url,image_url`);
  if (data?.status !== 1 || !data.product) return null;
  const p = data.product;
  const baseName = String(p.product_name || p.product_name_en || p.generic_name || "").trim();
  if (!baseName) return null;
  const brand = String(p.brands || p.brand_owner || "").split(",")[0].trim();
  let name = brand && !baseName.toLowerCase().includes(brand.toLowerCase()) ? `${brand} ${baseName}` : baseName;
  if (p.quantity && !name.toLowerCase().includes(String(p.quantity).toLowerCase())) name += ` (${p.quantity})`;
  const category = String(p.categories || "").split(",").map((s) => s.trim()).filter(Boolean).pop() || "";
  return { name, brand, category, imageUrl: p.image_front_url || p.image_url || void 0, source: label };
}
async function lookupOpenLibrary(code) {
  if (!/^97[89]\d{10}$/.test(code)) return null;
  const data = await fetchJson(`https://openlibrary.org/api/books?bibkeys=ISBN:${code}&format=json&jscmd=data`);
  const b = data?.[`ISBN:${code}`];
  if (!b?.title) return null;
  const author = b.authors?.[0]?.name || "";
  return {
    name: `${b.title}${author ? " by " + author : ""}`,
    brand: author || b.publishers?.[0]?.name || "",
    category: "Books",
    imageUrl: b.cover?.medium || b.cover?.large || void 0,
    source: "Open Library"
  };
}
async function lookupUpcItemDb(code) {
  const data = await fetchJson(`https://api.upcitemdb.com/prod/trial/lookup?upc=${code}`);
  if (data?.code && data.code !== "OK") {
    if (data.code === "INVALID_UPC" || data.code === "NOT_FOUND") return null;
    throw new Error(`UPCitemdb ${data.code}`);
  }
  const item = data?.items?.[0];
  if (!item?.title) return null;
  return {
    name: String(item.title).trim(),
    brand: item.brand || "",
    category: item.category || "",
    imageUrl: Array.isArray(item.images) && item.images[0] ? item.images[0] : void 0,
    source: "UPCitemdb"
  };
}
var MEMORY_SOURCE = "SwiftScan users";
var barcodeMemoryKey = (code) => `upcmem:${code}`;
async function recallBarcode(variants) {
  const store = getStore();
  if (!store) return null;
  try {
    const hits = await Promise.all(variants.slice(0, 3).map((v) => store.get(barcodeMemoryKey(v))));
    const hit = hits.find((h) => h?.name);
    return hit ? { ...hit, source: hit.source || MEMORY_SOURCE } : null;
  } catch (err) {
    console.warn("Barcode memory read failed:", err?.message || err);
    return null;
  }
}
async function rememberBarcode(code, product, source = MEMORY_SOURCE) {
  const store = getStore();
  const name = String(product.productName || product.name || "").trim();
  if (!store || name.length < 3) return;
  const rec = { name, brand: product.brand, category: product.category, source };
  if (product.imageUrl) rec.imageUrl = product.imageUrl;
  await store.set(barcodeMemoryKey(code), rec, { ex: 365 * 86400 }).catch((err) => console.warn("Barcode memory write failed:", err?.message || err));
}
var PRICE_HISTORY_MAX = 60;
var priceHistoryKey = (productKey) => `phist:v1:${productKey}`;
var cents = (n) => Math.round(n * 100) / 100;
async function recordPriceHistory(productKey, r) {
  const store = getStore();
  const good = cents(Number(r.goodPrice) || 0);
  if (!store || good <= 0) return null;
  try {
    const key = priceHistoryKey(productKey);
    const points = (await store.get(key) || []).filter((p) => p && p.good > 0);
    const last = points[points.length - 1];
    const now = Date.now();
    if (!last || now - last.t > 12 * 36e5 && (last.good !== good || now - last.t > 7 * 864e5)) {
      points.push({ t: now, good, great: cents(Number(r.greatDealPrice) || 0), msrp: cents(Number(r.msrp) || 0) });
      await store.set(key, points.slice(-PRICE_HISTORY_MAX), { ex: 400 * 86400 });
    }
    if (points.length < 2) return { checks: points.length };
    const goods = points.map((p) => cents(p.good));
    return {
      checks: points.length,
      since: points[0].t,
      low: Math.min(...goods),
      high: Math.max(...goods),
      points: points.map((p) => ({ t: p.t, price: cents(p.good) }))
    };
  } catch (err) {
    console.warn("Price history failed:", err?.message || err);
    return null;
  }
}
async function lookupBarcode(variants, opts = {}) {
  const errors = [];
  const sources = [
    { label: "Open Food Facts", run: (c) => lookupOpenFactsFamily("world.openfoodfacts.org", "Open Food Facts", c) },
    { label: "Open Beauty Facts", run: (c) => lookupOpenFactsFamily("world.openbeautyfacts.org", "Open Beauty Facts", c) },
    { label: "Open Products Facts", run: (c) => lookupOpenFactsFamily("world.openproductsfacts.org", "Open Products Facts", c) },
    { label: "Open Pet Food Facts", run: (c) => lookupOpenFactsFamily("world.openpetfoodfacts.org", "Open Pet Food Facts", c) },
    { label: "Open Library", run: lookupOpenLibrary },
    { label: "UPCitemdb", run: lookupUpcItemDb }
  ];
  const runSource = async (source) => {
    const tryVariants = source.label === "UPCitemdb" ? variants.slice(0, 2) : variants.slice(0, 1);
    for (const v of tryVariants) {
      try {
        const hit2 = await source.run(v);
        if (hit2) return hit2;
      } catch (e) {
        errors.push(`${source.label}: ${String(e?.message || e).slice(0, 120)}`);
        console.warn(`Barcode lookup via ${source.label} failed for ${v}:`, e?.message || e);
        break;
      }
    }
    return null;
  };
  const remembered = await recallBarcode(variants);
  if (remembered) return { product: remembered, incomplete: false, errors };
  const hits = await Promise.all(sources.slice(0, 5).map(runSource));
  const hit = hits.find((h) => !!h) || await runSource(sources[5]) || null;
  if (hit && opts.persist !== false) await rememberBarcode(variants[0], hit, hit.source);
  return { product: hit, incomplete: errors.length > 0, errors };
}
var WEB_LOOKUP_SOURCE = "Web search";
async function identifyBarcodeOnWeb(code, deadline) {
  if (!resolveGeminiKey().key || !SEARCH_GROUNDING) return null;
  const alt = code.length === 12 ? "0" + code : code.length === 13 && code.startsWith("0") ? code.slice(1) : "";
  const prompt = `Search the web for the retail product barcode (UPC/EAN/GTIN) ${code}${alt ? ` (also written ${alt})` : ""}.
Try searches like "${code}", "UPC ${code}"${alt ? ` and "${alt}"` : ""}; barcode sites (upcitemdb, barcodelookup, go-upc, ean-search) and retailers (Walmart, Target, Amazon, Home Depot) often list it.
Only answer with a product if you find a page (retailer, manufacturer or barcode database) that lists exactly this number (${code}${alt ? ` or ${alt}` : ""}) for that product.
Reply with ONLY this JSON, no other text:
{"found": true or false, "name": "full product name with size/variant", "brand": "brand", "category": "short category", "evidence": "domain of the page that lists ${code}"}
If you cannot find this exact number, reply {"found": false}.`;
  try {
    const text = await generateWithFallback({ contents: prompt, config: { tools: [{ googleSearch: {} }] } }, { deadline, perModelMs: 18e3, purpose: "barcode-web" });
    const j = extractAndParseJSON(text);
    const name = typeof j?.name === "string" ? j.name.trim() : "";
    if (j?.found !== true || name.length < 3 || !j?.evidence) return null;
    return {
      name,
      brand: typeof j.brand === "string" && j.brand.trim() ? j.brand.trim() : void 0,
      category: typeof j.category === "string" && j.category.trim() ? j.category.trim() : void 0,
      source: WEB_LOOKUP_SOURCE
    };
  } catch (err) {
    console.warn(`Web barcode lookup failed for ${code}:`, err?.message || err);
    return null;
  }
}
async function estimateCurrentPrice(productName, brand) {
  if (!resolveGeminiKey().key) throw new Error("No Gemini API key configured");
  const label = brand && !productName.toLowerCase().includes(brand.toLowerCase()) ? `${brand} ${productName}` : productName;
  const prompt = `Find the lowest typical current US retail price (new, in stock, USD) for this exact product: "${label}".
Use web search if available. Return ONLY valid JSON (no markdown):
{"lowestPrice": 24.99, "retailer": "Retailer Name", "url": "https://www.retailer.com/product", "goodPrice": 24.99}
These are estimates. If you cannot find a credible price, return {"lowestPrice": null}.`;
  const deadline = geminiBudgetDeadline(Date.now() + AI_BUDGET_MS);
  const accept = (value) => {
    extractAndParseJSON(value);
  };
  const { text } = await runAiFallback({
    purpose: "price-estimate",
    anthropicKey: anthropicApiKey(),
    accept,
    geminiAttempts: [
      async () => {
        if (!SEARCH_GROUNDING) throw new Error("search grounding off");
        return generateWithFallback({ contents: prompt, config: { tools: [{ googleSearch: {} }] } }, { deadline, accept });
      },
      () => generateWithFallback({ contents: prompt, config: { responseMimeType: "application/json" } }, { deadline, accept })
    ],
    claude: () => callAnthropic(prompt, claudeSignal())
  });
  const parsed = extractAndParseJSON(text);
  const price = Number(parsed?.lowestPrice ?? parsed?.goodPrice);
  if (!Number.isFinite(price) || price <= 0 || price > 1e5) return null;
  const url = typeof parsed.url === "string" && /^https?:\/\//i.test(parsed.url) ? parsed.url : void 0;
  return { price: Number(price.toFixed(2)), retailer: parsed.retailer ? String(parsed.retailer).slice(0, 60) : void 0, url };
}
registerAlertRoutes(app, estimateCurrentPrice, (name, brand) => findCouponsForAlert(name, brand));
registerPushRoutes(app);
function readScanImage(imageBase64, mimeType) {
  if (!imageBase64) return { ok: true, hasPhoto: false };
  if (typeof imageBase64 !== "string") {
    return { ok: false, status: 400, body: { success: false, error: "Invalid image format: Image payload must be a base64 encoded string." } };
  }
  let cleanBase64 = imageBase64;
  let detectedMimeType = typeof mimeType === "string" && mimeType ? mimeType : "image/jpeg";
  if (imageBase64.includes(",")) {
    const parts = imageBase64.split(",");
    const header = parts[0];
    cleanBase64 = parts[1] || "";
    const mimeMatch = header.match(/^data:([^;]+);base64/);
    if (mimeMatch && mimeMatch[1]) detectedMimeType = mimeMatch[1];
  }
  cleanBase64 = cleanBase64.replace(/\s/g, "");
  if (cleanBase64.length < 50) {
    return { ok: false, status: 400, body: { success: false, error: "Invalid image data: The image data is too small or truncated." } };
  }
  return { ok: true, hasPhoto: true, cleanBase64, detectedMimeType };
}
function buildScanInstruction(args) {
  const { correctionHint, hasPhoto, groundTruth, normalizedCode, textQuery } = args;
  if (correctionHint) {
    return `The user says the product is: '${correctionHint}'.
Analyze that exact product ('${correctionHint}'). Return productName as '${correctionHint}' or its official full model name.`;
  }
  if (hasPhoto) {
    return `EXAMINE THE PROVIDED PRODUCT PHOTO VERY CAREFULLY.
Read all visible text, brand logos, model numbers, packaging details, tags and labels.
Identify the EXACT, SPECIFIC product shown. If you cannot read enough to be sure, say so in the summary and set a LOW confidence (below 0.5). Never invent a brand or model that is not visible.`;
  }
  if (groundTruth) {
    return `The product has ALREADY been identified from its barcode (source: ${groundTruth.source}), UPC ${normalizedCode}:
- Title: ${groundTruth.name}
- Brand: ${groundTruth.brand || "(not listed)"}
- Category: ${groundTruth.category || "(not listed)"}
This identification is GROUND TRUTH. You MUST NOT change, rename, second-guess or substitute the product. Use the title above verbatim as productName. Use web search if available to find realistic current US pricing and a short summary for THIS product only.`;
  }
  return `Analyze product search query: '${textQuery}'. Identify the most likely matching product, its official MSRP, a fair deal price, and typical retail prices.`;
}
function buildScanPrompt(instruction) {
  return `${instruction}

Return ONLY a valid JSON object (no markdown) with this exact structure:
{
  "productName": "Full Official Product Name",
  "brand": "Brand Name",
  "category": "e.g. Health & Medicine / Headphones / Grocery / Footwear / Books",
  "confidence": 0.5,
  "summary": "2-3 sentence factual summary of what this item is and who it is for.",
  "msrp": null,
  "goodPrice": null,
  "greatDealPrice": null,
  "priceRating": "GOOD_DEAL",
  "priceAdvice": "Short advice on buying now vs waiting. Say these are estimates.",
  "pros": ["short pro"],
  "cons": ["short con"],
  "keySpecs": [{"label": "Size / Type", "value": "value"}],
  "priceComparison": [
    {"retailer": "Retailer Name", "price": null, "inStock": true, "dealTag": "Estimate", "url": "https://www.retailer.com/search?q=product"}
  ],
  "historicalPriceRange": {"lowestEver": null, "averagePrice": null, "highestPrice": null},
  "verdict": "One-line buying verdict.",
  "geminiDescription": "A few sentences of factual detail about the product."
}

Rules: prices are USD numbers and are estimates. If you do not know a real price, set that field to null. Never use a placeholder such as 29.99. Only include specs you are confident about. Do NOT include customer ratings, review counts or review quotes. If you are not sure about a value, leave it out rather than inventing it.`;
}
app.post(["/api/scan", "/api/scan/"], scanQuota, async (req, res) => {
  const startedAt = Date.now();
  const { imageBase64, mimeType = "image/jpeg", textQuery, barcode, correctionHint, linkBarcode } = req.body || {};
  const linkCode = linkBarcode && (imageBase64 || textQuery || correctionHint) ? normalizeBarcode(String(linkBarcode)) : null;
  if (!imageBase64 && !textQuery && !barcode && !correctionHint) {
    return res.status(400).json({
      success: false,
      error: "Input validation error: Please provide either a photo, barcode, product name, or correction hint."
    });
  }
  const image = readScanImage(imageBase64, mimeType);
  if (image.ok === false) return res.status(image.status).json(image.body);
  const cleanBase64 = image.hasPhoto ? image.cleanBase64 : "";
  const detectedMimeType = image.hasPhoto ? image.detectedMimeType : mimeType || "image/jpeg";
  const hasPhoto = image.hasPhoto;
  const rawBarcode = barcode ? String(barcode).trim() : textQuery && /^\d{8,14}$/.test(String(textQuery).trim()) ? String(textQuery).trim() : null;
  let groundTruth = null;
  let normalizedCode = null;
  if (rawBarcode && !hasPhoto && !correctionHint) {
    const norm = normalizeBarcode(rawBarcode);
    if (!norm.ok) {
      return res.status(422).json({
        success: false,
        found: false,
        code: "BARCODE_MISREAD",
        barcode: rawBarcode,
        error: "Barcode misread, try again. The digits we read (" + rawBarcode + ") don't pass the barcode check-digit test, so the scanner probably read it wrong. Hold the camera steady and re-scan, or type the number from under the barcode."
      });
    }
    normalizedCode = norm.code;
    const outcome = await lookupBarcode(norm.variants);
    if (!outcome.product) {
      const missKey = `upcmiss:${norm.code}`;
      const store = getStore();
      const recentMiss = store ? await store.get(missKey).catch(() => null) : null;
      const web = recentMiss ? null : await identifyBarcodeOnWeb(norm.code, startedAt + 24e3);
      if (web) {
        outcome.product = web;
        await rememberBarcode(norm.code, web, WEB_LOOKUP_SOURCE);
        console.log(`Barcode ${norm.code} not in databases; matched by web search: ${web.name}`);
      } else if (store && !recentMiss && !outcome.incomplete) {
        await store.set(missKey, 1, { ex: 6 * 3600 }).catch(() => {
        });
      }
    }
    if (!outcome.product) {
      console.log(`Barcode ${norm.code} not found. Lookup issues: ${outcome.errors.join("; ") || "none"}`);
      return res.json({
        success: true,
        found: false,
        barcode: norm.code,
        lookupIncomplete: outcome.incomplete,
        message: outcome.incomplete ? "We couldn't identify this barcode. Some product databases were unavailable, so you can try again in a minute, or take a photo of the product front, or search by name." : "We couldn't identify this barcode. It isn't in the product databases we check. Take a photo of the product front or search by name instead."
      });
    }
    groundTruth = outcome.product;
    console.log(`Barcode '${norm.code}' found in ${groundTruth.source}:`, groundTruth.name);
  }
  const webMatched = groundTruth?.source === WEB_LOOKUP_SOURCE || groundTruth?.source === MEMORY_SOURCE;
  const method = correctionHint ? "correction" : hasPhoto ? "photo" : groundTruth && !webMatched ? "database" : "search";
  const identification = {
    method,
    verified: method === "database",
    source: groundTruth?.source,
    upc: normalizedCode || void 0
  };
  const promptText = buildScanPrompt(buildScanInstruction({
    correctionHint,
    hasPhoto,
    groundTruth,
    normalizedCode,
    textQuery
  }));
  const queryTerm = correctionHint || groundTruth?.name || textQuery || "Scanned Item";
  const cacheKey = !hasPhoto && !correctionHint ? `scancache:v1:${normalizedCode ? "b:" + normalizedCode : "q:" + hashShort(String(textQuery || "").trim().toLowerCase(), 32)}` : null;
  const cache = cacheKey ? getStore() : null;
  const historyKey = cacheKey ? cacheKey.replace(/^scancache:v1:/, "") : null;
  if (cache && cacheKey) {
    try {
      const hit = await cache.get(cacheKey);
      if (hit?.productName) {
        if (linkCode?.ok) await rememberBarcode(linkCode.code, hit);
        const history = historyKey ? await recordPriceHistory(historyKey, hit) : null;
        return res.json({ success: true, found: true, data: history ? { ...hit, priceHistory: history } : hit, cached: true, ...history ? { history } : {} });
      }
    } catch (err) {
      console.warn("Scan cache read failed:", err?.message || err);
    }
  }
  if (!resolveGeminiKey().key) {
    return res.status(503).json({
      success: false,
      error: "Scanning is temporarily unavailable. Please try again later."
    });
  }
  try {
    const parts = [];
    if (hasPhoto) {
      parts.push({ inlineData: { mimeType: detectedMimeType, data: cleanBase64 } });
    }
    parts.push({ text: promptText });
    let responseText = "";
    let aiError = "";
    const contents = { parts };
    const scanDeadline = geminiBudgetDeadline(startedAt + AI_BUDGET_MS);
    const acceptScan = (text) => {
      normalizeProductScanResult(extractAndParseJSON(text), queryTerm, identification, groundTruth);
    };
    try {
      const result = await runAiFallback({
        purpose: "scan",
        anthropicKey: anthropicApiKey(),
        accept: acceptScan,
        geminiAttempts: [
          async () => {
            if (!SEARCH_GROUNDING) throw new Error("search grounding off");
            return generateWithFallback({
              contents,
              config: { tools: [{ googleSearch: {} }] }
            }, { deadline: Math.min(scanDeadline, Date.now() + 3e4), accept: acceptScan });
          },
          () => generateWithFallback({
            contents,
            config: { responseMimeType: "application/json" }
          }, { deadline: scanDeadline, perModelMs: 2e4, accept: acceptScan })
        ],
        claude: () => callAnthropic(contents, claudeSignal())
      });
      responseText = result.text;
    } catch (aiErr) {
      aiError = redactSecrets(String(aiErr?.message || aiErr)).slice(0, 300);
      console.warn("Scan AI failed:", aiError);
    }
    if (responseText) {
      try {
        const parsed = extractAndParseJSON(responseText);
        const normalized = normalizeProductScanResult(parsed, queryTerm, identification, groundTruth);
        if (cache && cacheKey) {
          await cache.set(cacheKey, normalized, { ex: SCAN_CACHE_SECONDS }).catch((err) => console.warn("Scan cache write failed:", err?.message || err));
        }
        if (linkCode?.ok) await rememberBarcode(linkCode.code, normalized);
        const history = historyKey ? await recordPriceHistory(historyKey, normalized) : null;
        return res.json({ success: true, found: true, data: history ? { ...normalized, priceHistory: history } : normalized, ...history ? { history } : {} });
      } catch (jsonErr) {
        console.warn("JSON parse error:", jsonErr);
        aiError = aiError || "The AI returned a response that could not be read.";
      }
    }
    const known = groundTruth ? ` The barcode matched "${groundTruth.name}" (${groundTruth.source}), but` : "";
    const detail = scrubSecrets(aiError) || "the price service is unavailable";
    return res.status(502).json({
      success: false,
      error: groundTruth ? `${known.trim()} price analysis is unavailable right now (${detail}). Please try again.` : `Could not analyze this item right now (${detail}). Please try again, or search by product name.`
    });
  } catch (error) {
    console.warn("Scan endpoint general error:", error?.message || error);
    return res.status(500).json({ success: false, error: "Scan failed on the server. Please try again." });
  }
});
app.post(["/api/ask", "/api/ask/"], async (req, res) => {
  const { productName, brand, category, summary, question } = req.body || {};
  if (!question || !productName) {
    return res.status(400).json({ success: false, error: "Missing product information or question." });
  }
  try {
    const promptText = `You are SwiftScan, an expert, objective product advisor and buyer assistant.
The user is asking a specific question about the following product:
- Product: ${productName} (${brand})
- Category: ${category}
- Context/Summary: ${summary}

User Question: "${question}"

Provide a direct, accurate, and structured answer to the user's question. Include key practical insights, compatibility details, warranty or build considerations, or real-world user advice if applicable. Keep the answer clear, professional, and well-formatted.`;
    const { text: answerText } = await runAiFallback({
      purpose: "ask",
      anthropicKey: anthropicApiKey(),
      geminiAttempts: [
        () => generateWithFallback({ contents: promptText }, { deadline: geminiBudgetDeadline(Date.now() + AI_BUDGET_MS) })
      ],
      claude: () => callAnthropic(promptText, claudeSignal())
    });
    const answer = typeof answerText === "string" ? answerText.trim() : "";
    if (!answer) {
      return res.status(502).json({ success: false, error: "Couldn't get an answer right now. Please try again." });
    }
    return res.json({ success: true, answer });
  } catch (error) {
    console.error("Ask API error:", error?.message || error);
    return res.status(502).json({ success: false, error: "Couldn't get an answer right now. Please try again." });
  }
});
var COUPON_CACHE_SECONDS = 86400;
var COUPON_THINKING = process.env.COUPON_THINKING || "low";
app.post(["/api/coupons", "/api/coupons/"], async (req, res) => {
  const productName = typeof req.body?.productName === "string" ? req.body.productName.trim().slice(0, 200) : "";
  const brand = typeof req.body?.brand === "string" ? req.body.brand.trim().slice(0, 80) : "";
  const category = typeof req.body?.category === "string" ? req.body.category.trim().slice(0, 80) : "";
  if (productName.length < 2) {
    return res.status(400).json({ success: false, error: "Product name required." });
  }
  const links = fallbackCouponLinks(productName, brand);
  const empty = { coupons: [], links, searchedAt: (/* @__PURE__ */ new Date()).toISOString() };
  if (!resolveGeminiKey().key || !SEARCH_GROUNDING) {
    return res.json({ success: true, ...empty, searched: false });
  }
  const store = getStore();
  const key = `coupons:v5:${hashShort(couponCacheKey(productName, brand), 32)}`;
  if (store) {
    try {
      const hit = await store.get(key);
      if (hit && Array.isArray(hit.coupons)) return res.json({ success: true, ...hit, links, searched: true, cached: true });
    } catch {
    }
  }
  try {
    const deadline = Date.now() + 52e3;
    const ask = () => generateWithFallbackRaw(
      {
        contents: buildCouponPrompt(productName, brand, category),
        config: { tools: [{ googleSearch: {} }], thinkingConfig: { thinkingLevel: COUPON_THINKING } }
      },
      { deadline, perModelMs: 4e4, purpose: "coupons" }
    );
    let { text, response } = await ask();
    if (groundedSources(response).domains.size === 0 && deadline - Date.now() > 15e3) {
      ({ text, response } = await ask());
    }
    const parsed = extractAndParseJSON(text);
    const grounded = groundedSources(response);
    const coupons = cleanCoupons(parsed, grounded.domains, /* @__PURE__ */ new Date(), grounded.redirects);
    const rawCount = Array.isArray(parsed?.coupons) ? parsed.coupons.length : 0;
    if (rawCount !== coupons.length || coupons.length === 0) {
      const gm = response?.candidates?.[0]?.groundingMetadata;
      console.info(`Coupons for "${productName}": kept ${coupons.length} of ${rawCount}; grounded sites: ${[...grounded.domains].join(", ") || "none"}; sources: ${(parsed?.coupons || []).map((c) => domainOf(c?.sourceUrl) || "?").join(", ")}; metadata keys: ${gm ? Object.keys(gm).join(",") : "none"}; queries: ${JSON.stringify(gm?.webSearchQueries || [])}; chunks: ${Array.isArray(gm?.groundingChunks) ? gm.groundingChunks.length : 0}; candidates: ${response?.candidates?.length ?? 0}; sample chunk: ${JSON.stringify(gm?.groundingChunks?.[0] || null).slice(0, 200)}`);
    }
    const result = { coupons, links, searchedAt: (/* @__PURE__ */ new Date()).toISOString() };
    if (store) await store.set(key, result, { ex: coupons.length ? COUPON_CACHE_SECONDS : 6 * 3600 }).catch(() => {
    });
    return res.json({ success: true, ...result, searched: true });
  } catch (err) {
    console.warn("Coupon search failed:", err?.message || err);
    return res.json({ success: true, ...empty, searched: false });
  }
});
app.post(["/api/rating", "/api/rating/"], async (req, res) => {
  const productName = typeof req.body?.productName === "string" ? req.body.productName.trim().slice(0, 200) : "";
  const brand = typeof req.body?.brand === "string" ? req.body.brand.trim().slice(0, 80) : "";
  if (productName.length < 2) return res.status(400).json({ success: false, error: "Product name required." });
  if (!resolveGeminiKey().key || !SEARCH_GROUNDING) return res.json({ success: true, rating: null });
  const db = getStore();
  const key = `rating:v1:${hashShort(ratingCacheKey(productName, brand), 32)}`;
  if (db) {
    try {
      const hit = await db.get(key);
      if (hit && "rating" in hit) return res.json({ success: true, rating: hit.rating, cached: true });
    } catch {
    }
  }
  try {
    const deadline = Date.now() + 4e4;
    const ask = () => generateWithFallbackRaw(
      { contents: buildRatingPrompt(productName, brand), config: { tools: [{ googleSearch: {} }], thinkingConfig: { thinkingLevel: COUPON_THINKING } } },
      { deadline, perModelMs: 3e4, purpose: "rating" }
    );
    let { text, response } = await ask();
    if (groundedSources(response).domains.size === 0 && deadline - Date.now() > 12e3) ({ text, response } = await ask());
    const grounded = groundedSources(response);
    const rating = cleanRating(extractAndParseJSON(text), grounded.domains, grounded.redirects);
    if (db) await db.set(key, { rating }, { ex: rating ? 7 * 86400 : 86400 }).catch(() => {
    });
    return res.json({ success: true, rating });
  } catch (err) {
    console.warn("Rating search failed:", err?.message || err);
    return res.json({ success: true, rating: null });
  }
});
async function findCouponsForAlert(productName, brand) {
  if (!resolveGeminiKey().key || !SEARCH_GROUNDING) return [];
  const db = getStore();
  const key = `coupons:v5:${hashShort(couponCacheKey(productName, brand), 32)}`;
  if (db) {
    try {
      const hit = await db.get(key);
      if (hit && Array.isArray(hit.coupons)) return hit.coupons;
    } catch {
    }
  }
  const deadline = Date.now() + 52e3;
  const ask = () => generateWithFallbackRaw(
    { contents: buildCouponPrompt(productName, brand), config: { tools: [{ googleSearch: {} }], thinkingConfig: { thinkingLevel: COUPON_THINKING } } },
    { deadline, perModelMs: 4e4, purpose: "coupon-alert" }
  );
  let { text, response } = await ask();
  if (groundedSources(response).domains.size === 0 && deadline - Date.now() > 15e3) ({ text, response } = await ask());
  const grounded = groundedSources(response);
  const coupons = cleanCoupons(extractAndParseJSON(text), grounded.domains, /* @__PURE__ */ new Date(), grounded.redirects);
  if (db) await db.set(key, { coupons, links: fallbackCouponLinks(productName, brand), searchedAt: (/* @__PURE__ */ new Date()).toISOString() }, { ex: coupons.length ? COUPON_CACHE_SECONDS : 6 * 3600 }).catch(() => {
  });
  return coupons;
}
var DEALS_CACHE_SECONDS = 12 * 3600;
app.get(["/api/deals", "/api/deals/"], async (req, res) => {
  const storeName = dealStore(req.query.store);
  if (!storeName) return res.status(400).json({ success: false, error: "Pick one of the listed stores.", stores: DEAL_STORES });
  const empty = { coupons: [], links: fallbackCouponLinks(`${storeName} promo code`), searchedAt: (/* @__PURE__ */ new Date()).toISOString() };
  if (!resolveGeminiKey().key || !SEARCH_GROUNDING) return res.json({ success: true, ...empty, store: storeName, searched: false });
  const db = getStore();
  const key = `deals:v1:${storeName.toLowerCase().replace(/[^a-z]/g, "")}`;
  if (db) {
    try {
      const hit = await db.get(key);
      if (hit && Array.isArray(hit.coupons)) return res.json({ success: true, ...hit, links: empty.links, store: storeName, searched: true, cached: true });
    } catch {
    }
  }
  try {
    const deadline = Date.now() + 52e3;
    const ask = () => generateWithFallbackRaw(
      { contents: buildStoreDealsPrompt(storeName), config: { tools: [{ googleSearch: {} }], thinkingConfig: { thinkingLevel: COUPON_THINKING } } },
      { deadline, perModelMs: 4e4, purpose: "deals" }
    );
    let { text, response } = await ask();
    if (groundedSources(response).domains.size === 0 && deadline - Date.now() > 15e3) ({ text, response } = await ask());
    const grounded = groundedSources(response);
    const coupons = cleanCoupons(extractAndParseJSON(text), grounded.domains, /* @__PURE__ */ new Date(), grounded.redirects);
    const result = { coupons, links: empty.links, searchedAt: (/* @__PURE__ */ new Date()).toISOString() };
    if (db) await db.set(key, result, { ex: coupons.length ? DEALS_CACHE_SECONDS : 3 * 3600 }).catch(() => {
    });
    return res.json({ success: true, ...result, store: storeName, searched: true });
  } catch (err) {
    console.warn("Deals search failed:", err?.message || err);
    return res.json({ success: true, ...empty, store: storeName, searched: false });
  }
});
app.post(["/api/autocomplete", "/api/autocomplete/"], async (req, res) => {
  const { query } = req.body || {};
  const q = typeof query === "string" ? query.trim().toLowerCase().slice(0, 80) : "";
  if (q.length < 3) {
    return res.json({ suggestions: [] });
  }
  const store = getStore();
  const key = `suggest:v1:${hashShort(q, 32)}`;
  if (store) {
    try {
      const hit = await store.get(key);
      if (Array.isArray(hit)) return res.json({ suggestions: hit });
    } catch {
    }
  }
  const prompt = `You are a fast product search autocomplete engine. Given the partial query "${query}", provide a JSON array of 5 popular product search strings that start with or relate to this query. Focus on consumer electronics, home goods, or apparel. Only return a JSON array of strings. Example: ["sony headphones", "sony tv 4k", "sony camera"]`;
  try {
    const { text: suggestionsText } = await runAiFallback({
      purpose: "autocomplete",
      anthropicKey: anthropicApiKey(),
      accept: (text) => acceptJsonArray(text, "Autocomplete"),
      geminiAttempts: [
        () => generateWithFallback({
          contents: prompt,
          config: { responseMimeType: "application/json" }
        }, {
          deadline: geminiBudgetDeadline(Date.now() + AI_BUDGET_MS),
          accept: (text) => acceptJsonArray(text, "Autocomplete")
        })
      ],
      claude: () => callAnthropic(prompt, claudeSignal())
    });
    const parsed = JSON.parse(suggestionsText);
    const suggestions = Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string").slice(0, 6) : [];
    if (store && suggestions.length) await store.set(key, suggestions, { ex: 7 * 86400 }).catch(() => {
    });
    return res.json({ suggestions });
  } catch (error) {
    return res.json({ suggestions: generateFallbackSuggestions(query) });
  }
});
function generateFallbackSuggestions(query) {
  const q = query.toLowerCase().trim();
  return [
    `${q} best deals`,
    `${q} price comparison`,
    `${q} reviews & specs`,
    `${q} latest model`,
    `${q} sale prices`
  ];
}
app.post(["/api/local-stores", "/api/local-stores/"], async (req, res) => {
  const { productName, location } = req.body || {};
  if (!productName) {
    return res.status(400).json({ success: false, error: "Product name required" });
  }
  const locString = location || "nearby retail hubs";
  const prompt = `Find 3-5 major retail store chains near ${locString} that typically carry "${productName}". Provide store name, sample address, and why they carry it. Return JSON array with keys: name, address, reason.`;
  try {
    const { text: storesText } = await runAiFallback({
      purpose: "local-stores",
      anthropicKey: anthropicApiKey(),
      accept: (text) => acceptJsonArray(text, "Local stores"),
      geminiAttempts: [
        () => generateWithFallback({
          contents: prompt,
          config: { responseMimeType: "application/json" }
        }, {
          deadline: geminiBudgetDeadline(Date.now() + AI_BUDGET_MS),
          accept: (text) => acceptJsonArray(text, "Local stores")
        })
      ],
      claude: () => callAnthropic(prompt, claudeSignal())
    });
    return res.json({ success: true, stores: JSON.parse(storesText) });
  } catch (error) {
    console.error("Local stores error:", error?.message || error);
    return res.json({ success: true, stores: getDefaultLocalStores(productName) });
  }
});
function getDefaultLocalStores(productName) {
  return [
    { name: "Best Buy", address: "100 Retail Pkwy", reason: `Carries top brands in consumer tech & ${productName}.` },
    { name: "Target", address: "250 Shopping Plaza", reason: "In-stock inventory for popular electronics and home goods." },
    { name: "Walmart Supercenter", address: "500 Commercial Rd", reason: "Competitive in-store pricing and everyday low rates." }
  ];
}
function sendApiNotFound(req, res) {
  res.status(404).json({
    success: false,
    error: `API route not found: ${req.method} ${req.originalUrl || req.url}`,
    availableEndpoints: [
      "/api/health",
      "/api/scan",
      "/api/ask",
      "/api/coupons",
      "/api/rating",
      "/api/deals",
      "/api/autocomplete",
      "/api/local-stores",
      "/api/config",
      "/api/auth/request",
      "/api/auth/verify"
    ]
  });
}
var COMPARE_BUDGET_MS = 45e3;
function finishCompare(provider, model, started, inputTokens, outputTokens, result) {
  return {
    ok: true,
    model,
    latencyMs: Date.now() - started,
    inputTokens,
    outputTokens,
    estimatedCostUsd: estimatedCostUsd(provider, model, inputTokens, outputTokens),
    result,
    error: null
  };
}
app.post(["/api/admin/compare-ai", "/api/admin/compare-ai/"], async (req, res) => {
  const token = adminCompareToken();
  if (!token || !bearerMatches(req.header("authorization"), token)) return sendApiNotFound(req, res);
  if (!takeCompareSlot()) {
    return res.status(429).json({ success: false, error: "Compare limit reached (30 per hour)." });
  }
  const { imageBase64, mimeType = "image/jpeg", textQuery, barcode, correctionHint } = req.body || {};
  if (!imageBase64 && !textQuery && !barcode && !correctionHint) {
    return res.status(400).json({
      success: false,
      error: "Input validation error: Please provide either a photo, barcode, product name, or correction hint."
    });
  }
  const image = readScanImage(imageBase64, mimeType);
  if (image.ok === false) return res.status(image.status).json(image.body);
  const hasPhoto = image.hasPhoto;
  const rawBarcode = barcode ? String(barcode).trim() : textQuery && /^\d{8,14}$/.test(String(textQuery).trim()) ? String(textQuery).trim() : null;
  let groundTruth = null;
  let normalizedCode = null;
  if (rawBarcode && !hasPhoto && !correctionHint) {
    const norm = normalizeBarcode(rawBarcode);
    if (!norm.ok) {
      return res.status(422).json({
        success: false,
        found: false,
        code: "BARCODE_MISREAD",
        barcode: rawBarcode,
        error: "Barcode misread, try again. The digits we read (" + rawBarcode + ") don't pass the barcode check-digit test, so the scanner probably read it wrong. Hold the camera steady and re-scan, or type the number from under the barcode."
      });
    }
    normalizedCode = norm.code;
    const outcome = await lookupBarcode(norm.variants, { persist: false });
    groundTruth = outcome.product;
    if (!groundTruth) {
      const skipped = "Barcode was not identified, so a scan would not call a model.";
      return res.json({
        success: true,
        gemini: compareFailure(GEMINI_MODELS[0] || "", 0, skipped),
        claude: compareFailure(anthropicModel(), 0, skipped)
      });
    }
  }
  const identification = {
    method: correctionHint ? "correction" : hasPhoto ? "photo" : groundTruth ? "database" : "search",
    verified: !correctionHint && !hasPhoto && !!groundTruth && groundTruth.source !== WEB_LOOKUP_SOURCE && groundTruth.source !== MEMORY_SOURCE,
    source: groundTruth?.source,
    upc: normalizedCode || void 0
  };
  const queryTerm = correctionHint || groundTruth?.name || textQuery || "Scanned Item";
  const promptText = buildScanPrompt(buildScanInstruction({
    correctionHint: typeof correctionHint === "string" ? correctionHint : void 0,
    hasPhoto,
    groundTruth,
    normalizedCode,
    textQuery: typeof textQuery === "string" ? textQuery : void 0
  }));
  const parts = [];
  if (image.hasPhoto) parts.push({ inlineData: { mimeType: image.detectedMimeType, data: image.cleanBase64 } });
  parts.push({ text: promptText });
  const contents = { parts };
  const accept = (text) => {
    normalizeProductScanResult(extractAndParseJSON(text), queryTerm, identification, groundTruth);
  };
  const parseSide = async (provider, run) => {
    const started = Date.now();
    const fallbackModel = provider === "gemini" ? GEMINI_MODELS[0] || "" : anthropicModel();
    try {
      const got = await run();
      const parsed = normalizeProductScanResult(extractAndParseJSON(got.text), queryTerm, identification, groundTruth);
      return finishCompare(provider, got.model, started, got.inputTokens, got.outputTokens, parsed);
    } catch (err) {
      return compareFailure(fallbackModel, Date.now() - started, redactSecrets(String(err?.message || err)).slice(0, 300));
    }
  };
  const [gemini, claude] = await Promise.all([
    parseSide("gemini", async () => {
      const deadline = Date.now() + COMPARE_BUDGET_MS;
      const runJson = () => generateWithFallbackRaw(
        { contents, config: { responseMimeType: "application/json" } },
        { deadline, perModelMs: 2e4, accept, purpose: "compare" }
      );
      const raw = SEARCH_GROUNDING ? await generateWithFallbackRaw(
        { contents, config: { tools: [{ googleSearch: {} }] } },
        { deadline: Math.min(deadline, Date.now() + 3e4), accept, purpose: "compare" }
      ).catch(() => runJson()) : await runJson();
      const usage = usageFromGeminiResponse(raw.response);
      return { text: raw.text, model: raw.model, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens };
    }),
    parseSide("anthropic", async () => {
      if (!anthropicApiKey() && !aiProviderHooks()?.anthropic) throw new Error("ANTHROPIC_API_KEY is not configured");
      const detailed = await callAnthropicDetailed(contents, AbortSignal.timeout(COMPARE_BUDGET_MS));
      accept(detailed.text);
      return { text: detailed.text, model: anthropicModel(), inputTokens: detailed.inputTokens, outputTokens: detailed.outputTokens };
    })
  ]);
  console.log(`AI compare gemini=${gemini.ok ? "ok" : "fail"} claude=${claude.ok ? "ok" : "fail"}`);
  return res.json({ success: true, gemini, claude });
});
app.all("/api/*", (req, res) => {
  sendApiNotFound(req, res);
});
async function startServer() {
  for (const name of ["privacy", "terms"]) {
    app.get(`/${name}`, (_req, res) => res.sendFile(path.join(process.cwd(), "public", `${name}.html`)));
  }
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}
if (!process.env.VERCEL) {
  startServer();
}
var server_default = app;
export {
  server_default as default
};
