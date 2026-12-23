/** API-level tests with mocks (in-memory DB, mocked Resend + Stripe client). Run: npm test */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import Stripe from "stripe";

process.env.VERCEL = "1"; // don't start the listening server on import
process.env.STRIPE_SECRET_KEY = "sk_test_dummy";
process.env.STRIPE_PRICE_ID = "price_test";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_secret";
process.env.CRON_SECRET = "cron_test_secret";
process.env.AUTH_SECRET = "test-auth-secret";
process.env.AMAZON_ASSOCIATE_TAG = "tester-20";
process.env.FREE_SCANS_PER_DAY = "2";
process.env.PRO_SALES = "on";

const { default: app } = await import("../server");
const { MemoryStore, setStoreForTests } = await import("../server/db");
const mono = await import("../server/monetization");
const alertsMod = await import("../server/alerts");

let sessionOwner = "pat@example.com";
let sessionMode: string | undefined;
let sessionMeta: Record<string, string> = {};

const realStripe = new Stripe("sk_test_dummy");
const stripeCalls: { checkout: any[]; portal: any[]; canceled: string[] } = { checkout: [], portal: [], canceled: [] };
mono.setStripeForTests({
  webhooks: realStripe.webhooks,
  prices: {
    retrieve: async (id: string) =>
      id === "price_annual_test"
        ? { id, unit_amount: 2999, currency: "usd", recurring: { interval: "year" } }
        : id === "price_weekend_test"
          ? { id, unit_amount: 199, currency: "usd" }
          : { id, unit_amount: 499, currency: "usd", recurring: { interval: "month" } },
  },
  checkout: {
    sessions: {
      create: async (p: any) => (stripeCalls.checkout.push(p), { url: "https://checkout.stripe.test/c/1" }),
      retrieve: async (id: string) => ({
        id,
        status: "complete",
        payment_status: "paid",
        ...(sessionMode ? { mode: sessionMode, metadata: sessionMeta } : {}),
        client_reference_id: sessionOwner,
        customer: "cus_1",
        subscription: sessionMode === "payment" ? null : "sub_1",
      }),
    },
  },
  billingPortal: { sessions: { create: async (p: any) => (stripeCalls.portal.push(p), { url: "https://billing.stripe.test/p/1" }) } },
  customers: { retrieve: async (id: string) => ({ id, email: "lookup@example.com" }) },
  subscriptions: { cancel: async (id: string) => (stripeCalls.canceled.push(id), { id, status: "canceled" }) },
});
// ---- mocked Resend (everything else goes to the real fetch, i.e. our local server) ----
const sent: { to: string[]; subject: string; text: string }[] = [];
const pushSent: any[] = [];
let pushResult: any = null;
let resendFails = false;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: any, init?: any) => {
  if (String(url).startsWith("https://api.resend.com/emails")) {
    if (resendFails) return new Response("boom", { status: 500 });
    sent.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ id: "em_1" }), { status: 200 });
  }
  if (String(url).startsWith("https://exp.host/--/api/v2/push/send")) {
    const msgs = JSON.parse(init.body);
    pushSent.push(...msgs);
    return new Response(JSON.stringify(pushResult || { data: msgs.map(() => ({ status: "ok" })) }), { status: 200 });
  }
  return realFetch(url, init);
}) as any;

