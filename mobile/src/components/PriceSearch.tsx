import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import * as api from '../lib/api';
import { hasItemPrice, mergeFoundPrices, needsPriceSearch } from '../lib/findPrices';
import { useApp } from '../lib/store';
import { useTheme } from '../lib/themeContext';
import type { ProductScanResult } from '../lib/types';
import { SecondaryButton } from './ui';

/** When a scan has no price, looks in stores, resale sites and similar items, then saves what it finds. */
export function PriceSearch({ id, r }: { id: string; r: ProductScanResult }) {
  const { updateItem, getItem } = useApp();
  const { colors } = useTheme();
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  const asked = useRef(false);
  const latest = useRef(getItem);
  useEffect(() => {
    latest.current = getItem;
  }, [getItem]);

  const look = async () => {
    setState('busy');
    const found = await api.findPrices(r.productName, r.brand);
    if (!found) {
      setState('failed');
      return;
    }
    // Read the item again: it may have been bookmarked or renamed while we searched.
    const now = latest.current(id)?.scanResult;
    if (now && now.productName === r.productName) updateItem(id, { scanResult: mergeFoundPrices(now, found) });
    setState('idle');
  };

  const needed = needsPriceSearch(r);
  useEffect(() => {
    if (!needed || asked.current) return;
    asked.current = true;
    void look();
    // Runs once per scan; `look` reads the current item itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needed]);

  if (state === 'busy') {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 }} accessibilityLiveRegion="polite">
        <ActivityIndicator color={colors.pink400} />
        <Text style={{ color: colors.textMuted, fontSize: 14, flexShrink: 1 }}>{hasItemPrice(r) ? 'These are AI estimates. Looking for real prices…' : 'Checking stores, resale sites and similar items…'}</Text>
      </View>
    );
  }
  if (state === 'failed' || r.priceSearch === 'none') {
    return (
      <View style={{ gap: 10 }}>
        <Text style={{ color: colors.textMuted, fontSize: 14, textAlign: 'center' }}>
          {state === 'failed' ? "We couldn't search for prices just now." : hasItemPrice(r)
              ? 'No real price found online, so these are AI estimates.'
              : 'We checked stores, resale sites and similar items and found no price.'}
        </Text>
        <SecondaryButton title="Look again" onPress={() => void look()} icon={<Ionicons name="search" size={17} color={colors.pink400} />} />
      </View>
    );
  }
  return null;
}
