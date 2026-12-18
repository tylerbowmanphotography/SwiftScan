import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Card, PrimaryButton, SecondaryButton } from '../components/ui';
import {
  addFlip,
  formatDateInput,
  formatFlipsCsv,
  FREE_ACTIVE_FLIP_LIMIT,
  markFlipSold,
  optionalMoney,
  parseDateInput,
  parseMoneyInput,
  removeFlip,
  summarizeFlips,
  type Flip,
} from '../lib/flips';
import { FLIP_PLATFORMS } from '../lib/reseller';
import { useApp } from '../lib/store';
import { money, radius, type ColorPalette } from '../lib/theme';
import { useTheme } from '../lib/themeContext';

export default function FlipsScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ name?: string; brand?: string; upc?: string; resale?: string; cost?: string; source?: string }>();
  const { flips, setFlips, usage, user } = useApp();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const isPro = !!(user?.isPro || usage?.isPro);
  const summary = summarizeFlips(flips);
  const [filter, setFilter] = useState<'active' | 'sold'>('active');
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [upc, setUpc] = useState('');
  const [expected, setExpected] = useState<number | undefined>();
  const [buy, setBuy] = useState('');
  const [source, setSource] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState('');
  const [selling, setSelling] = useState<Flip | null>(null);
  const [saleDate, setSaleDate] = useState('');
  const seeded = useRef(false);

  useEffect(() => {
    if (seeded.current || !params.name) return;
    seeded.current = true;
    setFormOpen(true);
    setName(String(params.name));
    setBrand(params.brand ? String(params.brand) : '');
    setUpc(params.upc ? String(params.upc) : '');
    setSource(params.source ? String(params.source) : '');
    const resale = params.resale ? Number(params.resale) : NaN;
    const cost = params.cost ? Number(params.cost) : NaN;
    setExpected(Number.isFinite(resale) && resale > 0 ? resale : undefined);
    setBuy(Number.isFinite(cost) && cost > 0 ? String(cost) : '');
    setDate(formatDateInput(Date.now()));
  }, [params.name, params.brand, params.upc, params.resale, params.cost, params.source]);

  const visible = flips.filter((flip) => flip.status === filter);

  const save = () => {
    const buyPrice = parseMoneyInput(buy);
    if (!name.trim() || buyPrice == null) {
      Alert.alert('Need a price', 'Enter the item and what you paid.');
      return;
    }
    const result = addFlip(flips, { productName: name, brand, upc, buyPrice, source, note, boughtAt: parseDateInput(date), expectedSale: expected }, isPro);
    if (!result.ok) {
      Alert.alert(
        'Flip limit',
        `The free plan keeps ${FREE_ACTIVE_FLIP_LIMIT} active flips. Pro unlocks unlimited flips and the CSV.`,
        [{ text: 'Not now', style: 'cancel' }, { text: 'Go Pro', onPress: () => router.push('/pro') }],
      );
      return;
    }
    setFlips(result.flips);
    setFormOpen(false);
    setBuy('');
    setNote('');
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.ink950 }} contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 28, gap: 12 }}>
      <View style={styles.metrics}>
        <Metric label="This month" value={money(summary.monthNet)} colors={colors} />
        <Metric label="Overall ROI" value={summary.overallRoi == null ? '—' : `${summary.overallRoi.toFixed(1)}%`} colors={colors} />
        <Metric label="Sold" value={String(summary.soldCount)} colors={colors} />
        <Metric label="Unsold inventory" value={money(summary.activeValue)} colors={colors} />
      </View>
      <Text style={styles.note}>
        Unsold inventory is what you paid for flips you still have.
        {isPro ? '' : ` Free plan: ${summary.activeCount} of ${FREE_ACTIVE_FLIP_LIMIT} active flips.`}
      </Text>
      <View style={styles.filters}>
        {(['active', 'sold'] as const).map((tab) => (
          <Pressable key={tab} onPress={() => setFilter(tab)} style={[styles.filter, filter === tab && styles.filterOn]}>
            <Text style={[styles.filterText, filter === tab && { color: '#fff' }]}>{tab === 'active' ? 'Active' : 'Sold'}</Text>
          </Pressable>
        ))}
      </View>

      {formOpen ? (
        <Card style={{ gap: 8 }}>
          <Text style={styles.field}>Item</Text>
          <TextInput value={name} onChangeText={setName} style={styles.input} />
          <Text style={styles.field}>Buy price</Text>
          <TextInput value={buy} onChangeText={setBuy} keyboardType="decimal-pad" style={styles.input} />
          <Text style={styles.field}>Source / store</Text>
          <TextInput value={source} onChangeText={setSource} style={styles.input} />
          <Text style={styles.field}>Note</Text>
          <TextInput value={note} onChangeText={setNote} style={styles.input} />
          <Text style={styles.field}>Date (YYYY-MM-DD)</Text>
          <TextInput value={date} onChangeText={setDate} autoCapitalize="none" style={styles.input} />
          <PrimaryButton title="Save as bought" onPress={save} />
          <SecondaryButton title="Cancel" onPress={() => setFormOpen(false)} />
        </Card>
      ) : (
        <SecondaryButton title="Log a flip" onPress={() => { setFormOpen(true); setName(''); setBrand(''); setUpc(''); setExpected(undefined); setDate(formatDateInput(Date.now())); }} icon={<Ionicons name="add" size={18} color={colors.text} />} />
      )}

      {visible.length === 0 ? (
        <Text style={styles.note}>{filter === 'active' ? 'No active flips yet.' : 'Nothing sold yet.'}</Text>
      ) : (
        visible.map((flip) => (
          <Card key={flip.id} style={{ gap: 6 }}>
            <View style={styles.row}>
              <Text style={styles.itemTitle}>{flip.productName}</Text>
              <Pressable onPress={() => setFlips(removeFlip(flips, flip.id))} hitSlop={8} accessibilityLabel={`Remove ${flip.productName}`}>
                <Ionicons name="trash-outline" size={18} color={colors.textFaint} />
              </Pressable>
            </View>
            <Text style={styles.paid}>Paid {money(flip.buyPrice)}</Text>
            <Text style={styles.note}>{[flip.source, formatDateInput(flip.boughtAt)].filter(Boolean).join(' · ')}</Text>
            {flip.note ? <Text style={styles.note}>{flip.note}</Text> : null}
            <Pressable
              onPress={() => router.push({
                pathname: '/receipts',
                params: {
                  source: 'flip',
                  title: flip.productName,
                  price: String(flip.buyPrice),
                  date: formatDateInput(flip.boughtAt),
                  ...(flip.source ? { store: flip.source } : {}),
                },
              })}
              accessibilityRole="button"
              accessibilityLabel={`Save ${flip.productName} as a receipt`}
            >
              <Text style={styles.paid}>Save receipt</Text>
            </Pressable>
            {flip.status === 'sold' ? (
              <Text style={styles.note}>
                Sold {flip.salePrice ? money(flip.salePrice) : '—'}
                {flip.marketplace ? ` on ${flip.marketplace}` : ''}
              </Text>
            ) : (
              <SecondaryButton title="Mark sold" onPress={() => { setSaleDate(formatDateInput(Date.now())); setSelling(flip); }} />
            )}
          </Card>
        ))
      )}

      {selling ? (
        <SellForm
          initialDate={saleDate}
          onCancel={() => setSelling(null)}
          onSave={(sold) => {
            setFlips(markFlipSold(flips, selling.id, sold));
            setSelling(null);
            setFilter('sold');
          }}
        />
      ) : null}

      <SecondaryButton title="Compare scans" onPress={() => router.push('/flip-compare')} icon={<Ionicons name="git-compare-outline" size={18} color={colors.text} />} />
      {isPro ? (
        <PrimaryButton
          title="Tax-ready CSV"
          onPress={() => Share.share({ title: 'swiftscan-flips.csv', message: formatFlipsCsv(flips) }).catch(() => {})}
          icon={<Ionicons name="share-outline" size={18} color="#fff" />}
        />
      ) : (
        <Card style={{ gap: 8 }}>
          <Text style={styles.note}>Pro unlocks unlimited flips and a tax-ready CSV.</Text>
          <SecondaryButton title="Go Pro" onPress={() => router.push('/pro')} />
        </Card>
      )}
    </ScrollView>
  );
}

