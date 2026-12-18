/**
 * Scans saved on the device when the network drops, then sent later.
 * A copy lives in mobile/src/lib/offlineQueue.ts; keep them identical.
 */

export type QueuedScanKind = 'barcode' | 'text' | 'photo';

export interface QueuedScan {
  id: string;
  createdAt: number;
  kind: QueuedScanKind;
  label: string;
  body: Record<string, unknown>;
  /** When the scan was started for the yard sale list. Not sent to the server. */
  yardSale?: boolean;
}

export const OFFLINE_QUEUE_KEY = 'swiftscan:offline-queue:v1';
export const MAX_QUEUED_SCANS = 12;
export const MAX_PHOTO_CHARS = 1_500_000;

export type FlushResult =
  | { type: 'found'; data: unknown }
  | { type: 'done' }
  | { type: 'limit' }
  | { type: 'stop' };

export function classifyScanBody(body: Record<string, unknown>): { kind: QueuedScanKind; label: string } | null {
  const barcode = typeof body.barcode === 'string' ? body.barcode.trim() : '';
  if (barcode) return { kind: 'barcode', label: barcode.slice(0, 32) };
  const image = typeof body.imageBase64 === 'string' ? body.imageBase64 : '';
  if (image.length > 20) {
    const query = typeof body.textQuery === 'string' ? body.textQuery.trim() : '';
    return { kind: 'photo', label: (query || 'Photo scan').slice(0, 80) };
  }
  const text = typeof body.textQuery === 'string' ? body.textQuery.trim() : '';
  if (text) return { kind: 'text', label: text.slice(0, 80) };
  return null;
}

/** Drop the hi-res photo copy. Refuse a photo that cannot fit in local storage. */
export function prepareQueuedScan(body: Record<string, unknown>, now = Date.now()): Omit<QueuedScan, 'id'> | null {
  const classified = classifyScanBody(body);
  if (!classified) return null;
  let stored = body;
  if (classified.kind === 'photo') {
    const image = String(body.imageBase64 || '');
    if (image.length > MAX_PHOTO_CHARS) return null;
    const { imageBase64Hi: _hi, ...rest } = body;
    stored = rest;
  }
  return { createdAt: now, kind: classified.kind, label: classified.label, body: stored };
}

export function enqueueScan(list: QueuedScan[], body: Record<string, unknown>, now = Date.now(), yardSale = false): QueuedScan[] | null {
  const prepared = prepareQueuedScan(body, now);
  if (!prepared) return null;
  const item: QueuedScan = {
    ...prepared,
    id: `q_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    ...(yardSale ? { yardSale: true } : {}),
  };
  return [item, ...list].slice(0, MAX_QUEUED_SCANS);
}

export function removeQueuedScan(list: QueuedScan[], id: string): QueuedScan[] {
  return list.filter((item) => item.id !== id);
}

/**
 * True only for a dropped connection. An HTTP response, including 4xx and 5xx, is not a network loss.
 * Timeouts are not treated as offline: the server may already have counted the scan.
 */
export function isNetworkLoss(input: { online?: boolean; status?: number; error?: unknown }): boolean {
  if (input.online === false) return true;
  if (input.status != null && input.status !== 0) return false;
  const message = input.error instanceof Error ? input.error.message : typeof input.error === 'string' ? input.error : '';
  if (/timed out|took too long|aborted|abort/i.test(message)) return false;
  if (input.status === 0 && /network|failed to fetch|load failed|offline|internet/i.test(message)) return true;
  if (input.status == null && /failed to fetch|network error|network request failed|load failed|offline/i.test(message)) return true;
  return false;
}

export function parseQueue(raw: string | null): QueuedScan[] {
  try {
    const value = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(value)) return [];
    const items: QueuedScan[] = [];
    for (const row of value) {
      if (!row || typeof row.id !== 'string' || !row.body || typeof row.body !== 'object') continue;
      const prepared = prepareQueuedScan(row.body as Record<string, unknown>, typeof row.createdAt === 'number' ? row.createdAt : Date.now());
      if (!prepared) continue;
      items.push({ ...prepared, id: row.id, createdAt: prepared.createdAt, ...(row.yardSale === true ? { yardSale: true } : {}) });
      if (items.length >= MAX_QUEUED_SCANS) break;
    }
    return items;
  } catch {
    return [];
  }
}

/**
 * Send oldest queued scans first. Stop and keep the rest when the network drops or the free limit is hit.
 * A finished response that is not a product (unknown barcode, bad request) is removed.
 */
export async function flushOfflineQueue(
  queue: QueuedScan[],
  post: (body: Record<string, unknown>) => Promise<FlushResult>,
): Promise<{ remaining: QueuedScan[]; found: { data: unknown; kind: QueuedScanKind; yardSale?: boolean }[] }> {
  const remaining = [...queue];
  const found: { data: unknown; kind: QueuedScanKind; yardSale?: boolean }[] = [];
  for (const item of [...remaining].reverse()) {
    let result: FlushResult;
    try {
      result = await post(item.body);
    } catch {
      break;
    }
    if (result.type === 'stop' || result.type === 'limit') break;
    const index = remaining.findIndex((row) => row.id === item.id);
    if (index >= 0) remaining.splice(index, 1);
    if (result.type === 'found') found.push({ data: result.data, kind: item.kind, ...(item.yardSale ? { yardSale: true } : {}) });
  }
  return { remaining, found };
}
