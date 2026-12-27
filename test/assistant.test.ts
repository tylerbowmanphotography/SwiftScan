/** AI assistant connection: keys, reading scans, price checks. Run: npm test */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

process.env.VERCEL = "1";
process.env.AUTH_SECRET = "test-auth-secret";
process.env.RESEND_API_KEY = "re_test";
process.env.ADMIN_EMAILS = "owner@example.com";
process.env.FREE_SCANS_PER_DAY = "2";
process.env.GEMINI_API_KEY = "test-gemini-key";
process.env.GEMINI_SEARCH = "1";

const { default: app } = await import("../server");
const { MemoryStore, setStoreForTests } = await import("../server/db");
const { createSessionToken } = await import("../server/auth");
const { deleteAssistantData } = await import("../server/assistant");
const ai = await import("../server/ai");

let server: http.Server;
let base = "";
let store: InstanceType<typeof MemoryStore>;
const OWNER = "owner@example.com";
const cookie = (email: string) => ({ cookie: `ss_sess=${encodeURIComponent(createSessionToken(email))}` });
const bearer = (k: string) => ({ authorization: `Bearer ${k}` });
async function call(method: string, path: string, headers: Record<string, string> = {}, body?: unknown) {
  const isRaw = body instanceof Uint8Array;
  const res = await fetch(base + path, { method, headers: { ...(isRaw ? {} : { "content-type": "application/json" }), ...headers }, body: body === undefined ? undefined : isRaw ? (body as any) : JSON.stringify(body) });
  return { status: res.status, json: (await res.json().catch(() => null)) as any };
}
const newKey = async () => (await call("POST", "/api/keys", cookie(OWNER), { name: "Muse" })).json.key as string;
const item = (id: string, name: string, timestamp: number) => ({ id, timestamp, scanResult: { productName: name, brand: "B", msrp: 10, priceComparison: [] } });

const cited = (text: string) => ({ text, candidates: [{ groundingMetadata: { groundingChunks: [{ web: { uri: "https://macys.com/x", title: "macys.com" } }] } }] });
const gemini = async (_m: string, p: any) => {
  if (typeof p.contents !== "string") return { text: JSON.stringify({ productName: "Red Bag", brand: "Acme", confidence: 0.6, summary: "A bag.", msrp: 999 }) };
  if (p.contents.startsWith("Product:")) return { text: '{"prices":[{"retailer":"Macys","price":100,"site":"macys.com"}]}' };
  return cited("Macys has it for $100");
};

before(async () => {
  server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(() => {
  server.close();
  ai.setAiProvidersForTests(null);
  setStoreForTests(undefined);
});
beforeEach(() => {
  store = new MemoryStore();
  setStoreForTests(store);
  process.env.ADMIN_EMAILS = OWNER;
  ai.setAiProvidersForTests({ gemini });
});

test("only the signed-in owner can make keys, and only a hash is stored", async () => {
  assert.equal((await call("POST", "/api/keys", {}, {})).status, 401);
  assert.equal((await call("POST", "/api/keys", cookie("someone@example.com"), {})).status, 403);
  const key = await newKey();
  assert.match(key, /^ssk_/);
  for (const k of await store.keys("*")) {
    const v = JSON.stringify([k, await store.get(k)]);
    assert.ok(!v.includes(key), `key stored in ${k}`);
  }
  const list = await call("GET", "/api/keys", cookie(OWNER));
  assert.equal(list.json.keys.length, 1);
  assert.equal(list.json.keys[0].hash, undefined);
  await newKey();
  await newKey();
  assert.equal((await call("POST", "/api/keys", cookie(OWNER), {})).status, 409);
});

test("the API needs a valid key: no cookie, wrong key, removed key or removed owner", async () => {
  const key = await newKey();
  assert.equal((await call("GET", "/api/v1/scans", cookie(OWNER))).status, 401);
  assert.equal((await call("GET", "/api/v1/scans", bearer("ssk_" + "x".repeat(43)))).status, 401);
  assert.equal((await call("GET", "/api/v1", bearer(key))).status, 200);
  process.env.ADMIN_EMAILS = "else@example.com";
  assert.equal((await call("GET", "/api/v1/scans", bearer(key))).status, 401);
  process.env.ADMIN_EMAILS = OWNER;
  const id = (await call("GET", "/api/keys", cookie(OWNER))).json.keys[0].id;
  assert.equal((await call("POST", "/api/keys/revoke", cookie("someone@example.com"), { id })).status, 403);
  assert.equal((await call("POST", "/api/keys/revoke", cookie(OWNER), { id })).status, 200);
  assert.equal((await call("GET", "/api/v1/scans", bearer(key))).status, 401);
});

test("a key does not open the rest of the account", async () => {
  const key = await newKey();
  for (const [m, p] of [["GET", "/api/items"], ["GET", "/api/alerts"], ["GET", "/api/keys"], ["POST", "/api/keys"], ["POST", "/api/account/delete"]]) {
    assert.ok([401, 403, 503].includes((await call(m, p, bearer(key), m === "GET" ? undefined : { confirm: true })).status), p);
  }
});

test("lists, filters and pages saved scans, and shows only the owner's", async () => {
  const key = await newKey();
  await store.set(`items:${OWNER}`, [item("c", "Red Shoe", 3), item("b", "Blue Bag", 2), item("a", "Red Bag", 1)]);
  await store.set("items:other@example.com", [item("z", "Secret", 9)]);
  const one = await call("GET", "/api/v1/scans?limit=2", bearer(key));
  assert.deepEqual(one.json.scans.map((s: any) => s.id), ["c", "b"]);
  assert.deepEqual((await call("GET", `/api/v1/scans?limit=2&cursor=${one.json.next}`, bearer(key))).json.scans.map((s: any) => s.id), ["a"]);
  assert.equal((await call("GET", "/api/v1/scans?q=red", bearer(key))).json.total, 2);
  assert.equal((await call("GET", "/api/v1/scans/b", bearer(key))).json.scan.name, "Blue Bag");
  assert.equal((await call("GET", "/api/v1/scans/z", bearer(key))).status, 404);
});

const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, 7)]);

