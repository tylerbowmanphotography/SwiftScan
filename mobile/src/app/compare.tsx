import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Card, Pill, PrimaryButton, SecondaryButton, SectionTitle } from '../components/ui';
import { compareProducts, type ComparableSnapshot } from '../lib/compareItems';
import { useApp } from '../lib/store';
import { type ColorPalette } from '../lib/theme';
import { useTheme } from '../lib/themeContext';

const money = (v: number | null) => (v !== null ? `$${v.toFixed(2)}` : '—');

export default function CompareScreen() {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const params = useLocalSearchParams<{ aId?: string; bId?: string }>();
  const aParam = Array.isArray(params.aId) ? params.aId[0] : params.aId;
  const bParam = Array.isArray(params.bId) ? params.bId[0] : params.bId;
  const { getItem, history } = useApp();

  const aItem = aParam ? getItem(aParam) : history[0];
  const bItem = bParam ? getItem(bParam) : undefined;
  const recentCandidates = aItem ? history.filter((x) => x.id !== aItem.id).slice(0, 12) : [];

  if (!aItem) {
    return (
      <View style={[styles.center, { backgroundColor: colors.ink950 }]}>
        <Ionicons name="git-compare-outline" size={42} color={colors.pink400} />
        <Text style={styles.emptyTitle}>Nothing to compare yet</Text>
        <Text style={styles.muted}>Scan your first item to compare prices and unit costs side by side.</Text>
        <PrimaryButton title="Scan an item" onPress={() => router.replace('/scan')} icon={<Ionicons name="scan" size={20} color="#fff" />} />
      </View>
    );
  }

  const cmp = bItem ? compareProducts(aItem.scanResult, bItem.scanResult) : null;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.ink950 }} contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 36, gap: 16 }}>
      {!bItem ? (
        <>
          <Card style={{ gap: 8 }}>
            <Pill text="ITEM 1" />
            <Text style={styles.itemTitle}>{aItem.scanResult.productName}</Text>
            {aItem.scanResult.brand ? <Text style={styles.muted}>{aItem.scanResult.brand}</Text> : null}
            {typeof aItem.scanResult.goodPrice === 'number' ? (
              <Text style={styles.bigPrice}>{`${money(aItem.scanResult.goodPrice)} estimate`}</Text>
            ) : null}
          </Card>

          <PrimaryButton
            title="Scan 2nd item"
            onPress={() => router.push({ pathname: '/scan', params: { compareWith: aItem.id } })}
            icon={<Ionicons name="camera-outline" size={20} color="#fff" />}
          />

          {recentCandidates.length > 0 ? (
            <Card style={{ gap: 10 }}>
              <SectionTitle>Or pick from recent scans</SectionTitle>
              {recentCandidates.map((cand) => (
                <Pressable
                  key={cand.id}
                  onPress={() => router.replace({ pathname: '/compare', params: { aId: aItem.id, bId: cand.id } })}
                  style={({ pressed }) => [styles.pickRow, pressed && { opacity: 0.7 }]}
                  accessibilityRole="button"
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.pickName} numberOfLines={2}>
                      {cand.scanResult.productName}
                    </Text>
                    <Text style={styles.muted}>
                      {typeof cand.scanResult.goodPrice === 'number' ? `${money(cand.scanResult.goodPrice)} estimate` : 'Price estimate missing'}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
                </Pressable>
              ))}
            </Card>
          ) : (
            <Text style={[styles.muted, { textAlign: 'center' }]}>Scan a second product to see prices and unit costs side by side.</Text>
          )}
        </>
      ) : cmp ? (
        <>
          {cmp.cheaperSide || cmp.betterUnitSide ? (
            <Card style={{ gap: 6, borderColor: 'rgba(16,185,129,0.4)', backgroundColor: 'rgba(16,185,129,0.08)' }}>
              {cmp.cheaperSide ? (
                <Text style={styles.winnerText}>
                  {`Lower price: ${cmp.cheaperSide === 'a' ? cmp.a.name : cmp.b.name} (${money((cmp.cheaperSide === 'a' ? cmp.a : cmp.b).price)})`}
                </Text>
              ) : null}
              {cmp.betterUnitSide ? (
                <Text style={styles.winnerSub}>
                  {`Better unit value: ${cmp.betterUnitSide === 'a' ? cmp.a.name : cmp.b.name} (${(cmp.betterUnitSide === 'a' ? cmp.a : cmp.b).unitLabel})`}
                </Text>
              ) : null}
            </Card>
          ) : null}

          <View style={styles.grid}>
            <CompareColumn
              label="Item 1"
              snap={cmp.a}
              isCheaper={cmp.cheaperSide === 'a'}
              isBetterUnit={cmp.betterUnitSide === 'a'}
              onOpen={() => router.push({ pathname: '/result', params: { id: aItem.id } })}
            />
            <CompareColumn
              label="Item 2"
              snap={cmp.b}
              isCheaper={cmp.cheaperSide === 'b'}
              isBetterUnit={cmp.betterUnitSide === 'b'}
              onOpen={() => router.push({ pathname: '/result', params: { id: bItem.id } })}
            />
          </View>

          <Text style={styles.disclaimer}>Prices shown are AI estimates, not live store quotes. Always check the store tag before buying.</Text>

          <SecondaryButton
            title="Pick a different 2nd item"
            onPress={() => router.replace({ pathname: '/compare', params: { aId: aItem.id } })}
            icon={<Ionicons name="swap-horizontal" size={18} color={colors.textMuted} />}
          />
          <PrimaryButton
            title="Scan new 2nd item"
            onPress={() => router.push({ pathname: '/scan', params: { compareWith: aItem.id } })}
            icon={<Ionicons name="camera-outline" size={20} color="#fff" />}
          />
        </>
      ) : null}
    </ScrollView>
  );
}

