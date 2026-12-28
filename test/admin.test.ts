/** Owner dashboard. Run: npm test */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

process.env.VERCEL = "1";
process.env.AUTH_SECRET = "test-auth-secret";
process.env.RESEND_API_KEY = "re_test";
process.env.ADMIN_EMAILS = "owner@example.com";
process.env.GEMINI_API_KEY = "k";
process.env.GEMINI_SEARCH = "1";
process.env.CRON_SECRET = "cron";
process.env.FREE_SCANS_PER_DAY = "50";

const { default: app } = await import("../server");
const { MemoryStore, setStoreForTests } = await import("../server/db");
const { createSessionToken, upsertUser } = await import("../server/auth");
const admin = await import("../server/admin");
const mono = await import("../server/monetization");
const ai = await import("../server/ai");
const { today } = await import("../server/util");

const OWNER = "owner@example.com";
const PAT = "pat@example.com";
let store: InstanceType<typeof MemoryStore>;
let server: http.Server;
let base = "";
const mail: any[] = [];
const realFetch = globalThis.fetch;
const as = (e?: string): Record<string, string> => ({ "content-type": "application/json", ...(e ? { cookie: `ss_sess=${encodeURIComponent(createSessionToken(e))}` } : {}) });
const call = async (method: string, path: string, who?: string, body?: unknown) => {
  const r = await realFetch(base + path, { method, headers: as(who), body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: (await r.json()) as any };
};
const tile = (o: any, label: string) => o.tiles.find((t: any) => t.label === label)?.value;

before(async () => {
  globalThis.fetch = (async (u: any, i?: any) => {
    if (String(u).startsWith("https://api.resend.com")) {
      mail.push(JSON.parse(i.body));
      return new Response("{}", { status: 200 });
    }
    return realFetch(u, i);
  }) as any;
  server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(() => {
  server.close();
  globalThis.fetch = realFetch;
  ai.setAiProvidersForTests(null);
  setStoreForTests(undefined);
});
beforeEach(async () => {
  mail.length = 0;
  store = new MemoryStore();
  setStoreForTests(store);
  await admin.refreshSwitches(true);
  ai.setAiProvidersForTests({ gemini: async () => ({ text: JSON.stringify({ productName: "Red Lamp", brand: "B", msrp: 20, summary: "A lamp." }), response: {} }) });
});

test("every owner page refuses strangers and other signed-in people", async () => {
  await upsertUser(PAT);
  for (const [m, p, b] of [["GET", "/api/admin/overview"], ["GET", `/api/admin/user?email=${PAT}`], ["POST", "/api/admin/user", { email: PAT, action: "grantPro", amount: 9 }], ["POST", "/api/admin/switches", { ads: false }]] as const) {
    assert.equal((await call(m, p, undefined, b)).status, 401, p);
    assert.equal((await call(m, p, PAT, b)).status, 403, p);
  }
  assert.equal(admin.switches().ads, true);
  assert.equal((await mono.planInfo(PAT)).plan, "free");
});

test("counts scans, signups and accounts, and never says who scanned", async () => {
  await store.set("user:early@example.com", { email: "early@example.com", createdAt: 5 }); // before the index existed
  await upsertUser(PAT);
  await upsertUser(PAT);
  assert.equal((await call("POST", "/api/scan", PAT, { textQuery: "red lamp" })).status, 200);
  const { json: o } = await call("GET", "/api/admin/overview?days=7", OWNER);
  assert.equal(tile(o, "Accounts"), "2");
  assert.equal(o.days[0].signups, 1);
  assert.equal(o.split.find((x: any) => x.label === "Search").value, 1);
  assert.equal(o.recent[0].name, "Red Lamp");
  assert.equal(o.recent[0].result, "priced");
  assert.ok(!JSON.stringify(o.recent).includes("pat@"));
  assert.equal(o.days.length, 7);
});

test("give Pro and scans, take the gift back, but never a pass someone bought", async () => {
  await upsertUser(PAT);
  const act = (action: string, amount?: number) => call("POST", "/api/admin/user", OWNER, { email: PAT, action, amount });
  assert.equal((await act("grantPro", 0)).status, 400);
  const given = await act("grantPro", 30);
  assert.equal(given.json.user.plan, "pass");
  assert.ok(given.json.user.until > Date.now() + 29 * 86400_000);
  assert.equal(await mono.weekendPassActive(PAT), true);
  assert.equal((await act("addScans", 10)).json.user.bonusScans, 10);
  assert.equal((await act("removeGrant")).json.user.plan, "free");
  await mono.grantWeekendPass(PAT, { sessionId: "cs_1" });
  assert.equal((await act("removeGrant")).json.user.plan, "pass");
  assert.equal((await call("POST", "/api/admin/user", OWNER, { email: "nobody@example.com", action: "grantPro", amount: 5 })).status, 404);
  assert.match((await call("GET", "/api/admin/overview", OWNER)).json.log.at(-1).what, /30 days of Pro/);
});

test("buying a weekend pass never shortens longer free Pro", async () => {
  await upsertUser(PAT);
  await mono.grantProDays(PAT, 30);
  const rec = await mono.grantWeekendPass(PAT, { sessionId: "cs_2" });
  assert.ok(rec.expiresAt > Date.now() + 29 * 86400_000);
});

test("new accounts are emailed once each, and only when that is on", async () => {
  await upsertUser(PAT);
  await upsertUser(PAT);
  assert.equal(mail.length, 1);
  assert.deepEqual(mail[0].to, [OWNER]);
  assert.match(mail[0].text, /pat@example\.com/);
  await call("POST", "/api/admin/switches", OWNER, { eventEmail: false });
  await upsertUser("sam@example.com");
  assert.equal(mail.length, 1);
});

test("switches take effect: ads, web search and the spending limit", async () => {
  assert.equal((await call("GET", "/api/config")).json.adReward, true);
  await call("POST", "/api/admin/switches", OWNER, { ads: false, webSearch: false });
  assert.equal((await call("GET", "/api/config")).json.adReward, false);
  assert.equal(admin.webSearchAllowed(), false);
  await call("POST", "/api/admin/switches", OWNER, { webSearch: true, dailyLimitUsd: 1 });
  assert.equal(admin.webSearchAllowed(), true);
  await store.set(`stats:${today()}:ai:search_nusd`, 1.2e9);
  await admin.refreshSwitches(true);
  assert.equal(admin.webSearchAllowed(), false);
  assert.equal((await call("POST", "/api/admin/switches", OWNER, { dailyLimitUsd: -4 })).status, 400);
});

test("failing scans email the owner once, only when that is on", async () => {
  ai.setAiProvidersForTests({ gemini: async () => { throw new Error("quota"); } });
  const fail = async (n: number) => { for (let i = 0; i < n; i++) assert.equal((await call("POST", "/api/scan", undefined, { textQuery: `thing ${i}` })).status, 502); };
  await call("POST", "/api/admin/switches", OWNER, { problemEmail: false });
  await fail(6);
  assert.equal(mail.length, 0);
  await call("POST", "/api/admin/switches", OWNER, { problemEmail: true });
  await fail(3);
  assert.equal(mail.length, 1);
  assert.deepEqual(mail[0].to, [OWNER]);
  assert.equal(tile((await call("GET", "/api/admin/overview", OWNER)).json, "Failed scans"), "100%");
});

test("the morning summary is sent once a day, and not when off", async () => {
  await call("POST", "/api/admin/switches", OWNER, { dailyEmail: false });
  assert.equal(await admin.sendDailySummary("https://x.test"), false);
  await call("POST", "/api/admin/switches", OWNER, { dailyEmail: true });
  assert.equal(await admin.sendDailySummary("https://x.test"), true);
  assert.equal(await admin.sendDailySummary("https://x.test"), false);
  assert.equal(mail.length, 1);
});
