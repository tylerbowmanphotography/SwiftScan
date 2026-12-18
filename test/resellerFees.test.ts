import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-ignore plain JS module
import { ebayFee, poshmarkFee, mercariFee, facebookFee, amazonFee, depopFee, whatnotFee, etsyFee, quoteAll, quoteMarketplace, calculatorScript } from "../scripts/resellerFees.mjs";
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

test("depop is 3.3% + $0.45, with an optional 8% or 12% boost", () => {
  const plain = depopFee(40, 8, 0);
  assert.equal(plain.sellingFee, 0);
  assert.equal(plain.processingFee, 2.03);
  assert.equal(plain.boostFee, 0);
  assert.equal(plain.fee, 2.03);
  const legacy = depopFee(40, 8, true);
  assert.equal(legacy.boostFee, 3.2);
  assert.equal(legacy.fee, 5.23);
  const current = depopFee(40, 0, 12);
  assert.equal(current.processingFee, 1.77);
  assert.equal(current.boostFee, 4.8);
  assert.equal(current.fee, 6.57);
  const ownLabel = depopFee(40, 8, 8, true);
  assert.equal(ownLabel.boostFee, 3.84);
  assert.equal(ownLabel.fee, 5.87);
  assert.equal(depopFee(0, 8, 12).fee, 0);
  assert.equal(depopFee(-5, 0, true).fee, 0);
});

test("whatnot is commission on the item plus 2.9% + $0.30 processing", () => {
  const standard = whatnotFee(40, 8, 8);
  assert.equal(standard.commissionFee, 3.2);
  assert.equal(standard.processingFee, 1.69);
  assert.equal(standard.fee, 4.89);
  const coins = whatnotFee(40, 8, 4);
  assert.equal(coins.commissionFee, 1.6);
  assert.equal(coins.fee, 3.29);
  const custom = whatnotFee(40, 0, 10);
  assert.equal(custom.commissionFee, 4);
  assert.equal(custom.processingFee, 1.46);
  assert.equal(custom.fee, 5.46);
  assert.equal(whatnotFee(0, 8).fee, 0);
  assert.equal(whatnotFee(40, 0).commissionPct, 8);
});

test("etsy is the listing, transaction, and processing fees, with optional capped Offsite Ads", () => {
  const plain = etsyFee(40, 8, 0);
  assert.equal(plain.listingFee, 0.2);
  assert.equal(plain.transactionFee, 3.12);
  assert.equal(plain.processingFee, 1.69);
  assert.equal(plain.offsiteFee, 0);
  assert.equal(plain.fee, 5.01);
  assert.equal(etsyFee(40, 8, 15).offsiteFee, 7.2);
  assert.equal(etsyFee(40, 8, 15).fee, 12.21);
  assert.equal(etsyFee(40, 8, 12).offsiteFee, 5.76);
  assert.equal(etsyFee(40, 8, 12).fee, 10.77);
  const capped = etsyFee(1000, 0, 15);
  assert.equal(capped.offsiteFee, 100);
  assert.equal(capped.fee, 195.45);
  assert.equal(etsyFee(0, 8, 15).fee, 0);
});

