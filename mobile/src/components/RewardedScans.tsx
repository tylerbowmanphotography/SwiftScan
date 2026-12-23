import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as api from '../lib/api';
import { useApp } from '../lib/store';
import { radius, type ColorPalette } from '../lib/theme';
import { useTheme } from '../lib/themeContext';
import { SecondaryButton } from './ui';

// Loaded lazily so an older app binary without the ads module never crashes on import.
type Ads = typeof import('react-native-google-mobile-ads');
let adsModule: Ads | null | undefined;
function loadAds(): Ads | null {
  if (adsModule !== undefined) return adsModule;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    adsModule = require('react-native-google-mobile-ads') as Ads;
  } catch {
    adsModule = null;
  }
  return adsModule;
}

type State = 'idle' | 'loading' | 'showing' | 'checking' | 'done' | 'used' | 'error';

/**
 * "Watch a short ad for 3 more scans today": free users at their daily limit, once a day.
 * Non-personalized ads only, so there is no tracking prompt.
 */
export function RewardedScans() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { config, usage, refreshConfig } = useApp();
  const [state, setState] = useState<State>('idle');
  const [message, setMessage] = useState('');
  const cleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanup.current?.(), []);

  const ads = loadAds();
  // Once an ad is under way, stay on screen even though the scan count changes underneath.
  const active = state === 'loading' || state === 'showing' || state === 'checking' || state === 'done';
  if (!active && (!ads || !config?.adReward || !usage || usage.isPro || usage.remaining !== 0)) return null;

  const watch = async () => {
    if (!ads) return;
    setState('loading');
    setMessage('');
    const tok = await api.rewardToken();
    if (!tok.ok) {
      setState(tok.used ? 'used' : 'error');
      setMessage(tok.error);
      return;
    }
    cleanup.current?.(); // drop listeners from an earlier try
    try {
      await ads.default().setRequestConfiguration({ maxAdContentRating: ads.MaxAdContentRating.G });
      await ads.default().initialize();
    } catch {
      setState('error');
      setMessage('No ad is available right now. Try again later.');
      return;
    }
    const ad = ads.RewardedAd.createForAdRequest(tok.adUnitId, {
      requestNonPersonalizedAdsOnly: true,
      serverSideVerificationOptions: { customData: tok.token },
    });
    let earned = false;
    const subs = [
      ad.addAdEventListener(ads.RewardedAdEventType.LOADED, () => {
        setState('showing');
        ad.show().catch(() => {
          setState('error');
          setMessage('The ad could not play. Try again in a minute.');
        });
      }),
      ad.addAdEventListener(ads.RewardedAdEventType.EARNED_REWARD, () => {
        earned = true;
      }),
      ad.addAdEventListener(ads.AdEventType.ERROR, () => {
        setState('error');
        setMessage('No ad is available right now. Try again later.');
      }),
      ad.addAdEventListener(ads.AdEventType.CLOSED, async () => {
        if (!earned) {
          setState('idle');
          setMessage('Watch the whole ad to get the scans.');
          return;
        }
        // Google tells our server; give it a few seconds, then refresh the count.
        setState('checking');
        for (let i = 0; i < 6; i++) {
          await new Promise((r) => setTimeout(r, 1500));
          await refreshConfig();
        }
        setState('done');
      }),
    ];
    cleanup.current = () => subs.forEach((off) => off());
    ad.load();
  };

  if (state === 'done') {
    return (
      <View style={styles.box}>
        <Text style={styles.title}>Thanks for watching</Text>
        <Text style={styles.body}>
          {usage && (usage.remaining ?? 0) > 0 ? `${usage.remaining} more scans are ready for today.` : 'Your extra scans will show up in a moment.'}
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.box}>
      <Text style={styles.title}>Want 3 more scans today?</Text>
      <Text style={styles.body}>Watch one short ad and get 3 extra scans. You can do this once a day.</Text>
      <SecondaryButton
        title={state === 'loading' ? 'Loading ad…' : state === 'checking' ? 'Adding your scans…' : 'Watch a short ad'}
        onPress={watch}
        disabled={state === 'loading' || state === 'showing' || state === 'checking' || state === 'used'}
        icon={<Ionicons name="play-circle-outline" size={18} color={colors.textMuted} />}
      />
      {message ? <Text style={styles.note}>{message}</Text> : null}
    </View>
  );
}

function makeStyles(colors: ColorPalette) {
  return StyleSheet.create({
    box: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: 14, gap: 8 },
    title: { color: colors.text, fontSize: 16, fontWeight: '800' },
    body: { color: colors.textMuted, fontSize: 14, lineHeight: 20 },
    note: { color: colors.textMuted, fontSize: 12 },
  });
}
