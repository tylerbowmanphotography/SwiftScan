import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarPlus, Camera, Download, Receipt as ReceiptIcon, Trash2, X } from 'lucide-react';
import { readReceipt, saveDeadlineReminder, scanFetch } from '../utils/api';
import { validateAndOptimizeImage } from '../utils/imageValidation';
import {
  FREE_RECEIPT_LIMIT,
  MAX_PHOTO_CHARS,
  RECEIPT_STORAGE_KEY,
  REMINDER_LEAD_DAYS,
  RETURN_PRESETS,
  WARRANTY_PRESETS,
  blankDraft,
  daysLeftLabel,
  deadlineItems,
  draftFromSeed,
  filterDeadlines,
  fitReceiptsForStorage,
  formatDeadlineLabel,
  formatDrop,
  icsForDeadline,
  parseReceipts,
  prefillFromReceiptScan,
  receiptsToCsv,
  priceAdjustment,
  priceDropWatch,
  recordedPriceFromScan,
  recordCheckedPrice,
  removeReceipt,
  storePolicyHint,
  suggestReturnPreset,
  upsertReceipt,
  type DeadlineFilter,
  type Receipt,
  type ReceiptDraft,
  type ReceiptSeed,
  type ReturnPresetId,
  type WarrantyPresetId,
} from '../utils/receipts';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  isPro: boolean;
  signedIn: boolean;
  seed: ReceiptSeed | null;
  onSeedUsed: () => void;
  onSignIn: () => void;
  onUpgrade: () => void;
}

interface FormState {
  storeName: string;
  itemTitle: string;
  purchaseDate: string;
  price: string;
  notes: string;
  photo?: string;
  lineItems?: ReceiptDraft['lineItems'];
  returnPreset: ReturnPresetId;
  returnDays: string;
  warrantyPreset: WarrantyPresetId;
  warrantyMonths: string;
  warrantyEndDate: string;
  latestPrice?: number;
  latestPriceAt?: number;
  latestPriceSource?: 'history' | 'check';
  emailReminder?: boolean;
}

const FILTERS: { id: DeadlineFilter; label: string }[] = [
  { id: 'soon', label: 'Expiring Soon' },
  { id: 'returns', label: 'Returns' },
  { id: 'warranties', label: 'Warranties' },
  { id: 'all', label: 'All' },
];

function loadList(): Receipt[] {
  try {
    return parseReceipts(localStorage.getItem(RECEIPT_STORAGE_KEY));
  } catch {
    return [];
  }
}

function persist(list: Receipt[]): { list: Receipt[]; droppedPhotos: boolean } {
  const fitted = fitReceiptsForStorage(list);
  const droppedPhotos = fitted.some((r) => {
    const prev = list.find((x) => x.id === r.id);
    return !!prev?.photo && !r.photo;
  });
  const write = (rows: Receipt[]) => localStorage.setItem(RECEIPT_STORAGE_KEY, JSON.stringify(rows));
  let stored = fitted;
  let dropped = droppedPhotos;
  try {
    write(fitted);
  } catch {
    stored = fitted.map((r) => ({ ...r, photo: undefined }));
    dropped = true;
    try {
      write(stored);
    } catch {
      /* private mode or a full disk: keep the list for this visit */
    }
  }
  try {
    window.dispatchEvent(new CustomEvent('swiftscan:receipts'));
  } catch {
    /* no window in tests */
  }
  return { list: stored, droppedPhotos: dropped };
}

function formFromDraft(d: ReceiptDraft): FormState {
  return {
    storeName: d.storeName,
    itemTitle: d.itemTitle,
    purchaseDate: d.purchaseDate,
    price: d.purchasePrice > 0 ? String(d.purchasePrice) : '',
    notes: d.notes || '',
    photo: d.photo || undefined,
    lineItems: d.lineItems,
    returnPreset: d.returnPreset,
    returnDays: d.returnDays ? String(d.returnDays) : '30',
    warrantyPreset: d.warrantyPreset,
    warrantyMonths: d.warrantyMonths ? String(d.warrantyMonths) : '',
    warrantyEndDate: d.warrantyEndDate || '',
    latestPrice: d.latestPrice || undefined,
    latestPriceAt: d.latestPriceAt || undefined,
    latestPriceSource: d.latestPriceSource || undefined,
    emailReminder: d.emailReminder,
  };
}