let server: http.Server;
let base = "";
before(async () => {
  server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(() => server.close());

class Client {
  jar = new Map<string, string>();
  async req(method: string, path: string, body?: any, headers: Record<string, string> = {}) {
    const cookie = [...this.jar].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await realFetch(base + path, {
      method,
      headers: { ...(body !== undefined && typeof body !== "string" ? { "Content-Type": "application/json" } : {}), ...(cookie ? { cookie } : {}), ...headers },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    for (const c of (res.headers as any).getSetCookie?.() || []) {
      const [pair] = c.split(";");
      const i = pair.indexOf("=");
      const name = pair.slice(0, i);
      const val = pair.slice(i + 1);
      if (/Max-Age=0/i.test(c) || val === "") this.jar.delete(name);
      else this.jar.set(name, val);
    }
    const text = await res.text();
    let json: any;
    try { json = JSON.parse(text); } catch { /* html */ }
    return { status: res.status, json, text };
  }
  get = (p: string, h?: any) => this.req("GET", p, undefined, h);
  post = (p: string, b?: any, h?: any) => this.req("POST", p, b ?? {}, h);
  put = (p: string, b?: any) => this.req("PUT", p, b ?? {});
}

async function signIn(c: Client, email: string) {
  const before = sent.length;
  const r = await c.post("/api/auth/request", { email });
  assert.equal(r.status, 200, r.text);
  const code = sent[before].text.match(/code is (\d{6})/)![1];
  const v = await c.post("/api/auth/verify", { email, code });
  assert.equal(v.status, 200, v.text);
}

function webhook(c: Client, event: any, secret = "whsec_test_secret") {
  const payload = JSON.stringify(event);
  const header = realStripe.webhooks.generateTestHeaderString({ payload, secret });
  return c.req("POST", "/api/stripe-webhook", payload, { "Content-Type": "application/json", "stripe-signature": header });
}

beforeEach(() => {
  setStoreForTests(new MemoryStore());
  process.env.RESEND_API_KEY = "re_test";
  sent.length = 0;
  stripeCalls.checkout.length = 0;
  stripeCalls.portal.length = 0;
  stripeCalls.canceled.length = 0;
  resendFails = false;
  sessionMode = undefined;
  sessionMeta = {};
  sessionOwner = "pat@example.com";
});

// ---------------------------------------------------------------------------

test("no database: config works, accounts off, checkout works without sign-in", async () => {
  setStoreForTests(null);
  delete process.env.RESEND_API_KEY;
  const c = new Client();
  const cfg = await c.get("/api/config");
  assert.equal(cfg.status, 200);
  assert.equal(cfg.json.accounts.enabled, false);
  assert.equal(cfg.json.affiliate.amazonTag, "tester-20");
  assert.equal(cfg.json.usage.limit, 2);
  assert.equal(cfg.json.paid.price.amount, 4.99);
  assert.equal(cfg.json.paid.price.interval, "month");
  assert.equal((await c.post("/api/auth/request", { email: "a@b.co" })).status, 503);
  assert.equal((await c.put("/api/alerts", { productName: "x", targetPrice: 5 })).status, 503);
  const co = await c.post("/api/checkout");
  assert.equal(co.status, 200);
  assert.equal(co.json.url, "https://checkout.stripe.test/c/1");
  assert.equal(stripeCalls.checkout[0].client_reference_id, undefined);
  // webhook can't persist without a DB: ask Stripe to retry
  const wh = await webhook(c, { id: "evt_x", type: "customer.subscription.updated", data: { object: {} } });
  assert.equal(wh.status, 503);
});

test("sign-in: code flow, wrong code, session cookie, logout", async () => {
  const c = new Client();
  assert.equal((await c.post("/api/auth/request", { email: "not-an-email" })).status, 400);
  const r = await c.post("/api/auth/request", { email: "Pat@Example.com" });
  assert.equal(r.status, 200);
  assert.deepEqual(sent[0].to, ["pat@example.com"]);
  const code = sent[0].text.match(/code is (\d{6})/)![1];
  const wrong = await c.post("/api/auth/verify", { email: "pat@example.com", code: code === "000000" ? "111111" : "000000" });
  assert.equal(wrong.status, 401);
  assert.equal((await c.get("/api/config")).json.user, null);
  const ok = await c.post("/api/auth/verify", { email: "pat@example.com", code });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.user.email, "pat@example.com");
  assert.equal((await c.get("/api/config")).json.user.email, "pat@example.com");
  // code is single use
  assert.equal((await c.post("/api/auth/verify", { email: "pat@example.com", code })).status, 401);
  // tampered cookie is rejected
  const bad = new Client();
  bad.jar.set("ss_sess", c.jar.get("ss_sess")!.replace(/.$/, (x) => (x === "a" ? "b" : "a")));
  assert.equal((await bad.get("/api/config")).json.user, null);
  await c.post("/api/auth/logout");
  assert.equal((await c.get("/api/config")).json.user, null);
});

test("App Review demo sign-in uses the fixed code, sends no email, and is a free account", async () => {
  process.env.APP_REVIEW_EMAIL = "Review@SwiftScan.store";
  process.env.APP_REVIEW_CODE = "246810";
  try {
    const c = new Client();
    const before = sent.length;
    assert.equal((await c.post("/api/auth/request", { email: "review@swiftscan.store" })).status, 200);
    assert.equal(sent.length, before, "no email for the review account");
    assert.equal((await c.post("/api/auth/verify", { email: "review@swiftscan.store", code: "135791" })).status, 401);
    assert.equal((await c.post("/api/auth/verify", { email: "review@swiftscan.store", code: "246810" })).status, 200);
    const cfg = (await c.get("/api/config")).json;
    assert.equal(cfg.user.email, "review@swiftscan.store");
    assert.equal(cfg.user.isPro, false);
    // everyone else still gets an emailed code, and the fixed code doesn't work for them
    const other = new Client();
    await other.post("/api/auth/request", { email: "pat@example.com" });
    assert.equal(sent.length, before + 1);
    assert.equal((await other.post("/api/auth/verify", { email: "pat@example.com", code: "246810" })).status, 401);
  } finally {
    delete process.env.APP_REVIEW_EMAIL;
    delete process.env.APP_REVIEW_CODE;
  }
});

test("sign-in: attempt lockout, rate limit, email failure", async () => {
  const c = new Client();
  await c.post("/api/auth/request", { email: "lock@example.com" });
  const code = sent[0].text.match(/code is (\d{6})/)![1];
  const wrongCode = code === "123456" ? "654321" : "123456";
  for (let i = 0; i < 5; i++) assert.equal((await c.post("/api/auth/verify", { email: "lock@example.com", code: wrongCode })).status, 401);
  // right code now rejected: locked out
  assert.equal((await c.post("/api/auth/verify", { email: "lock@example.com", code })).status, 401);

  for (let i = 0; i < 4; i++) await c.post("/api/auth/request", { email: "rl@example.com" });
  const sixth = await c.post("/api/auth/request", { email: "rl@example.com" });
  assert.equal(sixth.status, 200); // 5th request overall for this email
  assert.equal((await c.post("/api/auth/request", { email: "rl@example.com" })).status, 429);

  resendFails = true;
  assert.equal((await c.post("/api/auth/request", { email: "fail@example.com" })).status, 502);
});

test("free scan quota is enforced server-side across cookie clearing, per user and device", async () => {
  const stub = express();
  stub.use(express.json());
  const hit = { success: true, found: true, data: { productName: "Widget", goodPrice: 9.99 } };
  stub.post("/scan", mono.scanQuota, (req, res) => res.json(hit));
  stub.post("/miss", mono.scanQuota, (req, res) => res.json({ success: true, found: false, barcode: "000" }));
  stub.post("/bare", mono.scanQuota, (req, res) => res.json({ success: true, found: true, data: { productName: "No Price" } }));
  stub.post("/fail", mono.scanQuota, (req, res) => res.status(500).json({ success: false }));
  const srv = http.createServer(stub);
  await new Promise<void>((r) => srv.listen(0, r));
  const b = `http://127.0.0.1:${(srv.address() as any).port}`;
  const call = async (path: string, cookie = "") => {
    const r = await realFetch(b + path, { method: "POST", headers: { "Content-Type": "application/json", cookie }, body: "{}" });
    const setc = ((r.headers as any).getSetCookie?.() || []).map((c: string) => c.split(";")[0]).join("; ");
    return { status: r.status, json: await r.json(), setc };
  };
  const merge = (a: string, b2: string) => {
    const m = new Map<string, string>();
    for (const part of `${a}; ${b2}`.split("; ").filter(Boolean)) m.set(part.split("=")[0], part);
    return [...m.values()].join("; ");
  };
  let cookie = "";
  let r = await call("/scan", cookie); cookie = merge(cookie, r.setc);
  assert.equal(r.json.usage.used, 1);
  assert.equal((await call("/miss", cookie)).json.usage.used, 1); // unknown barcode does not spend a scan
  assert.equal((await call("/bare", cookie)).json.usage.used, 1); // a name with no price does not spend a scan
  assert.equal((await call("/fail", cookie)).json.usage.used, 1); // failures don't count
  r = await call("/scan", cookie); cookie = merge(cookie, r.setc);
  assert.equal(r.json.usage.remaining, 0);
  r = await call("/scan", cookie);
  assert.equal(r.status, 429);
  assert.equal(r.json.code, "FREE_LIMIT_REACHED");
  // Clearing cookies gets a new device id but the per-IP backstop (3x limit = 6) still counts
  let n = 0;
  for (let i = 0; i < 10; i++) {
    const x = await call("/scan", "");
    if (x.status === 429) break;
    n++;
  }
  assert.ok(n <= 4, `IP backstop should stop cookie-clearing (allowed ${n} more)`);
  srv.close();
});

test("checkout requires sign-in and is linked to the user's email; webhook sets/clears Pro; portal", async () => {
  const c = new Client();
  const anon = await c.post("/api/checkout");
  assert.equal(anon.status, 401);
  assert.equal(anon.json.code, "SIGN_IN_REQUIRED");

  await signIn(c, "pat@example.com");
  const co = await c.post("/api/checkout");
  assert.equal(co.status, 200);
  const p = stripeCalls.checkout[0];
  assert.equal(p.customer_email, "pat@example.com");
  assert.equal(p.client_reference_id, "pat@example.com");
  assert.equal(p.subscription_data.metadata.email, "pat@example.com");
  assert.equal(p.line_items[0].price, "price_test");

  assert.equal((await c.post("/api/billing-portal")).status, 404); // no subscription yet
  assert.equal((await c.get("/api/config")).json.user.isPro, false);
  assert.equal((await c.get("/api/config")).json.user.proSource, null);

  // bad signature
  assert.equal((await webhook(c, { id: "evt_bad", type: "x", data: { object: {} } }, "whsec_wrong")).status, 400);

  const completed = { id: "evt_1", type: "checkout.session.completed", data: { object: { mode: "subscription", payment_status: "paid", client_reference_id: "pat@example.com", customer: "cus_1", subscription: "sub_1" } } };
  assert.equal((await webhook(c, completed)).status, 200);
  const dup = await webhook(c, completed);
  assert.equal(dup.json.duplicate, true);

  // Pro follows the account to a second device
  const phone = new Client();
  await signIn(phone, "pat@example.com");
  const cfg = await phone.get("/api/config");
  assert.equal(cfg.json.user.isPro, true);
  assert.equal(cfg.json.usage.isPro, true);
  assert.equal(cfg.json.user.proSource, "stripe");
  assert.equal(cfg.json.usage.exhausted, false);
  assert.equal((await phone.post("/api/checkout")).status, 409);

  const portal = await phone.post("/api/billing-portal");
  assert.equal(portal.status, 200);
  assert.equal(stripeCalls.portal[0].customer, "cus_1");

  // payment failure: grace, still Pro
  const failed = { id: "evt_2", type: "invoice.payment_failed", data: { object: { customer: "cus_1" } } };
  assert.equal((await webhook(c, failed)).status, 200);
  assert.equal((await c.get("/api/config")).json.user.isPro, true);
  // Stripe moves subscription to unpaid/canceled: Pro cleared
  const unpaid = { id: "evt_3", type: "customer.subscription.updated", data: { object: { id: "sub_1", customer: "cus_1", status: "unpaid", metadata: {} } } };
  await webhook(c, unpaid);
  assert.equal((await c.get("/api/config")).json.user.isPro, false);
  // re-subscribe then cancel
  await webhook(c, { id: "evt_4", type: "customer.subscription.updated", data: { object: { id: "sub_2", customer: "cus_1", status: "active", current_period_end: 2000000000, metadata: { email: "pat@example.com" } } } });
  assert.equal((await c.get("/api/config")).json.user.isPro, true);
  await webhook(c, { id: "evt_5", type: "customer.subscription.deleted", data: { object: { id: "sub_2", customer: "cus_1", status: "canceled", metadata: {} } } });
  assert.equal((await c.get("/api/config")).json.user.isPro, false);
});

test("webhook resolves email from the Stripe customer when only the customer id is known", async () => {
  const c = new Client();
  await webhook(c, { id: "evt_a", type: "customer.subscription.updated", data: { object: { id: "sub_9", customer: "cus_unknown", status: "active", metadata: {} } } });
  const s = (await import("../server/db")).getStore()!;
  const rec = await s.get<any>("pro:lookup@example.com");
  assert.equal(rec.status, "active");
});

test("past_due grace expires", () => {
  const now = Date.now();
  assert.equal(mono.proRecordActive({ status: "past_due", graceUntil: now + 1000, updatedAt: now }), true);
  assert.equal(mono.proRecordActive({ status: "past_due", graceUntil: now - 1000, updatedAt: now }), false);
  assert.equal(mono.proRecordActive({ status: "canceled", updatedAt: now }), false);
  assert.equal(mono.proRecordActive(null), false);
});

test("checkout verify records Pro for the signed-in owner only", async () => {
  const c = new Client();
  assert.equal((await c.get("/api/checkout/verify?session_id=cs_test_1")).status, 401);
  await signIn(c, "pat@example.com");
  sessionOwner = "someone-else@example.com";
  assert.equal((await c.get("/api/checkout/verify?session_id=cs_test_1")).status, 403);
  sessionOwner = "pat@example.com";
  const ok = await c.get("/api/checkout/verify?session_id=cs_test_1");
  assert.equal(ok.status, 200);
  assert.equal(ok.json.usage.isPro, true);
});

test("account deletion: requires sign-in and confirmation, cancels Pro, removes all data, signs out", async () => {
  const db = new MemoryStore();
  setStoreForTests(db);
  const c = new Client();
  assert.equal((await c.post("/api/account/delete", { confirm: true })).status, 401);
  await signIn(c, "del@example.com");
  await c.put("/api/items", { items: [{ id: "a", timestamp: 1, scanResult: { productName: "Thing" } }] });
  assert.equal((await c.put("/api/alerts", { productName: "Thing", brand: "B", targetPrice: 10 })).status, 200);
  await db.set("pro:del@example.com", { status: "active", customerId: "cus_del", subscriptionId: "sub_del", updatedAt: 1 });
  await db.hset("deadline-reminders:del@example.com", "r_abc1:return", { id: "r_abc1:return", deadline: "2026-12-31" });
  await db.sadd("deadline-reminders:index", "del@example.com");
  await db.set("weekend:del@example.com", { expiresAt: Date.now() + 1000, updatedAt: 1 });
  await db.set("cus_del", "x"); // unrelated key stays
  await db.set("cust:cus_del", "del@example.com");

  assert.equal((await c.post("/api/account/delete", {})).status, 400);
  const r = await c.post("/api/account/delete", { confirm: true });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(stripeCalls.canceled, ["sub_del"]);
  for (const k of ["user:del@example.com", "items:del@example.com", "pro:del@example.com", "weekend:del@example.com", "cust:cus_del"]) {
    assert.equal(await db.get(k), null, k);
  }
  assert.deepEqual(await db.hgetall("alerts:del@example.com"), {});
  assert.ok(!(await db.smembers("alerts:index")).includes("del@example.com"));
  assert.deepEqual(await db.hgetall("deadline-reminders:del@example.com"), {});
  assert.ok(!(await db.smembers("deadline-reminders:index")).includes("del@example.com"));
  assert.equal(await db.get("cus_del"), "x");
  assert.equal((await c.get("/api/items")).status, 401); // signed out
});

test("UNLIMITED_EMAILS: comped accounts get unlimited scans once signed in, others don't", async () => {
  process.env.UNLIMITED_EMAILS = "Comp@Example.com, other@example.com";
  try {
    const c = new Client();
    assert.equal((await c.get("/api/config")).json.usage.isPro, false);
    await signIn(c, "comp@example.com");
    const cfg = (await c.get("/api/config")).json;
    assert.equal(cfg.usage.isPro, true);
    assert.equal(cfg.user.isPro, true);
    assert.equal(cfg.usage.remaining, null);
    const d = new Client();
    await signIn(d, "regular@example.com");
    assert.equal((await d.get("/api/config")).json.usage.isPro, false);
  } finally {
    delete process.env.UNLIMITED_EMAILS;
  }
});

test("saved items sync", async () => {
  const c = new Client();
  assert.equal((await c.get("/api/items")).status, 401);
  await signIn(c, "pat@example.com");
  const item = (id: string, name: string, ts: number) => ({ id, timestamp: ts, thumbnailUrl: "data:image/jpeg;base64,AAAA", scanResult: { productName: name }, targetPrice: 9 });
  const put = await c.put("/api/items", { items: [item("a", "Thing A", 1), item("b", "Thing B", 2), { bogus: true }] });
  assert.equal(put.json.count, 2);
  const got = await c.get("/api/items");
  assert.deepEqual(got.json.items.map((i: any) => i.id), ["b", "a"]);
  assert.equal(got.json.items[0].thumbnailUrl, undefined);
  assert.equal((await c.put("/api/items", { items: "nope" })).status, 400);
});

test("alerts: create, limits, update re-arms, remove, unsubscribe link", async () => {
  const c = new Client();
  assert.equal((await c.put("/api/alerts", { productName: "X", targetPrice: 5 })).status, 401);
  await signIn(c, "pat@example.com");
  assert.equal((await c.put("/api/alerts", { productName: "", targetPrice: 5 })).status, 400);
  assert.equal((await c.put("/api/alerts", { productName: "X", targetPrice: -1 })).status, 400);
  for (const n of ["A", "B", "C"]) assert.equal((await c.put("/api/alerts", { productName: n, targetPrice: 10 })).status, 200);
  const over = await c.put("/api/alerts", { productName: "D", targetPrice: 10 });
  assert.equal(over.status, 403);
  assert.equal(over.json.code, "ALERT_LIMIT");
  // editing an existing alert is fine at the cap
  assert.equal((await c.put("/api/alerts", { productName: "a", targetPrice: 12 })).status, 200);
  const list = await c.get("/api/alerts");
  assert.equal(list.json.alerts.length, 3);
  assert.equal(list.json.alerts.find((a: any) => a.productName.toLowerCase() === "a").targetPrice, 12);
  // pro gets a higher cap
  await webhook(c, { id: "evt_p", type: "checkout.session.completed", data: { object: { mode: "subscription", payment_status: "paid", client_reference_id: "pat@example.com", customer: "cus_1" } } });
  assert.equal((await c.put("/api/alerts", { productName: "D", targetPrice: 10 })).status, 200);

  // unsubscribe link (GET confirms, POST removes)
  const al = (await c.get("/api/alerts")).json.alerts.find((a: any) => a.productName === "D");
  const mail = alertsMod.buildAlertEmail("pat@example.com", al, { price: 8 }, "https://x.test");
  assert.doesNotMatch(mail.text, /Rated /);
  const starred = alertsMod.buildAlertEmail("pat@example.com", al, { price: 8 }, "https://x.test", { rating: 4.6, reviewCount: 1200, source: "Best Buy", sourceUrl: "https://www.bestbuy.com/site/x" });
  assert.match(starred.text, /Rated 4\.6\/5 from 1,200 reviews on Best Buy: https:\/\/www\.bestbuy\.com\/site\/x/);
  assert.match(starred.html, /&#9733; Rated <strong>4\.6\/5<\/strong>/);
  assert.equal(await alertsMod.cachedRating("Never Rated Thing"), null);
  const token = mail.text.match(/unsubscribe\?t=([^\s]+)/)![1];
  const anon = new Client();
  const g = await anon.get(`/api/alerts/unsubscribe?t=${token}`);
  assert.match(g.text, /Stop this price alert/);
  assert.equal((await c.get("/api/alerts")).json.alerts.length, 4);
  const p = await anon.req("POST", "/api/alerts/unsubscribe", `t=${token}`, { "Content-Type": "application/x-www-form-urlencoded" });
  assert.match(p.text, /Alert stopped/);
  assert.equal((await c.get("/api/alerts")).json.alerts.length, 3);
  assert.equal((await anon.get("/api/alerts/unsubscribe?t=garbage")).status, 400);

  assert.equal((await c.post("/api/alerts/remove", { productName: "a" })).status, 200);
  assert.equal((await c.get("/api/alerts")).json.alerts.length, 2);
});

test("price alert cron: auth, notify once at/below target, re-arm after price rises", async () => {
  const c = new Client();
  assert.equal((await c.get("/api/cron/check-alerts")).status, 401);
  assert.equal((await c.get("/api/cron/check-alerts", { authorization: "Bearer wrong" })).status, 401);

  await signIn(c, "pat@example.com");
  await c.put("/api/alerts", { productName: "Cheap Widget", brand: "Acme", targetPrice: 20 });
  await c.put("/api/alerts", { productName: "Pricey Gadget", targetPrice: 50 });
  sent.length = 0;

  const prices: Record<string, number | null> = { "Cheap Widget": 18.5, "Pricey Gadget": 80 };
  const estimate = async (name: string) => (prices[name] == null ? null : { price: prices[name]!, retailer: "Amazon" });
  const auth = { authorization: "Bearer cron_test_secret" };

  // run through the library directly (route uses the real Gemini estimator)
  let sum = await alertsMod.runAlertCheck({ estimate, origin: "https://x.test" });
  assert.deepEqual({ ...sum }, { checked: 2, notified: 1, failed: 0, skipped: 0 });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ["pat@example.com"]);
  assert.match(sent[0].subject, /Cheap Widget/);
  assert.match(sent[0].text, /estimate/i);
  assert.match(sent[0].text, /tag=tester-20/);
  assert.match(sent[0].text, /Amazon Associate/);

  // second day: still low, no duplicate email
  sum = await alertsMod.runAlertCheck({ estimate, origin: "https://x.test" });
  assert.equal(sum.notified, 0);
  assert.equal(sent.length, 1);

  // price rises above target, then falls again: notify again
  prices["Cheap Widget"] = 30;
  await alertsMod.runAlertCheck({ estimate, origin: "https://x.test" });
  prices["Cheap Widget"] = 19;
  sum = await alertsMod.runAlertCheck({ estimate, origin: "https://x.test" });
  assert.equal(sum.notified, 1);
  assert.equal(sent.length, 2);

  // failed email leaves the alert un-notified so it retries next run
  prices["Pricey Gadget"] = 40;
  resendFails = true;
  sum = await alertsMod.runAlertCheck({ estimate, origin: "https://x.test" });
  assert.equal(sum.failed, 1);
  resendFails = false;
  sum = await alertsMod.runAlertCheck({ estimate, origin: "https://x.test" });
  assert.equal(sum.notified, 1);

  // estimator returning nothing / throwing doesn't crash the run
  prices["Cheap Widget"] = null;
  const boom = async (name: string) => { if (name === "Pricey Gadget") throw new Error("ai down"); return estimate(name); };
  sum = await alertsMod.runAlertCheck({ estimate: boom, origin: "https://x.test" });
  assert.equal(sum.failed, 1);

  // limits
  sum = await alertsMod.runAlertCheck({ estimate, origin: "https://x.test", maxAlerts: 1 });
  assert.equal(sum.checked, 1);
  assert.equal(sum.skipped, 1);

  // route is authorized and reachable (no Gemini key in tests, so estimates fail but the run completes)
  const r = await c.get("/api/cron/check-alerts", auth);
  assert.equal(r.status, 200);
  assert.equal(r.json.success, true);
  assert.equal(r.json.failed, 2);
});

test("coupons: validates input; without search grounding returns search links only", async () => {
  const c = new Client();
  assert.equal((await c.post("/api/coupons", {})).status, 400);
  const r = await c.post("/api/coupons", { productName: "AirPods Pro 2", brand: "Apple" });
  assert.equal(r.status, 200);
  assert.equal(r.json.success, true);
  assert.equal(r.json.searched, false);
  assert.deepEqual(r.json.coupons, []);
  assert.equal(r.json.links.length, 3);
  assert.ok(r.json.links.every((l: any) => l.url.startsWith("https://www.google.com/search?q=")));
});

test("deals: only listed stores; without search grounding returns links only", async () => {
  const c = new Client();
  assert.equal((await c.get("/api/deals?store=evil.com")).status, 400);
  const r = await c.get("/api/deals?store=Target");
  assert.equal(r.status, 200);
  assert.equal(r.json.store, "Target");
  assert.equal(r.json.searched, false);
  assert.deepEqual(r.json.coupons, []);
});

test("rating: needs a product name; without search grounding returns no rating", async () => {
  const c = new Client();
  assert.equal((await c.post("/api/rating", {})).status, 400);
  const r = await c.post("/api/rating", { productName: "Sony WH-1000XM5", brand: "Sony" });
  assert.equal(r.status, 200);
  assert.equal(r.json.rating, null);
});

test("pro sales off: no upgrade offered or sold, free limit still enforced", async () => {
  process.env.PRO_SALES = "off";
  try {
    const c = new Client();
    const cfg = await c.get("/api/config");
    assert.equal(cfg.json.paid.enabled, false);
    assert.equal(cfg.json.paid.comingSoon, false);
    assert.equal(cfg.json.paid.price.amount, 4.99);
    assert.equal(cfg.json.usage.limit, 2);
    const co = await c.post("/api/checkout");
    assert.equal(co.status, 503);
    assert.equal(stripeCalls.checkout.length, 0);
  } finally {
    process.env.PRO_SALES = "on";
  }
});

// ---- Apple In-App Purchase -----------------------------------------------------------------
const appleMod = await import("../server/apple");
const DAY = 86400_000;
const fakeTx = (o: any = {}) => ({
  bundleId: "store.swiftscan.app",
  productId: "store.swiftscan.app.pro.monthly",
  originalTransactionId: "otx-1",
  transactionId: "tx-1",
  expiresDate: Date.now() + 30 * DAY,
  ...o,
});
// "JWS" in these tests is just JSON; the fake verifier decodes it (or throws on "bad").
appleMod.setAppleVerifierForTests({
  async transaction(jws: string) {
    if (jws === "bad") throw new Error("bad signature");
    return { tx: JSON.parse(jws), environment: "Sandbox" };
  },
  async notification(p: string) {
    if (p === "bad") throw new Error("bad signature");
    return JSON.parse(p);
  },
  async renewal(r: string) {
    return JSON.parse(r);
  },
});
const notify = (c: Client, n: any) => c.post("/api/apple-notifications", { signedPayload: JSON.stringify(n) });

test("apple iap: annual product is offered beside monthly and verifies as Pro", async () => {
  const c = new Client();
  const ids = (await c.get("/api/config")).json.iap.apple.productIds as string[];
  assert.ok(ids.includes("store.swiftscan.app.pro.monthly"));
  assert.ok(ids.includes("store.swiftscan.app.pro.annual"));
  assert.ok(ids.includes("store.swiftscan.app.pro.yearly"));
  assert.ok(ids.indexOf("store.swiftscan.app.pro.monthly") < ids.indexOf("store.swiftscan.app.pro.annual"));
  await signIn(c, "annual@example.com");
  const ok = await c.post("/api/iap/apple", {
    signedTransaction: JSON.stringify(fakeTx({ productId: "store.swiftscan.app.pro.annual", originalTransactionId: "otx-annual", transactionId: "tx-annual" })),
  });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.json.usage.isPro, true);
});

test("apple iap: sign-in required, verified purchase grants Pro, one account per subscription", async () => {
  const c = new Client();
  assert.equal((await c.post("/api/iap/apple", { signedTransaction: JSON.stringify(fakeTx()) })).status, 401);
  await signIn(c, "ios@example.com");
  assert.equal((await c.post("/api/iap/apple", { signedTransaction: "bad" })).status, 400);
  assert.equal((await c.post("/api/iap/apple", { signedTransaction: JSON.stringify(fakeTx({ productId: "other" })) })).status, 402);
  assert.equal((await c.post("/api/iap/apple", { signedTransaction: JSON.stringify(fakeTx({ expiresDate: Date.now() - DAY })) })).status, 402);
  const ok = await c.post("/api/iap/apple", { signedTransaction: JSON.stringify(fakeTx()) });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.json.usage.isPro, true);
  assert.equal((await c.get("/api/config")).json.user.isPro, true);
  // Restore on the same account is fine; another account is refused.
  assert.equal((await c.post("/api/iap/apple", { signedTransaction: JSON.stringify(fakeTx()) })).status, 200);
  const other = new Client();
  await signIn(other, "someone@example.com");
  const r = await other.post("/api/iap/apple", { signedTransaction: JSON.stringify(fakeTx()) });
  assert.equal(r.status, 409);
  assert.equal(r.json.code, "OTHER_ACCOUNT");
  // Web billing portal points Apple subscribers to iPhone Settings.
  const portal = await c.post("/api/billing-portal");
  assert.equal(portal.status, 409);
  assert.equal(portal.json.code, "APPLE_MANAGED");
});

test("apple notifications: renew, billing grace, refund and expiry update Pro", async () => {
  const c = new Client();
  await signIn(c, "renew@example.com");
  const otx = "otx-renew";
  assert.equal((await c.post("/api/iap/apple", { signedTransaction: JSON.stringify(fakeTx({ originalTransactionId: otx })) })).status, 200);
  const isPro = async () => (await c.get("/api/config")).json.user.isPro;

  assert.equal((await c.post("/api/apple-notifications", { signedPayload: "bad" })).status, 400);
  const n = (type: string, tx: any, extra: any = {}) => ({ notificationType: type, ...extra, data: { signedTransactionInfo: JSON.stringify(fakeTx({ originalTransactionId: otx, ...tx })), ...(extra.data || {}) } });

  assert.equal((await notify(c, n("DID_FAIL_TO_RENEW", { expiresDate: Date.now() - 1000 }))).status, 200);
  assert.equal(await isPro(), true, "past_due keeps Pro during the grace window");
  assert.equal((await notify(c, n("DID_RENEW", { expiresDate: Date.now() + 30 * DAY }))).status, 200);
  assert.equal(await isPro(), true);
  assert.equal((await notify(c, n("REFUND", { revocationDate: Date.now() }))).status, 200);
  assert.equal(await isPro(), false);
  // Unknown subscriptions and test pings are accepted and ignored.
  assert.equal((await notify(c, { notificationType: "TEST" })).status, 200);
  assert.equal((await notify(c, n("DID_RENEW", { originalTransactionId: "nobody" }))).status, 200);
});

test("apple pro lapses on its own when the verified period has ended", () => {
  const now = Date.now();
  assert.equal(mono.proRecordActive({ status: "active", source: "apple", periodEnd: now + DAY, updatedAt: now }, now), true);
  assert.equal(mono.proRecordActive({ status: "active", source: "apple", periodEnd: now - 2 * DAY, updatedAt: now }, now), false);
  assert.equal(mono.proRecordActive({ status: "active", periodEnd: now - 2 * DAY, updatedAt: now }, now), true, "Stripe records rely on webhooks");
});

// ---- usage stats ---------------------------------------------------------------------------
test("usage stats: counts opens and scans per platform; owner-only endpoint", async () => {
  process.env.ADMIN_EMAILS = "owner@example.com";
  const statsMod = await import("../server/stats");
  const fakeReq = (h: Record<string, string>) => ({ headers: h }) as any;
  assert.equal(statsMod.platformOf(fakeReq({ "x-swiftscan-client": "ios" })), "ios");
  assert.equal(statsMod.platformOf(fakeReq({ "user-agent": "SwiftScan/12 CFNetwork/3826 Darwin/25.0.0" })), "ios");
  assert.equal(statsMod.platformOf(fakeReq({ "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)" })), "web");

  const visitor = new Client();
  await visitor.get("/api/config"); // sets the device cookie
  await visitor.get("/api/config"); // counted once per device per day
  const other = new Client();
  await other.get("/api/config");

  const anon = new Client();
  assert.equal((await anon.get("/api/admin/stats")).status, 401);
  const notOwner = new Client();
  await signIn(notOwner, "someone-else@example.com");
  assert.equal((await notOwner.get("/api/admin/stats")).status, 403);

  const owner = new Client();
  await signIn(owner, "owner@example.com");
  const cfg = await owner.get("/api/config");
  assert.equal(cfg.json.user.isAdmin, true);
  await new Promise((r) => setTimeout(r, 50)); // stats writes are fire-and-forget
  const r = await owner.get("/api/admin/stats?days=3");
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.days.length, 3);
  assert.ok(r.json.days[0].web.visitors >= 3, JSON.stringify(r.json.days[0]));
});


