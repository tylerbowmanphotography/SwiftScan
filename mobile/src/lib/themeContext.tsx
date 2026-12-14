import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  getColors,
  getRatingStyle,
  LIGHT_COLORS,
  type ColorPalette,
  type RatingStyleMap,
  type ThemeMode,
} from './theme';

const THEME_KEY = 'swiftscan:theme:v1';

interface ThemeState {
  mode: ThemeMode;
  isDark: boolean;
  colors: ColorPalette;
  ratingStyle: RatingStyleMap;
  setMode: (mode: ThemeMode) => void;
  toggle: () => void;
}

const Ctx = createContext<ThemeState>({
  mode: 'light',
  isDark: false,
  colors: LIGHT_COLORS,
  ratingStyle: getRatingStyle(false),
  setMode: () => {},
  toggle: () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>('light');

  useEffect(() => {
    AsyncStorage.getItem(THEME_KEY)
      .then((raw) => {
        if (raw === 'dark' || raw === 'light') setModeState(raw);
      })
      .catch(() => {});
  }, []);

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    AsyncStorage.setItem(THEME_KEY, next).catch(() => {});
  }, []);

  const toggle = useCallback(() => {
    setModeState((prev) => {
      const next: ThemeMode = prev === 'dark' ? 'light' : 'dark';
      AsyncStorage.setItem(THEME_KEY, next).catch(() => {});
      return next;
    });
  }, []);

  const value = useMemo<ThemeState>(() => {
    const isDark = mode === 'dark';
    return {
      mode,
      isDark,
      colors: getColors(isDark),
      ratingStyle: getRatingStyle(isDark),
      setMode,
      toggle,
    };
  }, [mode, setMode, toggle]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme(): ThemeState {
  return useContext(Ctx);
}
