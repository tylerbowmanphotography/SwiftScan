/** Public price-check pages: slugs, sitemap, and crawlable HTML. */
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

process.env.VERCEL = "1";
process.env.AMAZON_ASSOCIATE_TAG = "auburnfamilyn-20";

import { productSlug, slugifyName, pricePageUrl, publicPriceUrl } from "../src/utils/pricePage";
import { MemoryStore, setStoreForTests } from "../server/db";
import {
  STORE_PAGES,
  PRICE_STALE_MS,
  publishPricePage,
  buildPricePage,
  sharePayload,
  backfillScanCache,
  listPricePageEntries,
  paginateSitemap,
  productUrlset,
  buildSitemapIndex,
  renderPricePage,
  isIndexable,
  relatedPages,
  pageHistory,
  type PricePageRecord,
} from "../server/pricePages";
// @ts-ignore plain JS module
import { STORES, sitemap, robots } from "../scripts/gen-seo.mjs";

const { default: app } = await import("../server");

const hash6 = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 6);

test("slug uses a barcode when we have one, otherwise a stable name slug", () => {
  assert.equal(productSlug("Sony WH-1000XM5", "012345678905"), "012345678905");
  assert.equal(productSlug("Sony WH-1000XM5", "0 12345 67890 5"), "012345678905");
  assert.equal(productSlug("Sony WH-1000XM5", "123"), "sony-wh-1000xm5");
  assert.equal(slugifyName("Sony WH-1000XM5"), "sony-wh-1000xm5");
  assert.equal(slugifyName("Café Müller & Co"), "cafe-muller-and-co");
  assert.equal(slugifyName("A"), null);
  assert.equal(productSlug("  ", ""), null);
  const long = slugifyName("X".repeat(30) + " " + "Y".repeat(80));
  assert.ok(long && long.length <= 80 && !long.endsWith("-"));
  assert.equal(pricePageUrl("012345678905"), "https://www.swiftscan.store/p/012345678905");
  assert.equal(
    publicPriceUrl({ productName: "Sony WH-1000XM5", shareUrl: "https://www.swiftscan.store/p/012345678905" }),
    "https://www.swiftscan.store/p/012345678905",
  );
  assert.equal(publicPriceUrl({ productName: "Sony WH-1000XM5" }), "https://www.swiftscan.store/p/sony-wh-1000xm5");
});

test("sitemap index paginates product urls with lastmod and keeps store pages on the core map", () => {
  assert.deepEqual(
    STORE_PAGES.map((s) => s.slug).sort(),
    STORES.map((s: { slug: string }) => s.slug).sort(),
  );
  const core: string = sitemap();
  for (const s of STORES) assert.ok(core.includes(`/deals/${s.slug}<`) || core.includes(`/deals/${s.slug}</loc>`));
  assert.ok(robots.includes("Allow: /p/") && robots.includes("Disallow: /api/") && robots.includes("Sitemap: https://www.swiftscan.store/sitemap.xml"));
  const rewrites = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8")).rewrites as { source: string; destination: string }[];
  assert.ok(rewrites.some((r) => r.source === "/p/:slug" && r.destination === "/api"));
  assert.ok(rewrites.some((r) => r.source === "/sitemap.xml" && r.destination === "/api"));
  assert.ok(rewrites.some((r) => r.source.startsWith("/sitemap-products") && r.destination === "/api"));

  const entries = [
    { slug: "012345678905", lastmod: "2026-12-01" },
    { slug: "soap-bar", lastmod: "2026-12-14" },
    { slug: "widget-pro", lastmod: "2026-11-02" },
  ];
  const pages = paginateSitemap(entries, 2);
  assert.equal(pages.length, 2);
  const index = buildSitemapIndex(pages.length, ["2026-12-14", "2026-11-02"]);
  assert.match(index, /<sitemapindex /);
  assert.ok(index.includes("https://www.swiftscan.store/sitemap-core.xml"));
  assert.ok(index.includes("https://www.swiftscan.store/sitemap-products-1.xml"));
  assert.ok(index.includes("https://www.swiftscan.store/sitemap-products-2.xml"));
  assert.ok(index.includes("<lastmod>2026-12-14</lastmod>"));
  const xml = productUrlset(pages[0]);
  assert.ok(xml.includes("<loc>https://www.swiftscan.store/p/012345678905</loc><lastmod>2026-12-01</lastmod>"));
  assert.ok(xml.includes("<loc>https://www.swiftscan.store/p/soap-bar</loc><lastmod>2026-12-14</lastmod>"));
  assert.ok(!xml.includes("widget-pro"));
  assert.equal(paginateSitemap([], 2).length, 0);
});

