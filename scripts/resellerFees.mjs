/**
 * Published US reseller fee estimates. Pure math: no network and no model calls.
 * Rates checked against marketplace help pages in December 2026.
 * eBay: 13.6% up to $7,500, then 2.35%, plus $0.30 (orders ≤ $10) or $0.40.
 * Poshmark: $2.95 under $15, otherwise 20% of the item price (buyer pays the label).
 * Mercari: 10% of item price + buyer-paid shipping.
 * Facebook Marketplace shipped checkout: 10% of item + shipping, $0.80 minimum. Local pickup: $0.
 * Amazon: category referral on item + shipping. Default is 15% ("most categories"). Closing / per-item extras are opt-in presets.
 * Depop (US): 0% selling fee. Depop Payments 3.3% + $0.45 on item + shipping. Optional boost is 8%
 *   for listings boosted before March 23, 2026, and 12% for newer boosts. Boost is on the item price,
 *   plus shipping only when the seller did not use a Depop label.
 * Whatnot (US): commission on the item price (8% standard tier for most categories, 4% for Coins) plus
 *   2.9% + $0.30 processing on item + shipping. A custom commission replaces only the commission.
 * Etsy (US): $0.20 listing fee, 6.5% transaction fee on item + shipping, 3% + $0.25 processing on that
 *   same amount. Optional Offsite Ads is 15% or 12% of item + shipping, capped at $100 per order.
 * Sales tax, gift wrap, store subscriptions, and insertion fees are not included.
 * Buy means net profit with ROI at or above 50%. Max buy is the highest cost that still earns Buy.
 */

export function roundMoney(n) {
  const v = typeof n === "number" ? n : Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

function clampMoney(n) {
  const v = roundMoney(n);
  if (v < 0) return 0;
  if (v > 10000000) return 10000000;
  return v;
}

/** A fee percent. `true` uses the fallback (the Depop +8% boost). Blank uses the fallback. 8 means 8%. */
function asPercent(raw, fallback) {
  if (raw == null || raw === "" || raw === true) return fallback;
  if (raw === false) return 0;
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n) || n < 0) return fallback;
  if (n > 100) return 100;
  return Math.round(n * 100) / 100;
}

