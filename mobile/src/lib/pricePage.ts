/**
 * Public price-check URLs: https://www.swiftscan.store/p/<barcode-or-slug>
 * Slug rules match src/utils/pricePage.ts so the share button and the server
 * publish the same path. Missing prices are never invented here.
 */

export const PRICE_SITE = 'https://www.swiftscan.store';

const BARCODE_RE = /^\d{8,14}$/;

export function productSlug(productName?: string | null, barcode?: string | null): string | null {
  const code = String(barcode ?? '').replace(/[\s-]/g, '');
  if (BARCODE_RE.test(code)) return code;
  return slugifyName(productName);
}

export function slugifyName(productName?: string | null): string | null {
  const name = String(productName ?? '').trim();
  if (!name) return null;
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, ' and ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');
  return slug.length >= 2 ? slug : null;
}

export function pricePageUrl(slug: string): string {
  return `${PRICE_SITE}/p/${slug}`;
}

/** Absolute URL for the share button. Prefers the URL the server stored. */
export function publicPriceUrl(result: {
  productName?: string | null;
  shareUrl?: string | null;
  identification?: { upc?: string | null } | null;
}): string {
  const given = result.shareUrl?.trim();
  if (given && /^https:\/\/[\w.-]+\/p\/[A-Za-z0-9-]+$/.test(given)) return given;
  const slug = productSlug(result.productName, result.identification?.upc);
  return slug ? pricePageUrl(slug) : `${PRICE_SITE}/`;
}