test("price page meta, estimate label, store link, and JSON-LD omit fake offers and ratings", () => {
  const checkedAt = Date.UTC(2026, 11, 1);
  const page: PricePageRecord = {
    slug: "012345678905",
    productName: "Sony WH-1000XM5",
    brand: "Sony",
    category: "Headphones",
    barcode: "012345678905",
    imageUrl: "https://images.example.com/wh1000.jpg",
    summary: "Over-ear headphones.",
    msrp: 399.99,
    goodPrice: 328,
    greatDealPrice: 299,
    low: 278,
    high: 399.99,
    checkedAt,
    pricesAreEstimates: true,
    links: [
      { retailer: "Amazon", price: 328, url: "https://www.amazon.com/s?k=Sony+WH-1000XM5&tag=fake-20" },
      { retailer: "Walmart", price: 340, url: "https://www.walmart.com/search?q=Sony+WH-1000XM5" },
    ],
  };
  const fresh = renderPricePage(page, { now: checkedAt + 60_000, amazonTag: "auburnfamilyn-20" });
  assert.match(fresh, /<title>Sony WH-1000XM5 price check \| SwiftScan<\/title>/);
  assert.match(fresh, /name="description" content="Sony WH-1000XM5: AI estimate /);
  assert.match(fresh, /rel="canonical" href="https:\/\/www\.swiftscan\.store\/p\/012345678905"/);
  assert.match(fresh, /property="og:title" content="Sony WH-1000XM5 price check \| SwiftScan"/);
  assert.match(fresh, /property="og:description" content="[^"]*AI estimate/);
  assert.match(fresh, /property="og:url" content="https:\/\/www\.swiftscan\.store\/p\/012345678905"/);
  assert.match(fresh, /property="og:image" content="https:\/\/www\.swiftscan\.store\/p\/012345678905\/og\.png"/);
  assert.match(fresh, /property="og:image:width" content="1200"/);
  assert.match(fresh, /property="og:image:height" content="630"/);
  assert.match(fresh, /name="twitter:image" content="https:\/\/www\.swiftscan\.store\/p\/012345678905\/og\.png"/);
  assert.match(fresh, /name="twitter:card" content="summary_large_image"/);
  assert.match(fresh, /name="twitter:title"/);
  assert.match(fresh, /name="twitter:description"/);
  assert.ok(fresh.includes(">AI estimate<") || fresh.includes('class="est">AI estimate'));
  assert.ok(fresh.includes("Checked December 1, 2026."));
  assert.ok(!fresh.includes("Refresh price"));
  assert.ok(fresh.includes("Check another price"));
  assert.ok(fresh.includes('<meta name="apple-itunes-app" content="app-id=6823987573">'));
  assert.ok(fresh.includes('href="https://apps.apple.com/app/id6823987573"') && fresh.includes("Get the iPhone app"));
  assert.ok(fresh.includes("tag=auburnfamilyn-20"));
  assert.ok(!fresh.includes("tag=fake-20"));
  assert.match(fresh, /<script type="text\/javascript" src="https:\/\/s\.skimresources\.com\/js\/314907X1803746\.skimlinks\.js"><\/script>\n<\/body>/);
  assert.ok(fresh.includes('skimlinks_exclude: ["amazon.com", "amzn.to"]'));
  assert.ok(fresh.includes('href="/deals/amazon">check this store</a>'));
  assert.ok(fresh.includes('href="/deals/walmart">check this store</a>'));
  assert.match(fresh, /name="robots" content="index,follow"/);

  const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(fresh)![1]);
  assert.equal(ld["@type"], "Product");
  assert.equal(ld.name, "Sony WH-1000XM5");
  assert.equal(ld.gtin12, "012345678905");
  assert.equal(ld.image, "https://images.example.com/wh1000.jpg");
  assert.equal(ld.brand.name, "Sony");
  assert.equal(ld.offers, undefined);
  assert.equal(ld.aggregateRating, undefined);
  assert.ok(JSON.stringify(ld.additionalProperty).includes("AI estimate"));
  assert.doesNotMatch(fresh, /"@type":"Offer"|"@type":"AggregateOffer"/);

  const stale = renderPricePage(page, { now: checkedAt + PRICE_STALE_MS + 1000, amazonTag: "auburnfamilyn-20" });
  assert.ok(stale.includes("Refresh price"));
  assert.ok(stale.includes('href="/?barcode=012345678905"'));
  assert.ok(stale.includes("Checked December 1, 2026."));

  const rated = renderPricePage(
    {
      ...page,
      rating: { rating: 4.6, reviewCount: 12430, source: "Amazon", sourceUrl: "https://www.amazon.com/dp/B0example" },
    },
    { now: checkedAt + 1000 },
  );
  const ratedLd = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(rated)![1]);
  assert.equal(ratedLd.aggregateRating.ratingValue, 4.6);
  assert.equal(ratedLd.aggregateRating.reviewCount, 12430);
  assert.equal(ratedLd.offers, undefined);

  const uncounted = renderPricePage(
    { ...page, rating: { rating: 4.6, source: "Amazon", sourceUrl: "https://www.amazon.com/dp/B0example" } },
    { now: checkedAt + 1000 },
  );
  const uncountedLd = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(uncounted)![1]);
  assert.equal(uncountedLd.aggregateRating, undefined);

  assert.equal(isIndexable({ productName: "X", goodPrice: 1 }), false);
  assert.equal(isIndexable({ productName: "", goodPrice: 5 }), false);
  assert.equal(isIndexable({ productName: "Thing" }), false);
  assert.equal(isIndexable(page), true);
});

