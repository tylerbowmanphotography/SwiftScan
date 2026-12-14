import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useMemo } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Card, Pill, PrimaryButton, SecondaryButton } from '../components/ui';
import { getAffiliateUrl } from '../lib/affiliate';
import { useApp } from '../lib/store';
import { type ColorPalette } from '../lib/theme';
import { useTheme } from '../lib/themeContext';
import { summarizeTrip, type TripItemVerdict } from '../lib/tripCart';

const money = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? `$${v.toFixed(2)}` : '—');

function verdictMeta(verdict: TripItemVerdict, diff: number | null, colors: ColorPalette) {
  if (verdict === 'order_online') {
    return {
      text: diff !== null && diff > 0 ? `Cheaper online · save $${diff.toFixed(2)}` : 'Cheaper online',
      color: colors.pink400,
      bg: 'rgba(236,72,153,0.16)',
    };
  }
  if (verdict === 'buy_here') {
    return {
      text: diff !== null && diff < 0 ? `Buy in store · save $${Math.abs(diff).toFixed(2)}` : 'Buy in store',
      color: colors.emerald,
      bg: 'rgba(16,185,129,0.16)',
    };
  }
  if (verdict === 'needs_shelf_price') {
    return { text: 'Enter shelf price', color: colors.textMuted, bg: colors.ink800 };
  }
  return { text: 'No online estimate', color: colors.textMuted, bg: colors.ink800 };
}

export default function TripScreen() {
  const insets = useSafeAreaInsets();
  const { trip, updateTripShelfPrice, removeFromTrip, clearTrip } = useApp();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const summary = summarizeTrip(trip);

  const openStore = (url?: string, retailer?: string, name?: string) => {
    const link = getAffiliateUrl(url, retailer, name);
    if (link === '#') return;
    Linking.openURL(link).catch(() => WebBrowser.openBrowserAsync(link));
  };

  if (trip.length === 0) {
    return (
      <View style={[styles.center, { backgroundColor: colors.ink950 }]}>
        <Ionicons name="cart-outline" size={44} color={colors.pink400} />
        <Text style={styles.emptyTitle}>Your Cart Check list is empty</Text>
        <Text style={styles.muted}>Scan items in the aisle and tap Add to trip to compare your shelf total against estimated online prices.</Text>
        <PrimaryButton title="Scan an item" onPress={() => router.push('/scan')} icon={<Ionicons name="scan" size={20} color="#fff" />} />
      </View>
    );
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.ink950 }} contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 36, gap: 14 }}>
      <Card style={{ gap: 10 }}>
        <View style={styles.rowBetween}>
          <Text style={styles.summaryTitle}>{`${summary.itemCount} ${summary.itemCount === 1 ? 'item' : 'items'} in cart`}</Text>
          {summary.onlineSavings !== null && Math.abs(summary.onlineSavings) >= 0.02 ? (
            <Pill
              text={summary.onlineSavings > 0 ? `Save $${summary.onlineSavings.toFixed(2)} online` : `In-store saves $${Math.abs(summary.onlineSavings).toFixed(2)}`}
              color={summary.onlineSavings > 0 ? colors.pink400 : colors.emerald}
              bg={summary.onlineSavings > 0 ? 'rgba(236,72,153,0.16)' : 'rgba(16,185,129,0.16)'}
            />
          ) : null}
        </View>
        <View style={styles.totalRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>Shelf total</Text>
            <Text style={styles.totalVal}>{money(summary.shelfTotal)}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.label}>Online estimate</Text>
            <Text style={styles.totalVal}>{money(summary.onlineTotal)}</Text>
          </View>
        </View>
      </Card>

      {summary.items.map((item) => {
        const badge = verdictMeta(item.verdict, item.diff, colors);
        return (
          <Card key={item.id} style={{ gap: 10 }}>
            <View style={styles.rowBetween}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.itemTitle} numberOfLines={2}>
                  {item.productName}
                </Text>
                {item.brand ? <Text style={styles.muted}>{item.brand}</Text> : null}
              </View>
              <Pressable onPress={() => removeFromTrip(item.id)} hitSlop={10} accessibilityLabel={`Remove ${item.productName}`}>
                <Ionicons name="trash-outline" size={18} color={colors.textFaint} />
              </Pressable>
            </View>

            <View style={styles.inputs}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.label}>Shelf tag ($)</Text>
                <TextInput
                  value={item.shelfPrice !== undefined ? String(item.shelfPrice) : ''}
                  onChangeText={(txt) => {
                    const clean = txt.replace(/[^0-9.]/g, '');
                    const num = Number(clean);
                    updateTripShelfPrice(item.id, clean && Number.isFinite(num) && num > 0 ? num : undefined);
                  }}
                  placeholder="0.00"
                  placeholderTextColor={colors.textFaint}
                  keyboardType="decimal-pad"
                  style={styles.input}
                />
              </View>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.label}>Online estimate</Text>
                <Text style={styles.onlineVal}>
                  {item.onlinePrice !== undefined
                    ? `${money(item.onlinePrice)}${item.onlineRetailer ? ` · ${item.onlineRetailer}` : ''}`
                    : 'No estimate'}
                </Text>
                {item.unitLabel ? <Text style={styles.muted}>{item.unitLabel}</Text> : null}
              </View>
            </View>

            <View style={styles.rowBetween}>
              <Pill text={badge.text} color={badge.color} bg={badge.bg} />
              {item.verdict === 'order_online' && item.onlineRetailer ? (
                <Pressable
                  onPress={() => openStore(item.onlineUrl, item.onlineRetailer, item.productName)}
                  hitSlop={8}
                  accessibilityRole="link"
                >
                  <Text style={styles.storeLink}>{`Order at ${item.onlineRetailer} →`}</Text>
                </Pressable>
              ) : null}
            </View>
          </Card>
        );
      })}

      <PrimaryButton title="Scan another item" onPress={() => router.push('/scan')} icon={<Ionicons name="scan" size={20} color="#fff" />} />
      <SecondaryButton title="Clear trip list" onPress={clearTrip} icon={<Ionicons name="trash-outline" size={18} color={colors.textMuted} />} />
    </ScrollView>
  );
}

function makeStyles(colors: ColorPalette) {
  return StyleSheet.create({
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 12 },
    emptyTitle: { color: colors.text, fontSize: 20, fontWeight: '800', textAlign: 'center' },
    muted: { color: colors.textMuted, fontSize: 13, lineHeight: 19 },
    rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
    summaryTitle: { color: colors.text, fontSize: 17, fontWeight: '800' },
    totalRow: { flexDirection: 'row', gap: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingTop: 10 },
    label: { color: colors.textFaint, fontSize: 11, fontWeight: '700', textTransform: 'uppercase' },
    totalVal: { color: colors.text, fontSize: 24, fontWeight: '900' },
    itemTitle: { color: colors.text, fontSize: 15, fontWeight: '800', lineHeight: 20 },
    inputs: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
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
    onlineVal: { color: colors.text, fontSize: 15, fontWeight: '800', paddingTop: 6 },
    storeLink: { color: colors.pink400, fontSize: 13, fontWeight: '800' },
  });
}
