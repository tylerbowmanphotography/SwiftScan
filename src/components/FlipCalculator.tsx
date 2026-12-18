import React, { useState } from 'react';
import { Check, Copy, ExternalLink, Receipt } from 'lucide-react';
import { SAVE_RECEIPT_EVENT, type ReceiptSeed } from '../utils/receipts';
import { clientEbayCampaignId } from '../utils/affiliate';
import { formatUsd } from '../utils/money';
import {
  FLIP_PLATFORMS,
  buildResellerListing,
  defaultResaleFromPrices,
  ebaySoldUrl,
  mercariSearchUrl,
  poshmarkSearchUrl,
  ROI_TARGET_CHIPS,
  ROI_TARGET_MAX,
  ROI_TARGET_MIN,
  clampTargetRoi,
  quoteFlip,
  readCost,
  readFeePct,
  readResale,
  type FlipDraft,
  type FlipPlatform,
} from '../utils/reseller';

interface Props {
  productName: string;
  brand?: string;
  specs?: { label: string; value: string }[];
  goodPrice?: number | null;
  msrp?: number | null;
  greatDealPrice?: number | null;
  /** Saved calculator values. Read once, when this card mounts. */
  initial?: Partial<FlipDraft>;
  onChange?: (draft: FlipDraft) => void;
  campaignId?: string | null;
  /** Drop the outer card when this sits inside another card. */
  embedded?: boolean;
}

const inputClass =
  'w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-900 dark:border-white/10 dark:bg-ink-950 dark:text-white';

function moneyField(n: number | null | undefined): string {
  return n == null ? '' : String(n);
}

const verdictStyle: Record<string, string> = {
  buy: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
  negotiate: 'bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200',
  pass: 'bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300',
};

const verdictLabel: Record<string, string> = { buy: 'Buy', negotiate: 'Negotiate', pass: 'Pass' };