test("bf digest: dry run by default, sends only with send=1 and BF_DIGEST_ENABLED, stop-all link removes alerts", async () => {
  const db = new MemoryStore();
  setStoreForTests(db);
  const c = new Client();
  await signIn(c, "digest@example.com");
  assert.equal((await c.put("/api/alerts", { productName: "Widget", targetPrice: 20 })).status, 200);
  const auth = { authorization: "Bearer cron_test_secret" };
  assert.equal((await c.get("/api/cron/bf-digest")).status, 401);
  sent.length = 0;
  let r = await c.get("/api/cron/bf-digest", auth);
  assert.equal(r.json.dryRun, true);
  assert.equal(r.json.recipients, 1);
  assert.equal(sent.length, 0);
  r = await c.get("/api/cron/bf-digest?send=1", auth);
  assert.equal(r.json.dryRun, true);
  assert.ok(r.json.sendBlocked);
  assert.equal(sent.length, 0);
  process.env.BF_DIGEST_ENABLED = "1";
  try {
    r = await c.get("/api/cron/bf-digest?send=1&kind=cybermonday", auth);
    assert.equal(r.json.sent, 1);
    assert.equal(sent.length, 1);
    assert.match(sent[0].subject, /Cyber Monday/);
    const link = sent[0].text.match(/Stop all alert emails: (\S+)/)![1];
    const token = new URL(link).searchParams.get("t")!;
    const stop = await c.post("/api/alerts/unsubscribe", { t: token });
    assert.equal(stop.status, 200);
    assert.deepEqual(await db.hgetall("alerts:digest@example.com"), {});
  } finally {
    delete process.env.BF_DIGEST_ENABLED;
  }
});


