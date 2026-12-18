import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useMemo } from 'react';
import { Alert, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FlipCalculator } from '../components/FlipCalculator';
import { Card, PrimaryButton, SecondaryButton } from '../components/ui';
import { cleanCampaignId } from '../lib/reseller';
import { useApp } from '../lib/store';
import { type ColorPalette } from '../lib/theme';
import { useTheme } from '../lib/themeContext';
import { buildHaulCard, formatHaulCardText, formatYardSaleCsv, formatYardSaleText, summarizeYardSale, yardSaleScanGate } from '../lib/yardSale';

const money = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? `$${v.toFixed(2)}` : '—');
const haulMoney = (v: number | null) => (v == null ? '—' : `$${v.toFixed(2)}`);

export default function YardScreen() {
  const insets = useSafeAreaInsets();
  const { yard, usage, user, config, updateYardQty, updateYardFlip, removeYardItem, clearYard } = useApp();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const summary = summarizeYardSale(yard);
  const haul = buildHaulCard(yard);
  const isPro = !!(user?.isPro || usage?.isPro);
  const gate = yardSaleScanGate(usage ? { isPro, exhausted: usage.exhausted } : null);

  const startScan = (kind: 'scan' | 'search') => {
    if (gate === 'upgrade') {
      router.push('/pro');
      return;
    }
    router.push(kind === 'scan' ? { pathname: '/scan', params: { yard: '1' } } : { pathname: '/search', params: { yard: '1' } });
  };

  const shareHaul = () => {
    const card = buildHaulCard(yard);
    Share.share({ title: card.title, message: formatHaulCardText(card) }).catch(() => {});
  };
  const shareText = () => {
    Share.share({ message: formatYardSaleText(yard) }).catch(() => {});
  };
  const shareCsv = () => {
    if (!isPro) {
      Alert.alert('CSV export is a Pro feature', 'Pro shares this haul with buy cost, fees, profit, ROI, and links.', [
        { text: 'Not now', style: 'cancel' },
        { text: 'Go Pro', onPress: () => router.push('/pro') },
      ]);
      return;
    }
    const ebayCampaignId = cleanCampaignId(config?.affiliate?.ebayCampaignId);
    Share.share({ title: 'swiftscan-yard-sale.csv', message: formatYardSaleCsv(yard, { ebayCampaignId }) }).catch(() => {});
  };
  const confirmClear = () => {
    Alert.alert('Clear yard sale list?', 'This only removes it on this phone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Clear', style: 'destructive', onPress: clearYard },
    ]);
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.ink950 }} contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 36, gap: 14 }}>
      {!isPro ? (
        <Card style={{ gap: 8 }}>
          <Text style={styles.noteTitle}>Included with Pro</Text>
          <Text style={styles.muted}>
            {usage?.exhausted
              ? 'No free scans left today. Yard sale scans use the same daily limit.'
              : usage?.remaining != null
                ? `You can try it with ${usage.remaining} free ${usage.remaining === 1 ? 'scan' : 'scans'} left today. Each scan counts as one.`
                : 'You can try it with today’s free scans. Each scan counts as one.'}
          </Text>
          <SecondaryButton title="Go Pro" onPress={() => router.push('/pro')} icon={<Ionicons name="sparkles-outline" size={18} color={colors.textMuted} />} />
        </Card>
      ) : null}

      {yard.length === 0 ? (
        <View style={styles.empty}>
          <Ionicons name="pricetags-outline" size={44} color={colors.pink600} />
          <Text style={styles.emptyTitle}>Your yard sale list is empty</Text>
          <Text style={styles.emptyCopy}>
            Scan each item once. SwiftScan adds the name and the fair price from that price check. Unknown prices stay unknown and are left out of the total. Scanning the same item again increases its quantity.
          </Text>
          <PrimaryButton title="Scan an item" onPress={() => startScan('scan')} icon={<Ionicons name="scan" size={20} color="#fff" />} />
          <SecondaryButton title="Search by name" onPress={() => startScan('search')} icon={<Ionicons name="search" size={18} color={colors.textMuted} />} />
        </View>
      ) : (
        <>
          <Card style={{ gap: 10 }}>
            <Text style={styles.summaryTitle}>{`Haul summary · ${summary.itemCount} ${summary.itemCount === 1 ? 'item' : 'items'} scanned`}</Text>
            <View style={styles.totalRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>Total buy cost</Text>
                <Text style={styles.totalVal}>{money(summary.buyTotal)}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>Est. resale</Text>
                <Text style={styles.totalVal}>{money(summary.resaleTotal)}</Text>
              </View>
            </View>
            <View>
              <Text style={styles.label}>Est. net profit</Text>
              <Text style={styles.fairVal}>{money(summary.netTotal)}</Text>
            </View>
            {summary.bestFlip ? (
              <Text style={styles.bestFlip}>{`Best flip: ${summary.bestFlip.productName} · $${summary.bestFlip.netProfit.toFixed(2)}`}</Text>
            ) : null}
            <Text style={styles.muted}>
              Resale starts from each scan’s fair price. Profit uses the buy cost, platform fees, and shipping on that row.
              {summary.unknownCount > 0
                ? ` ${summary.unknownCount} ${summary.unknownCount === 1 ? 'item has' : 'items have'} no fair price until you type a resale price.`
                : ''}
            </Text>
          </Card>

          {summary.items.map((item) => (
            <Card key={item.id} style={{ gap: 10 }}>
              <View style={styles.rowBetween}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.itemTitle} numberOfLines={2}>
                    {item.productName}
                  </Text>
                  {item.brand ? <Text style={styles.muted}>{item.brand}</Text> : null}
                </View>
                <Pressable onPress={() => removeYardItem(item.id)} hitSlop={10} accessibilityLabel={`Remove ${item.productName}`}>
                  <Ionicons name="trash-outline" size={18} color={colors.textFaint} />
                </Pressable>
              </View>
              <Pressable
                onPress={() =>
                  router.push({
                    pathname: '/flips',
                    params: {
                      name: item.productName,
                      brand: item.brand || '',
                      source: 'Yard sale',
                      resale: item.resalePrice != null ? String(item.resalePrice) : item.fairPrice != null ? String(item.fairPrice) : '',
                      cost: item.buyCost != null ? String(item.buyCost) : item.askingPrice != null ? String(item.askingPrice) : '',
                    },
                  })
                }
                accessibilityRole="button"
              >
                <Text style={styles.bought}>Log as bought</Text>
              </Pressable>
              <View style={{ gap: 4, maxWidth: 120 }}>
                <Text style={styles.label}>Quantity</Text>
                <TextInput
                  value={String(item.quantity)}
                  onChangeText={(txt) => {
                    const n = Number(txt.replace(/[^0-9]/g, ''));
                    if (Number.isFinite(n) && n >= 1) updateYardQty(item.id, n);
                  }}
                  keyboardType="number-pad"
                  accessibilityLabel={`Quantity for ${item.productName}`}
                  style={styles.input}
                />
              </View>
              <FlipCalculator
                embedded
                productName={item.productName}
                brand={item.brand}
                goodPrice={item.resalePrice ?? item.fairPrice}
                campaignId={cleanCampaignId(config?.affiliate?.ebayCampaignId)}
                initial={{
                  buyCost: item.buyCost ?? item.askingPrice,
                  resalePrice: item.resalePrice ?? item.fairPrice,
                  platform: item.platform,
                  shipping: item.shipping,
                  customFeePct: item.customFeePct,
                }}
                onChange={(draft) => updateYardFlip(item.id, draft)}
              />
              <View style={{ gap: 4 }}>
                <Text style={styles.label}>Notes</Text>
                <TextInput
                  value={item.notes || ''}
                  onChangeText={(notes) => updateYardFlip(item.id, { notes })}
                  accessibilityLabel={`Notes for ${item.productName}`}
                  style={styles.input}
                />
              </View>
            </Card>
          ))}

          <SecondaryButton title="Compare side by side" onPress={() => router.push('/flip-compare')} icon={<Ionicons name="git-compare-outline" size={18} color={colors.text} />} />
          <Card style={{ gap: 8, backgroundColor: colors.pink600, borderWidth: 0 }}>
            <Text style={styles.haulKicker}>SwiftScan</Text>
            <Text style={styles.haulTitle}>{"Today's Thrift Haul"}</Text>
            <Text style={styles.haulLine}>{`${haul.itemCount} ${haul.itemCount === 1 ? 'item' : 'items'} scanned`}</Text>
            <Text style={styles.haulLine}>{`Total paid: ${haulMoney(haul.totalPaid)}`}</Text>
            <Text style={styles.haulLine}>{`Est. resale: ${haulMoney(haul.resaleValue)}`}</Text>
            <Text style={styles.haulLine}>{`Est. net profit: ${haulMoney(haul.netProfit)}`}</Text>
            {haul.bestFlip ? <Text style={styles.haulLine}>{`Best flip: ${haul.bestFlip.name}`}</Text> : null}
            <Text style={styles.haulSite}>swiftscan.store</Text>
          </Card>
            <PrimaryButton title="Share haul card" onPress={shareHaul} icon={<Ionicons name="share-outline" size={20} color="#fff" />} />
          <PrimaryButton title="Scan next item" onPress={() => startScan('scan')} icon={<Ionicons name="scan" size={20} color="#fff" />} />
          <SecondaryButton title="Search by name" onPress={() => startScan('search')} icon={<Ionicons name="search" size={18} color={colors.textMuted} />} />
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <SecondaryButton title="Share text" onPress={shareText} icon={<Ionicons name="share-outline" size={18} color={colors.textMuted} />} />
            </View>
            <View style={{ flex: 1 }}>
              <SecondaryButton title="Share CSV" onPress={shareCsv} icon={<Ionicons name="download-outline" size={18} color={colors.textMuted} />} />
            </View>
          </View>
          <SecondaryButton title="Clear list" onPress={confirmClear} icon={<Ionicons name="trash-outline" size={18} color={colors.textMuted} />} />
        </>
      )}
    </ScrollView>
  );
}

