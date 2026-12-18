import AsyncStorage from '@react-native-async-storage/async-storage';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { OfflineQueueBanner } from '../components/OfflineQueueBanner';
import { ScanRow } from '../components/ScanRow';
import { cyberMondayLabel, isBlackFridayWeek } from '../lib/blackFriday';
import { useIap } from '../lib/iap';
import { useApp } from '../lib/store';
import { summarizeYardSale } from '../lib/yardSale';
import { radius, type ColorPalette } from '../lib/theme';
import { useTheme } from '../lib/themeContext';
import { useRunScan } from '../lib/useRunScan';

const SAMPLES = [
  { name: 'Sony WH-1000XM5 Wireless Headphones', brand: 'Sony', category: 'Audio', img: require('../../assets/img/headphones.jpg') },
  { name: 'Nike Air Jordan 1 Retro High OG', brand: 'Nike', category: 'Footwear', img: require('../../assets/img/sneakers.jpg') },
  { name: "De'Longhi Dedica Deluxe Espresso Machine", brand: "De'Longhi", category: 'Kitchen', img: require('../../assets/img/espresso.jpg') },
  { name: 'KitchenAid Artisan Series 5-Quart Stand Mixer', brand: 'KitchenAid', category: 'Home & Kitchen', img: require('../../assets/img/mixer.jpg') },
];

