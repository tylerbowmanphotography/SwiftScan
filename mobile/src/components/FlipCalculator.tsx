import Ionicons from '@expo/vector-icons/Ionicons';
import * as WebBrowser from 'expo-web-browser';
import { useMemo, useRef, useState } from 'react';
import { router } from 'expo-router';
import { Pressable, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  FLIP_PLATFORMS,
  buildResellerListing,
  defaultResaleFromPrices,
  ebaySoldUrl,
  mercariSearchUrl,
  poshmarkSearchUrl,
  ROI_TARGET_CHIPS,
  ROI_TARGET_MAX,
  ROI_TARGET_MIN,
  clampTargetRoi,
  quoteFlip,
  readCost,
  readFeePct,
  readResale,
  type FlipDraft,
  type FlipPlatform,
} from '../lib/reseller';
import { type ColorPalette } from '../lib/theme';
import { useTheme } from '../lib/themeContext';

interface Props {
  productName: string;
  brand?: string;
  specs?: { label: string; value: string }[];
  goodPrice?: number | null;
  msrp?: number | null;
  greatDealPrice?: number | null;
  initial?: Partial<FlipDraft>;
  onChange?: (draft: FlipDraft) => void;
  campaignId?: string | null;
  /** Drop the outer card when this sits inside another card. */
  embedded?: boolean;
}

function moneyField(n: number | null | undefined): string {
  return n == null ? '' : String(n);
}

const verdictLabel: Record<string, string> = { buy: 'Buy', negotiate: 'Negotiate', pass: 'Pass' };

