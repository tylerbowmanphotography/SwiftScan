/**
 * Digits from a camera read, keeping a trailing X so ISBN-10 check digits survive.
 * Returns null when the text is not a barcode (8–14 digits, or 9 digits + X).
 */
export function normalizeScannedCode(raw: string | null | undefined): string | null {
  const compact = String(raw || "").toUpperCase().replace(/[^0-9X]/g, "");
  if (/^\d{9}X$/.test(compact) || /^\d{8,14}$/.test(compact)) return compact;
  return null;
}