function makeStyles(colors: ColorPalette) {
  return StyleSheet.create({
    empty: { alignItems: 'center', gap: 12, paddingVertical: 24 },
    emptyTitle: { color: colors.text, fontSize: 20, fontWeight: '800', textAlign: 'center' },
    muted: { color: colors.textMuted, fontSize: 13, lineHeight: 19 },
    emptyCopy: { color: colors.textMuted, fontSize: 13, lineHeight: 19, textAlign: 'center' },
    noteTitle: { color: colors.text, fontSize: 16, fontWeight: '800' },
    rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
    summaryTitle: { color: colors.text, fontSize: 17, fontWeight: '800' },
    totalRow: { flexDirection: 'row', gap: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingTop: 10 },
    label: { color: colors.textFaint, fontSize: 11, fontWeight: '700', textTransform: 'uppercase' },
    totalVal: { color: colors.text, fontSize: 24, fontWeight: '900' },
    fairVal: { color: colors.pink600, fontSize: 24, fontWeight: '900' },
    itemTitle: { color: colors.text, fontSize: 15, fontWeight: '800', lineHeight: 20 },
    fairLine: { color: colors.pink600, fontSize: 14, fontWeight: '800' },
    bought: { color: colors.pink600, fontSize: 13, fontWeight: '800' },
    haulKicker: { color: 'rgba(255,255,255,0.8)', fontSize: 12, fontWeight: '800', letterSpacing: 1.2 },
    haulTitle: { color: '#fff', fontSize: 26, fontWeight: '900' },
    haulLine: { color: '#fff', fontSize: 16, fontWeight: '700' },
    haulSite: { color: 'rgba(255,255,255,0.85)', fontSize: 14, fontWeight: '800', marginTop: 4 },
    bestFlip: { color: colors.pink600, fontSize: 14, fontWeight: '800' },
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
  });
}
