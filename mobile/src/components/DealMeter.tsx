import { LinearGradient } from 'expo-linear-gradient';
import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Card, SectionTitle } from './ui';
import { currentDealPrice, dealMeter } from '../lib/priceStats';
import { money, type ColorPalette } from '../lib/theme';
import { useTheme } from '../lib/themeContext';
import type { ProductScanResult } from '../lib/types';

/** Low / average / high bar. Hidden until two real recorded prices exist. */
export function DealMeter({ result }: { result: ProductScanResult }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const stats = result.observedPrices;
  const meter = dealMeter(currentDealPrice(result), stats);
  if (!meter || !stats || stats.count < 2) return null;
  const left = `${Math.round(meter.position * 1000) / 10}%`;

  return (
    <Card style={{ gap: 10 }}>
      <SectionTitle>Deal meter</SectionTitle>
      <Text style={styles.note}>From prices recorded on completed scans.</Text>
      <Text style={styles.label}>{meter.label}</Text>
      <View>
        <View style={styles.scaleLabels}>
          <Text style={styles.axis}>Low</Text>
          <Text style={styles.axis}>Average</Text>
          <Text style={styles.axis}>High</Text>
        </View>
        <View style={styles.track}>
          <LinearGradient colors={[colors.emerald, colors.amber, colors.rose]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
          <View style={[styles.marker, { left }]} />
        </View>
      </View>
      <View style={styles.scaleLabels}>
        <Text style={styles.price}>{money(stats.min)}</Text>
        <Text style={styles.price}>{money(stats.avg)}</Text>
        <Text style={styles.price}>{money(stats.max)}</Text>
      </View>
      <Text style={styles.note}>
        {stats.count} recorded prices over {stats.days} {stats.days === 1 ? 'day' : 'days'}.
      </Text>
    </Card>
  );
}

function makeStyles(colors: ColorPalette) {
  return StyleSheet.create({
    note: { color: colors.textMuted, fontSize: 12, lineHeight: 17 },
    label: { color: colors.pink600, fontSize: 16, fontWeight: '800' },
    scaleLabels: { flexDirection: 'row', justifyContent: 'space-between' },
    axis: { color: colors.textFaint, fontSize: 10, fontWeight: '800', textTransform: 'uppercase' },
    price: { color: colors.text, fontSize: 14, fontWeight: '800' },
    track: {
      height: 12,
      borderRadius: 999,
      marginTop: 6,
      overflow: 'hidden',
      backgroundColor: colors.ink700,
    },
    marker: {
      position: 'absolute',
      top: 0,
      width: 4,
      height: 12,
      marginLeft: -2,
      borderRadius: 2,
      backgroundColor: colors.text,
    },
  });
}
