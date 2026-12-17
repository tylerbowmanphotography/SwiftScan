import React, { useState } from 'react';
import {
  Camera,
  Search,
  ScanBarcode,
  Gauge,
  ListChecks,
  Store,
  BellRing,
  Check,
  Loader2,
  Cpu,
  Tags,
} from 'lucide-react';
import { startCheckout } from '../utils/api';
import { formatProPrice, type ProPrice } from '../utils/proOffer';

/* ------------------------------------------------------------------ */
/* Hero                                                                */
/* ------------------------------------------------------------------ */

interface HeroProps {
  onOpenScanner: () => void;
  onOpenSearch: () => void;
  onOpenYardSale?: () => void;
}

const EXAMPLE_STORES = [
  { name: 'Target', price: '$27.99', note: 'Lowest estimate' },
  { name: 'Walmart', price: '$28.49', note: '' },
  { name: 'Amazon', price: '$29.95', note: '' },
];

export function Hero({ onOpenScanner, onOpenSearch, onOpenYardSale }: HeroProps) {
  return (
    <section
      aria-labelledby="hero-title"
      className="rounded-3xl border border-stone-200/90 bg-white p-6 shadow-soft dark:border-white/10 dark:bg-ink-900 sm:p-10 lg:p-14"
    >
      <div className="grid gap-8 lg:grid-cols-[1.15fr_0.85fr] lg:items-center lg:gap-12">
        {/* Copy */}
        <div className="space-y-6">
          <p className="ss-eyebrow">Price check for barcodes &amp; shelf tags</p>

          <h1
            id="hero-title"
            className="text-[2.45rem] font-extrabold leading-[1.06] tracking-tight text-[#141413] text-balance dark:text-white sm:text-[3.35rem]"
          >
            Snap it.
            <br />
            <span className="text-pink-600 dark:text-pink-400">Know what it&rsquo;s worth.</span>
          </h1>

          <p className="max-w-xl text-base leading-relaxed text-stone-600 dark:text-slate-300 sm:text-lg">
            Point your camera at a barcode, tag or product. SwiftScan estimates the fair price range, gives a plain verdict, and shows store links so you don&rsquo;t overpay.
          </p>

          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <button
              type="button"
              onClick={onOpenScanner}
              className="ss-btn-primary min-h-[3.5rem] px-7 text-base"
            >
              <Camera size={20} aria-hidden />
              <span>Scan an item</span>
            </button>
            <button
              type="button"
              onClick={onOpenSearch}
              className="ss-btn-secondary min-h-[3.5rem] px-6 text-base"
            >
              <Search size={18} className="text-pink-600 dark:text-pink-400" aria-hidden />
              <span>Search by name</span>
            </button>
            {onOpenYardSale && (
              <button
                type="button"
                onClick={onOpenYardSale}
                className="ss-btn-secondary min-h-[3.5rem] px-6 text-base"
              >
                <Tags size={18} className="text-pink-600 dark:text-pink-400" aria-hidden />
                <span>Yard sale list</span>
              </button>
            )}
          </div>

          <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm font-semibold text-stone-600 dark:text-slate-300">
            {['Free to start', 'Works in your browser', 'Real barcode lookups'].map((t) => (
              <li key={t} className="inline-flex items-center gap-1.5">
                <Check size={15} className="text-emerald-700 dark:text-emerald-400" aria-hidden />
                {t}
              </li>
            ))}
          </ul>
        </div>

        {/* Example retail price tag card (illustrative) */}
        <div className="mx-auto w-full max-w-md rounded-2xl border border-stone-200 bg-[#f7f6f3] p-5 dark:border-white/10 dark:bg-ink-950 sm:p-6">
          <div className="flex items-center justify-between gap-2 border-b border-stone-200/80 pb-3 dark:border-white/10">
            <span className="text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-slate-400">
              Example check · Estimates only
            </span>
            <span className="rounded-md bg-pink-100 px-2 py-0.5 text-[11px] font-bold text-pink-700 dark:bg-pink-950/60 dark:text-pink-300">
              Good deal
            </span>
          </div>

          <div className="mt-4 space-y-1">
            <p className="text-xs font-semibold text-stone-500 dark:text-slate-400">Tide · Household</p>
            <h2 className="text-lg font-extrabold text-[#141413] dark:text-white">
              Tide Liquid Detergent 92 fl oz
            </h2>
          </div>

          <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl border border-stone-200/90 bg-white p-3.5 dark:border-white/10 dark:bg-ink-900">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wide text-stone-500 dark:text-slate-400">Typical</p>
              <p className="mt-0.5 text-base font-bold tabular-nums text-stone-700 dark:text-slate-200">$34.99</p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wide text-pink-600 dark:text-pink-400">Good price</p>
              <p className="mt-0.5 text-base font-extrabold tabular-nums text-pink-600 dark:text-pink-400">$28.00</p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">Great deal</p>
              <p className="mt-0.5 text-base font-extrabold tabular-nums text-emerald-700 dark:text-emerald-400">$24.50</p>
            </div>
          </div>

          <p className="mt-2.5 text-xs font-semibold tabular-nums text-stone-500 dark:text-slate-400">
            Unit price: about $0.30/fl oz (estimate)
          </p>

          <ul className="mt-4 divide-y divide-stone-200/80 rounded-xl border border-stone-200/90 bg-white px-3.5 dark:divide-white/10 dark:border-white/10 dark:bg-ink-900">
            {EXAMPLE_STORES.map((s) => (
              <li key={s.name} className="flex items-center justify-between py-2.5 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-[#141413] dark:text-white">{s.name}</span>
                  {s.note && <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">{s.note}</span>}
                </div>
                <span className="font-bold tabular-nums text-stone-700 dark:text-slate-200">{s.price}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* How it works                                                        */
/* ------------------------------------------------------------------ */

const STEPS = [
  {
    n: '01',
    icon: ScanBarcode,
    title: 'Snap it',
    body: 'Scan a barcode, take a photo of the item, or search by name. No app install required on web.',
  },
  {
    n: '02',
    icon: Cpu,
    title: 'We look it up',
    body: 'Barcodes match product databases first. Photos and searches estimate prices across retailers.',
  },
  {
    n: '03',
    icon: Tags,
    title: 'You decide',
    body: 'See a verdict from Steal to Overpriced, estimated target prices, unit cost, and store links.',
  },
];

export function HowItWorks() {
  return (
    <section id="how-title" aria-labelledby="how-heading" className="scroll-mt-24 space-y-6">
      <div className="max-w-xl space-y-1.5">
        <p className="ss-eyebrow">How it works</p>
        <h2 id="how-heading" className="text-2xl font-extrabold tracking-tight text-[#141413] dark:text-white sm:text-3xl">
          Three steps to a smarter buy
        </h2>
      </div>
      <ol className="grid gap-4 sm:grid-cols-3">
        {STEPS.map((s) => (
          <li key={s.title} className="ss-card rounded-2xl p-6 space-y-3">
            <div className="flex items-center justify-between">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-stone-200 bg-[#f7f6f3] text-pink-600 dark:border-white/10 dark:bg-ink-950 dark:text-pink-400">
                <s.icon size={20} aria-hidden />
              </span>
              <span className="text-xs font-extrabold tabular-nums text-stone-400 dark:text-slate-500">{s.n}</span>
            </div>
            <h3 className="text-lg font-extrabold text-[#141413] dark:text-white">{s.title}</h3>
            <p className="text-sm leading-relaxed text-stone-600 dark:text-slate-300">{s.body}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Features                                                            */
/* ------------------------------------------------------------------ */

export function Features({ alertsAvailable, onOpenYardSale }: { alertsAvailable: boolean; onOpenYardSale?: () => void }) {
  const items = [
    {
      icon: Gauge,
      title: 'Deal verdict',
      body: 'Rated Steal, Good deal, Fair or Overpriced from estimated price ranges and typical retail.',
    },
    {
      icon: ListChecks,
      title: 'Pros, cons and unit cost',
      body: 'Plain summaries of strengths, tradeoffs, key specs, and estimated price per ounce or count.',
    },
    {
      icon: Store,
      title: 'Store comparison',
      body: 'Estimated prices and direct links for Amazon, Walmart, Target, Best Buy, eBay, and more.',
    },
    {
      icon: Tags,
      title: 'Yard sale list',
      body: 'Scan many items into one list. Fair prices and the running total come from each price check. Unknown prices stay unknown.',
      onOpen: onOpenYardSale,
    },
    ...(alertsAvailable
      ? [
          {
            icon: BellRing,
            title: 'Price alerts',
            body: 'Set a target price on any item and get an email or push notification when it drops.',
          },
        ]
      : []),
  ];
  return (
    <section aria-labelledby="features-title" className="space-y-6">
      <div className="max-w-xl space-y-1.5">
        <p className="ss-eyebrow">What you get</p>
        <h2 id="features-title" className="text-2xl font-extrabold tracking-tight text-[#141413] dark:text-white sm:text-3xl">
          Quick answers, right at the shelf
        </h2>
      </div>
      <div className={`grid gap-4 sm:grid-cols-2 ${items.length > 3 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>
        {items.map((f) => {
          const body = (
            <>
              <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-stone-200 bg-[#f7f6f3] text-pink-600 dark:border-white/10 dark:bg-ink-950 dark:text-pink-400">
                <f.icon size={20} aria-hidden />
              </span>
              <h3 className="text-base font-extrabold text-[#141413] dark:text-white">{f.title}</h3>
              <p className="text-sm leading-relaxed text-stone-600 dark:text-slate-300">{f.body}</p>
            </>
          );
          if ('onOpen' in f && f.onOpen) {
            return (
              <button key={f.title} type="button" onClick={f.onOpen} className="ss-card ss-card-hover space-y-3 rounded-2xl p-6 text-left">
                {body}
              </button>
            );
          }
          return (
            <div key={f.title} className="ss-card ss-card-hover space-y-3 rounded-2xl p-6">
              {body}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Pro                                                                 */
/* ------------------------------------------------------------------ */

interface ProProps {
  paidEnabled: boolean;
  isPro: boolean;
  onSignInRequired: () => void;
  price?: ProPrice | null;
}

export function ProSection({ paidEnabled, isPro, onSignInRequired, price }: ProProps) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // With Pro sales off, only people who already have Pro see this section.
  if (!paidEnabled && !isPro) return null;

  const upgrade = async () => {
    setBusy(true);
    setNote(null);
    const r = await startCheckout();
    setBusy(false);
    if (r.url) {
      window.location.href = r.url;
    } else if (r.signInRequired) {
      onSignInRequired();
    } else {
      setNote(r.error || 'Checkout is unavailable right now.');
    }
  };

  return (
    <section
      id="pro"
      aria-labelledby="pro-title"
      className="scroll-mt-24 rounded-3xl border border-stone-800 bg-[#141413] p-6 text-white sm:p-10 lg:p-12"
    >
      <div className="grid gap-8 lg:grid-cols-[1.2fr_0.8fr] lg:items-center">
        <div className="space-y-4">
          <p className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-pink-300">SwiftScan Pro</p>
          <h2 id="pro-title" className="text-2xl font-extrabold tracking-tight sm:text-3xl">
            Scan as much as you want
          </h2>
          <p className="max-w-lg text-sm leading-relaxed text-stone-300 sm:text-base">
            Free accounts include 5 scans a day. Pro removes the daily limit so you can work a whole aisle, thrift store, or clearance rack.
          </p>
          <ul className="space-y-2.5 text-sm font-semibold text-stone-100">
            {[
              'Unlimited barcode, photo and name scans',
              'Yard sale lists with fair prices and a running total',
              'Works on every device you sign in on',
              'Up to 25 active price-drop alerts',
            ].map((t) => (
              <li key={t} className="flex items-start gap-2.5">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 text-emerald-300">
                  <Check size={13} strokeWidth={3} aria-hidden />
                </span>
                {t}
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded-2xl border border-white/10 bg-white/[0.06] p-6 sm:p-7">
          {(() => {
            const formatted = formatProPrice(price);
            if (!formatted) {
              return <p className="text-xl font-extrabold tracking-tight">See price at checkout</p>;
            }
            return (
              <div className="flex items-end gap-1.5">
                <span className="text-4xl font-extrabold tabular-nums tracking-tight">{formatted.amount}</span>
                {formatted.interval && <span className="pb-1 text-sm font-semibold text-stone-300">/{formatted.interval}</span>}
              </div>
            );
          })()}
          <p className="mt-1 text-xs text-stone-300">Billed through Stripe. Cancel anytime in Billing.</p>

          <div className="mt-6 space-y-3">
            {isPro ? (
              <div className="flex min-h-[3rem] items-center justify-center gap-2 rounded-2xl bg-emerald-500/15 text-sm font-bold text-emerald-300 ring-1 ring-emerald-400/30">
                <Check size={17} aria-hidden /> You&rsquo;re on Pro
              </div>
            ) : paidEnabled ? (
              <button type="button" onClick={upgrade} disabled={busy} className="ss-btn-primary min-h-[3rem] w-full text-sm">
                {busy && <Loader2 size={16} className="animate-spin" aria-hidden />}
                <span>Upgrade to Pro</span>
              </button>
            ) : (
              <button
                type="button"
                disabled
                className="min-h-[3rem] w-full cursor-not-allowed rounded-2xl bg-white/10 text-sm font-bold text-stone-300"
              >
                Pro is coming soon
              </button>
            )}
            {note && <p role="alert" className="text-center text-xs font-semibold text-rose-300">{note}</p>}
            <p className="text-center text-xs text-stone-400">Sign in with email so Pro follows you across web and iPhone.</p>
          </div>
        </div>
      </div>
    </section>
  );
}

/* Small helper used for section headings elsewhere */
export function SectionHeading({ eyebrow, title, hint, action }: { eyebrow?: string; title: string; hint?: string; action?: React.ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-4">
      <div className="space-y-1">
        {eyebrow && <p className="ss-eyebrow">{eyebrow}</p>}
        <h2 className="text-2xl font-extrabold tracking-tight text-[#141413] dark:text-white sm:text-3xl">{title}</h2>
        {hint && <p className="text-sm text-stone-600 dark:text-slate-400">{hint}</p>}
      </div>
      {action}
    </div>
  );
}
