import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Card } from './ui';
import type { QueuedScan } from '../lib/offlineQueue';
import { radius, type ColorPalette } from '../lib/theme';
import { useTheme } from '../lib/themeContext';

export function OfflineQueueBanner({
  items,
  syncing,
  onSync,
  onRemove,
}: {
  items: QueuedScan[];
  syncing: boolean;
  onSync: () => void;
  onRemove: (id: string) => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  if (items.length === 0) return null;
  return (
    <Card style={{ gap: 10 }}>
      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>{items.length} {items.length === 1 ? 'scan' : 'scans'} waiting</Text>
          <Text style={styles.note}>Saved on this phone. They send when you are back online.</Text>
        </View>
        <Pressable onPress={onSync} disabled={syncing} style={styles.sync} accessibilityRole="button">
          <Text style={styles.syncText}>{syncing ? 'Syncing' : 'Sync now'}</Text>
        </Pressable>
      </View>
      {items.map((item) => (
        <View key={item.id} style={styles.item}>
          <Text style={styles.itemText} numberOfLines={1}>
            {item.kind.toUpperCase()} · {item.label}
          </Text>
          <Pressable onPress={() => onRemove(item.id)} hitSlop={8} accessibilityLabel={`Remove queued ${item.label}`}>
            <Text style={styles.remove}>Remove</Text>
          </Pressable>
        </View>
      ))}
    </Card>
  );
}

function makeStyles(colors: ColorPalette) {
  return StyleSheet.create({
    row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    title: { color: colors.text, fontSize: 15, fontWeight: '800' },
    note: { color: colors.textMuted, fontSize: 12, marginTop: 2 },
    sync: { backgroundColor: colors.pink600, borderRadius: radius.sm, paddingHorizontal: 12, paddingVertical: 8 },
    syncText: { color: '#fff', fontWeight: '800', fontSize: 13 },
    item: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    itemText: { flex: 1, color: colors.text, fontSize: 13, fontWeight: '700' },
    remove: { color: colors.rose, fontSize: 12, fontWeight: '800' },
  });
}
