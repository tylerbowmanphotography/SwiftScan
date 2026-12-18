import React, { useState } from 'react';
import { Camera, Download, Search, Share2, Tags, Trash2, X } from 'lucide-react';
import { shareHaulCard } from '../utils/haulCardImage';
import { FlipCalculator } from './FlipCalculator';
import { clientEbayCampaignId } from '../utils/affiliate';
import {
  buildHaulCard,
  formatYardSaleCsv,
  formatYardSaleText,
  summarizeYardSale,
  type YardFlipPatch,
  type YardSaleItem,
} from '../utils/yardSale';
import { formatUsd } from '../utils/money';

interface YardSaleDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  items: YardSaleItem[];
  isPro: boolean;
  /** Free scans left today. Null when the count is unknown or the account is Pro. */
  scansLeft: number | null;
  onUpdateQuantity: (id: string, quantity: number) => void;
  onUpdateAsking: (id: string, price?: number) => void;
  onUpdateFlip: (id: string, patch: YardFlipPatch) => void;
  onRemoveItem: (id: string) => void;
  onClear: () => void;
  onScanNext: () => void;
  onSearch: () => void;
  onGoPro?: () => void;
  onLogBought?: (item: YardSaleItem) => void;
  onCompare?: () => void;
}

const haulMoney = (v: number | null | undefined) =>
  typeof v === 'number' && Number.isFinite(v) ? formatUsd(v) : '—';

