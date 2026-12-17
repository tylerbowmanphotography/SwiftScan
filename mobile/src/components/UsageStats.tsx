import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { fetchUsageStats, type DayStats } from '../lib/api';
import { type ColorPalette } from '../lib/theme';
import { useTheme } from '../lib/themeContext';

/** Owner-only: how many people used SwiftScan (website + iPhone), counted on the server. */
export function UsageStats() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [days, setDays] = useState<DayStats[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    fetchUsageStats(30).then((d) => (d ? setDays(d) : setFailed(true)));
  }, []);

  if (failed) return <Text style={{ color: colors.rose, fontSize: 13 }}>Could not load usage stats.</Text>;
  if (!days) return <ActivityIndicator color={colors.textMuted} />;

  const sum = (list: DayStats[], f: (d: DayStats) => number) => list.reduce((n, d) => n + f(d), 0);
  const people = (d: DayStats) => d.web.visitors + d.ios.visitors;
  const scans = (d: DayStats) => d.web.scans + d.ios.scans;
  const week = days.slice(0, 7);
  const tiles: { label: string; value: string }[] = [
    { label: 'People today', value: String(days[0] ? people(days[0]) : 0) },
    { label: 'Avg / day (7d)', value: week.length ? (sum(week, people) / week.length).toFixed(1) : '0' },
    { label: 'Scans (7d)', value: String(sum(week, scans)) },
    { label: 'iPhone (7d)', value: String(sum(week, (d) => d.ios.visitors)) },
    { label: 'Website (7d)', value: String(sum(week, (d) => d.web.visitors)) },
    { label: 'Pro sales (30d)', value: String(sum(days, (d) => d.purchases.apple + d.purchases.stripe)) },
  ];

  return (
    <View style={{ gap: 10 }}>
      <Text style={styles.kicker}>Usage (only you see this)</Text>
      <View style={styles.grid}>
        {tiles.map((t) => (
          <View key={t.label} style={styles.tile}>
            <Text style={styles.tileLabel}>{t.label}</Text>
            <Text style={styles.tileValue}>{t.value}</Text>
          </View>
        ))}
      </View>
      {days.slice(0, 14).map((d) => (
        <View key={d.day} style={styles.row}>
          <Text style={styles.day}>{d.day.slice(5)}</Text>
          <Text style={styles.num}>{`iPhone ${d.ios.visitors}`}</Text>
          <Text style={styles.num}>{`Web ${d.web.visitors}`}</Text>
          <Text style={styles.num}>{`${scans(d)} scans`}</Text>
        </View>
      ))}
      <Text style={styles.fine}>People = devices that opened SwiftScan that day. Counting started Nov 11, 2026.</Text>
    </View>
  );
}

function makeStyles(colors: ColorPalette) {
  return StyleSheet.create({
    kicker: { color: colors.pink600, fontSize: 12, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase' },
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    tile: { width: '31%', backgroundColor: colors.ink800, borderRadius: 12, padding: 10, gap: 2 },
    tileLabel: { color: colors.textMuted, fontSize: 10, fontWeight: '700', textTransform: 'uppercase' },
    tileValue: { color: colors.text, fontSize: 18, fontWeight: '800', fontVariant: ['tabular-nums'] },
    row: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, paddingVertical: 4, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    day: { color: colors.text, fontSize: 13, fontVariant: ['tabular-nums'], width: 48 },
    num: { color: colors.textMuted, fontSize: 13, fontVariant: ['tabular-nums'] },
    fine: { color: colors.textFaint, fontSize: 11, lineHeight: 15 },
  });
}
