/**
 * Published US reseller fee estimates. Pure math: no network and no model calls.
 * Rates checked against marketplace help pages in December 2026.
 * eBay: 13.6% up to $7,500, then 2.35%, plus $0.30 (orders ≤ $10) or $0.40.
 * Poshmark: $2.95 under $15, otherwise 20% of the item price (buyer pays the label).
 * Mercari: 10% of item price + buyer-paid shipping.
 * Facebook Marketplace shipped checkout: 10% of item + shipping, $0.80 minimum. Local pickup: $0.
 * Amazon: category referral on item + shipping. Default is 15% ("most categories"). Closing / per-item extras are opt-in presets.
 * Sales tax, ads, store subscriptions, and insertion fees are not included.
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
 * @param {"ebay"|"poshmark"|"mercari"|"facebook"|"amazon"} id
 * @param {{ sale: number, buyerShipping?: number, itemCost?: number|null, sellerShipping?: number, localPickup?: boolean, amazonPreset?: string }} input
 */
export function quoteMarketplace(id, input) {
  const sale = clampMoney(input.sale);
  const buyerShipping = clampMoney(input.buyerShipping);
  const sellerShipping = clampMoney(input.sellerShipping);
  const cost = input.itemCost == null || input.itemCost === "" ? null : clampMoney(input.itemCost);
  let fee = 0;
  let collectShipping = true;
  let name = id;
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
  }
  const revenue = roundMoney(sale + (collectShipping ? buyerShipping : 0));
  const receive = roundMoney(revenue - fee);
  const net = cost == null ? null : roundMoney(receive - cost - sellerShipping);
  return { id, name, fee, revenue, receive, net };
}

export function quoteAll(input) {
  return ["ebay", "poshmark", "mercari", "facebook", "amazon"].map((id) => quoteMarketplace(id, input));
}

/** Browser copy of the fee functions plus the page boot. No imports, no network. */
export function calculatorScript() {
  const source = [roundMoney, clampMoney, amazonPresets, ebayFee, poshmarkFee, mercariFee, facebookFee, amazonFee, quoteMarketplace, quoteAll, bootResellerCalculator]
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
  function line(parent, label, value) {
    var row = document.createElement("p");
    row.className = "stat";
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
      line(card, "Estimated fee", money(row.fee));
      line(card, "You receive", money(row.receive));
      line(card, "Net profit", row.net == null ? "Add what you paid to see profit" : money(row.net));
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
  function run() {
    var input = {
      sale: readField("sale", 0),
      buyerShipping: readField("ship", 0),
      sellerShipping: readField("label", 0),
      itemCost: readField("cost", null),
      localPickup: !!(document.getElementById("local") && document.getElementById("local").checked),
      amazonPreset: (document.getElementById("amazon") && document.getElementById("amazon").value) || "general",
    };
    var ids = mode === "compare" ? ["ebay", "poshmark", "mercari", "facebook", "amazon"] : [mode];
    var rows = ids.map(function (id) { return quoteMarketplace(id, input); });
    paint(rows, "Estimates from published US seller fees. Confirm the current fee on the marketplace before you list.");
  }
  var form = document.getElementById("calc");
  if (form) form.addEventListener("input", run);
  run();
}
