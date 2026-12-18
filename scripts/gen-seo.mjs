// Generates the crawlable store pages (public/deals/<store>.html), public/sitemap-core.xml and public/robots.txt.
// /sitemap.xml itself is a sitemap index served by the API (product pages are added there).
// Run: node scripts/gen-seo.mjs   (also runs as part of `npm run vercel-build`)
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { SKIMLINKS_SNIPPET } from "./skimlinksSnippet.js";
import { amazonPresets, calculatorScript, quoteLines, quoteMarketplace } from "./resellerFees.mjs";

const SITE = "https://www.swiftscan.store";
const APP_STORE = "https://apps.apple.com/app/id6823987573";

export const STORES = [
  { name: "Amazon", slug: "amazon", note: "Amazon shows many discounts as clip coupons on the product page, so check for a coupon box under the price." },
  { name: "Walmart", slug: "walmart", note: "Walmart often runs rollbacks and online-only sales, so the same item can cost less in the app than in the store." },
  { name: "Target", slug: "target", note: "Target Circle offers and weekly ad deals change often, and many only apply when you check out with a Circle account." },
  { name: "Best Buy", slug: "best-buy", note: "Best Buy matches many prices and posts open-box and member deals that never show up as promo codes." },
  { name: "Home Depot", slug: "home-depot", note: "Home Depot sales are often bundle or appliance deals, and some only apply in store or on a minimum spend." },
  { name: "Lowe's", slug: "lowes", note: "Lowe's runs rotating weekly sales and gives extra savings to account holders and credit card users." },
  { name: "Costco", slug: "costco", note: "Costco coupons are member-only and short, so check the dates before you drive there." },
  { name: "Kohl's", slug: "kohls", note: "Kohl's stacks percent-off codes with Kohl's Cash, and the best offers usually have an end date within days." },
  { name: "Nike", slug: "nike", note: "Nike discounts the most on past-season items in the sale section, and member codes are usually the only ones that work." },
  { name: "Apple", slug: "apple", note: "Apple rarely discounts its own products, so savings usually come from refurbished stock, education pricing or trade-ins." },
];

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function storePage(s) {
  const title = `${s.name} coupons and promo codes | SwiftScan`;
  const desc = `Current ${s.name} coupons, promo codes and sales found on the web, plus how to check if a ${s.name} deal is really a good price. Not guaranteed.`;
  const url = `${SITE}/deals/${s.slug}`;
  const others = STORES.filter((o) => o.slug !== s.slug).map((o) => `<a href="/deals/${o.slug}">${esc(o.name)}</a>`).join(" · ");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${url}">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${url}"><meta property="og:type" content="website">
<meta name="theme-color" content="#db2777"><meta name="robots" content="index,follow">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<style>
:root{--bg:#f8fafc;--fg:#1e293b;--muted:#475569;--card:#fff;--line:#e2e8f0;--brand:#be185d}
@media(prefers-color-scheme:dark){:root{--bg:#070b19;--fg:#e2e8f0;--muted:#94a3b8;--card:#0b1124;--line:rgba(255,255,255,.09);--brand:#f9a8d4}}
*{box-sizing:border-box}
body{margin:0;font-family:ui-sans-serif,-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",Roboto,sans-serif;line-height:1.7;color:var(--fg);background:var(--bg)}
.bar{border-bottom:1px solid var(--line);background:var(--card)}
.bar div{max-width:760px;margin:0 auto;padding:14px 20px;display:flex;align-items:center;justify-content:space-between}
.brand{font-weight:900;font-size:20px;letter-spacing:-.02em;color:var(--fg);text-decoration:none}.brand span{color:var(--brand)}
.back{font-weight:700;font-size:14px;text-decoration:none;color:var(--brand)}
main{max-width:760px;margin:28px auto 64px;padding:28px 22px 36px;background:var(--card);border:1px solid var(--line);border-radius:24px}
@media(max-width:800px){main{margin:16px 12px 48px;padding:22px 18px}}
h1{font-size:32px;line-height:1.15;letter-spacing:-.025em;font-weight:900;margin:0 0 8px}
h2{font-size:19px;margin:28px 0 6px}
p,li{font-size:16px}small{color:var(--muted)}a{color:var(--brand)}
.deal{border:1px solid var(--line);border-radius:16px;padding:14px 16px;margin:10px 0}
.deal b{display:block}.code{display:inline-block;margin-top:6px;border:2px dashed var(--brand);border-radius:8px;padding:2px 10px;font-family:ui-monospace,Menlo,monospace;font-weight:800}
.cta{display:inline-block;margin:6px 8px 0 0;padding:10px 16px;border-radius:12px;background:#db2777;color:#fff;font-weight:800;text-decoration:none}
:focus-visible{outline:2px solid #db2777;outline-offset:2px}
</style></head><body>
<header class="bar"><div><a class="brand" href="/">Swift<span>Scan</span></a><a class="back" href="/deals">All stores</a></div></header>
<main>
<h1>${esc(s.name)} coupons and promo codes</h1>
<p>${esc(s.note)}</p>
<h2>Current ${esc(s.name)} deals</h2>
<div id="deals"><p><small>Searching the web for ${esc(s.name)} deals…</small></p></div>
<noscript><p>Turn on JavaScript to see live ${esc(s.name)} deals, or <a href="/deals">open the deals page</a>.</p></noscript>
<p><small>Found on the web and not guaranteed. Check the terms at the store before you buy. SwiftScan does not pay cash back on these.</small></p>
<h2>Is a ${esc(s.name)} deal really a good price?</h2>
<p>A big "percent off" can sit on top of an inflated list price. SwiftScan estimates what an item is worth from a photo or barcode, and checks whether a sale price beats it. Prices are SwiftScan's estimates, not live store prices.</p>
<a class="cta" href="/black-friday">Check a sale price</a><a class="cta" href="${APP_STORE}">Get the iPhone app</a>
<h2>Other stores</h2>
<p>${others}</p>
</main>
<script>
fetch(${JSON.stringify('/api/deals?store=' + encodeURIComponent(s.name).replace(/'/g, '%27'))}).then(function(r){return r.json()}).then(function(d){
  var el=document.getElementById('deals');
  if(!d||!d.coupons||!d.coupons.length){el.textContent=${JSON.stringify('No current ' + s.name + ' coupons found right now. Check back soon.')};return}
  el.innerHTML='';
  d.coupons.forEach(function(c){
    var div=document.createElement('div');div.className='deal';
    var b=document.createElement('b');b.textContent=c.title;div.appendChild(b);
    var s=document.createElement('small');s.textContent=(c.expires?'Ends '+c.expires+' · ':'')+'Found on '+c.sourceDomain;div.appendChild(s);
    if(c.code){var k=document.createElement('div');var cd=document.createElement('span');cd.className='code';cd.textContent=c.code;k.appendChild(cd);div.appendChild(k)}
    var a=document.createElement('a');a.href=c.sourceUrl;a.target='_blank';a.rel='noopener noreferrer sponsored';a.textContent='View deal';var w=document.createElement('div');w.appendChild(a);div.appendChild(w);
    el.appendChild(div);
  });
}).catch(function(){document.getElementById('deals').innerHTML='<p>Deals could not load right now.</p>'});
</script>
${SKIMLINKS_SNIPPET}
</body></html>
`;
}

export const RESELLER_TOOLS = [
  {
    slug: "ebay-fee-calculator",
    mode: "ebay",
    name: "eBay fee calculator",
    title: "eBay Fee Calculator | Seller Fees and Net Profit | SwiftScan",
    description: "Estimate eBay final value fees (13.6% up to $7,500, plus the per-order fee) and your net profit. Free in the browser, then scan the item with SwiftScan.",
    h1: "eBay fee calculator",
    lead: "Estimate the final value fee and what you keep on an eBay sale. The math runs in your browser. It does not check a live price and it does not use AI.",
    showShip: true,
    faqs: [
      { q: "How does eBay calculate the final value fee?", a: "For most US categories eBay charges 13.6% of the total sale up to $7,500 (item price plus shipping you collect from the buyer) and 2.35% on the portion above $7,500, plus a per-order fee of $0.30 when that total is $10 or less or $0.40 when it is over $10." },
      { q: "Does this include eBay insertion fees or sales tax?", a: "No. The first 250 listings a month are typically free, and this calculator leaves insertion fees, promoted listings, store subscriptions, and sales tax out. eBay can also charge the percentage on sales tax. Confirm the fee table for your category before you list." },
      { q: "How do I check what the item is worth before I list it?", a: "Scan the barcode or a photo in SwiftScan. You get an estimated resale value, then you can drop that number into this calculator as the sale price." },
    ],
  },
  {
    slug: "poshmark-fee-calculator",
    mode: "poshmark",
    name: "Poshmark fee calculator",
    title: "Poshmark Fee Calculator | 20% Seller Fee and Profit | SwiftScan",
    description: "See what Poshmark keeps on a sale: $2.95 under $15, or 20% at $15 and up. Free profit calculator, then scan thrift finds with SwiftScan.",
    h1: "Poshmark fee calculator",
    lead: "Poshmark keeps a flat $2.95 when the sale is under $15 and 20% of the item price at $15 and above. The buyer pays the shipping label, so that label is not part of your fee.",
    showShip: false,
    faqs: [
      { q: "What is the Poshmark seller fee?", a: "On a US sale under $15, Poshmark charges $2.95. At $15 and above, Poshmark charges 20% of the item price. There is no separate listing fee in this estimate." },
      { q: "Does the seller pay for Poshmark shipping?", a: "The buyer pays Poshmark's prepaid label. This calculator does not add that label to your fee or to the money you receive. If you offer a shipping discount you pay yourself, enter it as shipping you pay." },
      { q: "Can the fee be more than the sale price?", a: "Yes. A sale under $15 still costs $2.95, so a very low price can net less than zero. The calculator shows that instead of hiding it." },
    ],
  },
  {
    slug: "mercari-fee-calculator",
    mode: "mercari",
    name: "Mercari fee calculator",
    title: "Mercari Fee Calculator | 10% Selling Fee and Profit | SwiftScan",
    description: "Estimate Mercari's 10% selling fee on the item price plus buyer-paid shipping, and the net profit you keep. Free, instant, and no account required.",
    h1: "Mercari fee calculator",
    lead: "Mercari charges sellers 10% of the item price plus buyer-paid shipping on current US listings. Listing is free. The buyer's separate protection fee is not taken out of your payout in this estimate.",
    showShip: true,
    faqs: [
      { q: "What fee does Mercari charge sellers?", a: "For listings using the fee structure in place since January 6, 2025, Mercari charges a 10% selling fee on the item price plus shipping the buyer pays. There is no extra payment-processing fee in this estimate." },
      { q: "Who pays the Mercari buyer protection fee?", a: "The buyer pays Mercari's buyer protection fee on top of your price. It is not subtracted from the seller payout in this calculator." },
      { q: "What if I offer free shipping?", a: "Leave buyer-paid shipping at zero and put the label you buy into shipping you pay. The 10% fee then applies to the item price only, and the label comes out of your profit." },
    ],
  },
  {
    slug: "reseller-profit-calculator",
    mode: "compare",
    name: "Reseller profit calculator",
    title: "Reseller Profit Calculator | eBay, Poshmark, Mercari, Facebook, Amazon | SwiftScan",
    description: "Compare estimated seller fees and net profit for one item on eBay, Poshmark, Mercari, Facebook Marketplace, and Amazon. Free side-by-side calculator from SwiftScan.",
    h1: "Reseller profit calculator",
    lead: "Enter one sale and see estimated fees and net profit side by side on eBay, Poshmark, Mercari, Facebook Marketplace, and Amazon. Nothing is sent to a server. SwiftScan does not look up a live price here.",
    showShip: true,
    compare: true,
    faqs: [
      { q: "Which marketplaces does this compare?", a: "eBay, Poshmark, Mercari, Facebook Marketplace, and Amazon. Each row uses that marketplace's published US selling fee. Facebook local pickup is $0 when you check that box. Amazon starts at 15% for most categories and you can switch the category preset." },
      { q: "Why is Poshmark different when I add shipping?", a: "Shipping you charge the buyer is added to the fee basis on eBay, Mercari, Facebook shipped checkout, and Amazon. Poshmark's seller fee is only on the item price because the buyer pays Poshmark's label." },
      { q: "Are these the exact fees I will pay?", a: "No. Category exceptions, sales tax, ads, store plans, and payment holds change the real fee. Use this to compare the usual cost, then confirm on the marketplace. Scan the item in SwiftScan when you want an estimated resale value to type in as the sale price." },
    ],
    howTo: [
      { name: "Enter the sale price", text: "Type the price you expect a buyer to pay for the item." },
      { name: "Add shipping and what you paid", text: "Add shipping the buyer pays, the label you pay, and what the item cost you. Leave cost blank if you only want the fee." },
      { name: "Compare net profit", text: "Read the estimated fee, payout, and net profit for eBay, Poshmark, Mercari, Facebook Marketplace, and Amazon. The highest net is called out under the list." },
    ],
  },
  {
    slug: "depop-fee-calculator",
    mode: "depop",
    extra: "depop",
    name: "Depop fee calculator",
    title: "Depop Fee Calculator | US Seller Fees and Net Profit | SwiftScan",
    description: "Estimate US Depop fees: no selling fee, 3.3% + $0.45 Depop Payments, and optional Boosted Listings at 8% or 12%. See net profit, ROI, margin, and a buy verdict.",
    h1: "Depop fee calculator",
    lead: "US sellers pay no Depop selling fee. Depop Payments is 3.3% + $0.45 of the item price plus shipping. Add the optional Boosted Listings fee only when the sale came from a boost. The math runs in your browser.",
    showShip: true,
    paidLabel: "Shipping and supplies you pay",
    exampleNote: "Example for a $40 item, $8 shipping charged to the buyer, and a $12 cost. Boost is off. Shipping and supplies you pay are $0.",
    pitch: true,
    faqs: [
      { q: "What fee does a US Depop seller pay?", a: "There is no Depop selling fee for US sellers. Depop Payments charges 3.3% + $0.45 on the item price plus shipping and any sales tax. This calculator uses the item price and the shipping you type, and leaves sales tax out." },
      { q: "How do Boosted Listings change the fee?", a: "Boost is optional and is charged only when a boosted listing sells. Listings boosted before March 23, 2026 stay at 8%. New boosts from that date are 12%. Depop applies the boost to the item price, and also to shipping when you did not use a Depop shipping label. Check that box when you bought the label yourself." },
      { q: "What do ROI, profit margin, and the verdict mean?", a: "ROI is net profit divided by what you paid for the item. Profit margin is net profit divided by the item price plus shipping the buyer pays. Buy means about 50% ROI or better after fees. Negotiate means you still profit, but under 50%. Pass means no profit. Max buy is the most you can pay and still land on Buy." },
    ],
  },
  {
    slug: "whatnot-fee-calculator",
    mode: "whatnot",
    extra: "whatnot",
    name: "Whatnot fee calculator",
    title: "Whatnot Fee Calculator | Commission, Profit, and ROI | SwiftScan",
    description: "Estimate US Whatnot fees: 8% commission (or your category rate) plus 2.9% + $0.30 processing. See net profit, ROI, margin, and a buy verdict.",
    h1: "Whatnot fee calculator",
    lead: "Whatnot commission is on the item price. The standard tier is 8% for most categories and 4% for Coins. Payment processing is a separate 2.9% + $0.30 on the item plus shipping. Pick a category or type your own commission. The math runs in your browser.",
    showShip: true,
    paidLabel: "Shipping and supplies you pay",
    exampleNote: "Example for a $40 item, $8 shipping charged to the buyer, and a $12 cost, at the 8% standard commission. Shipping and supplies you pay are $0.",
    pitch: true,
    faqs: [
      { q: "What does Whatnot charge US sellers?", a: "Commission is a percent of the item price only. At the standard sales tier it is 8% for Sports, TCG, Fashion, Other Collectibles, and Other, and 4% for Coins. Payment processing is 2.9% + $0.30 of the total the buyer pays, including shipping and tax. This calculator includes the shipping you type and leaves tax out." },
      { q: "How do I use a different category or tier?", a: "Choose Coins for the 4% standard rate, or choose Custom and type the commission from your Whatnot rate card. Higher four-week sales tiers lower the commission. Processing stays 2.9% + $0.30 either way." },
      { q: "What do ROI, profit margin, and the verdict mean?", a: "ROI is net profit divided by what you paid for the item. Profit margin is net profit divided by the item price plus shipping the buyer pays. Buy means about 50% ROI or better after fees. Negotiate means you still profit, but under 50%. Pass means no profit. Max buy is the most you can pay and still land on Buy." },
    ],
  },
  {
    slug: "etsy-fee-calculator",
    mode: "etsy",
    extra: "etsy",
    name: "Etsy fee calculator",
    title: "Etsy Fee Calculator | Listing, Transaction, and Ads Fees | SwiftScan",
    description: "Estimate US Etsy fees: a $0.20 listing fee, 6.5% transaction fee, 3% + $0.25 processing, and optional 15% or 12% Offsite Ads. See net profit, ROI, and a buy verdict.",
    h1: "Etsy fee calculator",
    lead: "A US Etsy sale in this estimate includes one $0.20 listing fee, a 6.5% transaction fee on the item price plus shipping, and Etsy Payments at 3% + $0.25. Turn on Offsite Ads only when Etsy attributed the order to an offsite ad. The math runs in your browser.",
    showShip: true,
    paidLabel: "Shipping and supplies you pay",
    exampleNote: "Example for a $40 item, $8 shipping charged to the buyer, and a $12 cost. Offsite Ads are off. Shipping and supplies you pay are $0.",
    pitch: true,
    faqs: [
      { q: "Which Etsy fees are included?", a: "One $0.20 listing fee, a 6.5% transaction fee on the item price plus the shipping you charge, and the US Etsy Payments fee of 3% + $0.25 on that same amount. Sales tax and gift wrap are not included. If you charge for gift wrap, add it to the sale price. Etsy also charges $0.20 when you first publish a listing." },
      { q: "When should I turn on Offsite Ads?", a: "Only for an order Etsy attributes to an offsite ad. The fee is 15% while your shop has made less than $10,000 USD in a 365-day period, then 12%, and at that point it is required. It applies to the item price plus shipping and is capped at $100 on one order. Leave it off for a normal sale." },
      { q: "What do ROI, profit margin, and the verdict mean?", a: "ROI is net profit divided by what you paid for the item. Profit margin is net profit divided by the item price plus shipping the buyer pays. Buy means about 50% ROI or better after fees. Negotiate means you still profit, but under 50%. Pass means no profit. Max buy is the most you can pay and still land on Buy." },
    ],
  },
];

export function adsenseIds(env = process.env) {
  const client = String(env.VITE_ADSENSE_CLIENT_ID || "").trim();
  const slot = String(env.VITE_ADSENSE_SLOT_ID || "").trim();
  return {
    client: /^ca-pub-\d+$/.test(client) ? client : "",
    slot: /^\d{8,12}$/.test(slot) ? slot : "",
  };
}

function jsonLd(data) {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

function exampleQuotes(tool) {
  const input = {
    sale: 40,
    buyerShipping: tool.showShip ? 8 : 0,
    itemCost: 12,
    sellerShipping: 0,
    amazonPreset: "general",
    localPickup: false,
    boostRate: 0,
    ownLabel: false,
    commissionPct: 8,
    offsitePct: 0,
  };
  const ids = tool.mode === "compare" ? ["ebay", "poshmark", "mercari", "facebook", "amazon"] : [tool.mode];
  return ids.map((id) => quoteMarketplace(id, input));
}

function resultCards(quotes) {
  return quotes
    .map((row) => {
      const lines = quoteLines(row)
        .map((item) => `<p class="${item.tone ? `stat ${item.tone}` : "stat"}"><b>${esc(item.label)}</b> ${esc(item.value)}</p>`)
        .join("");
      return `<div class="deal"><b>${esc(row.name)}</b>${lines}</div>`;
    })
    .join("\n");
}

function extraFields(tool) {
  if (tool.extra === "depop") {
    return `<label for="boost">Boosted Listings<select id="boost" name="boost"><option value="0" selected>No boost</option><option value="8">8% (boosted before March 23, 2026)</option><option value="12">12% (new boosts from March 23, 2026)</option></select></label>
<label class="check" for="ownlabel"><input id="ownlabel" name="ownlabel" type="checkbox"> I shipped on my own label (count shipping in the boost fee)</label>`;
  }
  if (tool.extra === "whatnot") {
    return `<label for="category">Commission category<select id="category" name="category"><option value="8" selected>Most categories, standard tier (8%)</option><option value="4">Coins, standard tier (4%)</option><option value="custom">Custom commission</option></select></label>
<label for="commission">Custom commission %<input id="commission" name="commission" type="number" min="0" max="100" step="0.01" inputmode="decimal" value="8"></label>`;
  }
  if (tool.extra === "etsy") {
    return `<label for="offsite">Offsite Ads<select id="offsite" name="offsite"><option value="0" selected>Not an Offsite Ads order</option><option value="15">Offsite Ads 15% (under $10,000 in sales)</option><option value="12">Offsite Ads 12% ($10,000 or more in sales)</option></select></label>`;
  }
  return "";
}

export function toolPage(tool, opts = {}) {
  const ads = opts.adsense || { client: "", slot: "" };
  const url = `${SITE}/tools/${tool.slug}`;
  const quotes = exampleQuotes(tool);
  const exampleNote = tool.exampleNote || (tool.showShip
    ? "Example for a $40 item, $8 shipping charged to the buyer, and a $12 cost. Shipping you pay is $0."
    : "Example for a $40 item that cost you $12. Poshmark's fee uses the item price. The buyer pays the label.");
  const rows = resultCards(quotes);
  const others = RESELLER_TOOLS.filter((t) => t.slug !== tool.slug)
    .map((t) => `<a href="/tools/${t.slug}">${esc(t.name)}</a>`)
    .join(" · ");
  const graph = [
    {
      "@type": "WebApplication",
      name: tool.name,
      url,
      applicationCategory: "FinanceApplication",
      operatingSystem: "Web",
      isAccessibleForFree: true,
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      description: tool.description,
      provider: { "@type": "Organization", name: "SwiftScan", url: SITE },
    },
    {
      "@type": "FAQPage",
      mainEntity: tool.faqs.map((f) => ({
        "@type": "Question",
        name: f.q,
        acceptedAnswer: { "@type": "Answer", text: f.a },
      })),
    },
  ];
  if (tool.howTo) {
    graph.push({
      "@type": "HowTo",
      name: "How to compare reseller profit across marketplaces",
      description: tool.description,
      step: tool.howTo.map((step, i) => ({ "@type": "HowToStep", position: i + 1, name: step.name, text: step.text })),
    });
  }
  const adsHead = ads.client
    ? `<meta name="google-adsense-account" content="${esc(ads.client)}">\n<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${esc(ads.client)}" crossorigin="anonymous"></script>`
    : "";
  const adsUnit = ads.client && ads.slot
    ? `<ins class="adsbygoogle" style="display:block" data-ad-client="${esc(ads.client)}" data-ad-slot="${esc(ads.slot)}" data-ad-format="auto" data-full-width-responsive="true"></ins>\n<script type="text/javascript">(adsbygoogle = window.adsbygoogle || []).push({});</script>`
    : "";
  const amazonOptions = amazonPresets().map((p) => `<option value="${esc(p.id)}"${p.id === "general" ? " selected" : ""}>${esc(p.label)}</option>`).join("");
  const shipField = tool.showShip
    ? `<label for="ship">Shipping you charge the buyer<input id="ship" name="ship" type="number" min="0" step="0.01" inputmode="decimal" value="8"></label>`
    : "";
  const paidLabel = tool.paidLabel || "Shipping you pay";
  const pitch = tool.pitch
    ? `<p>Scan an item free on <a href="/?scan=1">swiftscan.store</a>. Go Pro when you want unlimited scans, or use this same fee math in the iPhone app.</p>`
    : "";
  const compareFields = tool.compare
    ? `<label for="amazon">Amazon fee preset<select id="amazon" name="amazon">${amazonOptions}</select></label>
<label class="check" for="local"><input id="local" name="local" type="checkbox"> Facebook sale is local pickup ($0 fee)</label>`
    : "";
  const howToHtml = tool.howTo
    ? `<h2>How to compare your profit</h2><ol>${tool.howTo.map((s) => `<li><b>${esc(s.name)}.</b> ${esc(s.text)}</li>`).join("")}</ol>`
    : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(tool.title)}</title>
<meta name="description" content="${esc(tool.description)}">
<link rel="canonical" href="${url}">
<meta property="og:title" content="${esc(tool.title)}">
<meta property="og:description" content="${esc(tool.description)}">
<meta property="og:url" content="${url}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="SwiftScan">
<meta property="og:image" content="${SITE}/logo.png">
<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="${esc(tool.title)}">
<meta name="twitter:description" content="${esc(tool.description)}">
<meta name="theme-color" content="#db2777">
<meta name="robots" content="index,follow">
<meta name="apple-itunes-app" content="app-id=6823987573">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
${adsHead}
<script type="application/ld+json">${jsonLd({ "@context": "https://schema.org", "@graph": graph })}</script>
<style>
:root{--bg:#f8fafc;--fg:#1e293b;--muted:#475569;--card:#fff;--line:#e2e8f0;--brand:#be185d}
@media(prefers-color-scheme:dark){:root{--bg:#070b19;--fg:#e2e8f0;--muted:#94a3b8;--card:#0b1124;--line:rgba(255,255,255,.09);--brand:#f9a8d4}}
*{box-sizing:border-box}
body{margin:0;font-family:ui-sans-serif,-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",Roboto,sans-serif;line-height:1.6;color:var(--fg);background:var(--bg)}
.bar{border-bottom:1px solid var(--line);background:var(--card)}
.bar div{max-width:760px;margin:0 auto;padding:14px 20px;display:flex;align-items:center;justify-content:space-between;gap:12px}
.brand{font-weight:900;font-size:20px;letter-spacing:-.02em;color:var(--fg);text-decoration:none}.brand span{color:var(--brand)}
.back{font-weight:700;font-size:14px;text-decoration:none;color:var(--brand)}
main{max-width:760px;margin:28px auto 64px;padding:28px 22px 36px;background:var(--card);border:1px solid var(--line);border-radius:24px}
@media(max-width:800px){main{margin:16px 12px 48px;padding:22px 18px}}
h1{font-size:32px;line-height:1.15;letter-spacing:-.025em;font-weight:900;margin:0 0 8px}
h2{font-size:19px;margin:28px 0 6px}
h3{font-size:16px;margin:18px 0 4px}
p,li{font-size:16px}small,.note{color:var(--muted)}a{color:var(--brand)}
form{display:grid;gap:12px;margin:18px 0}
label{display:grid;gap:6px;font-size:13px;font-weight:800}
input,select{width:100%;font:inherit;font-size:16px;font-weight:700;padding:12px 14px;border-radius:12px;border:1px solid var(--line);background:var(--bg);color:var(--fg)}
label.check{display:flex;align-items:center;gap:8px;font-size:14px}
label.check input{width:auto}
.deal{border:1px solid var(--line);border-radius:16px;padding:14px 16px;margin:10px 0}
.stat{margin:6px 0}
.verdict-buy{color:#047857}.verdict-negotiate{color:#b45309}.verdict-pass{color:#be123c}
.cta{display:inline-block;margin:6px 8px 0 0;padding:12px 16px;border-radius:12px;background:#db2777;color:#fff;font-weight:800;text-decoration:none}
.ghost{background:transparent;color:var(--brand);border:2px solid #db2777}
:focus-visible{outline:2px solid #db2777;outline-offset:2px}
</style></head><body data-calculator="${esc(tool.mode)}">
<header class="bar"><div><a class="brand" href="/">Swift<span>Scan</span></a><a class="back" href="/prices">Price checks</a></div></header>
<main>
<h1>${esc(tool.h1)}</h1>
<p>${esc(tool.lead)}</p>
<form id="calc">
<label for="sale">Sale price<input id="sale" name="sale" type="number" min="0" step="0.01" inputmode="decimal" value="40" required></label>
${shipField}
<label for="cost">What you paid for the item<input id="cost" name="cost" type="number" min="0" step="0.01" inputmode="decimal" value="12"></label>
<label for="label">${esc(paidLabel)}<input id="label" name="label" type="number" min="0" step="0.01" inputmode="decimal" value="0"></label>
${extraFields(tool)}
${compareFields}
</form>
<h2>Estimated payout</h2>
<p class="note">${esc(exampleNote)} Change the numbers and the estimate updates on this page.</p>
<div id="result" aria-live="polite">
${rows}
</div>
${adsUnit}
<p class="note">These are estimates from published US seller fees as of December 2026, not a quote from the marketplace. Category rates, sales tax, ads, and store plans can change what you pay.</p>
<p><a class="cta" href="/?scan=1">Scan an item on SwiftScan</a><a class="cta ghost" href="${APP_STORE}">Get the iPhone app</a></p>
${pitch}
${howToHtml}
<h2>Questions</h2>
${tool.faqs.map((f) => `<h3>${esc(f.q)}</h3><p>${esc(f.a)}</p>`).join("\n")}
<h2 id="related-tools">More calculators</h2>
<p>${others}</p>
</main>
<script>${calculatorScript()}</script>
${SKIMLINKS_SNIPPET}
</body></html>
`;
}

export function sitemap() {
  const today = new Date().toISOString().slice(0, 10);
  const urls = ["/", "/prices", "/deals", "/black-friday", ...STORES.map((s) => `/deals/${s.slug}`), ...RESELLER_TOOLS.map((t) => `/tools/${t.slug}`), "/terms", "/privacy"];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${SITE}${u === "/" ? "" : u}</loc><lastmod>${today}</lastmod></url>`).join("\n")}\n</urlset>\n`;
}

export const robots = `User-agent: *\nAllow: /\nAllow: /p/\nDisallow: /api/\n\nSitemap: ${SITE}/sitemap.xml\n`;

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  mkdirSync("public/deals", { recursive: true });
  for (const s of STORES) writeFileSync(`public/deals/${s.slug}.html`, storePage(s));
  mkdirSync("public/tools", { recursive: true });
  const ads = adsenseIds();
  for (const tool of RESELLER_TOOLS) writeFileSync(`public/tools/${tool.slug}.html`, toolPage(tool, { adsense: ads }));
  // Static pages only. /sitemap.xml is a sitemap index served by the API so product pages
  // from the scan cache can be added (and paginated) without a rebuild. Tool URLs are listed
  // in sitemap-core.xml, which that index points at. See server/pricePages.ts.
  writeFileSync("public/sitemap-core.xml", sitemap());
  rmSync("public/sitemap.xml", { force: true });
  writeFileSync("public/robots.txt", robots);
  console.log(`Wrote ${STORES.length} store pages, ${RESELLER_TOOLS.length} tool pages, sitemap-core.xml and robots.txt`);
}
