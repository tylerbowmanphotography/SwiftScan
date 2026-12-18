import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Card } from '../components/ui';
import { parseMoneyInput } from '../lib/flips';
import { compareInputFromScan, compareInputFromYard, flipCompareRows, type FlipCompareInput, type FlipVerdict } from '../lib/flipCompare';
import { useApp } from '../lib/store';
import { money, radius, type ColorPalette } from '../lib/theme';
import { useTheme } from '../lib/themeContext';

const verdictColor = (verdict: FlipVerdict, colors: ColorPalette) =>
  verdict === 'Buy' ? colors.emerald : verdict === 'Negotiate' ? colors.amber : colors.rose;

export default function FlipCompareScreen() {
  const insets = useSafeAreaInsets();
  const { history, yard } = useApp();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [picked, setPicked] = useState<string[]>([]);
  const [costs, setCosts] = useState<Record<string, string>>({});

  const candidates = useMemo(() => {
    const scans = new Map(history.map((item) => [item.scanResult.productName.trim().toLowerCase(), item.scanResult]));
    return {
      history: history.slice(0, 24).map((item) => compareInputFromScan(`h:${item.id}`, item.scanResult)),
      yard: yard.map((item) => compareInputFromYard({ ...item, id: `y:${item.id}` }, scans.get(item.productName.trim().toLowerCase()) || null)),
    };
  }, [history, yard]);

  const all = [...candidates.history, ...candidates.yard];
  const selected = picked.map((id) => all.find((item) => item.id === id)).filter((item): item is FlipCompareInput => !!item);
  const rows = flipCompareRows(
    selected.map((item) => (item.id in costs ? { ...item, cost: parseMoneyInput(costs[item.id]) } : item)),
  );

  const toggle = (item: FlipCompareInput) => {
    setPicked((current) => {
      if (current.includes(item.id)) return current.filter((id) => id !== item.id);
      if (current.length >= 3) return current;
      return [...current, item.id];
    });
    if (item.cost != null && !(item.id in costs)) setCosts((current) => ({ ...current, [item.id]: String(item.cost) }));
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.ink950 }} contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 28, gap: 14 }}>
      <Text style={styles.note}>
        Pick 2 or 3 items. Estimated net uses eBay&apos;s 13.25% fee plus $0.30 and $0 shipping. A missing price stays blank.
      </Text>
      <Picker title="Recent scans" items={candidates.history} picked={picked} onToggle={toggle} styles={styles} />
      <Picker title="Yard sale haul" items={candidates.yard} picked={picked} onToggle={toggle} styles={styles} />
      {rows.length >= 2 ? (
        selected.map((item) => {
          const row = rows.find((entry) => entry.id === item.id);
          return (
            <Card key={item.id} style={{ gap: 6 }}>
              <Text style={styles.name}>{item.name}</Text>
              <Line label="Retail" value={item.retail == null ? '—' : money(item.retail)} styles={styles} />
              <Line label="Average" value={item.average == null ? '—' : money(item.average)} styles={styles} />
              <Line label="Cheapest store" value={item.cheapest ? `${item.cheapest.retailer} ${money(item.cheapest.price)}` : '—'} styles={styles} />
              <Line label="Est. resale net" value={row?.net == null ? '—' : money(row.net)} styles={styles} />
              <Line label="ROI" value={row?.roi == null ? '—' : `${row.roi.toFixed(1)}%`} styles={styles} />
              {row?.verdict ? (
                <Text style={[styles.verdict, { color: verdictColor(row.verdict, colors) }]}>{row.verdict}</Text>
              ) : (
                <Text style={styles.note}>No verdict yet</Text>
              )}
              <Text style={styles.field}>Buy price</Text>
              <TextInput
                value={costs[item.id] ?? (item.cost != null ? String(item.cost) : '')}
                onChangeText={(text) => setCosts((current) => ({ ...current, [item.id]: text }))}
                keyboardType="decimal-pad"
                placeholder="What you'd pay"
                placeholderTextColor={colors.textFaint}
                style={styles.input}
              />
            </Card>
          );
        })
      ) : (
        <Text style={styles.note}>Select at least 2 items.</Text>
      )}
    </ScrollView>
  );
}

function Picker({
  title,
  items,
  picked,
  onToggle,
  styles,
}: {
  title: string;
  items: FlipCompareInput[];
  picked: string[];
  onToggle: (item: FlipCompareInput) => void;
  styles: ReturnType<typeof makeStyles>;
}) {
  if (!items.length) return null;
  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.field}>{title}</Text>
      <View style={styles.chips}>
        {items.map((item) => {
          const on = picked.includes(item.id);
          return (
            <Pressable key={item.id} onPress={() => onToggle(item)} style={[styles.chip, on && styles.chipOn]}>
              <Text style={[styles.chipText, on && { color: '#fff' }]} numberOfLines={1}>{item.name}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function Line({ label, value, styles }: { label: string; value: string; styles: ReturnType<typeof makeStyles> }) {
  return (
    <View style={styles.line}>
      <Text style={styles.note}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

function makeStyles(colors: ColorPalette) {
  return StyleSheet.create({
    note: { color: colors.textMuted, fontSize: 13, lineHeight: 18 },
    field: { color: colors.textFaint, fontSize: 11, fontWeight: '800', textTransform: 'uppercase' },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { maxWidth: '100%', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7, backgroundColor: colors.ink800 },
    chipOn: { backgroundColor: colors.pink600 },
    chipText: { color: colors.text, fontWeight: '700', fontSize: 13 },
    name: { color: colors.text, fontSize: 16, fontWeight: '800' },
    line: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
    value: { color: colors.text, fontWeight: '800', fontSize: 13, flexShrink: 1, textAlign: 'right' },
    verdict: { fontSize: 16, fontWeight: '900' },
    input: {
      height: 42,
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: colors.line,
      color: colors.text,
      paddingHorizontal: 12,
      fontWeight: '700',
      backgroundColor: colors.ink950,
    },
  });
}
