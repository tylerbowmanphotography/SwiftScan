import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BuyTiming } from '../components/BuyTiming';
import { DealMeter } from '../components/DealMeter';
import { PriceSearch } from '../components/PriceSearch';
import { PriceMatch, SavingsNudge } from '../components/PriceMatch';
import { FlipCalculator } from '../components/FlipCalculator';
import { GiftList } from '../components/GiftList';
import { Purchases } from '../components/Purchases';
import { SaleCheck } from '../components/SaleCheck';
import { Card, Pill, PrimaryButton, SecondaryButton, SectionTitle } from '../components/ui';
import { getAffiliateConfig, getAffiliateUrl, hasAffiliateIds } from '../lib/affiliate';
import * as api from '../lib/api';
import { publicPriceUrl } from '../lib/pricePage';
import { enablePushAlerts } from '../lib/push';
import { hasItemPrice } from '../lib/findPrices';
import { starFills } from '../lib/stars';
import { useApp } from '../lib/store';
import { storePageForRetailer } from '../lib/stores';
import { money, NEUTRAL_RATING, radius, type ColorPalette } from '../lib/theme';
import { useTheme } from '../lib/themeContext';
import { tripItemId } from '../lib/tripCart';
import type { ProductScanResult } from '../lib/types';
import { unitPriceLabel } from '../lib/unitPrice';
import { useRunScan } from '../lib/useRunScan';
import { cleanCampaignId } from '../lib/reseller';
import { recordedPriceFromScan } from '../lib/receipts';
import { yardSaleItemId } from '../lib/yardSale';

