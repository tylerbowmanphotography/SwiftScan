import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-ignore plain JS module
import { ebayFee, poshmarkFee, mercariFee, facebookFee, amazonFee, quoteAll, quoteMarketplace, calculatorScript } from "../scripts/resellerFees.mjs";
// @ts-ignore plain JS module
import { RESELLER_TOOLS, toolPage, sitemap, adsenseIds } from "../scripts/gen-seo.mjs";
// @ts-ignore plain JS module
import { SKIMLINKS_SNIPPET } from "../scripts/skimlinksSnippet.js";

test("ebay fee is 13.6% plus the per-order fee, and the rate drops after $7,500", () => {
  const small = ebayFee(8, 0);
  assert.equal(small.basis, 8);
  assert.equal(small.perOrder, 0.3);
  assert.equal(small.fee, 1.39);
  const mid = ebayFee(40, 8);
  assert.equal(mid.basis, 48);
  assert.equal(mid.perOrder, 0.4);
  assert.equal(mid.fee, 6.93);
  const big = ebayFee(8000, 0);
  assert.equal(big.fee, Math.round((7500 * 0.136 + 500 * 0.0235 + 0.4) * 100) / 100);
  assert.equal(ebayFee(-5, 0).fee, 0);
});

test("poshmark is $2.95 under $15 and 20% at $15 and up", () => {
  assert.equal(poshmarkFee(14.99).fee, 2.95);
  assert.equal(poshmarkFee(15).fee, 3);
  assert.equal(poshmarkFee(40).fee, 8);
  assert.equal(poshmarkFee(0).fee, 0);
});

test("mercari is 10% of price plus buyer shipping; facebook local pickup is free", () => {
  assert.equal(mercariFee(40, 8).fee, 4.8);
  assert.equal(facebookFee(40, 8, false).fee, 4.8);
  assert.equal(facebookFee(5, 0, false).fee, 0.8);
  assert.equal(facebookFee(40, 8, true).fee, 0);
});

test("amazon presets change the referral fee and do not invent a fee on a $0 sale", () => {
  assert.equal(amazonFee(40, 8, "general").fee, 7.2);
  assert.equal(amazonFee(40, 0, "clothing").fee, 6.8);
  assert.equal(amazonFee(40, 0, "electronics").fee, 3.2);
  assert.equal(amazonFee(40, 0, "media").fee, 7.8);
  assert.equal(amazonFee(40, 0, "individual").fee, 6.99);
  assert.equal(amazonFee(0, 0, "individual").fee, 0);
});

test("the comparison quotes all five marketplaces and ignores Poshmark buyer shipping", () => {
  const rows = quoteAll({ sale: 40, buyerShipping: 8, itemCost: 12, sellerShipping: 0, amazonPreset: "general" });
  assert.deepEqual(rows.map((r: { id: string }) => r.id), ["ebay", "poshmark", "mercari", "facebook", "amazon"]);
  const posh = rows.find((r: { id: string }) => r.id === "poshmark");
  assert.equal(posh.revenue, 40);
  assert.equal(posh.net, 20);
  const local = quoteMarketplace("facebook", { sale: 40, buyerShipping: 8, itemCost: 12, localPickup: true });
  assert.equal(local.fee, 0);
  assert.equal(local.revenue, 40);
  const unknownCost = quoteMarketplace("ebay", { sale: 40, buyerShipping: 0, itemCost: null });
  assert.equal(unknownCost.net, null);
});

test("tool pages are indexable, carry schema, skimlinks, and adsense only when configured", () => {
  assert.equal(RESELLER_TOOLS.length, 4);
  const map: string = sitemap();
  const skim = new RegExp(`${SKIMLINKS_SNIPPET.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*</body>`);
  for (const tool of RESELLER_TOOLS) {
    assert.ok(map.includes(`https://www.swiftscan.store/tools/${tool.slug}<`));
    const html: string = toolPage(tool);
    assert.ok(html.includes(`<title>${tool.title}</title>`));
    assert.ok(html.includes(`<meta name="description" content="${tool.description}">`));
    assert.ok(html.includes(`rel="canonical" href="https://www.swiftscan.store/tools/${tool.slug}"`));
    assert.ok(html.includes('property="og:title"'));
    assert.ok(html.includes('"@type":"WebApplication"') || html.includes('"@type": "WebApplication"'));
    assert.ok(html.includes("FAQPage"));
    assert.match(html, skim);
    assert.ok(html.includes("amazon.com") === false || html.includes('skimlinks_exclude: ["amazon.com", "amzn.to"]'));
    assert.ok(html.includes("Scan an item on SwiftScan"));
    assert.ok(html.includes("https://apps.apple.com/app/id6823987573"));
    assert.equal(html.includes("adsbygoogle"), false);
    assert.equal(html.includes("/api/scan"), false);
    const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1];
    assert.doesNotThrow(() => new Function(script));
  }
  const compare = toolPage(RESELLER_TOOLS[3]);
  assert.ok(compare.includes("HowTo"));
  assert.ok(compare.includes("Facebook Marketplace"));
  assert.ok(compare.includes("Amazon"));
  const withAds = toolPage(RESELLER_TOOLS[0], { adsense: { client: "ca-pub-1234567890", slot: "1234567890" } });
  assert.ok(withAds.includes("ca-pub-1234567890"));
  assert.ok(withAds.includes("pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-1234567890"));
  assert.ok(withAds.includes('data-ad-slot="1234567890"'));
  assert.equal(adsenseIds({ VITE_ADSENSE_CLIENT_ID: "nope", VITE_ADSENSE_SLOT_ID: "1" }).client, "");
  assert.equal(calculatorScript().includes("fetch("), false);
});

test("footer and prices hub link every calculator", () => {
  const footer = readFileSync(new URL("../src/components/Footer.tsx", import.meta.url), "utf8");
  const hub = readFileSync(new URL("../server/pricePages.ts", import.meta.url), "utf8");
  for (const tool of RESELLER_TOOLS) {
    assert.ok(footer.includes(`/tools/${tool.slug}`));
    assert.ok(hub.includes(`/tools/${tool.slug}`));
  }
});
