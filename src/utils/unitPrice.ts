/**
 * Estimated unit price helper ("about $0.21/oz (estimate)").
 * Parses explicit package sizes from product names and never invents a price or size.
 * (A copy lives in mobile/src/lib/unitPrice.ts; keep the two identical.)
 */

export type NormalizedUnit = 'oz' | 'fl oz' | 'count';

export interface ParsedQuantity {
  amount: number;
  unit: NormalizedUnit;
}

const G_TO_OZ = 0.03527396195;
const KG_TO_OZ = 35.27396195;
const ML_TO_FL_OZ = 0.0338140227;
const L_TO_FL_OZ = 33.8140227;

const UNIT_PATTERN =
  '(?:fl\\.?\\s*oz\\.?|ounces?|oz\\.?|lbs?\\.?|pounds?|kg|kilograms?|grams?|g(?!\\w)|ml|liters?|litres?|l(?!\\w)|ct|count|packs?|pk)';

const MULTIPACK_RE = new RegExp(
  `(?:^|[\\s(\\[,/\\-])(\\d+(?:\\.\\d+)?)\\s*[x×]\\s*(\\d+(?:\\.\\d+)?)\\s*(${UNIT_PATTERN})(?=$|[\\s)\\],/\\-])`,
  'gi',
);

const SINGLE_RE = new RegExp(
  `(?:^|[\\s(\\[,/\\-])(\\d+(?:\\.\\d+)?)[\\s-]*(${UNIT_PATTERN})(?=$|[\\s)\\],/\\-])`,
  'gi',
);

function normalizeUnitValue(rawAmount: number, rawUnit: string): ParsedQuantity | null {
  if (!Number.isFinite(rawAmount) || rawAmount <= 0) return null;
  const u = rawUnit.toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ').trim();
  if (u === 'fl oz') return { amount: rawAmount, unit: 'fl oz' };
  if (u === 'oz' || u === 'ounce' || u === 'ounces') return { amount: rawAmount, unit: 'oz' };
  if (u === 'lb' || u === 'lbs' || u === 'pound' || u === 'pounds') return { amount: rawAmount * 16, unit: 'oz' };
  if (u === 'g' || u === 'gram' || u === 'grams') {
    // Reject uppercase cellular bands like "5G" / "4G" caught by /i.
    if (rawUnit === 'G') return null;
    return { amount: rawAmount * G_TO_OZ, unit: 'oz' };
  }
  if (u === 'kg' || u === 'kilogram' || u === 'kilograms') return { amount: rawAmount * KG_TO_OZ, unit: 'oz' };
  if (u === 'ml') return { amount: rawAmount * ML_TO_FL_OZ, unit: 'fl oz' };
  if (u === 'l' || u === 'liter' || u === 'liters' || u === 'litre' || u === 'litres') {
    return { amount: rawAmount * L_TO_FL_OZ, unit: 'fl oz' };
  }
  if (u === 'ct' || u === 'count' || u === 'pack' || u === 'packs' || u === 'pk') {
    return { amount: rawAmount, unit: 'count' };
  }
  return null;
}

export function parseQuantity(text: string | null | undefined): ParsedQuantity | null {
  if (typeof text !== 'string') return null;
  const clean = text.trim();
  if (!clean) return null;

  const matches: ParsedQuantity[] = [];
  const consumedRanges: [number, number][] = [];

  MULTIPACK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = MULTIPACK_RE.exec(clean)) !== null) {
    const count = Number(m[1]);
    const each = Number(m[2]);
    const rawUnit = m[3];
    if (Number.isInteger(count) && count > 0 && count <= 1000 && Number.isFinite(each) && each > 0) {
      const q = normalizeUnitValue(count * each, rawUnit);
      if (q) {
        matches.push(q);
        consumedRanges.push([m.index, m.index + m[0].length]);
      }
    }
  }

  SINGLE_RE.lastIndex = 0;
  while ((m = SINGLE_RE.exec(clean)) !== null) {
    const start = m.index;
    const end = m.index + m[0].length;
    if (consumedRanges.some(([cs, ce]) => start >= cs && end <= ce)) continue;
    const amt = Number(m[1]);
    const q = normalizeUnitValue(amt, m[2]);
    if (q) matches.push(q);
  }

  if (matches.length !== 1) return null;
  const only = matches[0];
  return {
    amount: Math.round(only.amount * 10000) / 10000,
    unit: only.unit,
  };
}

export function unitPriceLabel(price: number | null | undefined, text: string | null | undefined): string | null {
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0 || price > 100_000) return null;
  const q = parseQuantity(text);
  if (!q || !(q.amount > 0)) return null;
  const per = price / q.amount;
  if (!Number.isFinite(per) || per <= 0) return null;
  const formatted = per >= 0.01 ? per.toFixed(2) : per.toFixed(3);
  if (Number(formatted) <= 0) return null;
  return `about $${formatted}/${q.unit} (estimate)`;
}