test("weekly drops: baseline is set by the check, drops need 5+ days and 5%, dry run by default, sending rolls the week", async () => {
  const db = new MemoryStore();
  setStoreForTests(db);
  const c = new Client();
  await signIn(c, "drops@example.com");
  assert.equal((await c.put("/api/alerts", { productName: "Gadget", targetPrice: 1 })).status, 200);
  const id = Object.keys(await db.hgetall("alerts:drops@example.com"))[0];
  const a: any = (await db.hgetall("alerts:drops@example.com"))[id];
  const day = 24 * 60 * 60 * 1000;
  // baseline 6 days old at $100, price now $90 => 10% drop
  await db.hset("alerts:drops@example.com", id, { ...a, lastPrice: 90, baseline: { price: 100, t: Date.now() - 6 * day } });
  const auth = { authorization: "Bearer cron_test_secret" };
  assert.equal((await c.get("/api/cron/weekly-drops")).status, 401);
  sent.length = 0;
  let r = await c.get("/api/cron/weekly-drops", auth);
  assert.equal(r.json.dryRun, true);
  assert.equal(r.json.recipients, 1);
  assert.equal(sent.length, 0);
  r = await c.get("/api/cron/weekly-drops?send=1", auth);
  assert.ok(r.json.sendBlocked);
  assert.equal(sent.length, 0);
  // too-new baseline or small drop => no email
  const { findDrops } = alertsMod;
  assert.equal(findDrops([{ ...a, lastPrice: 90, baseline: { price: 100, t: Date.now() - 1 * day } }]).length, 0);
  assert.equal(findDrops([{ ...a, lastPrice: 97, baseline: { price: 100, t: Date.now() - 6 * day } }]).length, 0);
  process.env.WEEKLY_DROPS_ENABLED = "1";
  try {
    r = await c.get("/api/cron/weekly-drops?send=1", auth);
    assert.equal(r.json.sent, 1);
    assert.match(sent[0].subject, /look cheaper this week/);
    const after: any = (await db.hgetall("alerts:drops@example.com"))[id];
    assert.equal(after.baseline.price, 90); // new week starts at the current price
    r = await c.get("/api/cron/weekly-drops?send=1", auth);
    assert.equal(r.json.recipients, 0); // nothing to send again
  } finally {
    delete process.env.WEEKLY_DROPS_ENABLED;
  }
});


