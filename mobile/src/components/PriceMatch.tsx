import { useMemo, useState } from 'react';
import { Linking, Modal, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { getAffiliateUrl } from '../lib/affiliate';
import { publicPriceUrl } from '../lib/pricePage';
import { potentialSaving, priceMatchOffer, savingShareText } from '../lib/priceMatch';
import { money, radius, type ColorPalette } from '../lib/theme';
import { useTheme } from '../lib/themeContext';
import type { ProductScanResult } from '../lib/types';
import { Card, PrimaryButton, SecondaryButton, SectionTitle } from './ui';

/** "Price-match it": a cheaper big-store price, and a full-screen view to show the cashier. */
export function PriceMatch({ r }: { r: ProductScanResult }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [showing, setShowing] = useState(false);
  const insets = useSafeAreaInsets();
  const offer = priceMatchOffer(r.priceComparison);
  if (!offer) return null;
  const top = offer.matchAt.find((m) => m.saving);
  const stores = offer.matchAt.map((m) => m.store).join(', ');
  const openLive = () => {
    if (!offer.url) return;
    const link = getAffiliateUrl(offer.url, offer.source, r.productName);
    if (link === '#') return;
    Linking.openURL(link).catch(() => WebBrowser.openBrowserAsync(link));
  };
  return (
    <Card style={{ gap: 10 }}>
      <SectionTitle>Price-match it</SectionTitle>
      <Text style={styles.body}>
        {`${offer.source} looks to have it for about ${money(offer.price)}${top ? `, about ${money(top.saving!)} less than ${top.store}` : ''}. ${stores} may match a competitor's price at the register.`}
      </Text>
      <PrimaryButton title="Show the cashier" onPress={() => setShowing(true)} icon={<Ionicons name="phone-portrait-outline" size={18} color="#fff" />} />
      <Text style={styles.hint}>
        Estimate, not a live price. Stores usually need the identical item, in stock, sold by the retailer itself, and they set their own rules. Ask before you buy.
      </Text>
      <Modal visible={showing} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => setShowing(false)}>
        <View style={[styles.full, { backgroundColor: colors.ink950, paddingTop: insets.top, paddingBottom: insets.bottom }]}>
          <Pressable onPress={() => setShowing(false)} hitSlop={12} accessibilityLabel="Close" style={styles.close}>
            <Ionicons name="close" size={28} color={colors.textMuted} />
          </Pressable>
          <View style={styles.center}>
            <Text style={styles.kicker}>PRICE MATCH REQUEST</Text>
            <Text style={styles.product}>{r.productName}</Text>
            <Text style={[styles.price, { color: colors.pink600 }]}>{money(offer.price)}</Text>
            <Text style={styles.store}>{`at ${offer.source}`}</Text>
            {offer.url ? <PrimaryButton title={`Open the live ${offer.source} page`} onPress={openLive} icon={<Ionicons name="open-outline" size={18} color="#fff" />} /> : null}
            <Text style={[styles.hint, { textAlign: 'center' }]}>{"Show the live page so the cashier sees today's price. SwiftScan's number is an estimate."}</Text>
          </View>
        </View>
      </Modal>
    </Card>
  );
}

/** Shown after a real saving: share it, and (for free users) a gentle Pro nudge. */
export function SavingsNudge({ r, isPro }: { r: ProductScanResult; isPro: boolean }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const saving = potentialSaving(r);
  if (!saving) return null;
  const share = () => {
    const url = publicPriceUrl(r);
    Share.share({ message: `${savingShareText(r.productName, saving, money)} ${url}`, url }).catch(() => {});
  };
  return (
    <View style={[styles.saveBox, { borderColor: colors.emerald }]}>
      <Text style={[styles.saveHead, { color: colors.emerald }]}>{`You could save about ${money(saving.amount)} (${saving.pct}%) by buying at the lowest price we found.`}</Text>
      <SecondaryButton title="Share this find" onPress={share} icon={<Ionicons name="share-outline" size={17} color={colors.text} />} />
      {!isPro ? (
        <Pressable onPress={() => router.push('/pro')} accessibilityRole="button" style={styles.nudge}>
          <Ionicons name="sparkles-outline" size={16} color={colors.pink600} />
          <Text style={[styles.body, { flex: 1, fontSize: 13 }]}>
            <Text style={{ fontWeight: '800' }}>Finds like this add up. </Text>
            Pro gives you unlimited scans and more price alerts, so you catch the next drop too. See Pro
          </Text>
        </Pressable>
      ) : null}
      <Text style={styles.hint}>{"Based on SwiftScan's estimates of store prices, not money already saved."}</Text>
    </View>
  );
}

function makeStyles(colors: ColorPalette) {
  return StyleSheet.create({
    body: { color: colors.text, fontSize: 14, lineHeight: 20 },
    hint: { color: colors.textMuted, fontSize: 12, lineHeight: 17 },
    full: { flex: 1 },
    close: { alignSelf: 'flex-end', padding: 16 },
    center: { flex: 1, justifyContent: 'center', paddingHorizontal: 24, gap: 14 },
    kicker: { color: colors.textMuted, fontSize: 13, fontWeight: '800', letterSpacing: 1, textAlign: 'center' },
    product: { color: colors.text, fontSize: 22, fontWeight: '800', textAlign: 'center' },
    price: { fontSize: 64, fontWeight: '900', textAlign: 'center', letterSpacing: -1 },
    store: { color: colors.text, fontSize: 20, fontWeight: '700', textAlign: 'center' },
    saveBox: { borderWidth: 1, borderRadius: radius.md, padding: 14, gap: 10, backgroundColor: 'rgba(16,185,129,0.08)' },
    saveHead: { fontSize: 15, fontWeight: '800', lineHeight: 21 },
    nudge: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', padding: 10, borderRadius: radius.md, backgroundColor: 'rgba(236,72,153,0.08)' },
  });
}
