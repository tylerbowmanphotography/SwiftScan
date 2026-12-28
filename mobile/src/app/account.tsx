import { ManagePro } from '../components/ManagePro';
import Ionicons from '@expo/vector-icons/Ionicons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useMemo, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { Card, PrimaryButton, SecondaryButton } from '../components/ui';
import { AssistantKeys } from '../components/AssistantKeys';
import * as api from '../lib/api';
import { useIap } from '../lib/iap';
import { useApp } from '../lib/store';
import { radius, type ColorPalette } from '../lib/theme';
import { useTheme } from '../lib/themeContext';

const REF_KEY = 'ss_ref';

export default function AccountScreen() {
  const { user, usage, config, refreshConfig, signOut } = useApp();
  const { colors, mode, setMode } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const iap = useIap();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refCode, setRefCode] = useState('');
  const [referral, setReferral] = useState<api.ReferralStatus | null>(null);
  const [referralEmail, setReferralEmail] = useState<string | null>(null);
  const [refNote, setRefNote] = useState<string | null>(null);
  const shownReferral = user && referralEmail === user.email ? referral : null;

  useEffect(() => {
    AsyncStorage.getItem(REF_KEY).then((v) => {
      if (v) setRefCode(v);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!user) return;
    let live = true;
    const email = user.email;
    api.fetchReferral().then((row) => {
      if (!live) return;
      setReferral(row);
      setReferralEmail(email);
    });
    return () => {
      live = false;
    };
  }, [user]);

  const sendCode = async () => {
    const e = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(e)) return setError('Enter a valid email address.');
    setBusy(true);
    setError(null);
    const r = await api.requestCode(e);
    setBusy(false);
    if (r.ok) setStep('code');
    else setError(r.error || 'Could not send the code.');
  };

  const verify = async () => {
    setBusy(true);
    setError(null);
    const stored = refCode.trim() || (await AsyncStorage.getItem(REF_KEY)) || '';
    const r = await api.verifyCode(email.trim(), code.trim(), stored || undefined);
    if (r.ok) {
      await refreshConfig();
      setBusy(false);
      router.back();
    } else {
      setBusy(false);
      setError(r.error || 'Could not verify the code.');
    }
  };

  const confirmDelete = () =>
    Alert.alert(
      'Delete your account?',
      `This permanently deletes ${user?.email ?? 'your account'}, your synced scans and price alerts${user?.isPro ? ', and cancels a Pro subscription bought on the website' : ''}. Scans saved on this phone stay here. This can't be undone.${user?.isPro ? '\n\nIf you subscribed on iPhone, also cancel it in Settings > your name > Subscriptions; deleting your account does not stop App Store billing.' : ''}`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete account',
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            const r = await api.deleteAccount();
            setBusy(false);
            if (!r.ok) return Alert.alert("Couldn't delete account", r.error);
            await refreshConfig();
            Alert.alert('Account deleted', 'Your account and its data have been removed.');
            router.back();
          },
        },
      ],
    );

  const confirmSignOut = () =>
    Alert.alert('Sign out?', 'Your scans stay on this phone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => signOut() },
    ]);

  const openPage = (path: string) => WebBrowser.openBrowserAsync(api.SITE_URL + path);

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.ink950 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }} keyboardShouldPersistTaps="handled">
        {user ? (
          <Card style={{ gap: 14 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Ionicons name="person-circle" size={44} color={colors.pink400} />
              <View style={{ flex: 1 }}>
                <Text style={styles.title} numberOfLines={1}>
                  {user.email}
                </Text>
                <Text style={styles.muted}>{user.isPro ? 'SwiftScan Pro · unlimited scans' : 'Free plan'}</Text>
              </View>
            </View>
            {!user.isPro && usage?.remaining != null ? <Text style={styles.muted}>{usage.remaining} free scans left today.</Text> : null}
            {user.isPro ? (
              <ManagePro user={user} />
            ) : iap.available ? (
              <PrimaryButton title="Go Pro · unlimited scans" onPress={() => router.push('/pro')} icon={<Ionicons name="sparkles" size={18} color="#fff" />} />
            ) : null}
            <Text style={styles.muted}>Your saved scans and price alerts sync with your account on the web.</Text>
            {shownReferral ? (
              <View style={{ gap: 8 }}>
                <Text style={styles.subTitle}>Give 5 scans, get 5 scans</Text>
                <Text style={styles.muted}>
                  {`Share your link. When a new person signs up with it and finishes their first price check, you both get ${shownReferral.perReferral} bonus scans. You can earn up to ${shownReferral.monthCap} a month.`}
                </Text>
                <Text style={styles.codeLine}>{shownReferral.url}</Text>
                {shownReferral.bonus > 0 ? <Text style={styles.muted}>{`${shownReferral.bonus} bonus scans left. They sit on top of today's free scans.`}</Text> : null}
                {shownReferral.status === 'pending' && shownReferral.appliedCode ? (
                  <Text style={styles.muted}>{`Code ${shownReferral.appliedCode} is saved. Bonus scans land after your first price check.`}</Text>
                ) : null}
                <Text style={styles.muted}>{`${shownReferral.monthEarned} of ${shownReferral.monthCap} referral scans earned this month.`}</Text>
                <SecondaryButton
                  title="Share referral link"
                  onPress={() => Share.share({ message: `Get 5 extra SwiftScan price checks: ${shownReferral.url}` })}
                  icon={<Ionicons name="share-outline" size={18} color={colors.textMuted} />}
                />
                {shownReferral.canApply ? (
                  <View style={{ gap: 8 }}>
                    <TextInput
                      value={refCode}
                      onChangeText={(t) => setRefCode(t.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12).toLowerCase())}
                      placeholder="Friend's code"
                      placeholderTextColor={colors.textFaint}
                      autoCapitalize="none"
                      autoCorrect={false}
                      style={styles.input}
                    />
                    <SecondaryButton
                      title="Apply code"
                      onPress={async () => {
                        setRefNote(null);
                        const r = await api.applyReferral(refCode.trim());
                        setRefNote(r.ok ? r.message || 'Referral saved.' : r.error || 'Could not save that code.');
                        if (r.ok) setReferral(await api.fetchReferral());
                      }}
                    />
                  </View>
                ) : null}
                {refNote ? <Text style={styles.muted}>{refNote}</Text> : null}
              </View>
            ) : null}
            {user.isAdmin ? <AssistantKeys /> : null}
            {user.isAdmin ? <PrimaryButton title="Owner dashboard" onPress={() => router.push('/owner')} icon={<Ionicons name="stats-chart" size={18} color="#fff" />} /> : null}
            <SecondaryButton title="Sign out" onPress={confirmSignOut} textStyle={{ color: colors.rose }} />
            <Pressable onPress={confirmDelete} disabled={busy} style={{ alignSelf: 'center', paddingVertical: 6 }} hitSlop={8} accessibilityRole="button">
              <Text style={{ color: colors.textFaint, fontSize: 14, textDecorationLine: 'underline' }}>{busy ? 'Deleting…' : 'Delete account'}</Text>
            </Pressable>
          </Card>
        ) : config?.accounts?.enabled === false ? (
          <Card>
            <Text style={styles.muted}>Accounts aren’t available right now.</Text>
          </Card>
        ) : (
          <Card style={{ gap: 14 }}>
            <Text style={styles.title}>{step === 'email' ? 'Sign in with email' : 'Check your email'}</Text>
            <Text style={styles.muted}>
              {step === 'email'
                ? "No password. We'll email you a 6-digit code. Signing in syncs your scans, turns on price-drop alerts, and unlocks Pro if you have it."
                : `Enter the 6-digit code we sent to ${email.trim()}.`}
            </Text>
            {step === 'email' ? (
              <TextInput
                value={email}
                onChangeText={setEmail}
                placeholder="you@example.com"
                placeholderTextColor={colors.textFaint}
                style={styles.input}
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
                textContentType="emailAddress"
                autoFocus
                returnKeyType="send"
                onSubmitEditing={sendCode}
              />
            ) : (
              <>
                <TextInput
                  value={code}
                  onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))}
                  placeholder="123456"
                  placeholderTextColor={colors.textFaint}
                  style={[styles.input, { letterSpacing: 8, fontSize: 24, textAlign: 'center' }]}
                  keyboardType="number-pad"
                  textContentType="oneTimeCode"
                  autoComplete="one-time-code"
                  autoFocus
                  onSubmitEditing={verify}
                />
                <TextInput
                  value={refCode}
                  onChangeText={(t) => {
                    const v = t.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12).toLowerCase();
                    setRefCode(v);
                    AsyncStorage.setItem(REF_KEY, v).catch(() => {});
                  }}
                  placeholder="Friend's code (optional)"
                  placeholderTextColor={colors.textFaint}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={styles.input}
                />
              </>
            )}
            {error ? <Text style={{ color: colors.rose, fontSize: 14 }}>{error}</Text> : null}
            {step === 'email' ? (
              <PrimaryButton title="Email me a code" onPress={sendCode} loading={busy} disabled={!email.trim()} />
            ) : (
              <>
                <PrimaryButton title="Sign in" onPress={verify} loading={busy} disabled={code.length !== 6} />
                <Pressable
                  onPress={() => {
                    setStep('email');
                    setCode('');
                    setError(null);
                  }}
                  style={{ alignSelf: 'center' }}
                  hitSlop={10}
                >
                  <Text style={{ color: colors.pink400, fontSize: 15, fontWeight: '600' }}>Use a different email</Text>
                </Pressable>
              </>
            )}
          </Card>
        )}

        <Card style={{ gap: 10 }}>
          <Text style={styles.subTitle}>Appearance</Text>
          <View style={styles.segment}>
            {(['light', 'dark'] as const).map((m) => (
              <Pressable
                key={m}
                onPress={() => setMode(m)}
                style={[styles.segBtn, mode === m && styles.segActive]}
                accessibilityRole="button"
                accessibilityState={{ selected: mode === m }}
              >
                <Text style={[styles.segText, mode === m && { color: '#fff' }]}>{m === 'light' ? 'Light' : 'Dark'}</Text>
              </Pressable>
            ))}
          </View>
        </Card>

        <View style={styles.links}>
          <Pressable onPress={() => openPage('/privacy')} hitSlop={8}>
            <Text style={styles.link}>Privacy Policy</Text>
          </Pressable>
          <Text style={styles.muted}>·</Text>
          <Pressable onPress={() => openPage('/terms')} hitSlop={8}>
            <Text style={styles.link}>Terms</Text>
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function makeStyles(colors: ColorPalette) {
  return StyleSheet.create({
    title: { color: colors.text, fontSize: 20, fontWeight: '800' },
    subTitle: { color: colors.text, fontSize: 16, fontWeight: '700' },
    muted: { color: colors.textMuted, fontSize: 15, lineHeight: 21 },
    input: { backgroundColor: colors.ink800, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, height: 54, paddingHorizontal: 16, color: colors.text, fontSize: 17 },
    segment: { flexDirection: 'row', backgroundColor: colors.ink800, borderRadius: 12, padding: 3, borderWidth: 1, borderColor: colors.line },
    segBtn: { flex: 1, height: 36, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
    segActive: { backgroundColor: colors.pink600 },
    segText: { color: colors.textMuted, fontSize: 14, fontWeight: '700' },
    links: { flexDirection: 'row', justifyContent: 'center', gap: 10, marginTop: 8 },
    link: { color: colors.textMuted, fontSize: 14, textDecorationLine: 'underline' },
    codeLine: { color: colors.text, fontSize: 13, fontWeight: '700' },
  });
}