test("coupon alerts: dry run sends nothing, sending emails each new coupon once, search count is capped", async () => {
  const db = new MemoryStore();
  setStoreForTests(db);
  const c = new Client();
  await signIn(c, "coup@example.com");
  assert.equal((await c.put("/api/alerts", { productName: "Gadget", targetPrice: 1 })).status, 200);
  assert.equal((await c.put("/api/alerts", { productName: "Widget", targetPrice: 1 })).status, 200);
  assert.equal((await c.get("/api/cron/coupon-alerts")).status, 401);
  const coupon = { store: "Target", title: "$5 off", kind: "code" as const, code: "SAVE5", sourceUrl: "https://target.com/x", sourceDomain: "target.com" };
  let calls = 0;
  const finder = async (name: string) => {
    calls++;
    return name === "Gadget" ? [coupon] : [];
  };
  const mails: any[] = [];
  const sender = async (m: any) => { mails.push(m); };
  let r = await alertsMod.runCouponAlerts({ origin: "https://x.test", send: false, finder, sender });
  assert.equal(r.recipients, 1);
  assert.equal(mails.length, 0);
  assert.equal(calls, 2);
  r = await alertsMod.runCouponAlerts({ origin: "https://x.test", send: true, finder, sender });
  assert.equal(r.sent, 1);
  assert.match(mails[0].subject, /New coupons for 1 item/);
  assert.match(mails[0].text, /SAVE5/);
  r = await alertsMod.runCouponAlerts({ origin: "https://x.test", send: true, finder, sender });
  assert.equal(r.recipients, 0); // already sent
  calls = 0;
  r = await alertsMod.runCouponAlerts({ origin: "https://x.test", send: false, finder, sender, maxSearches: 1 });
  assert.equal(calls, 1);
});

