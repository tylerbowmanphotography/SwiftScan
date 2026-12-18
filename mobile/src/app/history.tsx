import Ionicons from '@expo/vector-icons/Ionicons';
import { router, Stack } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActionSheetIOS, Alert, FlatList, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { ScanRow } from '../components/ScanRow';
import { PrimaryButton } from '../components/ui';
import * as api from '../lib/api';
import { enablePushAlerts } from '../lib/push';
import { useApp } from '../lib/store';
import { radius, type ColorPalette } from '../lib/theme';
import { useTheme } from '../lib/themeContext';
import type { SavedScanItem } from '../lib/types';

type Filter = 'all' | 'saved';
type ScanKind = 'all' | 'barcode' | 'camera' | 'search' | 'preset';

const KINDS: { id: ScanKind; label: string }[] = [
  { id: 'all', label: 'All types' },
  { id: 'barcode', label: 'Barcode' },
  { id: 'camera', label: 'Photo' },
  { id: 'search', label: 'Search' },
  { id: 'preset', label: 'Example' },
];

export default function HistoryScreen() {
  const { history, updateItem, removeItem, clearHistory, user, config } = useApp();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [kind, setKind] = useState<ScanKind>('all');
  const [tag, setTag] = useState('all');

  const allTags = useMemo(() => {
    const set = new Set<string>();
    history.forEach((item) => item.tags?.forEach((t) => set.add(t)));
    return [...set];
  }, [history]);

  const items = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return history.filter(
      (i) =>
        (filter === 'all' || i.isBookmarked) &&
        (kind === 'all' || i.scanType === kind) &&
        (tag === 'all' || i.tags?.includes(tag)) &&
        (!needle || `${i.scanResult.productName} ${i.scanResult.brand} ${i.scanResult.category} ${(i.tags || []).join(' ')}`.toLowerCase().includes(needle)),
    );
  }, [history, q, filter, kind, tag]);

  const setTarget = (item: SavedScanItem, raw: string) => {
    const n = Number(String(raw).replace(/[^0-9.]/g, ''));
    if (!(n > 0)) return;
    updateItem(item.id, { targetPrice: n });
    if (user) {
      api.setPriceAlert(item.scanResult.productName, item.scanResult.brand, n).then((res) => {
        if (res.ok) enablePushAlerts();
        else if (res.signInRequired) router.push('/account');
        else Alert.alert("Couldn't save the email alert", res.error);
      });
    } else if (config?.accounts?.enabled) {
      Alert.alert('Saved on this phone', 'Sign in to get an email when the estimated price is at or below this target.', [
        { text: 'Not now', style: 'cancel' },
        { text: 'Sign in', onPress: () => router.push('/account') },
      ]);
    }
  };

  const promptTarget = (item: SavedScanItem) => {
    const current = item.targetPrice ? String(item.targetPrice) : '';
    if (Platform.OS === 'ios' && typeof Alert.prompt === 'function') {
      Alert.prompt(
        'Target price',
        user
          ? 'We check once a day and email you when the estimated price is at or below this. Estimates, not live store prices.'
          : 'Sign in to get an email. Without signing in, this stays on this phone.',
        [
          { text: 'Cancel', style: 'cancel' },
          ...(item.targetPrice
            ? [{
                text: 'Clear',
                style: 'destructive' as const,
                onPress: () => {
                  updateItem(item.id, { targetPrice: undefined });
                  if (user) api.removePriceAlert(item.scanResult.productName);
                },
              }]
            : []),
          { text: 'Save', onPress: (value?: string) => setTarget(item, value || '') },
        ],
        'plain-text',
        current,
        'decimal-pad',
      );
      return;
    }
    Alert.alert('Target price', 'Open the scan and set a price drop alert.');
  };

  const promptTag = (item: SavedScanItem) => {
    const add = (value?: string) => {
      const next = (value || '').trim();
      if (!next) return;
      const tags = item.tags || [];
      if (!tags.includes(next)) updateItem(item.id, { tags: [...tags, next].slice(0, 12) });
    };
    if (Platform.OS === 'ios' && typeof Alert.prompt === 'function') {
      Alert.prompt('Add a tag', 'Tags are folders for your scans, saved on this phone.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Add', onPress: add },
      ], 'plain-text');
    }
  };

  const options = (item: SavedScanItem) => {
    const actions = [
      item.isBookmarked ? 'Remove bookmark' : 'Bookmark',
      item.targetPrice ? 'Edit target price' : 'Set target price',
      'Add tag',
      'Delete',
      'Cancel',
    ];
    const handle = (i: number) => {
      if (i === 0) updateItem(item.id, { isBookmarked: !item.isBookmarked });
      if (i === 1) promptTarget(item);
      if (i === 2) promptTag(item);
      if (i === 3) removeItem(item.id);
    };
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        { options: actions, destructiveButtonIndex: 3, cancelButtonIndex: 4, title: item.scanResult.productName },
        handle,
      );
    } else {
      Alert.alert(item.scanResult.productName, undefined, [
        { text: actions[0], onPress: () => handle(0) },
        { text: actions[1], onPress: () => handle(1) },
        { text: 'Delete', style: 'destructive', onPress: () => handle(3) },
        { text: 'Cancel', style: 'cancel' },
      ]);
    }
  };

  const confirmClear = () =>
    Alert.alert('Clear history?', 'Bookmarked items are kept.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Clear', style: 'destructive', onPress: clearHistory },
    ]);

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () =>
            history.length ? (
              <Pressable onPress={confirmClear} hitSlop={10}>
                <Text style={{ color: colors.rose, fontSize: 16, fontWeight: '600' }}>Clear</Text>
              </Pressable>
            ) : null,
        }}
      />
      <FlatList
        style={{ flex: 1, backgroundColor: colors.ink950 }}
        contentContainerStyle={{ padding: 20, gap: 10, paddingBottom: 60 }}
        data={items}
        keyExtractor={(i) => i.id}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View style={{ gap: 12, marginBottom: 6 }}>
            <Pressable onPress={() => router.push('/flip-compare')} accessibilityRole="button">
              <Text style={{ color: colors.pink600, fontWeight: '800', fontSize: 14 }}>Compare side by side</Text>
            </Pressable>
            <View style={styles.search}>
              <Ionicons name="search" size={18} color={colors.textMuted} />
              <TextInput value={q} onChangeText={setQ} placeholder="Search your scans" placeholderTextColor={colors.textFaint} style={styles.input} clearButtonMode="while-editing" />
            </View>
            <View style={styles.segment}>
              {(['all', 'saved'] as Filter[]).map((f) => (
                <Pressable key={f} onPress={() => setFilter(f)} style={[styles.segBtn, filter === f && styles.segActive]}>
                  <Text style={[styles.segText, filter === f && { color: colors.text }]}>{f === 'all' ? 'All' : 'Bookmarked'}</Text>
                </Pressable>
              ))}
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {KINDS.map((k) => (
                <Pressable key={k.id} onPress={() => setKind(k.id)} style={[styles.chip, kind === k.id && styles.chipOn]}>
                  <Text style={[styles.chipText, kind === k.id && { color: '#fff' }]}>{k.label}</Text>
                </Pressable>
              ))}
              {allTags.map((t) => (
                <Pressable key={t} onPress={() => setTag(tag === t ? 'all' : t)} style={[styles.chip, tag === t && styles.chipOn]}>
                  <Text style={[styles.chipText, tag === t && { color: '#fff' }]}>{t}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        }
        renderItem={({ item }) => <ScanRow item={item} onLongPress={() => options(item)} />}
        ListEmptyComponent={
          <View style={{ alignItems: 'center', paddingTop: 48, gap: 12 }}>
            <Ionicons name="time-outline" size={44} color={colors.textFaint} />
            <Text style={{ color: colors.textMuted, fontSize: 16 }}>{history.length ? 'Nothing matches.' : 'No scans yet.'}</Text>
            {!history.length ? <PrimaryButton title="Scan an item" onPress={() => router.replace('/scan')} style={{ alignSelf: 'stretch', marginTop: 8 }} /> : null}
          </View>
        }
        ListFooterComponent={items.length ? <Text style={styles.tip}>Tip: press and hold a scan to bookmark or delete it.</Text> : undefined}
      />
    </>
  );
}

function makeStyles(colors: ColorPalette) {
  return StyleSheet.create({
    search: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.ink900, borderRadius: radius.md, paddingHorizontal: 14, height: 46, borderWidth: 1, borderColor: colors.line },
    input: { flex: 1, color: colors.text, fontSize: 16 },
    segment: { flexDirection: 'row', backgroundColor: colors.ink900, borderRadius: 12, padding: 3, borderWidth: 1, borderColor: colors.line },
    segBtn: { flex: 1, height: 34, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
    segActive: { backgroundColor: colors.ink700 },
    segText: { color: colors.textMuted, fontSize: 14, fontWeight: '600' },
    tip: { color: colors.textFaint, fontSize: 12, textAlign: 'center', marginTop: 10 },
    chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: colors.ink800, borderWidth: 1, borderColor: colors.line },
    chipOn: { backgroundColor: colors.pink600, borderColor: colors.pink600 },
    chipText: { color: colors.textMuted, fontWeight: '700', fontSize: 13 },
  });
}
