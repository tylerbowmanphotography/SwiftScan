import type { PriceRating } from './types';

export type ThemeMode = 'light' | 'dark';

export interface ColorPalette {
  pink400: string;
  pink500: string;
  pink600: string;
  pink700: string;
  pink800: string;
  ink950: string;
  ink900: string;
  ink800: string;
  ink700: string;
  line: string;
  text: string;
  textMuted: string;
  textFaint: string;
  emerald: string;
  amber: string;
  rose: string;
  white: string;
}

/** Light-first "Paper & Ink" tokens with toned-down berry pink, synced with src/index.css. */
export const LIGHT_COLORS: ColorPalette = {
  pink400: '#be185d',
  pink500: '#d63c73',
  pink600: '#be185d',
  pink700: '#9d174d',
  pink800: '#831843',
  ink950: '#f7f6f3',
  ink900: '#ffffff',
  ink800: '#efede8',
  ink700: '#e4e1da',
  line: '#e5e2db',
  text: '#141413',
  textMuted: '#57534e',
  textFaint: '#78716c',
  emerald: '#047857',
  amber: '#b45309',
  rose: '#be123c',
  white: '#ffffff',
};

/** Charcoal dark mode tokens, synced with src/index.css dark palette. */
export const DARK_COLORS: ColorPalette = {
  pink400: '#e56b96',
  pink500: '#d63c73',
  pink600: '#be185d',
  pink700: '#9d174d',
  pink800: '#831843',
  ink950: '#111214',
  ink900: '#181a1e',
  ink800: '#22252b',
  ink700: '#2c3038',
  line: 'rgba(255,255,255,0.10)',
  text: '#f8fafc',
  textMuted: '#94a3b8',
  textFaint: '#64748b',
  emerald: '#34d399',
  amber: '#fbbf24',
  rose: '#fb7185',
  white: '#ffffff',
};

export const colors = LIGHT_COLORS;

export function getColors(isDark: boolean): ColorPalette {
  return isDark ? DARK_COLORS : LIGHT_COLORS;
}

export const radius = { sm: 10, md: 16, lg: 22, xl: 28 };

export type RatingStyleMap = Record<PriceRating, { label: string; color: string; tint: string; gradient: [string, string] }>;

export function getRatingStyle(isDark: boolean): RatingStyleMap {
  const c = getColors(isDark);
  return {
    STEAL: { label: 'Steal', color: c.emerald, tint: 'rgba(16,185,129,0.12)', gradient: ['#047857', '#047857'] },
    GOOD_DEAL: { label: 'Good deal', color: isDark ? c.pink400 : c.pink600, tint: 'rgba(190,24,93,0.10)', gradient: ['#be185d', '#be185d'] },
    FAIR: { label: 'Fair price', color: c.amber, tint: 'rgba(180,83,9,0.10)', gradient: ['#b45309', '#b45309'] },
    OVERPRICED: { label: 'Overpriced', color: c.rose, tint: 'rgba(190,18,60,0.10)', gradient: ['#be123c', '#be123c'] },
  };
}

export const ratingStyle = getRatingStyle(false);

export const NEUTRAL_RATING: { label: string; color: string; tint: string; gradient: [string, string] } = {
  label: 'Check store prices',
  color: LIGHT_COLORS.textMuted,
  tint: 'rgba(87,83,78,0.10)',
  gradient: ['#334155', '#334155'],
};

export function money(n: number | undefined | null): string {
  if (n === undefined || n === null || !Number.isFinite(n)) return '—';
  return '$' + n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
}