test("push: register needs sign-in and a valid token; alert hit sends a push; dead tokens are removed", async () => {
  const db = new MemoryStore();
  setStoreForTests(db);
  const c = new Client();
  const good = "ExponentPushToken[abcdefghijklmnop1234]";
  assert.equal((await c.post("/api/push/register", { token: good })).status, 401);
  await signIn(c, "pushy@example.com");
  assert.equal((await c.post("/api/push/register", { token: "nope" })).status, 400);
  assert.equal((await c.post("/api/push/register", { token: good })).status, 200);
  assert.deepEqual(Object.keys(await db.hgetall("push:pushy@example.com")), [good]);

  assert.equal((await c.put("/api/alerts", { productName: "Gizmo", targetPrice: 50 })).status, 200);
  pushSent.length = 0;
  sent.length = 0;
  await alertsMod.runAlertCheck({ estimate: async () => ({ price: 40 }), origin: "https://x.test" });
  assert.equal(sent.length, 1); // email still goes out
  assert.equal(pushSent.length, 1);
  assert.equal(pushSent[0].to, good);
  assert.match(pushSent[0].title, /Gizmo/);

  pushResult = { data: [{ status: "error", details: { error: "DeviceNotRegistered" } }] };
  try {
    const { sendPush } = await import("../server/push");
    assert.equal(await sendPush("pushy@example.com", { title: "t", body: "b" }), 0);
    assert.deepEqual(await db.hgetall("push:pushy@example.com"), {});
  } finally {
    pushResult = null;
  }

  assert.equal((await c.post("/api/account/delete", { confirm: true })).status, 200);
});

