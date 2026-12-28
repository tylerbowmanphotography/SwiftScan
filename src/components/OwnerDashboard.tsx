import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw, X } from 'lucide-react';
import { changeOwnerUser, fetchOwnerOverview, findOwnerUser, OWNER_SWITCHES, OwnerOverview, OwnerUser, PLAN_NAMES, saveOwnerSwitches } from '../utils/api';

const card = 'rounded-2xl border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-white/[0.04]';
const head = 'text-sm font-extrabold text-slate-900 dark:text-white';
const muted = 'text-xs text-slate-600 dark:text-slate-400';
const btn = 'rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white disabled:opacity-50 dark:bg-white dark:text-slate-900';
const field = 'min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-white/15 dark:bg-white/5 dark:text-white';
const when = (t: number) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function Counts({ title, rows }: { title: string; rows: { label: string; value: number }[] }) {
  const total = rows.reduce((n, r) => n + r.value, 0);
  return (
    <section className={card}>
      <h3 className={head}>{title}</h3>
      <dl className="mt-2 space-y-1.5">
        {rows.map((r) => (
          <div key={r.label} className="flex justify-between text-sm text-slate-700 dark:text-slate-300">
            <dt>{r.label}</dt>
            <dd className="font-bold tabular-nums">
              {r.value}
              {total ? <span className="ml-2 font-normal text-slate-500">{Math.round((r.value / total) * 100)}%</span> : null}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Owner-only: how SwiftScan is doing, what went wrong, accounts, and a few controls. */
export function OwnerDashboard({ onClose }: { onClose: () => void }) {
  const [span, setSpan] = useState(7);
  const [d, setD] = useState<OwnerOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [found, setFound] = useState<OwnerUser | null>(null);
  const [amount, setAmount] = useState('30');
  const [limit, setLimit] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const next = await fetchOwnerOverview(span);
    setLoading(false);
    setError(next ? null : "Couldn't load the dashboard. Make sure you're signed in as the owner.");
    if (next) {
      setD(next);
      setLimit(next.switches.dailyLimitUsd ? String(next.switches.dailyLimitUsd) : '');
    }
  }, [span]);
  useEffect(() => {
    load();
  }, [load]);

  const act = async <T extends { error?: string }>(work: () => Promise<T>, then: (r: T) => void, done: string) => {
    setBusy(true);
    setNote(null);
    const r = await work();
    setBusy(false);
    if (r.error) return setNote(r.error);
    then(r);
    setNote(done);
  };
  const look = (e: string) => {
    setEmail(e);
    act(() => findOwnerUser(e), (r) => setFound(r.user || null), '');
  };
  const change = (action: 'grantPro' | 'removeGrant' | 'addScans', done: string) =>
    found && act(() => changeOwnerUser(found.email, action, Number(amount)), (r) => setFound(r.user || null), done);
  const save = (patch: Parameters<typeof saveOwnerSwitches>[0]) =>
    act(() => saveOwnerSwitches(patch), (r) => r.switches && setD((cur) => (cur ? { ...cur, switches: r.switches! } : cur)), 'Saved.');

  return (
    <div className="fixed inset-0 z-[80] overflow-y-auto bg-slate-50 dark:bg-ink-950" role="dialog" aria-label="Owner dashboard">
      <div className="mx-auto max-w-5xl space-y-4 p-4 pb-16">
        <div className="flex items-center gap-2">
          <h2 className="flex-1 text-xl font-black text-slate-900 dark:text-white">Owner dashboard</h2>
          <button type="button" onClick={load} aria-label="Refresh" className="p-2 text-slate-600 dark:text-slate-300">
            <RefreshCw size={18} className={loading ? 'animate-spin' : ''} />
          </button>
          <button type="button" onClick={onClose} aria-label="Close" className="p-2 text-slate-600 dark:text-slate-300">
            <X size={20} />
          </button>
        </div>
        <div className="flex gap-2">
          {[7, 30, 90].map((n) => (
            <button key={n} type="button" onClick={() => setSpan(n)} aria-pressed={span === n} className={`rounded-lg px-3 py-1.5 text-xs font-bold ${span === n ? 'bg-pink-600 text-white' : 'bg-slate-200 text-slate-700 dark:bg-white/10 dark:text-slate-300'}`}>
              {n} days
            </button>
          ))}
        </div>
        {error ? <p className="text-sm font-semibold text-rose-600">{error}</p> : null}
        {!d && !error ? <Loader2 className="animate-spin text-slate-400" /> : null}
        {d ? (
          <>
            {d.overLimit ? <p className="rounded-xl bg-amber-100 p-3 text-sm font-semibold text-amber-900">Today's AI spending limit was reached, so real price search is paused until tomorrow.</p> : null}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {d.tiles.map((t) => (
                <div key={t.label} className={card}>
                  <div className={muted}>{t.label}</div>
                  <div className="text-xl font-black tabular-nums text-slate-900 dark:text-white">{t.value}</div>
                  {t.note ? <div className={muted}>{t.note}</div> : null}
                </div>
              ))}
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <Counts title="How people check prices" rows={d.split} />
              <Counts title="What price searches find" rows={d.prices} />
              <section className={card}>
                <h3 className={head}>Is everything working?</h3>
                <ul className="mt-2 space-y-2">
                  {d.health.map((h) => (
                    <li key={h.name} className="text-sm text-slate-800 dark:text-slate-200">
                      <span className={`mr-2 text-xs font-extrabold ${h.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>{h.ok ? 'OK' : 'CHECK'}</span>
                      <b>{h.name}</b>
                      <div className={`${muted} break-words`}>{h.detail}</div>
                    </li>
                  ))}
                </ul>
              </section>
              <section className={card}>
                <h3 className={head}>Controls</h3>
                <div className="mt-2 space-y-3">
                  {OWNER_SWITCHES.map((s) => (
                    <label key={s.key} className="flex items-start gap-3">
                      <input type="checkbox" className="mt-1 h-4 w-4 accent-pink-600" checked={d.switches[s.key]} disabled={busy} onChange={(e) => save({ [s.key]: e.target.checked })} />
                      <span>
                        <span className="block text-sm font-bold text-slate-900 dark:text-white">{s.label}</span>
                        <span className={muted}>{s.hint}</span>
                      </span>
                    </label>
                  ))}
                  <label className="block">
                    <span className="block text-sm font-bold text-slate-900 dark:text-white">Daily AI spending limit ($)</span>
                    <span className={muted}>Past this, real price search pauses until tomorrow. Empty means no limit.</span>
                    <span className="mt-1 flex gap-2">
                      <input inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder="No limit" className={field} />
                      <button type="button" disabled={busy} onClick={() => save({ dailyLimitUsd: Number(limit || 0) })} className={btn}>
                        Save
                      </button>
                    </span>
                  </label>
                </div>
              </section>
            </div>
            <section className={card}>
              <h3 className={head}>Accounts</h3>
              <form
                className="mt-2 flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  look(email.trim());
                }}
              >
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Find by email" aria-label="Find an account by email" className={field} />
                <button type="submit" disabled={busy || !email.trim()} className={btn}>
                  Find
                </button>
              </form>
              {found ? (
                <div className="mt-3 space-y-2 rounded-xl bg-slate-100 p-3 dark:bg-white/5">
                  <p className="break-all text-sm font-bold text-slate-900 dark:text-white">{found.email}</p>
                  <p className={muted}>
                    {PLAN_NAMES[found.plan]}
                    {found.until ? ` until ${new Date(found.until).toLocaleDateString()}` : ''}. Joined {new Date(found.joined).toLocaleDateString()}. {found.savedScans} saved scans, {found.alerts} price alerts, {found.bonusScans} bonus scans.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} aria-label="Days or scans" className={`${field} max-w-20`} />
                    <button type="button" disabled={busy} className={btn} onClick={() => change('grantPro', `Gave ${amount} days of Pro.`)}>
                      Give days of Pro
                    </button>
                    <button type="button" disabled={busy} className={btn} onClick={() => change('addScans', `Gave ${amount} scans.`)}>
                      Give scans
                    </button>
                    <button type="button" disabled={busy} className={btn} onClick={() => change('removeGrant', 'Removed any free Pro you gave.')}>
                      Remove free Pro
                    </button>
                  </div>
                </div>
              ) : null}
              {note ? <p className="mt-2 text-sm font-semibold text-slate-800 dark:text-slate-200" role="status">{note}</p> : null}
              <ul className="mt-3 divide-y divide-slate-200 dark:divide-white/10">
                {d.users.map((u) => (
                  <li key={u.email}>
                    <button type="button" onClick={() => look(u.email)} className="flex w-full justify-between gap-3 py-2 text-left text-sm text-slate-800 dark:text-slate-200">
                      <span className="truncate">{u.email}</span>
                      <span className={`${muted} shrink-0`}>
                        {PLAN_NAMES[u.plan]}, {new Date(u.joined).toLocaleDateString()}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
            <section className={card}>
              <h3 className={head}>Day by day</h3>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full text-right text-sm tabular-nums text-slate-800 dark:text-slate-200">
                  <thead className={muted}>
                    <tr>
                      {['Day', 'iPhone', 'Web', 'Scans', 'Failed', 'New', 'Sales', 'AI cost'].map((h, i) => (
                        <th key={h} className={`px-2 py-1 font-semibold ${i ? '' : 'text-left'}`}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {d.days.map((r) => (
                      <tr key={r.day} className="border-t border-slate-200 dark:border-white/10">
                        <td className="whitespace-nowrap px-2 py-1 text-left">{r.day.slice(5)}</td>
                        {[r.iphone, r.web, r.scans, r.failed, r.signups, r.sales].map((v, i) => (
                          <td key={i} className="px-2 py-1">{v}</td>
                        ))}
                        <td className="px-2 py-1">${r.cost.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
            <section className={card}>
              <h3 className={head}>Recent checks</h3>
              <p className={muted}>What was checked, never who.</p>
              {d.recent.length ? null : <p className={`${muted} mt-2`}>Nothing yet. This starts filling with the next scan.</p>}
              <ul className="mt-2 divide-y divide-slate-200 dark:divide-white/10">
                {d.recent.map((r, i) => (
                  <li key={i} className="py-2 text-sm text-slate-800 dark:text-slate-200">
                    <div className="flex justify-between gap-3">
                      <span>{r.name}</span>
                      <span className={`shrink-0 text-xs font-bold ${r.result === 'priced' ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>{r.result}</span>
                    </div>
                    <div className={muted}>
                      {when(r.t)}, {r.how} on {r.from === 'ios' ? 'iPhone' : 'web'}, {(r.ms / 1000).toFixed(1)}s{r.error ? `. ${r.error}` : ''}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
            {d.log.length ? (
              <section className={card}>
                <h3 className={head}>Your changes</h3>
                <ul className="mt-2 space-y-1">
                  {d.log.map((l, i) => (
                    <li key={i} className={muted}>{when(l.t)}: {l.what}</li>
                  ))}
                </ul>
              </section>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
