/**
 * My Flips ledger: what you paid, what you sold for, and the profit.
 * Stored on the device. A copy lives in mobile/src/lib/flips.ts; keep them identical.
 */

export type FlipStatus = 'active' | 'sold';

export interface Flip {
  id: string;
  productName: string;
  brand?: string;
  upc?: string;
  buyPrice: number;
  source?: string;
  note?: string;
  boughtAt: number;
  expectedSale?: number;
  status: FlipStatus;
  salePrice?: number;
  marketplace?: string;
  fees?: number;
  shipping?: number;
  soldAt?: number;
}

export interface FlipDraft {
  productName: string;
  brand?: string;
  upc?: string;
  buyPrice: number;
  source?: string;
  note?: string;
  boughtAt?: number;
  expectedSale?: number;
}

export interface SoldDetails {
  salePrice: number;
  marketplace?: string;
  fees?: number;
  shipping?: number;
  soldAt?: number;
}

export interface FlipSummary {
  /** Net profit of flips sold in the calendar month of `now`. */
  monthNet: number;
  /** Net profit ÷ cost of every sold flip, in percent. Null when nothing has sold. */
  overallRoi: number | null;
  soldCount: number;
  /** Sum of buy prices still unsold. */
  activeValue: number;
  activeCount: number;
}

export interface FlipPrefill {
  productName: string;
  brand?: string;
  upc?: string;
  expectedSale?: number;
  buyPrice?: number;
  source?: string;
}

export const FREE_ACTIVE_FLIP_LIMIT = 10;
export const MAX_FLIPS = 500;
export const FLIPS_STORAGE_KEY = 'swiftscan:flips:v1';

const cents = (n: number) => Math.round(n * 100) / 100;

export function parseMoneyInput(raw: string): number | null {
  const n = Number(String(raw).replace(/[$,\s]/g, ''));
  if (!Number.isFinite(n) || n <= 0 || n > 100_000) return null;
  return cents(n);
}

export function optionalMoney(raw: string): number {
  const n = Number(String(raw).replace(/[$,\s]/g, ''));
  if (!Number.isFinite(n) || n <= 0 || n > 100_000) return 0;
  return cents(n);
}

const pad = (n: number) => String(n).padStart(2, '0');

export function formatDateInput(t: number): string {
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseDateInput(value: string, fallback = Date.now()): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return fallback;
  const t = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12).getTime();
  return Number.isFinite(t) ? t : fallback;
}

function cleanText(value: string | undefined, max: number): string | undefined {
  const text = (value || '').trim();
  return text ? text.slice(0, max) : undefined;
}

export function flipNet(flip: Flip): number | null {
  if (flip.status !== 'sold') return null;
  if (!(flip.salePrice && flip.salePrice > 0) || !(flip.buyPrice > 0)) return null;
  const fees = flip.fees && flip.fees > 0 ? flip.fees : 0;
  const shipping = flip.shipping && flip.shipping > 0 ? flip.shipping : 0;
  return cents(flip.salePrice - fees - shipping - flip.buyPrice);
}

export function flipRoi(flip: Flip): number | null {
  const net = flipNet(flip);
  if (net == null || !(flip.buyPrice > 0)) return null;
  return Math.round((net / flip.buyPrice) * 1000) / 10;
}

export function activeFlipCount(list: Flip[]): number {
  return list.filter((flip) => flip.status === 'active').length;
}

export function canAddActiveFlip(list: Flip[], isPro: boolean): boolean {
  const active = activeFlipCount(list);
  if (isPro) return list.length < MAX_FLIPS;
  return active < FREE_ACTIVE_FLIP_LIMIT;
}

export type AddFlipResult = { ok: true; flips: Flip[] } | { ok: false; reason: 'limit' | 'invalid' };