test("starRating is aggregateRating only when a source URL and review count are stored", () => {
  const checkedAt = Date.UTC(2026, 11, 14);
  const full = buildPricePage({
    productName: "Sony WH-1000XM5",
    goodPrice: 328,
    starRating: { stars: 4.6, count: 12430, source: "Amazon", sourceUrl: "https://www.amazon.com/dp/B0example" },
  }, "sony-wh-1000xm5", { checkedAt });
  assert.equal(full?.rating?.reviewCount, 12430);
  const html = renderPricePage(full!, { now: checkedAt + 1000 });
  const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1]);
  assert.equal(ld.aggregateRating.ratingValue, 4.6);
  assert.equal(ld.aggregateRating.reviewCount, 12430);
  assert.equal(ld.offers, undefined);

  const noCount = buildPricePage({
    productName: "Sony WH-1000XM5",
    goodPrice: 328,
    starRating: { stars: 4.6, source: "Amazon", sourceUrl: "https://www.amazon.com/dp/B0example" },
  }, "sony-wh-1000xm5", { checkedAt });
  const bare = renderPricePage(noCount!, { now: checkedAt + 1000 });
  const bareLd = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(bare)![1]);
  assert.equal(bareLd.aggregateRating, undefined);

  const noPrice = buildPricePage({
    productName: "Bare Name",
    starRating: { stars: 4.6, count: 10, source: "Amazon", sourceUrl: "https://www.amazon.com/dp/x" },
  }, "bare-name", { checkedAt });
  assert.equal(isIndexable(noPrice!), false);
});