test("annual Pro plan: uses STRIPE_ANNUAL_PRICE_ID when set, falls back to monthly when unset", async () => {
  const db = new MemoryStore();
  setStoreForTests(db);
  const c = new Client();
  await signIn(c, "annual@example.com");

  const prevAnnual = process.env.STRIPE_ANNUAL_PRICE_ID;
  try {
    delete process.env.STRIPE_ANNUAL_PRICE_ID;
    const cfgUnset = await c.get("/api/config");
    assert.equal(cfgUnset.status, 200);
    assert.equal(cfgUnset.json.paid.annualPrice, null);

    stripeCalls.checkout.length = 0;
    const fallbackCo = await c.post("/api/checkout", { plan: "annual" });
    assert.equal(fallbackCo.status, 200);
    assert.equal(stripeCalls.checkout[0].line_items[0].price, "price_test");
    assert.equal(stripeCalls.checkout[0].metadata.plan, "monthly");

    process.env.STRIPE_ANNUAL_PRICE_ID = "price_annual_test";
    const cfgSet = await c.get("/api/config");
    assert.equal(cfgSet.status, 200);
    assert.deepEqual(cfgSet.json.paid.annualPrice, { amount: 29.99, currency: "usd", interval: "year" });

    stripeCalls.checkout.length = 0;
    const annualCo = await c.post("/api/checkout", { plan: "annual" });
    assert.equal(annualCo.status, 200);
    assert.equal(stripeCalls.checkout[0].line_items[0].price, "price_annual_test");
    assert.equal(stripeCalls.checkout[0].metadata.plan, "annual");
    assert.equal(stripeCalls.checkout[0].subscription_data.metadata.plan, "annual");

    stripeCalls.checkout.length = 0;
    const unknownCo = await c.post("/api/checkout", { plan: "lifetime" });
    assert.equal(unknownCo.status, 200);
    assert.equal(stripeCalls.checkout[0].line_items[0].price, "price_test");
  } finally {
    if (prevAnnual === undefined) delete process.env.STRIPE_ANNUAL_PRICE_ID;
    else process.env.STRIPE_ANNUAL_PRICE_ID = prevAnnual;
  }
});

test("Skimlinks affiliate fallback: exposes skimlinksId in /api/config, wraps non-Amazon URLs, never wraps Amazon", async () => {
  const { setAffiliateConfig, getAffiliateUrl } = await import("../src/utils/affiliate");
  const prevSkim = process.env.SKIMLINKS_PUBLISHER_ID;
  const c = new Client();
  try {
    delete process.env.SKIMLINKS_PUBLISHER_ID;
    const unsetCfg = await c.get("/api/config");
    assert.equal(unsetCfg.status, 200);
    assert.equal(unsetCfg.json.affiliate.skimlinksId, null);

    setAffiliateConfig({ amazonTag: "tester-20", skimlinksId: null });
    assert.equal(getAffiliateUrl("https://www.walmart.com/ip/123"), "https://www.walmart.com/ip/123");

    process.env.SKIMLINKS_PUBLISHER_ID = "12345X67890";
    const setCfg = await c.get("/api/config");
    assert.equal(setCfg.status, 200);
    assert.equal(setCfg.json.affiliate.skimlinksId, "12345X67890");

    setAffiliateConfig({ amazonTag: "tester-20", skimlinksId: "12345X67890" });
    assert.equal(
      getAffiliateUrl("https://www.walmart.com/ip/123"),
      "https://go.skimresources.com/?id=12345X67890&url=https%3A%2F%2Fwww.walmart.com%2Fip%2F123",
    );
    assert.equal(
      getAffiliateUrl("https://www.amazon.com/dp/B000?tag=other-20"),
      "https://www.amazon.com/dp/B000?tag=tester-20",
    );

    setAffiliateConfig({
      amazonTag: "tester-20",
      walmartLinkPrefix: "https://goto.walmart.com/c/1/2/3",
      skimlinksId: "12345X67890",
    });
    assert.equal(
      getAffiliateUrl("https://www.walmart.com/ip/123"),
      "https://goto.walmart.com/c/1/2/3?u=https%3A%2F%2Fwww.walmart.com%2Fip%2F123",
    );
  } finally {
    setAffiliateConfig({});
    if (prevSkim === undefined) delete process.env.SKIMLINKS_PUBLISHER_ID;
    else process.env.SKIMLINKS_PUBLISHER_ID = prevSkim;
  }
});

test("ads.txt is plain text with the AdSense publisher line", async () => {
  const res = await realFetch(base + "/ads.txt");
  assert.equal(res.status, 200);
  const type = res.headers.get("content-type") || "";
  assert.match(type, /text\/plain/);
  assert.match(type, /charset=utf-8/i);
  assert.equal(await res.text(), "google.com, pub-4192645455774507, DIRECT, f08c47fec0942fa0\n");
});

test("weekend pass: one-time checkout grants 48 hours of Pro; monthly stays a subscription", async () => {
  const db = new MemoryStore();
  setStoreForTests(db);
  const c = new Client();
  await signIn(c, "weekend@example.com");
  const prev = process.env.STRIPE_WEEKEND_PASS_PRICE_ID;
  try {
    delete process.env.STRIPE_WEEKEND_PASS_PRICE_ID;
    const unset = await c.get("/api/config");
    assert.equal(unset.json.paid.plans.weekend, false);
    assert.equal(unset.json.paid.weekendPass, null);
    assert.equal(unset.json.paid.plans.monthly, true);

    process.env.STRIPE_WEEKEND_PASS_PRICE_ID = "price_weekend_test";
    const cfg = await c.get("/api/config");
    assert.equal(cfg.json.paid.plans.weekend, true);
    assert.equal(cfg.json.paid.plans.annual, false);
    assert.deepEqual(cfg.json.paid.weekendPass, { amount: 1.99, currency: "usd", interval: null });

    stripeCalls.checkout.length = 0;
    const wk = await c.post("/api/checkout", { plan: "weekend" });
    assert.equal(wk.status, 200, wk.text);
    assert.equal(stripeCalls.checkout[0].mode, "payment");
    assert.equal(stripeCalls.checkout[0].line_items[0].price, "price_weekend_test");
    assert.equal(stripeCalls.checkout[0].metadata.plan, "weekend");
    assert.equal(stripeCalls.checkout[0].subscription_data, undefined);

    stripeCalls.checkout.length = 0;
    const monthly = await c.post("/api/checkout", { plan: "monthly" });
    assert.equal(monthly.status, 200);
    assert.equal(stripeCalls.checkout[0].mode, "subscription");
    assert.equal(stripeCalls.checkout[0].line_items[0].price, "price_test");
    assert.equal(stripeCalls.checkout[0].metadata.plan, "monthly");
    assert.equal(stripeCalls.checkout[0].subscription_data.metadata.plan, "monthly");

    sessionOwner = "weekend@example.com";
    sessionMode = "payment";
    sessionMeta = { plan: "weekend", email: "weekend@example.com" };
    const verified = await c.get("/api/checkout/verify?session_id=cs_test_weekend1");
    assert.equal(verified.status, 200, verified.text);
    assert.equal(verified.json.usage.isPro, true);
    const granted = await db.get<any>("weekend:weekend@example.com");
    assert.equal(granted.sessionId, "cs_test_weekend1");
    assert.ok(granted.expiresAt > Date.now() + 47 * 60 * 60 * 1000);
    assert.ok(granted.expiresAt < Date.now() + 49 * 60 * 60 * 1000);
    assert.equal(await db.get("pro:weekend@example.com"), null);

    await db.set("weekend:weekend@example.com", { ...granted, expiresAt: Date.now() - 1000 });
    assert.equal((await c.get("/api/config")).json.user.isPro, false);

    const now = Date.now();
    const hook = await webhook(c, {
      id: "evt_weekend",
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_weekend_hook",
          mode: "payment",
          payment_status: "paid",
          metadata: { plan: "weekend", email: "weekend@example.com" },
          client_reference_id: "weekend@example.com",
          customer: "cus_w",
        },
      },
    });
    assert.equal(hook.status, 200, hook.text);
    assert.equal((await c.get("/api/config")).json.user.isPro, true);
    const rec = await db.get<any>("weekend:weekend@example.com");
    assert.ok(rec.expiresAt >= now + 48 * 60 * 60 * 1000 - 5000);
    assert.ok(rec.expiresAt <= now + 48 * 60 * 60 * 1000 + 5000);

    const again = await webhook(c, {
      id: "evt_weekend_dup_session",
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_weekend_hook",
          mode: "payment",
          payment_status: "paid",
          metadata: { plan: "weekend" },
          client_reference_id: "weekend@example.com",
          customer: "cus_w",
        },
      },
    });
    assert.equal(again.status, 200);
    assert.equal((await db.get<any>("weekend:weekend@example.com")).expiresAt, rec.expiresAt);

    const ignored = await webhook(c, {
      id: "evt_random_payment",
      type: "checkout.session.completed",
      data: { object: { id: "cs_other", mode: "payment", payment_status: "paid", client_reference_id: "weekend@example.com" } },
    });
    assert.equal(ignored.status, 200);
    assert.equal((await db.get<any>("weekend:weekend@example.com")).expiresAt, rec.expiresAt);
  } finally {
    if (prev === undefined) delete process.env.STRIPE_WEEKEND_PASS_PRICE_ID;
    else process.env.STRIPE_WEEKEND_PASS_PRICE_ID = prev;
  }
});