export function FlipCalculator({
  productName,
  brand,
  specs,
  goodPrice,
  msrp,
  greatDealPrice,
  initial,
  onChange,
  campaignId,
  embedded,
}: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const seededResale = initial?.resalePrice ?? defaultResaleFromPrices(goodPrice, msrp, greatDealPrice);
  const [buy, setBuy] = useState(moneyField(initial?.buyCost));
  const [resale, setResale] = useState(moneyField(seededResale));
  const [shipping, setShipping] = useState(moneyField(initial?.shipping));
  const [platform, setPlatform] = useState<FlipPlatform>(initial?.platform || 'ebay');
  const [customPct, setCustomPct] = useState(initial?.customFeePct != null ? String(initial.customFeePct) : '');
  const [targetRoi, setTargetRoi] = useState(50);
  const sliderWidth = useRef(1);

  const quote = quoteFlip({
    buyCost: readCost(buy),
    resale: readResale(resale),
    shipping: readCost(shipping),
    platform,
    customFeePct: readFeePct(customPct),
    targetRoiPct: targetRoi,
  });
  const preset = FLIP_PLATFORMS.find((p) => p.id === platform)!;
  const feeHint =
    platform === 'custom'
      ? `Custom fee ${quote.feePct}%`
      : preset.flatFee > 0
        ? `${preset.feePct}% + $${preset.flatFee.toFixed(2)}`
        : `${preset.feePct}%`;

  const push = (next: { buy: string; resale: string; shipping: string; platform: FlipPlatform; customPct: string }) => {
    onChange?.({
      buyCost: readCost(next.buy),
      resalePrice: readResale(next.resale),
      platform: next.platform,
      shipping: readCost(next.shipping),
      customFeePct: next.platform === 'custom' ? readFeePct(next.customPct) : null,
    });
  };

  const open = (url: string) => {
    WebBrowser.openBrowserAsync(url).catch(() => {});
  };

  const copyListing = () => {
    const text = buildResellerListing({ productName, brand, specs, goodPrice, msrp, greatDealPrice });
    Share.share({ message: text }).catch(() => {});
  };

  const verdictColor = quote.verdict === 'buy' ? colors.emerald : quote.verdict === 'negotiate' ? colors.amber : colors.rose;

  return (
    <View style={embedded ? { gap: 12 } : styles.card}>
      <View style={styles.rowBetween}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.title}>Flip calculator</Text>
          <Text style={styles.hint}>Fees and profit from the price you already have. No extra lookup.</Text>
        </View>
        {quote.verdict ? (
          <View style={[styles.badge, { backgroundColor: verdictColor }]}>
            <Text style={styles.badgeText}>{verdictLabel[quote.verdict]}</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.grid}>
        <Field label="Buy cost" value={buy} placeholder="0.00" placeholderColor={colors.textFaint} accessibilityLabel={`Buy cost for ${productName}`} onChange={(v) => { setBuy(v); push({ buy: v, resale, shipping, platform, customPct }); }} styles={styles} />
        <Field label="Est. resale" value={resale} placeholder="From scan" placeholderColor={colors.textFaint} accessibilityLabel={`Estimated resale for ${productName}`} onChange={(v) => { setResale(v); push({ buy, resale: v, shipping, platform, customPct }); }} styles={styles} />
        <Field label="Est. shipping" value={shipping} placeholder="0" placeholderColor={colors.textFaint} accessibilityLabel={`Estimated shipping for ${productName}`} onChange={(v) => { setShipping(v); push({ buy, resale, shipping: v, platform, customPct }); }} styles={styles} />
      </View>

      <Text style={styles.label}>Selling platform</Text>
      <View style={styles.pills}>
        {FLIP_PLATFORMS.map((p) => {
          const on = p.id === platform;
          return (
            <Pressable
              key={p.id}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              onPress={() => {
                setPlatform(p.id);
                push({ buy, resale, shipping, platform: p.id, customPct });
              }}
              style={[styles.pill, on && styles.pillOn]}
            >
              <Text style={[styles.pillText, on && styles.pillTextOn]}>{p.shortLabel}</Text>
            </Pressable>
          );
        })}
      </View>

      {platform === 'custom' ? (
        <Field label="Custom fee %" value={customPct} placeholder="0" placeholderColor={colors.textFaint} accessibilityLabel={`Custom fee percent for ${productName}`} onChange={(v) => { setCustomPct(v); push({ buy, resale, shipping, platform, customPct: v }); }} styles={styles} />
      ) : null}

      <Text style={styles.hint}>{preset.hint || `${feeHint} of the resale price, then shipping.`}</Text>

      <View style={styles.rowBetween}>
        <Text style={styles.label}>Target return</Text>
        <Text style={styles.statEm}>{targetRoi}%</Text>
      </View>
      <View style={styles.pills}>
        {ROI_TARGET_CHIPS.map((chip) => (
          <Pressable key={chip} onPress={() => setTargetRoi(chip)} style={[styles.pill, targetRoi === chip && styles.pillOn]} accessibilityRole="button">
            <Text style={[styles.pillText, targetRoi === chip && styles.pillTextOn]}>{chip}%</Text>
          </Pressable>
        ))}
      </View>
      <View
        accessibilityRole="adjustable"
        accessibilityLabel={`Target return for ${productName}`}
        accessibilityValue={{ min: ROI_TARGET_MIN, max: ROI_TARGET_MAX, now: targetRoi }}
        onLayout={(e) => { sliderWidth.current = e.nativeEvent.layout.width; }}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={(e) => {
          const pct = Math.max(0, Math.min(1, e.nativeEvent.locationX / Math.max(sliderWidth.current, 1)));
          setTargetRoi(clampTargetRoi(ROI_TARGET_MIN + pct * (ROI_TARGET_MAX - ROI_TARGET_MIN)));
        }}
        onResponderMove={(e) => {
          const pct = Math.max(0, Math.min(1, e.nativeEvent.locationX / Math.max(sliderWidth.current, 1)));
          setTargetRoi(clampTargetRoi(ROI_TARGET_MIN + pct * (ROI_TARGET_MAX - ROI_TARGET_MIN)));
        }}
        style={styles.slider}
      >
        <View style={styles.sliderTrack} />
        <View style={[styles.knob, { left: `${((targetRoi - ROI_TARGET_MIN) / (ROI_TARGET_MAX - ROI_TARGET_MIN)) * 100}%` }]} />
      </View>

      <View style={styles.stats}>
        <Stat label="Platform fees" value={quote.fees == null ? '—' : `$${quote.fees.toFixed(2)}`} styles={styles} />
        <Stat label="Est. net profit" value={quote.netProfit == null ? '—' : `$${quote.netProfit.toFixed(2)}`} emphasize styles={styles} />
        <Stat label="ROI" value={quote.roiPct == null ? '—' : `${quote.roiPct}%`} styles={styles} />
        <View style={styles.offer}>
          <Stat label="Max offer" value={quote.maxBuy == null ? '—' : `$${quote.maxBuy.toFixed(2)}`} emphasize styles={styles} />
        </View>
      </View>
      <Text style={styles.hint}>{`Buy means about 50% ROI or better after fees. Max offer is the most to pay and still hit the ${targetRoi}% return you picked.`}</Text>

      <View style={styles.pills}>
        <Pressable onPress={() => open(ebaySoldUrl(productName, campaignId))} style={styles.linkBtn} accessibilityRole="link">
          <Text style={styles.linkText}>eBay sold</Text>
        </Pressable>
        <Pressable onPress={() => open(mercariSearchUrl(productName))} style={styles.linkBtn} accessibilityRole="link">
          <Text style={styles.linkText}>Mercari</Text>
        </Pressable>
        <Pressable onPress={() => open(poshmarkSearchUrl(productName))} style={styles.linkBtn} accessibilityRole="link">
          <Text style={styles.linkText}>Poshmark</Text>
        </Pressable>
        <Pressable
          onPress={() => {
            const paid = readCost(buy);
            router.push({
              pathname: '/receipts',
              params: {
                source: 'flip',
                title: productName,
                ...(paid && paid > 0 ? { price: String(paid) } : {}),
              },
            });
          }}
          style={styles.linkBtn}
          accessibilityRole="button"
          accessibilityLabel={`Save ${productName} as a receipt`}
        >
          <Ionicons name="receipt-outline" size={14} color={colors.pink600} />
          <Text style={styles.linkText}>Save receipt</Text>
        </Pressable>
        <Pressable onPress={copyListing} style={styles.linkBtn} accessibilityRole="button" accessibilityLabel="Copy reseller listing">
          <Ionicons name="copy-outline" size={14} color={colors.pink600} />
          <Text style={styles.linkText}>Copy listing</Text>
        </Pressable>
      </View>
    </View>
  );
}