function draftFromForm(form: FormState): ReceiptDraft {
  const price = Number(form.price.replace(/[^0-9.]/g, ''));
  return {
    storeName: form.storeName,
    itemTitle: form.itemTitle,
    purchaseDate: form.purchaseDate,
    purchasePrice: Number.isFinite(price) ? price : 0,
    notes: form.notes,
    photo: form.photo,
    lineItems: form.lineItems,
    returnPreset: form.returnPreset,
    returnDays: Number(form.returnDays),
    warrantyPreset: form.warrantyPreset,
    warrantyMonths: form.warrantyMonths ? Number(form.warrantyMonths) : undefined,
    warrantyEndDate: form.warrantyEndDate || undefined,
    latestPrice: form.latestPrice,
    latestPriceAt: form.latestPriceAt,
    latestPriceSource: form.latestPriceSource,
    emailReminder: form.emailReminder,
  };
}

async function compressReceiptPhoto(file: File): Promise<string | undefined> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read that photo.'));
    reader.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not read that photo.'));
    image.src = dataUrl;
  });
  const render = (edge: number, quality: number) => {
    const longest = Math.max(img.width, img.height) || 1;
    const scale = Math.min(1, edge / longest);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', quality);
  };
  let out = render(320, 0.6);
  if (out.length > MAX_PHOTO_CHARS) out = render(200, 0.4);
  return out.length > 32 && out.length <= MAX_PHOTO_CHARS ? out : undefined;
}

function downloadText(filename: string, body: string, type: string) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const inputClass = 'mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-900 dark:border-white/10 dark:bg-white/5 dark:text-white';

