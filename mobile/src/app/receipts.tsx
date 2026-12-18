import Ionicons from '@expo/vector-icons/Ionicons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Image, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Card, PrimaryButton, SecondaryButton } from '../components/ui';
import * as api from '../lib/api';
import { prepareForScan } from '../lib/image';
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
  priceAdjustment,
  priceDropWatch,
  receiptsToCsv,
  recordCheckedPrice,
  recordedPriceFromScan,
  removeReceipt,
  storePolicyHint,
  suggestReturnPreset,
  upsertReceipt,
  type DeadlineFilter,
  type Receipt,
  type ReceiptDraft,
  type ReturnPresetId,
  type WarrantyPresetId,
} from '../lib/receipts';
import { useApp } from '../lib/store';
import { radius, type ColorPalette } from '../lib/theme';
import { useTheme } from '../lib/themeContext';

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
    latestPrice: typeof d.latestPrice === 'number' ? d.latestPrice : undefined,
    latestPriceAt: typeof d.latestPriceAt === 'number' ? d.latestPriceAt : undefined,
    latestPriceSource: d.latestPriceSource === 'history' || d.latestPriceSource === 'check' ? d.latestPriceSource : undefined,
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

async function persist(list: Receipt[]): Promise<{ list: Receipt[]; droppedPhotos: boolean }> {
  const fitted = fitReceiptsForStorage(list);
  const droppedPhotos = fitted.some((r) => {
    const prev = list.find((x) => x.id === r.id);
    return !!prev?.photo && !r.photo;
  });
  try {
    await AsyncStorage.setItem(RECEIPT_STORAGE_KEY, JSON.stringify(fitted));
    return { list: fitted, droppedPhotos };
  } catch {
    const stripped = fitted.map((r) => ({ ...r, photo: undefined }));
    try {
      await AsyncStorage.setItem(RECEIPT_STORAGE_KEY, JSON.stringify(stripped));
    } catch {
      /* keep the list in memory for this visit */
    }
    return { list: stripped, droppedPhotos: true };
  }
}

async function receiptThumbnail(uri: string): Promise<string | undefined> {
  const render = async (edge: number, compress: number) => {
    const ctx = ImageManipulator.manipulate(uri);
    ctx.resize({ width: edge });
    const ref = await ctx.renderAsync();
    const out = await ref.saveAsync({ format: SaveFormat.JPEG, compress, base64: true });
    return out.base64 ? `data:image/jpeg;base64,${out.base64}` : '';
  };
  try {
    let dataUrl = await render(280, 0.5);
    if (dataUrl.length > MAX_PHOTO_CHARS) dataUrl = await render(180, 0.35);
    return dataUrl.length > 32 && dataUrl.length <= MAX_PHOTO_CHARS ? dataUrl : undefined;
  } catch {
    return undefined;
  }
}

