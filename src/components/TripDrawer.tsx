import React from 'react';
import { ExternalLink, ShoppingCart, Trash2, X } from 'lucide-react';
import { summarizeTrip, type TripItem, type TripItemVerdict } from '../utils/tripCart';
import { getAffiliateUrl } from '../utils/affiliate';
import { formatUsd } from '../utils/money';

interface TripDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  items: TripItem[];
  onUpdateShelfPrice: (id: string, price?: number) => void;
  onRemoveItem: (id: string) => void;
  onClear: () => void;
  onScanMore: () => void;
}

const money = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? `$${formatUsd(v)}` : '—');

function verdictBadge(verdict: TripItemVerdict, diff: number | null) {
  if (verdict === 'order_online') {
    return {
      text: diff !== null && diff > 0 ? `Cheaper online · save $${formatUsd(diff)}` : 'Cheaper online',
      cls: 'bg-pink-100 text-pink-700 dark:bg-pink-950/60 dark:text-pink-300',
    };
  }
  if (verdict === 'buy_here') {
    return {
      text: diff !== null && diff < 0 ? `Buy in store · save $${formatUsd(Math.abs(diff))}` : 'Buy in store',
      cls: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
    };
  }
  return {
    text: verdict === 'needs_shelf_price' ? 'Enter shelf price' : 'No online estimate',
    cls: 'bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300',
  };
}

export const TripDrawer: React.FC<TripDrawerProps> = ({
  isOpen,
  onClose,
  items,
  onUpdateShelfPrice,
  onRemoveItem,
  onClear,
  onScanMore,
}) => {
  if (!isOpen) return null;
  const summary = summarizeTrip(items);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/60 backdrop-blur-sm" onClick={onClose}>
      <aside
        className="w-full max-w-md h-full bg-white dark:bg-ink-950 border-l border-slate-200 dark:border-white/10 flex flex-col shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        aria-label="Cart Check trip list"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-white/10">
          <div className="flex items-center gap-2.5">
            <ShoppingCart size={20} className="text-pink-600 dark:text-pink-400" />
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">Cart Check</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10"
            aria-label="Close Cart Check"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {items.length === 0 ? (
            <div className="text-center py-12 space-y-3">
              <p className="text-sm font-bold text-slate-900 dark:text-white">Your Cart Check list is empty</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Add items from a scan to track shelf tags against estimated online prices for your trip.
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onScanMore();
                }}
                className="ss-btn-primary px-5 py-2.5 text-sm inline-flex"
              >
                Scan an item
              </button>
            </div>
          ) : (
            <>
              <div className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-ink-900 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    {summary.itemCount} {summary.itemCount === 1 ? 'item' : 'items'}
                  </span>
                  {summary.onlineSavings !== null && Math.abs(summary.onlineSavings) >= 0.02 && (
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                        summary.onlineSavings > 0
                          ? 'bg-pink-100 text-pink-700 dark:bg-pink-950/60 dark:text-pink-300'
                          : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                      }`}
                    >
                      {summary.onlineSavings > 0
                        ? `Save $${formatUsd(summary.onlineSavings)} online`
                        : `In-store saves $${formatUsd(Math.abs(summary.onlineSavings))}`}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-200/80 dark:border-white/10">
                  <div>
                    <p className="text-[11px] font-bold uppercase text-slate-400">Shelf total</p>
                    <p className="text-xl font-black text-slate-900 dark:text-white">{money(summary.shelfTotal)}</p>
                  </div>
                  <div>
                    <p className="text-[11px] font-bold uppercase text-slate-400">Online estimate</p>
                    <p className="text-xl font-black text-slate-900 dark:text-white">{money(summary.onlineTotal)}</p>
                  </div>
                </div>
              </div>

              {summary.items.map((item) => {
                const badge = verdictBadge(item.verdict, item.diff);
                const storeHref =
                  item.verdict === 'order_online' && item.onlineRetailer
                    ? getAffiliateUrl(item.onlineUrl, item.onlineRetailer, item.productName)
                    : '#';
                return (
                  <div
                    key={item.id}
                    className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-ink-900 p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-extrabold text-slate-900 dark:text-white leading-snug">{item.productName}</h3>
                        {item.brand && <p className="text-xs text-slate-500 dark:text-slate-400">{item.brand}</p>}
                      </div>
                      <button
                        type="button"
                        onClick={() => onRemoveItem(item.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-slate-100 dark:hover:bg-white/10"
                        aria-label={`Remove ${item.productName}`}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-3 items-start">
                      <div>
                        <label
                          htmlFor={`shelf-${item.id}`}
                          className="block text-[11px] font-bold uppercase text-slate-400 mb-1"
                        >
                          Shelf tag ($)
                        </label>
                        <input
                          id={`shelf-${item.id}`}
                          type="number"
                          min="0"
                          step="0.01"
                          value={item.shelfPrice !== undefined ? String(item.shelfPrice) : ''}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            onUpdateShelfPrice(item.id, Number.isFinite(val) && val > 0 ? val : undefined);
                          }}
                          placeholder="0.00"
                          className="w-full rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-ink-950 px-3 py-1.5 text-sm font-bold text-slate-900 dark:text-white"
                        />
                      </div>
                      <div>
                        <p className="text-[11px] font-bold uppercase text-slate-400 mb-1">Online estimate</p>
                        <p className="text-sm font-extrabold text-slate-900 dark:text-white">
                          {item.onlinePrice !== undefined
                            ? `${money(item.onlinePrice)}${item.onlineRetailer ? ` · ${item.onlineRetailer}` : ''}`
                            : 'No estimate'}
                        </p>
                        {item.unitLabel && <p className="text-[11px] text-slate-500 dark:text-slate-400">{item.unitLabel}</p>}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${badge.cls}`}>{badge.text}</span>
                      {storeHref !== '#' && item.onlineRetailer && (
                        <a
                          href={storeHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-bold text-pink-600 dark:text-pink-400 hover:underline"
                        >
                          <span>{`Order at ${item.onlineRetailer}`}</span>
                          <ExternalLink size={12} />
                        </a>
                      )}
                    </div>
                  </div>
                );
              })}
            </>
          )}
        </div>

        {items.length > 0 && (
          <div className="p-4 border-t border-slate-200 dark:border-white/10 flex gap-2">
            <button
              type="button"
              onClick={onClear}
              className="flex-1 rounded-xl border border-slate-200 dark:border-white/10 py-2.5 text-sm font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/5"
            >
              Clear list
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onScanMore();
              }}
              className="flex-1 ss-btn-primary py-2.5 text-sm"
            >
              Scan another
            </button>
          </div>
        )}
      </aside>
    </div>
  );
};
