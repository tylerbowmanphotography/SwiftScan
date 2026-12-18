/**
 * Yard sale list: many scans in one local list, with the fair price taken from
 * each scan's existing price check (goodPrice only). No network and no model calls.
 * A missing fair price stays unknown and is left out of totals. Nothing is invented.
 * (Kept in sync with src/utils/yardSale.ts. formatUsd and readPrice are inlined so this file has no web-only imports.)
 */
import type { ProductScanResult } from './types';
import {
  cleanCampaignId,
  ebaySoldUrl,
  platformById,
  quoteFlip,
  readCost,
  readFeePct,
  readResale,
  summarizeHaul,
  type FlipDraft,
  type FlipPlatform,
  type HaulSummary,
} from './reseller';

function formatUsd(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

function readPrice(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(n) || n <= 0 || n > 100_000) return null;
  return Math.round(n * 100) / 100;
}

export interface YardSaleItem {
  id: string;
  productName: string;
  brand?: string;
  /** Fair resale price from the scan's good-deal estimate. Omitted when that scan had no price. */
  fairPrice?: number;
  quantity: number;
  /** What the seller is asking. Omitted until they type one. Never filled in for them. */
  askingPrice?: number;
  /** What you would pay. When omitted, an older asking price is used as the buy cost. */
  buyCost?: number;
  /** Estimated resale. When omitted, the scan's fair price is used. */
  resalePrice?: number;
  platform?: FlipPlatform;
  /** Shipping you expect to pay. Omitted means $0. */
  shipping?: number;
  customFeePct?: number;
  notes?: string;
  addedAt: number;
}

export interface YardSaleLine extends YardSaleItem {
  /** fairPrice × quantity, or null when the fair price is unknown. */
  lineFair: number | null;
  /** askingPrice × quantity, or null when no asking price was entered. */
  lineAsking: number | null;
}

export interface YardSaleSummary {
  /** Physical items: the sum of quantities. */
  itemCount: number;
  rowCount: number;
  /** Sum of known fair prices × quantity. Null when nothing on the list has a fair price. */
  fairTotal: number | null;
  /** Sum of entered asking prices × quantity. Null when nobody has entered an asking price. */
  askingTotal: number | null;
  /** Quantities whose fair price is unknown. */
  unknownCount: number;
  pricedCount: number;
  /** Sum of buy costs × quantity. Null when nobody has entered one. */
  buyTotal: number | null;
  /** Sum of estimated resale × quantity. Null when no row has a resale price. */
  resaleTotal: number | null;
  /** Sum of estimated net profit × quantity. Null when profit can't be computed. */
  netTotal: number | null;
  bestFlip: HaulSummary['bestFlip'];
  items: YardSaleLine[];
}

export const MAX_YARD_ITEMS = 80;
export const MAX_YARD_QTY = 99;
export const YARD_SALE_STORAGE_KEY = 'swiftscan:yardsale:v1';

const round2 = (n: number) => Math.round(n * 100) / 100;

export function yardSaleItemId(productName: string): string {
  return productName.trim().toLowerCase().slice(0, 120);
}

function clampQty(n: unknown): number {
  const v = typeof n === 'number' ? n : typeof n === 'string' && n.trim() ? Number(n) : NaN;
  if (!Number.isFinite(v)) return 1;
  const whole = Math.round(v);
  if (whole < 1) return 1;
  if (whole > MAX_YARD_QTY) return MAX_YARD_QTY;
  return whole;
}

/** Fair price is only the scan's good-deal estimate. MSRP, store prices, and guesses are not used. */
export function yardSaleItemFromScan(result: ProductScanResult, now = Date.now()): YardSaleItem | null {
  const productName = result.productName?.trim();
  if (!productName) return null;
  const fair = readPrice(result.goodPrice);
  return {
    id: yardSaleItemId(productName),
    productName,
    brand: result.brand?.trim() || undefined,
    ...(fair != null ? { fairPrice: fair } : {}),
    quantity: 1,
    addedAt: now,
  };
}

/**
 * Adds a scanned item. The same product name increases quantity instead of creating a second row.
 * A later scan with no fair price does not wipe a fair price we already have.
 */