export function addFlip(list: Flip[], draft: FlipDraft, isPro: boolean, now = Date.now()): AddFlipResult {
  const productName = (draft.productName || '').trim();
  const buyPrice = typeof draft.buyPrice === 'number' ? cents(draft.buyPrice) : NaN;
  if (!productName || !(buyPrice > 0) || buyPrice > 100_000) return { ok: false, reason: 'invalid' };
  if (!canAddActiveFlip(list, isPro)) return { ok: false, reason: 'limit' };
  const expected = typeof draft.expectedSale === 'number' && draft.expectedSale > 0 ? cents(draft.expectedSale) : undefined;
  const flip: Flip = {
    id: `flip_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    productName: productName.slice(0, 160),
    brand: cleanText(draft.brand, 80),
    upc: cleanText(draft.upc, 20),
    buyPrice,
    source: cleanText(draft.source, 80),
    note: cleanText(draft.note, 240),
    boughtAt: draft.boughtAt && draft.boughtAt > 0 ? draft.boughtAt : now,
    ...(expected ? { expectedSale: expected } : {}),
    status: 'active',
  };
  return { ok: true, flips: [flip, ...list].slice(0, MAX_FLIPS) };
}

export function markFlipSold(list: Flip[], id: string, sold: SoldDetails, now = Date.now()): Flip[] {
  const salePrice = typeof sold.salePrice === 'number' ? cents(sold.salePrice) : NaN;
  if (!(salePrice > 0) || salePrice > 100_000) return list;
  return list.map((flip) => {
    if (flip.id !== id || flip.status === 'sold') return flip;
    const fees = sold.fees && sold.fees > 0 ? cents(sold.fees) : 0;
    const shipping = sold.shipping && sold.shipping > 0 ? cents(sold.shipping) : 0;
    return {
      ...flip,
      status: 'sold' as const,
      salePrice,
      marketplace: cleanText(sold.marketplace, 80),
      fees,
      shipping,
      soldAt: sold.soldAt && sold.soldAt > 0 ? sold.soldAt : now,
    };
  });
}

export function removeFlip(list: Flip[], id: string): Flip[] {
  return list.filter((flip) => flip.id !== id);
}

export function summarizeFlips(list: Flip[], now = Date.now()): FlipSummary {
  const start = new Date(now);
  const monthStart = new Date(start.getFullYear(), start.getMonth(), 1).getTime();
  const active = list.filter((flip) => flip.status === 'active' && flip.buyPrice > 0);
  const sold = list.filter((flip) => flipNet(flip) != null);
  const monthNet = cents(
    sold.filter((flip) => (flip.soldAt || 0) >= monthStart).reduce((sum, flip) => sum + (flipNet(flip) || 0), 0),
  );
  const cost = sold.reduce((sum, flip) => sum + flip.buyPrice, 0);
  const net = sold.reduce((sum, flip) => sum + (flipNet(flip) || 0), 0);
  return {
    monthNet,
    overallRoi: cost > 0 ? Math.round((net / cost) * 1000) / 10 : null,
    soldCount: sold.length,
    activeValue: cents(active.reduce((sum, flip) => sum + flip.buyPrice, 0)),
    activeCount: active.length,
  };
}

function csvCell(value: string | number | undefined | null): string {
  const text = value == null ? '' : String(value);
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

const moneyCell = (n: number | undefined | null, present: boolean) => (present && typeof n === 'number' && Number.isFinite(n) ? n.toFixed(2) : '');

/** Tax-ready CSV. The screen only offers this to Pro. */
export function formatFlipsCsv(list: Flip[]): string {
  const header = ['Product', 'Status', 'Buy price', 'Source', 'Bought', 'Expected resale', 'Sale price', 'Marketplace', 'Fees', 'Shipping', 'Sold', 'Net', 'ROI %'];
  const rows = list.map((flip) => {
    const net = flipNet(flip);
    const roi = flipRoi(flip);
    const sold = flip.status === 'sold';
    return [
      flip.productName,
      flip.status,
      flip.buyPrice.toFixed(2),
      flip.source || '',
      formatDateInput(flip.boughtAt),
      flip.expectedSale ? flip.expectedSale.toFixed(2) : '',
      moneyCell(flip.salePrice, sold),
      flip.marketplace || '',
      sold ? (flip.fees || 0).toFixed(2) : '',
      sold ? (flip.shipping || 0).toFixed(2) : '',
      sold && flip.soldAt ? formatDateInput(flip.soldAt) : '',
      net == null ? '' : net.toFixed(2),
      roi == null ? '' : roi.toFixed(1),
    ].map(csvCell).join(',');
  });
  return [header.join(','), ...rows].join('\n');
}

export function parseFlips(raw: string | null): Flip[] {
  try {
    const value = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(value)) return [];
    const flips: Flip[] = [];
    for (const row of value) {
      if (!row || typeof row.id !== 'string' || typeof row.productName !== 'string') continue;
      const buyPrice = typeof row.buyPrice === 'number' ? cents(row.buyPrice) : NaN;
      if (!(buyPrice > 0) || (row.status !== 'active' && row.status !== 'sold')) continue;
      const flip: Flip = {
        id: row.id,
        productName: String(row.productName).slice(0, 160),
        brand: cleanText(row.brand, 80),
        upc: cleanText(row.upc, 20),
        buyPrice,
        source: cleanText(row.source, 80),
        note: cleanText(row.note, 240),
        boughtAt: typeof row.boughtAt === 'number' && row.boughtAt > 0 ? row.boughtAt : Date.now(),
        status: row.status,
      };
      if (typeof row.expectedSale === 'number' && row.expectedSale > 0) flip.expectedSale = cents(row.expectedSale);
      if (row.status === 'sold' && typeof row.salePrice === 'number' && row.salePrice > 0) {
        flip.salePrice = cents(row.salePrice);
        flip.marketplace = cleanText(row.marketplace, 80);
        flip.fees = typeof row.fees === 'number' && row.fees > 0 ? cents(row.fees) : 0;
        flip.shipping = typeof row.shipping === 'number' && row.shipping > 0 ? cents(row.shipping) : 0;
        flip.soldAt = typeof row.soldAt === 'number' && row.soldAt > 0 ? row.soldAt : flip.boughtAt;
      } else if (row.status === 'sold') {
        flip.status = 'active';
      }
      flips.push(flip);
      if (flips.length >= MAX_FLIPS) break;
    }
    return flips;
  } catch {
    return [];
  }
}
