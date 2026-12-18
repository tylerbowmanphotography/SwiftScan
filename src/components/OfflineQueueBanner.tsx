import React from 'react';
import { CloudOff, RefreshCw, X } from 'lucide-react';
import type { QueuedScan } from '../utils/offlineQueue';

export const OfflineQueueBanner: React.FC<{
  items: QueuedScan[];
  syncing: boolean;
  onSync: () => void;
  onRemove: (id: string) => void;
}> = ({ items, syncing, onSync, onRemove }) => {
  if (items.length === 0) return null;
  return (
    <div className="ss-card space-y-3 rounded-2xl border-pink-200 p-4 dark:border-pink-900/40" role="status">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <CloudOff size={18} className="text-pink-600 dark:text-pink-300" aria-hidden />
          <div>
            <p className="text-sm font-extrabold text-slate-900 dark:text-white">
              {items.length} {items.length === 1 ? 'scan' : 'scans'} waiting
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">Saved on this device. They send when you are back online.</p>
          </div>
        </div>
        <button type="button" onClick={onSync} disabled={syncing} className="ss-btn-primary px-3 py-2 text-xs">
          <RefreshCw size={14} className={syncing ? 'animate-spin' : ''} aria-hidden />
          {syncing ? 'Syncing' : 'Sync now'}
        </button>
      </div>
      <ul className="space-y-1.5">
        {items.map((item) => (
          <li key={item.id} className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-sm dark:bg-white/5">
            <span className="truncate font-semibold text-slate-800 dark:text-slate-100">
              <span className="mr-2 text-[10px] font-extrabold uppercase text-pink-700 dark:text-pink-300">{item.kind}</span>
              {item.label}
            </span>
            <button type="button" onClick={() => onRemove(item.id)} className="rounded-lg p-1 text-slate-400 hover:text-rose-500" aria-label={`Remove queued ${item.label}`}>
              <X size={14} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
};
