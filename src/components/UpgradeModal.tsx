import React, { useState } from 'react';
import { Sparkles, X, Loader2 } from 'lucide-react';
import { startCheckout } from '../utils/api';
import { annualSavingsPct, formatProPrice, upgradeHeadline, type ProPrice } from '../utils/proOffer';

interface ScannedItem {
  name: string;
  imageUrl?: string;
}

interface Props {
  open: boolean;
  message?: string;
  /** Scans left today. The limit headline is used only when this is 0. */
  remaining?: number | null;
  paidEnabled: boolean;
  /** Stripe price from /api/config. Omitted when the lookup failed. */
  price?: ProPrice | null;
  /** Optional annual Stripe price from /api/config. */
  annualPrice?: ProPrice | null;
  /** Optional 48-hour pass price from /api/config. */
  weekendPass?: ProPrice | null;
  /** Which Stripe plans are configured. Omitted plans fall back to whichever prices loaded. */
  plans?: { monthly?: boolean; annual?: boolean; weekend?: boolean } | null;
  /** The item the user just scanned, shown with the unlimited-scans offer. */
  scanned?: ScannedItem | null;
  onClose: () => void;
  /** Called when checkout needs the user to sign in first. */
  onSignInRequired?: () => void;
}

type CheckoutPlan = 'monthly' | 'annual' | 'weekend';