function formatUsd(n) {
  return roundMoney(n).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

function formatPct(n) {
  return (Math.round(n * 10) / 10).toFixed(1) + "%";
}

function floorMoney(n) {
  return Math.floor((n + 1e-8) * 100) / 100;
}

/**
 * Net, ROI, margin, verdict, and max buy for one marketplace quote.
 * ROI is net profit / buy cost. Margin is net profit / money collected.
 * Max buy ignores the typed cost and is the most you can pay for a 50% ROI.
 */
function withOutcome(row, cost, sellerShipping) {
  const net = cost == null ? null : roundMoney(row.receive - cost - sellerShipping);
  const roi = net == null || cost == null || !(cost > 0) ? null : Math.round((net / cost) * 1000) / 10;
  const margin = net == null || !(row.revenue > 0) ? null : Math.round((net / row.revenue) * 1000) / 10;
  let verdict = null;
  if (net != null && cost != null) {
    if (!(net > 0)) verdict = "pass";
    else if (!(cost > 0)) verdict = "buy";
    else if (roi != null && roi + 1e-9 >= 50) verdict = "buy";
    else verdict = "negotiate";
  }
  const pocket = roundMoney(row.receive - sellerShipping);
  const maxBuy = pocket <= 0 ? null : floorMoney(pocket / 1.5) || null;
  return { ...row, net, roi, margin, verdict, maxBuy, detail: true };
}

export function amazonPresets() {
  return [
    { id: "general", label: "Most categories (15%)", rate: 0.15, closing: 0, perItem: 0 },
    { id: "clothing", label: "Clothing and accessories (17%)", rate: 0.17, closing: 0, perItem: 0 },
    { id: "electronics", label: "Consumer electronics (8%)", rate: 0.08, closing: 0, perItem: 0 },
    { id: "media", label: "Books, music, and video (15% + $1.80 closing)", rate: 0.15, closing: 1.8, perItem: 0 },
    { id: "individual", label: "Individual plan, most categories (15% + $0.99)", rate: 0.15, closing: 0, perItem: 0.99 },
  ];
}

export function ebayFee(itemPrice, buyerShipping) {
  const basis = roundMoney(clampMoney(itemPrice) + clampMoney(buyerShipping));
  if (basis <= 0) return { fee: 0, basis, percentFee: 0, perOrder: 0 };
  const rawPercent = basis <= 7500 ? basis * 0.136 : 7500 * 0.136 + (basis - 7500) * 0.0235;
  const perOrder = basis <= 10 ? 0.3 : 0.4;
  return { fee: roundMoney(rawPercent + perOrder), basis, percentFee: roundMoney(rawPercent), perOrder };
}

export function poshmarkFee(itemPrice) {
  const basis = clampMoney(itemPrice);
  if (basis <= 0) return { fee: 0, basis };
  const fee = basis < 15 ? 2.95 : roundMoney(basis * 0.2);
  return { fee, basis };
}

export function mercariFee(itemPrice, buyerShipping) {
  const basis = roundMoney(clampMoney(itemPrice) + clampMoney(buyerShipping));
  return { fee: roundMoney(basis * 0.1), basis };
}

export function facebookFee(itemPrice, buyerShipping, localPickup) {
  const price = clampMoney(itemPrice);
  if (localPickup) return { fee: 0, basis: price, localPickup: true };
  const basis = roundMoney(price + clampMoney(buyerShipping));
  if (basis <= 0) return { fee: 0, basis, localPickup: false };
  const percent = basis * 0.1;
  return { fee: roundMoney(Math.max(0.8, percent)), basis, localPickup: false };
}

export function amazonFee(itemPrice, buyerShipping, presetId) {
  const presets = amazonPresets();
  const preset = presets.find((p) => p.id === presetId) || presets[0];
  const basis = roundMoney(clampMoney(itemPrice) + clampMoney(buyerShipping));
  const percentFee = basis * preset.rate;
  const extras = basis > 0 ? preset.closing + preset.perItem : 0;
  return { fee: roundMoney(percentFee + extras), basis, percentFee: roundMoney(percentFee), preset };
}

/**
 * US Depop. Selling fee is $0. Processing is 3.3% + $0.45 of item + shipping.
 * `boostRate` is the boost percent (8 or 12). `true` means the legacy +8% toggle.
 * Boost applies to the item price, plus buyer shipping when `ownLabel` is set.
 */
export function depopFee(itemPrice, buyerShipping, boostRate, ownLabel) {
  const price = clampMoney(itemPrice);
  const ship = clampMoney(buyerShipping);
  const basis = roundMoney(price + ship);
  const boostPct = asPercent(boostRate, 8);
  if (price <= 0) {
    return { fee: 0, basis: 0, sellingFee: 0, processingFee: 0, boostFee: 0, boostPct, ownLabel: !!ownLabel };
  }
  const sellingFee = 0;
  const processingFee = roundMoney(basis * 0.033 + 0.45);
  const boostBasis = ownLabel ? basis : price;
  const boostFee = boostPct > 0 ? roundMoney(boostBasis * (boostPct / 100)) : 0;
  return {
    fee: roundMoney(sellingFee + processingFee + boostFee),
    basis,
    sellingFee,
    processingFee,
    boostFee,
    boostPct,
    ownLabel: !!ownLabel,
  };
}

/**
 * US Whatnot. Commission is on the item price. Processing is 2.9% + $0.30 of item + shipping.
 * `commissionPct` defaults to 8 (standard tier, most categories). 4 is the Coins standard tier.
 */
export function whatnotFee(itemPrice, buyerShipping, commissionPct) {
  const price = clampMoney(itemPrice);
  const ship = clampMoney(buyerShipping);
  const basis = roundMoney(price + ship);
  const commission = asPercent(commissionPct == null ? 8 : commissionPct, 8);
  if (price <= 0) {
    return { fee: 0, basis: 0, commissionFee: 0, processingFee: 0, commissionPct: commission };
  }
  const commissionFee = roundMoney(price * (commission / 100));
  const processingFee = roundMoney(basis * 0.029 + 0.3);
  return {
    fee: roundMoney(commissionFee + processingFee),
    basis,
    commissionFee,
    processingFee,
    commissionPct: commission,
  };
}

/**
 * US Etsy. $0.20 listing + 6.5% transaction + 3% + $0.25 processing, all percents on item + shipping.
 * `offsitePct` is 0, 15, or 12. The Offsite Ads fee is capped at $100 per order.
 */
export function etsyFee(itemPrice, buyerShipping, offsitePct) {
  const price = clampMoney(itemPrice);
  const ship = clampMoney(buyerShipping);
  const basis = roundMoney(price + ship);
  const offsite = asPercent(offsitePct == null ? 0 : offsitePct, 0);
  if (price <= 0) {
    return { fee: 0, basis: 0, listingFee: 0, transactionFee: 0, processingFee: 0, offsiteFee: 0, offsitePct: offsite };
  }
  const listingFee = 0.2;
  const transactionFee = roundMoney(basis * 0.065);
  const processingFee = roundMoney(basis * 0.03 + 0.25);
  const offsiteFee = offsite > 0 ? roundMoney(Math.min(100, basis * (offsite / 100))) : 0;
  return {
    fee: roundMoney(listingFee + transactionFee + processingFee + offsiteFee),
    basis,
    listingFee,
    transactionFee,
    processingFee,
    offsiteFee,
    offsitePct: offsite,
  };
}

/**
 * @param {"ebay"|"poshmark"|"mercari"|"facebook"|"amazon"|"depop"|"whatnot"|"etsy"} id
 * @param {{ sale: number, buyerShipping?: number, itemCost?: number|null, sellerShipping?: number, localPickup?: boolean, amazonPreset?: string, boostRate?: number|boolean, ownLabel?: boolean, commissionPct?: number, offsitePct?: number }} input
 */
export function quoteMarketplace(id, input) {
  const sale = clampMoney(input.sale);
  const buyerShipping = clampMoney(input.buyerShipping);
  const sellerShipping = clampMoney(input.sellerShipping);
  const cost = input.itemCost == null || input.itemCost === "" ? null : clampMoney(input.itemCost);
  let fee = 0;
  let collectShipping = true;
  let name = id;
  let breakdown = null;
  if (id === "ebay") {
    name = "eBay";
    fee = ebayFee(sale, buyerShipping).fee;
  } else if (id === "poshmark") {
    name = "Poshmark";
    fee = poshmarkFee(sale).fee;
    collectShipping = false;
  } else if (id === "mercari") {
    name = "Mercari";
    fee = mercariFee(sale, buyerShipping).fee;
  } else if (id === "facebook") {
    name = input.localPickup ? "Facebook Marketplace (local pickup)" : "Facebook Marketplace";
    const fb = facebookFee(sale, buyerShipping, !!input.localPickup);
    fee = fb.fee;
    collectShipping = !input.localPickup;
  } else if (id === "amazon") {
    name = "Amazon";
    fee = amazonFee(sale, buyerShipping, input.amazonPreset).fee;
  } else if (id === "depop") {
    name = "Depop";
    const parts = depopFee(sale, buyerShipping, input.boostRate, !!input.ownLabel);
    fee = parts.fee;
    breakdown = [
      { label: "Selling fee", amount: parts.sellingFee },
      { label: "Depop Payments", amount: parts.processingFee },
      { label: "Boosted Listings", amount: parts.boostFee },
    ];
  } else if (id === "whatnot") {
    name = "Whatnot";
    const parts = whatnotFee(sale, buyerShipping, input.commissionPct);
    fee = parts.fee;
    breakdown = [
      { label: "Commission", amount: parts.commissionFee },
      { label: "Payment processing", amount: parts.processingFee },
    ];
  } else if (id === "etsy") {
    name = "Etsy";
    const parts = etsyFee(sale, buyerShipping, input.offsitePct);
    fee = parts.fee;
    breakdown = [
      { label: "Listing fee", amount: parts.listingFee },
      { label: "Transaction fee", amount: parts.transactionFee },
      { label: "Payment processing", amount: parts.processingFee },
      { label: "Offsite Ads", amount: parts.offsiteFee },
    ];
  }
  const revenue = roundMoney(sale + (collectShipping ? buyerShipping : 0));
  const receive = roundMoney(revenue - fee);
  const base = { id, name, fee, revenue, receive, breakdown };
  if (breakdown) return withOutcome(base, cost, sellerShipping);
  const net = cost == null ? null : roundMoney(receive - cost - sellerShipping);
  return { ...base, net };
}

export function quoteAll(input) {
  return ["ebay", "poshmark", "mercari", "facebook", "amazon"].map((id) => quoteMarketplace(id, input));
}

/** Lines shown on a calculator card. Older marketplaces stay fee / payout / net. */
export function quoteLines(row) {
  const verdictLabel = { buy: "Buy", negotiate: "Negotiate", pass: "Pass" };
  const lines = [];
  if (row.breakdown) {
    row.breakdown.forEach((part) => lines.push({ label: part.label, value: formatUsd(part.amount) }));
    lines.push({ label: "Total fees", value: formatUsd(row.fee) });
  } else {
    lines.push({ label: "Estimated fee", value: formatUsd(row.fee) });
  }
  lines.push({ label: "You receive", value: formatUsd(row.receive) });
  lines.push({ label: "Net profit", value: row.net == null ? "Add what you paid to see profit" : formatUsd(row.net) });
  if (row.detail) {
    lines.push({ label: "ROI", value: row.roi == null ? "Add what you paid" : formatPct(row.roi) });
    lines.push({ label: "Profit margin", value: row.margin == null ? "Add what you paid" : formatPct(row.margin) });
    lines.push({
      label: "Verdict",
      value: row.verdict ? verdictLabel[row.verdict] || row.verdict : "Add what you paid",
      tone: row.verdict ? "verdict-" + row.verdict : "",
    });
    lines.push({ label: "Max buy price", value: row.maxBuy == null ? "No price keeps a 50% ROI" : formatUsd(row.maxBuy) });
  }
  return lines;
}

/** Browser copy of the fee functions plus the page boot. No imports, no network. */
export function calculatorScript() {
  const source = [roundMoney, clampMoney, asPercent, formatUsd, formatPct, floorMoney, withOutcome, amazonPresets, ebayFee, poshmarkFee, mercariFee, facebookFee, amazonFee, depopFee, whatnotFee, etsyFee, quoteMarketplace, quoteAll, quoteLines, bootResellerCalculator]
    .map((fn) => fn.toString())
    .join("\n");
  return `${source}\nbootResellerCalculator();`;
}

function bootResellerCalculator() {
  var root = document.getElementById("result");
  var mode = document.body.getAttribute("data-calculator") || "ebay";
  function readField(id, blank) {
    var el = document.getElementById(id);
    if (!el) return blank;
    var raw = String(el.value || "").trim();
    if (raw === "") return blank;
    var n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return blank;
    return n;
  }
  function money(n) {
    return n.toLocaleString("en-US", { style: "currency", currency: "USD" });
  }
  function line(parent, label, value, tone) {
    var row = document.createElement("p");
    row.className = tone ? "stat " + tone : "stat";
    var b = document.createElement("b");
    b.textContent = label;
    row.appendChild(b);
    row.appendChild(document.createTextNode(" " + value));
    parent.appendChild(row);
  }
  function paint(rows, note) {
    if (!root) return;
    root.replaceChildren();
    var best = null;
    rows.forEach(function (row) {
      var card = document.createElement("div");
      card.className = "deal";
      var title = document.createElement("b");
      title.textContent = row.name;
      card.appendChild(title);
      quoteLines(row).forEach(function (item) {
        line(card, item.label, item.value, item.tone);
      });
      root.appendChild(card);
      if (row.net != null && (best == null || row.net > best.net)) best = row;
    });
    if (best) {
      var win = document.createElement("p");
      var strong = document.createElement("b");
      strong.textContent = "Highest estimated net: " + best.name + " (" + money(best.net) + ").";
      win.appendChild(strong);
      root.appendChild(win);
    }
    if (note) {
      var small = document.createElement("p");
      var s = document.createElement("small");
      s.textContent = note;
      small.appendChild(s);
      root.appendChild(small);
    }
  }
  function readCommission() {
    var sel = document.getElementById("category");
    if (!sel) return null;
    if (sel.value === "custom") return readField("commission", 8);
    var n = Number(sel.value);
    return Number.isFinite(n) ? n : 8;
  }
  function syncExtras() {
    var category = document.getElementById("category");
    var commission = document.getElementById("commission");
    if (category && commission && commission.parentElement) commission.parentElement.hidden = category.value !== "custom";
    var boost = document.getElementById("boost");
    var own = document.getElementById("ownlabel");
    if (boost && own && own.parentElement) own.parentElement.hidden = !boost.value || boost.value === "0";
  }
  function run() {
    syncExtras();
    var input = {
      sale: readField("sale", 0),
      buyerShipping: readField("ship", 0),
      sellerShipping: readField("label", 0),
      itemCost: readField("cost", null),
      localPickup: !!(document.getElementById("local") && document.getElementById("local").checked),
      amazonPreset: (document.getElementById("amazon") && document.getElementById("amazon").value) || "general",
      boostRate: document.getElementById("boost") ? document.getElementById("boost").value : 0,
      ownLabel: !!(document.getElementById("ownlabel") && document.getElementById("ownlabel").checked),
      commissionPct: readCommission(),
      offsitePct: document.getElementById("offsite") ? document.getElementById("offsite").value : 0,
    };
    var ids = mode === "compare" ? ["ebay", "poshmark", "mercari", "facebook", "amazon"] : [mode];
    var rows = ids.map(function (id) { return quoteMarketplace(id, input); });
    paint(rows, "Estimates from published US seller fees. Confirm the current fee on the marketplace before you list.");
  }
  var form = document.getElementById("calc");
  if (form) {
    form.addEventListener("input", run);
    form.addEventListener("change", run);
  }
  run();
}
