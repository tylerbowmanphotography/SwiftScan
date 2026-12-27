import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Share, Text, View } from 'react-native';
import { createAssistantKey, fetchAssistantKeys, revokeAssistantKey, type AssistantKey } from '../lib/api';
import { useTheme } from '../lib/themeContext';
import { SecondaryButton } from './ui';

/** Owner-only: private keys that let an AI assistant (Muse) check prices and read saved scans. */
export function AssistantKeys() {
  const { colors } = useTheme();
  const [keys, setKeys] = useState<AssistantKey[] | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const muted = { color: colors.textMuted, fontSize: 13, lineHeight: 18 };

  const load = () => fetchAssistantKeys().then((k) => (k ? setKeys(k) : setError('Could not load your keys.')));
  useEffect(() => {
    void load();
  }, []);

  const create = async () => {
    setBusy(true);
    setError(null);
    const r = await createAssistantKey('Muse');
    setBusy(false);
    if (!r.key) return setError(r.error || 'Could not make a key.');
    setFresh(r.key);
    void load();
  };
  const revoke = (k: AssistantKey) =>
    Alert.alert('Remove this key?', 'The assistant using it loses access right away.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          setError((await revokeAssistantKey(k.id)) ? null : 'Could not remove that key.');
          setFresh(null);
          void load();
        },
      },
    ]);

  return (
    <View style={{ gap: 10 }}>
      <Text style={{ color: colors.text, fontSize: 16, fontWeight: '700' }}>AI assistant (only you see this)</Text>
      <Text style={muted}>{"A key lets an assistant like Muse check prices from your glasses and read your saved scans. It can't change your account or billing."}</Text>
      {fresh ? (
        <View style={{ gap: 8, borderWidth: 1, borderColor: colors.amber, borderRadius: 12, padding: 12 }}>
          <Text style={[muted, { color: colors.text, fontWeight: '700' }]}>{"Copy this now. It won't be shown again. Paste it only into Muse's secure connector settings, never in a chat."}</Text>
          <Text selectable style={{ color: colors.text, fontSize: 13 }}>{fresh}</Text>
          <SecondaryButton title="Copy key" onPress={() => Share.share({ message: fresh }).catch(() => {})} icon={<Ionicons name="copy-outline" size={16} color={colors.textMuted} />} />
        </View>
      ) : null}
      {keys === null && !error ? <ActivityIndicator color={colors.textMuted} /> : null}
      {keys?.map((k) => (
        <View key={k.id} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
          <Text style={[muted, { flex: 1 }]}>{`${k.name} (ends in ${k.hint}), made ${new Date(k.createdAt).toLocaleDateString()}`}</Text>
          <Pressable onPress={() => revoke(k)} hitSlop={10} accessibilityRole="button">
            <Text style={{ color: colors.rose, fontSize: 13, fontWeight: '700' }}>Remove</Text>
          </Pressable>
        </View>
      ))}
      <SecondaryButton title="Make a key" onPress={() => void create()} disabled={busy} icon={<Ionicons name="key-outline" size={17} color={colors.pink400} />} />
      {error ? <Text style={{ color: colors.rose, fontSize: 13 }}>{error}</Text> : null}
    </View>
  );
}