function Metric({ label, value, colors }: { label: string; value: string; colors: ColorPalette }) {
  return (
    <View style={{ flexBasis: '47%', flexGrow: 1, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: 10, backgroundColor: colors.ink900 }}>
      <Text style={{ color: colors.textFaint, fontSize: 10, fontWeight: '800', textTransform: 'uppercase' }}>{label}</Text>
      <Text style={{ color: colors.text, fontSize: 18, fontWeight: '900', marginTop: 2 }}>{value}</Text>
    </View>
  );
}

function SellForm({ initialDate, onSave, onCancel }: { initialDate: string; onSave: (sold: { salePrice: number; marketplace?: string; fees?: number; shipping?: number; soldAt?: number }) => void; onCancel: () => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [sale, setSale] = useState('');
  const [market, setMarket] = useState('eBay');
  const [fees, setFees] = useState('');
  const [shipping, setShipping] = useState('');
  const [date, setDate] = useState(initialDate);
  return (
    <Card style={{ gap: 8 }}>
      <Text style={styles.itemTitle}>Mark sold</Text>
      <TextInput value={sale} onChangeText={setSale} keyboardType="decimal-pad" placeholder="Sale price" placeholderTextColor={colors.textFaint} style={styles.input} />
      <View style={styles.filters}>
        {FLIP_PLATFORMS.filter((item) => item.id !== 'custom').map((item) => (
          <Pressable key={item.id} onPress={() => setMarket(item.label)} style={[styles.filter, market === item.label && styles.filterOn]}>
            <Text style={[styles.filterText, market === item.label && { color: '#fff' }]}>{item.label}</Text>
          </Pressable>
        ))}
      </View>
      <TextInput value={fees} onChangeText={setFees} keyboardType="decimal-pad" placeholder="Fees" placeholderTextColor={colors.textFaint} style={styles.input} />
      <TextInput value={shipping} onChangeText={setShipping} keyboardType="decimal-pad" placeholder="Shipping" placeholderTextColor={colors.textFaint} style={styles.input} />
      <TextInput value={date} onChangeText={setDate} autoCapitalize="none" placeholder="YYYY-MM-DD" placeholderTextColor={colors.textFaint} style={styles.input} />
      <PrimaryButton
        title="Save sale"
        onPress={() => {
          const salePrice = parseMoneyInput(sale);
          if (salePrice == null) {
            Alert.alert('Need a sale price', 'Enter what it sold for.');
            return;
          }
          onSave({ salePrice, marketplace: market, fees: optionalMoney(fees), shipping: optionalMoney(shipping), soldAt: parseDateInput(date) });
        }}
      />
      <SecondaryButton title="Cancel" onPress={onCancel} />
    </Card>
  );
}

function makeStyles(colors: ColorPalette) {
  return StyleSheet.create({
    metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    note: { color: colors.textMuted, fontSize: 13, lineHeight: 18 },
    filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    filter: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7, backgroundColor: colors.ink800 },
    filterOn: { backgroundColor: colors.pink600 },
    filterText: { color: colors.text, fontWeight: '800', fontSize: 13 },
    field: { color: colors.textFaint, fontSize: 11, fontWeight: '800', textTransform: 'uppercase' },
    input: {
      height: 44,
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.ink900,
      color: colors.text,
      paddingHorizontal: 12,
      fontWeight: '700',
    },
    row: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, alignItems: 'center' },
    itemTitle: { color: colors.text, fontSize: 16, fontWeight: '800', flex: 1 },
    paid: { color: colors.pink600, fontSize: 14, fontWeight: '800' },
  });
}
