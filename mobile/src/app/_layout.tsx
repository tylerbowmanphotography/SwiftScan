import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { IapProvider } from '../lib/iap';
import { SiriBridge } from '../lib/siri';
import { AppProvider } from '../lib/store';
import { ThemeProvider, useTheme } from '../lib/themeContext';

function RootStack() {
  const { colors, isDark } = useTheme();
  return (
    <>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.ink950 },
          headerTintColor: colors.text,
          headerTitleStyle: { fontWeight: '700' },
          headerShadowVisible: false,
          contentStyle: { backgroundColor: colors.ink950 },
          headerBackButtonDisplayMode: 'minimal',
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="scan" options={{ headerShown: false, presentation: 'fullScreenModal', animation: 'fade' }} />
        <Stack.Screen name="search" options={{ title: 'Search', presentation: 'modal' }} />
        <Stack.Screen name="result" options={{ title: '' }} />
        <Stack.Screen name="history" options={{ title: 'Your scans' }} />
        <Stack.Screen name="account" options={{ title: 'Account', presentation: 'modal' }} />
        <Stack.Screen name="deals" options={{ title: 'Coupons & deals' }} />
        <Stack.Screen name="compare" options={{ title: 'Compare items' }} />
        <Stack.Screen name="trip" options={{ title: 'Cart Check' }} />
        <Stack.Screen name="yard" options={{ title: 'Yard sale' }} />
        <Stack.Screen name="shelf" options={{ title: 'Shelf & receipt check' }} />
        <Stack.Screen name="deal" options={{ title: 'Is this deal real?' }} />
        <Stack.Screen name="pro" options={{ title: 'SwiftScan Pro', presentation: 'modal' }} />
        <Stack.Screen name="receipts" options={{ title: 'Receipts & Deadlines' }} />
      </Stack>
      <SiriBridge />
    </>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AppProvider>
          <IapProvider>
            <RootStack />
          </IapProvider>
        </AppProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
