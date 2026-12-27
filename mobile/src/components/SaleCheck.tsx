import Ionicons from '@expo/vector-icons/Ionicons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import * as api from '../lib/api';
import { prepareForScan } from '../lib/image';
import { checkSale, saleInputFromScan, type SaleVerdict } from '../lib/saleCheck';
import { parseEntries, recordEntry, summarize, type SaleEntry } from '../lib/savings';
import { radius, type ColorPalette } from '../lib/theme';
import { useTheme } from '../lib/themeContext';
import type { ProductScanResult } from '../lib/types';
import { publicPriceUrl } from '../lib/pricePage';
import { Card, SecondaryButton, SectionTitle } from './ui';

const STORE_KEY = 'ss_sale_checks';
const fmt = (n: number) => (n >= 100 ? `$${Math.round(n)}` : `$${n.toFixed(2)}`);

const toNumber = (s: string) => {
  const n = parseFloat(s.replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

function toneMap(colors: ColorPalette): Record<SaleVerdict, { color: string; tint: string }> {
  return {
    GREAT: { color: colors.emerald, tint: 'rgba(16,185,129,0.12)' },
    GOOD: { color: colors.emerald, tint: 'rgba(16,185,129,0.12)' },
    FAIR: { color: colors.amber, tint: 'rgba(245,158,11,0.12)' },
    HIGH: { color: colors.rose, tint: 'rgba(244,63,94,0.12)' },
    INFLATED: { color: colors.rose, tint: 'rgba(244,63,94,0.12)' },
    UNKNOWN: { color: colors.textMuted, tint: 'rgba(148,163,184,0.12)' },
  };
}

/** "Is it a good deal?": type the price you see (and the crossed-out price) to compare with SwiftScan's estimate. */
export function SaleCheck({
  r,
  initialTag = '',
  initialWas = '',
  onWatch,
}: {
  r: ProductScanResult;
  initialTag?: string;
  initialWas?: string;
  /** One-tap email alert at the great-deal price. No extra price check. */
  onWatch?: () => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [tag, setTag] = useState(initialTag);
  const [was, setWas] = useState(initialWas);
  const [readingTag, setReadingTag] = useState(false);
  const [tagNotice, setTagNotice] = useState<string | null>(null);
  const outcome = useMemo(
    () =>
      checkSale({
        tagPrice: toNumber(tag),
        wasPrice: toNumber(was),
        ...saleInputFromScan(r),
      }),
    [tag, was, r],
  );
  const tone = outcome ? toneMap(colors)[outcome.verdict] : null;

  const [entries, setEntries] = useState<SaleEntry[]>([]);
  useEffect(() => {
    AsyncStorage.getItem(STORE_KEY)
      .then((raw) => setEntries(parseEntries(raw)))
      .catch(() => {});
  }, []);
  const typical = r.historicalPriceRange?.averagePrice || r.msrp || r.goodPrice || 0;
  const tagValue = toNumber(tag);
  // Remember the tag price once the shopper stops typing.
  useEffect(() => {
    if (!outcome || outcome.verdict === 'UNKNOWN' || !(tagValue > 0)) return;
    const id = setTimeout(() => {
      setEntries((prev) => {
        const next = recordEntry(prev, { name: r.productName, tag: tagValue, typical, t: Date.now() });
        AsyncStorage.setItem(STORE_KEY, JSON.stringify(next)).catch(() => {});
        return next;
      });
    }, 1500);
    return () => clearTimeout(id);
  }, [tagValue, typical, r.productName, outcome]);
  const tally = useMemo(() => summarize(entries), [entries]);
  const good = outcome && (outcome.verdict === 'GREAT' || outcome.verdict === 'GOOD');

  const scanTag = async () => {
    if (readingTag) return;
    setTagNotice(null);
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Camera access needed', 'Allow camera access in Settings to scan a shelf tag, or type the price in.');
      return;
    }
    const picked = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8 });
    if (picked.canceled || !picked.assets[0]) return;
    setReadingTag(true);
    try {
      const asset = picked.assets[0];
      const img = await prepareForScan(asset.uri, asset.width);
      const res = await api.readTag(img.base64, img.mimeType);
      if (res.tagPrice != null) setTag(String(res.tagPrice));
      if (res.wasPrice != null) setWas(String(res.wasPrice));
      if (!res.ok || (res.tagPrice == null && res.wasPrice == null)) {
        setTagNotice("Couldn't read the tag, type it in");
      }
    } catch {
      setTagNotice("Couldn't read the tag, type it in");
    } finally {
      setReadingTag(false);
    }
  };

  return (
    <Card style={{ gap: 10 }}>
      <SectionTitle>Is it a good deal?</SectionTitle>
      <Text style={styles.hint}>{"Type the price you see, or snap the tag, and we'll tell you."}</Text>
      <SecondaryButton
        title={readingTag ? 'Reading tag…' : 'Scan the tag'}
        onPress={scanTag}
        disabled={readingTag}
        icon={<Ionicons name="camera-outline" size={18} color={colors.textMuted} />}
      />
      {tagNotice ? <Text style={styles.tagNotice}>{tagNotice}</Text> : null}
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={styles.label}>Your price</Text>
          <TextInput value={tag} onChangeText={setTag} keyboardType="decimal-pad" placeholder="$0.00" placeholderTextColor={colors.textFaint} style={styles.input} />
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={styles.label}>{'"Was" price (optional)'}</Text>
          <TextInput value={was} onChangeText={setWas} keyboardType="decimal-pad" placeholder="$0.00" placeholderTextColor={colors.textFaint} style={styles.input} />
        </View>
      </View>
      {outcome && tone ? (
        <View style={[styles.result, { backgroundColor: tone.tint, borderColor: tone.color }]} accessibilityRole="summary">
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Ionicons name={good ? 'checkmark-circle' : outcome.verdict === 'UNKNOWN' ? 'help-circle' : 'warning'} size={18} color={tone.color} />
            <Text style={[styles.headline, { color: tone.color }]}>{outcome.headline}</Text>
          </View>
          <Text style={styles.detail}>{outcome.detail}</Text>
          <Text style={styles.hint}>{"Based on SwiftScan's price estimates, which can be off. Not a claim about the store."}</Text>
          <SecondaryButton
            title="Share this check"
            onPress={() => {
              const text = `I checked ${r.productName} with SwiftScan: "${outcome.headline}" at ${fmt(tagValue)}. ${outcome.detail}`;
              Share.share({ message: `${text} ${publicPriceUrl(r)}` }).catch(() => {});
            }}
            icon={<Ionicons name="share-outline" size={16} color={colors.textMuted} />}
          />
        </View>
      ) : null}
      {onWatch ? (
        <SecondaryButton title="Watch this price" onPress={onWatch} icon={<Ionicons name="notifications-outline" size={18} color={colors.textMuted} />} />
      ) : null}
      {tally.items > 0 ? (
        <Text style={styles.hint}>
          {`Your tally: ${tally.items} price${tally.items === 1 ? '' : 's'} checked${
            tally.below > 0 ? `, ${tally.below} below SwiftScan's typical price (${fmt(tally.spotted)} in total)` : ''
          }. Prices spotted, not money saved.`}
        </Text>
      ) : null}
    </Card>
  );
}

function makeStyles(colors: ColorPalette) {
  return StyleSheet.create({
    hint: { color: colors.textMuted, fontSize: 12, lineHeight: 17 },
    tagNotice: { color: colors.amber, fontSize: 12, fontWeight: '600' },
    label: { color: colors.textMuted, fontSize: 12, fontWeight: '600' },
    input: {
      color: colors.text,
      fontSize: 17,
      fontWeight: '700',
      backgroundColor: colors.ink800,
      borderRadius: radius.sm,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    result: { borderWidth: 1, borderRadius: radius.md, padding: 12, gap: 6 },
    headline: { fontSize: 16, fontWeight: '800' },
    detail: { color: colors.text, fontSize: 14, lineHeight: 20 },
  });
}
