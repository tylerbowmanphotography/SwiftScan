/** Two emails, one account. Run: npm test */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

process.env.VERCEL = "1";
process.env.AUTH_SECRET = "test-auth-secret";
process.env.RESEND_API_KEY = "re_test";
process.env.ADMIN_EMAILS = "old@example.com";

const { default: app } = await import("../server");
const { MemoryStore, setStoreForTests } = await import("../server/db");
const { createSessionToken } = await import("../server/auth");
const { accountFor } = await import("../server/linked");
const { isAdminEmail } = await import("../server/stats");
const { deleteAccountData } = await import("../server/account");
const { hmac, hashShort } = await import("../server/util");

const MAIN = "main@example.com";
const OLD = "old@example.com";
let store: InstanceType<typeof MemoryStore>;
let server: http.Server;
let base = "";
const cookie = (e: string) => ({ cookie: `ss_sess=${encodeURIComponent(createSessionToken(e))}`, "content-type": "application/json" });
const call = async (method: string, path: string, headers: Record<string, string>, body?: unknown) => {
  const r = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, headers: r.headers, json: (await r.json()) as any };
};
const item = (id: string, name: string, timestamp: number) => ({ id, timestamp, scanResult: { productName: name } });
const ids = (r: any) => r.json.items.map((i: any) => i.id).sort();

before(async () => {
  server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(() => {
  server.close();
  setStoreForTests(undefined);
  delete process.env.ACCOUNT_ALIASES;
});
beforeEach(async () => {
  process.env.ACCOUNT_ALIASES = `${OLD}=${MAIN}`;
  store = new MemoryStore();
  setStoreForTests(store);
  await store.set(`items:${MAIN}`, [item("m1", "Bag", 5), item("m2", "Shoe", 1)]);
  await store.set(`items:${OLD}`, [item("o1", "Lamp", 2), item("o2", "bag", 1), item("o3", "Shoe", 9)]);
  await store.hset(`alerts:${OLD}`, "a1", { id: "a1", productName: "Lamp", targetPrice: 5, createdAt: 1 });
  await store.sadd("alerts:index", OLD);
});

test("without the setting nothing is linked, and strangers stay strangers", () => {
  assert.equal(accountFor("x@example.com"), "x@example.com");
  assert.equal(isAdminEmail("x@example.com"), false);
  assert.equal(isAdminEmail(MAIN), true);
  delete process.env.ACCOUNT_ALIASES;
  assert.equal(accountFor(OLD), OLD);
  assert.equal(isAdminEmail(MAIN), false);
});

test("both addresses open the same scans and alerts, and the originals are kept", async () => {
  // o2 is an older copy of a product the main account already has.
  assert.deepEqual(ids(await call("GET", "/api/items", cookie(MAIN))), ["m1", "m2", "o1", "o3"]);
  assert.deepEqual(ids(await call("GET", "/api/items", cookie(OLD))), ["m1", "m2", "o1", "o3"]);
  assert.equal((await call("GET", "/api/alerts", cookie(MAIN))).json.alerts.length, 1);
  assert.deepEqual(await store.smembers("alerts:index"), [MAIN]);
  assert.equal((await store.get<any[]>(`items:${OLD}`))!.length, 3);
});

test("a phone saving its own list can't wipe them, and a later delete sticks", async () => {
  const items = (await call("GET", "/api/items", cookie(MAIN))).json.items;
  await call("PUT", "/api/items", cookie(MAIN), { items: [item("m1", "Bag", 5)] });
  assert.deepEqual(ids(await call("GET", "/api/items", cookie(MAIN))), ["m1", "o1", "o3"]);
  await call("PUT", "/api/items", cookie(MAIN), { items });
  await call("PUT", "/api/items", cookie(MAIN), { items: [item("m1", "Bag", 5)] });
  assert.deepEqual(ids(await call("GET", "/api/items", cookie(MAIN))), ["m1"]);
});

test("signing in with the other address needs its own code, then opens the main account", async () => {
  await store.set(`code:${hashShort(OLD, 32)}`, { h: hmac(`code.${OLD}.123456`, 40), a: 0 });
  const headers = { "content-type": "application/json" };
  assert.equal((await call("POST", "/api/auth/verify", headers, { email: MAIN, code: "123456" })).status, 401);
  assert.equal((await call("POST", "/api/auth/verify", headers, { email: OLD, code: "000000" })).status, 401);
  const ok = await call("POST", "/api/auth/verify", headers, { email: OLD, code: "123456" });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.user.email, MAIN);
});

test("deleting the account removes both addresses' data", async () => {
  await deleteAccountData(MAIN);
  assert.equal(await store.get(`items:${OLD}`), null);
  assert.equal(await store.get(`items:${MAIN}`), null);
});
