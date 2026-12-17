import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Card, PrimaryButton } from '../components/ui';
import { cyberMondayLabel, isBlackFridayWeek } from '../lib/blackFriday';
import { radius, type ColorPalette } from '../lib/theme';
import { useTheme } from '../lib/themeContext';
import { useRunScan } from '../lib/useRunScan';

/** Same check as the website's /black-friday page: one normal price search, then the sale comparison. */
export default function DealScreen() {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { run, busy } = useRunScan();
  const [name, setName] = useState('');
  const [tag, setTag] = useState('');
  const [was, setWas] = useState('');
  const week = isBlackFridayWeek();

  const submit = () => {
    const q = name.trim();
    if (!q || busy) return;
    run({ textQuery: q }, 'search', { saleTag: tag.trim(), saleWas: was.trim() });
  };

  return (
    <View style={[styles.screen, { paddingBottom: insets.bottom + 24 }]}>
      <Stack.Screen options={{ title: week ? 'Black Friday deal' : 'Is this deal real?' }} />
      <Card style={{ gap: 14 }}>
        <View style={styles.kicker}>
          <Ionicons name="pricetag" size={14} color={colors.pink600} />
          <Text style={styles.kickerText}>{week ? `Black Friday to Cyber Monday (${cyberMondayLabel()})` : 'Sale check'}</Text>
        </View>
        <Text style={styles.title}>Is this deal real?</Text>
        <Text style={styles.body}>
          {'Type the product and the price on the tag. SwiftScan compares it, and the crossed-out "was" price, with its own price estimate. This is one normal price check.'}
        </Text>
        <Text style={styles.label}>Product</Text>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder="e.g. Sony WH-1000XM5 headphones"
          placeholderTextColor={colors.textFaint}
          style={styles.input}
          returnKeyType="done"
          onSubmitEditing={submit}
        />
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={styles.label}>Price on the tag</Text>
            <TextInput value={tag} onChangeText={setTag} placeholder="$0.00" placeholderTextColor={colors.textFaint} keyboardType="decimal-pad" style={styles.input} />
          </View>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={styles.label}>{'"Was" price (optional)'}</Text>
            <TextInput value={was} onChangeText={setWas} placeholder="$0.00" placeholderTextColor={colors.textFaint} keyboardType="decimal-pad" style={styles.input} />
          </View>
        </View>
        <PrimaryButton title={busy ? 'Checking…' : 'Check this deal'} onPress={submit} loading={busy} disabled={!name.trim()} icon={<Ionicons name="search" size={18} color="#fff" />} />
        <Text style={styles.fine}>{"Based on SwiftScan's price estimates, which can be off. Not a claim about any store."}</Text>
      </Card>
    </View>
  );
}

function makeStyles(colors: ColorPalette) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.ink950, padding: 16 },
    kicker: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    kickerText: { color: colors.pink600, fontSize: 12, fontWeight: '800', letterSpacing: 0.4, textTransform: 'uppercase' },
    title: { color: colors.text, fontSize: 26, fontWeight: '900', letterSpacing: -0.4 },
    body: { color: colors.textMuted, fontSize: 15, lineHeight: 21 },
    label: { color: colors.textMuted, fontSize: 12, fontWeight: '700' },
    input: {
      color: colors.text,
      fontSize: 16,
      fontWeight: '700',
      backgroundColor: colors.ink800,
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: colors.line,
      paddingHorizontal: 12,
      paddingVertical: 12,
    },
    fine: { color: colors.textFaint, fontSize: 12, lineHeight: 16 },
  });
}
