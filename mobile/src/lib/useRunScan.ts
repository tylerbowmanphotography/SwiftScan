import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Platform } from 'react-native';
import * as api from './api';
import { donateToSiri } from './siri';
import { useApp } from './store';
import type { SavedScanItem } from './types';

type ScanType = NonNullable<SavedScanItem['scanType']>;

/**
 * Runs a scan and routes to the result. Shared by the camera and search screens.
 * Returns the outcome so a screen can resume scanning after a miss.
 */
export function useRunScan() {
  const { addScan, setUsage, config, addYardFromScan, enqueueOfflineScan } = useApp();
  const [busy, setBusy] = useState(false);

  const run = useCallback(
    async (
      input: api.ScanInput,
      scanType: ScanType,
      opts: {
        thumbnailUrl?: string;
        replace?: boolean;
        quietNotFound?: boolean;
        compareWith?: string;
        yardSale?: boolean;
        /** Tag and crossed-out prices from the "is this deal real?" screen. Not a second scan. */
        saleTag?: string;
        saleWas?: string;
      } = {},
    ) => {
      setBusy(true);
      try {
        const browserOnline = typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean' ? navigator.onLine : null;
        const saveOffline = () => enqueueOfflineScan(input as unknown as Record<string, unknown>, !!opts.yardSale);
        if (browserOnline === false && saveOffline()) {
          Alert.alert('Saved offline', 'This scan is queued on this phone. It sends when you are back online, or tap Sync now.');
          return { kind: 'error' as const, message: 'Saved offline', network: true };
        }
        // Yard sale and compare don't open the result screen, which is where prices get looked up.
        const out = await api.scan('imageBase64' in input && !opts.yardSale && !opts.compareWith ? { ...input, priceLookup: true } : input);
        if (out.kind === 'error' && out.network && saveOffline()) {
          Alert.alert('Saved offline', 'The connection dropped, so this scan is queued on this phone. It sends when you are back online, or tap Sync now.');
          return out;
        }
        setUsage(out.usage);
        if (out.kind === 'found') {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          const item = addScan(out.data, scanType, opts.thumbnailUrl);
          // Teach Siri what this person checks, so it can suggest it (and Siri AI can learn from it).
          if ('textQuery' in input && !('correctionHint' in input) && input.textQuery) donateToSiri('checkPrice', input.textQuery);
          const go = opts.replace === false ? router.push : router.replace;
          if (opts.yardSale) {
            addYardFromScan(out.data);
            go('/yard');
          } else if (opts.compareWith) {
            go({ pathname: '/compare', params: { aId: opts.compareWith, bId: item.id } });
          } else {
            go({
              pathname: '/result',
              params: {
                id: item.id,
                ...(opts.saleTag ? { tag: opts.saleTag } : {}),
                ...(opts.saleWas ? { was: opts.saleWas } : {}),
              },
            });
          }
        } else if (out.kind === 'notFound') {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
          // The camera shows its own banner for this, so it can keep the viewfinder ready for a photo.
          if (opts.quietNotFound) return out;
          Alert.alert(
            'Barcode not in our databases yet',
            "Take a photo of the front of the item, or search by name. We'll remember this barcode, so next time it scans instantly.",
            [
              { text: 'Search by name', onPress: () => router.replace({ pathname: '/search', params: { q: '', link: out.barcode } }) },
              { text: 'Take a photo', style: 'cancel' },
            ],
          );
        } else if (out.kind === 'limit') {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
          const canSignIn = !!config?.accounts?.enabled && !config?.user;
          const canBuy = Platform.OS === 'ios' && !!config?.iap?.apple?.enabled;
          if (canBuy) {
            router.push({ pathname: '/pro', params: { limit: '1' } });
          } else {
            Alert.alert(
              "You've used today's free scans",
              out.message + (canSignIn ? '\n\nAlready have SwiftScan Pro? Sign in with the same email to keep scanning.' : ''),
              canSignIn ? [{ text: 'Not now', style: 'cancel' }, { text: 'Sign in', onPress: () => router.push('/account') }] : [{ text: 'OK' }],
            );
          }
        } else {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
          Alert.alert(out.code === 'BARCODE_MISREAD' ? 'Not a product barcode' : 'Scan failed', out.message);
        }
        return out;
      } finally {
        setBusy(false);
      }
    },
    [addScan, setUsage, config, addYardFromScan, enqueueOfflineScan],
  );

  return { run, busy };
}
