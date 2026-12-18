/**
 * Receipt keeper, return/warranty deadlines, and price-match checks.
 * Dates are calendar days (YYYY-MM-DD), not invented prices.
 * A copy lives in mobile/src/lib/receipts.ts; keep the two identical.
 */

export const RECEIPT_STORAGE_KEY = 'ss_receipts';
export const SAVE_RECEIPT_EVENT = 'swiftscan:open-receipt';
export const FREE_RECEIPT_LIMIT = 5;
export const MAX_STORED_RECEIPTS = 500;
export const MAX_PHOTO_CHARS = 48_000;
export const REMINDER_LEAD_DAYS = 3;
export const EXPIRING_SOON_DAYS = 7;
const DAY = 24 * 60 * 60 * 1000;

export const RETURN_PRESETS = [
  { id: 'amazon', label: 'Amazon', days: 30 },
  { id: 'target', label: 'Target', days: 90 },
  { id: 'walmart', label: 'Walmart', days: 90 },
  { id: 'bestbuy', label: 'Best Buy', days: 15 },
  { id: 'costco-electronics', label: 'Costco Electronics', days: 90 },
  { id: 'homedepot', label: 'Home Depot', days: 90 },
  { id: 'apple', label: 'Apple', days: 14 },
  { id: 'custom', label: 'Custom days', days: null },
] as const;

export type ReturnPresetId = (typeof RETURN_PRESETS)[number]['id'];

export const WARRANTY_PRESETS = [
  { id: 'none', label: 'None' },
  { id: '90d', label: '90 days' },
  { id: '1y', label: '1 year' },
  { id: '2y', label: '2 years' },
  { id: '3y', label: '3 years' },
  { id: 'custom', label: 'Custom months/date' },
] as const;

export type WarrantyPresetId = (typeof WARRANTY_PRESETS)[number]['id'];

export interface PriceMatchPolicy {
  id: 'target' | 'bestbuy' | 'costco' | 'homedepot' | 'walmart' | 'amazon';
  label: string;
  days: number;
  kind: 'price-match' | 'return-rebuy';
  note: string;
}

export const PRICE_MATCH_POLICIES: readonly PriceMatchPolicy[] = [
  { id: 'target', label: 'Target', days: 14, kind: 'price-match', note: 'Target price match is typically 14 days after purchase.' },
  { id: 'bestbuy', label: 'Best Buy', days: 15, kind: 'price-match', note: 'Best Buy price match is typically 15 days after purchase.' },
  { id: 'costco', label: 'Costco', days: 30, kind: 'price-match', note: 'Costco price adjustment is typically 30 days after purchase.' },
  { id: 'homedepot', label: 'Home Depot', days: 30, kind: 'price-match', note: 'Home Depot price match is typically 30 days after purchase.' },
  { id: 'walmart', label: 'Walmart', days: 90, kind: 'return-rebuy', note: 'Walmart price adjustments are generally a return and rebuy inside the 90-day return window.' },
  { id: 'amazon', label: 'Amazon', days: 30, kind: 'return-rebuy', note: 'Amazon price adjustments are generally a return and rebuy inside the 30-day return window.' },
];

const POLICY_MATCH: { id: PriceMatchPolicy['id']; re: RegExp }[] = [
  { id: 'bestbuy', re: /best\s*buy/i },
  { id: 'homedepot', re: /home\s*depot/i },
  { id: 'walmart', re: /\bwal-?mart\b/i },
  { id: 'target', re: /\btarget\b/i },
  { id: 'costco', re: /\bcostco\b/i },
  { id: 'amazon', re: /\bamazon\b/i },
];

export interface ReceiptLine {
  title: string;
  price?: number;
}

export interface ReceiptDraft {
  storeName: string;
  itemTitle: string;
  purchaseDate: string;
  purchasePrice: number;
  notes?: string;
  photo?: string | null;
  lineItems?: ReceiptLine[];
  returnPreset: ReturnPresetId;
  returnDays?: number;
  warrantyPreset: WarrantyPresetId;
  warrantyMonths?: number;
  warrantyEndDate?: string;
  latestPrice?: number | null;
  latestPriceAt?: number | null;
  latestPriceSource?: 'history' | 'check' | null;
  emailReminder?: boolean;
}

