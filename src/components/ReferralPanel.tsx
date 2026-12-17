import React, { useEffect, useState } from 'react';
import { Copy, Gift, Loader2 } from 'lucide-react';
import { applyReferral, fetchReferral, type ReferralStatus } from '../utils/api';

/** Give 5 scans, get 5 scans. Shown to a signed-in user. */
export function ReferralPanel() {
  const [info, setInfo] = useState<ReferralStatus | null>(null);
  const [code, setCode] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    fetchReferral().then((row) => {
      if (live) setInfo(row);
    });
    return () => {
      live = false;
    };
  }, []);

  const copy = async () => {
    if (!info) return;
    try {
      await navigator.clipboard.writeText(info.url);
      setNote('Link copied');
    } catch {
      setNote(info.url);
    }
  };

  const share = async () => {
    if (!info) return;
    const text = `Get 5 extra SwiftScan price checks: ${info.url}`;
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ title: 'SwiftScan', text, url: info.url });
        return;
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
    }
    await copy();
  };

  const apply = async () => {
    setBusy(true);
    setNote(null);
    const r = await applyReferral(code.trim());
    setBusy(false);
    setNote(r.ok ? r.message || 'Referral saved.' : r.error || 'Could not save that code.');
    if (r.ok) {
      setCode('');
      setInfo(await fetchReferral());
    }
  };

  if (!info) return null;

  return (
    <div className="space-y-2 rounded-2xl border border-pink-200 bg-pink-50 px-3 py-3 text-sm text-pink-950 dark:border-pink-900/50 dark:bg-pink-950/30 dark:text-pink-100">
      <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-widest text-pink-700 dark:text-pink-300">
        <Gift size={14} aria-hidden /> Give 5 scans, get 5 scans
      </p>
      <p className="text-xs leading-relaxed">
        Share your link. When a new person signs up with it and finishes their first price check, you both get {info.perReferral} bonus scans
        (up to {info.monthCap} a month for you).
      </p>
      <p className="break-all font-mono text-xs font-bold">{info.url}</p>
      <div className="flex gap-2">
        <button type="button" onClick={copy} className="ss-btn-secondary flex-1 py-2 text-xs">
          <Copy size={14} aria-hidden /> Copy link
        </button>
        <button type="button" onClick={share} className="ss-btn-secondary flex-1 py-2 text-xs">
          Share
        </button>
      </div>
      {info.bonus > 0 ? <p className="text-xs font-semibold">{info.bonus} bonus scans left. They sit on top of today’s free scans.</p> : null}
      {info.status === 'pending' && info.appliedCode ? (
        <p className="text-xs font-semibold">Code {info.appliedCode} is saved. Bonus scans land after your first price check.</p>
      ) : null}
      <p className="text-[11px] text-pink-800/80 dark:text-pink-200/80">
        {info.monthEarned} of {info.monthCap} referral scans earned this month.
      </p>
      {info.canApply ? (
        <div className="flex gap-2 pt-1">
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12))}
            placeholder="Friend's code"
            aria-label="Friend's referral code"
            className="w-full rounded-xl border border-pink-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-pink-900 dark:bg-ink-950 dark:text-white"
          />
          <button type="button" onClick={apply} disabled={busy || code.length < 4} className="ss-btn-primary shrink-0 px-3 py-2 text-xs">
            {busy ? <Loader2 size={14} className="animate-spin" /> : 'Apply'}
          </button>
        </div>
      ) : null}
      {note ? <p className="text-xs font-semibold">{note}</p> : null}
    </div>
  );
}