export function addYardSaleItem(list: YardSaleItem[], item: YardSaleItem): YardSaleItem[] {
  if (!item.id || !item.productName.trim()) return list;
  const existing = list.find((row) => row.id === item.id);
  const merged: YardSaleItem = existing
    ? {
        ...existing,
        productName: item.productName.trim(),
        brand: item.brand || existing.brand,
        ...(item.fairPrice != null || existing.fairPrice != null
          ? { fairPrice: item.fairPrice ?? existing.fairPrice }
          : {}),
        quantity: clampQty(existing.quantity + clampQty(item.quantity)),
        ...(existing.askingPrice != null ? { askingPrice: existing.askingPrice } : {}),
        ...flipCarry(existing),
        addedAt: item.addedAt,
      }
    : {
        ...item,
        productName: item.productName.trim(),
        quantity: clampQty(item.quantity),
        ...(item.fairPrice != null ? { fairPrice: item.fairPrice } : {}),
        ...(item.askingPrice != null ? { askingPrice: item.askingPrice } : {}),
        ...flipCarry(item),
      };
  return [merged, ...list.filter((row) => row.id !== item.id)].slice(0, MAX_YARD_ITEMS);
}

export function updateYardQuantity(list: YardSaleItem[], id: string, quantity: number): YardSaleItem[] {
  const qty = clampQty(quantity);
  return list.map((item) => (item.id === id ? { ...item, quantity: qty } : item));
}

export function updateYardAsking(list: YardSaleItem[], id: string, askingPrice?: number): YardSaleItem[] {
  const clean = readPrice(askingPrice);
  return list.map((item) => {
    if (item.id !== id) return item;
    if (clean == null) {
      const { askingPrice: _drop, ...rest } = item;
      return rest;
    }
    return { ...item, askingPrice: clean };
  });
}

export function removeYardSaleItem(list: YardSaleItem[], id: string): YardSaleItem[] {
  return list.filter((item) => item.id !== id);
}

function flipCarry(item: YardSaleItem): Partial<YardSaleItem> {
  const platform = platformById(item.platform)?.id;
  const notes = item.notes?.trim();
  return {
    ...(readCost(item.buyCost) != null ? { buyCost: readCost(item.buyCost)! } : {}),
    ...(readResale(item.resalePrice) != null ? { resalePrice: readResale(item.resalePrice)! } : {}),
    ...(platform ? { platform } : {}),
    ...(readCost(item.shipping) != null && readCost(item.shipping)! > 0 ? { shipping: readCost(item.shipping)! } : {}),
    ...(readFeePct(item.customFeePct) != null ? { customFeePct: readFeePct(item.customFeePct)! } : {}),
    ...(notes ? { notes: notes.slice(0, 240) } : {}),
  };
}

export type YardFlipPatch = Partial<FlipDraft> & { notes?: string | null };

/** Saves the flip calculator for one row. A null field clears it. Buy cost also updates asking price. */
export function updateYardFlip(list: YardSaleItem[], id: string, patch: YardFlipPatch): YardSaleItem[] {
  return list.map((item) => {
    if (item.id !== id) return item;
    const next: YardSaleItem = { ...item };
    if ('buyCost' in patch) {
      const buy = readCost(patch.buyCost);
      if (buy == null) {
        delete next.buyCost;
        delete next.askingPrice;
      } else {
        next.buyCost = buy;
        if (buy > 0) next.askingPrice = buy;
        else delete next.askingPrice;
      }
    }
    if ('resalePrice' in patch) {
      const resale = readResale(patch.resalePrice);
      if (resale == null) delete next.resalePrice;
      else next.resalePrice = resale;
    }
    if ('platform' in patch) {
      const platform = platformById(patch.platform);
      if (!platform) delete next.platform;
      else next.platform = platform.id;
    }
    if ('shipping' in patch) {
      const shipping = readCost(patch.shipping);
      if (shipping == null || shipping === 0) delete next.shipping;
      else next.shipping = shipping;
    }
    if ('customFeePct' in patch) {
      const pct = readFeePct(patch.customFeePct);
      if (pct == null) delete next.customFeePct;
      else next.customFeePct = pct;
    }
    if ('notes' in patch) {
      const notes = typeof patch.notes === 'string' ? patch.notes.trim().slice(0, 240) : '';
      if (!notes) delete next.notes;
      else next.notes = notes;
    }
    return next;
  });
}

function haulRow(item: YardSaleItem) {
  return {
    productName: item.productName,
    quantity: clampQty(item.quantity),
    buyCost: readCost(item.buyCost) ?? readPrice(item.askingPrice),
    resale: readResale(item.resalePrice) ?? readPrice(item.fairPrice),
    shipping: readCost(item.shipping),
    platform: item.platform,
    customFeePct: readFeePct(item.customFeePct),
  };
}

