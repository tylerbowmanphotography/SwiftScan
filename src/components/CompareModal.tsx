import React, { useMemo, useState } from 'react';
import { ArrowRight, ExternalLink, Scale, X } from 'lucide-react';
import type { ProductScanResult, SavedScanItem } from '../types';
import { compareProducts, type ComparableSnapshot } from '../utils/compareItems';
import { getAffiliateUrl } from '../utils/affiliate';
import { formatUsd } from '../utils/money';

interface CompareModalProps {
  current: ProductScanResult;
  history: SavedScanItem[];
  onClose: () => void;
  onScanAnother: () => void;
}

const money = (v: number | null) => (v !== null ? `$${formatUsd(v)}` : '—');

export const CompareModal: React.FC<CompareModalProps> = ({ current, history, onClose, onScanAnother }) => {
  const candidates = useMemo(() => {
    const seen = new Set<string>([current.productName.trim().toLowerCase()]);
    const list: SavedScanItem[] = [];
    for (const item of history) {
      const name = item.scanResult?.productName?.trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(item);
    }
    return list;
  }, [current.productName, history]);

  const [selectedId, setSelectedId] = useState<string>(() => candidates[0]?.id ?? '');
  const other = candidates.find((c) => c.id === selectedId) ?? candidates[0] ?? null;
  const cmp = other ? compareProducts(current, other.scanResult) : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Compare two items"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl border border-slate-200 dark:border-white/10 bg-white dark:bg-ink-900 p-6 shadow-2xl space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-xl bg-pink-50 dark:bg-pink-950/50 text-pink-600 dark:text-pink-400">
              <Scale size={18} />
            </span>
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">Compare 2 items</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10"
            aria-label="Close comparison"
          >
            <X size={18} />
          </button>
        </div>

        {!other || !cmp ? (
          <div className="rounded-2xl border border-dashed border-slate-200 dark:border-white/10 p-6 text-center space-y-3">
            <p className="text-sm font-bold text-slate-900 dark:text-white">Scan a second item to compare side by side</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Compare estimated prices and unit costs (per oz or count) across any two scanned products.
            </p>
            <button
              type="button"
              onClick={() => {
                onClose();
                onScanAnother();
              }}
              className="ss-btn-primary px-5 py-2.5 text-sm inline-flex items-center gap-2"
            >
              <span>Scan 2nd item</span>
              <ArrowRight size={14} />
            </button>
          </div>
        ) : (
          <>
            <div className="space-y-1.5">
              <label htmlFor="compare-pick" className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Compare against
              </label>
              <select
                id="compare-pick"
                value={other.id}
                onChange={(e) => setSelectedId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-ink-950 px-3 py-2.5 text-sm font-semibold text-slate-900 dark:text-white"
              >
                {candidates.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.scanResult.productName}
                  </option>
                ))}
              </select>
            </div>

            {(cmp.cheaperSide || cmp.betterUnitSide) && (
              <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/30 p-3.5 space-y-1">
                {cmp.cheaperSide && (
                  <p className="text-sm font-bold text-emerald-700 dark:text-emerald-300">
                    Lower estimate: {(cmp.cheaperSide === 'a' ? cmp.a : cmp.b).name} ({money((cmp.cheaperSide === 'a' ? cmp.a : cmp.b).price)})
                  </p>
                )}
                {cmp.betterUnitSide && (
                  <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    Better unit value: {(cmp.betterUnitSide === 'a' ? cmp.a : cmp.b).name} ({(cmp.betterUnitSide === 'a' ? cmp.a : cmp.b).unitLabel})
                  </p>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <CompareCard
                label="This item"
                snap={cmp.a}
                result={current}
                isCheaper={cmp.cheaperSide === 'a'}
                isBetterUnit={cmp.betterUnitSide === 'a'}
              />
              <CompareCard
                label="Compare item"
                snap={cmp.b}
                result={other.scanResult}
                isCheaper={cmp.cheaperSide === 'b'}
                isBetterUnit={cmp.betterUnitSide === 'b'}
              />
            </div>

            <p className="text-[11px] text-center text-slate-400">
              Prices shown are AI estimates, not live store quotes. Verify the live price at the retailer.
            </p>
          </>
        )}
      </div>
    </div>
  );
};

function CompareCard({
  label,
  snap,
  result,
  isCheaper,
  isBetterUnit,
}: {
  label: string;
  snap: ComparableSnapshot;
  result: ProductScanResult;
  isCheaper: boolean;
  isBetterUnit: boolean;
}) {
  const topStore = result.priceComparison?.[0];
  const storeHref = topStore ? getAffiliateUrl(topStore.url, topStore.retailer, result.productName) : '#';
  return (
    <div className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-ink-950/60 p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">{label}</span>
        {isCheaper && (
          <span className="rounded-full bg-emerald-100 dark:bg-emerald-900/50 px-2 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
            Lower estimate
          </span>
        )}
      </div>
      <div>
        <h3 className="text-sm font-extrabold text-slate-900 dark:text-white leading-snug">{snap.name}</h3>
        {snap.brand && <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{snap.brand}</p>}
      </div>
      <dl className="space-y-2 text-xs border-t border-slate-200/70 dark:border-white/10 pt-2.5">
        <div className="flex justify-between gap-2">
          <dt className="text-slate-500 dark:text-slate-400">Estimated price</dt>
          <dd className={`font-extrabold ${isCheaper ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-900 dark:text-white'}`}>
            {money(snap.price)}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-slate-500 dark:text-slate-400">Unit price</dt>
          <dd className={`font-semibold text-right ${isBetterUnit ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-700 dark:text-slate-200'}`}>
            {snap.unitLabel || 'Size not listed'}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-slate-500 dark:text-slate-400">MSRP</dt>
          <dd className="font-semibold text-slate-700 dark:text-slate-200">{money(snap.msrp)}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-slate-500 dark:text-slate-400">Best store</dt>
          <dd className="font-semibold text-slate-700 dark:text-slate-200 text-right">
            {snap.bestStore ? `${snap.bestStore.retailer} · ${money(snap.bestStore.price)}` : '—'}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-slate-500 dark:text-slate-400">Rating</dt>
          <dd className="font-semibold text-slate-700 dark:text-slate-200">
            {snap.rating !== null ? `${snap.rating.toFixed(1)}/5${snap.reviewCount ? ` (${snap.reviewCount.toLocaleString()})` : ''}` : '—'}
          </dd>
        </div>
      </dl>
      {topStore && storeHref !== '#' && (
        <a
          href={storeHref}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-xs font-bold text-pink-600 dark:text-pink-400 hover:underline pt-1"
        >
          <span>{`Check on ${topStore.retailer}`}</span>
          <ExternalLink size={12} />
        </a>
      )}
    </div>
  );
}