export const YardSaleDrawer: React.FC<YardSaleDrawerProps> = ({
  isOpen,
  onClose,
  items,
  isPro,
  scansLeft,
  onUpdateQuantity,
  onUpdateFlip,
  onRemoveItem,
  onClear,
  onScanNext,
  onSearch,
  onGoPro,
  onLogBought,
  onCompare,
}) => {
  const [shareNote, setShareNote] = useState<string | null>(null);
  const [csvTeaser, setCsvTeaser] = useState(false);
  if (!isOpen) return null;
  const summary = summarizeYardSale(items);

  const shareHaul = async () => {
    try {
      const result = await shareHaulCard(buildHaulCard(items));
      if (result === 'cancelled') return;
      setShareNote(result === 'shared' ? 'Haul card shared' : 'Haul card saved');
      window.setTimeout(() => setShareNote(null), 2000);
    } catch {
      setShareNote('Could not make the haul card');
      window.setTimeout(() => setShareNote(null), 2000);
    }
  };

  const shareText = async () => {
    const text = formatYardSaleText(items);
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ title: 'SwiftScan yard sale', text });
        setShareNote(null);
        return;
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setShareNote('Copied');
      window.setTimeout(() => setShareNote(null), 2000);
    } catch {
      setShareNote('Could not copy the list');
    }
  };

  const downloadCsv = () => {
    if (!isPro) {
      setCsvTeaser(true);
      return;
    }
    setCsvTeaser(false);
    const csv = formatYardSaleCsv(items, { ebayCampaignId: clientEbayCampaignId() });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'swiftscan-yard-sale.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const clearList = () => {
    if (items.length === 0) return;
    if (window.confirm('Clear the yard sale list on this device?')) onClear();
  };

  const freeNote =
    scansLeft === 0
      ? 'No free scans left today. Yard sale scans use the same daily limit.'
      : scansLeft != null
        ? `You can try it with ${scansLeft} free ${scansLeft === 1 ? 'scan' : 'scans'} left today. Each scan counts as one.`
        : 'You can try it with today’s free scans. Each scan counts as one.';

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/60 backdrop-blur-sm" onClick={onClose}>
      <aside
        className="flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl dark:border-white/10 dark:bg-ink-950"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Yard sale list"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-white/10">
          <div className="flex items-center gap-2.5">
            <Tags size={20} className="text-pink-600 dark:text-pink-400" />
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">Yard sale</h2>
            <span className="rounded-full bg-pink-100 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-pink-700 dark:bg-pink-950/60 dark:text-pink-300">
              Pro
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10"
            aria-label="Close yard sale list"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {!isPro && (
            <div className="rounded-2xl border border-pink-200 bg-pink-50 px-4 py-3 text-sm text-pink-950 dark:border-pink-900/50 dark:bg-pink-950/40 dark:text-pink-100">
              <p className="font-semibold">Yard sale is included with Pro. {freeNote}</p>
              {onGoPro && (
                <button type="button" onClick={onGoPro} className="mt-2 font-extrabold text-pink-700 underline dark:text-pink-300">
                  Go Pro
                </button>
              )}
            </div>
          )}

          {items.length === 0 ? (
            <div className="space-y-3 py-8 text-center">
              <p className="text-sm font-bold text-slate-900 dark:text-white">Your yard sale list is empty</p>
              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                Scan each item once. SwiftScan adds the name and the fair price from that price check. If a price is unknown, the row says Unknown and stays out of the total. Scanning the same item again increases its quantity.
              </p>
              <div className="flex flex-col gap-2 pt-2">
                <button type="button" onClick={onScanNext} className="ss-btn-primary inline-flex px-5 py-2.5 text-sm">
                  <Camera size={16} aria-hidden />
                  Scan an item
                </button>
                <button type="button" onClick={onSearch} className="ss-btn-secondary inline-flex px-5 py-2.5 text-sm">
                  <Search size={16} aria-hidden />
                  Search by name
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-white/10 dark:bg-ink-900" aria-live="polite">
                <p className="text-xs font-extrabold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Haul summary · {summary.itemCount} {summary.itemCount === 1 ? 'item' : 'items'} scanned
                </p>
                <div className="grid grid-cols-2 gap-3 border-t border-slate-200/80 pt-2 dark:border-white/10">
                  <div>
                    <p className="text-[11px] font-bold uppercase text-slate-400">Total buy cost</p>
                    <p className="text-xl font-black text-slate-900 dark:text-white">{haulMoney(summary.buyTotal)}</p>
                  </div>
                  <div>
                    <p className="text-[11px] font-bold uppercase text-slate-400">Est. resale</p>
                    <p className="text-xl font-black text-slate-900 dark:text-white">{haulMoney(summary.resaleTotal)}</p>
                  </div>
                  <div className="col-span-2">
                    <p className="text-[11px] font-bold uppercase text-slate-400">Est. net profit</p>
                    <p className="text-xl font-black text-pink-700 dark:text-pink-300">{haulMoney(summary.netTotal)}</p>
                  </div>
                </div>
                {summary.bestFlip && (
                  <p className="rounded-xl bg-pink-100 px-3 py-2 text-sm font-extrabold text-pink-800 dark:bg-pink-950/50 dark:text-pink-200">
                    Best flip: {summary.bestFlip.productName} · {formatUsd(summary.bestFlip.netProfit)}
                  </p>
                )}
                <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  Resale starts from each scan&rsquo;s fair price. Profit uses the buy cost, platform fees, and shipping on that row.
                  {summary.unknownCount > 0
                    ? ` ${summary.unknownCount} ${summary.unknownCount === 1 ? 'item has' : 'items have'} no fair price and ${summary.unknownCount === 1 ? 'is' : 'are'} left out until you type a resale price.`
                    : ''}
                </p>
              </div>

              {summary.items.map((item) => (
                <div
                  key={item.id}
                  className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-ink-900"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-extrabold leading-snug text-slate-900 dark:text-white">{item.productName}</h3>
                      {item.brand && <p className="text-xs text-slate-500 dark:text-slate-400">{item.brand}</p>}
                    </div>
                    <div className="flex items-center gap-1">
                      {onLogBought && (
                        <button
                          type="button"
                          onClick={() => onLogBought(item)}
                          className="rounded-lg px-2 py-1 text-[11px] font-extrabold text-pink-700 hover:bg-pink-50 dark:text-pink-300 dark:hover:bg-pink-950/40"
                        >
                          Bought
                        </button>
                      )}
                    <button
                      type="button"
                      onClick={() => onRemoveItem(item.id)}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-rose-500 dark:hover:bg-white/10"
                      aria-label={`Remove ${item.productName}`}
                    >
                      <Trash2 size={15} />
                    </button>
                    </div>
                  </div>

                  <div className="max-w-[8rem]">
                    <label htmlFor={`yard-qty-${item.id}`} className="mb-1 block text-[11px] font-bold uppercase text-slate-400">
                      Quantity
                    </label>
                    <input
                      id={`yard-qty-${item.id}`}
                      type="number"
                      min={1}
                      max={99}
                      step={1}
                      inputMode="numeric"
                      value={String(item.quantity)}
                      aria-label={`Quantity for ${item.productName}`}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        if (Number.isFinite(n) && n >= 1) onUpdateQuantity(item.id, n);
                      }}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-bold text-slate-900 dark:border-white/10 dark:bg-ink-950 dark:text-white"
                    />
                  </div>

                  <FlipCalculator
                    embedded
                    productName={item.productName}
                    brand={item.brand}
                    goodPrice={item.resalePrice ?? item.fairPrice}
                    initial={{
                      buyCost: item.buyCost ?? item.askingPrice,
                      resalePrice: item.resalePrice ?? item.fairPrice,
                      platform: item.platform,
                      shipping: item.shipping,
                      customFeePct: item.customFeePct,
                    }}
                    onChange={(draft) => onUpdateFlip(item.id, draft)}
                  />
                  <label className="block text-[11px] font-bold uppercase text-slate-400">
                    Notes
                    <input
                      value={item.notes || ''}
                      aria-label={`Notes for ${item.productName}`}
                      onChange={(e) => onUpdateFlip(item.id, { notes: e.target.value })}
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-semibold normal-case text-slate-900 dark:border-white/10 dark:bg-ink-950 dark:text-white"
                    />
                  </label>
                </div>
              ))}
            </>
          )}
        </div>

        {items.length > 0 && (
          <div className="space-y-2 border-t border-slate-200 p-4 dark:border-white/10">
            {onCompare && (
              <button type="button" onClick={onCompare} className="w-full rounded-xl border border-slate-200 py-2.5 text-sm font-bold text-slate-700 dark:border-white/10 dark:text-slate-200">
                Compare side by side
              </button>
            )}
            <button type="button" onClick={onScanNext} className="ss-btn-primary w-full py-2.5 text-sm">
              <Camera size={16} aria-hidden />
              Scan next item
            </button>
            <button
              type="button"
              onClick={shareHaul}
              className="ss-btn-primary w-full py-2.5 text-sm"
              aria-label="Share haul card image"
            >
              <Share2 size={15} aria-hidden />
              Share haul card
            </button>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={shareText}
                className="ss-btn-secondary flex-1 py-2.5 text-sm"
                aria-label="Share yard sale list as text"
              >
                <Share2 size={15} aria-hidden />
                {shareNote || 'Share text'}
              </button>
              <button
                type="button"
                onClick={downloadCsv}
                className="ss-btn-secondary flex-1 py-2.5 text-sm"
                aria-label="Download yard sale list as CSV"
              >
                <Download size={15} aria-hidden />
                CSV
              </button>
            </div>
            {csvTeaser && (
              <div className="rounded-2xl border border-pink-200 bg-pink-50 px-3 py-3 text-sm text-pink-950 dark:border-pink-900/50 dark:bg-pink-950/40 dark:text-pink-100">
                <p className="font-semibold">CSV export is included with Pro. It downloads this haul with buy cost, fees, profit, ROI, and links.</p>
                {onGoPro && (
                  <button type="button" onClick={onGoPro} className="mt-2 font-extrabold text-pink-700 underline dark:text-pink-300">
                    Go Pro
                  </button>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={onSearch}
              className="w-full py-1.5 text-xs font-bold text-slate-600 underline dark:text-slate-300"
            >
              Search by name instead
            </button>
            <button
              type="button"
              onClick={clearList}
              className="w-full py-1.5 text-xs font-bold text-slate-500 underline dark:text-slate-400"
            >
              Clear list
            </button>
          </div>
        )}
      </aside>
    </div>
  );
};
