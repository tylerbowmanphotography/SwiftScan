/**
 * Private connection for an AI assistant (Muse on Tyler's Meta glasses). The owner makes a key on
 * the account screen; the assistant sends it as a Bearer token to /api/v1.
 * Only a hash of the key is stored. A key opens /api/v1 and nothing else: not the account, billing
 * or alerts. Admin accounts only, checked again on every call.
 */
import crypto from "crypto";
import type { Express, Request, Response } from "express";
import { getStore, type Store } from "./db";
import { actAs, readSessionEmail } from "./auth";
import { count, switches } from "./admin";
import { absorbLinked } from "./linked";
import { isAdminEmail } from "./stats";
import { appOrigin, clientIp, hashShort } from "./util";
import { checkSale, saleInputFromScan } from "../src/utils/saleCheck";
import { mergeFoundPrices, needsPriceSearch, type FoundPrices } from "../src/utils/findPrices";

const MAX_KEYS = 3;
const CHECKS_PER_DAY = 200;
const READS_PER_HOUR = 300;
const EXTRA_MAX = 200;

interface KeyRecord { id: string; hash: string; name: string; hint: string; createdAt: number }
interface KeyOwner { email: string; id: string }

const hashKey = (key: string) => crypto.createHash("sha256").update(key).digest("hex");
const keyRow = (hash: string) => `apikey:${hash}`;
const keysOf = (email: string) => `apikeys:${email}`;
const extraKey = (email: string) => `items_extra:${email}`;
const money = (n: number) => (Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`);

export async function createKey(s: Store, email: string, name: string): Promise<{ key: string; record: KeyRecord } | null> {
  if (Object.keys(await s.hgetall(keysOf(email))).length >= MAX_KEYS) return null;
  const key = `ssk_${crypto.randomBytes(32).toString("base64url")}`;
  const record: KeyRecord = { id: crypto.randomBytes(6).toString("hex"), hash: hashKey(key), name, hint: key.slice(-4), createdAt: Date.now() };
  await s.set(keyRow(record.hash), { email, id: record.id } satisfies KeyOwner);
  await s.hset(keysOf(email), record.id, record);
  return { key, record };
}

export async function revokeKey(s: Store, email: string, id: string): Promise<boolean> {
  const rec = (await s.hgetall<KeyRecord>(keysOf(email)))[id];
  if (!rec) return false;
  await s.del(keyRow(rec.hash));
  await s.hdel(keysOf(email), id);
  return true;
}

export async function deleteAssistantData(email: string): Promise<void> {
  const s = getStore();
  if (!s) return;
  for (const id of Object.keys(await s.hgetall(keysOf(email)))) await revokeKey(s, email, id);
  await s.del(extraKey(email));
}

// ---- scans added by the assistant -----------------------------------------------------------
// The apps save their whole list at once, which would wipe a scan they haven't seen yet. New ones
// wait here until an app sends a list that includes them.

export async function withExtraItems(s: Store, email: string, items: any[]): Promise<any[]> {
  const extra = (await s.get<any[]>(extraKey(email))) || [];
  if (!extra.length) return items;
  const have = new Set(items.map((i) => i?.id));
  return [...extra.filter((i) => !have.has(i.id)), ...items].sort((a, b) => (b?.timestamp || 0) - (a?.timestamp || 0));
}

export async function clearSeenExtras(s: Store, email: string, saved: any[]): Promise<void> {
  const extra = (await s.get<any[]>(extraKey(email))) || [];
  if (!extra.length) return;
  const have = new Set(saved.map((i) => i?.id));
  const left = extra.filter((i) => !have.has(i.id));
  if (left.length === extra.length) return;
  if (left.length) await s.set(extraKey(email), left);
  else await s.del(extraKey(email));
}

async function addExtraItem(s: Store, email: string, item: any): Promise<void> {
  const extra = (await s.get<any[]>(extraKey(email))) || [];
  await s.set(extraKey(email), [item, ...extra].slice(0, EXTRA_MAX));
}

// ---- what the assistant gets back -----------------------------------------------------------

function scanSummary(item: any) {
  const r = item?.scanResult || {};
  return {
    id: item?.id,
    date: item?.timestamp ? new Date(item.timestamp).toISOString() : null,
    name: r.productName,
    brand: r.brand,
    category: r.category,
    typicalPrice: r.msrp ?? null,
    goodPrice: r.goodPrice ?? null,
    bookmarked: !!item?.isBookmarked,
    ...(item?.userNotes ? { notes: item.userNotes } : {}),
  };
}

const listings = (r: any) =>
  (r?.priceComparison || [])
    .filter((p: any) => typeof p?.price === "number")
    .map((p: any) => ({ store: p.retailer, price: p.price, kind: p.dealTag || "AI estimate", url: p.url }));

export function checkAnswer(r: any, yourPrice: number | null, scanId: string | null) {
  const sale = yourPrice ? checkSale({ ...saleInputFromScan(r), tagPrice: yourPrice }) : null;
  const real = r.priceSearch === "found";
  const guessedName = r.identification?.method === "photo";
  const priceLine =
    typeof r.msrp === "number"
      ? `${real ? "Prices found online are around" : "I estimate it usually costs around"} ${money(r.msrp)}${typeof r.goodPrice === "number" ? `, and a good price is ${money(r.goodPrice)} or less` : ""}.`
      : "I couldn't find a price for this exact item.";
  return {
    success: true,
    say: `${guessedName ? "This looks like" : "This is"} ${r.productName}. ${sale ? `${sale.headline}. ${sale.detail}` : priceLine}`,
    product: { name: r.productName, brand: r.brand, category: r.category, identifiedBy: r.identification?.method, verified: !!r.identification?.verified, confidence: r.confidence ?? null },
    price: { typical: r.msrp ?? null, good: r.goodPrice ?? null, basis: real ? "found online" : typeof r.msrp === "number" ? "AI estimate" : "none found" },
    yourPrice,
    deal: sale ? { rating: sale.verdict, headline: sale.headline, detail: sale.detail } : null,
    listings: listings(r),
    advice: r.priceAdvice,
    scanId,
  };
}

const GUIDE = (origin: string) => ({
  name: "SwiftScan assistant API",
  about: "SwiftScan is a price checker: it names a product from a photo, barcode or text and looks up what it costs. It does not scan documents.",
  auth: "Authorization: Bearer <key made on the SwiftScan account screen>",
  endpoints: {
    "POST /api/v1/check": {
      body: "JSON with one of imageBase64 (JPEG, PNG or WebP), barcode or query. Optional: price (what the store is asking, in USD), save (false to keep it out of history). Or send the image itself with Content-Type image/jpeg and ?price=",
      returns: "say (a sentence to read aloud), product, price, deal, listings, scanId. Allow up to 60 seconds. Keep the request under 4 MB.",
    },
    "GET /api/v1/scans": "Saved scans, newest first. ?limit=1-50 and ?cursor= from the last answer's next. ?q= filters by name or brand.",
    "GET /api/v1/scans/:id": "One saved scan in full. Photos are not stored on the server.",
  },
  limits: { checksPerDay: CHECKS_PER_DAY, readsPerHour: READS_PER_HOUR },
  url: `${origin}/api/v1`,
});

export function registerAssistantRoutes(app: Express, lookUpPrices: (name: string, brand: string, deadline: number) => Promise<FoundPrices & { complete: boolean }>) {
  // ---- the owner's side: make and remove keys (signed in, admin only) ----
  const owner = (req: Request, res: Response): string | null => {
    const email = getStore() ? readSessionEmail(req) : null;
    if (email && isAdminEmail(email)) return email;
    res.status(email ? 403 : 401).json({ success: false, error: email ? "Not allowed." : "Sign in first." });
    return null;
  };
  const publicKey = ({ hash: _h, ...k }: KeyRecord) => k;
  const run = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    fn(req, res).catch((err: any) => {
      console.error("Assistant API error:", err?.message || err);
      if (!res.headersSent) res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
    });
  };

  app.get(["/api/keys", "/api/keys/"], run(async (req, res) => {
    const email = owner(req, res);
    if (!email) return;
    const keys = Object.values(await getStore()!.hgetall<KeyRecord>(keysOf(email))).sort((a, b) => b.createdAt - a.createdAt);
    res.json({ success: true, keys: keys.map(publicKey) });
  }));
  app.post(["/api/keys", "/api/keys/"], run(async (req, res) => {
    const email = owner(req, res);
    if (!email) return;
    const name = String(req.body?.name || "").trim().slice(0, 40) || "Assistant";
    const made = await createKey(getStore()!, email, name);
    if (!made) return res.status(409).json({ success: false, error: `You can have ${MAX_KEYS} keys. Remove one first.` });
    res.json({ success: true, key: made.key, record: publicKey(made.record) });
  }));
  app.post(["/api/keys/revoke", "/api/keys/revoke/"], run(async (req, res) => {
    const email = owner(req, res);
    if (!email) return;
    const ok = await revokeKey(getStore()!, email, String(req.body?.id || ""));
    res.status(ok ? 200 : 404).json(ok ? { success: true } : { success: false, error: "That key is already gone." });
  }));

  // ---- the assistant's side ----
  const assistant = async (req: Request, res: Response): Promise<string | null> => {
    const s = getStore();
    const key = /^Bearer\s+(ssk_[\w-]{20,100})$/i.exec(String(req.headers.authorization || ""))?.[1];
    const who = s && key ? await s.get<KeyOwner>(keyRow(hashKey(key))) : null;
    if (who && !switches().assistant) {
      res.status(503).json({ success: false, error: "The owner has paused this connection." });
      return null;
    }
    if (!who || !isAdminEmail(who.email)) {
      if (s && (await s.incr(`rl:apikey:${hashShort(clientIp(req))}`, 3600)) > 60) res.status(429).json({ success: false, error: "Too many attempts. Try again later." });
      else res.status(401).json({ success: false, error: "Missing or invalid key." });
      return null;
    }
    return who.email;
  };
  const limited = async (res: Response, email: string, kind: string, max: number, ttl: number) => {
    if ((await getStore()!.incr(`rl:v1:${kind}:${hashShort(email)}`, ttl)) <= max) return false;
    res.status(429).json({ success: false, error: "Limit reached for this key. Try again later." });
    return true;
  };

  app.get(["/api/v1", "/api/v1/"], run(async (req, res) => {
    if (await assistant(req, res)) res.json({ success: true, ...GUIDE(appOrigin(req)) });
  }));

  const allItems = async (email: string) => {
    const s = getStore()!;
    await absorbLinked(email);
    return withExtraItems(s, email, (await s.get<any[]>(`items:${email}`)) || []);
  };
  app.get(["/api/v1/scans", "/api/v1/scans/"], run(async (req, res) => {
    const email = await assistant(req, res);
    if (!email || (await limited(res, email, "read", READS_PER_HOUR, 3600))) return;
    const limit = Math.min(50, Math.max(1, Math.trunc(Number(req.query.limit)) || 20));
    const from = Math.max(0, Math.trunc(Number(req.query.cursor)) || 0);
    const q = String(req.query.q || "").trim().toLowerCase();
    const items = (await allItems(email)).filter((i) => !q || `${i?.scanResult?.productName} ${i?.scanResult?.brand}`.toLowerCase().includes(q));
    res.json({ success: true, total: items.length, scans: items.slice(from, from + limit).map(scanSummary), next: from + limit < items.length ? String(from + limit) : null });
  }));
  app.get(["/api/v1/scans/:id", "/api/v1/scans/:id/"], run(async (req, res) => {
    const email = await assistant(req, res);
    if (!email || (await limited(res, email, "read", READS_PER_HOUR, 3600))) return;
    const item = (await allItems(email)).find((i) => i?.id === req.params.id);
    if (!item) return res.status(404).json({ success: false, error: "No scan with that id." });
    const r = item.scanResult || {};
    res.json({ success: true, scan: { ...scanSummary(item), summary: r.summary, advice: r.priceAdvice, verdict: r.verdict, specs: r.keySpecs || [], listings: listings(r), upc: r.identification?.upc ?? null } });
  }));

  // A check is an ordinary scan as the key's owner, then the price search, then the deal answer.
  app.post(["/api/v1/check", "/api/v1/check/"], (req, res, next) => {
    run(async () => {
      const started = Date.now();
      const email = await assistant(req, res);
      if (!email || (await limited(res, email, "check", CHECKS_PER_DAY, 86400))) return;
      const raw = Buffer.isBuffer(req.body) ? req.body : null;
      const b = raw ? {} : req.body || {};
      const mimeType = raw ? String(req.headers["content-type"]).split(";")[0] : b.mimeType;
      const image = raw?.length ? raw.toString("base64") : b.imageBase64;
      const barcode = String(b.barcode || "").trim();
      const textQuery = String(b.query || "").trim().slice(0, 200);
      if (!image && !barcode && !textQuery) return res.status(400).json({ success: false, error: "Send imageBase64, barcode or query." });
      const asked = b.price ?? req.query.price;
      const price = asked == null || asked === "" ? null : Number(String(asked).replace(/[$,\s]/g, ""));
      if (price !== null && !(price > 0 && price <= 100_000)) return res.status(400).json({ success: false, error: "price must be a dollar amount above 0." });
      const save = b.save !== false && req.query.save !== "false";

      const send = res.json.bind(res);
      (res as any).json = (body: any) => {
        finish(body).then(send, (err) => {
          console.error("Assistant check failed:", err?.message || err);
          res.status(500);
          send({ success: false, error: "Something went wrong. Please try again." });
        });
        return res;
      };
      const finish = async (body: any) => {
        if (!body?.success || !body?.data) {
          const { usage: _u, upgrade: _p, ...rest } = body || {};
          return body?.found === false ? { ...rest, success: true, say: "I couldn't identify that barcode. Try a photo of the front of the item." } : rest;
        }
        let { pricesPending, ...r } = body.data;
        const deadline = started + 54_000;
        if (needsPriceSearch({ ...r, pricesPending }) && deadline - Date.now() > 10_000) {
          const found = await lookUpPrices(r.productName, r.brand || "", deadline).catch(() => null);
          if (found && (found.prices.length || found.complete)) r = mergeFoundPrices(r, found);
        }
        let id: string | null = null;
        if (save) {
          id = `glasses_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
          await addExtraItem(getStore()!, email, { id, timestamp: Date.now(), scanResult: r, scanType: image ? "camera" : barcode ? "barcode" : "search", isBookmarked: false });
        }
        return checkAnswer(r, price, id);
      };
      await count("assistant");
      actAs(req, email);
      req.body = image ? { imageBase64: image, mimeType, priceLookup: true } : barcode ? { barcode } : { textQuery };
      req.url = "/api/scan";
      next();
    })(req, res);
  });
}
