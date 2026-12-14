import React, { useMemo } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { radius, type ColorPalette } from '../lib/theme';
import { useTheme } from '../lib/themeContext';

function makeStyles(colors: ColorPalette) {
  return StyleSheet.create({
    primary: {
      height: 54,
      borderRadius: radius.md,
      backgroundColor: colors.pink600,
      alignItems: 'center',
      justifyContent: 'center',
      flexDirection: 'row',
      gap: 10,
      paddingHorizontal: 20,
    },
    primaryText: { color: '#fff', fontSize: 17, fontWeight: '700' },
    secondary: {
      height: 52,
      borderRadius: radius.md,
      alignItems: 'center',
      justifyContent: 'center',
      flexDirection: 'row',
      gap: 8,
      paddingHorizontal: 18,
      backgroundColor: colors.ink800,
      borderWidth: 1,
      borderColor: colors.line,
    },
    secondaryText: { color: colors.text, fontSize: 16, fontWeight: '600' },
    card: {
      backgroundColor: colors.ink900,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.line,
      padding: 18,
    },
    sectionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
    sectionTitle: { color: colors.text, fontSize: 17, fontWeight: '700' },
    pill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, alignSelf: 'flex-start' },
    pillText: { fontSize: 12, fontWeight: '700' },
  });
}

function useUiStyles() {
  const { colors } = useTheme();
  return useMemo(() => makeStyles(colors), [colors]);
}

export function PrimaryButton({
  title,
  onPress,
  disabled,
  loading,
  style,
  icon,
}: {
  title: string;
  onPress?: () => void;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
  icon?: React.ReactNode;
}) {
  const styles = useUiStyles();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [{ opacity: disabled ? 0.5 : pressed ? 0.85 : 1, transform: [{ scale: pressed ? 0.98 : 1 }] }, style]}
    >
      <View style={styles.primary}>
        {loading ? <ActivityIndicator color="#fff" /> : icon}
        <Text style={styles.primaryText}>{title}</Text>
      </View>
    </Pressable>
  );
}

export function SecondaryButton({
  title,
  onPress,
  disabled,
  style,
  textStyle,
  icon,
}: {
  title: string;
  onPress?: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  icon?: React.ReactNode;
}) {
  const styles = useUiStyles();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [styles.secondary, { opacity: disabled ? 0.5 : pressed ? 0.7 : 1 }, style]}
    >
      {icon}
      <Text style={[styles.secondaryText, textStyle]}>{title}</Text>
    </Pressable>
  );
}

export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const styles = useUiStyles();
  return <View style={[styles.card, style]}>{children}</View>;
}

export function SectionTitle({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  const styles = useUiStyles();
  return (
    <View style={styles.sectionRow}>
      <Text style={styles.sectionTitle}>{children}</Text>
      {right}
    </View>
  );
}

export function Pill({ text, color, bg = 'rgba(236,72,153,0.12)' }: { text: string; color?: string; bg?: string }) {
  const { colors } = useTheme();
  const styles = useUiStyles();
  return (
    <View style={[styles.pill, { backgroundColor: bg }]}>
      <Text style={[styles.pillText, { color: color ?? colors.pink400 }]}>{text}</Text>
    </View>
  );
}