export default function ResultScreen() {
  const { id, tag, was } = useLocalSearchParams<{ id: string; tag?: string; was?: string }>();
  const { getItem, updateItem, trip, addToTrip, yard, addYardFromScan, config, user } = useApp();
  const { run, busy: correcting } = useRunScan();
  const { colors, ratingStyle } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const [fixing, setFixing] = useState(false);
  const [correctName, setCorrectName] = useState('');
  const item = id ? getItem(id) : undefined;

  if (!item) {
    return (
      <View style={[styles.screen, { alignItems: 'center', justifyContent: 'center', padding: 24 }]}>
        <Text style={{ color: colors.textMuted, fontSize: 16 }}>This scan is no longer saved.</Text>
        <SecondaryButton title="Back" onPress={() => router.back()} style={{ marginTop: 16 }} />
      </View>
    );
  }

  const r = item.scanResult;
  const inTrip = trip.some((t) => t.id === tripItemId(r.productName));
  const inYard = yard.some((row) => row.id === yardSaleItemId(r.productName));
  // No price means no deal rating, including on scans saved before the server dropped those.
  const rs = r.priceRating && hasItemPrice(r) ? (ratingStyle[r.priceRating] ?? NEUTRAL_RATING) : NEUTRAL_RATING;
  const unitPrice = unitPriceLabel(r.goodPrice ?? r.msrp, r.productName);
  const ident = r.identification;
  const identText =
    ident?.verified && ident.method === 'database'
      ? 'Identified from barcode database'
      : ident?.source === 'SwiftScan users'
        ? 'Matched from an earlier SwiftScan scan of this barcode (unverified)'
        : ident?.source === 'Web search'
        ? 'Matched from the barcode by web search (unverified)'
        : ident?.method === 'photo'
        ? 'Identified by AI from your photo (unverified)'
        : ident?.method === 'search' || ident?.method === 'correction'
          ? 'Product from your search'
          : 'Identification not verified';

  const share = () => {
    const url = publicPriceUrl(r);
    const priceNote = typeof r.goodPrice === 'number' && Number.isFinite(r.goodPrice) ? ` (good price around ${money(r.goodPrice)})` : '';
    const message = `${r.productName}: AI price estimate on SwiftScan${priceNote} ${url}`;
    Share.share({ message, url }).catch(() => {});
  };

  const watchDeal = async () => {
    const price = typeof r.greatDealPrice === 'number' && r.greatDealPrice > 0 ? r.greatDealPrice : r.goodPrice;
    if (!(typeof price === 'number' && price > 0)) return;
    if (!user) {
      router.push('/account');
      return;
    }
    const res = await api.setPriceAlert(r.productName, r.brand, price);
    if (res.ok) {
      enablePushAlerts();
      Alert.alert('Watching this price', `We'll email you if ${r.productName} looks like it drops to about ${money(price)}.`);
    } else if (res.signInRequired) router.push('/account');
    else Alert.alert("Couldn't save alert", res.error);
  };

  const submitCorrection = () => {
    const name = correctName.trim();
    if (!name || correcting) return;
    run({ textQuery: name, correctionHint: name }, 'search', { thumbnailUrl: item.thumbnailUrl });
  };

  const saleTag = typeof tag === 'string' ? tag : '';
  const saleWas = typeof was === 'string' ? was : '';
  const isPhotoId = ident?.method === 'photo';
  const confidenceVal =
    isPhotoId && typeof r.confidence === 'number'
      ? Math.min(70, Math.round(r.confidence > 1 ? r.confidence : r.confidence * 100))
      : 0;
  const dbVerified = !!(ident && ident.verified && ident.method === 'database');
  const identDetail = dbVerified
    ? `UPC ${ident?.upc || ''} matched in ${ident?.source}. Name and brand come from that database. Prices below are AI estimates.`
    : isPhotoId
      ? 'The AI read this from the photo and may be wrong. Check the name against your product. Prices below are AI estimates.'
      : ident?.method === 'search' || ident?.method === 'correction'
        ? 'This is the product you typed. Prices below are AI estimates.'
        : 'This scan may be inaccurate. Prices below are AI estimates.';
  const knownPrices = [
    typeof r.msrp === 'number' && Number.isFinite(r.msrp) && r.msrp > 0 ? { label: 'Typical price', value: r.msrp } : null,
    typeof r.goodPrice === 'number' && Number.isFinite(r.goodPrice) && r.goodPrice > 0 ? { label: 'Good deal', value: r.goodPrice, big: true } : null,
    typeof r.greatDealPrice === 'number' && Number.isFinite(r.greatDealPrice) && r.greatDealPrice > 0 ? { label: 'Great deal', value: r.greatDealPrice } : null,
  ].filter((p): p is { label: string; value: number; big?: boolean } => p != null);

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => (
            <View style={{ flexDirection: 'row', gap: 18 }}>
              <Pressable onPress={() => updateItem(item.id, { isBookmarked: !item.isBookmarked })} hitSlop={10} accessibilityLabel={item.isBookmarked ? 'Remove bookmark' : 'Bookmark'}>
                <Ionicons name={item.isBookmarked ? 'bookmark' : 'bookmark-outline'} size={22} color={item.isBookmarked ? colors.pink400 : colors.text} />
              </Pressable>
              <Pressable onPress={share} hitSlop={10} accessibilityLabel="Share">
                <Ionicons name="share-outline" size={22} color={colors.text} />
              </Pressable>
            </View>
          ),
        }}
      />
      <ScrollView style={styles.screen} contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 40, gap: 16 }}>
        {/* Product header */}
        <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
          {item.thumbnailUrl ? (
            <Image source={{ uri: item.thumbnailUrl }} style={styles.thumb} contentFit="cover" />
          ) : (
            <View style={[styles.thumb, { alignItems: 'center', justifyContent: 'center' }]}>
              <Ionicons name="pricetag-outline" size={28} color={colors.pink400} />
            </View>
          )}
          <View style={{ flex: 1 }}>
            <Text style={styles.name}>{r.productName}</Text>
            <Text style={styles.meta}>{[r.brand, r.category].filter(Boolean).join(' · ')}</Text>
            {r.starRating ? <RatingRow rating={r.starRating} /> : null}
            {r.starRating && r.reviewSentiment ? (
              <Text style={styles.meta}>{`${r.reviewSentiment.replace(/_/g, ' ').toLowerCase()} (est.)`}</Text>
            ) : null}
          </View>
        </View>
        <View style={{ gap: 6 }}>
          <View style={styles.identRow}>
            <Ionicons name={ident?.verified ? 'checkmark-circle' : 'information-circle-outline'} size={16} color={ident?.verified ? colors.emerald : colors.textMuted} />
            <Text style={styles.identText}>{identText}</Text>
          </View>
          <Text style={[styles.disclaimer, { textAlign: 'left' }]}>{identDetail}</Text>
          {confidenceVal > 0 ? (
            <View style={{ gap: 4 }}>
              <View style={styles.track}>
                <View style={{ width: `${confidenceVal}%`, height: 8, borderRadius: 4, backgroundColor: colors.amber }} />
              </View>
              <Text style={styles.disclaimer}>{`AI estimate: ${confidenceVal}% (capped, not verified)`}</Text>
            </View>
          ) : null}
        </View>

        {/* Verdict + price targets */}
        <LinearGradient colors={rs.gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.verdict}>
          <Text style={styles.verdictLabel}>{rs.label}</Text>
          {r.priceAdvice ? <Text style={styles.verdictAdvice}>{r.priceAdvice}</Text> : null}
          {knownPrices.length === 0 ? (
            <Text style={styles.verdictAdvice}>Price unavailable</Text>
          ) : (
            <View style={styles.priceRow}>
              {knownPrices.map((p) => (
                <PriceStat key={p.label} label={p.label} value={p.value} big={p.big} />
              ))}
            </View>
          )}
        </LinearGradient>
        <PriceSearch key={`${item.id}:${r.productName}`} id={item.id} r={r} />
        {unitPrice ? <Text style={styles.unitPrice}>{`Unit price: ${unitPrice}`}</Text> : null}
        {r.pricesAreEstimates !== false ? (
          <Text style={styles.disclaimer}>Prices are AI estimates, not live quotes. Check the store before you buy.</Text>
        ) : null}
        <SaleCheck
          key={`${item.id}:${saleTag}:${saleWas}`}
          r={r}
          initialTag={saleTag}
          initialWas={saleWas}
          onWatch={config?.accounts?.enabled && ((r.greatDealPrice ?? 0) > 0 || (r.goodPrice ?? 0) > 0) ? watchDeal : undefined}
        />
        <View key={r.productName}>
        <FlipCalculator
          productName={r.productName}
          brand={r.brand}
          specs={r.keySpecs}
          goodPrice={r.goodPrice}
          msrp={r.msrp}
          greatDealPrice={r.greatDealPrice}
          campaignId={cleanCampaignId(config?.affiliate?.ebayCampaignId)}
        />
        </View>

        <View style={{ flexDirection: 'row', gap: 10 }}>
          <SecondaryButton
            title="Compare 2 items"
            onPress={() => router.push({ pathname: '/compare', params: { aId: item.id } })}
            style={{ flex: 1, height: 44 }}
            icon={<Ionicons name="git-compare-outline" size={17} color={colors.textMuted} />}
          />
          <SecondaryButton
            title={inTrip ? 'In trip · View' : 'Add to trip'}
            onPress={() => {
              if (!inTrip) addToTrip(r);
              router.push('/trip');
            }}
            style={{ flex: 1, height: 44 }}
            icon={<Ionicons name={inTrip ? 'cart' : 'cart-outline'} size={17} color={inTrip ? colors.pink400 : colors.textMuted} />}
          />
        </View>
        <SecondaryButton
          title="Log as bought"
          onPress={() =>
            router.push({
              pathname: '/flips',
              params: {
                name: r.productName,
                brand: r.brand || '',
                upc: r.identification?.upc || '',
                resale: typeof r.goodPrice === 'number' && r.goodPrice > 0 ? String(r.goodPrice) : '',
              },
            })
          }
          icon={<Ionicons name="wallet-outline" size={17} color={colors.pink400} />}
        />
        <SavingsNudge r={r} isPro={!!user?.isPro} />
        <PriceMatch r={r} />
        <DealMeter result={r} />
        <SecondaryButton
          title={inYard ? 'In yard sale · View' : 'Add to yard sale'}
          onPress={() => {
            if (!inYard) addYardFromScan(r);
            router.push('/yard');
          }}
          icon={<Ionicons name={inYard ? 'pricetags' : 'pricetags-outline'} size={17} color={inYard ? colors.pink400 : colors.textMuted} />}
        />

        {r.verdict || r.summary ? (
          <Card style={{ gap: 10 }}>
            <SectionTitle>Our take</SectionTitle>
            {r.verdict ? <Text style={styles.body}>{r.verdict}</Text> : null}
            {r.summary && r.summary !== r.verdict ? <Text style={[styles.body, { color: colors.textMuted }]}>{r.summary}</Text> : null}
          </Card>
        ) : null}

        <BuyTiming r={r} />
        <GiftList r={r} />
        <SecondaryButton
          title="Save receipt"
          onPress={() => {
            const recorded = recordedPriceFromScan(r);
            router.push({
              pathname: '/receipts',
              params: {
                source: 'scan',
                title: r.productName,
                ...(recorded ? { latest: String(recorded.price) } : {}),
                ...(recorded?.at ? { latestAt: String(recorded.at) } : {}),
              },
            });
          }}
          icon={<Ionicons name="receipt-outline" size={18} color={colors.text} />}
        />
        <Purchases r={r} />
        <PriceComparison r={r} />
        <Coupons r={r} />
        <PriceHistory r={r} />
        <ProsCons r={r} />

        {r.keySpecs?.length ? (
          <Card>
            <SectionTitle>Key specs</SectionTitle>
            {r.keySpecs.map((s, i) => (
              <View key={i} style={[styles.specRow, i > 0 && styles.divider]}>
                <Text style={styles.specLabel}>{s.label}</Text>
                <Text style={styles.specValue}>{s.value}</Text>
              </View>
            ))}
          </Card>
        ) : null}

        {config?.accounts?.enabled ? <PriceAlert r={r} signedIn={!!user} /> : null}
        <AskQuestion r={r} />
        <ReviewLookup r={r} />
        <LocalStores r={r} />

        {fixing ? (
          <Card style={{ gap: 10 }}>
            <SectionTitle>Wrong product?</SectionTitle>
            <Text style={[styles.body, { color: colors.textMuted }]}>Type the correct name. This runs one new price check, the same as a search.</Text>
            <TextInput
              value={correctName}
              onChangeText={setCorrectName}
              placeholder="Correct product name"
              placeholderTextColor={colors.textFaint}
              style={{ color: colors.text, fontSize: 16, backgroundColor: colors.ink800, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 12 }}
              returnKeyType="search"
              onSubmitEditing={submitCorrection}
            />
            <PrimaryButton title={correcting ? 'Checking…' : 'Check this name'} onPress={submitCorrection} loading={correcting} disabled={!correctName.trim()} />
          </Card>
        ) : (
          <SecondaryButton
            title="Wrong product? Fix the name"
            onPress={() => {
              setCorrectName(r.productName);
              setFixing(true);
            }}
            icon={<Ionicons name="flag-outline" size={18} color={colors.textMuted} />}
          />
        )}
        <SecondaryButton
          title="Search instead"
          onPress={() => router.push({ pathname: '/search', params: { q: r.productName } })}
          icon={<Ionicons name="refresh" size={18} color={colors.textMuted} />}
        />
        <PrimaryButton title="Scan another item" onPress={() => router.push('/scan')} icon={<Ionicons name="scan" size={20} color="#fff" />} />
      </ScrollView>
    </>
  );
}

