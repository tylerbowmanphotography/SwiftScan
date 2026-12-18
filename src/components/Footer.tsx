import React from 'react';
import { ScanBarcode } from 'lucide-react';
import { AffiliateConfig, hasAffiliateIds } from '../utils/affiliate';
import { STORE_PAGES } from '../data/stores';

export function Footer({ affiliate }: { affiliate: AffiliateConfig }) {
  const hasAmazon = !!affiliate.amazonTag;
  return (
    <footer className="mt-16 border-t border-stone-200/80 bg-white/70 pb-32 pt-10 dark:border-white/10 dark:bg-ink-900/50 sm:pb-12">
      <div className="mx-auto max-w-6xl space-y-6 px-4 sm:px-6">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-pink-600 text-white">
              <ScanBarcode size={19} aria-hidden />
            </span>
            <div>
              <p className="text-lg font-black leading-none tracking-tight text-slate-900 dark:text-white">
                Swift<span className="text-pink-600 dark:text-pink-400">Scan</span>
              </p>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">Snap it. Know what it&rsquo;s worth.</p>
            </div>
          </div>
          <nav aria-label="Legal" className="flex gap-6 text-sm font-bold text-slate-700 dark:text-slate-200">
            <a href="/prices" className="underline-offset-4 hover:text-pink-700 hover:underline dark:hover:text-pink-300">Prices</a>
            <a href="/deals" className="underline-offset-4 hover:text-pink-700 hover:underline dark:hover:text-pink-300">Deals</a>
            <a href="/receipts" className="underline-offset-4 hover:text-pink-700 hover:underline dark:hover:text-pink-300">Receipts</a>
            <a href="/privacy" className="underline-offset-4 hover:text-pink-700 hover:underline dark:hover:text-pink-300">Privacy Policy</a>
            <a href="/terms" className="underline-offset-4 hover:text-pink-700 hover:underline dark:hover:text-pink-300">Terms of Service</a>
          </nav>
        </div>

        <nav aria-label="Reseller calculators" className="flex flex-wrap gap-x-4 gap-y-2 text-sm font-bold text-slate-700 dark:text-slate-200">
          <a href="/tools/ebay-fee-calculator" className="underline-offset-4 hover:text-pink-700 hover:underline dark:hover:text-pink-300">eBay fees</a>
          <a href="/tools/poshmark-fee-calculator" className="underline-offset-4 hover:text-pink-700 hover:underline dark:hover:text-pink-300">Poshmark fees</a>
          <a href="/tools/mercari-fee-calculator" className="underline-offset-4 hover:text-pink-700 hover:underline dark:hover:text-pink-300">Mercari fees</a>
          <a href="/tools/depop-fee-calculator" className="underline-offset-4 hover:text-pink-700 hover:underline dark:hover:text-pink-300">Depop fees</a>
          <a href="/tools/whatnot-fee-calculator" className="underline-offset-4 hover:text-pink-700 hover:underline dark:hover:text-pink-300">Whatnot fees</a>
          <a href="/tools/etsy-fee-calculator" className="underline-offset-4 hover:text-pink-700 hover:underline dark:hover:text-pink-300">Etsy fees</a>
          <a href="/tools/reseller-profit-calculator" className="underline-offset-4 hover:text-pink-700 hover:underline dark:hover:text-pink-300">Reseller profit</a>
        </nav>

        <nav aria-label="Store deals" className="flex flex-wrap gap-x-4 gap-y-2 text-sm font-bold text-slate-700 dark:text-slate-200">
          {STORE_PAGES.map((s) => (
            <a key={s.slug} href={`/deals/${s.slug}`} className="underline-offset-4 hover:text-pink-700 hover:underline dark:hover:text-pink-300">
              {s.name}
            </a>
          ))}
        </nav>

        <div className="space-y-1.5 border-t border-stone-200/80 pt-5 text-xs leading-relaxed text-slate-600 dark:border-white/10 dark:text-slate-400">
          {hasAmazon && (
            <p className="font-semibold">As an Amazon Associate I earn from qualifying purchases.</p>
          )}
          {hasAffiliateIds(affiliate) && (
            <p>
              Some links on SwiftScan are affiliate links. We may earn a commission if you buy through them, at no extra cost to you.
            </p>
          )}
          <p>
            Prices shown are AI estimates, not live store prices. Always confirm the final price at the retailer.
          </p>
          <p>Product and hero photos from Unsplash.</p>
        </div>
      </div>
    </footer>
  );
}
