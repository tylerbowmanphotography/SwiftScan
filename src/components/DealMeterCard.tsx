import React from 'react';
import type { ProductScanResult } from '../types';
import { formatUsd } from '../utils/money';
import { currentDealPrice, dealMeter } from '../utils/priceStats';

/** Low / average / high bar. Renders only when two or more real prices have been recorded. */
export const DealMeterCard: React.FC<{ result: ProductScanResult }> = ({ result }) => {
  const stats = result.observedPrices;
  const meter = dealMeter(currentDealPrice(result), stats);
  if (!meter || !stats || stats.count < 2) return null;
  const left = `${Math.round(meter.position * 1000) / 10}%`;

  return (
    <section className="ss-card space-y-4 rounded-3xl p-6" aria-label="Deal meter">
      <div>
        <h2 className="text-base font-bold text-slate-900 dark:text-white">Deal meter</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">From prices recorded on completed scans.</p>
      </div>
      <p className="text-sm font-extrabold text-pink-700 dark:text-pink-300">{meter.label}</p>
      <div className="relative pt-3">
        <div className="flex justify-between pb-1 text-[10px] font-extrabold uppercase tracking-wide text-slate-400">
          <span>Low</span>
          <span>Average</span>
          <span>High</span>
        </div>
        <div className="h-3 w-full rounded-full bg-gradient-to-r from-emerald-400 via-amber-300 to-rose-400" />
        <div className="absolute top-7 h-6 w-1 -translate-x-1/2 rounded-full bg-slate-900 dark:bg-white" style={{ left }} />
      </div>
      <div className="flex justify-between text-xs font-semibold text-slate-600 dark:text-slate-300">
        <span>
          Low <strong className="block text-sm font-extrabold text-slate-900 dark:text-white">{formatUsd(stats.min)}</strong>
        </span>
        <span className="text-center">
          Average <strong className="block text-sm font-extrabold text-slate-900 dark:text-white">{formatUsd(stats.avg)}</strong>
        </span>
        <span className="text-right">
          High <strong className="block text-sm font-extrabold text-slate-900 dark:text-white">{formatUsd(stats.max)}</strong>
        </span>
      </div>
      <p className="text-[11px] text-slate-500 dark:text-slate-400">
        {stats.count} recorded prices over {stats.days} {stats.days === 1 ? 'day' : 'days'}.
      </p>
    </section>
  );
};