test("price and coupon emails keep the Amazon associate tag and add eBay partner params", async () => {
  const prev = process.env.EBAY_CAMPAIGN_ID;
  process.env.EBAY_CAMPAIGN_ID = "998877";
  try {
    const alert = { id: "a", productName: "Wool Coat", targetPrice: 40, createdAt: 1 };
    const mail = alertsMod.buildAlertEmail("a@b.co", alert as any, { price: 30, url: "https://www.amazon.com/dp/B001?tag=fake-20" }, "https://x.test");
    assert.match(mail.text, /tag=tester-20/);
    assert.doesNotMatch(mail.text, /tag=fake-20/);
    assert.match(mail.text, /campid=998877/);
    assert.match(mail.text, /customid=swiftscan/);
    assert.match(mail.text, /mkrid=711-53200-19255-0/);
    assert.match(mail.text, /toolid=10001/);
    assert.match(mail.html, /tag=tester-20/);
    assert.match(mail.text, /Amazon Associate/);

    const drops = alertsMod.buildDropsEmail("a@b.co", [{ alert: alert as any, from: 50, to: 30, pct: 40 }], "https://x.test");
    assert.match(drops.text, /tag=tester-20/);
    assert.match(drops.text, /campid=998877/);
    assert.match(drops.text, /customid=swiftscan/);

    const coupons = alertsMod.buildCouponsEmail(
      "a@b.co",
      [
        {
          alert: alert as any,
          coupons: [
            { store: "Amazon", title: "10% off", kind: "code", sourceUrl: "https://www.amazon.com/dp/B002", sourceDomain: "amazon.com" },
            { store: "eBay", title: "Sale", kind: "deal", sourceUrl: "https://www.ebay.com/itm/1", sourceDomain: "ebay.com" },
          ],
        },
      ],
      "https://x.test",
    );
    assert.match(coupons.text, /amazon\.com\/dp\/B002\?tag=tester-20|tag=tester-20/);
    assert.match(coupons.text, /campid=998877/);
    assert.match(coupons.text, /customid=swiftscan/);
    assert.match(coupons.html, /Amazon Associate/);
  } finally {
    if (prev === undefined) delete process.env.EBAY_CAMPAIGN_ID;
    else process.env.EBAY_CAMPAIGN_ID = prev;
  }
});

test("proSource: Apple records say apple, owner accounts say owner", async () => {
  const mon = await import("../server/monetization");
  const { MemoryStore, setStoreForTests } = await import("../server/db");
  const db = new MemoryStore();
  setStoreForTests(db);
  try {
    await db.set("pro:a@example.com", { status: "active", source: "apple", periodEnd: Date.now() + 86400000, updatedAt: 1 });
    assert.equal(await mon.proSourceFor("a@example.com"), "apple");
    await db.set("pro:s@example.com", { status: "active", updatedAt: 1 });
    assert.equal(await mon.proSourceFor("s@example.com"), "stripe");
    assert.equal(await mon.proSourceFor("nobody@example.com"), "pass");
    const prev = process.env.UNLIMITED_EMAILS;
    process.env.UNLIMITED_EMAILS = "owner@example.com";
    if (mon.isUnlimitedEmail("owner@example.com")) assert.equal(await mon.proSourceFor("owner@example.com"), "owner");
    process.env.UNLIMITED_EMAILS = prev;
  } finally {
    setStoreForTests(null);
  }
});

test("watching a rewarded ad adds 3 scans today, once, and only after Google's callback", async () => {
  const c = new Client();
  assert.equal((await c.get("/api/config")).json.usage.limit, 2);
  const tok = await c.post("/api/ads/reward-token");
  assert.equal(tok.status, 200, tok.text);
  assert.equal(tok.json.adUnitId, "ca-app-pub-4192645455774507/1484216754");
  assert.equal((await c.get("/api/config")).json.usage.limit, 2, "nothing until the callback");
  assert.equal((await c.get("/api/config")).json.adReward, true);
  assert.equal((await c.get("/api/config", { "x-vercel-ip-country": "DE" })).json.adReward, false, "no consent screen, so not offered in the EEA");
  assert.equal((await c.post("/api/ads/reward-token", {}, { "x-vercel-ip-country": "GB" })).status, 403);
  const { grantReward } = await import("../server/rewardedAds");
  const s = (await import("../server/db")).getStore()!;
  assert.equal(await grantReward(s, tok.json.token, "tx-api-1"), "granted");
  const cfg = (await c.get("/api/config")).json;
  assert.equal(cfg.usage.limit, 5);
  assert.equal(cfg.usage.remaining, 5);
  assert.equal(cfg.adReward, false, "used for today");
  assert.equal((await c.post("/api/ads/reward-token")).status, 429);
  // unsigned callbacks are refused; the AdMob setup ping (no query) gets 200
  assert.equal((await c.get("/api/ads/reward-callback?custom_data=x&transaction_id=y&signature=zz&key_id=1")).status, 403);
  assert.equal((await c.get("/api/ads/reward-callback")).status, 200);
  assert.equal((await c.get("/app-ads.txt")).text, "google.com, pub-4192645455774507, DIRECT, f08c47fec0942fa0\n");
});
