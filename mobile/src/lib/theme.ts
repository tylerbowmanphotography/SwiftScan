import type { PriceRating } from './types';

/** Light-first "Paper & Ink" tokens with toned-down berry pink, synced with src/index.css. */
export const colors = {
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

export const radius = { sm: 10, md: 16, lg: 22, xl: 28 };

export const ratingStyle: Record<PriceRating, { label: string; color: string; tint: string; gradient: [string, string] }> = {
  STEAL: { label: 'Steal', color: colors.emerald, tint: 'rgba(16,185,129,0.12)', gradient: ['#047857', '#047857'] },
  GOOD_DEAL: { label: 'Good deal', color: colors.pink600, tint: 'rgba(190,24,93,0.10)', gradient: ['#be185d', '#be185d'] },
  FAIR: { label: 'Fair price', color: colors.amber, tint: 'rgba(180,83,9,0.10)', gradient: ['#b45309', '#b45309'] },
  OVERPRICED: { label: 'Overpriced', color: colors.rose, tint: 'rgba(190,18,60,0.10)', gradient: ['#be123c', '#be123c'] },
};

export const NEUTRAL_RATING: { label: string; color: string; tint: string; gradient: [string, string] } = {
  label: 'Check store prices',
  color: colors.textMuted,
  tint: 'rgba(87,83,78,0.10)',
  gradient: ['#334155', '#334155'],
};

export function money(n: number | undefined | null): string {
  if (n === undefined || n === null || !Number.isFinite(n)) return '—';
  return '$' + n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
}