export function summarizeYardSale(items: YardSaleItem[]): YardSaleSummary {
  let itemCount = 0;
  let fairSum = 0;
  let fairLines = 0;
  let askingSum = 0;
  let askingLines = 0;
  let unknownCount = 0;
  let pricedCount = 0;

  const lines: YardSaleLine[] = items.map((item) => {
    const quantity = clampQty(item.quantity);
    const fair = readPrice(item.fairPrice);
    const asking = readPrice(item.askingPrice);
    itemCount += quantity;
    const lineFair = fair == null ? null : round2(fair * quantity);
    const lineAsking = asking == null ? null : round2(asking * quantity);
    if (lineFair == null) unknownCount += quantity;
    else {
      pricedCount += quantity;
      fairSum += lineFair;
      fairLines++;
    }
    if (lineAsking != null) {
      askingSum += lineAsking;
      askingLines++;
    }
    return {
      ...item,
      quantity,
      ...(fair != null ? { fairPrice: fair } : { fairPrice: undefined }),
      ...(asking != null ? { askingPrice: asking } : { askingPrice: undefined }),
      lineFair,
      lineAsking,
    };
  });

  const haul = summarizeHaul(items.map(haulRow));
  return {
    itemCount,
    rowCount: items.length,
    fairTotal: fairLines > 0 ? round2(fairSum) : null,
    askingTotal: askingLines > 0 ? round2(askingSum) : null,
    unknownCount,
    pricedCount,
    buyTotal: haul.buyTotal,
    resaleTotal: haul.resaleTotal,
    netTotal: haul.netTotal,
    bestFlip: haul.bestFlip,
    items: lines,
  };
}

export function parseYardSaleItems(raw: string | null): YardSaleItem[] {
  try {
    const parsed = raw ? JSON.parse(raw) : null;
    if (!Array.isArray(parsed)) return [];
    const valid: YardSaleItem[] = [];
    for (const row of parsed) {
      if (!row || typeof row !== 'object' || typeof row.productName !== 'string' || !row.productName.trim()) continue;
      const fair = readPrice(row.fairPrice);
      const asking = readPrice(row.askingPrice);
      const stored: YardSaleItem = {
        id: typeof row.id === 'string' && row.id ? row.id : yardSaleItemId(row.productName),
        productName: row.productName.trim(),
        brand: typeof row.brand === 'string' && row.brand.trim() ? row.brand.trim() : undefined,
        ...(fair != null ? { fairPrice: fair } : {}),
        quantity: clampQty(row.quantity),
        ...(asking != null ? { askingPrice: asking } : {}),
        buyCost: readCost(row.buyCost) ?? undefined,
        resalePrice: readResale(row.resalePrice) ?? undefined,
        platform: platformById(row.platform)?.id,
        shipping: readCost(row.shipping) ?? undefined,
        customFeePct: readFeePct(row.customFeePct) ?? undefined,
        notes: typeof row.notes === 'string' ? row.notes : undefined,
        addedAt: typeof row.addedAt === 'number' && Number.isFinite(row.addedAt) ? row.addedAt : 0,
      };
      valid.push({ ...stored, ...flipCarry(stored), ...(asking != null ? { askingPrice: asking } : {}) });
      if (valid.length >= MAX_YARD_ITEMS) break;
    }
    return valid;
  } catch {
    return [];
  }
}