function PriceStat({ label, value, big }: { label: string; value?: number; big?: boolean }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={{ flex: big ? 1.3 : 1 }}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={[styles.statValue, big && { fontSize: 28 }]} numberOfLines={1} adjustsFontSizeToFit>
        {money(value)}
      </Text>
    </View>
  );
}

function PriceComparison({ r }: { r: ProductScanResult }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const rows = r.priceComparison || [];
  if (!rows.length) return null;
  const finitePrices = rows.map((p) => p.price).filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
  const best = finitePrices.length ? Math.min(...finitePrices) : Number.NaN;
  const open = async (url?: string, retailer?: string) => {
    const link = getAffiliateUrl(url, retailer, r.productName);
    if (link === '#') return;
    // Store links open in their app (e.g. Amazon) when installed, otherwise in the browser.
    Linking.openURL(link).catch(() => WebBrowser.openBrowserAsync(link));
  };
  return (
    <Card>
      <SectionTitle>Compare stores</SectionTitle>
      {rows.map((p, i) => {
        const hasPrice = typeof p.price === 'number' && Number.isFinite(p.price);
        const store = storePageForRetailer(p.retailer);
        return (
          <View key={i} style={[styles.storeRow, i > 0 && styles.divider]}>
            <Pressable onPress={() => open(p.url, p.retailer)} style={{ flex: 1, gap: 4 }} accessibilityRole="link">
              <Text style={styles.storeName}>{p.retailer}</Text>
              <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                {Number.isFinite(best) && hasPrice && p.price === best ? <Pill text="Lowest" color={colors.emerald} bg="rgba(16,185,129,0.12)" /> : null}
                {p.dealTag ? <Pill text={p.dealTag} /> : null}
                {!p.inStock ? <Pill text="Out of stock" color={colors.textMuted} bg={colors.ink800} /> : null}
              </View>
            </Pressable>
            <View style={{ alignItems: 'flex-end', gap: 6 }}>
              <Text style={styles.storePrice}>{hasPrice ? money(p.price) : 'Price unavailable'}</Text>
              {store ? (
                <Pressable onPress={() => router.push({ pathname: '/deals', params: { store: store.name } })} hitSlop={6} accessibilityRole="button">
                  <Text style={{ color: colors.pink600, fontSize: 12, fontWeight: '700' }}>Check this store</Text>
                </Pressable>
              ) : null}
            </View>
            <Pressable onPress={() => open(p.url, p.retailer)} hitSlop={8} accessibilityLabel={`Open ${p.retailer}`}>
              <Ionicons name="open-outline" size={18} color={colors.textMuted} />
            </Pressable>
          </View>
        );
      })}
      {getAffiliateConfig().amazonTag ? (
        <View style={{ marginTop: 12 }}>
          <SecondaryButton
            title="See it on Amazon"
            onPress={() => open(`https://www.amazon.com/s?k=${encodeURIComponent(r.productName)}`, 'Amazon')}
          />
        </View>
      ) : null}
      {hasAffiliateIds() ? (
        <Text style={[styles.disclaimer, { marginTop: 12, textAlign: 'left' }]}>
          {getAffiliateConfig().amazonTag ? 'As an Amazon Associate I earn from qualifying purchases. ' : ''}
          Links may be affiliate links; we may earn a commission at no extra cost to you.
        </Text>
      ) : null}
    </Card>
  );
}

