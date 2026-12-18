import React, { useMemo, useState } from 'react';
import { Scale, X } from 'lucide-react';
import type { SavedScanItem } from '../types';
import type { YardSaleItem } from '../utils/yardSale';
import { formatUsd } from '../utils/money';
import { parseMoneyInput } from '../utils/flips';
import { compareInputFromScan, compareInputFromYard, flipCompareRows, type FlipCompareInput, type FlipVerdict } from '../utils/flipCompare';

const verdictClass: Record<FlipVerdict, string> = {
  Buy: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200',
  Negotiate: 'bg-amber-100 text-amber-900 dark:bg-amber-950/40 dark:text-amber-100',
  Pass: 'bg-rose-100 text-rose-800 dark:bg-rose-950/40 dark:text-rose-100',
};

const showMoney = (value: number | null) => (value == null ? '—' : formatUsd(value));

export const FlipCompareModal: React.FC<{
  open: boolean;
  onClose: () => void;
  history: SavedScanItem[];
  yard: YardSaleItem[];
}> = ({ open, onClose, history, yard }) => {
  const [picked, setPicked] = useState<string[]>([]);
  const [costs, setCosts] = useState<Record<string, string>>({});
  const candidates = useMemo(() => {
    const scans = new Map(history.map((item) => [item.scanResult.productName.trim().toLowerCase(), item.scanResult]));
    const fromHistory: FlipCompareInput[] = history.slice(0, 24).map((item) => compareInputFromScan(`h:${item.id}`, item.scanResult));
    const fromYard: FlipCompareInput[] = yard.map((item) =>
      compareInputFromYard({ ...item, id: `y:${item.id}` }, scans.get(item.productName.trim().toLowerCase()) || null),
    );
    return { fromHistory, fromYard };
  }, [history, yard]);

  if (!open) return null;

  const all = [...candidates.fromHistory, ...candidates.fromYard];
  const selected = picked.map((id) => all.find((item) => item.id === id)).filter((item): item is FlipCompareInput => !!item);
  const rows = flipCompareRows(
    selected.map((item) => {
      if (!(item.id in costs)) return item;
      return { ...item, cost: parseMoneyInput(costs[item.id]) };
    }),
  );

  const toggle = (item: FlipCompareInput) => {
    setPicked((current) => {
      if (current.includes(item.id)) return current.filter((id) => id !== item.id);
      if (current.length >= 3) return current;
      return [...current, item.id];
    });
    if (item.cost != null && !(item.id in costs)) {
      setCosts((current) => ({ ...current, [item.id]: String(item.cost) }));
    }
  };

  const rowFor = (id: string) => rows.find((row) => row.id === id);

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-slate-950/60 p-0 backdrop-blur-sm sm:items-center sm:p-6" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Compare flips"
        className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl dark:bg-ink-950 sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-white/10">
          <div className="flex items-center gap-2">
            <Scale size={18} className="text-pink-600" />
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">Compare side by side</h2>
          </div>
          <button type="button" onClick={onClose} className="rounded-xl p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10" aria-label="Close compare">
            <X size={18} />
          </button>
        </div>
        <div className="space-y-5 overflow-y-auto p-5">
          <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            Pick 2 or 3 items from recent scans or your yard sale list. Estimated net uses eBay&apos;s 13.25% fee plus $0.30 and $0 shipping. A missing price stays blank.
          </p>
          <Picker title="Recent scans" items={candidates.fromHistory} picked={picked} onToggle={toggle} />
          <Picker title="Yard sale haul" items={candidates.fromYard} picked={picked} onToggle={toggle} />
          {rows.length >= 2 ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {selected.map((item) => {
                const row = rowFor(item.id);
                return (
                  <article key={item.id} className="space-y-2 rounded-2xl border border-slate-200 p-4 dark:border-white/10">
                    <h3 className="text-sm font-extrabold leading-snug text-slate-900 dark:text-white">{item.name}</h3>
                    <Stat label="Retail" value={showMoney(item.retail)} />
                    <Stat label="Average" value={showMoney(item.average)} />
                    <Stat label="Cheapest store" value={item.cheapest ? `${item.cheapest.retailer} ${formatUsd(item.cheapest.price)}` : '—'} />
                    <Stat label="Est. resale net" value={showMoney(row?.net ?? null)} />
                    <Stat label="ROI" value={row?.roi == null ? '—' : `${row.roi.toFixed(1)}%`} />
                    {row?.verdict ? (
                      <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-extrabold ${verdictClass[row.verdict]}`}>{row.verdict}</span>
                    ) : (
                      <span className="text-xs font-bold text-slate-400">No verdict yet</span>
                    )}
                    <label className="block pt-1 text-[11px] font-bold uppercase text-slate-400">
                      Buy price
                      <input
                        value={costs[item.id] ?? (item.cost != null ? String(item.cost) : '')}
                        onChange={(e) => setCosts((current) => ({ ...current, [item.id]: e.target.value }))}
                        inputMode="decimal"
                        placeholder="What you'd pay"
                        className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-bold normal-case text-slate-900 dark:border-white/10 dark:bg-ink-950 dark:text-white"
                      />
                    </label>
                  </article>
                );
              })}
            </div>
          ) : (
            <p className="text-sm font-semibold text-slate-500">Select at least 2 items.</p>
          )}
        </div>
      </div>
    </div>
  );
};

function Picker({
  title,
  items,
  picked,
  onToggle,
}: {
  title: string;
  items: FlipCompareInput[];
  picked: string[];
  onToggle: (item: FlipCompareInput) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="space-y-2">
      <h3 className="text-xs font-extrabold uppercase tracking-wide text-slate-400">{title}</h3>
      <div className="flex flex-wrap gap-2">
        {items.map((item) => {
          const on = picked.includes(item.id);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onToggle(item)}
              aria-pressed={on}
              className={`max-w-full truncate rounded-full px-3 py-1.5 text-xs font-bold ${
                on ? 'bg-pink-600 text-white' : 'bg-slate-100 text-slate-700 dark:bg-white/10 dark:text-slate-200'
              }`}
            >
              {item.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <p className="flex items-baseline justify-between gap-3 text-xs">
      <span className="text-slate-400">{label}</span>
      <span className="text-right font-extrabold text-slate-900 dark:text-white">{value}</span>
    </p>
  );
}