function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  if (/[",\n\r]/.test(safe)) return `"${safe.replace(/"/g, '""')}"`;
  return safe;
}

function csvMoney(n: number | null): string {
  return n == null ? '' : n.toFixed(2);
}

/** Plain text for sharing. Unknown fair prices are the word "unknown", never $0. */
export function formatYardSaleText(items: YardSaleItem[]): string {
  const summary = summarizeYardSale(items);
  const lines = [
    'SwiftScan yard sale',
    `${summary.itemCount} ${summary.itemCount === 1 ? 'item' : 'items'}`,
    summary.fairTotal == null ? 'Fair total: unknown' : `Fair total: ${formatUsd(summary.fairTotal)}`,
  ];
  if (summary.unknownCount > 0) {
    lines.push(
      `${summary.unknownCount} ${summary.unknownCount === 1 ? 'item has' : 'items have'} no fair price and ${summary.unknownCount === 1 ? 'is' : 'are'} left out of the fair total.`,
    );
  }
  if (summary.askingTotal != null) lines.push(`Asking total: ${formatUsd(summary.askingTotal)}`);
  if (summary.buyTotal != null) lines.push(`Buy cost: ${formatUsd(summary.buyTotal)}`);
  if (summary.resaleTotal != null) lines.push(`Est. resale: ${formatUsd(summary.resaleTotal)}`);
  if (summary.netTotal != null) lines.push(`Est. net profit: ${formatUsd(summary.netTotal)}`);
  if (summary.bestFlip) lines.push(`Best flip: ${summary.bestFlip.productName} (${formatUsd(summary.bestFlip.netProfit)})`);
  lines.push('');
  for (const row of summary.items) {
    const qty = row.quantity === 1 ? '' : ` x ${row.quantity}`;
    const fair = row.fairPrice == null ? 'unknown' : formatUsd(row.fairPrice);
    const ask = row.askingPrice == null ? '' : `, asking ${formatUsd(row.askingPrice)}`;
    lines.push(`${row.productName}${qty}: fair ${fair}${ask}`);
  }
  return lines.join('\n');
}

function csvPct(n: number | null): string {
  if (n == null) return '';
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

export interface YardCsvOptions {
  ebayCampaignId?: string | null;
}

/**
 * Reseller haul spreadsheet. Money cells are line totals (× quantity).
 * Unknown prices stay blank, not zero, so a column sum stays honest.
 */
export function formatYardSaleCsv(items: YardSaleItem[], opts: YardCsvOptions = {}): string {
  const summary = summarizeYardSale(items);
  const campaignId = cleanCampaignId(opts.ebayCampaignId);
  const header = 'Item,Buy Cost,Est. Resale,Platform,Fees,Est. Net Profit,ROI %,Notes,Link';
  const rows = summary.items.map((row) => {
    const haul = haulRow(row);
    const quote = quoteFlip(haul);
    const qty = row.quantity;
    const label = qty > 1 ? `${row.productName} x${qty}` : row.productName;
    const hasPrice = quote.buyCost != null || quote.resale != null || !!row.platform;
    const line = (unit: number | null) => (unit == null ? null : round2(unit * qty));
    return [
      csvCell(label),
      csvMoney(line(quote.buyCost)),
      csvMoney(line(quote.resale)),
      hasPrice ? csvCell(quote.platformLabel) : '',
      csvMoney(line(quote.fees)),
      csvMoney(line(quote.netProfit)),
      csvPct(quote.roiPct),
      csvCell(row.notes || ''),
      csvCell(ebaySoldUrl(row.productName, campaignId)),
    ].join(',');
  });
  return [header, ...rows].join('\n');
}

export interface HaulCardFlip {
  name: string;
  profit: number;
}

/** Share card for a thrift haul. Money totals use only rows that have both a paid price and a resale estimate. */
export interface HaulCard {
  title: string;
  itemCount: number;
  totalPaid: number | null;
  resaleValue: number | null;
  netProfit: number | null;
  bestFlip: HaulCardFlip | null;
  /** True when at least one row was left out of the money totals. */
  partial: boolean;
  site: string;
}

export function buildHaulCard(items: YardSaleItem[]): HaulCard {
  const summary = summarizeYardSale(items);
  const partial = summary.items.some((row) => {
    const buy = readCost(row.buyCost) ?? readPrice(row.askingPrice);
    const resale = readResale(row.resalePrice) ?? readPrice(row.fairPrice);
    return buy == null || resale == null;
  });
  const best = summary.bestFlip;
  return {
    title: "Today's Thrift Haul",
    itemCount: summary.itemCount,
    totalPaid: summary.buyTotal,
    resaleValue: summary.resaleTotal,
    netProfit: summary.netTotal,
    bestFlip: best ? { name: best.productName, profit: best.netProfit } : null,
    partial,
    site: 'swiftscan.store',
  };
}

export function formatHaulCardText(card: HaulCard): string {
  const money = (v: number | null, missing: string) => (v == null ? missing : formatUsd(v));
  const lines = [
    card.title,
    'SwiftScan',
    '',
    `Items scanned: ${card.itemCount}`,
    `Total paid: ${money(card.totalPaid, 'add what you paid')}`,
    `Est. resale value: ${money(card.resaleValue, 'unknown')}`,
    `Est. net profit: ${money(card.netProfit, 'unknown')}`,
  ];
  if (card.bestFlip) lines.push(`Best flip: ${card.bestFlip.name} (${formatUsd(card.bestFlip.profit)})`);
  if (card.partial) lines.push('Items missing a paid price or a resale estimate are left out of the money totals.');
  lines.push('', card.site);
  return lines.join('\n');
}

/** Free accounts can try yard sale until the same daily scan limit a normal scan uses. */
export function yardSaleScanGate(usage: { isPro?: boolean; exhausted?: boolean } | null | undefined): 'scan' | 'upgrade' {
  if (!usage || usage.isPro) return 'scan';
  if (usage.exhausted) return 'upgrade';
  return 'scan';
}
