/** Referral credits: give 5 scans, get 5 scans. No model calls. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";

process.env.VERCEL = "1";
process.env.AUTH_SECRET = "test-auth-secret";
process.env.FREE_SCANS_PER_DAY = "2";
process.env.RESEND_API_KEY = "re_test";
process.env.RESEND_FROM = "SwiftScan <alerts@example.com>";

const { default: app } = await import("../server");
const { MemoryStore, setStoreForTests } = await import("../server/db");
const mono = await import("../server/monetization");
const { hashShort, today } = await import("../server/util");
const { referrerGrant, REFERRAL_BONUS, REFERRAL_MONTHLY_CAP } = await import("../server/referral");

const sent: { to: string[]; text: string }[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: any, init?: any) => {
  if (String(url).startsWith("https://api.resend.com/emails")) {
    sent.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ id: "em_1" }), { status: 200 });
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
  async req(method: string, path: string, body?: any) {
    const cookie = [...this.jar].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await realFetch(base + path, {
      method,
      headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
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
  get = (p: string) => this.req("GET", p);
  post = (p: string, b?: any) => this.req("POST", p, b ?? {});
}

async function signIn(c: Client, email: string, ref?: string) {
  const before = sent.length;
  const r = await c.post("/api/auth/request", { email });
  assert.equal(r.status, 200, r.text);
  const code = sent[before].text.match(/code is (\d{6})/)![1];
  const v = await c.post("/api/auth/verify", { email, code, ...(ref ? { ref } : {}) });
  assert.equal(v.status, 200, v.text);
  return v;
}

beforeEach(() => {
  setStoreForTests(new MemoryStore());
  sent.length = 0;
});

test("referrer grant stops at the monthly cap", () => {
  assert.equal(referrerGrant(0), REFERRAL_BONUS);
  assert.equal(referrerGrant(48), 2);
  assert.equal(referrerGrant(REFERRAL_MONTHLY_CAP), 0);
  assert.equal(referrerGrant(60), 0);
});

test("new accounts get a code, a referral attaches once, and the first scan pays both people", async () => {
  const referrer = new Client();
  await signIn(referrer, "referrer@example.com");
  const mine = await referrer.get("/api/referral");
  assert.equal(mine.status, 200, mine.text);
  assert.match(mine.json.url, /^https:\/\/www\.swiftscan\.store\/\?ref=[a-z0-9]{4,12}$/);
  const code = mine.json.code as string;

  assert.equal((await referrer.post("/api/referral/apply", { code })).json.result, "self");

  const friend = new Client();
  const joined = await signIn(friend, "friend@example.com", code);
  assert.equal(joined.json.referral, "attached");
  assert.equal((await friend.post("/api/referral/apply", { code })).json.result, "already");

  const stranger = new Client();
  const bad = await signIn(stranger, "stranger@example.com", "zzzzzzz");
  assert.equal(bad.json.referral, "invalid");

  const stub = express();
  stub.use(express.json());
  const hit = { success: true, found: true, data: { productName: "Widget", goodPrice: 9.99 } };
  stub.post("/scan", mono.scanQuota, (_req, res) => res.json(hit));
  const srv = http.createServer(stub);
  await new Promise<void>((r) => srv.listen(0, r));
  const scan = async (cookie: string) => {
    const r = await realFetch(`http://127.0.0.1:${(srv.address() as any).port}/scan`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: "{}",
    });
    return { status: r.status, json: await r.json() };
  };
  const cookie = [...friend.jar].map(([k, v]) => `${k}=${decodeURIComponent(v)}`).join("; ");
  const first = await scan(cookie);
  assert.equal(first.status, 200, JSON.stringify(first.json));
  assert.equal(first.json.usage.bonus, REFERRAL_BONUS);
  assert.equal(first.json.usage.limit, 2 + REFERRAL_BONUS);
  assert.equal(first.json.usage.used, 1);
  assert.equal(first.json.usage.remaining, 6);

  const second = await scan(cookie);
  assert.equal(second.json.usage.bonus, REFERRAL_BONUS);
  const referrerAfter = await referrer.get("/api/referral");
  assert.equal(referrerAfter.json.bonus, REFERRAL_BONUS);
  assert.equal(referrerAfter.json.monthEarned, REFERRAL_BONUS);
  const friendAfter = await friend.get("/api/referral");
  assert.equal(friendAfter.json.status, "credited");
  assert.equal(friendAfter.json.canApply, false);

  srv.close();
});

test("a capped referrer does not get another bonus, and the new user still does", async () => {
  const store = new MemoryStore();
  setStoreForTests(store);
  const referrer = new Client();
  await signIn(referrer, "cap@example.com");
  const code = (await referrer.get("/api/referral")).json.code as string;
  await store.set(`ref:month:${hashShort("cap@example.com")}:${today().slice(0, 7)}`, REFERRAL_MONTHLY_CAP);

  const friend = new Client();
  await signIn(friend, "capfriend@example.com", code);
  const stub = express();
  stub.use(express.json());
  stub.post("/scan", mono.scanQuota, (_req, res) => res.json({ success: true, found: true, data: { productName: "Hat", goodPrice: 4 } }));
  const srv = http.createServer(stub);
  await new Promise<void>((r) => srv.listen(0, r));
  const cookie = [...friend.jar].map(([k, v]) => `${k}=${decodeURIComponent(v)}`).join("; ");
  const scanned = await realFetch(`http://127.0.0.1:${(srv.address() as any).port}/scan`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie },
    body: "{}",
  });
  const body = await scanned.json();
  assert.equal(body.usage.bonus, REFERRAL_BONUS);
  assert.equal((await referrer.get("/api/referral")).json.bonus, 0);
  assert.equal((await referrer.get("/api/referral")).json.monthEarned, REFERRAL_MONTHLY_CAP);
  srv.close();
});

test("capture stores a signed cookie that verify can read", async () => {
  const host = new Client();
  await signIn(host, "host@example.com");
  const code = (await host.get("/api/referral")).json.code as string;
  const guest = new Client();
  assert.equal((await guest.post("/api/referral/capture", { code: "!!" })).status, 400);
  assert.equal((await guest.post("/api/referral/capture", { code })).status, 200);
  assert.ok(guest.jar.has("ss_ref"));
  const joined = await signIn(guest, "cookie@example.com");
  assert.equal(joined.json.referral, "attached");
});

test("signing in again does not attach a referral to an existing account", async () => {
  const c = new Client();
  await signIn(c, "old@example.com");
  await c.post("/api/auth/logout");
  const host = new Client();
  await signIn(host, "older-host@example.com");
  const code = (await host.get("/api/referral")).json.code as string;
  const again = await signIn(c, "old@example.com", code);
  assert.equal(again.json.referral, undefined);
  assert.equal((await c.get("/api/referral")).json.appliedCode, null);
});
