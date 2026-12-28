import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { IapProvider } from '../lib/iap';
import { SiriBridge } from '../lib/siri';
import { AppProvider, useApp } from '../lib/store';
import { ThemeProvider, useTheme } from '../lib/themeContext';

function OfflineSync() {
  const { queue, syncQueue } = useApp();
  useEffect(() => {
    if (!queue.length) return;
    const run = () => { void syncQueue(); };
    run();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') run();
    });
    const timer = setInterval(run, 20000);
    const online = () => run();
    const target = globalThis as { addEventListener?: (type: string, cb: () => void) => void; removeEventListener?: (type: string, cb: () => void) => void };
    target.addEventListener?.('online', online);
    return () => {
      sub.remove();
      clearInterval(timer);
      target.removeEventListener?.('online', online);
    };
  }, [queue.length, syncQueue]);
  return null;
}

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
        <Stack.Screen name="owner" options={{ title: 'Owner dashboard' }} />
        <Stack.Screen name="deals" options={{ title: 'Coupons & deals' }} />
        <Stack.Screen name="compare" options={{ title: 'Compare items' }} />
        <Stack.Screen name="trip" options={{ title: 'Cart Check' }} />
        <Stack.Screen name="yard" options={{ title: 'Yard sale' }} />
        <Stack.Screen name="flips" options={{ title: 'My Flips' }} />
        <Stack.Screen name="flip-compare" options={{ title: 'Compare' }} />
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
            <OfflineSync />
            <RootStack />
          </IapProvider>
        </AppProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