export default function Home() {
  const insets = useSafeAreaInsets();
  const { history, trip, yard, flips, queue, usage, user, config, removeQueued, syncQueue } = useApp();
  const { colors, isDark, toggle } = useTheme();
  const styles = useMemo(() => makeStyles(colors, isDark), [colors, isDark]);
  const { run, busy } = useRunScan();
  const iap = useIap();
  const recent = history.slice(0, 5);
  const [bfHidden, setBfHidden] = useState(true);
  const [hiddenHits, setHiddenHits] = useState<string[]>([]);
  const bfYear = String(new Date().getFullYear());
  useEffect(() => {
    AsyncStorage.getItem('ss_bf_banner_dismissed').then((v) => setBfHidden(v === bfYear)).catch(() => setBfHidden(false));
  }, [bfYear]);
  const showBf = isBlackFridayWeek() && !bfHidden;
  const priceHit = history.find(
    (item) =>
      !hiddenHits.includes(item.id) &&
      typeof item.targetPrice === 'number' &&
      typeof item.scanResult.goodPrice === 'number' &&
      item.scanResult.goodPrice <= item.targetPrice,
  );
  const yardSummary = summarizeYardSale(yard);
  const [syncing, setSyncing] = useState(false);
  const syncNow = async () => {
    setSyncing(true);
    try {
      await syncQueue();
    } finally {
      setSyncing(false);
    }
  };

  const usageText = usage
    ? usage.isPro
      ? 'Pro · Unlimited scans'
      : usage.remaining !== null && usage.limit !== null
        ? `${usage.remaining} of ${usage.limit} free scans left today`
        : null
    : null;

  return (
    <View style={{ flex: 1, backgroundColor: colors.ink950 }}>
      {/* Compact Header */}
      <View style={[styles.header, { paddingTop: insets.top + 6 }]}>
        <View style={styles.brand}>
          <View style={styles.logo}>
            <Ionicons name="barcode-outline" size={20} color="#fff" />
          </View>
          <Text style={styles.brandText}>
            Swift<Text style={{ color: colors.pink600 }}>Scan</Text>
          </Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          <HeaderButton icon={isDark ? 'sunny-outline' : 'moon-outline'} label={isDark ? 'Switch to light mode' : 'Switch to dark mode'} onPress={toggle} />
          {config?.accounts?.enabled !== false ? (
            <HeaderButton icon={user ? 'person' : 'person-outline'} label="Account" onPress={() => router.push('/account')} active={!!user} />
          ) : null}
          <HeaderButton icon="cart-outline" label="Cart Check" onPress={() => router.push('/trip')} badge={trip.length} active={trip.length > 0} />
          <HeaderButton icon="pricetags-outline" label="Deals" onPress={() => router.push('/deals')} />
          <HeaderButton icon="time-outline" label="History" onPress={() => router.push('/history')} />
        </View>
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: insets.bottom + 110, gap: 16 }}>
        <OfflineQueueBanner items={queue} syncing={syncing} onSync={() => { void syncNow(); }} onRemove={removeQueued} />
        {showBf ? (
          <View style={styles.bfBanner}>
            <Pressable
              onPress={() => {
                setBfHidden(true);
                AsyncStorage.setItem('ss_bf_banner_dismissed', bfYear).catch(() => {});
              }}
              hitSlop={8}
              accessibilityLabel="Dismiss"
              style={{ position: 'absolute', right: 10, top: 10 }}
            >
              <Ionicons name="close" size={18} color={colors.textMuted} />
            </Pressable>
            <Text style={styles.tripTitle}>Black Friday? Check the deal before you buy.</Text>
            <Text style={styles.tripSub}>
              {`Scan an item or search its name, then type the tag price. SwiftScan compares the sale, and the crossed-out "was" price, with its own estimate. Watch a price to get an email if it drops by Cyber Monday (${cyberMondayLabel()}).`}
            </Text>
            <Pressable onPress={() => router.push('/deal')} accessibilityRole="button">
              <Text style={styles.goPro}>Is this deal real?</Text>
            </Pressable>
          </View>
        ) : null}
        {priceHit ? (
          <View style={styles.bfBanner}>
            <Pressable onPress={() => router.push({ pathname: '/result', params: { id: priceHit.id } })} accessibilityRole="button">
              <Text style={styles.tripTitle}>{`${priceHit.scanResult.productName} is at your target`}</Text>
              <Text style={styles.tripSub}>
                {`The estimated good price is $${priceHit.scanResult.goodPrice}, at or below your $${priceHit.targetPrice} target. Estimates, not live store prices.`}
              </Text>
            </Pressable>
            <Pressable onPress={() => setHiddenHits((ids) => [...ids, priceHit.id])} hitSlop={8}>
              <Text style={styles.goPro}>Dismiss</Text>
            </Pressable>
          </View>
        ) : null}
        {usageText ? (
          <View style={styles.usagePill}>
            <View style={[styles.dot, usage?.isPro ? { backgroundColor: colors.pink600 } : null]} />
            <Text style={styles.usageText}>{usageText}</Text>
            {iap.available && !usage?.isPro ? (
              <Pressable
                onPress={() =>
                  router.push({
                    pathname: '/pro',
                    params: usage?.remaining === 0 ? { limit: '1' } : recent[0] ? { name: recent[0].scanResult.productName } : {},
                  })
                }
                hitSlop={10}
                accessibilityRole="button"
                style={{ marginLeft: 'auto' }}
              >
                <Text style={styles.goPro}>Go Pro</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {/* Quick Actions Utility Card */}
        <View style={styles.actionCard}>
          <Text style={styles.actionTitle}>Check a price</Text>
          <Text style={styles.actionSub}>Scan a barcode or photo, search by name, or snap an entire shelf or receipt.</Text>

          <Pressable
            onPress={() => router.push('/scan')}
            accessibilityRole="button"
            style={({ pressed }) => [styles.primaryBtn, pressed && { opacity: 0.9, transform: [{ scale: 0.99 }] }]}
          >
            <Ionicons name="camera-outline" size={21} color="#fff" />
            <Text style={styles.primaryText}>Scan barcode or photo</Text>
          </Pressable>

          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Pressable
              onPress={() => router.push('/search')}
              accessibilityRole="button"
              style={({ pressed }) => [styles.secondaryBtn, pressed && { backgroundColor: colors.ink700 }]}
            >
              <Ionicons name="search-outline" size={18} color={colors.pink600} />
              <Text style={styles.secondaryText}>Search name</Text>
            </Pressable>
            <Pressable
              onPress={() => router.push('/shelf')}
              accessibilityRole="button"
              style={({ pressed }) => [styles.secondaryBtn, pressed && { backgroundColor: colors.ink700 }]}
            >
              <Ionicons name="receipt-outline" size={18} color={colors.pink600} />
              <Text style={styles.secondaryText}>Shelf / receipt</Text>
            </Pressable>
          </View>
          <Pressable
            onPress={() => router.push('/receipts')}
            accessibilityRole="button"
            style={({ pressed }) => [styles.secondaryBtn, { flex: 0 }, pressed && { backgroundColor: colors.ink700 }]}
          >
            <Ionicons name="calendar-outline" size={18} color={colors.pink600} />
            <Text style={styles.secondaryText}>Receipts & deadlines</Text>
          </Pressable>
          <Pressable
            onPress={() => router.push('/yard')}
            accessibilityRole="button"
            style={({ pressed }) => [styles.secondaryBtn, { flex: 0 }, pressed && { backgroundColor: colors.ink700 }]}
          >
            <Ionicons name="pricetags-outline" size={18} color={colors.pink600} />
            <Text style={styles.secondaryText}>Yard sale list</Text>
          </Pressable>
          <Pressable
            onPress={() => router.push('/flips')}
            accessibilityRole="button"
            style={({ pressed }) => [styles.secondaryBtn, { flex: 0 }, pressed && { backgroundColor: colors.ink700 }]}
          >
            <Ionicons name="wallet-outline" size={18} color={colors.pink600} />
            <Text style={styles.secondaryText}>{flips.length ? `My Flips · ${flips.length}` : 'My Flips'}</Text>
          </Pressable>
          <Pressable
            onPress={() => router.push('/flip-compare')}
            accessibilityRole="button"
            style={({ pressed }) => [styles.secondaryBtn, { flex: 0 }, pressed && { backgroundColor: colors.ink700 }]}
          >
            <Ionicons name="git-compare-outline" size={18} color={colors.pink600} />
            <Text style={styles.secondaryText}>Compare items</Text>
          </Pressable>
          <Pressable
            onPress={() => router.push('/deal')}
            accessibilityRole="button"
            style={({ pressed }) => [styles.secondaryBtn, { flex: 0 }, pressed && { backgroundColor: colors.ink700 }]}
          >
            <Ionicons name="pricetag-outline" size={18} color={colors.pink600} />
            <Text style={styles.secondaryText}>Is this sale real?</Text>
          </Pressable>
        </View>

        {/* Active Cart Check Shortcut */}
        {trip.length > 0 ? (
          <Pressable
            onPress={() => router.push('/trip')}
            accessibilityRole="button"
            style={({ pressed }) => [styles.tripBanner, pressed && { opacity: 0.85 }]}
          >
            <View style={styles.tripIcon}>
              <Ionicons name="cart" size={18} color={colors.pink600} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.tripTitle}>{`Cart Check · ${trip.length} ${trip.length === 1 ? 'item' : 'items'}`}</Text>
              <Text style={styles.tripSub}>Compare your shelf total against estimated online prices</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
          </Pressable>
        ) : null}

        {yard.length > 0 ? (
          <Pressable
            onPress={() => router.push('/yard')}
            accessibilityRole="button"
            style={({ pressed }) => [styles.tripBanner, pressed && { opacity: 0.85 }]}
          >
            <View style={styles.tripIcon}>
              <Ionicons name="pricetags" size={18} color={colors.pink600} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.tripTitle}>{`Yard sale · ${yardSummary.itemCount} ${yardSummary.itemCount === 1 ? 'item' : 'items'}`}</Text>
              <Text style={styles.tripSub}>
                {yardSummary.fairTotal == null
                  ? 'Fair total unknown'
                  : `Fair total $${yardSummary.fairTotal.toFixed(2)}${yardSummary.unknownCount > 0 ? ' · unknown prices left out' : ''}`}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
          </Pressable>
        ) : null}

        {/* Recent Scans */}
        {recent.length > 0 ? (
          <View style={{ gap: 10 }}>
            <SectionHeading title="Recent checks" action={{ label: 'See all', onPress: () => router.push('/history') }} />
            {recent.map((item) => (
              <ScanRow key={item.id} item={item} />
            ))}
          </View>
        ) : null}

        {/* Sample Products */}
        <View style={{ gap: 10 }}>
          <SectionHeading title={recent.length > 0 ? 'Try an example' : 'Examples to try'} hint="Tap an item to preview how a price check looks." />
          <View style={styles.grid}>
            {SAMPLES.map((p) => (
              <Pressable
                key={p.name}
                disabled={busy}
                onPress={() => run({ textQuery: p.name }, 'preset', { replace: false })}
                style={({ pressed }) => [styles.sample, pressed && { borderColor: colors.pink600 }]}
                accessibilityRole="button"
                accessibilityLabel={`Check the price of ${p.name}`}
              >
                <View style={styles.sampleImgWrap}>
                  <Image source={p.img} style={StyleSheet.absoluteFill} contentFit="cover" />
                  <View style={styles.catPill}>
                    <Text style={styles.catText}>{p.category}</Text>
                  </View>
                </View>
                <Text style={styles.sampleBrand}>{p.brand.toUpperCase()}</Text>
                <Text style={styles.sampleName} numberOfLines={2}>
                  {p.name}
                </Text>
                <View style={styles.sampleFoot}>
                  <Text style={styles.sampleLink}>{busy ? 'Checking…' : 'Check price'}</Text>
                  <Ionicons name="arrow-forward" size={14} color={colors.pink600} />
                </View>
              </Pressable>
            ))}
          </View>
        </View>
      </ScrollView>

      {/* Sticky Scan Bar */}
      <View style={[styles.sticky, { paddingBottom: insets.bottom + 10 }]}>
        <Pressable
          onPress={() => router.push('/scan')}
          accessibilityRole="button"
          style={({ pressed }) => [styles.primaryBtn, pressed && { opacity: 0.9 }]}
        >
          <Ionicons name="camera-outline" size={21} color="#fff" />
          <Text style={styles.primaryText}>Scan an item</Text>
        </Pressable>
      </View>
    </View>
  );
}