export default function ReceiptsScreen() {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { user, usage } = useApp();
  const isPro = !!(user?.isPro || usage?.isPro);
  const params = useLocalSearchParams<{ title?: string; price?: string; latest?: string; latestAt?: string; source?: string; store?: string; date?: string }>();
  const [list, setList] = useState<Receipt[]>([]);
  const [ready, setReady] = useState(false);
  const [filter, setFilter] = useState<DeadlineFilter>('all');
  const [form, setForm] = useState<FormState>(() => formFromDraft(blankDraft()));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [returnTouched, setReturnTouched] = useState(false);
  const seeded = useRef('');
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

  useEffect(() => {
    AsyncStorage.getItem(RECEIPT_STORAGE_KEY)
      .then((raw) => setList(parseReceipts(raw)))
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);

  useEffect(() => {
    const title = typeof params.title === 'string' ? params.title : '';
    const price = typeof params.price === 'string' ? params.price : '';
    const latest = typeof params.latest === 'string' ? params.latest : '';
    const store = typeof params.store === 'string' ? params.store : '';
    const date = typeof params.date === 'string' ? params.date : '';
    if (!title && !price && !latest) return;
    const key = `${params.source || ''}|${title}|${price}|${latest}|${store}|${date}`;
    if (seeded.current === key) return;
    seeded.current = key;
    const draft = draftFromSeed({
      source: params.source === 'flip' ? 'flip' : 'scan',
      itemTitle: title,
      storeName: store || undefined,
      purchaseDate: date || undefined,
      purchasePrice: price ? Number(price) : undefined,
      latestPrice: latest ? Number(latest) : undefined,
      latestPriceAt: typeof params.latestAt === 'string' && params.latestAt ? Number(params.latestAt) : undefined,
    });
    setForm(formFromDraft(draft));
    setEditingId(null);
    setShowForm(true);
    setReturnTouched(false);
  }, [params.title, params.price, params.latest, params.latestAt, params.source, params.store, params.date]);

  const commit = async (next: Receipt[]) => {
    const saved = await persist(next);
    setList(saved.list);
    if (saved.droppedPhotos) setNotice('The receipt was saved. An older photo was removed so storage would not fill up.');
  };

  const atFreeLimit = !isPro && list.length >= FREE_RECEIPT_LIMIT && !editingId;

  const saveForm = () => {
    const result = upsertReceipt(list, draftFromForm(form), { isPro, id: editingId || undefined });
    if (result.error === 'free_limit') {
      setNotice(`Free keeps ${FREE_RECEIPT_LIMIT} receipts. SwiftScan Pro keeps unlimited receipts and can export a CSV.`);
      router.push('/pro');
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
    void commit(result.receipts);
    setForm(formFromDraft(blankDraft()));
    setEditingId(null);
    setShowForm(false);
    setNotice('Receipt saved on this phone.');
  };

  const pick = async (scan: boolean, fromCamera: boolean) => {
    if (scanning) return;
    const perm = fromCamera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Photo access needed', 'Allow photo access to attach or scan a receipt.');
      return;
    }
    const picked = fromCamera
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
    if (picked.canceled || !picked.assets[0]) return;
    const asset = picked.assets[0];
    setNotice(null);
    const thumb = await receiptThumbnail(asset.uri);
    if (thumb) setForm((f) => ({ ...f, photo: thumb }));
    else setNotice('That photo was too large to keep. The receipt can still be saved without it.');
    if (!scan) {
      setShowForm(true);
      return;
    }
    setScanning(true);
    try {
      const img = await prepareForScan(asset.uri, asset.width);
      const read = await api.readReceipt(img.base64, img.mimeType);
      if (!read.ok) {
        setNotice(read.error || "Couldn't read that receipt. You can type it in.");
        return;
      }
      const pre = prefillFromReceiptScan(read);
      const preset = pre.storeName ? suggestReturnPreset(pre.storeName) : null;
      setForm((f) => ({
        ...f,
        storeName: pre.storeName || f.storeName,
        itemTitle: pre.itemTitle || f.itemTitle,
        purchaseDate: pre.purchaseDate || f.purchaseDate,
        price: pre.purchasePrice ? String(pre.purchasePrice) : f.price,
        lineItems: pre.lineItems || f.lineItems,
        returnPreset: preset || f.returnPreset,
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
      const res = await api.scan({ textQuery: receipt.itemTitle });
      if (res.kind === 'limit') {
        setNotice(res.message);
        router.push('/pro');
        return;
      }
      if (res.kind !== 'found') {
        setNotice(res.kind === 'error' ? res.message : 'That price check did not return a price. Nothing was changed.');
        return;
      }
      const recorded = recordedPriceFromScan(res.data);
      if (!recorded) {
        setNotice('That price check did not return a price. Nothing was changed.');
        return;
      }
      await commit(recordCheckedPrice(list, receipt.id, recorded.price, recorded.at || Date.now()));
      setNotice(`Saved a SwiftScan check of ${formatDrop(recorded.price)}. That is an estimate, not a live store price.`);
    } finally {
      setCheckingId(null);
    }
  };

  const shareIcs = (item: Parameters<typeof icsForDeadline>[0]) => {
    const body = icsForDeadline(item);
    if (!body) return;
    Share.share({ title: item.kind === 'return' ? 'return-deadline.ics' : 'warranty-deadline.ics', message: body }).catch(() => {});
  };

  const toggleReminder = async (receipt: Receipt) => {
    const turningOn = !receipt.emailReminder;
    const open = deadlineItems([receipt]).filter((d) => d.daysLeft >= 0);
    if (!turningOn && !user) {
      const next = upsertReceipt(list, { ...receipt, emailReminder: false }, { isPro, id: receipt.id });
      if (!next.error) await commit(next.receipts);
      setNotice('Email reminder turned off on this phone.');
      return;
    }
    if (turningOn && !user) {
      router.push('/account');
      return;
    }
    if (turningOn && !isPro) {
      setNotice('Email reminders are a SwiftScan Pro feature. You can still add the date to your calendar.');
      router.push('/pro');
      return;
    }
    if (turningOn && open.length === 0) {
      setNotice('Add a return window or warranty that is still open before turning on a reminder.');
      return;
    }
    const targets = open.length ? open : deadlineItems([receipt]);
    for (const d of targets) {
      const result = await api.saveDeadlineReminder({
        receiptId: receipt.id,
        kind: d.kind,
        itemTitle: receipt.itemTitle,
        storeName: receipt.storeName,
        deadline: d.dateYmd,
        enabled: turningOn,
      });
      if (!turningOn) continue;
      if (!result.ok) {
        if (result.code === 'PRO_REQUIRED') router.push('/pro');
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
      const drop = await api.saveDeadlineReminder({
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
    if (!next.error) await commit(next.receipts);
    setNotice(turningOn ? `We'll email you ${REMINDER_LEAD_DAYS} days before the deadline${watching ? ', and if the price drops while you can still get money back' : ''}.` : 'Email reminder turned off.');
  };

  const hint = storePolicyHint(form.storeName);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.ink950 }} contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 28, gap: 14 }}>
      {notice ? <Text style={styles.notice}>{notice}</Text> : null}
      <Card style={{ gap: 10 }}>
        <Text style={styles.title}>Keep the receipt. Watch the deadline.</Text>
        <Text style={styles.muted}>Save a purchase from a price check, a flip, or on its own. Scan a receipt only when you tap the button.</Text>
        <PrimaryButton title="Add a purchase" onPress={() => { setShowForm(true); setEditingId(null); setForm(formFromDraft(blankDraft())); setReturnTouched(false); }} />
        <SecondaryButton title={scanning ? 'Reading receipt…' : 'Scan receipt'} onPress={() => { void pick(true, true); }} disabled={scanning} icon={<Ionicons name="camera-outline" size={18} color={colors.text} />} />
        <SecondaryButton title="Scan a saved photo" onPress={() => { void pick(true, false); }} disabled={scanning} icon={<Ionicons name="scan-outline" size={18} color={colors.text} />} />
        <SecondaryButton title="Choose a receipt photo" onPress={() => { void pick(false, false); }} disabled={scanning} icon={<Ionicons name="image-outline" size={18} color={colors.textMuted} />} />
      </Card>

      {showForm ? (
        <Card style={{ gap: 10 }}>
          <Field label="Store" value={form.storeName} onChange={(storeName) => {
            if (returnTouched) setForm({ ...form, storeName });
            else {
              const preset = suggestReturnPreset(storeName);
              setForm(preset ? { ...form, storeName, returnPreset: preset } : { ...form, storeName });
            }
          }} colors={colors} styles={styles} />
          {hint ? <Text style={styles.muted}>{hint}</Text> : null}
          <Field label="Item" value={form.itemTitle} onChange={(itemTitle) => setForm({ ...form, itemTitle })} colors={colors} styles={styles} />
          <Field label="Purchase date (YYYY-MM-DD)" value={form.purchaseDate} onChange={(purchaseDate) => setForm({ ...form, purchaseDate })} colors={colors} styles={styles} />
          <Field label="Price you paid" value={form.price} onChange={(price) => setForm({ ...form, price })} colors={colors} styles={styles} keyboard="decimal-pad" />
          <Text style={styles.label}>Return window</Text>
          <View style={styles.pills}>
            {RETURN_PRESETS.map((p) => (
              <Pressable key={p.id} onPress={() => { setReturnTouched(true); setForm({ ...form, returnPreset: p.id }); }} style={[styles.pill, form.returnPreset === p.id && styles.pillOn]}>
                <Text style={[styles.pillText, form.returnPreset === p.id && styles.pillTextOn]}>{p.days ? `${p.label} ${p.days}d` : 'Custom'}</Text>
              </Pressable>
            ))}
          </View>
          {form.returnPreset === 'custom' ? <Field label="Custom days" value={form.returnDays} onChange={(returnDays) => setForm({ ...form, returnDays })} colors={colors} styles={styles} keyboard="number-pad" /> : null}
          <Text style={styles.label}>Warranty</Text>
          <View style={styles.pills}>
            {WARRANTY_PRESETS.map((p) => (
              <Pressable key={p.id} onPress={() => setForm({ ...form, warrantyPreset: p.id })} style={[styles.pill, form.warrantyPreset === p.id && styles.pillOn]}>
                <Text style={[styles.pillText, form.warrantyPreset === p.id && styles.pillTextOn]}>{p.label}</Text>
              </Pressable>
            ))}
          </View>
          {form.warrantyPreset === 'custom' ? (
            <>
              <Field label="Custom months" value={form.warrantyMonths} onChange={(warrantyMonths) => setForm({ ...form, warrantyMonths })} colors={colors} styles={styles} keyboard="number-pad" />
              <Field label="Or end date (YYYY-MM-DD)" value={form.warrantyEndDate} onChange={(warrantyEndDate) => setForm({ ...form, warrantyEndDate })} colors={colors} styles={styles} />
            </>
          ) : null}
          <Field label="Notes" value={form.notes} onChange={(notes) => setForm({ ...form, notes })} colors={colors} styles={styles} />
          {form.photo ? <Image source={{ uri: form.photo }} style={styles.thumb} /> : null}
          {atFreeLimit ? <Text style={styles.notice}>Free keeps {FREE_RECEIPT_LIMIT} receipts. Pro unlocks unlimited receipts and CSV export.</Text> : null}
          <PrimaryButton title={editingId ? 'Update receipt' : 'Save receipt'} onPress={saveForm} disabled={atFreeLimit} />
          <SecondaryButton title="Cancel" onPress={() => { setShowForm(false); setEditingId(null); }} />
        </Card>
      ) : null}

      <View style={styles.pills}>
        {FILTERS.map((tab) => (
          <Pressable key={tab.id} onPress={() => setFilter(tab.id)} style={[styles.pill, filter === tab.id && styles.pillOn]} accessibilityRole="tab" accessibilityState={{ selected: filter === tab.id }}>
            <Text style={[styles.pillText, filter === tab.id && styles.pillTextOn]}>{`${tab.label} (${counts[tab.id]})`}</Text>
          </Pressable>
        ))}
      </View>

      <Text style={styles.section}>Upcoming deadlines</Text>
      {deadlines.length === 0 ? <Text style={styles.muted}>{ready ? 'No open deadlines in this view.' : 'Loading receipts…'}</Text> : null}
      {deadlines.map((d) => (
        <Card key={d.id} style={{ gap: 6 }}>
          <Text style={styles.item}>{`${d.kind === 'return' ? 'Return' : 'Warranty'} · ${d.itemTitle}`}</Text>
          <Text style={styles.muted}>{`${d.storeName} · ${formatDeadlineLabel(d.dateYmd)} · ${daysLeftLabel(d.daysLeft)}`}</Text>
          <Pressable onPress={() => shareIcs(d)} accessibilityRole="button">
            <Text style={styles.link}>Add to Calendar</Text>
          </Pressable>
        </Card>
      ))}

      <View style={styles.row}>
        <Text style={styles.section}>Saved receipts</Text>
        <Pressable
          onPress={() => {
            if (!isPro) {
              setNotice('CSV export is a SwiftScan Pro feature.');
              router.push('/pro');
              return;
            }
            Share.share({ title: 'swiftscan-receipts.csv', message: receiptsToCsv(list) }).catch(() => {});
          }}
          accessibilityRole="button"
        >
          <Text style={styles.link}>CSV</Text>
        </Pressable>
      </View>
      {list.length === 0 && ready ? <Text style={styles.muted}>Save a receipt from a price check, a flip, or add one here.</Text> : null}
      {list.map((receipt) => {
        const drop = priceAdjustment(receipt);
        return (
          <Card key={receipt.id} style={{ gap: 8 }}>
            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text style={styles.item}>{receipt.itemTitle}</Text>
                <Text style={styles.muted}>{`${receipt.storeName} · ${formatDrop(receipt.purchasePrice)} · ${formatDeadlineLabel(receipt.purchaseDate)}`}</Text>
              </View>
              <Pressable onPress={() => { void commit(removeReceipt(list, receipt.id)); }} accessibilityLabel={`Delete ${receipt.itemTitle}`}>
                <Ionicons name="trash-outline" size={18} color={colors.textMuted} />
              </Pressable>
            </View>
            {receipt.photo ? <Image source={{ uri: receipt.photo }} style={styles.thumb} /> : null}
            {drop.eligible && drop.message ? (
              <Text style={styles.drop}>
                {drop.message}
                <Text style={styles.dropNote}>{'\nCompared with a SwiftScan price check, not a live store price. Confirm the adjustment with the store.'}</Text>
              </Text>
            ) : null}
            <View style={styles.pills}>
              <Pressable onPress={() => { void checkPrice(receipt); }} disabled={checkingId === receipt.id}>
                <Text style={styles.link}>{checkingId === receipt.id ? 'Checking…' : 'Check current price'}</Text>
              </Pressable>
              <Pressable onPress={() => { setForm(formFromDraft(receipt)); setEditingId(receipt.id); setShowForm(true); setReturnTouched(true); }}>
                <Text style={styles.link}>Edit</Text>
              </Pressable>
              <Pressable onPress={() => { void toggleReminder(receipt); }} accessibilityState={{ selected: !!receipt.emailReminder }}>
                <Text style={styles.link}>{receipt.emailReminder ? 'Email reminder on' : 'Email reminder'}</Text>
              </Pressable>
            </View>
          </Card>
        );
      })}
      <Text style={styles.muted}>
        {`Free keeps ${FREE_RECEIPT_LIMIT} receipts. Pro keeps unlimited receipts, exports CSV, and can email a reminder ${REMINDER_LEAD_DAYS} days before a return or warranty deadline, plus a heads-up if the price drops while you can still get money back.`}
      </Text>
    </ScrollView>
  );
}

function Field({
  label,
  value,
  onChange,
  colors,
  styles,
  keyboard,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  colors: ColorPalette;
  styles: ReturnType<typeof makeStyles>;
  keyboard?: 'decimal-pad' | 'number-pad';
}) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={styles.label}>{label}</Text>
      <TextInput value={value} onChangeText={onChange} keyboardType={keyboard} placeholderTextColor={colors.textFaint} style={styles.input} />
    </View>
  );
}

function makeStyles(colors: ColorPalette) {
  return StyleSheet.create({
    title: { color: colors.text, fontSize: 18, fontWeight: '800' },
    section: { color: colors.text, fontSize: 16, fontWeight: '800' },
    item: { color: colors.text, fontSize: 15, fontWeight: '700' },
    muted: { color: colors.textMuted, fontSize: 12, lineHeight: 17 },
    label: { color: colors.textMuted, fontSize: 12, fontWeight: '600' },
    notice: { color: colors.pink600, fontSize: 13, fontWeight: '700', lineHeight: 18 },
    link: { color: colors.pink600, fontSize: 13, fontWeight: '800' },
    drop: { color: colors.pink700, backgroundColor: colors.ink800, borderRadius: radius.sm, padding: 8, fontSize: 13, fontWeight: '800' },
    dropNote: { color: colors.textMuted, fontWeight: '600', fontSize: 11 },
    input: { color: colors.text, fontSize: 16, fontWeight: '700', backgroundColor: colors.ink800, borderRadius: radius.sm, paddingHorizontal: 12, paddingVertical: 10 },
    pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    pill: { borderRadius: radius.sm, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 10, paddingVertical: 7 },
    pillOn: { backgroundColor: colors.pink600, borderColor: colors.pink600 },
    pillText: { color: colors.text, fontSize: 12, fontWeight: '700' },
    pillTextOn: { color: '#fff' },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
    thumb: { width: 72, height: 72, borderRadius: radius.sm },
  });
}
