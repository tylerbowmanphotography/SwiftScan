import Ionicons from '@expo/vector-icons/Ionicons';
import * as ImagePicker from 'expo-image-picker';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Card, PrimaryButton, SecondaryButton } from '../components/ui';
import * as api from '../lib/api';
import { prepareForScan } from '../lib/image';
import { type ColorPalette } from '../lib/theme';
import { useTheme } from '../lib/themeContext';
import { useRunScan } from '../lib/useRunScan';

const money = (v: number | null) => (typeof v === 'number' && Number.isFinite(v) ? `$${v.toFixed(2)}` : null);

export default function ShelfScreen() {
  const insets = useSafeAreaInsets();
  const { run, busy } = useRunScan();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [reading, setReading] = useState(false);
  const [items, setItems] = useState<api.ShelfItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checkingName, setCheckingName] = useState<string | null>(null);

  const handleAsset = async (uri: string, width?: number) => {
    setReading(true);
    setError(null);
    try {
      const img = await prepareForScan(uri, width);
      const res = await api.readShelf(img.base64, img.mimeType);
      if (!res.ok) {
        setError(res.error || "Couldn't read items from that photo.");
        return;
      }
      setItems(res.items);
      if (res.items.length === 0) {
        setError('No legible product tags found. Try a closer, well-lit photo.');
      }
    } finally {
      setReading(false);
    }
  };

  const snapCamera = async () => {
    if (reading) return;
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Camera access needed', 'Allow camera access in Settings to photograph a shelf or receipt.');
      return;
    }
    const picked = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8 });
    if (!picked.canceled && picked.assets[0]) {
      await handleAsset(picked.assets[0].uri, picked.assets[0].width);
    }
  };

  const pickPhoto = async () => {
    if (reading) return;
    const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
    if (!picked.canceled && picked.assets[0]) {
      await handleAsset(picked.assets[0].uri, picked.assets[0].width);
    }
  };

  const checkDeal = async (name: string) => {
    if (busy) return;
    setCheckingName(name);
    try {
      await run({ textQuery: name }, 'search', { replace: false });
    } finally {
      setCheckingName(null);
    }
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.ink950 }} contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 36, gap: 16 }}>
      <Card style={{ gap: 10 }}>
        <Text style={styles.title}>Check a clearance shelf or receipt</Text>
        <Text style={styles.muted}>
          Take one photo of multiple shelf tags or a receipt to pull out each product and check which prices are actually worth buying.
        </Text>
        <PrimaryButton
          title={reading ? 'Reading tags…' : 'Take shelf / receipt photo'}
          onPress={snapCamera}
          loading={reading}
          icon={<Ionicons name="camera-outline" size={20} color="#fff" />}
        />
        <SecondaryButton
          title="Choose photo from library"
          onPress={pickPhoto}
          disabled={reading}
          icon={<Ionicons name="images-outline" size={18} color={colors.textMuted} />}
        />
      </Card>

      {error ? (
        <Card style={{ borderColor: 'rgba(244,63,94,0.4)' }}>
          <Text style={{ color: colors.rose, fontSize: 14, fontWeight: '600' }}>{error}</Text>
        </Card>
      ) : null}

      {items && items.length > 0 ? (
        <View style={{ gap: 10 }}>
          <Text style={styles.sectionHeading}>{`Detected items (${items.length})`}</Text>
          {items.map((item, idx) => {
            const p = money(item.price);
            const was = money(item.wasPrice);
            const isChecking = busy && checkingName === item.name;
            return (
              <Card key={`${item.name}-${idx}`} style={{ gap: 10 }}>
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text style={styles.itemName}>{item.name}</Text>
                    <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
                      <Text style={styles.tagPrice}>{p ? `Tag: ${p}` : 'Price not visible'}</Text>
                      {was ? <Text style={styles.wasPrice}>{`Was ${was}`}</Text> : null}
                    </View>
                  </View>
                  {isChecking ? (
                    <ActivityIndicator color={colors.pink400} />
                  ) : (
                    <SecondaryButton
                      title="Check deal"
                      onPress={() => checkDeal(item.name)}
                      disabled={busy}
                      style={{ height: 38, paddingHorizontal: 14 }}
                    />
                  )}
                </View>
              </Card>
            );
          })}
        </View>
      ) : null}
    </ScrollView>
  );
}

function makeStyles(colors: ColorPalette) {
  return StyleSheet.create({
    title: { color: colors.text, fontSize: 18, fontWeight: '800' },
    muted: { color: colors.textMuted, fontSize: 13, lineHeight: 19 },
    sectionHeading: { color: colors.textMuted, fontSize: 12, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.8 },
    rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
    itemName: { color: colors.text, fontSize: 15, fontWeight: '800', lineHeight: 20 },
    tagPrice: { color: colors.emerald, fontSize: 13, fontWeight: '700' },
    wasPrice: { color: colors.textFaint, fontSize: 12, textDecorationLine: 'line-through' },
  });
}
