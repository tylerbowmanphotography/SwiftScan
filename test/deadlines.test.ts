/**
 * Deadline reminder API: Pro-only, 3 days before the date, one email, soft fallback when Resend is off.
 */
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";

process.env.AUTH_SECRET = "test-auth-secret";
process.env.RESEND_API_KEY = "re_test";
process.env.VERCEL = "1";

const { MemoryStore, setStoreForTests } = await import("../server/db");
const { createSessionToken } = await import("../server/auth");
const { registerDeadlineRoutes, runDeadlineReminders, buildDeadlineEmail, buildPriceDropEmail, priceDropAmount } = await import("../server/deadlines");

function app() {
  const a = express();
  a.use(express.json());
  registerDeadlineRoutes(a);
  return a;
}

function listen(a: express.Express): Promise<{ base: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = http.createServer(a);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolve({
        base: `http://127.0.0.1:${port}`,
        close: () => new Promise((done, reject) => server.close((err) => (err ? reject(err) : done()))),
      });
    });
  });
}

async function put(base: string, body: unknown, email?: string) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (email) headers.cookie = `ss_sess=${encodeURIComponent(createSessionToken(email))}`;
  const res = await fetch(base + "/api/deadline-reminders", { method: "PUT", headers, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

const future = "2099-06-15";
const body = {
  receiptId: "r_abc123",
  kind: "return",
  itemTitle: "Paper towels",
  storeName: "Target",
  deadline: future,
  enabled: true,
};

test("deadline email names the item and does not invent a price", () => {
  const msg = buildDeadlineEmail(
    {
      id: "r_abc123:return",
      receiptId: "r_abc123",
      kind: "return",
      itemTitle: "Paper towels",
      storeName: "Target",
      deadline: "2099-06-15",
      remindOn: "2099-06-12",
      createdAt: 1,
    },
    "https://www.swiftscan.store",
  );
  assert.match(msg.subject, /Paper towels/);
  assert.match(msg.text, /2099-06-15/);
  assert.match(msg.text, /within 3 days/);
  assert.doesNotMatch(msg.text, /\$\d/);
  assert.match(msg.html, /Paper towels/);
});

test("reminder route: sign-in, Pro, save, remove, and a soft fallback when email is off", async () => {
  const db = new MemoryStore();
  setStoreForTests(db);
  const live = await listen(app());
  try {
    const anon = await put(live.base, body);
    assert.equal(anon.status, 401);

    const free = await put(live.base, body, "free@example.com");
    assert.equal(free.status, 403);
    assert.equal(free.json.code, "PRO_REQUIRED");

    await db.set("pro:pro@example.com", { status: "active", updatedAt: 1 });
    const bad = await put(live.base, { ...body, deadline: "yesterday" }, "pro@example.com");
    assert.equal(bad.status, 400);

    const ok = await put(live.base, body, "pro@example.com");
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal(ok.json.saved, true);
    assert.equal(ok.json.reminder.remindOn, "2099-06-12");
    assert.equal(ok.json.reminder.notified, false);

    const sent: string[] = [];
    let sum = await runDeadlineReminders({
      origin: "https://www.swiftscan.store",
      todayYmd: "2099-06-01",
      send: async (m) => {
        sent.push(m.subject);
      },
    });
    assert.equal(sum.sent, 0);
    sum = await runDeadlineReminders({
      origin: "https://www.swiftscan.store",
      todayYmd: "2099-06-12",
      send: async (m) => {
        sent.push(m.to);
      },
    });
    assert.equal(sum.sent, 1);
    assert.deepEqual(sent, ["pro@example.com"]);
    sum = await runDeadlineReminders({
      origin: "https://www.swiftscan.store",
      todayYmd: "2099-06-13",
      send: async () => {
        throw new Error("should not send twice");
      },
    });
    assert.equal(sum.sent, 0);

    const off = await put(live.base, { ...body, enabled: false }, "pro@example.com");
    assert.equal(off.status, 200);
    assert.equal(off.json.removed, true);
    assert.deepEqual(await db.hgetall("deadline-reminders:pro@example.com"), {});

    delete process.env.RESEND_API_KEY;
    const soft = await put(live.base, body, "pro@example.com");
    assert.equal(soft.status, 200);
    assert.equal(soft.json.saved, false);
    assert.equal(soft.json.emailConfigured, false);
    assert.match(soft.json.message, /calendar/i);
    process.env.RESEND_API_KEY = "re_test";
  } finally {
    await live.close();
    setStoreForTests(null);
  }
});

test("price drop only counts at 5% and $1 or more", () => {
  assert.equal(priceDropAmount(100, 96), null);
  assert.equal(priceDropAmount(100, 95), 5);
  assert.equal(priceDropAmount(10, 9.5), null);
  assert.equal(priceDropAmount(10, 9), 1);
  assert.equal(priceDropAmount(0, 5), null);
});

test("price-drop reminders: need a paid price, re-check every 3 days, email once, stop after the deadline", async () => {
  const db = new MemoryStore();
  setStoreForTests(db);
  const live = await listen(app());
  try {
    await db.set("pro:pro@example.com", { status: "active", updatedAt: 1 });
    const drop = { ...body, kind: "pricedrop", itemTitle: "Air fryer", storeName: "Target", deadline: "2099-06-15", brand: "Ninja" };
    assert.equal((await put(live.base, drop, "pro@example.com")).status, 400);
    const ok = await put(live.base, { ...drop, paidPrice: 129.99 }, "pro@example.com");
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal(ok.json.reminder.paidPrice, 129.99);

    const lookups: string[] = [];
    const mails: { subject: string; text: string }[] = [];
    const day = (ymd: string) => new Date(`${ymd}T15:00:00Z`);
    let price = 128;
    const run = (ymd: string) =>
      runDeadlineReminders({
        origin: "https://www.swiftscan.store",
        todayYmd: ymd,
        now: day(ymd),
        estimate: async (name, brand) => {
          lookups.push(`${name}|${brand}`);
          return { price, retailer: "Walmart", url: "https://www.walmart.com/ip/1" };
        },
        send: async (m) => {
          mails.push(m);
        },
      });

    await run("2099-06-01");
    assert.deepEqual(lookups, ["Air fryer|Ninja"]);
    assert.equal(mails.length, 0);
    await run("2099-06-02");
    assert.equal(lookups.length, 1, "no re-check inside 3 days");
    price = 99.99;
    await run("2099-06-04");
    assert.equal(lookups.length, 2);
    assert.equal(mails.length, 1);
    assert.match(mails[0].subject, /Price dropped \$30\.00: Air fryer/);
    assert.match(mails[0].text, /You paid \$129\.99/);
    assert.match(mails[0].text, /until 2099-06-15/);
    assert.match(mails[0].text, /not a live store price/);
    await run("2099-06-08");
    assert.equal(lookups.length, 2, "notified reminders are not checked again");

    await put(live.base, { ...drop, paidPrice: 120 }, "pro@example.com");
    await run("2099-06-20");
    assert.equal(lookups.length, 2, "past the deadline");
    const none = await runDeadlineReminders({ origin: "https://x.test", todayYmd: "2099-06-10", send: async () => {} });
    assert.equal(none.sent, 0, "skipped with no estimator");
  } finally {
    await live.close();
    setStoreForTests(null);
  }
});

test("price-drop email names the drop and the deadline", () => {
  const msg = buildPriceDropEmail(
    { id: "r_x:pricedrop", receiptId: "r_x", kind: "pricedrop", itemTitle: "Lamp", storeName: "Best Buy", deadline: "2099-01-10", remindOn: "2099-01-07", createdAt: 1, paidPrice: 50 },
    { price: 40, retailer: "Amazon", url: "https://www.amazon.com/dp/1" },
    "https://www.swiftscan.store",
  );
  assert.match(msg.subject, /\$10\.00/);
  assert.match(msg.html, /See the price we found/);
  assert.match(msg.text, /store policies vary/);
});