export function UpgradeModal({ open, message, remaining, paidEnabled, price, annualPrice, weekendPass, plans, scanned, onClose, onSignInRequired }: Props) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [plan, setPlan] = useState<CheckoutPlan>('monthly');
  if (!open) return null;

  const atLimit = remaining === 0;
  const headline = upgradeHeadline(remaining);
  const monthlyLabel = formatProPrice(price)?.label ?? null;
  const annualFormatted = formatProPrice(annualPrice);
  const weekendFormatted = formatProPrice(weekendPass);
  const savingsPct = annualSavingsPct(price, annualPrice);
  const showMonthly = plans ? !!plans.monthly : true;
  const showAnnual = plans ? !!plans.annual : !!annualFormatted;
  const showWeekend = plans ? !!plans.weekend : !!weekendFormatted;
  const choices: CheckoutPlan[] = [
    ...(showMonthly ? (['monthly'] as const) : []),
    ...(showAnnual ? (['annual'] as const) : []),
    ...(showWeekend ? (['weekend'] as const) : []),
  ];
  const activePlan: CheckoutPlan = choices.includes(plan) ? plan : choices[0] || 'monthly';
  const activeLabel =
    activePlan === 'annual' ? (annualFormatted?.label ?? null) : activePlan === 'weekend' ? (weekendFormatted?.label ?? null) : monthlyLabel;
  const showPicker = choices.length > 1;

  // Pro isn't sold: just explain the daily limit.
  if (!paidEnabled) {
    return (
      <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
        <div className="absolute inset-0 bg-ink-950/70 backdrop-blur-md" onClick={onClose} />
        <div className="relative w-full max-w-md bg-white dark:bg-ink-900 rounded-[1.75rem] p-6 sm:p-7 shadow-2xl ring-1 ring-slate-200 dark:ring-white/10 space-y-4">
          <button type="button" onClick={onClose} aria-label="Close" className="absolute top-4 right-4 h-9 w-9 flex items-center justify-center rounded-full bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300">
            <X size={16} />
          </button>
          <h3 className="text-2xl font-black tracking-tight text-slate-900 dark:text-white">{headline}</h3>
          <p className="text-sm text-slate-700 dark:text-slate-300">
            {message || (atLimit ? 'You get a few free scans each day. Your free scans reset tomorrow.' : 'Pro removes the daily limit so you can scan as much as you want.')}
          </p>
          <button type="button" onClick={onClose} className="ss-btn-primary w-full min-h-[3.25rem] text-base">
            OK
          </button>
        </div>
      </div>
    );
  }

  const upgrade = async () => {
    setBusy(true);
    setNote(null);
    const r = await startCheckout(showPicker || activePlan !== 'monthly' ? activePlan : undefined);
    setBusy(false);
    if (r.url) {
      window.location.href = r.url;
    } else if (r.signInRequired && onSignInRequired) {
      onSignInRequired();
    } else {
      setNote(r.error || 'Checkout is unavailable right now.');
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-ink-950/70 backdrop-blur-md" onClick={onClose} />
      <div className="relative w-full max-w-md space-y-3">
        {!atLimit && scanned?.name && (
          <div className="flex items-center gap-3 rounded-2xl bg-white/95 px-4 py-3 shadow-lg ring-1 ring-white/40 dark:bg-ink-800/95 dark:ring-white/10">
            {scanned.imageUrl ? (
              <img src={scanned.imageUrl} alt="" className="h-14 w-14 rounded-xl object-cover" />
            ) : null}
            <div className="min-w-0">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-pink-700 dark:text-pink-300">Just scanned</p>
              <p className="truncate text-sm font-bold text-slate-900 dark:text-white">{scanned.name}</p>
            </div>
          </div>
        )}
        <div className="relative w-full bg-white dark:bg-ink-900 rounded-[1.75rem] p-6 sm:p-7 shadow-2xl ring-1 ring-slate-200 dark:ring-white/10 space-y-4">
          <button type="button" onClick={onClose} aria-label="Close" className="absolute top-4 right-4 h-9 w-9 flex items-center justify-center rounded-full bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300">
            <X size={16} />
          </button>
          <div className="flex items-center gap-2 text-pink-700 dark:text-pink-300 text-xs font-extrabold uppercase tracking-widest">
            <Sparkles size={14} /> SwiftScan Pro
          </div>
          <h3 className="text-2xl font-black tracking-tight text-slate-900 dark:text-white">{headline}</h3>
          <p className="text-sm text-slate-700 dark:text-slate-300">
            {atLimit
              ? (message || 'Free accounts get a few scans a day. Your count resets tomorrow.')
              : 'Unlimited scans and product searches, on every device you sign in on.'}
          </p>
          <ul className="text-sm text-slate-700 dark:text-slate-300 space-y-1.5 list-disc pl-5">
            <li>Unlimited scans and product searches, no daily limit</li>
            <li>Yard sale lists, flip calculator, and haul CSV export</li>
            <li>Works on every device you sign in on, plus more email price alerts</li>
          </ul>
          {showPicker && (
            <div className="grid grid-cols-1 gap-2" role="radiogroup" aria-label="Pro plan">
              {showMonthly && (
                <PlanChoice
                  selected={activePlan === 'monthly'}
                  title="Monthly"
                  detail={monthlyLabel}
                  onClick={() => setPlan('monthly')}
                />
              )}
              {showAnnual && (
                <PlanChoice
                  selected={activePlan === 'annual'}
                  title={savingsPct != null ? `Annual · save ${savingsPct}%` : 'Annual'}
                  detail={annualFormatted?.label}
                  onClick={() => setPlan('annual')}
                />
              )}
              {showWeekend && (
                <PlanChoice
                  selected={activePlan === 'weekend'}
                  title="48-hour weekend pass"
                  detail={weekendFormatted ? `${weekendFormatted.label} once` : 'One-time payment'}
                  onClick={() => setPlan('weekend')}
                />
              )}
            </div>
          )}
          {activePlan === 'weekend' && (
            <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              One payment. Pro for 48 hours, then it ends. It does not renew.
            </p>
          )}
          <button
            type="button"
            onClick={upgrade}
            disabled={busy}
            className="ss-btn-primary w-full min-h-[3.25rem] text-base"
          >
            {busy && <Loader2 size={16} className="animate-spin" />}
            <span>
              {activePlan === 'weekend'
                ? weekendFormatted
                  ? `Get the 48-hour pass · ${weekendFormatted.label}`
                  : 'Get the 48-hour pass'
                : activeLabel
                  ? `Upgrade to Pro · ${activeLabel}`
                  : 'Upgrade to Pro'}
            </span>
          </button>
          {note && <p className="text-xs text-rose-500 font-semibold text-center">{note}</p>}
          <button type="button" onClick={onClose} className="w-full text-xs font-bold text-slate-600 dark:text-slate-400 underline">
            Maybe later
          </button>
        </div>
      </div>
    </div>
  );
}

function PlanChoice({ selected, title, detail, onClick }: { selected: boolean; title: string; detail?: string | null; onClick: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onClick}
      className={`rounded-xl border px-3 py-2.5 text-left text-xs font-bold transition ${
        selected
          ? 'border-pink-500 bg-pink-50 text-pink-800 dark:bg-pink-500/15 dark:text-pink-200'
          : 'border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-300'
      }`}
    >
      <span className="block">{title}</span>
      {detail ? <span className="text-[11px] opacity-80">{detail}</span> : null}
    </button>
  );
}