function CompareColumn({
  label,
  snap,
  isCheaper,
  isBetterUnit,
  onOpen,
}: {
  label: string;
  snap: ComparableSnapshot;
  isCheaper: boolean;
  isBetterUnit: boolean;
  onOpen: () => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <Card style={styles.col}>
      <View style={styles.badgeRow}>
        <Text style={styles.colLabel}>{label}</Text>
        {isCheaper ? <Pill text="Lower" color={colors.emerald} bg="rgba(16,185,129,0.16)" /> : null}
      </View>
      <Text style={styles.colTitle} numberOfLines={3}>
        {snap.name}
      </Text>
      {snap.brand ? <Text style={styles.colMeta}>{snap.brand}</Text> : null}

      <View style={styles.metric}>
        <Text style={styles.metricLabel}>Estimated price</Text>
        <Text style={[styles.metricValue, isCheaper && { color: colors.emerald }]}>{money(snap.price)}</Text>
      </View>

      <View style={styles.metric}>
        <Text style={styles.metricLabel}>Unit price</Text>
        <Text style={[styles.metricSub, isBetterUnit && { color: colors.emerald, fontWeight: '700' }]}>
          {snap.unitLabel || 'Size not listed'}
        </Text>
        {isBetterUnit ? <Text style={styles.bestUnit}>Best unit value</Text> : null}
      </View>

      <View style={styles.metric}>
        <Text style={styles.metricLabel}>MSRP</Text>
        <Text style={styles.metricSub}>{money(snap.msrp)}</Text>
      </View>

      <View style={styles.metric}>
        <Text style={styles.metricLabel}>Best store listed</Text>
        <Text style={styles.metricSub}>
          {snap.bestStore ? `${snap.bestStore.retailer} · ${money(snap.bestStore.price)}` : '—'}
        </Text>
      </View>

      <View style={styles.metric}>
        <Text style={styles.metricLabel}>Rating</Text>
        <Text style={styles.metricSub}>
          {snap.rating !== null ? `${snap.rating.toFixed(1)}/5${snap.reviewCount ? ` (${snap.reviewCount.toLocaleString()})` : ''}` : '—'}
        </Text>
      </View>

      <Pressable onPress={onOpen} hitSlop={8} accessibilityRole="button" style={{ marginTop: 6 }}>
        <Text style={styles.openLink}>View full check →</Text>
      </Pressable>
    </Card>
  );
}

function makeStyles(colors: ColorPalette) {
  return StyleSheet.create({
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 12 },
    emptyTitle: { color: colors.text, fontSize: 20, fontWeight: '800', textAlign: 'center' },
    itemTitle: { color: colors.text, fontSize: 18, fontWeight: '800', lineHeight: 24 },
    bigPrice: { color: colors.pink400, fontSize: 20, fontWeight: '900' },
    muted: { color: colors.textMuted, fontSize: 13, lineHeight: 19 },
    pickRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.line,
    },
    pickName: { color: colors.text, fontSize: 14, fontWeight: '700' },
    winnerText: { color: colors.emerald, fontSize: 15, fontWeight: '800' },
    winnerSub: { color: colors.text, fontSize: 13, fontWeight: '700' },
    grid: { flexDirection: 'row', gap: 10, alignItems: 'stretch' },
    col: { flex: 1, padding: 14, gap: 10 },
    badgeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
    colLabel: { color: colors.textFaint, fontSize: 11, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.5 },
    colTitle: { color: colors.text, fontSize: 15, fontWeight: '800', lineHeight: 20 },
    colMeta: { color: colors.textMuted, fontSize: 12 },
    metric: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingTop: 8, gap: 2 },
    metricLabel: { color: colors.textFaint, fontSize: 11, fontWeight: '700', textTransform: 'uppercase' },
    metricValue: { color: colors.text, fontSize: 20, fontWeight: '900' },
    metricSub: { color: colors.text, fontSize: 13 },
    bestUnit: { color: colors.emerald, fontSize: 11, fontWeight: '800' },
    openLink: { color: colors.pink400, fontSize: 13, fontWeight: '700' },
    disclaimer: { color: colors.textFaint, fontSize: 12, textAlign: 'center', lineHeight: 17 },
  });
}
