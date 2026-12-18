import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import * as api from './api';
import {
  parseTripItems,
  removeTripItem,
  tripItemFromScan,
  updateTripShelf,
  upsertTripItem,
  type TripItem,
} from './tripCart';
import {
  addYardSaleItem,
  parseYardSaleItems,
  removeYardSaleItem,
  updateYardAsking,
  updateYardFlip,
  updateYardQuantity,
  type YardFlipPatch,
  yardSaleItemFromScan,
  YARD_SALE_STORAGE_KEY,
  type YardSaleItem,
} from './yardSale';
import type { ProductScanResult, SavedScanItem } from './types';
import { syncPriceWidget } from './widgetSync';
import { FLIPS_STORAGE_KEY, parseFlips, type Flip } from './flips';
import { enqueueScan, flushOfflineQueue, OFFLINE_QUEUE_KEY, parseQueue, removeQueuedScan, type QueuedScan } from './offlineQueue';

const HISTORY_KEY = 'swiftscan:history:v1';
const TRIP_KEY = 'swiftscan:trip:v1';
const SYNCED_FOR_KEY = 'swiftscan:synced-for';
const MAX_HISTORY = 100;

type ScanType = NonNullable<SavedScanItem['scanType']>;

interface AppState {
  config: api.AppConfig | null;
  usage: api.Usage | null;
  user: api.AccountUser | null;
  history: SavedScanItem[];
  trip: TripItem[];
  yard: YardSaleItem[];
  flips: Flip[];
  queue: QueuedScan[];
  ready: boolean;
  refreshConfig: () => Promise<void>;
  setUsage: (u: api.Usage | undefined) => void;
  addScan: (result: ProductScanResult, scanType: ScanType, thumbnailUrl?: string) => SavedScanItem;
  updateItem: (id: string, patch: Partial<SavedScanItem>) => void;
  removeItem: (id: string) => void;
  clearHistory: () => void;
  getItem: (id: string) => SavedScanItem | undefined;
  addToTrip: (result: ProductScanResult, shelfPrice?: number) => void;
  updateTripShelfPrice: (id: string, shelfPrice?: number) => void;
  removeFromTrip: (id: string) => void;
  clearTrip: () => void;
  addYardFromScan: (result: ProductScanResult) => void;
  updateYardQty: (id: string, quantity: number) => void;
  updateYardAsk: (id: string, askingPrice?: number) => void;
  updateYardFlip: (id: string, patch: YardFlipPatch) => void;
  removeYardItem: (id: string) => void;
  clearYard: () => void;
  setFlips: (next: Flip[]) => void;
  enqueueOfflineScan: (body: Record<string, unknown>, yardSale?: boolean) => boolean;
  removeQueued: (id: string) => void;
  syncQueue: () => Promise<number>;
  signOut: () => Promise<void>;
}

const Ctx = createContext<AppState | null>(null);

