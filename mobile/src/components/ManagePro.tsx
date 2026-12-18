import { Linking, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SITE_URL, type AccountUser } from '../lib/api';
import { useIap } from '../lib/iap';
import { useTheme } from '../lib/themeContext';
import { SecondaryButton } from './ui';

/**
 * The right "manage" control for where this account's Pro comes from.
 * Apple's subscriptions screen lists every app on the Apple ID, so it's only offered to people who bought Pro on iPhone.
 */
export function ManagePro({ user }: { user: AccountUser | null }) {
  const { colors } = useTheme();
  const iap = useIap();
  const source = user?.proSource;
  const muted = { color: colors.textMuted, fontSize: 13, lineHeight: 18 } as const;
  if (source === 'apple' || source == null) {
    return <SecondaryButton title="Manage subscription" onPress={iap.manage} icon={<Ionicons name="settings-outline" size={18} color={colors.textMuted} />} />;
  }
  if (source === 'stripe') {
    return (
      <>
        <Text style={muted}>You subscribed on the website. Change or cancel it there.</Text>
        <SecondaryButton title="Manage on swiftscan.store" onPress={() => Linking.openURL(`${SITE_URL}/?billing=1`).catch(() => {})} icon={<Ionicons name="open-outline" size={18} color={colors.textMuted} />} />
      </>
    );
  }
  return <Text style={muted}>{source === 'owner' ? 'Pro is included with this account. There is no subscription to manage.' : 'Your Pro pass ends on its own. There is nothing to cancel.'}</Text>;
}
