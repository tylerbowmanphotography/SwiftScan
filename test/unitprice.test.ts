import { test } from "node:test";
import assert from "node:assert/strict";
import { parseQuantity, unitPriceLabel } from "../src/utils/unitPrice";

test("parseQuantity handles weight, volume, and count units", () => {
  assert.deepEqual(parseQuantity("Cheerios Cereal (18 oz)"), { amount: 18, unit: "oz" });
  assert.deepEqual(parseQuantity("Olive Oil 16.9 fl oz"), { amount: 16.9, unit: "fl oz" });
  assert.deepEqual(parseQuantity("Ground Coffee 2 lb"), { amount: 32, unit: "oz" });

  const g = parseQuantity("Dark Chocolate 500 g");
  assert.equal(g?.unit, "oz");
  assert.ok(g && Math.abs(g.amount - 17.637) < 0.01);

  const kg = parseQuantity("Basmati Rice 2 kg");
  assert.equal(kg?.unit, "oz");
  assert.ok(kg && Math.abs(kg.amount - 70.548) < 0.01);

  const ml = parseQuantity("Sparkling Water 500 ml");
  assert.equal(ml?.unit, "fl oz");
  assert.ok(ml && Math.abs(ml.amount - 16.907) < 0.01);

  const l = parseQuantity("Sparkling Water 1.5 L");
  assert.equal(l?.unit, "fl oz");
  assert.ok(l && Math.abs(l.amount - 50.721) < 0.01);

  assert.deepEqual(parseQuantity("Paper Towels (36 ct)"), { amount: 36, unit: "count" });
  assert.deepEqual(parseQuantity("AA Batteries 24 count"), { amount: 24, unit: "count" });
  assert.deepEqual(parseQuantity("Socks 6-pack"), { amount: 6, unit: "count" });
});

test("parseQuantity multiplies multipacks and returns null when ambiguous", () => {
  const cans = parseQuantity("Coca-Cola 12 x 355 ml");
  assert.equal(cans?.unit, "fl oz");
  assert.ok(cans && Math.abs(cans.amount - 144.048) < 0.05);

  assert.deepEqual(parseQuantity("Granola Bars 2 x 18 oz"), { amount: 36, unit: "oz" });

  assert.equal(parseQuantity("Samsung Galaxy S24 5G"), null);
  assert.equal(parseQuantity("Sony WH-1000XM5 Headphones"), null);
  assert.equal(parseQuantity("Cereal 12 oz or 24 oz"), null);
  assert.equal(parseQuantity("Combo 12 oz + 16 fl oz"), null);
  assert.equal(parseQuantity(""), null);
});

test("unitPriceLabel formats estimates and returns null when price or size is missing", () => {
  assert.equal(unitPriceLabel(3.78, "Cheerios 18 oz"), "about $0.21/oz (estimate)");
  assert.equal(unitPriceLabel(18, "Bounty (36 ct)"), "about $0.50/count (estimate)");
  assert.equal(unitPriceLabel(6.4, "Ground Coffee 2 lb"), "about $0.20/oz (estimate)");
  assert.equal(unitPriceLabel(null, "Cheerios 18 oz"), null);
  assert.equal(unitPriceLabel(undefined, "Cheerios 18 oz"), null);
  assert.equal(unitPriceLabel(0, "Cheerios 18 oz"), null);
  assert.equal(unitPriceLabel(NaN, "Cheerios 18 oz"), null);
  assert.equal(unitPriceLabel(29.99, "Sony WH-1000XM5"), null);
});