function Field({
  label,
  value,
  placeholder,
  placeholderColor,
  accessibilityLabel,
  onChange,
  styles,
}: {
  label: string;
  value: string;
  placeholder: string;
  placeholderColor: string;
  accessibilityLabel: string;
  onChange: (v: string) => void;
  styles: ReturnType<typeof makeStyles>;
}) {
  return (
    <View style={{ flex: 1, gap: 4, minWidth: '46%' }}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        value={value}
        placeholder={placeholder}
        placeholderTextColor={placeholderColor}
        keyboardType="decimal-pad"
        accessibilityLabel={accessibilityLabel}
        onChangeText={onChange}
        style={styles.input}
      />
    </View>
  );
}

function Stat({
  label,
  value,
  emphasize,
  styles,
}: {
  label: string;
  value: string;
  emphasize?: boolean;
  styles: ReturnType<typeof makeStyles>;
}) {
  return (
    <View style={{ width: '48%', gap: 2 }}>
      <Text style={styles.label}>{label}</Text>
      <Text style={emphasize ? styles.statEm : styles.stat}>{value}</Text>
    </View>
  );
}

function makeStyles(colors: ColorPalette) {
  return StyleSheet.create({
    card: {
      backgroundColor: colors.ink900,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: colors.line,
      padding: 16,
      gap: 12,
    },
    rowBetween: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
    title: { color: colors.text, fontSize: 17, fontWeight: '800' },
    hint: { color: colors.textMuted, fontSize: 12, lineHeight: 17 },
    label: { color: colors.textFaint, fontSize: 11, fontWeight: '700', textTransform: 'uppercase' },
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    input: {
      height: 40,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.ink950,
      color: colors.text,
      paddingHorizontal: 12,
      fontSize: 15,
      fontWeight: '700',
    },
    pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    pill: { borderRadius: 999, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 10, paddingVertical: 6 },
    pillOn: { backgroundColor: colors.pink600, borderColor: colors.pink600 },
    pillText: { color: colors.text, fontSize: 12, fontWeight: '700' },
    pillTextOn: { color: '#fff' },
    badge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
    badgeText: { color: '#fff', fontSize: 11, fontWeight: '800', textTransform: 'uppercase' },
    stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    stat: { color: colors.text, fontSize: 18, fontWeight: '900' },
    statEm: { color: colors.pink600, fontSize: 18, fontWeight: '900' },
    linkBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.line,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    linkText: { color: colors.pink600, fontSize: 12, fontWeight: '800' },
    slider: { height: 36, justifyContent: 'center' },
    sliderTrack: { height: 8, borderRadius: 99, backgroundColor: colors.ink700 },
    knob: { position: 'absolute', width: 24, height: 24, marginLeft: -12, borderRadius: 12, backgroundColor: colors.pink600 },
    offer: { width: '48%', borderWidth: 2, borderColor: colors.pink600, borderRadius: 12, padding: 6 },
  });
}