function HeaderButton({
  icon,
  label,
  onPress,
  active,
  badge,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
  active?: boolean;
  badge?: number;
}) {
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => makeStyles(colors, isDark), [colors, isDark]);
  return (
    <Pressable onPress={onPress} accessibilityLabel={label} hitSlop={4} style={({ pressed }) => [styles.headerBtn, pressed && { backgroundColor: colors.ink800 }]}>
      <Ionicons name={icon} size={18} color={active ? (isDark ? colors.pink400 : colors.pink600) : colors.text} />
      {badge && badge > 0 ? (
        <View style={styles.headerBadge}>
          <Text style={styles.headerBadgeText}>{badge > 9 ? '9+' : badge}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

function SectionHeading({ title, hint, action }: { title: string; hint?: string; action?: { label: string; onPress: () => void } }) {
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => makeStyles(colors, isDark), [colors, isDark]);
  return (
    <View style={{ marginTop: 4, gap: 3 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={styles.h2}>{title}</Text>
        {action ? (
          <Pressable onPress={action.onPress} hitSlop={10}>
            <Text style={{ color: isDark ? colors.pink400 : colors.pink600, fontWeight: '700', fontSize: 14 }}>{action.label}</Text>
          </Pressable>
        ) : null}
      </View>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

function makeStyles(colors: ColorPalette, isDark: boolean) {
  return StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
    backgroundColor: colors.ink950,
  },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  logo: { width: 36, height: 36, borderRadius: 10, backgroundColor: colors.pink600, alignItems: 'center', justifyContent: 'center' },
  brandText: { color: colors.text, fontSize: 20, fontWeight: '900', letterSpacing: -0.5 },
  headerBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.ink900,
    borderWidth: 1,
    borderColor: colors.line,
  },
  headerBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: colors.pink600,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  headerBadgeText: { color: '#fff', fontSize: 10, fontWeight: '800' },
  usagePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    height: 44,
    borderRadius: 12,
    backgroundColor: colors.ink900,
    borderWidth: 1,
    borderColor: colors.line,
  },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.emerald },
  goPro: { color: colors.pink600, fontSize: 13, fontWeight: '800', textDecorationLine: 'underline' },
  usageText: { color: colors.text, fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'] },
  actionCard: {
    backgroundColor: colors.ink900,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 18,
    gap: 12,
  },
  actionTitle: { color: colors.text, fontSize: 22, fontWeight: '900', letterSpacing: -0.4 },
  actionSub: { color: colors.textMuted, fontSize: 14, lineHeight: 20, marginTop: -4 },
  primaryBtn: {
    height: 54,
    borderRadius: radius.md,
    backgroundColor: colors.pink600,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
  },
  primaryText: { color: '#fff', fontSize: 16, fontWeight: '800' },
  secondaryBtn: {
    flex: 1,
    height: 48,
    borderRadius: radius.md,
    backgroundColor: colors.ink800,
    borderWidth: 1,
    borderColor: colors.line,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  secondaryText: { color: colors.text, fontSize: 14, fontWeight: '700' },
  bfBanner: {
    backgroundColor: isDark ? 'rgba(190,24,93,0.16)' : 'rgba(190,24,93,0.08)',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(244,114,182,0.35)' : 'rgba(190,24,93,0.25)',
    padding: 14,
    gap: 6,
  },
  tripBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.ink900,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 14,
  },
  tripIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: 'rgba(190,24,93,0.10)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tripTitle: { color: colors.text, fontSize: 15, fontWeight: '800' },
  tripSub: { color: colors.textMuted, fontSize: 12, marginTop: 1 },
  h2: { color: colors.text, fontSize: 18, fontWeight: '800', letterSpacing: -0.3 },
  hint: { color: colors.textMuted, fontSize: 13 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 12 },
  sample: {
    width: '48.5%',
    backgroundColor: colors.ink900,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 8,
    paddingBottom: 12,
  },
  sampleImgWrap: { aspectRatio: 1, borderRadius: 10, overflow: 'hidden', backgroundColor: colors.ink800 },
  catPill: {
    position: 'absolute',
    top: 8,
    left: 8,
    backgroundColor: 'rgba(20,20,19,0.75)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  catText: { color: '#fff', fontSize: 10, fontWeight: '700' },
  sampleBrand: { color: colors.textFaint, fontSize: 10, fontWeight: '800', letterSpacing: 0.8, marginTop: 10, marginHorizontal: 4 },
  sampleName: { color: colors.text, fontSize: 13, fontWeight: '700', lineHeight: 18, marginTop: 2, marginHorizontal: 4, minHeight: 36 },
  sampleFoot: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 8,
    paddingTop: 8,
    marginHorizontal: 4,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
  },
  sampleLink: { color: colors.pink600, fontSize: 12, fontWeight: '700' },
  sticky: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 16,
    paddingTop: 10,
    backgroundColor: isDark ? 'rgba(17,18,20,0.95)' : 'rgba(247,246,243,0.95)',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
  },
});
}