test("depop, whatnot, and etsy quotes include profit, ROI, margin, verdict, and max buy", () => {
  const depop = quoteMarketplace("depop", { sale: 40, buyerShipping: 8, itemCost: 12, sellerShipping: 0, boostRate: 0 });
  assert.equal(depop.fee, 2.03);
  assert.equal(depop.receive, 45.97);
  assert.equal(depop.net, 33.97);
  assert.equal(depop.roi, 283.1);
  assert.equal(depop.margin, 70.8);
  assert.equal(depop.verdict, "buy");
  assert.equal(depop.maxBuy, 30.64);

  const whatnot = quoteMarketplace("whatnot", { sale: 40, buyerShipping: 8, itemCost: 12, commissionPct: 8 });
  assert.equal(whatnot.fee, 4.89);
  assert.equal(whatnot.net, 31.11);
  assert.equal(whatnot.verdict, "buy");
  assert.equal(whatnot.maxBuy, 28.74);

  const etsy = quoteMarketplace("etsy", { sale: 40, buyerShipping: 8, itemCost: 12, offsitePct: 0 });
  assert.equal(etsy.fee, 5.01);
  assert.equal(etsy.net, 30.99);
  assert.equal(etsy.verdict, "buy");
  assert.equal(etsy.maxBuy, 28.66);

  const negotiate = quoteMarketplace("depop", { sale: 40, buyerShipping: 0, itemCost: 30, boostRate: 0 });
  assert.equal(negotiate.fee, 1.77);
  assert.equal(negotiate.net, 8.23);
  assert.equal(negotiate.verdict, "negotiate");
  const pass = quoteMarketplace("etsy", { sale: 40, buyerShipping: 0, itemCost: 50, offsitePct: 0 });
  assert.equal(pass.verdict, "pass");
  const unknown = quoteMarketplace("whatnot", { sale: 40, buyerShipping: 0, itemCost: null });
  assert.equal(unknown.net, null);
  assert.equal(unknown.verdict, null);
  assert.equal(unknown.roi, null);
  assert.ok(unknown.maxBuy != null);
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
  assert.equal(RESELLER_TOOLS.length, 7);
  const map: string = sitemap();
  const skim = new RegExp(`${SKIMLINKS_SNIPPET.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*</body>`);
  for (const tool of RESELLER_TOOLS) {
    assert.ok(map.includes(`https://www.swiftscan.store/tools/${tool.slug}<`));
    const html: string = toolPage(tool);
    assert.ok(html.includes(`<title>${tool.title}</title>`));
    assert.ok(html.includes(`<meta name="description" content="${tool.description}">`));
    assert.ok(html.includes(`rel="canonical" href="https://www.swiftscan.store/tools/${tool.slug}"`));
    assert.ok(html.includes(`property="og:url" content="https://www.swiftscan.store/tools/${tool.slug}"`));
    assert.ok(html.includes('property="og:title"'));
    assert.ok(html.includes('"@type":"WebApplication"') || html.includes('"@type": "WebApplication"'));
    assert.ok(html.includes("FAQPage"));
    assert.ok(html.includes('id="related-tools"'));
    assert.match(html, skim);
    assert.ok(html.includes("amazon.com") === false || html.includes('skimlinks_exclude: ["amazon.com", "amzn.to"]'));
    assert.ok(html.includes("Scan an item on SwiftScan"));
    assert.ok(html.includes("https://apps.apple.com/app/id6823987573"));
    assert.equal(html.includes("adsbygoogle"), false);
    assert.equal(html.includes("/api/scan"), false);
    for (const other of RESELLER_TOOLS) {
      if (other.slug === tool.slug) continue;
      assert.ok(html.includes(`href="/tools/${other.slug}"`), `${tool.slug} links to ${other.slug}`);
    }
    const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1];
    assert.doesNotThrow(() => new Function(script));
  }
  const compareTool = RESELLER_TOOLS.find((tool) => tool.slug === "reseller-profit-calculator")!;
  const compare = toolPage(compareTool);
  assert.ok(compare.includes("HowTo"));
  assert.ok(compare.includes("Facebook Marketplace"));
  assert.ok(compare.includes("Amazon"));
  const depop = toolPage(RESELLER_TOOLS.find((tool) => tool.slug === "depop-fee-calculator")!);
  assert.ok(depop.includes('id="boost"'));
  assert.ok(depop.includes("8%"));
  assert.ok(depop.includes("12%"));
  assert.ok(depop.includes(">Buy<") || depop.includes("Buy"));
  assert.ok(depop.includes("Profit margin"));
  assert.ok(depop.includes("Max buy price"));
  assert.ok(depop.includes("Scan an item free"));
  const whatnot = toolPage(RESELLER_TOOLS.find((tool) => tool.slug === "whatnot-fee-calculator")!);
  assert.ok(whatnot.includes('id="category"'));
  assert.ok(whatnot.includes('id="commission"'));
  assert.ok(whatnot.includes("Coins"));
  const etsy = toolPage(RESELLER_TOOLS.find((tool) => tool.slug === "etsy-fee-calculator")!);
  assert.ok(etsy.includes('id="offsite"'));
  assert.ok(etsy.includes("15%"));
  assert.ok(etsy.includes("12%"));
  const withAds = toolPage(RESELLER_TOOLS[0], { adsense: { client: "ca-pub-1234567890", slot: "1234567890" } });
  assert.ok(withAds.includes("ca-pub-1234567890"));
  assert.ok(withAds.includes("pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-1234567890"));
  assert.ok(withAds.includes('data-ad-slot="1234567890"'));
  assert.equal(adsenseIds({ VITE_ADSENSE_CLIENT_ID: "nope", VITE_ADSENSE_SLOT_ID: "1" }).client, "");
  assert.equal(calculatorScript().includes("fetch("), false);
});

test("published routes and sitemap-core include Depop, Whatnot, and Etsy", () => {
  const map = readFileSync(new URL("../public/sitemap-core.xml", import.meta.url), "utf8");
  for (const slug of ["depop-fee-calculator", "whatnot-fee-calculator", "etsy-fee-calculator"]) {
    assert.ok(map.includes(`https://www.swiftscan.store/tools/${slug}<`));
    const html = readFileSync(new URL(`../public/tools/${slug}.html`, import.meta.url), "utf8");
    assert.ok(html.includes(`rel="canonical" href="https://www.swiftscan.store/tools/${slug}"`));
    assert.ok(html.includes('property="og:title"'));
    assert.match(html, /314907X1803746\.skimlinks\.js"><\/script>\s*<\/body>/);
    assert.equal(html.includes("/api/scan"), false);
  }
  const ebay = readFileSync(new URL("../public/tools/ebay-fee-calculator.html", import.meta.url), "utf8");
  assert.ok(ebay.includes('href="/tools/depop-fee-calculator"'));
  assert.ok(ebay.includes('href="/tools/whatnot-fee-calculator"'));
  assert.ok(ebay.includes('href="/tools/etsy-fee-calculator"'));
});

test("footer and prices hub link every calculator", () => {
  const footer = readFileSync(new URL("../src/components/Footer.tsx", import.meta.url), "utf8");
  const hub = readFileSync(new URL("../server/pricePages.ts", import.meta.url), "utf8");
  for (const tool of RESELLER_TOOLS) {
    assert.ok(footer.includes(`/tools/${tool.slug}`));
    assert.ok(hub.includes(`/tools/${tool.slug}`));
  }
});
