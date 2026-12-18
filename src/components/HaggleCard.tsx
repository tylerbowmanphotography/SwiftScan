import React, { useState } from 'react';
import { formatUsd } from '../utils/money';
import {
  MARKETPLACES,
  ROI_CHIPS,
  ROI_SLIDER_MAX,
  ROI_SLIDER_MIN,
  clampRoiPercent,
  marketplaceById,
  maxOfferForMarketplace,
} from '../utils/haggle';
import { optionalMoney, parseMoneyInput } from '../utils/flips';

function feeLabel(id: string): string {
  const market = marketplaceById(id);
  const pct = `${Math.round(market.feeRate * 1000) / 10}%`;
  const flat = market.flatFee > 0 ? ` + $${market.flatFee.toFixed(2)}` : '';
  return `${market.name} · ${pct}${flat}`;
}

/** Target return chips and slider. Max offer updates from the selected marketplace fee and shipping. */
export const HaggleCard: React.FC<{ defaultSale?: number }> = ({ defaultSale }) => {
  const [sale, setSale] = useState(defaultSale && defaultSale > 0 ? String(defaultSale) : '');
  const [market, setMarket] = useState('ebay');
  const [ship, setShip] = useState('');
  const [roi, setRoi] = useState(50);

  const salePrice = sale.trim() ? parseMoneyInput(sale) : null;
  const shipping = optionalMoney(ship);
  const offer = salePrice ? maxOfferForMarketplace(salePrice, market, shipping, roi) : null;
  const profit = offer != null ? Math.round(offer * (roi / 100) * 100) / 100 : null;

  return (
    <section className="ss-card space-y-4 rounded-3xl p-6" aria-label="Flip calculator">
      <div>
        <h2 className="text-base font-bold text-slate-900 dark:text-white">Flip calculator</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Max offer is the most you can pay and still hit your target return after fees and shipping.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-[11px] font-bold uppercase text-slate-400">
          Expected sale price
          <input
            value={sale}
            onChange={(e) => setSale(e.target.value)}
            inputMode="decimal"
            placeholder="From this price check, or type one"
            className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-bold normal-case text-slate-900 dark:border-white/10 dark:bg-ink-950 dark:text-white"
          />
        </label>
        <label className="block text-[11px] font-bold uppercase text-slate-400">
          Shipping you pay
          <input
            value={ship}
            onChange={(e) => setShip(e.target.value)}
            inputMode="decimal"
            placeholder="0"
            className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-bold normal-case text-slate-900 dark:border-white/10 dark:bg-ink-950 dark:text-white"
          />
        </label>
      </div>

      <label className="block text-[11px] font-bold uppercase text-slate-400">
        Marketplace
        <select
          value={market}
          onChange={(e) => setMarket(e.target.value)}
          className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-bold normal-case text-slate-900 dark:border-white/10 dark:bg-ink-950 dark:text-white"
        >
          {MARKETPLACES.map((item) => (
            <option key={item.id} value={item.id}>
              {feeLabel(item.id)}
            </option>
          ))}
        </select>
      </label>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase text-slate-400">Target return</span>
          <span className="text-sm font-extrabold text-pink-700 dark:text-pink-300">{roi}%</span>
        </div>
        <div className="flex flex-wrap gap-2">
          {ROI_CHIPS.map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() => setRoi(chip)}
              className={`rounded-full px-3 py-1 text-xs font-extrabold ${
                roi === chip
                  ? 'bg-pink-600 text-white'
                  : 'bg-slate-100 text-slate-700 dark:bg-white/10 dark:text-slate-200'
              }`}
            >
              {chip}%
            </button>
          ))}
        </div>
        <input
          type="range"
          min={ROI_SLIDER_MIN}
          max={ROI_SLIDER_MAX}
          value={roi}
          aria-label="Target return"
          onChange={(e) => setRoi(clampRoiPercent(Number(e.target.value)))}
          className="w-full accent-pink-600"
        />
        <div className="flex justify-between text-[10px] font-bold text-slate-400">
          <span>{ROI_SLIDER_MIN}%</span>
          <span>{ROI_SLIDER_MAX}%</span>
        </div>
      </div>

      <div className="rounded-2xl border-2 border-pink-500 bg-pink-50 px-4 py-4 text-center dark:bg-pink-950/30">
        <p className="text-[11px] font-extrabold uppercase tracking-wide text-pink-700 dark:text-pink-300">Max offer</p>
        <p className="text-3xl font-black tabular-nums text-slate-900 dark:text-white">
          {salePrice == null ? '—' : offer == null ? 'Not possible' : formatUsd(offer)}
        </p>
        <p className="mt-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
          {salePrice == null
            ? 'Enter what you expect to sell it for.'
            : offer == null
              ? 'Fees and shipping use up the sale price before this return.'
              : profit != null
                ? `About ${formatUsd(profit)} profit at ${roi}% return.`
                : null}
        </p>
      </div>
    </section>
  );
};
