/**
 * Digits from a camera read, keeping a trailing X so ISBN-10 check digits survive.
 * Returns null when the text is not a barcode (8–14 digits, or 9 digits + X).
 */
export function normalizeScannedCode(raw: string | null | undefined): string | null {
  const compact = String(raw || "").toUpperCase().replace(/[^0-9X]/g, "");
  if (/^\d{9}X$/.test(compact) || /^\d{8,14}$/.test(compact)) return compact;
  return null;
}

/** The last digit of every UPC, EAN and GTIN is worked out from the others. */
function checkDigitOk(code: string): boolean {
  let sum = 0;
  for (let i = code.length - 2, w = 3; i >= 0; i--, w = 4 - w) sum += Number(code[i]) * w;
  return (10 - (sum % 10)) % 10 === Number(code[code.length - 1]);
}

function isbn10Ok(code: string): boolean {
  let sum = 0;
  for (let i = 0; i < 10; i++) sum += (code[i] === 'X' ? 10 : Number(code[i])) * (10 - i);
  return sum % 11 === 0;
}

/** Small-package UPC-E (8 digits) written out as the full 12-digit UPC-A. */
function expandUpcE(code: string): string | null {
  if (!/^[01]\d{7}$/.test(code)) return null;
  const d = code.slice(1, 7);
  const last = d[5];
  const body =
    last <= '2' ? d.slice(0, 2) + last + '0000' + d.slice(2, 5)
    : last === '3' ? d.slice(0, 3) + '00000' + d.slice(3, 5)
    : last === '4' ? d.slice(0, 4) + '00000' + d[4]
    : d.slice(0, 5) + '0000' + last;
  return code[0] + body + code[7];
}

export type ScannedCode = { kind: 'product'; code: string } | { kind: 'store' } | null;

/**
 * What the camera just read. 'product' is a real product barcode. 'store' is a tag code the shop
 * made for itself (letters, or digits without a valid check digit): no database can know it, and
 * scanning it again never helps. The camera already rejects blurry UPC and EAN reads.
 */
export function classifyScan(raw: string | null | undefined, type?: string): ScannedCode {
  const text = String(raw || '').toUpperCase().replace(/[\s-]/g, '');
  if (text.length < 6) return null;
  if (type === 'upc_e') {
    const full = expandUpcE(text);
    if (full && checkDigitOk(full)) return { kind: 'product', code: full };
  }
  const code = /^[0-9X]+$/.test(text) ? normalizeScannedCode(text) : null;
  if (code) {
    if (code.length === 10 && isbn10Ok(code)) return { kind: 'product', code };
    if (/^(\d{8}|\d{12,14})$/.test(code) && checkDigitOk(code)) return { kind: 'product', code };
  }
  return { kind: 'store' };
}
