import { RewardedScans } from '../components/RewardedScans';
import { ManagePro } from '../components/ManagePro';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Card, PrimaryButton, SecondaryButton } from '../components/ui';
import { SITE_URL } from '../lib/api';
import { BF_PROMO, FRIEND_CODE, isPromoActive } from '../lib/blackFriday';
import { useIap } from '../lib/iap';
import { useApp } from '../lib/store';
import { type ColorPalette } from '../lib/theme';
import { useTheme } from '../lib/themeContext';

const APPLE_EULA = 'https://www.apple.com/legal/internet-services/itunes/dev/stdeula/';

const PERKS: { icon: React.ComponentProps<typeof Ionicons>['name']; title: string; body: string }[] = [
  { icon: 'infinite', title: 'Unlimited scans', body: 'No daily limit on barcode, photo and name searches.' },
  { icon: 'pricetags', title: 'Yard sale lists', body: 'Scan a table of items into one list with fair prices and a running total.' },
  { icon: 'calculator-outline', title: 'Flip calculator', body: 'Fees, profit, and a buy, negotiate, or pass call. Export the haul as a CSV.' },
  { icon: 'notifications', title: 'More price alerts', body: 'Watch up to 25 items and get an email when the price drops.' },
  { icon: 'phone-portrait', title: 'On every device', body: 'Pro follows your account to the website and any phone you sign in on.' },
];