function PriceHistory({ r }: { r: ProductScanResult }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const h = r.historicalPriceRange;
  const low = h?.lowestEver;
  const high = h?.highestPrice;
  if (typeof low !== 'number' || !Number.isFinite(low) || typeof high !== 'number' || !Number.isFinite(high) || !(high > low)) {
    return null;
  }
  const hasGood = typeof r.goodPrice === 'number' && Number.isFinite(r.goodPrice);
  const pos = (v: number) => `${Math.min(100, Math.max(0, ((v - low) / (high - low)) * 100))}%` as const;
  return (
    <Card>
      <SectionTitle>Typical price range</SectionTitle>
      <View style={{ height: 20, justifyContent: 'center' }}>
        <View style={styles.track}>
          <LinearGradient colors={[colors.emerald, colors.amber, colors.rose]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
        </View>
        {hasGood ? <View style={[styles.marker, { left: pos(r.goodPrice!) }]} /> : null}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 10 }}>
        <View>
          <Text style={styles.statLabelDark}>Lowest</Text>
          <Text style={styles.rangeValue}>{money(low)}</Text>
        </View>
        <View style={{ alignItems: 'center' }}>
          <Text style={styles.statLabelDark}>Average</Text>
          <Text style={styles.rangeValue}>{money(h?.averagePrice)}</Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={styles.statLabelDark}>Highest</Text>
          <Text style={styles.rangeValue}>{money(high)}</Text>
        </View>
      </View>
      {hasGood ? <Text style={[styles.disclaimer, { textAlign: 'left', marginTop: 10 }]}>The white marker is the good price to aim for.</Text> : null}
      {r.priceHistory?.points && r.priceHistory.points.length >= 2 ? <PriceSparkline points={r.priceHistory.points} /> : null}
      {r.priceHistory && r.priceHistory.checks >= 2 && r.priceHistory.low && r.priceHistory.high ? (
        <Text style={[styles.disclaimer, { textAlign: 'left', marginTop: 8 }]}>
          SwiftScan has price-checked this {r.priceHistory.checks} times
          {r.priceHistory.since ? ` since ${new Date(r.priceHistory.since).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : ''}. Its fair
          price ranged {money(r.priceHistory.low)}
          {r.priceHistory.high > r.priceHistory.low ? `–${money(r.priceHistory.high)}` : ''}. These are SwiftScan estimates, not store prices.
        </Text>
      ) : null}
    </Card>
  );
}

function ProsCons({ r }: { r: ProductScanResult }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  if (!r.pros?.length && !r.cons?.length) return null;
  return (
    <Card style={{ gap: 14 }}>
      {r.pros?.length ? (
        <View style={{ gap: 8 }}>
          <Text style={[styles.subhead, { color: colors.emerald }]}>Pros</Text>
          {r.pros.map((p, i) => (
            <View key={i} style={styles.bullet}>
              <Ionicons name="add-circle" size={18} color={colors.emerald} />
              <Text style={styles.bulletText}>{p}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {r.cons?.length ? (
        <View style={{ gap: 8 }}>
          <Text style={[styles.subhead, { color: colors.rose }]}>Cons</Text>
          {r.cons.map((c, i) => (
            <View key={i} style={styles.bullet}>
              <Ionicons name="remove-circle" size={18} color={colors.rose} />
              <Text style={styles.bulletText}>{c}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </Card>
  );
}

function PriceAlert({ r, signedIn }: { r: ProductScanResult; signedIn: boolean }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [target, setTarget] = useState(r.greatDealPrice ? String(Math.round(r.greatDealPrice)) : '');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const save = async () => {
    const n = Number(target.replace(/[^0-9.]/g, ''));
    if (!(n > 0)) return Alert.alert('Enter a target price', 'Type the price you want to be told about.');
    setSaving(true);
    const res = await api.setPriceAlert(r.productName, r.brand, n);
    setSaving(false);
    if (res.ok) {
      setSaved(true);
      // Ask for notification permission now that they have a reason; email alerts work either way.
      enablePushAlerts();
    }
    else if (res.signInRequired) router.push('/account');
    else Alert.alert("Couldn't save alert", res.error);
  };

  return (
    <Card style={{ gap: 12 }}>
      <SectionTitle>Price drop alert</SectionTitle>
      {saved ? (
        <View style={styles.bullet}>
          <Ionicons name="notifications" size={18} color={colors.pink400} />
          <Text style={styles.bulletText}>We’ll email you, and send a notification if you allow them, when it looks like it hits {money(Number(target))}.</Text>
        </View>
      ) : signedIn ? (
        <>
          <Text style={[styles.body, { color: colors.textMuted }]}>Get an email when this drops to your price.</Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={styles.priceInput}>
              <Text style={{ color: colors.textMuted, fontSize: 17 }}>$</Text>
              <TextInput value={target} onChangeText={setTarget} keyboardType="decimal-pad" style={{ flex: 1, color: colors.text, fontSize: 17 }} placeholder="0" placeholderTextColor={colors.textFaint} />
            </View>
            <PrimaryButton title="Set alert" onPress={save} loading={saving} style={{ flex: 1 }} />
          </View>
        </>
      ) : (
        <>
          <Text style={[styles.body, { color: colors.textMuted }]}>Sign in with your email to get alerted when this drops in price.</Text>
          <SecondaryButton title="Sign in" onPress={() => router.push('/account')} icon={<Ionicons name="mail-outline" size={18} color={colors.textMuted} />} />
        </>
      )}
    </Card>
  );
}

const SUGGESTED_QUESTIONS = ["What's included in the box?", 'Does it have a warranty?', 'How does it compare to competitors?'];

function AskQuestion({ r }: { r: ProductScanResult }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [q, setQ] = useState('');
  const [thread, setThread] = useState<{ q: string; a?: string; err?: string }[]>([]);
  const [busy, setBusy] = useState(false);

  const ask = async (text?: string) => {
    const question = (text ?? q).trim();
    if (!question || busy) return;
    setQ('');
    setBusy(true);
    setThread((t) => [...t, { q: question }]);
    const res = await api.askQuestion(r, question);
    setThread((t) => t.map((m, i) => (i === t.length - 1 ? { ...m, a: res.answer, err: res.error } : m)));
    setBusy(false);
  };

  return (
    <Card style={{ gap: 12 }}>
      <SectionTitle>Ask about this product</SectionTitle>
      {thread.map((m, i) => (
        <View key={i} style={{ gap: 8 }}>
          <View style={styles.qBubble}>
            <Text style={styles.qText}>{m.q}</Text>
          </View>
          {m.a ? (
            <Text style={styles.body}>{m.a}</Text>
          ) : m.err ? (
            <Text style={[styles.body, { color: colors.rose }]}>{m.err}</Text>
          ) : (
            <ActivityIndicator color={colors.pink400} style={{ alignSelf: 'flex-start' }} />
          )}
        </View>
      ))}
      {thread.length === 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {SUGGESTED_QUESTIONS.map((s) => (
            <Pressable key={s} onPress={() => ask(s)} style={styles.chip}>
              <Text style={styles.chipText}>{s}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <View style={styles.askRow}>
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="Type a question"
          placeholderTextColor={colors.textFaint}
          style={{ flex: 1, color: colors.text, fontSize: 16 }}
          returnKeyType="send"
          onSubmitEditing={() => ask()}
          editable={!busy}
        />
        <Pressable onPress={() => ask()} disabled={!q.trim() || busy} hitSlop={8} accessibilityLabel="Send question">
          <Ionicons name="arrow-up-circle" size={30} color={q.trim() && !busy ? colors.pink500 : colors.textFaint} />
        </Pressable>
      </View>
    </Card>
  );
}

function PriceSparkline({ points }: { points: { t: number; price: number }[] }) {
  const { colors } = useTheme();
  const real = points.filter((p) => typeof p.price === 'number' && Number.isFinite(p.price) && p.price > 0);
  if (real.length < 2) return null;
  const min = Math.min(...real.map((p) => p.price));
  const max = Math.max(...real.map((p) => p.price));
  const span = max - min || 1;
  return (
    <View style={{ marginTop: 14, gap: 8 }}>
      <Text style={{ color: colors.text, fontSize: 14, fontWeight: '700' }}>SwiftScan price checks</Text>
      <Text style={{ color: colors.textMuted, fontSize: 12 }}>Estimates from SwiftScan checks of this product, not store prices.</Text>
      <View style={{ height: 72, flexDirection: 'row', alignItems: 'flex-end', gap: 4 }}>
        {real.map((p, i) => (
          <View
            key={`${p.t}-${i}`}
            style={{ flex: 1, height: 8 + ((p.price - min) / span) * 56, backgroundColor: colors.pink600, borderRadius: 4 }}
            accessibilityLabel={`${money(p.price)} on ${new Date(p.t).toLocaleDateString()}`}
          />
        ))}
      </View>
    </View>
  );
}

function LocalStores({ r }: { r: ProductScanResult }) {
  const { colors } = useTheme();
  const q = encodeURIComponent(`${r.productName} near me`);
  const openApple = () => Linking.openURL(`https://maps.apple.com/?q=${q}`);
  const openGoogle = () => Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${q}`);

  return (
    <Card style={{ gap: 12 }}>
      <SectionTitle>Find it nearby</SectionTitle>
      <Text style={{ color: colors.textMuted, fontSize: 14, lineHeight: 20 }}>
        {`Search maps for ${r.productName} near you. SwiftScan does not invent store addresses.`}
      </Text>
      <SecondaryButton title="Search Google Maps" onPress={openGoogle} icon={<Ionicons name="map-outline" size={18} color={colors.textMuted} />} />
      <SecondaryButton title="Open in Apple Maps" onPress={openApple} icon={<Ionicons name="location-outline" size={18} color={colors.textMuted} />} />
    </Card>
  );
}

function RatingRow({ rating }: { rating: NonNullable<ProductScanResult['starRating']> }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <Pressable onPress={() => Linking.openURL(rating.sourceUrl).catch(() => {})} style={styles.ratingRow} accessibilityRole="link">
      <View style={{ flexDirection: 'row' }}>
        {starFills(rating.stars).map((fill, i) => (
          <Ionicons
            key={i}
            name={fill === 'full' ? 'star' : fill === 'half' ? 'star-half' : 'star-outline'}
            size={14}
            color={fill === 'empty' ? 'rgba(244,114,182,0.35)' : colors.pink400}
          />
        ))}
      </View>
      <Text style={styles.ratingText}>
        {rating.stars.toFixed(1)}
        {rating.count ? ` (${rating.count.toLocaleString()})` : ''} · {rating.source}
      </Text>
    </Pressable>
  );
}

/** Separate rating lookup, only after someone asks. Skipped when the price check already included one. */
function ReviewLookup({ r }: { r: ProductScanResult }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [opened, setOpened] = useState(false);
  const [loading, setLoading] = useState(false);
  const [rating, setRating] = useState<api.ProductRating | null>(null);
  const load = async () => {
    setOpened(true);
    if (rating || loading) return;
    setLoading(true);
    setRating(await api.findRating(r));
    setLoading(false);
  };
  return (
    <Card style={{ gap: 10 }}>
      <SectionTitle>Reviews</SectionTitle>
      {r.starRating ? (
        <Text style={[styles.body, { color: colors.textMuted }]}>
          {`The ${r.starRating.stars.toFixed(1)} average is from ${r.starRating.source}. Full written reviews stay on that page.`}
        </Text>
      ) : !opened ? (
        <SecondaryButton title="Check the star rating" onPress={load} icon={<Ionicons name="star-outline" size={18} color={colors.pink400} />} />
      ) : loading ? (
        <ActivityIndicator color={colors.pink400} />
      ) : rating ? (
        <RatingRow rating={{ stars: rating.rating, count: rating.reviewCount, source: rating.source, sourceUrl: rating.sourceUrl }} />
      ) : (
        <Text style={[styles.body, { color: colors.textMuted }]}>No verified star rating found, so none is shown.</Text>
      )}
      {(r.topReviews || []).filter((rev) => rev.comment?.trim() && rev.author?.trim()).length ? (
        <View style={{ gap: 10 }}>
          {(r.topReviews || []).filter((rev) => rev.comment?.trim() && rev.author?.trim()).map((rev, i) => (
            <View key={i} style={{ gap: 4 }}>
              <Text style={styles.storeName}>{`${rev.author} · ${rev.source}`}</Text>
              <Text style={[styles.body, { color: colors.textMuted }]}>{rev.comment}</Text>
            </View>
          ))}
        </View>
      ) : (
        <Pressable onPress={() => Linking.openURL(`https://www.google.com/search?q=${encodeURIComponent(`${r.productName} reviews`)}`)} accessibilityRole="link">
          <Text style={{ color: colors.pink600, fontWeight: '700' }}>Search reviews for this product</Text>
        </Pressable>
      )}
      <Text style={[styles.disclaimer, { textAlign: 'left' }]}>SwiftScan does not invent review quotes. Full written reviews stay on the retailer page.</Text>
    </Card>
  );
}