export interface Receipt {
  id: string;
  storeName: string;
  itemTitle: string;
  purchaseDate: string;
  purchasePrice: number;
  notes?: string;
  photo?: string;
  lineItems?: ReceiptLine[];
  returnPreset: ReturnPresetId;
  returnDays?: number;
  warrantyPreset: WarrantyPresetId;
  warrantyMonths?: number;
  warrantyEndDate?: string;
  latestPrice?: number;
  latestPriceAt?: number;
  latestPriceSource?: 'history' | 'check';
  emailReminder?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ReceiptSeed {
  source: 'scan' | 'flip' | 'manual';
  storeName?: string;
  itemTitle?: string;
  purchaseDate?: string;
  purchasePrice?: number;
  notes?: string;
  lineItems?: ReceiptLine[];
  latestPrice?: number;
  latestPriceAt?: number;
}

export type DeadlineKind = 'return' | 'warranty';
export type DeadlineFilter = 'soon' | 'returns' | 'warranties' | 'all';

export interface DeadlineItem {
  id: string;
  receiptId: string;
  kind: DeadlineKind;
  storeName: string;
  itemTitle: string;
  dateYmd: string;
  daysLeft: number;
  purchasePrice: number;
}

export interface PriceAdjustment {
  eligible: boolean;
  savings: number | null;
  deadlineYmd: string | null;
  daysLeft: number | null;
  message: string | null;
  policyLabel: string | null;
  kind: 'price-match' | 'return-rebuy' | null;
}

export type UpsertError = 'invalid' | 'free_limit' | 'storage_limit';

export function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

export function parseYmd(ymd: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 2000 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return dt;
}

export function formatYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function todayYmd(now = Date.now()): string {
  return formatYmd(new Date(now));
}

export function addDays(ymd: string, days: number): string | null {
  const dt = parseYmd(ymd);
  if (!dt || !Number.isInteger(days)) return null;
  dt.setDate(dt.getDate() + days);
  return formatYmd(dt);
}

/** Calendar months, clamped to the last real day (Jan 31 + 1 month = Feb 28/29). */
export function addMonths(ymd: string, months: number): string | null {
  const dt = parseYmd(ymd);
  if (!dt || !Number.isInteger(months)) return null;
  const day = dt.getDate();
  const target = new Date(dt.getFullYear(), dt.getMonth() + months, 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(day, last));
  return formatYmd(target);
}

/** Whole calendar days until `deadlineYmd`. 0 on that day, negative after it. */
export function daysRemaining(deadlineYmd: string, now = Date.now()): number | null {
  const end = parseYmd(deadlineYmd);
  if (!end) return null;
  const today = new Date(now);
  const startToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((end.getTime() - startToday.getTime()) / DAY);
}

export function reminderYmd(deadlineYmd: string): string | null {
  return addDays(deadlineYmd, -REMINDER_LEAD_DAYS);
}

export function daysLeftLabel(days: number): string {
  if (days < 0) return 'Closed';
  if (days === 0) return 'Last day';
  if (days === 1) return '1 day left';
  return `${days} days left`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatDeadlineLabel(ymd: string, now = Date.now()): string {
  const dt = parseYmd(ymd);
  if (!dt) return ymd;
  const base = `${MONTHS[dt.getMonth()]} ${dt.getDate()}`;
  return dt.getFullYear() === new Date(now).getFullYear() ? base : `${base}, ${dt.getFullYear()}`;
}

export function formatDrop(n: number): string {
  const rounded = roundMoney(n);
  if (Math.abs(rounded - Math.round(rounded)) < 0.001) return `$${Math.round(rounded)}`;
  return `$${rounded.toFixed(2)}`;
}

export function policyForStore(storeName: string): PriceMatchPolicy | null {
  const hit = POLICY_MATCH.find((p) => p.re.test(storeName));
  return hit ? PRICE_MATCH_POLICIES.find((p) => p.id === hit.id) || null : null;
}

const STORE_RETURN: Record<PriceMatchPolicy['id'], ReturnPresetId> = {
  amazon: 'amazon',
  target: 'target',
  walmart: 'walmart',
  bestbuy: 'bestbuy',
  costco: 'costco-electronics',
  homedepot: 'homedepot',
};

export function suggestReturnPreset(storeName: string): ReturnPresetId | null {
  const policy = policyForStore(storeName);
  if (policy) return STORE_RETURN[policy.id];
  if (/\bapple\b/i.test(storeName)) return 'apple';
  return null;
}

export function storePolicyHint(storeName: string): string | null {
  const policy = policyForStore(storeName);
  const presetId = suggestReturnPreset(storeName);
  const preset = RETURN_PRESETS.find((p) => p.id === presetId);
  if (!policy && !preset?.days) return null;
  const parts: string[] = [];
  if (preset?.days) parts.push(`${preset.label} returns are typically ${preset.days} days.`);
  if (policy) parts.push(policy.note);
  parts.push('Store policies vary. Confirm with the store before you count on a return or a price adjustment.');
  return parts.join(' ');
}

export function returnDaysFor(receipt: { returnPreset: ReturnPresetId; returnDays?: number }): number | null {
  if (receipt.returnPreset === 'custom') {
    const n = receipt.returnDays;
    return typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= 3650 ? n : null;
  }
  const preset = RETURN_PRESETS.find((p) => p.id === receipt.returnPreset);
  return preset?.days ?? null;
}

export function returnDeadline(receipt: { purchaseDate: string; returnPreset: ReturnPresetId; returnDays?: number }): string | null {
  const days = returnDaysFor(receipt);
  if (!days) return null;
  return addDays(receipt.purchaseDate, days);
}

export function warrantyDeadline(receipt: {
  purchaseDate: string;
  warrantyPreset: WarrantyPresetId;
  warrantyMonths?: number;
  warrantyEndDate?: string;
}): string | null {
  if (receipt.warrantyPreset === 'none') return null;
  if (receipt.warrantyPreset === '90d') return addDays(receipt.purchaseDate, 90);
  if (receipt.warrantyPreset === '1y') return addMonths(receipt.purchaseDate, 12);
  if (receipt.warrantyPreset === '2y') return addMonths(receipt.purchaseDate, 24);
  if (receipt.warrantyPreset === '3y') return addMonths(receipt.purchaseDate, 36);
  if (receipt.warrantyEndDate && parseYmd(receipt.warrantyEndDate)) return receipt.warrantyEndDate;
  const months = receipt.warrantyMonths;
  if (typeof months === 'number' && Number.isInteger(months) && months > 0 && months <= 120) {
    return addMonths(receipt.purchaseDate, months);
  }
  return null;
}

export function deadlineItems(receipts: Receipt[], now = Date.now()): DeadlineItem[] {
  const out: DeadlineItem[] = [];
  for (const r of receipts) {
    const ret = returnDeadline(r);
    const retDays = ret ? daysRemaining(ret, now) : null;
    if (ret && retDays != null) {
      out.push({
        id: `${r.id}:return`,
        receiptId: r.id,
        kind: 'return',
        storeName: r.storeName,
        itemTitle: r.itemTitle,
        dateYmd: ret,
        daysLeft: retDays,
        purchasePrice: r.purchasePrice,
      });
    }
    const war = warrantyDeadline(r);
    const warDays = war ? daysRemaining(war, now) : null;
    if (war && warDays != null) {
      out.push({
        id: `${r.id}:warranty`,
        receiptId: r.id,
        kind: 'warranty',
        storeName: r.storeName,
        itemTitle: r.itemTitle,
        dateYmd: war,
        daysLeft: warDays,
        purchasePrice: r.purchasePrice,
      });
    }
  }
  return out.sort((a, b) => a.dateYmd.localeCompare(b.dateYmd) || a.itemTitle.localeCompare(b.itemTitle) || a.kind.localeCompare(b.kind));
}

export function filterDeadlines(items: DeadlineItem[], filter: DeadlineFilter): DeadlineItem[] {
  return items.filter((item) => {
    if (item.daysLeft < 0) return false;
    if (filter === 'soon') return item.daysLeft <= EXPIRING_SOON_DAYS;
    if (filter === 'returns') return item.kind === 'return';
    if (filter === 'warranties') return item.kind === 'warranty';
    return true;
  });
}

/** Savings only when a real recorded price is lower. Missing, equal, or higher prices are not a drop. */
export function priceDropSavings(purchasePrice: number, latestPrice: number | undefined | null): number | null {
  if (!(purchasePrice > 0) || latestPrice == null || !Number.isFinite(latestPrice) || !(latestPrice > 0)) return null;
  const savings = roundMoney(purchasePrice - latestPrice);
  return savings >= 0.01 ? savings : null;
}

export function priceMatchWindow(
  receipt: Receipt,
  now = Date.now(),
): { deadlineYmd: string | null; daysLeft: number | null; policy: PriceMatchPolicy | null; via: 'policy' | 'return' | null } {
  const policy = policyForStore(receipt.storeName);
  if (policy) {
    const deadlineYmd = addDays(receipt.purchaseDate, policy.days);
    const daysLeft = deadlineYmd ? daysRemaining(deadlineYmd, now) : null;
    return { deadlineYmd, daysLeft, policy, via: daysLeft != null && daysLeft >= 0 ? 'policy' : null };
  }
  const deadlineYmd = returnDeadline(receipt);
  const daysLeft = deadlineYmd ? daysRemaining(deadlineYmd, now) : null;
  return { deadlineYmd, daysLeft, policy: null, via: daysLeft != null && daysLeft >= 0 ? 'return' : null };
}

/** The window to watch for a price drop after purchase, or null when there's no paid price or the window has closed. */
export function priceDropWatch(receipt: Receipt, now = Date.now()): { deadlineYmd: string } | null {
  if (!(receipt.purchasePrice > 0)) return null;
  const w = priceMatchWindow(receipt, now);
  return w.via && w.deadlineYmd && (w.daysLeft ?? -1) >= 0 ? { deadlineYmd: w.deadlineYmd } : null;
}

export function priceAdjustment(receipt: Receipt, now = Date.now()): PriceAdjustment {
  const window = priceMatchWindow(receipt, now);
  const savings = priceDropSavings(receipt.purchasePrice, receipt.latestPrice);
  const open = window.via != null && (window.daysLeft ?? -1) >= 0 && !!window.deadlineYmd;
  const base = {
    savings: open ? savings : null,
    deadlineYmd: window.deadlineYmd,
    daysLeft: window.daysLeft,
    policyLabel: window.policy?.label ?? null,
    kind: window.policy?.kind ?? (window.via === 'return' ? 'return-rebuy' as const : null),
  };
  if (!open || savings == null || !window.deadlineYmd) {
    return { ...base, eligible: false, message: null };
  }
  return {
    ...base,
    eligible: true,
    savings,
    message: `Dropped ${formatDrop(savings)} — eligible for price adjustment before ${formatDeadlineLabel(window.deadlineYmd, now)}`,
  };
}

const icsEsc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

function utcStamp(t: number): string {
  return new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
}

/** All-day calendar event on the return deadline or warranty expiration. */
export function icsForDeadline(
  item: { receiptId: string; kind: DeadlineKind; itemTitle: string; storeName: string; dateYmd: string; purchasePrice?: number },
  now = Date.now(),
): string {
  const end = addDays(item.dateYmd, 1);
  if (!end || !parseYmd(item.dateYmd)) return '';
  const ymd = item.dateYmd.replace(/-/g, '');
  const uid = `${item.receiptId}-${item.kind}`.replace(/[^a-z0-9-]/gi, '').slice(0, 48) || 'receipt';
  const summary = item.kind === 'return'
    ? `Return deadline: ${item.itemTitle}${item.storeName ? ` at ${item.storeName}` : ''}`
    : `Warranty ends: ${item.itemTitle}${item.storeName ? ` (${item.storeName})` : ''}`;
  const paid = typeof item.purchasePrice === 'number' && item.purchasePrice > 0 ? `You paid $${item.purchasePrice.toFixed(2)}. ` : '';
  const description = `${paid}SwiftScan reminder for ${item.dateYmd}. Store policies vary — confirm the return or warranty with the store. https://www.swiftscan.store`;
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//SwiftScan//Receipts//EN',
    'BEGIN:VEVENT',
    `UID:${uid}@swiftscan.store`,
    `DTSTAMP:${utcStamp(now)}`,
    `DTSTART;VALUE=DATE:${ymd}`,
    `DTEND;VALUE=DATE:${end.replace(/-/g, '')}`,
    `SUMMARY:${icsEsc(summary)}`,
    `DESCRIPTION:${icsEsc(description)}`,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

function cleanText(value: unknown, max: number): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function cleanNotes(value: unknown): string {
  return String(value ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .trim()
    .slice(0, 500);
}

function moneyOrUndef(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || !(value > 0) || value > 100000) return undefined;
  return roundMoney(value);
}

export function acceptPhoto(dataUrl: string | null | undefined): string | undefined {
  if (!dataUrl || typeof dataUrl !== 'string') return undefined;
  if (!dataUrl.startsWith('data:image/jpeg;base64,')) return undefined;
  if (dataUrl.length < 32 || dataUrl.length > MAX_PHOTO_CHARS) return undefined;
  return dataUrl;
}

function cleanLines(raw: unknown): ReceiptLine[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const lines: ReceiptLine[] = [];
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue;
    const title = cleanText((row as ReceiptLine).title, 120);
    if (!title) continue;
    const price = moneyOrUndef((row as ReceiptLine).price);
    lines.push(price ? { title, price } : { title });
    if (lines.length >= 12) break;
  }
  return lines.length ? lines : undefined;
}

function isPreset<T extends string>(id: unknown, list: readonly { id: T }[]): id is T {
  return list.some((p) => p.id === id);
}

function newId(now: number): string {
  return `r_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function blankDraft(now = Date.now()): ReceiptDraft {
  return {
    storeName: '',
    itemTitle: '',
    purchaseDate: todayYmd(now),
    purchasePrice: 0,
    returnPreset: 'custom',
    returnDays: 30,
    warrantyPreset: 'none',
  };
}

export function draftFromSeed(seed: ReceiptSeed | null | undefined, now = Date.now()): ReceiptDraft {
  const base = blankDraft(now);
  if (!seed) return base;
  const storeName = cleanText(seed.storeName, 80);
  const preset = suggestReturnPreset(storeName);
  const purchasePrice = moneyOrUndef(seed.purchasePrice) ?? 0;
  const latest = moneyOrUndef(seed.latestPrice);
  const purchaseDate = seed.purchaseDate && parseYmd(seed.purchaseDate) ? seed.purchaseDate : base.purchaseDate;
  return {
    ...base,
    storeName,
    itemTitle: cleanText(seed.itemTitle, 160),
    purchaseDate,
    purchasePrice,
    notes: cleanNotes(seed.notes) || undefined,
    lineItems: seed.lineItems,
    returnPreset: preset || 'custom',
    returnDays: preset ? undefined : 30,
    latestPrice: latest,
    latestPriceAt: latest && typeof seed.latestPriceAt === 'number' ? seed.latestPriceAt : latest ? now : undefined,
    latestPriceSource: latest ? 'history' : undefined,
  };
}

function buildReceipt(input: ReceiptDraft, id: string, createdAt: number, updatedAt: number, previous?: Receipt): Receipt | null {
  const storeName = cleanText(input.storeName, 80);
  const itemTitle = cleanText(input.itemTitle, 160);
  if (!storeName || !itemTitle || !parseYmd(input.purchaseDate)) return null;
  const purchasePrice = moneyOrUndef(input.purchasePrice);
  if (!purchasePrice) return null;
  if (!isPreset(input.returnPreset, RETURN_PRESETS) || !isPreset(input.warrantyPreset, WARRANTY_PRESETS)) return null;
  if (input.returnPreset === 'custom' && !returnDaysFor({ returnPreset: 'custom', returnDays: input.returnDays })) return null;
  if (input.warrantyPreset === 'custom' && !warrantyDeadline({
    purchaseDate: input.purchaseDate,
    warrantyPreset: 'custom',
    warrantyMonths: input.warrantyMonths,
    warrantyEndDate: input.warrantyEndDate,
  })) return null;

  const photo = input.photo === null ? undefined : input.photo === undefined ? previous?.photo : acceptPhoto(input.photo);
  const latest = input.latestPrice === null ? undefined : input.latestPrice === undefined ? previous?.latestPrice : moneyOrUndef(input.latestPrice);
  const notes = input.notes === undefined ? previous?.notes : cleanNotes(input.notes) || undefined;
  const receipt: Receipt = {
    id,
    storeName,
    itemTitle,
    purchaseDate: input.purchaseDate,
    purchasePrice,
    returnPreset: input.returnPreset,
    warrantyPreset: input.warrantyPreset,
    createdAt,
    updatedAt,
  };
  if (notes) receipt.notes = notes;
  if (photo) receipt.photo = photo;
  const lines = input.lineItems === undefined ? previous?.lineItems : cleanLines(input.lineItems);
  if (lines) receipt.lineItems = lines;
  if (input.returnPreset === 'custom' && input.returnDays) receipt.returnDays = input.returnDays;
  if (input.warrantyPreset === 'custom') {
    if (input.warrantyEndDate && parseYmd(input.warrantyEndDate)) receipt.warrantyEndDate = input.warrantyEndDate;
    else if (typeof input.warrantyMonths === 'number') receipt.warrantyMonths = input.warrantyMonths;
  }
  if (latest) {
    receipt.latestPrice = latest;
    const at = input.latestPrice === undefined ? previous?.latestPriceAt : input.latestPriceAt;
    if (typeof at === 'number' && at > 0) receipt.latestPriceAt = at;
    const source = input.latestPrice === undefined ? previous?.latestPriceSource : input.latestPriceSource;
    if (source === 'history' || source === 'check') receipt.latestPriceSource = source;
  }
  if (input.emailReminder === undefined ? previous?.emailReminder : input.emailReminder) receipt.emailReminder = true;
  return receipt;
}

export function upsertReceipt(
  list: Receipt[],
  input: ReceiptDraft,
  opts: { isPro: boolean; now?: number; id?: string },
): { receipts: Receipt[]; error?: UpsertError } {
  const now = opts.now ?? Date.now();
  const existing = opts.id ? list.find((r) => r.id === opts.id) : undefined;
  if (!existing && !opts.isPro && list.length >= FREE_RECEIPT_LIMIT) {
    return { receipts: list, error: 'free_limit' };
  }
  if (!existing && list.length >= MAX_STORED_RECEIPTS) {
    return { receipts: list, error: 'storage_limit' };
  }
  const receipt = buildReceipt(input, existing?.id || opts.id || newId(now), existing?.createdAt || now, now, existing);
  if (!receipt) return { receipts: list, error: 'invalid' };
  const next = [receipt, ...list.filter((r) => r.id !== receipt.id)].slice(0, MAX_STORED_RECEIPTS);
  return { receipts: next };
}

export function removeReceipt(list: Receipt[], id: string): Receipt[] {
  return list.filter((r) => r.id !== id);
}

export function recordCheckedPrice(list: Receipt[], id: string, price: number, at = Date.now()): Receipt[] {
  const clean = moneyOrUndef(price);
  if (!clean) return list;
  let changed = false;
  const next = list.map((r) => {
    if (r.id !== id) return r;
    changed = true;
    return { ...r, latestPrice: clean, latestPriceAt: at, latestPriceSource: 'check' as const, updatedAt: at };
  });
  return changed ? next : list;
}

export function parseReceipts(raw: string | null): Receipt[] {
  try {
    const v = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(v)) return [];
    const out: Receipt[] = [];
    for (const row of v) {
      if (!row || typeof row !== 'object' || typeof row.id !== 'string') continue;
      const built = buildReceipt(row as ReceiptDraft, row.id, typeof row.createdAt === 'number' ? row.createdAt : Date.now(), typeof row.updatedAt === 'number' ? row.updatedAt : Date.now());
      if (built) out.push(built);
      if (out.length >= MAX_STORED_RECEIPTS) break;
    }
    return out;
  } catch {
    return [];
  }
}

/** Drop oldest photos, then oldest receipts, until the JSON fits. Never invents data. */
export function fitReceiptsForStorage(list: Receipt[], maxChars = 4_500_000): Receipt[] {
  let next = list.slice(0, MAX_STORED_RECEIPTS);
  const size = () => JSON.stringify(next).length;
  if (size() <= maxChars) return next;
  const oldestPhoto = [...next].filter((r) => r.photo).sort((a, b) => a.updatedAt - b.updatedAt);
  for (const r of oldestPhoto) {
    if (size() <= maxChars) break;
    next = next.map((x) => (x.id === r.id ? { ...x, photo: undefined } : x));
  }
  while (size() > maxChars && next.length > 1) {
    const oldest = [...next].sort((a, b) => a.createdAt - b.createdAt)[0];
    next = next.filter((x) => x.id !== oldest.id);
  }
  if (size() > maxChars && next[0]?.photo) next = [{ ...next[0], photo: undefined }];
  return next;
}

function csvCell(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

export function receiptsToCsv(list: Receipt[]): string {
  const header = ['Store', 'Item', 'Purchase date', 'Purchase price', 'Return deadline', 'Warranty deadline', 'Latest price', 'Savings', 'Items', 'Notes'];
  const rows = list.map((r) => {
    const savings = priceDropSavings(r.purchasePrice, r.latestPrice);
    const items = (r.lineItems || []).map((line) => (line.price ? `${line.title} ($${line.price.toFixed(2)})` : line.title)).join('; ');
    return [
      r.storeName,
      r.itemTitle,
      r.purchaseDate,
      r.purchasePrice.toFixed(2),
      returnDeadline(r) || '',
      warrantyDeadline(r) || '',
      r.latestPrice ? r.latestPrice.toFixed(2) : '',
      savings ? savings.toFixed(2) : '',
      items,
      r.notes || '',
    ].map(csvCell).join(',');
  });
  return [header.join(','), ...rows].join('\r\n');
}

const MONTH_INDEX: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

/** A date printed on a receipt. Unreadable or incomplete dates stay empty. */
export function readReceiptDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const s = value.trim();
  let y = 0;
  let m = 0;
  let d = 0;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  const long = /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/.exec(s);
  if (iso) {
    y = Number(iso[1]);
    m = Number(iso[2]);
    d = Number(iso[3]);
  } else if (us) {
    m = Number(us[1]);
    d = Number(us[2]);
    y = Number(us[3]);
  } else if (long) {
    const mi = MONTH_INDEX[long[1].slice(0, 3).toLowerCase()];
    if (!mi) return null;
    m = mi;
    d = Number(long[2]);
    y = Number(long[3]);
  } else {
    return null;
  }
  const ymd = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return parseYmd(ymd) ? ymd : null;
}

export interface ScannedReceipt {
  storeName?: string | null;
  purchaseDate?: string | null;
  total?: number | null;
  items?: { name?: string | null; price?: number | null }[] | null;
}

/** Prefill from a receipt photo the user chose to scan. Never sums lines into a total. */
export function prefillFromReceiptScan(scan: ScannedReceipt | null | undefined): ReceiptSeed {
  const items: ReceiptLine[] = [];
  for (const it of scan?.items || []) {
    const title = cleanText(it?.name, 120);
    if (!title) continue;
    const price = moneyOrUndef(it?.price);
    items.push(price ? { title, price } : { title });
    if (items.length >= 12) break;
  }
  const total = moneyOrUndef(scan?.total);
  const purchaseDate = readReceiptDate(scan?.purchaseDate) || undefined;
  const storeName = cleanText(scan?.storeName, 80) || undefined;
  let itemTitle = '';
  let purchasePrice: number | undefined;
  if (items.length === 1) {
    itemTitle = items[0].title;
    purchasePrice = total ?? items[0].price;
  } else if (items.length > 1) {
    itemTitle = `${items[0].title} + ${items.length - 1} more`.slice(0, 160);
    purchasePrice = total;
  }
  return { source: 'manual', storeName, itemTitle, purchaseDate, purchasePrice, lineItems: items.length ? items : undefined };
}

export function recordedPriceFromScan(scan: {
  goodPrice?: number | null;
  priceHistory?: { points?: { t?: number; price?: number }[] | null } | null;
} | null | undefined): { price: number; at?: number } | null {
  if (!scan) return null;
  const points = (scan.priceHistory?.points || []).filter(
    (p): p is { t: number; price: number } => !!p && typeof p.price === 'number' && p.price > 0 && Number.isFinite(p.price) && typeof p.t === 'number' && p.t > 0,
  );
  if (points.length) {
    const latest = points.reduce((a, b) => (b.t >= a.t ? b : a));
    return { price: roundMoney(latest.price), at: latest.t };
  }
  const good = moneyOrUndef(scan.goodPrice);
  return good ? { price: good } : null;
}
