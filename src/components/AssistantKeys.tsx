import React, { useEffect, useState } from 'react';
import { KeyRound, Loader2 } from 'lucide-react';
import { AssistantKey, createAssistantKey, fetchAssistantKeys, revokeAssistantKey } from '../utils/api';

/** Owner-only: private keys that let an AI assistant (Muse) check prices and read saved scans. */
export function AssistantKeys() {
  const [keys, setKeys] = useState<AssistantKey[] | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = () => fetchAssistantKeys().then((k) => (k ? setKeys(k) : setError("Couldn't load your keys.")));
  useEffect(() => {
    load();
  }, []);

  const create = async () => {
    setBusy(true);
    setError(null);
    const r = await createAssistantKey('Muse');
    setBusy(false);
    if (!r.key) return setError(r.error || "Couldn't make a key.");
    setFresh(r.key);
    setCopied(false);
    load();
  };
  const revoke = async (id: string) => {
    setBusy(true);
    setError((await revokeAssistantKey(id)) ? null : "Couldn't remove that key.");
    setFresh(null);
    setBusy(false);
    load();
  };

  return (
    <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-white/10">
      <div className="flex items-center gap-2 text-pink-700 dark:text-pink-300 text-xs font-extrabold uppercase tracking-widest">
        <KeyRound size={14} /> AI assistant (only you see this)
      </div>
      <p className="text-xs text-slate-600 dark:text-slate-400">
        A key lets an assistant like Muse check prices from your glasses and read your saved scans. It can't change your account or billing.
      </p>
      {fresh ? (
        <div className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-500/10 p-3 space-y-2">
          <p className="text-xs font-bold text-amber-900 dark:text-amber-200">Copy this now. It won't be shown again. Paste it only into Muse's secure connector settings, never in a chat.</p>
          <code className="block break-all text-xs text-slate-900 dark:text-white">{fresh}</code>
          <button
            type="button"
            onClick={() => navigator.clipboard?.writeText(fresh).then(() => setCopied(true), () => setError('Select the key and copy it by hand.'))}
            className="rounded-lg bg-pink-600 px-3 py-1.5 text-xs font-bold text-white"
          >
            {copied ? 'Copied' : 'Copy key'}
          </button>
        </div>
      ) : null}
      {keys === null && !error ? <Loader2 size={16} className="animate-spin text-slate-400" /> : null}
      {keys?.map((k) => (
        <div key={k.id} className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300">
          <span>
            {k.name} (ends in {k.hint}), made {new Date(k.createdAt).toLocaleDateString()}
          </span>
          <button type="button" onClick={() => revoke(k.id)} disabled={busy} className="font-bold text-rose-600 underline">
            Remove
          </button>
        </div>
      ))}
      <button type="button" onClick={create} disabled={busy} className="rounded-xl bg-slate-900 dark:bg-white px-4 py-2 text-xs font-bold text-white dark:text-slate-900">
        Make a key
      </button>
      {error ? <p className="text-xs text-rose-600">{error}</p> : null}
    </div>
  );
}