function Coupons({ r }: { r: ProductScanResult }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [result, setResult] = useState<api.CouponSearch | null>(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    const res = await api.findCoupons(r);
    setLoading(false);
    if (res.error) {
      Alert.alert('Coupons', res.error);
      return;
    }
    setResult(res);
  };

  const open = (url: string, track = true) => {
    const link = track ? getAffiliateUrl(url) : url;
    if (link === '#') return;
    Linking.openURL(link).catch(() => WebBrowser.openBrowserAsync(link));
  };

  return (
    <Card style={{ gap: 12 }}>
      <SectionTitle>Coupons & deals</SectionTitle>
      {result === null ? (
        <SecondaryButton
          title={loading ? 'Searching the web…' : 'Find coupons'}
          onPress={load}
          disabled={loading}
          icon={loading ? <ActivityIndicator color={colors.textMuted} /> : <Ionicons name="pricetags-outline" size={18} color={colors.textMuted} />}
        />
      ) : (
        <>
          {result.coupons.length === 0 ? (
            <Text style={[styles.body, { color: colors.textMuted }]}>
              {result.searched ? 'No current coupons found for this item. Try a search below.' : 'Coupon search is unavailable right now. Try a search below.'}
            </Text>
          ) : (
            result.coupons.map((c, i) => (
              <Pressable
                key={i}
                onPress={() => open(c.sourceUrl)}
                style={({ pressed }) => [styles.storeRow, i > 0 && styles.divider, pressed && { opacity: 0.6 }]}
                accessibilityRole="link"
              >
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={[styles.subhead, { color: colors.pink400, fontSize: 12 }]}>{c.store}</Text>
                  <Text style={styles.storeName}>{c.title}</Text>
                  {c.code ? (
                    <Text selectable style={styles.code} accessibilityHint="Long-press to copy the code">
                      {c.code}
                    </Text>
                  ) : null}
                  <Text style={styles.meta}>{`${c.expires ? `Ends ${c.expires} · ` : ''}Found on ${c.sourceDomain}`}</Text>
                </View>
                <Ionicons name="open-outline" size={18} color={colors.textMuted} />
              </Pressable>
            ))
          )}
          {result.links.length ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {result.links.map((l) => (
                <Pressable key={l.url} onPress={() => open(l.url, false)} style={styles.chip} accessibilityRole="link">
                  <Text style={styles.chipText}>{l.label}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          <Text style={[styles.disclaimer, { textAlign: 'left' }]}>
            {`Coupons are found on the web and aren't guaranteed. Check the terms at the store.${result.coupons.some((c) => c.code) ? ' Long-press a code to copy it.' : ''}${hasAffiliateIds() ? ' Some links may earn us a commission.' : ''}`}
          </Text>
        </>
      )}
    </Card>
  );
}

function makeStyles(colors: ColorPalette) {
  return StyleSheet.create({
    code: { alignSelf: 'flex-start', color: colors.pink400, fontSize: 15, fontWeight: '800', letterSpacing: 1, borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.pink400, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4, overflow: 'hidden', fontFamily: 'Menlo' },
    screen: { flex: 1, backgroundColor: colors.ink950 },
    thumb: { width: 76, height: 76, borderRadius: 18, backgroundColor: colors.ink800 },
    name: { color: colors.text, fontSize: 22, fontWeight: '800', letterSpacing: -0.3 },
    meta: { color: colors.textMuted, fontSize: 14, marginTop: 3 },
    ratingRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 5 },
    ratingText: { color: colors.textMuted, fontSize: 13, fontWeight: '600' },
    identRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: -4 },
    identText: { color: colors.textMuted, fontSize: 13 },
    verdict: { borderRadius: radius.xl, padding: 20, gap: 8 },
    verdictLabel: { color: '#fff', fontSize: 24, fontWeight: '800' },
    verdictAdvice: { color: 'rgba(255,255,255,0.9)', fontSize: 15, lineHeight: 21 },
    priceRow: { flexDirection: 'row', gap: 12, marginTop: 10, alignItems: 'flex-end' },
    statLabel: { color: 'rgba(255,255,255,0.75)', fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 },
    statLabelDark: { color: colors.textMuted, fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 },
    statValue: { color: '#fff', fontSize: 20, fontWeight: '800', marginTop: 2, fontVariant: ['tabular-nums'] },
    unitPrice: { color: colors.textMuted, fontSize: 13, fontWeight: '600', textAlign: 'center', marginTop: -6 },
    disclaimer: { color: colors.textFaint, fontSize: 12, lineHeight: 17, textAlign: 'center' },
    body: { color: colors.text, fontSize: 15, lineHeight: 22 },
    specRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 16, paddingVertical: 10 },
    specLabel: { color: colors.textMuted, fontSize: 14, flexShrink: 0 },
    specValue: { color: colors.text, fontSize: 14, fontWeight: '600', flex: 1, textAlign: 'right' },
    divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    storeRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
    storeName: { color: colors.text, fontSize: 16, fontWeight: '700' },
    storePrice: { color: colors.text, fontSize: 17, fontWeight: '800', fontVariant: ['tabular-nums'] },
    track: { height: 10, borderRadius: 5, overflow: 'hidden' },
    marker: { position: 'absolute', width: 6, height: 20, marginLeft: -3, borderRadius: 3, backgroundColor: '#fff', top: 0, borderWidth: 1.5, borderColor: colors.text },
    rangeValue: { color: colors.text, fontSize: 16, fontWeight: '700', marginTop: 2, fontVariant: ['tabular-nums'] },
    subhead: { fontSize: 14, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.5 },
    bullet: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
    bulletText: { color: colors.text, fontSize: 15, lineHeight: 21, flex: 1 },
    priceInput: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.ink800, borderRadius: radius.md, paddingHorizontal: 14, height: 56, borderWidth: 1, borderColor: colors.line },
    qBubble: { alignSelf: 'flex-end', backgroundColor: colors.pink700, borderRadius: 16, borderBottomRightRadius: 4, paddingHorizontal: 14, paddingVertical: 9, maxWidth: '85%' },
    qText: { color: '#fff', fontSize: 15 },
    chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, backgroundColor: colors.ink800, borderWidth: 1, borderColor: colors.line },
    chipText: { color: colors.text, fontSize: 13, fontWeight: '600' },
    askRow: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.ink800, borderRadius: radius.md, paddingLeft: 14, paddingRight: 8, height: 50, borderWidth: 1, borderColor: colors.line },
  });
}