const newId = () => `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

function mergeByProduct(a: SavedScanItem[], b: SavedScanItem[]) {
  const byName = new Map<string, SavedScanItem>();
  for (const item of [...a, ...b]) {
    const key = item.scanResult?.productName?.toLowerCase();
    if (!key) continue;
    const cur = byName.get(key);
    if (!cur || (item.timestamp || 0) > (cur.timestamp || 0)) {
      byName.set(key, { ...item, thumbnailUrl: item.thumbnailUrl || cur?.thumbnailUrl });
    }
  }
  return [...byName.values()].sort((x, y) => (y.timestamp || 0) - (x.timestamp || 0)).slice(0, MAX_HISTORY);
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [config, setConfig] = useState<api.AppConfig | null>(null);
  const [usage, setUsageState] = useState<api.Usage | null>(null);
  const [history, setHistory] = useState<SavedScanItem[]>([]);
  const [trip, setTrip] = useState<TripItem[]>([]);
  const [yard, setYard] = useState<YardSaleItem[]>([]);
  const [flips, setFlipsState] = useState<Flip[]>([]);
  const [queue, setQueue] = useState<QueuedScan[]>([]);
  const [ready, setReady] = useState(false);
  const queueRef = useRef<QueuedScan[]>([]);
  const syncing = useRef(false);
  const user = config?.user ?? null;
  const loaded = useRef(false);
  const syncedEmail = useRef<string | null>(null);

  const refreshConfig = useCallback(async () => {
    const cfg = await api.loadConfig();
    if (cfg) {
      setConfig(cfg);
      setUsageState(cfg.usage);
    }
  }, []);

  // Load local history + server config on launch.
  useEffect(() => {
    (async () => {
      try {
        const [rawHistory, rawTrip, rawYard, rawFlips, rawQueue] = await Promise.all([
          AsyncStorage.getItem(HISTORY_KEY),
          AsyncStorage.getItem(TRIP_KEY),
          AsyncStorage.getItem(YARD_SALE_STORAGE_KEY),
          AsyncStorage.getItem(FLIPS_STORAGE_KEY),
          AsyncStorage.getItem(OFFLINE_QUEUE_KEY),
        ]);
        if (rawHistory) setHistory(JSON.parse(rawHistory));
        if (rawTrip) setTrip(parseTripItems(rawTrip));
        if (rawYard) setYard(parseYardSaleItems(rawYard));
        if (rawFlips) setFlipsState(parseFlips(rawFlips));
        if (rawQueue) {
          const parsed = parseQueue(rawQueue);
          queueRef.current = parsed;
          setQueue(parsed);
        }
      } catch {}
      loaded.current = true;
      setReady(true);
      refreshConfig();
    })();
  }, [refreshConfig]);

  // Persist locally, and to the account when signed in.
  const pushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!loaded.current) return;
    AsyncStorage.setItem(HISTORY_KEY, JSON.stringify(history)).catch(() => {});
    if (user && syncedEmail.current === user.email) {
      if (pushTimer.current) clearTimeout(pushTimer.current);
      pushTimer.current = setTimeout(() => api.saveServerItems(history), 1200);
    }
  }, [history, user]);

  useEffect(() => {
    if (!loaded.current) return;
    AsyncStorage.setItem(TRIP_KEY, JSON.stringify(trip)).catch(() => {});
  }, [trip]);

  useEffect(() => {
    if (!loaded.current) return;
    AsyncStorage.setItem(YARD_SALE_STORAGE_KEY, JSON.stringify(yard)).catch(() => {});
  }, [yard]);

  useEffect(() => {
    queueRef.current = queue;
    if (!loaded.current) return;
    AsyncStorage.setItem(FLIPS_STORAGE_KEY, JSON.stringify(flips)).catch(() => {});
    AsyncStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue)).catch(() => {});
  }, [flips, queue]);

  // Home Screen widget: last price check and today's quota, via the App Group.
  useEffect(() => {
    if (!ready) return;
    syncPriceWidget(history, usage);
  }, [ready, history, usage]);

  // When signed in, pull saved items from the account and merge them in.
  useEffect(() => {
    if (!user) {
      syncedEmail.current = null;
      return;
    }
    let cancelled = false;
    (async () => {
      const server = await api.fetchServerItems();
      if (cancelled || server === null) return;
      const previous = await AsyncStorage.getItem(SYNCED_FOR_KEY);
      setHistory((local) => (previous && previous !== user.email ? mergeByProduct(server, []) : mergeByProduct(local, server)));
      syncedEmail.current = user.email;
      AsyncStorage.setItem(SYNCED_FOR_KEY, user.email).catch(() => {});
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  const setUsage = useCallback((u: api.Usage | undefined) => {
    if (u) setUsageState(u);
  }, []);

  const addScan = useCallback((result: ProductScanResult, scanType: ScanType, thumbnailUrl?: string) => {
    const item: SavedScanItem = {
      id: newId(),
      timestamp: Date.now(),
      scanResult: result,
      scanType,
      thumbnailUrl: thumbnailUrl || result.identification?.imageUrl,
      isBookmarked: false,
    };
    setHistory((h) => [item, ...h.filter((x) => x.scanResult.productName !== result.productName || x.isBookmarked)].slice(0, MAX_HISTORY));
    return item;
  }, []);

  const updateItem = useCallback((id: string, patch: Partial<SavedScanItem>) => {
    setHistory((h) => h.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  }, []);

  const removeItem = useCallback((id: string) => setHistory((h) => h.filter((x) => x.id !== id)), []);
  const clearHistory = useCallback(() => setHistory((h) => h.filter((x) => x.isBookmarked)), []);
  const getItem = useCallback((id: string) => history.find((x) => x.id === id), [history]);

  const addToTrip = useCallback((result: ProductScanResult, shelfPrice?: number) => {
    setTrip((prev) => upsertTripItem(prev, tripItemFromScan(result, shelfPrice)));
  }, []);
  const updateTripShelfPrice = useCallback((id: string, shelfPrice?: number) => {
    setTrip((prev) => updateTripShelf(prev, id, shelfPrice));
  }, []);
  const removeFromTrip = useCallback((id: string) => {
    setTrip((prev) => removeTripItem(prev, id));
  }, []);
  const clearTrip = useCallback(() => setTrip([]), []);

  const addYardFromScan = useCallback((result: ProductScanResult) => {
    const item = yardSaleItemFromScan(result);
    if (!item) return;
    setYard((prev) => addYardSaleItem(prev, item));
  }, []);
  const updateYardQty = useCallback((id: string, quantity: number) => {
    setYard((prev) => updateYardQuantity(prev, id, quantity));
  }, []);
  const updateYardAsk = useCallback((id: string, askingPrice?: number) => {
    setYard((prev) => updateYardAsking(prev, id, askingPrice));
  }, []);
  const updateYardFlipState = useCallback((id: string, patch: YardFlipPatch) => {
    setYard((prev) => updateYardFlip(prev, id, patch));
  }, []);
  const removeYardItem = useCallback((id: string) => setYard((prev) => removeYardSaleItem(prev, id)), []);
  const clearYard = useCallback(() => setYard([]), []);

  const setFlips = useCallback((next: Flip[]) => setFlipsState(next), []);

  const enqueueOfflineScan = useCallback((body: Record<string, unknown>, yardSale = false) => {
    const next = enqueueScan(queueRef.current, body, Date.now(), yardSale);
    if (!next) return false;
    queueRef.current = next;
    setQueue(next);
    return true;
  }, []);

  const removeQueued = useCallback((id: string) => {
    setQueue((prev) => removeQueuedScan(prev, id));
  }, []);

  const syncQueue = useCallback(async () => {
    if (syncing.current || queueRef.current.length === 0) return 0;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return 0;
    syncing.current = true;
    try {
      const online = await fetch(`${api.API_BASE}/api/health`).then((res) => res.ok).catch(() => false);
      if (!online) return 0;
      const { remaining, found } = await flushOfflineQueue(queueRef.current, async (body) => {
        const out = await api.scan(body as api.ScanInput);
        if (out.kind === 'found') return { type: 'found', data: out.data };
        if (out.kind === 'limit') return { type: 'limit' };
        if (out.kind === 'error' && (out.network || /took too long/i.test(out.message))) return { type: 'stop' };
        return { type: 'done' };
      });
      queueRef.current = remaining;
      setQueue(remaining);
      for (const item of found) {
        const scanType = item.kind === 'barcode' ? 'barcode' : item.kind === 'photo' ? 'camera' : 'search';
        addScan(item.data as ProductScanResult, scanType);
        if (item.yardSale) addYardFromScan(item.data as ProductScanResult);
      }
      return found.length;
    } finally {
      syncing.current = false;
    }
  }, [addScan, addYardFromScan]);

  const signOut = useCallback(async () => {
    await api.logout();
    syncedEmail.current = null;
    await refreshConfig();
  }, [refreshConfig]);

  const value = useMemo<AppState>(
    () => ({
      config,
      usage,
      user,
      history,
      trip,
      yard,
      ready,
      refreshConfig,
      setUsage,
      addScan,
      updateItem,
      removeItem,
      clearHistory,
      getItem,
      addToTrip,
      updateTripShelfPrice,
      removeFromTrip,
      clearTrip,
      addYardFromScan,
      updateYardQty,
      updateYardAsk,
      updateYardFlip: updateYardFlipState,
      removeYardItem,
      clearYard,
      setFlips,
      enqueueOfflineScan,
      removeQueued,
      syncQueue,
      signOut,
      flips,
      queue,
    }),
    [
      config,
      usage,
      user,
      history,
      trip,
      yard,
      flips,
      queue,
      ready,
      refreshConfig,
      setUsage,
      addScan,
      updateItem,
      removeItem,
      clearHistory,
      getItem,
      addToTrip,
      updateTripShelfPrice,
      removeFromTrip,
      clearTrip,
      addYardFromScan,
      updateYardQty,
      updateYardAsk,
      updateYardFlipState,
      removeYardItem,
      clearYard,
      setFlips,
      enqueueOfflineScan,
      removeQueued,
      syncQueue,
      signOut,
    ],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp must be used inside AppProvider');
  return v;
}