export function FlipCalculator({
  productName,
  brand,
  specs,
  goodPrice,
  msrp,
  greatDealPrice,
  initial,
  onChange,
  campaignId,
  embedded,
}: Props) {
  const seededResale = initial?.resalePrice ?? defaultResaleFromPrices(goodPrice, msrp, greatDealPrice);
  const [buy, setBuy] = useState(moneyField(initial?.buyCost));
  const [resale, setResale] = useState(moneyField(seededResale));
  const [shipping, setShipping] = useState(moneyField(initial?.shipping));
  const [platform, setPlatform] = useState<FlipPlatform>(initial?.platform || 'ebay');
  const [customPct, setCustomPct] = useState(initial?.customFeePct != null ? String(initial.customFeePct) : '');
  const [targetRoi, setTargetRoi] = useState(50);
  const [copied, setCopied] = useState(false);

  const quote = quoteFlip({
    buyCost: readCost(buy),
    resale: readResale(resale),
    shipping: readCost(shipping),
    platform,
    customFeePct: readFeePct(customPct),
    targetRoiPct: targetRoi,
  });
  const camp = campaignId !== undefined ? campaignId : clientEbayCampaignId();
  const sold = ebaySoldUrl(productName, camp);
  const preset = FLIP_PLATFORMS.find((p) => p.id === platform)!;
  const feeHint =
    platform === 'custom'
      ? `Custom fee ${quote.feePct}%`
      : preset.flatFee > 0
        ? `${preset.feePct}% + ${formatUsd(preset.flatFee)}`
        : `${preset.feePct}%`;

  const push = (next: { buy: string; resale: string; shipping: string; platform: FlipPlatform; customPct: string }) => {
    onChange?.({
      buyCost: readCost(next.buy),
      resalePrice: readResale(next.resale),
      platform: next.platform,
      shipping: readCost(next.shipping),
      customFeePct: next.platform === 'custom' ? readFeePct(next.customPct) : null,
    });
  };

  const copyListing = async () => {
    const text = buildResellerListing({
      productName,
      brand,
      specs,
      goodPrice,
      msrp,
      greatDealPrice,
    });
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className={embedded ? 'space-y-4' : 'ss-card space-y-4 rounded-3xl p-5 sm:p-6'}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">Flip calculator</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">Fees and profit from the price you already have. No extra lookup.</p>
        </div>
        {quote.verdict && (
          <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-extrabold uppercase tracking-wide ${verdictStyle[quote.verdict]}`}>
            {verdictLabel[quote.verdict]}
          </span>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <label className="block text-[11px] font-bold uppercase text-slate-400">
          Buy cost
          <input
            inputMode="decimal"
            value={buy}
            placeholder="0.00"
            aria-label={`Buy cost for ${productName}`}
            onChange={(e) => {
              setBuy(e.target.value);
              push({ buy: e.target.value, resale, shipping, platform, customPct });
            }}
            className={`${inputClass} mt-1`}
          />
        </label>
        <label className="block text-[11px] font-bold uppercase text-slate-400">
          Est. resale
          <input
            inputMode="decimal"
            value={resale}
            placeholder="From scan"
            aria-label={`Estimated resale for ${productName}`}
            onChange={(e) => {
              setResale(e.target.value);
              push({ buy, resale: e.target.value, shipping, platform, customPct });
            }}
            className={`${inputClass} mt-1`}
          />
        </label>
        <label className="block text-[11px] font-bold uppercase text-slate-400">
          Est. shipping
          <input
            inputMode="decimal"
            value={shipping}
            placeholder="0"
            aria-label={`Estimated shipping for ${productName}`}
            onChange={(e) => {
              setShipping(e.target.value);
              push({ buy, resale, shipping: e.target.value, platform, customPct });
            }}
            className={`${inputClass} mt-1`}
          />
        </label>
        <label className="block text-[11px] font-bold uppercase text-slate-400">
          Selling platform
          <select
            value={platform}
            aria-label={`Selling platform for ${productName}`}
            onChange={(e) => {
              const next = e.target.value as FlipPlatform;
              setPlatform(next);
              push({ buy, resale, shipping, platform: next, customPct });
            }}
            className={`${inputClass} mt-1`}
          >
            {FLIP_PLATFORMS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {platform === 'custom' && (
        <label className="block text-[11px] font-bold uppercase text-slate-400">
          Custom fee %
          <input
            inputMode="decimal"
            value={customPct}
            placeholder="0"
            aria-label={`Custom fee percent for ${productName}`}
            onChange={(e) => {
              setCustomPct(e.target.value);
              push({ buy, resale, shipping, platform, customPct: e.target.value });
            }}
            className={`${inputClass} mt-1 max-w-[8rem]`}
          />
        </label>
      )}

      <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">{preset.hint || `${feeHint} of the resale price, then shipping.`}</p>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase text-slate-400">Target return</span>
          <span className="text-sm font-extrabold text-pink-700 dark:text-pink-300">{targetRoi}%</span>
        </div>
        <div className="flex flex-wrap gap-2">
          {ROI_TARGET_CHIPS.map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() => setTargetRoi(chip)}
              className={`rounded-full px-3 py-1 text-xs font-extrabold ${
                targetRoi === chip ? 'bg-pink-600 text-white' : 'bg-slate-100 text-slate-700 dark:bg-white/10 dark:text-slate-200'
              }`}
            >
              {chip}%
            </button>
          ))}
        </div>
        <input
          type="range"
          min={ROI_TARGET_MIN}
          max={ROI_TARGET_MAX}
          value={targetRoi}
          aria-label={`Target return for ${productName}`}
          onChange={(e) => setTargetRoi(clampTargetRoi(Number(e.target.value)))}
          className="w-full accent-pink-600"
        />
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Platform fees" value={quote.fees == null ? '—' : formatUsd(quote.fees)} />
        <Stat label="Est. net profit" value={quote.netProfit == null ? '—' : formatUsd(quote.netProfit)} emphasize />
        <Stat label="ROI" value={quote.roiPct == null ? '—' : `${quote.roiPct}%`} />
        <div className="rounded-2xl border-2 border-pink-500 bg-pink-50 px-3 py-2 dark:bg-pink-950/30">
          <Stat label="Max offer" value={quote.maxBuy == null ? '—' : formatUsd(quote.maxBuy)} emphasize />
        </div>
      </div>
      <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
        Buy means about 50% ROI or better after fees. Max offer is the most to pay and still hit the {targetRoi}% return you picked. Negotiate is profit under 50%. Pass is no profit.
      </p>

      <div className="flex flex-wrap gap-2">
        <StoreLink href={sold} label="eBay sold" />
        <StoreLink href={mercariSearchUrl(productName)} label="Mercari" />
        <StoreLink href={poshmarkSearchUrl(productName)} label="Poshmark" />
        <button
          type="button"
          onClick={() => {
            const paid = readCost(buy);
            const detail: ReceiptSeed = {
              source: 'flip',
              itemTitle: productName,
              purchasePrice: paid && paid > 0 ? paid : undefined,
            };
            window.dispatchEvent(new CustomEvent(SAVE_RECEIPT_EVENT, { detail }));
          }}
          className="ss-btn-secondary min-h-10 px-3 text-xs"
        >
          <Receipt size={14} />
          Save receipt
        </button>
        <button type="button" onClick={copyListing} className="ss-btn-secondary min-h-10 px-3 text-xs">
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? 'Copied' : 'Copy listing'}
        </button>
      </div>
    </div>
  );
}

function Stat({ label, value, emphasize }: { label: string; value: string; emphasize?: boolean }) {
  return (
    <div>
      <p className="text-[11px] font-bold uppercase text-slate-400">{label}</p>
      <p className={`text-lg font-black tabular-nums ${emphasize ? 'text-pink-700 dark:text-pink-300' : 'text-slate-900 dark:text-white'}`}>{value}</p>
    </div>
  );
}

function StoreLink({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-200 px-3 text-xs font-bold text-slate-700 hover:border-pink-300 hover:text-pink-700 dark:border-white/10 dark:text-slate-200 dark:hover:text-pink-300"
    >
      {label}
      <ExternalLink size={12} aria-hidden />
    </a>
  );
}
