import type { Usage } from './api';
import { money } from './theme';
import type { SavedScanItem } from './types';

/** Shared with the widget extension. Must match `groupIdentifier` in app.json. */
export const WIDGET_APP_GROUP = 'group.store.swiftscan.app';

/** Widget extension bundle id. Must match `bundleIdentifier` in the expo-widgets plugin. */
export const WIDGET_BUNDLE_ID = 'store.swiftscan.app.widget';

/** Props written into the App Group timeline. Strings are already display-ready. */
export interface PriceWidgetProps {
  productName: string;
  fairPrice: string;
  scansLeft: string;
}

export const EMPTY_WIDGET: PriceWidgetProps = {
  productName: '',
  fairPrice: '',
  scansLeft: '',
};

/** "Unlimited" for Pro, otherwise how many free scans are left today. */
export function scansLeftLabel(usage: Usage | null | undefined): string {
  if (!usage) return '';
  if (usage.isPro) return 'Unlimited';
  if (usage.remaining == null || !Number.isFinite(usage.remaining)) return '';
  const n = Math.max(0, Math.floor(usage.remaining));
  return n === 1 ? '1 left today' : `${n} left today`;
}

/** Latest checked product (history is newest first) plus the current quota. */
export function priceWidgetProps(history: SavedScanItem[], usage: Usage | null | undefined): PriceWidgetProps {
  const item = history.find((entry) => (entry.scanResult?.productName || '').trim().length > 0);
  const result = item?.scanResult;
  const productName = result?.productName?.trim() || '';
  const fairPrice = result && typeof result.goodPrice === 'number' && Number.isFinite(result.goodPrice) && result.goodPrice > 0 ? money(result.goodPrice) : '';
  return { productName, fairPrice, scansLeft: scansLeftLabel(usage) };
}