export default function ProScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ limit?: string; name?: string }>();
  const { user, usage } = useApp();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { available, product, monthlyProduct, annualProduct, loadingProduct, busy, buy, restore } = useIap();
  const [plan, setPlan] = useState<'annual' | 'monthly'>('annual');
  const isPro = !!(user?.isPro || usage?.isPro);
  const atLimit = params.limit === '1' || usage?.remaining === 0;
  const scannedName = typeof params.name === 'string' ? params.name : '';
  const hasAnnual = !!(monthlyProduct && annualProduct);
  const selected = hasAnnual ? (plan === 'annual' ? annualProduct : monthlyProduct) : product ?? annualProduct;
  const isAnnual = !!selected && selected.id === annualProduct?.id;
  const price = selected?.displayPrice;
  const savingsPct =
    hasAnnual &&
    typeof monthlyProduct?.price === 'number' &&
    Number.isFinite(monthlyProduct.price) &&
    monthlyProduct.price > 0 &&
    typeof annualProduct?.price === 'number' &&
    Number.isFinite(annualProduct.price) &&
    annualProduct.price > 0 &&
    annualProduct.price < monthlyProduct.price * 12
      ? Math.round((1 - annualProduct.price / (monthlyProduct.price * 12)) * 100)
      : null;

  const open = (url: string) => WebBrowser.openBrowserAsync(url);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.ink950 }} contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 30, gap: 18 }}>
      {!atLimit && scannedName ? (
        <Card style={{ gap: 4 }}>
          <Text style={{ color: colors.pink600, fontSize: 11, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase' }}>Just scanned</Text>
          <Text style={styles.perkTitle}>{scannedName}</Text>
        </Card>
      ) : null}
      <View style={styles.hero}>
        <Text style={styles.heroTitle}>{atLimit ? "You've hit today's free scan limit" : 'Unlimited scans with SwiftScan Pro'}</Text>
        <Text style={styles.heroBody}>
          {atLimit
            ? `You get ${usage?.limit ?? 5} free scans a day. They reset tomorrow, or Pro removes the limit.`
            : 'Check every price you want, as often as you want.'}
        </Text>
      </View>

      {atLimit && !isPro ? <RewardedScans /> : null}

      {!isPro && isPromoActive() ? (
        <Card style={{ gap: 10 }}>
          <Text style={{ color: colors.pink600, fontWeight: '800', fontSize: 15 }}>Black Friday offer</Text>
          <Text style={styles.muted}>
            {`New and returning subscribers: ${BF_PROMO.price} for the first month with code ${BF_PROMO.code} (then the regular price). Ends Dec 1.`}
          </Text>
          <SecondaryButton title={`Redeem ${BF_PROMO.code}`} onPress={() => Linking.openURL(BF_PROMO.url)} />
        </Card>
      ) : null}

      <Card style={{ gap: 16 }}>
        {PERKS.map((p) => (
          <View key={p.title} style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
            <Ionicons name={p.icon} size={22} color={colors.pink400} style={{ marginTop: 1 }} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.perkTitle}>{p.title}</Text>
              <Text style={styles.muted}>{p.body}</Text>
            </View>
          </View>
        ))}
      </Card>

      <Card style={{ gap: 10 }}>
        <Text style={styles.perkTitle}>Give a friend a free trial</Text>
        <Text style={styles.muted}>Send a link that gives a friend 3 free days of SwiftScan Pro. It works for people who have not subscribed before.</Text>
        <SecondaryButton
          title="Share a free trial"
          onPress={() => Share.share({ message: `Try SwiftScan Pro free for 3 days (it checks if a price is a good deal): ${FRIEND_CODE.url}` })}
          icon={<Ionicons name="gift-outline" size={18} color={colors.textMuted} />}
        />
      </Card>

      {isPro ? (
        <Card style={{ gap: 12 }}>
          <Text style={styles.perkTitle}>You have SwiftScan Pro</Text>
          <ManagePro user={user} />
        </Card>
      ) : !available ? (
        <Card>
          <Text style={styles.muted}>{"Pro isn't available to buy in the app right now."}</Text>
        </Card>
      ) : !user ? (
        <View style={{ gap: 10 }}>
          {monthlyProduct || annualProduct ? (
            <View style={styles.planGrid}>
              {annualProduct ? (
                <View style={styles.planCard}>
                  <Text style={styles.planName}>Annual</Text>
                  <Text style={styles.planPrice}>{`${annualProduct.displayPrice}/year`}</Text>
                </View>
              ) : null}
              {monthlyProduct ? (
                <View style={styles.planCard}>
                  <Text style={styles.planName}>Monthly</Text>
                  <Text style={styles.planPrice}>{`${monthlyProduct.displayPrice}/month`}</Text>
                </View>
              ) : null}
            </View>
          ) : loadingProduct ? (
            <ActivityIndicator color={colors.pink400} style={{ paddingVertical: 12 }} />
          ) : null}
          <PrimaryButton title="Sign in to subscribe" onPress={() => router.push('/account')} icon={<Ionicons name="mail-outline" size={18} color="#fff" />} />
          <Text style={[styles.muted, { textAlign: 'center' }]}>
            Pro belongs to your SwiftScan account, so it works on the website and every device you sign in on. Sign-in is a one-time email code, no password.
          </Text>
          <SecondaryButton title="Restore purchases" onPress={restore} disabled={busy} />
        </View>
      ) : (
        <View style={{ gap: 10 }}>
          {hasAnnual && annualProduct && monthlyProduct ? (
            <View style={styles.planGrid} accessibilityRole="radiogroup">
              <Pressable
                onPress={() => setPlan('annual')}
                accessibilityRole="radio"
                accessibilityState={{ selected: plan === 'annual' }}
                style={[styles.planCard, plan === 'annual' && styles.planCardActive]}
              >
                <View style={styles.planTop}>
                  <Text style={styles.planName}>Annual</Text>
                  {savingsPct ? (
                    <View style={styles.saveBadge}>
                      <Text style={styles.saveText}>{`Save ${savingsPct}%`}</Text>
                    </View>
                  ) : null}
                </View>
                <Text style={styles.planPrice}>{`${annualProduct.displayPrice}/year`}</Text>
              </Pressable>
              <Pressable
                onPress={() => setPlan('monthly')}
                accessibilityRole="radio"
                accessibilityState={{ selected: plan === 'monthly' }}
                style={[styles.planCard, plan === 'monthly' && styles.planCardActive]}
              >
                <Text style={styles.planName}>Monthly</Text>
                <Text style={styles.planPrice}>{`${monthlyProduct.displayPrice}/month`}</Text>
              </Pressable>
            </View>
          ) : null}
          {loadingProduct && !selected ? (
            <ActivityIndicator color={colors.pink400} style={{ paddingVertical: 18 }} />
          ) : (
            <PrimaryButton
              title={price ? `Subscribe · ${price}/${isAnnual ? 'year' : 'month'}` : 'Subscribe'}
              onPress={() => buy(selected?.id)}
              loading={busy}
              disabled={!selected}
            />
          )}
          {!loadingProduct && !selected ? (
            <Text style={[styles.muted, { textAlign: 'center' }]}>{"Couldn't load the subscription from the App Store. Check your connection and try again later."}</Text>
          ) : null}
          <SecondaryButton title="Restore purchases" onPress={restore} disabled={busy} />
        </View>
      )}

      {!isPro && available ? (
        <Text style={styles.fine}>
          {`SwiftScan Pro is ${isAnnual ? 'an annual' : 'a monthly'} auto-renewing subscription${price ? ` for ${price} per ${isAnnual ? 'year' : 'month'}` : ''}. Payment is charged to your Apple ID when you confirm. It renews automatically unless you cancel at least 24 hours before the end of the current period, and your account is charged for renewal within 24 hours before the period ends. Manage or cancel anytime in your Apple ID subscription settings. Free users keep 5 scans a day.`}
        </Text>
      ) : null}

      <View style={styles.links}>
        <Pressable onPress={() => open(APPLE_EULA)} hitSlop={8} accessibilityRole="link">
          <Text style={styles.link}>Terms of Use (EULA)</Text>
        </Pressable>
        <Text style={styles.fine}>·</Text>
        <Pressable onPress={() => open(SITE_URL + '/terms')} hitSlop={8} accessibilityRole="link">
          <Text style={styles.link}>Terms</Text>
        </Pressable>
        <Text style={styles.fine}>·</Text>
        <Pressable onPress={() => open(SITE_URL + '/privacy')} hitSlop={8} accessibilityRole="link">
          <Text style={styles.link}>Privacy Policy</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

function makeStyles(colors: ColorPalette) {
  return StyleSheet.create({
    hero: { borderRadius: 24, padding: 22, gap: 6, backgroundColor: colors.pink600 },
    heroTitle: { color: '#fff', fontSize: 28, fontWeight: '800', letterSpacing: -0.4 },
    heroBody: { color: 'rgba(255,255,255,0.9)', fontSize: 16, lineHeight: 22 },
    perkTitle: { color: colors.text, fontSize: 16, fontWeight: '700' },
    muted: { color: colors.textMuted, fontSize: 14, lineHeight: 20 },
    fine: { color: colors.textFaint, fontSize: 12, lineHeight: 17 },
    links: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 },
    link: { color: colors.textMuted, fontSize: 13, textDecorationLine: 'underline' },
    planGrid: { flexDirection: 'row', gap: 10 },
    planCard: {
      flex: 1,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.ink900,
      padding: 14,
      gap: 4,
    },
    planCardActive: { borderColor: colors.pink400, backgroundColor: 'rgba(219,39,119,0.12)' },
    planTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
    planName: { color: colors.text, fontSize: 14, fontWeight: '800' },
    planPrice: { color: colors.textMuted, fontSize: 13, fontWeight: '600' },
    saveBadge: { borderRadius: 999, backgroundColor: 'rgba(16,185,129,0.18)', paddingHorizontal: 7, paddingVertical: 2 },
    saveText: { color: colors.emerald, fontSize: 11, fontWeight: '800' },
  });
}