test("a glasses photo gets a real price, a deal answer, and lands in history", async () => {
  const key = await newKey();
  const r = await call("POST", "/api/v1/check?price=70", { ...bearer(key), "content-type": "image/jpeg" }, new Uint8Array(jpeg));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.price, { typical: 100, good: null, basis: "found online" });
  assert.equal(r.json.deal.rating, "GREAT");
  assert.match(r.json.say, /^This looks like Red Bag\. Great deal\./);
  assert.equal(r.json.listings[0].store, "Macys");
  const id = r.json.scanId;
  assert.equal((await call("GET", "/api/v1/scans", bearer(key))).json.scans[0].id, id);

  // An app that hasn't seen it yet saves its own list: the glasses scan must survive.
  await call("PUT", "/api/items", cookie(OWNER), { items: [item("a", "Old", 1)] });
  let items = (await call("GET", "/api/items", cookie(OWNER))).json.items;
  assert.deepEqual(items.map((i: any) => i.id), [id, "a"]);
  // Once an app has saved it, deleting it in the app really deletes it.
  await call("PUT", "/api/items", cookie(OWNER), { items });
  await call("PUT", "/api/items", cookie(OWNER), { items: [item("a", "Old", 1)] });
  items = (await call("GET", "/api/items", cookie(OWNER))).json.items;
  assert.deepEqual(items.map((i: any) => i.id), ["a"]);
});

test("base64 and text checks work; save:false keeps it out of history; bad input is refused", async () => {
  const key = await newKey();
  const r = await call("POST", "/api/v1/check", bearer(key), { imageBase64: jpeg.toString("base64"), save: false });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.deal, null);
  assert.match(r.json.say, /Prices found online are around \$100/);
  assert.equal(r.json.scanId, null);
  assert.equal((await call("GET", "/api/v1/scans", bearer(key))).json.total, 0);
  assert.equal((await call("POST", "/api/v1/check", bearer(key), {})).status, 400);
  assert.equal((await call("POST", "/api/v1/check", bearer(key), { query: "bag", price: "free" })).status, 400);
  assert.equal((await call("POST", "/api/v1/check", {}, { query: "bag" })).status, 401);
});

test("checks count against the owner's own scan limit", async () => {
  const key = await newKey();
  const check = () => call("POST", "/api/v1/check", bearer(key), { imageBase64: jpeg.toString("base64"), save: false });
  assert.equal((await check()).status, 200);
  assert.equal((await check()).status, 200);
  const third = await check();
  assert.equal(third.status, 429);
  assert.equal(third.json.code, "FREE_LIMIT_REACHED");
});

test("deleting the account removes its keys", async () => {
  const key = await newKey();
  await deleteAssistantData(OWNER);
  assert.equal((await call("GET", "/api/v1/scans", bearer(key))).status, 401);
});
