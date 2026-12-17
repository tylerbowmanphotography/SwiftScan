/** Store coupon pages. Names match the website's /deals/<slug> list (src/data/stores.ts). */
export const STORE_PAGES = [
  { name: 'Amazon', slug: 'amazon' },
  { name: 'Walmart', slug: 'walmart' },
  { name: 'Target', slug: 'target' },
  { name: 'Best Buy', slug: 'best-buy' },
  { name: 'Home Depot', slug: 'home-depot' },
  { name: "Lowe's", slug: 'lowes' },
  { name: 'Costco', slug: 'costco' },
  { name: "Kohl's", slug: 'kohls' },
  { name: 'Nike', slug: 'nike' },
  { name: 'Apple', slug: 'apple' },
] as const;

export type StorePage = (typeof STORE_PAGES)[number];

const key = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');

export function storePageForRetailer(retailer: string): StorePage | undefined {
  const n = key(retailer);
  if (n.length < 3) return undefined;
  return STORE_PAGES.find((s) => {
    const name = key(s.name);
    const slug = key(s.slug);
    return n === name || n === slug || n.startsWith(name) || n.startsWith(slug);
  });
}
