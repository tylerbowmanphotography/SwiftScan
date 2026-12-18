import React, { useEffect, useState } from 'react';
import { Download, Scale, Wallet, X } from 'lucide-react';
import { SAVE_RECEIPT_EVENT, type ReceiptSeed } from '../utils/receipts';
import { formatUsd } from '../utils/money';
import { FLIP_PLATFORMS } from '../utils/reseller';
import {
  addFlip,
  formatDateInput,
  formatFlipsCsv,
  FREE_ACTIVE_FLIP_LIMIT,
  markFlipSold,
  optionalMoney,
  parseDateInput,
  parseMoneyInput,
  removeFlip,
  summarizeFlips,
  type Flip,
  type FlipPrefill,
} from '../utils/flips';

interface FlipsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  flips: Flip[];
  isPro: boolean;
  prefill: FlipPrefill | null;
  prefillToken: number;
  onChange: (next: Flip[]) => void;
  onGoPro?: () => void;
  onCompare?: () => void;
}

export const FlipsDrawer: React.FC<FlipsDrawerProps> = ({
  isOpen,
  onClose,
  flips,
  isPro,
  prefill,
  prefillToken,
  onChange,
  onGoPro,
  onCompare,
}) => {
  const [filter, setFilter] = useState<'active' | 'sold'>('active');
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [upc, setUpc] = useState('');
  const [expected, setExpected] = useState<number | undefined>(undefined);
  const [buy, setBuy] = useState('');
  const [source, setSource] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(formatDateInput(Date.now()));
  const [formError, setFormError] = useState<string | null>(null);
  const [sellingId, setSellingId] = useState<string | null>(null);
  useEffect(() => {
    if (!prefill || prefillToken === 0) return;
    setFormOpen(true);
    setName(prefill.productName);
    setBrand(prefill.brand || '');
    setUpc(prefill.upc || '');
    setExpected(prefill.expectedSale);
    setBuy(prefill.buyPrice ? String(prefill.buyPrice) : '');
    setSource(prefill.source || '');
    setNote('');
    setDate(formatDateInput(Date.now()));
    setFormError(null);
    setFilter('active');
  }, [prefill, prefillToken]);

  if (!isOpen) return null;
  const summary = summarizeFlips(flips);
  const visible = flips.filter((flip) => flip.status === filter);

  const save = () => {
    const buyPrice = parseMoneyInput(buy);
    if (!name.trim() || buyPrice == null) {
      setFormError('Enter the item and what you paid.');
      return;
    }
    const result = addFlip(
      flips,
      {
        productName: name,
        brand,
        upc,
        buyPrice,
        source,
        note,
        boughtAt: parseDateInput(date),
        expectedSale: expected,
      },
      isPro,
    );
    if (result.ok === false) {
      setFormError(
        result.reason === 'limit'
          ? `The free plan keeps ${FREE_ACTIVE_FLIP_LIMIT} active flips. Pro unlocks unlimited flips and the CSV.`
          : 'Enter the item and what you paid.',
      );
      return;
    }
    onChange(result.flips);
    setFormOpen(false);
    setFormError(null);
    setBuy('');
    setNote('');
  };

  const downloadCsv = () => {
    const csv = formatFlipsCsv(flips);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'swiftscan-flips.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/60 backdrop-blur-sm" onClick={onClose}>
      <aside
        className="flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl dark:border-white/10 dark:bg-ink-950"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="My Flips"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-white/10">
          <div className="flex items-center gap-2.5">
            <Wallet size={20} className="text-pink-600 dark:text-pink-400" />
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">My Flips</h2>
          </div>
          <button type="button" onClick={onClose} className="rounded-xl p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10" aria-label="Close My Flips">
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <div className="grid grid-cols-2 gap-3">
            <Metric label="This month" value={formatUsd(summary.monthNet)} />
            <Metric label="Overall ROI" value={summary.overallRoi == null ? '—' : `${summary.overallRoi.toFixed(1)}%`} />
            <Metric label="Sold" value={String(summary.soldCount)} />
            <Metric label="Unsold inventory" value={formatUsd(summary.activeValue)} />
          </div>
          <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            Unsold inventory is what you paid for flips you still have.
            {isPro ? '' : ` Free plan: ${summary.activeCount} of ${FREE_ACTIVE_FLIP_LIMIT} active flips.`}
          </p>

          <div className="flex gap-2">
            {(['active', 'sold'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={`rounded-full px-3 py-1.5 text-xs font-extrabold ${
                  filter === tab ? 'bg-pink-600 text-white' : 'bg-slate-100 text-slate-700 dark:bg-white/10 dark:text-slate-200'
                }`}
              >
                {tab === 'active' ? 'Active' : 'Sold'}
              </button>
            ))}
            <button type="button" onClick={() => { setFormOpen(true); setName(''); setBrand(''); setUpc(''); setExpected(undefined); setFormError(null); }} className="ml-auto text-xs font-extrabold text-pink-700 dark:text-pink-300">
              Log a flip
            </button>
          </div>

          {formOpen && (
            <div className="space-y-3 rounded-2xl border border-pink-200 bg-pink-50/60 p-4 dark:border-pink-900/40 dark:bg-pink-950/20">
              <label className="block text-[11px] font-bold uppercase text-slate-400">
                Item
                <input value={name} onChange={(e) => setName(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold normal-case text-slate-900 dark:border-white/10 dark:bg-ink-950 dark:text-white" />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-[11px] font-bold uppercase text-slate-400">
                  Buy price
                  <input value={buy} onChange={(e) => setBuy(e.target.value)} inputMode="decimal" className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold normal-case text-slate-900 dark:border-white/10 dark:bg-ink-950 dark:text-white" />
                </label>
                <label className="block text-[11px] font-bold uppercase text-slate-400">
                  Date
                  <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold normal-case text-slate-900 dark:border-white/10 dark:bg-ink-950 dark:text-white" />
                </label>
              </div>
              <label className="block text-[11px] font-bold uppercase text-slate-400">
                Source / store
                <input value={source} onChange={(e) => setSource(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold normal-case text-slate-900 dark:border-white/10 dark:bg-ink-950 dark:text-white" />
              </label>
              <label className="block text-[11px] font-bold uppercase text-slate-400">
                Note
                <input value={note} onChange={(e) => setNote(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold normal-case text-slate-900 dark:border-white/10 dark:bg-ink-950 dark:text-white" />
              </label>
              {formError && <p className="text-xs font-bold text-rose-600">{formError}</p>}
              <div className="flex gap-2">
                <button type="button" onClick={save} className="ss-btn-primary px-4 py-2 text-sm">Save as bought</button>
                <button type="button" onClick={() => setFormOpen(false)} className="rounded-xl px-3 py-2 text-sm font-bold text-slate-500">Cancel</button>
              </div>
              {formError?.includes('Pro') && onGoPro ? (
                <button type="button" onClick={onGoPro} className="text-xs font-extrabold text-pink-700 underline dark:text-pink-300">Go Pro</button>
              ) : null}
            </div>
          )}

          {visible.length === 0 ? (
            <p className="py-6 text-center text-sm font-semibold text-slate-500">
              {filter === 'active' ? 'No active flips yet. Log one from a scan or a yard sale item.' : 'Nothing sold yet.'}
            </p>
          ) : (
            visible.map((flip) => (
              <article key={flip.id} className="space-y-2 rounded-2xl border border-slate-200 p-4 dark:border-white/10">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">{flip.productName}</h3>
                    <p className="text-xs text-slate-500">{[flip.source, formatDateInput(flip.boughtAt)].filter(Boolean).join(' · ')}</p>
                  </div>
                  <button type="button" onClick={() => onChange(removeFlip(flips, flip.id))} className="text-xs font-bold text-slate-400 hover:text-rose-500" aria-label={`Remove ${flip.productName}`}>
                    Remove
                  </button>
                </div>
                <p className="text-sm font-extrabold text-pink-700 dark:text-pink-300">Paid {formatUsd(flip.buyPrice)}</p>
                {flip.note ? <p className="text-xs text-slate-500">{flip.note}</p> : null}
                <button
                  type="button"
                  onClick={() => {
                    const detail: ReceiptSeed = {
                      source: 'flip',
                      itemTitle: flip.productName,
                      purchasePrice: flip.buyPrice,
                      storeName: flip.source,
                      purchaseDate: formatDateInput(flip.boughtAt),
                      notes: flip.note,
                    };
                    window.dispatchEvent(new CustomEvent(SAVE_RECEIPT_EVENT, { detail }));
                  }}
                  className="text-xs font-extrabold text-pink-700 dark:text-pink-300"
                >
                  Save receipt
                </button>
                {flip.status === 'sold' ? (
                  <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Sold {flip.salePrice ? formatUsd(flip.salePrice) : '—'}
                    {flip.marketplace ? ` on ${flip.marketplace}` : ''}
                    {flip.fees ? ` · fees ${formatUsd(flip.fees)}` : ''}
                    {flip.shipping ? ` · shipping ${formatUsd(flip.shipping)}` : ''}
                  </p>
                ) : sellingId === flip.id ? (
                  <SellForm
                    onSave={(sold) => {
                      onChange(markFlipSold(flips, flip.id, sold));
                      setSellingId(null);
                      setFilter('sold');
                    }}
                    onCancel={() => setSellingId(null)}
                  />
                ) : (
                  <button type="button" onClick={() => setSellingId(flip.id)} className="text-xs font-extrabold text-pink-700 dark:text-pink-300">
                    Mark sold
                  </button>
                )}
              </article>
            ))
          )}

        </div>

        <div className="space-y-2 border-t border-slate-200 p-4 dark:border-white/10">
          {onCompare && (
            <button type="button" onClick={onCompare} className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 py-2.5 text-sm font-bold text-slate-700 dark:border-white/10 dark:text-slate-200">
              <Scale size={15} /> Compare scans
            </button>
          )}
          {isPro ? (
            <button type="button" onClick={downloadCsv} disabled={flips.length === 0} className="ss-btn-primary w-full py-2.5 text-sm">
              <Download size={15} aria-hidden /> Tax-ready CSV
            </button>
          ) : (
            <p className="text-center text-xs font-semibold text-slate-500">
              Pro unlocks unlimited flips and a tax-ready CSV.
              {onGoPro ? (
                <button type="button" onClick={onGoPro} className="ml-1 font-extrabold text-pink-700 underline dark:text-pink-300">Go Pro</button>
              ) : null}
            </p>
          )}
        </div>
      </aside>
    </div>
  );
};

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 px-3 py-2 dark:border-white/10">
      <p className="text-[10px] font-extrabold uppercase text-slate-400">{label}</p>
      <p className="text-lg font-black tabular-nums text-slate-900 dark:text-white">{value}</p>
    </div>
  );
}

function SellForm({ onSave, onCancel }: { onSave: (sold: { salePrice: number; marketplace?: string; fees?: number; shipping?: number; soldAt?: number }) => void; onCancel: () => void }) {
  const [sale, setSale] = useState('');
  const [market, setMarket] = useState('eBay');
  const [fees, setFees] = useState('');
  const [shipping, setShipping] = useState('');
  const [date, setDate] = useState(formatDateInput(Date.now()));
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-2">
      <input value={sale} onChange={(e) => setSale(e.target.value)} inputMode="decimal" placeholder="Sale price" className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-bold dark:border-white/10 dark:bg-ink-950 dark:text-white" />
      <select value={market} onChange={(e) => setMarket(e.target.value)} className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-bold dark:border-white/10 dark:bg-ink-950 dark:text-white">
        {FLIP_PLATFORMS.filter((item) => item.id !== 'custom').map((item) => (
          <option key={item.id}>{item.label}</option>
        ))}
      </select>
      <div className="grid grid-cols-2 gap-2">
        <input value={fees} onChange={(e) => setFees(e.target.value)} inputMode="decimal" placeholder="Fees" className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-bold dark:border-white/10 dark:bg-ink-950 dark:text-white" />
        <input value={shipping} onChange={(e) => setShipping(e.target.value)} inputMode="decimal" placeholder="Shipping" className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-bold dark:border-white/10 dark:bg-ink-950 dark:text-white" />
      </div>
      <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-bold dark:border-white/10 dark:bg-ink-950 dark:text-white" />
      {error && <p className="text-xs font-bold text-rose-600">{error}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          className="ss-btn-primary px-3 py-1.5 text-xs"
          onClick={() => {
            const salePrice = parseMoneyInput(sale);
            if (salePrice == null) {
              setError('Enter the sale price.');
              return;
            }
            onSave({ salePrice, marketplace: market, fees: optionalMoney(fees), shipping: optionalMoney(shipping), soldAt: parseDateInput(date) });
          }}
        >
          Save sale
        </button>
        <button type="button" onClick={onCancel} className="text-xs font-bold text-slate-500">Cancel</button>
      </div>
    </div>
  );
}