test("backfill turns cached barcodes into pages and skips entries with no price", async () => {
  const store = new MemoryStore();
  await store.set("scancache:v1:b:036000291452", {
    productName: "Cached Soap",
    brand: "Acme",
    goodPrice: 4.5,
    msrp: 6,
    identification: { upc: "036000291452" },
  });
  await store.set("scancache:v1:q:deadbeef", { productName: "No Price Item" });
  await store.set("scancache:v2:b:012345678905", { productName: "Newer Soap", goodPrice: 3 });
  await store.set("scancache:v2:q:noprice", { productName: "No Price Either" });
  assert.equal(await backfillScanCache(store), 2);
  assert.deepEqual((await store.smembers("pricepages:v1")).sort(), ["012345678905", "036000291452"]);
  assert.equal(await backfillScanCache(store), 0);
});

test("publishing dedupes slugs, keeps checked dates on cache hits, and the public page does not spend a scan", async () => {
  const store = new MemoryStore();
  setStoreForTests(store);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    const checkedAt = Date.UTC(2026, 11, 1);
    const first = await sharePayload(
      {
        productName: "Sony WH-1000XM5",
        brand: "Sony",
        goodPrice: 328,
        msrp: 399.99,
        greatDealPrice: 299,
        historicalPriceRange: { lowestEver: 278, averagePrice: 340, highestPrice: 399.99 },
        priceComparison: [
          { retailer: "Amazon", price: 328, url: "https://www.amazon.com/s?k=Sony&tag=fake-20" },
          { retailer: "Walmart", price: 340, url: "https://www.walmart.com/search?q=Sony" },
        ],
        identification: { method: "database", verified: true, upc: "012345678905", imageUrl: "https://images.example.com/wh1000.jpg" },
        rating: 4.9,
      },
      { barcode: "012345678905", checkedAt },
    );
    assert.equal(first.shareUrl, "https://www.swiftscan.store/p/012345678905");

    const again = await sharePayload(
      { productName: "Sony WH-1000XM5", goodPrice: 1, msrp: 2 },
      { barcode: "012345678905", onlyIfMissing: true, checkedAt: Date.UTC(2026, 11, 14) },
    );
    assert.equal(again.shareUrl, first.shareUrl);
    const kept = await store.get<PricePageRecord>("pricepage:v1:012345678905");
    assert.equal(kept?.checkedAt, checkedAt);
    assert.equal(kept?.goodPrice, 328);
    assert.equal(kept?.rating, undefined);

    const clash = await publishPricePage(store, { productName: "A & B", goodPrice: 5 }, { checkedAt });
    const other = await publishPricePage(store, { productName: "A and B", goodPrice: 6 }, { checkedAt });
    assert.equal(clash?.slug, "a-and-b");
    assert.equal(other?.slug, `a-and-b-${hash6("a and b")}`);

    const thin = await sharePayload({ productName: "Mystery Object" }, { checkedAt });
    assert.equal(thin.shareUrl, "https://www.swiftscan.store/p/mystery-object");
    const none = await sharePayload({ productName: " " }, {});
    assert.equal(none.shareUrl, undefined);

    const listed = await listPricePageEntries(store);
    const slugs = listed.map((e) => e.slug);
    assert.ok(slugs.includes("012345678905"));
    assert.ok(slugs.includes("a-and-b"));
    assert.ok(!slugs.includes("mystery-object"));
    assert.equal(listed.find((e) => e.slug === "012345678905")?.lastmod, "2026-12-01");

    const page = await fetch(base + "/p/012345678905");
    const html = await page.text();
    assert.equal(page.status, 200);
    assert.match(html, /<title>Sony WH-1000XM5 price check \| SwiftScan<\/title>/);
    assert.match(html, /rel="canonical" href="https:\/\/www\.swiftscan\.store\/p\/012345678905"/);
    assert.ok(html.includes("tag=auburnfamilyn-20"));
    assert.ok(html.includes('href="/deals/amazon">check this store</a>'));
    assert.ok(html.includes("AI estimate"));
    assert.ok(html.includes("Refresh price"));
    assert.ok(!html.includes("aggregateRating"));
    assert.ok(!String(page.headers.get("set-cookie") || "").includes("ss_q"));

    const thinPage = await fetch(base + "/p/mystery-object");
    assert.equal(thinPage.status, 200);
    assert.match(await thinPage.text(), /noindex/);

    assert.equal((await fetch(base + "/p/does-not-exist")).status, 404);

    const map = await fetch(base + "/sitemap.xml");
    const index = await map.text();
    assert.equal(map.status, 200);
    assert.match(map.headers.get("content-type") || "", /xml/);
    assert.ok(index.includes("https://www.swiftscan.store/sitemap-core.xml"));
    assert.ok(index.includes("https://www.swiftscan.store/sitemap-products-1.xml"));
    assert.ok(!index.includes("mystery-object"));

    const part = await fetch(base + "/sitemap-products-1.xml");
    const urls = await part.text();
    assert.equal(part.status, 200);
    assert.ok(urls.includes("<loc>https://www.swiftscan.store/p/012345678905</loc><lastmod>2026-12-01</lastmod>"));
    assert.ok(!urls.includes("mystery-object"));
    assert.equal((await fetch(base + "/sitemap-products-2.xml")).status, 404);

    const cfg = await fetch(base + "/api/config");
    const usage = await cfg.json();
    assert.equal(usage.usage.used, 0);

    const og = await fetch(base + "/p/012345678905/og.png");
    assert.equal(og.status, 200);
    assert.match(og.headers.get("content-type") || "", /image\/png/);
    const ogBuf = new Uint8Array(await og.arrayBuffer());
    assert.deepEqual(Array.from(ogBuf.slice(0, 4)), [0x89, 0x50, 0x4e, 0x47]);
    assert.equal((await fetch(base + "/p/does-not-exist/og.png")).status, 404);

    const hub = await fetch(base + "/prices");
    const hubHtml = await hub.text();
    assert.equal(hub.status, 200);
    assert.ok(hubHtml.includes('<meta name="apple-itunes-app" content="app-id=6823987573">'));
    assert.ok(hubHtml.includes('/p/012345678905'));
    assert.ok(hubHtml.includes("Sony WH-1000XM5"));
    assert.ok(hubHtml.includes("/tools/ebay-fee-calculator"));
    assert.ok(hubHtml.includes("/tools/reseller-profit-calculator"));
    assert.ok(!hubHtml.includes('/p/mystery-object'));

    const withSkim = renderPricePage(kept!, {
      now: checkedAt + 60_000,
      amazonTag: "auburnfamilyn-20",
      skimlinksId: "99999X11111",
    });
    assert.ok(withSkim.includes("https://www.amazon.com/s?k=Sony&amp;tag=auburnfamilyn-20"));
    assert.ok(withSkim.includes("https://go.skimresources.com/?id=99999X11111&amp;url=https%3A%2F%2Fwww.walmart.com%2Fsearch%3Fq%3DSony"));
    assert.ok(!withSkim.includes("go.skimresources.com/?id=99999X11111&amp;url=https%3A%2F%2Fwww.amazon.com"));
    assert.match(withSkim, /314907X1803746\.skimlinks\.js"><\/script>\n<\/body>/);
    assert.ok(hubHtml.includes("314907X1803746.skimlinks.js"));
    assert.match(hubHtml, /314907X1803746\.skimlinks\.js"><\/script>\n<\/body>/);
  } finally {
    setStoreForTests(undefined);
    await new Promise((resolve) => server.close(() => resolve(undefined)));
  }
});

test("product pages link to related pages in the same category and brand, newest first, never themselves", async () => {
  const db = new MemoryStore();
  const base = { msrp: 100, goodPrice: 80, greatDealPrice: 70, priceComparison: [] } as any;
  const a = await publishPricePage(db, { ...base, productName: "Acme Kettle One", brand: "Acme", category: "Kitchen" }, { checkedAt: 1_000 });
  await publishPricePage(db, { ...base, productName: "Other Toaster", brand: "Other", category: "Kitchen" }, { checkedAt: 3_000 });
  await publishPricePage(db, { ...base, productName: "Acme Drill", brand: "Acme", category: "Tools" }, { checkedAt: 2_000 });
  await publishPricePage(db, { productName: "Unpriced Kettle", brand: "Acme", category: "Kitchen" }, { checkedAt: 4_000 });
  const related = await relatedPages(db, a!);
  assert.deepEqual(related.map((r) => r.name), ["Other Toaster", "Acme Drill"]);
  assert.ok(related.every((r) => !r.recent));
  const html = renderPricePage(a!, { now: 2_000, related });
  assert.match(html, /More Kitchen price checks/);
  assert.match(html, /href="\/p\/other-toaster"/);
  assert.match(html, /href="\/prices">Browse all price checks/);
  assert.doesNotMatch(renderPricePage(a!, { now: 2_000 }), /More Kitchen price checks/);
});

test("product pages show price history only from two or more recorded prices", async () => {
  const db = new MemoryStore();
  const page = await publishPricePage(db, { productName: "History Lamp", msrp: 50, goodPrice: 40 }, { checkedAt: 1_000 });
  assert.equal(await pageHistory(db, page!), null);
  const { observationKey } = await import("../src/utils/priceStats");
  const day = 86_400_000;
  await db.set(`pobs:v1:${observationKey(undefined, "History Lamp")}`, [
    { t: 1 * day, price: 39.99 },
    { t: 4 * day, price: 44 },
    { t: 6 * day, price: 42 },
  ]);
  const history = await pageHistory(db, page!);
  assert.equal(history?.count, 3);
  const html = renderPricePage(page!, { now: 2_000, history });
  assert.match(html, /Price history/);
  assert.match(html, /Across 3 SwiftScan price checks over 5 days/);
  assert.match(html, /\$39\.99/);
  assert.match(html, /not a full store price history/);
});

test("related links group by the broad category and fill up with recent price checks", async () => {
  const db = new MemoryStore();
  const base = { msrp: 100, goodPrice: 80, greatDealPrice: 70 } as any;
  const mixer = await publishPricePage(db, { ...base, productName: "Stand Mixer", brand: "KA", category: "Kitchen Appliances / Small Appliances" }, { checkedAt: 1_000 });
  await publishPricePage(db, { ...base, productName: "Blender", brand: "Vita", category: "Kitchen Appliances" }, { checkedAt: 2_000 });
  await publishPricePage(db, { ...base, productName: "Chocolate", brand: "Cad", category: "Milk chocolates" }, { checkedAt: 3_000 });
  const related = await relatedPages(db, mixer!);
  assert.deepEqual(related.map((r) => [r.name, !!r.recent]), [["Blender", false], ["Chocolate", true]]);
  assert.match(renderPricePage(mixer!, { now: 2_000, related }), /Related price checks/);
  const choc = (await relatedPages(db, (await db.get("pricepage:v1:chocolate"))!)).map((r) => r.recent);
  assert.deepEqual(choc, [true, true]);
  const lonely = await publishPricePage(db, { ...base, productName: "Kite", category: "Toys" }, { checkedAt: 4_000 });
  const rec = await relatedPages(db, lonely!);
  assert.match(renderPricePage(lonely!, { now: 5_000, related: rec }), /Recent price checks/);
});
