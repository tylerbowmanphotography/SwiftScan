import Constants, { ExecutionEnvironment } from 'expo-constants';
import { Platform } from 'react-native';
import type { Usage } from './api';
import type { SavedScanItem } from './types';
import { priceWidgetProps, type PriceWidgetProps } from './widgetSnapshot';

type WidgetHandle = { updateSnapshot: (props: PriceWidgetProps) => void };

let widget: WidgetHandle | null | undefined;
let loading: Promise<WidgetHandle | null> | null = null;

/**
 * The widget extension is not in Expo Go. Loading it there pulls in a native module that does not exist,
 * so skip it until a dev or store build includes expo-widgets.
 */
function loadWidget(): Promise<WidgetHandle | null> {
  if (widget !== undefined) return Promise.resolve(widget);
  if (Platform.OS !== 'ios' || Constants.executionEnvironment === ExecutionEnvironment.StoreClient) {
    widget = null;
    return Promise.resolve(null);
  }
  if (!loading) {
    loading = import('../widgets/PriceWidget')
      .then((mod) => {
        widget = mod.default;
        return widget;
      })
      .catch((err: unknown) => {
        console.warn('Home screen widget is unavailable until the next native build', err);
        widget = null;
        return null;
      });
  }
  return loading;
}

/**
 * Writes the latest price check and quota into the App Group and reloads the widget timeline.
 * updateSnapshot stores one timeline entry and calls WidgetCenter.reloadTimelines.
 */
export function syncPriceWidget(history: SavedScanItem[], usage: Usage | null | undefined) {
  const props = priceWidgetProps(history, usage);
  void loadWidget().then((handle) => {
    if (!handle) return;
    try {
      handle.updateSnapshot(props);
    } catch (err) {
      console.warn('Could not update the home screen widget', err);
    }
  });
}