export function ReceiptsDrawer({ isOpen, onClose, isPro, signedIn, seed, onSeedUsed, onSignIn, onUpgrade }: Props) {
  const [list, setList] = useState<Receipt[]>(loadList);
  const [filter, setFilter] = useState<DeadlineFilter>('all');
  const [form, setForm] = useState<FormState>(() => formFromDraft(blankDraft()));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [returnTouched, setReturnTouched] = useState(false);
  const photoRef = useRef<HTMLInputElement>(null);
  const scanRef = useRef<HTMLInputElement>(null);
  const deadlines = useMemo(() => filterDeadlines(deadlineItems(list), filter), [list, filter]);
  const counts = useMemo(() => {
    const all = deadlineItems(list);
    return {
      soon: filterDeadlines(all, 'soon').length,
      returns: filterDeadlines(all, 'returns').length,
      warranties: filterDeadlines(all, 'warranties').length,
      all: filterDeadlines(all, 'all').length,
    };
  }, [list]);

  const commit = (next: Receipt[]) => {
    const saved = persist(next);
    setList(saved.list);
    if (saved.droppedPhotos) setNotice('The receipt was saved. An older photo was removed so storage would not fill up.');
  };

  useEffect(() => {
    if (!isOpen || !seed) return;
    setForm(formFromDraft(draftFromSeed(seed)));
    setEditingId(null);
    setShowForm(true);
    setReturnTouched(false);
    setNotice(null);
    onSeedUsed();
  }, [isOpen, seed, onSeedUsed]);

  if (!isOpen) return null;
  const atFreeLimit = !isPro && list.length >= FREE_RECEIPT_LIMIT && !editingId;

  const saveForm = () => {
    const result = upsertReceipt(list, draftFromForm(form), { isPro, id: editingId || undefined });
    if (result.error === 'free_limit') {
      setNotice(`Free keeps ${FREE_RECEIPT_LIMIT} receipts. SwiftScan Pro keeps unlimited receipts and can export a CSV.`);
      onUpgrade();
      return;
    }
    if (result.error === 'storage_limit') {
      setNotice('Receipt storage is full. Delete an older receipt to save this one.');
      return;
    }
    if (result.error === 'invalid') {
      setNotice('Add a store, item, purchase date, and a price above $0. Custom warranty needs months or an end date.');
      return;
    }
    commit(result.receipts);
    setForm(formFromDraft(blankDraft()));
    setEditingId(null);
    setShowForm(false);
    setNotice('Receipt saved on this device.');
  };

  const onStore = (storeName: string) => {
    setForm((f) => {
      if (returnTouched) return { ...f, storeName };
      const preset = suggestReturnPreset(storeName);
      return preset ? { ...f, storeName, returnPreset: preset } : { ...f, storeName };
    });
  };

  const onPhoto = async (file: File | undefined, scan: boolean) => {
    if (!file) return;
    setNotice(null);
    try {
      const thumb = await compressReceiptPhoto(file);
      if (thumb) setForm((f) => ({ ...f, photo: thumb }));
      else setNotice('That photo was too large to keep. The receipt can still be saved without it.');
      if (!scan) return;
      setScanning(true);
      const optimized = await validateAndOptimizeImage(await fileToDataUrl(file));
      const raw = optimized.base64Data.includes(',') ? optimized.base64Data.split(',')[1] : optimized.base64Data;
      const read = await readReceipt(raw, optimized.mimeType);
      if (!read.ok) {
        setNotice(read.error || "Couldn't read that receipt. You can type it in.");
        return;
      }
      const pre = prefillFromReceiptScan(read);
      setForm((f) => ({
        ...f,
        storeName: pre.storeName || f.storeName,
        itemTitle: pre.itemTitle || f.itemTitle,
        purchaseDate: pre.purchaseDate || f.purchaseDate,
        price: pre.purchasePrice ? String(pre.purchasePrice) : f.price,
        lineItems: pre.lineItems || f.lineItems,
        returnPreset: pre.storeName && suggestReturnPreset(pre.storeName) ? suggestReturnPreset(pre.storeName)! : f.returnPreset,
        photo: thumb || f.photo,
      }));
      setShowForm(true);
      const filled = [pre.storeName, pre.purchaseDate, pre.itemTitle, pre.purchasePrice ? 'total' : ''].filter(Boolean).length;
      setNotice(filled ? 'Filled in what was clearly printed. Check it before you save.' : 'Nothing readable was found. Type the receipt in.');
    } catch (err: any) {
      setNotice(err?.message || "Couldn't use that photo.");
    } finally {
      setScanning(false);
    }
  };

  const checkPrice = async (receipt: Receipt) => {
    setCheckingId(receipt.id);
    setNotice(null);
    try {
      const res = await scanFetch({ textQuery: receipt.itemTitle });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.data) {
        setNotice(data?.error || 'That price check did not return a price. Nothing was changed.');
        return;
      }
      const recorded = recordedPriceFromScan(data.data);
      if (!recorded) {
        setNotice('That price check did not return a price. Nothing was changed.');
        return;
      }
      commit(recordCheckedPrice(list, receipt.id, recorded.price, recorded.at || Date.now()));
      setNotice(`Saved a SwiftScan check of ${formatDrop(recorded.price)}. That is an estimate, not a live store price.`);
    } catch {
      setNotice('Could not check the price. Nothing was changed.');
    } finally {
      setCheckingId(null);
    }
  };

  const toggleReminder = async (receipt: Receipt) => {
    const turningOn = !receipt.emailReminder;
    const open = deadlineItems([receipt]).filter((d) => d.daysLeft >= 0);
    if (!turningOn && !signedIn) {
      const next = upsertReceipt(list, { ...receipt, emailReminder: false }, { isPro, id: receipt.id });
      if (!next.error) commit(next.receipts);
      setNotice('Email reminder turned off on this device.');
      return;
    }
    if (turningOn && !signedIn) {
      onSignIn();
      return;
    }
    if (turningOn && !isPro) {
      setNotice('Email reminders are a SwiftScan Pro feature. You can still add the date to your calendar.');
      onUpgrade();
      return;
    }
    if (turningOn && open.length === 0) {
      setNotice('Add a return window or warranty that is still open before turning on a reminder.');
      return;
    }
    const targets = open.length ? open : deadlineItems([receipt]);
    for (const d of targets) {
      const result = await saveDeadlineReminder({
        receiptId: receipt.id,
        kind: d.kind,
        itemTitle: receipt.itemTitle,
        storeName: receipt.storeName,
        deadline: d.dateYmd,
        enabled: turningOn,
      });
      if (!turningOn) continue;
      if (!result.ok) {
        if (result.code === 'PRO_REQUIRED') onUpgrade();
        setNotice(result.error || 'Could not save the reminder. You can still add the date to your calendar.');
        return;
      }
      if (!result.saved) {
        setNotice(result.message || "Email reminders aren't available right now. Add the date to your calendar instead.");
        return;
      }
    }
    // Also watch for a price drop while the price-match or return window is open (re-checked every few days).
    const watch = priceDropWatch(receipt);
    let watching = false;
    if (watch) {
      const drop = await saveDeadlineReminder({
        receiptId: receipt.id,
        kind: 'pricedrop',
        itemTitle: receipt.itemTitle,
        storeName: receipt.storeName,
        deadline: watch.deadlineYmd,
        paidPrice: receipt.purchasePrice,
        enabled: turningOn,
      });
      watching = turningOn && drop.ok && drop.saved;
    }
    const next = upsertReceipt(list, { ...receipt, emailReminder: turningOn }, { isPro: true, id: receipt.id });
    if (!next.error) commit(next.receipts);
    setNotice(turningOn ? `We'll email you ${REMINDER_LEAD_DAYS} days before the deadline${watching ? ', and if the price drops while you can still get money back' : ''}.` : 'Email reminder turned off.');
  };

  const hint = storePolicyHint(form.storeName);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/60 backdrop-blur-sm" onClick={onClose}>
      <aside
        className="flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl dark:border-white/10 dark:bg-ink-950"
        onClick={(e) => e.stopPropagation()}
        aria-label="Receipts and deadlines"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-white/10">
          <div className="flex items-center gap-2.5">
            <ReceiptIcon size={20} className="text-pink-600 dark:text-pink-400" />
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">Receipts & Deadlines</h2>
          </div>
          <button type="button" onClick={onClose} className="rounded-xl p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10" aria-label="Close receipts">
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {notice ? <p className="rounded-2xl bg-pink-50 px-3 py-2 text-xs font-semibold text-pink-800 dark:bg-pink-500/10 dark:text-pink-200">{notice}</p> : null}

          <div className="flex gap-2">
            <button type="button" onClick={() => { setShowForm(true); setEditingId(null); setForm(formFromDraft(blankDraft())); }} className="ss-btn-primary h-11 flex-1 text-sm">
              Add a purchase
            </button>
            <button type="button" onClick={() => scanRef.current?.click()} disabled={scanning} className="ss-btn-secondary h-11 px-3 text-sm">
              <Camera size={16} /> {scanning ? 'Reading…' : 'Scan receipt'}
            </button>
            <input ref={scanRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { void onPhoto(e.target.files?.[0], true); e.target.value = ''; }} />
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">Scan receipt runs only when you tap it. Photos stay on this device.</p>

          {showForm ? (
            <div className="ss-card space-y-3 rounded-3xl p-4">
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Store
                <input value={form.storeName} onChange={(e) => onStore(e.target.value)} className={inputClass} placeholder="Target" />
              </label>
              {hint ? <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">{hint}</p> : null}
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Item
                <input value={form.itemTitle} onChange={(e) => setForm({ ...form, itemTitle: e.target.value })} className={inputClass} placeholder="What you bought" />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Purchase date
                  <input type="date" value={form.purchaseDate} onChange={(e) => setForm({ ...form, purchaseDate: e.target.value })} className={inputClass} />
                </label>
                <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Price you paid
                  <input inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} className={inputClass} placeholder="$0.00" />
                </label>
              </div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Return window
                <select
                  value={form.returnPreset}
                  onChange={(e) => { setReturnTouched(true); setForm({ ...form, returnPreset: e.target.value as ReturnPresetId }); }}
                  className={inputClass}
                >
                  {RETURN_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.days ? `${p.label} (${p.days} days)` : p.label}</option>)}
                </select>
              </label>
              {form.returnPreset === 'custom' ? (
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Custom days
                  <input inputMode="numeric" value={form.returnDays} onChange={(e) => setForm({ ...form, returnDays: e.target.value })} className={inputClass} />
                </label>
              ) : null}
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Warranty
                <select value={form.warrantyPreset} onChange={(e) => setForm({ ...form, warrantyPreset: e.target.value as WarrantyPresetId })} className={inputClass}>
                  {WARRANTY_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
              </label>
              {form.warrantyPreset === 'custom' ? (
                <div className="grid grid-cols-2 gap-3">
                  <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Months
                    <input inputMode="numeric" value={form.warrantyMonths} onChange={(e) => setForm({ ...form, warrantyMonths: e.target.value })} className={inputClass} placeholder="18" />
                  </label>
                  <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Or end date
                    <input type="date" value={form.warrantyEndDate} onChange={(e) => setForm({ ...form, warrantyEndDate: e.target.value })} className={inputClass} />
                  </label>
                </div>
              ) : null}
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Notes
                <textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={inputClass} rows={2} />
              </label>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => photoRef.current?.click()} className="text-xs font-bold text-pink-700 dark:text-pink-300">Add receipt photo</button>
                <input ref={photoRef} type="file" accept="image/*" className="hidden" onChange={(e) => { void onPhoto(e.target.files?.[0], false); e.target.value = ''; }} />
                {form.photo ? <img src={form.photo} alt="Receipt thumbnail" className="h-12 w-12 rounded-lg object-cover" /> : null}
              </div>
              {atFreeLimit ? <p className="text-xs font-semibold text-pink-700 dark:text-pink-300">Free keeps {FREE_RECEIPT_LIMIT} receipts. Pro unlocks unlimited receipts and CSV export.</p> : null}
              <div className="flex gap-2">
                <button type="button" onClick={saveForm} disabled={atFreeLimit} className="ss-btn-primary h-11 flex-1 text-sm disabled:opacity-50">{editingId ? 'Update receipt' : 'Save receipt'}</button>
                <button type="button" onClick={() => { setShowForm(false); setEditingId(null); }} className="ss-btn-secondary h-11 px-3 text-sm">Cancel</button>
              </div>
            </div>
          ) : null}

          <div role="tablist" aria-label="Deadline filters" className="flex gap-1 overflow-x-auto rounded-2xl bg-slate-100 p-1 dark:bg-white/5">
            {FILTERS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={filter === tab.id}
                onClick={() => setFilter(tab.id)}
                className={`whitespace-nowrap rounded-xl px-2.5 py-1.5 text-[11px] font-extrabold ${filter === tab.id ? 'bg-pink-600 text-white' : 'text-slate-600 dark:text-slate-300'}`}
              >
                {tab.label} ({counts[tab.id]})
              </button>
            ))}
          </div>

          <section className="space-y-2" aria-label="Upcoming deadlines">
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">Upcoming deadlines</h3>
            {deadlines.length === 0 ? <p className="text-xs text-slate-500 dark:text-slate-400">No open deadlines in this view.</p> : null}
            {deadlines.map((d) => (
              <div key={d.id} className="flex items-start justify-between gap-2 rounded-2xl border border-slate-200 px-3 py-2 dark:border-white/10">
                <div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">{d.kind === 'return' ? 'Return' : 'Warranty'} · {d.itemTitle}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">{d.storeName} · {formatDeadlineLabel(d.dateYmd)} · {daysLeftLabel(d.daysLeft)}</p>
                </div>
                <button
                  type="button"
                  onClick={() => downloadText(d.kind === 'return' ? 'return-deadline.ics' : 'warranty-deadline.ics', icsForDeadline(d), 'text/calendar')}
                  className="inline-flex shrink-0 items-center gap-1 text-[11px] font-bold text-pink-700 dark:text-pink-300"
                >
                  <CalendarPlus size={12} /> Add to Calendar
                </button>
              </div>
            ))}
          </section>

          <div className="flex items-center justify-between">
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">Saved receipts</h3>
            <button
              type="button"
              onClick={() => {
                if (!isPro) {
                  setNotice('CSV export is a SwiftScan Pro feature.');
                  onUpgrade();
                  return;
                }
                downloadText('swiftscan-receipts.csv', receiptsToCsv(list), 'text/csv');
              }}
              className="inline-flex items-center gap-1 text-[11px] font-bold text-pink-700 dark:text-pink-300"
            >
              <Download size={12} /> CSV
            </button>
          </div>
          {list.length === 0 ? <p className="text-xs text-slate-500 dark:text-slate-400">Save a receipt from a price check, a flip, or add one here.</p> : null}
          {list.map((receipt) => {
            const drop = priceAdjustment(receipt);
            return (
              <article key={receipt.id} className="space-y-2 rounded-2xl border border-slate-200 p-3 dark:border-white/10">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-white">{receipt.itemTitle}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{receipt.storeName} · {formatDrop(receipt.purchasePrice)} · {formatDeadlineLabel(receipt.purchaseDate)}</p>
                  </div>
                  <button type="button" onClick={() => commit(removeReceipt(list, receipt.id))} aria-label={`Delete ${receipt.itemTitle}`} className="text-slate-400 hover:text-rose-600"><Trash2 size={14} /></button>
                </div>
                {receipt.photo ? <img src={receipt.photo} alt="" className="h-16 w-16 rounded-lg object-cover" /> : null}
                {drop.eligible && drop.message ? (
                  <p className="rounded-xl bg-pink-50 px-2 py-1.5 text-xs font-bold text-pink-800 dark:bg-pink-500/10 dark:text-pink-200">
                    {drop.message}
                    <span className="mt-0.5 block font-semibold text-pink-700/80 dark:text-pink-200/80">Compared with a SwiftScan price check, not a live store price. Confirm the adjustment with the store.</span>
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={checkingId === receipt.id} onClick={() => { void checkPrice(receipt); }} className="text-[11px] font-bold text-pink-700 disabled:opacity-50 dark:text-pink-300">
                    {checkingId === receipt.id ? 'Checking…' : 'Check current price'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setForm(formFromDraft(receipt));
                      setEditingId(receipt.id);
                      setShowForm(true);
                      setReturnTouched(true);
                    }}
                    className="text-[11px] font-bold text-slate-600 dark:text-slate-300"
                  >
                    Edit
                  </button>
                  <button type="button" onClick={() => { void toggleReminder(receipt); }} className="text-[11px] font-bold text-slate-600 dark:text-slate-300" aria-pressed={!!receipt.emailReminder}>
                    {receipt.emailReminder ? 'Email reminder on' : 'Email reminder'}
                  </button>
                </div>
              </article>
            );
          })}
          <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            Free keeps {FREE_RECEIPT_LIMIT} receipts. Pro keeps unlimited receipts, exports CSV, and can email a reminder {REMINDER_LEAD_DAYS} days before a return or warranty deadline, plus a heads-up if the price drops while you can still get money back.
          </p>
        </div>
      </aside>
    </div>
  );
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read that photo.'));
    reader.readAsDataURL(file);
  });
}
