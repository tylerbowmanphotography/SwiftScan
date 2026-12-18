import React, { useEffect, useState } from 'react';
import { BadgePercent, ExternalLink, Share2, Sparkles, X } from 'lucide-react';
import type { ProductScanResult } from '../types';
import { getAffiliateUrl } from '../utils/affiliate';
import { formatUsd } from '../utils/money';
import { publicPriceUrl } from '../utils/pricePage';
import { potentialSaving, priceMatchOffer, savingShareText } from '../utils/priceMatch';

/** "Price-match it": a cheaper big-store price, and a full-screen view to show the cashier. */
export function PriceMatchCard({ result }: { result: ProductScanResult }) {
  const offer = priceMatchOffer(result.priceComparison);
  const [showing, setShowing] = useState(false);
  useEffect(() => {
    if (!showing) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setShowing(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showing]);
  if (!offer) return null;
  const live = offer.url ? getAffiliateUrl(offer.url, offer.source, result.productName) : '#';
  const stores = offer.matchAt.map((m) => m.store).join(', ');
  const top = offer.matchAt.find((m) => m.saving);

  return (
    <section className="ss-card space-y-3 rounded-3xl p-6" aria-label="Price match">
      <div className="flex items-center gap-2">
        <BadgePercent size={18} className="text-pink-600 dark:text-pink-300" />
        <h2 className="text-base font-bold text-slate-900 dark:text-white">Price-match it</h2>
      </div>
      <p className="text-sm text-slate-700 dark:text-slate-200">
        {offer.source} looks to have it for about <strong>{formatUsd(offer.price)}</strong>
        {top ? <>, about {formatUsd(top.saving!)} less than {top.store}</> : null}. {stores} may match a competitor's price at the register.
      </p>
      <button
        type="button"
        onClick={() => setShowing(true)}
        className="w-full rounded-2xl bg-pink-600 px-4 py-3 text-sm font-extrabold text-white hover:bg-pink-700"
      >
        Show the cashier
      </button>
      <p className="text-[11px] leading-snug text-slate-500 dark:text-slate-400">
        Estimate, not a live price. Stores usually need the identical item, in stock, sold by the retailer itself, and they set their own rules. Ask before you buy.
      </p>

      {showing ? (
        <div className="fixed inset-0 z-[70] flex flex-col bg-white p-6 text-slate-900 dark:bg-ink-950 dark:text-white" role="dialog" aria-modal="true" aria-label="Show the cashier">
          <button type="button" onClick={() => setShowing(false)} className="ml-auto rounded-full p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10" aria-label="Close">
            <X size={22} />
          </button>
          <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 text-center">
            <p className="text-sm font-bold uppercase tracking-wide text-slate-500">Price match request</p>
            <p className="text-xl font-extrabold leading-tight">{result.productName}</p>
            <p className="text-6xl font-black tracking-tight text-pink-600 dark:text-pink-300">{formatUsd(offer.price)}</p>
            <p className="text-lg font-bold">at {offer.source}</p>
            {offer.url ? (
              <a href={live} target="_blank" rel="noopener noreferrer sponsored" className="inline-flex items-center justify-center gap-2 rounded-2xl bg-slate-900 px-4 py-4 text-base font-extrabold text-white dark:bg-white dark:text-slate-900">
                Open the live {offer.source} page <ExternalLink size={18} />
              </a>
            ) : null}
            <p className="text-sm text-slate-600 dark:text-slate-300">Show the live page so the cashier sees today's price. SwiftScan's number is an estimate.</p>
          </div>
        </div>
      ) : null}
    </section>
  );
}

/** Shown after a real saving: share it, and (for free users) a gentle Pro nudge. */
export function SavingsCard({ result, isPro, onUpgrade }: { result: ProductScanResult; isPro?: boolean; onUpgrade?: () => void }) {
  const saving = potentialSaving(result);
  const [copied, setCopied] = useState(false);
  if (!saving) return null;
  const share = async () => {
    const url = publicPriceUrl(result);
    const text = savingShareText(result.productName, saving, formatUsd);
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ title: `Save on ${result.productName}`, text, url });
        return;
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
    }
    try {
      await navigator.clipboard.writeText(`${text} ${url}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard unavailable */
    }
  };
  return (
    <section className="space-y-3 rounded-3xl border border-emerald-200 bg-emerald-50 p-6 dark:border-emerald-900/40 dark:bg-emerald-950/30" aria-label="Potential saving">
      <p className="text-sm font-extrabold text-emerald-900 dark:text-emerald-200">
        You could save about {formatUsd(saving.amount)} ({saving.pct}%) by buying at the lowest price we found.
      </p>
      <button type="button" onClick={() => { void share(); }} className="inline-flex items-center gap-2 rounded-2xl border border-emerald-300 bg-white px-4 py-2 text-sm font-bold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-transparent dark:text-emerald-200">
        <Share2 size={16} /> {copied ? 'Link copied' : 'Share this find'}
      </button>
      {!isPro && onUpgrade ? (
        <button type="button" onClick={onUpgrade} className="flex w-full items-start gap-2 rounded-2xl bg-white/70 p-3 text-left text-xs text-slate-700 hover:bg-white dark:bg-white/5 dark:text-slate-200">
          <Sparkles size={16} className="mt-0.5 shrink-0 text-pink-600" />
          <span>
            <strong>Finds like this add up.</strong> Pro gives you unlimited scans and more price alerts, so you catch the next drop too. See Pro
          </span>
        </button>
      ) : null}
      <p className="text-[11px] text-emerald-900/70 dark:text-emerald-200/70">Based on SwiftScan's estimates of store prices, not money already saved.</p>
    </section>
  );
}
