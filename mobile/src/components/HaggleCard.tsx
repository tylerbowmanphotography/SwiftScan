import { useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Card, SectionTitle } from './ui';
import { optionalMoney, parseMoneyInput } from '../lib/flips';
import {
  MARKETPLACES,
  ROI_CHIPS,
  ROI_SLIDER_MAX,
  ROI_SLIDER_MIN,
  clampRoiPercent,
  maxOfferForMarketplace,
} from '../lib/haggle';
import { money, radius, type ColorPalette } from '../lib/theme';
import { useTheme } from '../lib/themeContext';

/** Target return chips and a JS slider. No native slider module. */
export function HaggleCard({ defaultSale }: { defaultSale?: number }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [sale, setSale] = useState(defaultSale && defaultSale > 0 ? String(defaultSale) : '');
  const [market, setMarket] = useState('ebay');
  const [ship, setShip] = useState('');
  const [roi, setRoi] = useState(50);
  const width = useRef(1);

  const salePrice = sale.trim() ? parseMoneyInput(sale) : null;
  const offer = salePrice ? maxOfferForMarketplace(salePrice, market, optionalMoney(ship), roi) : null;
  const profit = offer != null ? Math.round(offer * (roi / 100) * 100) / 100 : null;
  const setFromX = (x: number) => {
    const pct = Math.max(0, Math.min(1, x / Math.max(width.current, 1)));
    setRoi(clampRoiPercent(ROI_SLIDER_MIN + pct * (ROI_SLIDER_MAX - ROI_SLIDER_MIN)));
  };

  return (
    <Card style={{ gap: 12 }}>
      <SectionTitle>Flip calculator</SectionTitle>
      <Text style={styles.note}>Max offer is the most you can pay and still hit your target return after fees and shipping.</Text>
      <Text style={styles.field}>Expected sale price</Text>
      <TextInput value={sale} onChangeText={setSale} keyboardType="decimal-pad" placeholder="From this price check, or type one" placeholderTextColor={colors.textFaint} style={styles.input} />
      <Text style={styles.field}>Shipping you pay</Text>
      <TextInput value={ship} onChangeText={setShip} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={colors.textFaint} style={styles.input} />
      <Text style={styles.field}>Marketplace</Text>
      <View style={styles.chips}>
        {MARKETPLACES.map((item) => {
          const on = item.id === market;
          const pct = `${Math.round(item.feeRate * 1000) / 10}%`;
          return (
            <Pressable key={item.id} onPress={() => setMarket(item.id)} style={[styles.chip, on && styles.chipOn]}>
              <Text style={[styles.chipText, on && styles.chipTextOn]}>{`${item.name} ${pct}`}</Text>
            </Pressable>
          );
        })}
      </View>
      <View style={styles.row}>
        <Text style={styles.field}>Target return</Text>
        <Text style={styles.roi}>{roi}%</Text>
      </View>
      <View style={styles.chips}>
        {ROI_CHIPS.map((chip) => (
          <Pressable key={chip} onPress={() => setRoi(chip)} style={[styles.chip, roi === chip && styles.chipOn]}>
            <Text style={[styles.chipText, roi === chip && styles.chipTextOn]}>{chip}%</Text>
          </Pressable>
        ))}
      </View>
      <View
        accessibilityRole="adjustable"
        accessibilityLabel="Target return"
        accessibilityValue={{ min: ROI_SLIDER_MIN, max: ROI_SLIDER_MAX, now: roi }}
        onLayout={(e) => { width.current = e.nativeEvent.layout.width; }}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={(e) => setFromX(e.nativeEvent.locationX)}
        onResponderMove={(e) => setFromX(e.nativeEvent.locationX)}
        style={styles.slider}
      >
        <View style={styles.sliderTrack} />
        <View style={[styles.knob, { left: `${((roi - ROI_SLIDER_MIN) / (ROI_SLIDER_MAX - ROI_SLIDER_MIN)) * 100}%` }]} />
      </View>
      <View style={styles.offer}>
        <Text style={styles.offerLabel}>Max offer</Text>
        <Text style={styles.offerValue}>{salePrice == null ? '—' : offer == null ? 'Not possible' : money(offer)}</Text>
        <Text style={styles.note}>
          {salePrice == null
            ? 'Enter what you expect to sell it for.'
            : offer == null
              ? 'Fees and shipping use up the sale price before this return.'
              : profit != null
                ? `About ${money(profit)} profit at ${roi}% return.`
                : ''}
        </Text>
      </View>
    </Card>
  );
}

function makeStyles(colors: ColorPalette) {
  return StyleSheet.create({
    note: { color: colors.textMuted, fontSize: 12, lineHeight: 17 },
    field: { color: colors.textFaint, fontSize: 11, fontWeight: '800', textTransform: 'uppercase' },
    input: {
      height: 44,
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.ink950,
      color: colors.text,
      paddingHorizontal: 12,
      fontSize: 16,
      fontWeight: '700',
    },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: colors.ink800 },
    chipOn: { backgroundColor: colors.pink600 },
    chipText: { color: colors.text, fontSize: 12, fontWeight: '700' },
    chipTextOn: { color: '#fff' },
    row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    roi: { color: colors.pink600, fontSize: 16, fontWeight: '800' },
    slider: { height: 36, justifyContent: 'center' },
    sliderTrack: { height: 8, borderRadius: 99, backgroundColor: colors.ink700 },
    knob: {
      position: 'absolute',
      width: 24,
      height: 24,
      marginLeft: -12,
      borderRadius: 12,
      backgroundColor: colors.pink600,
    },
    offer: {
      borderWidth: 2,
      borderColor: colors.pink600,
      borderRadius: radius.md,
      padding: 14,
      alignItems: 'center',
      gap: 4,
      backgroundColor: colors.ink950,
    },
    offerLabel: { color: colors.pink600, fontSize: 11, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase' },
    offerValue: { color: colors.text, fontSize: 32, fontWeight: '900' },
  });
}
