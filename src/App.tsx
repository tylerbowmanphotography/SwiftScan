import React, { lazy, Suspense, useState, useEffect, useRef } from 'react';
import {
  Camera,
  Search,
  Sparkles,
  Tag,
  Bookmark,
  ArrowRight,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

import { Header } from './components/Header';
import { BlackFridayBanner } from './components/BlackFridayBanner';
import { BlackFridayLanding, SalePrefill } from './components/BlackFridayLanding';
import { DealsPage } from './components/DealsPage';
import { SharedGiftList } from './components/SharedGiftList';
import { decodeShare } from './utils/giftList';
import { CameraScannerModal, type LookupPreview } from './components/CameraScannerModal';
import { ProductResultView } from './components/ProductResultView';
import { ScanHistoryDrawer } from './components/ScanHistoryDrawer';
import { TripDrawer } from './components/TripDrawer';
import { YardSaleDrawer } from './components/YardSaleDrawer';
import { ReceiptsDrawer } from './components/ReceiptsDrawer';
import { FlipsDrawer } from './components/FlipsDrawer';
import { FlipCompareModal } from './components/FlipCompareModal';
import { OfflineQueueBanner } from './components/OfflineQueueBanner';
import { ManualSearchModal } from './components/ManualSearchModal';
import { UpgradeModal } from './components/UpgradeModal';
import { Footer } from './components/Footer';
import { AccountModal } from './components/AccountModal';
import { Hero, HowItWorks, Features, ProSection, SectionHeading } from './components/Landing';

import { ProductScanResult, SavedScanItem, SampleProductPreset, UnidentifiedBarcode } from './types';
import { SAMPLE_PRESETS } from './data/samplePresets';
import { searchQueryForPreset } from './utils/searchQuery';
import { toPublicError } from './utils/publicError';
import { formatUsd } from './utils/money';
import {
  parseTripItems,
  removeTripItem,
  tripItemFromScan,
  tripItemId,
  updateTripShelf,
  upsertTripItem,
  type TripItem,
} from './utils/tripCart';
import {
  addYardSaleItem,
  parseYardSaleItems,
  removeYardSaleItem,
  updateYardAsking,
  updateYardFlip,
  updateYardQuantity,
  yardSaleItemFromScan,
  yardSaleItemId,
  yardSaleScanGate,
  YARD_SALE_STORAGE_KEY,
  type YardSaleItem,
} from './utils/yardSale';
import {
  activeFlipCount,
  FLIPS_STORAGE_KEY,
  parseFlips,
  type Flip,
  type FlipPrefill,
} from './utils/flips';
import {
  enqueueScan,
  flushOfflineQueue,
  isNetworkLoss,
  OFFLINE_QUEUE_KEY,
  parseQueue,
  removeQueuedScan,
  type QueuedScan,
} from './utils/offlineQueue';
import {
  validateAndOptimizeImage,
  validateSearchQuery,
  validateBarcode,
} from './utils/imageValidation';
import {
  scanFetch, loadConfig, verifyCheckout, fetchServerItems, pushServerItems, saveServerAlert, removeServerAlert,
  captureReferral, applyReferral, openBillingPortal,
  USAGE_EVENT, LIMIT_EVENT, AppConfig, Usage, AccountUser,
} from './utils/api';
import { mergeFoundPrices, needsPriceSearch } from './utils/findPrices';
import { parseReceipts, RECEIPT_STORAGE_KEY, SAVE_RECEIPT_EVENT, type ReceiptSeed } from './utils/receipts';

// Only the owner ever loads this.
const OwnerDashboard = lazy(() => import('./components/OwnerDashboard').then((m) => ({ default: m.OwnerDashboard })));

// Survives a strict-mode remount so ?barcode= / ?q= / ?scan=1 only fires once per page load.
let consumedPriceLaunch = '';

export default function App() {
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [salePrefill, setSalePrefill] = useState<SalePrefill | null>(null);
  const sharedGifts = typeof window !== 'undefined' && window.location.pathname.replace(/\/$/, '') === '/gifts' ? decodeShare(window.location.hash) : null;
  const isBfPage = typeof window !== 'undefined' && window.location.pathname.replace(/\/$/, '') === '/black-friday';
  const isDealsPage = typeof window !== 'undefined' && window.location.pathname.replace(/\/$/, '') === '/deals';
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);

  const [isLoading, setIsLoading] = useState(false);
  const [lookupPreview, setLookupPreview] = useState<LookupPreview | null>(null);
  const [errorMessage, setRawError] = useState<string | null>(null);
  const setErrorMessage = (message: string | null) => setRawError(message == null || message === '' ? null : toPublicError(message));
  const errorRef = useRef<HTMLDivElement>(null);
  // Links in the owner's emails open the dashboard directly.
  const [ownerOpen, setOwnerOpen] = useState(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('owner') === '1');

  const [currentScanResult, setCurrentScanResult] = useState<ProductScanResult | null>(null);
  const [unidentified, setUnidentified] = useState<UnidentifiedBarcode | null>(null);
  // Last barcode the databases didn't know; sent with the next photo/search so the server learns it.
  const pendingBarcode = useRef<{ code: string; at: number } | null>(null);
  // Captured during render, before effects strip the query string (Stripe return does that).
  const launchSearch = useRef(typeof window === 'undefined' ? '' : window.location.search);
  const takePendingBarcode = () => {
    const p = pendingBarcode.current;
    pendingBarcode.current = null; // one follow-up scan only, so it can't attach to an unrelated item later
    return p && Date.now() - p.at < 10 * 60_000 ? p.code : undefined;
  };
  const [lastCapturedImage, setLastCapturedImage] = useState<string | undefined>(undefined);

  const [isDarkMode, setIsDarkMode] = useState(() => document.documentElement.classList.contains('dark'));
  const themeChosen = useRef(false);
  // The floating mobile scan button only appears after the hero's own scan button has scrolled away.
  const [showScanFab, setShowScanFab] = useState(false);
  useEffect(() => {
    const onScroll = () => setShowScanFab(window.scrollY > 520);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Monetization state: public config (affiliate IDs, paid tier flag) and free-scan usage
  const [appConfig, setAppConfig] = useState<AppConfig | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [limitModal, setLimitModal] = useState<{ message?: string } | null>(null);
  const [checkoutNotice, setCheckoutNotice] = useState<string | null>(null);
  const [user, setUser] = useState<AccountUser | null>(null);
  const [accountModal, setAccountModal] = useState<{ reason?: string } | null>(null);
  const syncedEmail = useRef<string | null>(null);
  // A target price set while signed out; saved as an email alert once the user signs in.
  const pendingAlert = useRef<{ name: string; brand?: string; price: number } | null>(null);

  const refreshConfig = async () => {
    const cfg = await loadConfig();
    if (cfg) {
      setAppConfig(cfg);
      setUsage(cfg.usage);
      setUser(cfg.user || null);
    }
    return cfg;
  };

  // After signing in, finish a Stripe checkout that came back before the user was signed in.
  const finishPendingCheckout = async () => {
    const pending = sessionStorage.getItem('ss_pending_checkout');
    if (!pending) return;
    sessionStorage.removeItem('ss_pending_checkout');
    const r = await verifyCheckout(pending);
    setCheckoutNotice(r.ok ? 'SwiftScan Pro is active on your account. It follows you on any device you sign in on.' : (r.error || 'Could not confirm your payment.'));
    if (r.ok) await refreshConfig();
  };

  const handleAuthChanged = async () => {
    const cfg = await refreshConfig();
    if (cfg?.user) {
      setAccountModal(null);
      const alert = pendingAlert.current;
      pendingAlert.current = null;
      if (alert) {
        const r = await saveServerAlert(alert.name, alert.brand, alert.price);
        if (!r.ok) setErrorMessage(r.error || 'Could not save the email alert.');
      }
      await finishPendingCheckout();
    }
  };

  useEffect(() => {
    refreshConfig();
    const onUsage = (e: Event) => setUsage((e as CustomEvent).detail as Usage);
    const onLimit = (e: Event) => {
      setLimitModal({ message: (e as CustomEvent).detail?.message });
      setErrorMessage(null);
    };
    window.addEventListener(USAGE_EVENT, onUsage);
    window.addEventListener(LIMIT_EVENT, onLimit);

    // ?ref=CODE is saved before Stripe's return URL wipes the query string.
    const params = new URLSearchParams(window.location.search);
    const refParam = (params.get('ref') || '').trim().toLowerCase();
    if (/^[a-z0-9]{4,12}$/.test(refParam)) {
      try {
        localStorage.setItem('ss_ref', refParam);
      } catch {
        /* private mode */
      }
      captureReferral(refParam).catch(() => {});
      params.delete('ref');
      const next = params.toString();
      if (!params.get('checkout')) {
        window.history.replaceState({}, '', window.location.pathname + (next ? `?${next}` : '') + window.location.hash);
      }
      refreshConfig().then((cfg) => {
        if (cfg?.user) applyReferral(refParam).catch(() => {});
      });
    }
    // ?billing=1 (from the iPhone app): open the Stripe billing portal, signing in first if needed.
    if (params.get('billing') === '1') {
      params.delete('billing');
      const rest = params.toString();
      window.history.replaceState({}, '', window.location.pathname + (rest ? `?${rest}` : '') + window.location.hash);
      refreshConfig().then((cfg) => {
        if (!cfg?.user) {
          setAccountModal({ reason: 'Sign in to manage your SwiftScan Pro billing.' });
          return;
        }
        openBillingPortal().then((r) => {
          if (r.url) window.location.assign(r.url);
          else setErrorMessage(r.error || 'Could not open billing right now.');
        });
      });
    }
    // Returning from Stripe Checkout
    const checkout = params.get('checkout');
    if (checkout) {
      const sessionId = params.get('session_id');
      window.history.replaceState({}, '', window.location.pathname);
      if (checkout === 'success' && sessionId) {
        verifyCheckout(sessionId).then((r) => {
          if (r.signInRequired) {
            sessionStorage.setItem('ss_pending_checkout', sessionId);
            setAccountModal({ reason: 'Payment received. Sign in with your email to activate Pro on your account.' });
            return;
          }
          setCheckoutNotice(r.ok ? 'Welcome to SwiftScan Pro! Scans are now unlimited.' : (r.error || 'Could not confirm your payment.'));
          if (r.ok) refreshConfig();
        });
      } else if (checkout === 'cancel') {
        setCheckoutNotice('Checkout canceled. You have not been charged.');
      }
    }
    return () => {
      window.removeEventListener(USAGE_EVENT, onUsage);
      window.removeEventListener(LIMIT_EVENT, onLimit);
    };
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDarkMode);
    document.documentElement.style.colorScheme = isDarkMode ? 'dark' : 'light';
    if (!themeChosen.current) return;
    try {
      localStorage.setItem('ss_theme', isDarkMode ? 'dark' : 'light');
    } catch {
      /* private mode */
    }
  }, [isDarkMode]);

  useEffect(() => {
    if (!errorMessage) return;
    errorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [errorMessage]);

  const [savedItems, setSavedItems] = useState<SavedScanItem[]>(() => {
    try {
      const stored = localStorage.getItem('ps_saved_scans');
      return stored ? JSON.parse(stored) : [];
    } catch (e) {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('ps_saved_scans', JSON.stringify(savedItems));
    } catch (e) {
      console.warn('LocalStorage save failed:', e);
    }
  }, [savedItems]);

  const [tripItems, setTripItems] = useState<TripItem[]>(() => {
    try {
      return parseTripItems(localStorage.getItem('swiftscan:trip:v1'));
    } catch {
      return [];
    }
  });
  const [isTripOpen, setIsTripOpen] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem('swiftscan:trip:v1', JSON.stringify(tripItems));
    } catch {
      /* ignore storage failure */
    }
  }, [tripItems]);

  const [yardItems, setYardItems] = useState<YardSaleItem[]>(() => {
    try {
      return parseYardSaleItems(localStorage.getItem(YARD_SALE_STORAGE_KEY));
    } catch {
      return [];
    }
  });
  const [isYardOpen, setIsYardOpen] = useState(false);
  const [isReceiptsOpen, setIsReceiptsOpen] = useState(() => typeof window !== 'undefined' && window.location.pathname.replace(/\/$/, '') === '/receipts');
  const [receiptSeed, setReceiptSeed] = useState<ReceiptSeed | null>(null);
  const [receiptCount, setReceiptCount] = useState(() => {
    try {
      return parseReceipts(localStorage.getItem(RECEIPT_STORAGE_KEY)).length;
    } catch {
      return 0;
    }
  });
  const [isFlipsOpen, setIsFlipsOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [flipPrefill, setFlipPrefill] = useState<FlipPrefill | null>(null);
  const [prefillToken, setPrefillToken] = useState(0);
  const [flips, setFlips] = useState<Flip[]>(() => {
    try {
      return parseFlips(localStorage.getItem(FLIPS_STORAGE_KEY));
    } catch {
      return [];
    }
  });
  const [offlineQueue, setOfflineQueue] = useState<QueuedScan[]>(() => {
    try {
      return parseQueue(localStorage.getItem(OFFLINE_QUEUE_KEY));
    } catch {
      return [];
    }
  });
  const [syncingQueue, setSyncingQueue] = useState(false);
  const queueRef = useRef<QueuedScan[]>([]);
  const flushLock = useRef(false);
  const lastPayload = useRef<Record<string, unknown> | null>(null);
  const [yardBatch, setYardBatch] = useState(false);
  const yardBatchRef = useRef(false);

  useEffect(() => {
    try {
      localStorage.setItem(YARD_SALE_STORAGE_KEY, JSON.stringify(yardItems));
    } catch {
      /* ignore storage failure */
    }
  }, [yardItems]);

  useEffect(() => {
    const refreshCount = () => {
      try {
        setReceiptCount(parseReceipts(localStorage.getItem(RECEIPT_STORAGE_KEY)).length);
      } catch {
        setReceiptCount(0);
      }
    };
    const onSave = (event: Event) => {
      setReceiptSeed((event as CustomEvent<ReceiptSeed>).detail || { source: 'manual', itemTitle: '' });
      setIsReceiptsOpen(true);
    };
    window.addEventListener('swiftscan:receipts', refreshCount);
    window.addEventListener(SAVE_RECEIPT_EVENT, onSave);
    return () => {
      window.removeEventListener('swiftscan:receipts', refreshCount);
      window.removeEventListener(SAVE_RECEIPT_EVENT, onSave);
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(FLIPS_STORAGE_KEY, JSON.stringify(flips));
    } catch {
      /* ignore storage failure */
    }
  }, [flips]);

  useEffect(() => {
    queueRef.current = offlineQueue;
    try {
      localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(offlineQueue));
    } catch {
      /* a large photo may not fit; the in-memory queue still sends this session */
    }
  }, [offlineQueue]);

  const holdIfOffline = (body: Record<string, unknown> | null, err?: unknown): boolean => {
    if (!body) return false;
    const online = typeof navigator === 'undefined' ? true : navigator.onLine;
    const lost = online === false || (!!err && isNetworkLoss({ online, error: err }));
    if (!lost) return false;
    const next = enqueueScan(queueRef.current, body, Date.now(), yardBatchRef.current);
    if (!next) return false;
    queueRef.current = next;
    setOfflineQueue(next);
    setErrorMessage(null);
    setIsScannerOpen(false);
    setIsSearchOpen(false);
    cancelYardBatch();
    return true;
  };

  const setYardBatchMode = (on: boolean) => {
    yardBatchRef.current = on;
    setYardBatch(on);
  };

  const finishYardSaleScan = (result: ProductScanResult) => {
    if (!yardBatchRef.current) return;
    setYardBatchMode(false);
    const item = yardSaleItemFromScan(result);
    if (!item) return;
    setYardItems((prev) => addYardSaleItem(prev, item));
    setIsYardOpen(true);
  };

  const cancelYardBatch = () => setYardBatchMode(false);

  const accountIsPro = !!(usage?.isPro || user?.isPro);

  const openYardUpgrade = () => {
    setLimitModal(
      usage && !accountIsPro && usage.exhausted
        ? {
            message:
              "You've used your free scans for today. Each yard sale scan counts as one scan. Upgrade to SwiftScan Pro for unlimited scans, or come back tomorrow.",
          }
        : {},
    );
  };

  const beginYardScan = (kind: 'camera' | 'search') => {
    if (yardSaleScanGate(usage ? { isPro: accountIsPro, exhausted: usage.exhausted } : null) === 'upgrade') {
      openYardUpgrade();
      return;
    }
    setYardBatchMode(true);
    setIsYardOpen(false);
    if (kind === 'camera') setIsScannerOpen(true);
    else setIsSearchOpen(true);
  };

  // Account sync: when signed in, saved items follow the account across devices.
  useEffect(() => {
    if (!user) {
      syncedEmail.current = null;
      return;
    }
    let cancelled = false;
    (async () => {
      const server = await fetchServerItems();
      if (cancelled || server === null) return;
      const previous = localStorage.getItem('ps_synced_for');
      setSavedItems((local) => {
        const localThumbs = new Map(local.map((i) => [i.scanResult.productName, i.thumbnailUrl]));
        const withThumbs = (list: SavedScanItem[]) => list.map((i) => ({ ...i, thumbnailUrl: i.thumbnailUrl || localThumbs.get(i.scanResult.productName) }));
        if (previous === user.email) return server.length === 0 && local.length > 0 ? local : withThumbs(server);
        if (previous && previous !== user.email) return withThumbs(server); // different account on this device
        // first sync for this device: union by product, newest wins
        const byName = new Map<string, SavedScanItem>();
        for (const item of [...local, ...server]) {
          const cur = byName.get(item.scanResult.productName);
          if (!cur || (item.timestamp || 0) > (cur.timestamp || 0)) byName.set(item.scanResult.productName, item);
        }
        return withThumbs([...byName.values()].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)));
      });
      localStorage.setItem('ps_synced_for', user.email);
      syncedEmail.current = user.email;
    })();
    return () => { cancelled = true; };
  }, [user?.email]);

  useEffect(() => {
    if (!user || syncedEmail.current !== user.email) return;
    const t = setTimeout(() => {
      // Camera thumbnails are large data: URLs; only the item data syncs.
      pushServerItems(savedItems.map(({ thumbnailUrl, ...rest }) => (thumbnailUrl && thumbnailUrl.startsWith('https://') && thumbnailUrl.length < 500 ? { ...rest, thumbnailUrl } : rest)));
    }, 1500);
    return () => clearTimeout(t);
  }, [savedItems, user?.email]);

  const addToHistory = (
    result: ProductScanResult,
    scanType: 'barcode' | 'camera' | 'search' | 'preset',
    thumbnailUrl?: string
  ) => {
    setSavedItems((prev) => {
      const existing = prev.find((item) => item.scanResult.productName === result.productName);
      const isBookmarked = existing ? existing.isBookmarked : false;
      const userNotes = existing ? existing.userNotes : undefined;
      
      const filtered = prev.filter((item) => item.scanResult.productName !== result.productName);
      
      const newItem: SavedScanItem = {
        id: 'scan_' + Date.now(),
        timestamp: Date.now(),
        thumbnailUrl: thumbnailUrl || existing?.thumbnailUrl,
        scanResult: result,
        userNotes,
        scanType,
        isBookmarked,
      };

      return [newItem, ...filtered];
    });
  };

  const flushQueue = async () => {
    if (flushLock.current || queueRef.current.length === 0) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    flushLock.current = true;
    setSyncingQueue(true);
    try {
      const { remaining, found } = await flushOfflineQueue(queueRef.current, async (body) => {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return { type: 'stop' };
        try {
          const res = await scanFetch(body);
          if (res.status === 429) return { type: 'limit' };
          if (!res.ok) return res.status >= 500 || res.status === 0 ? { type: 'stop' } : { type: 'done' };
          const data = await res.json();
          if (data?.success && data?.data) return { type: 'found', data: data.data };
          return { type: 'done' };
        } catch (err) {
          return isNetworkLoss({ online: typeof navigator !== 'undefined' ? navigator.onLine : undefined, error: err })
            ? { type: 'stop' }
            : { type: 'stop' };
        }
      });
      queueRef.current = remaining;
      setOfflineQueue(remaining);
      for (const item of found) {
        const result = item.data as ProductScanResult;
        const scanType = item.kind === 'barcode' ? 'barcode' : item.kind === 'photo' ? 'camera' : 'search';
        addToHistory(result, scanType);
        setCurrentScanResult(result);
        setUnidentified(null);
        if (item.yardSale) {
          const yardItem = yardSaleItemFromScan(result);
          if (yardItem) setYardItems((prev) => addYardSaleItem(prev, yardItem));
        }
      }
    } finally {
      flushLock.current = false;
      setSyncingQueue(false);
    }
  };
  const flushRef = useRef(flushQueue);
  flushRef.current = flushQueue;

  useEffect(() => {
    const onOnline = () => { void flushRef.current(); };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, []);

  useEffect(() => {
    if (!offlineQueue.length) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const timer = window.setTimeout(() => { void flushRef.current(); }, 1200);
    return () => window.clearTimeout(timer);
  }, [offlineQueue.length]);

  /**
   * Robust Image Scanner with client-side pre-validation and explicit API error propagation
   */
  const handleScanImage = async (rawBase64Data: string) => {
    lastPayload.current = null;
    setIsLoading(true);
    setLookupPreview(null);
    setErrorMessage(null);

    try {
      // 1. Client-Side Input Payload Validation & Optimization
      const optimized = await validateAndOptimizeImage(rawBase64Data);
      setLastCapturedImage(optimized.base64Data);

      const payload = {
          imageBase64: optimized.base64Data,
          imageBase64Hi: optimized.hiResBase64,
          mimeType: optimized.mimeType,
          linkBarcode: takePendingBarcode(),
          priceLookup: true,
        };
      lastPayload.current = payload;
      if (holdIfOffline(payload)) return;

      // 2. Send API Request
      const res = await scanFetch(payload);

      // 3. Response Handling with Explicit Error Details
      if (!res.ok) {
        let serverErrorMsg = '';
        try {
          const errorJson = await res.json();
          serverErrorMsg = errorJson.error || errorJson.message || '';
        } catch {
          const rawText = await res.text().catch(() => '');
          serverErrorMsg = rawText.length < 200 ? rawText : '';
        }

        if (serverErrorMsg) {
          throw new Error(`API Error (${res.status}): ${serverErrorMsg}`);
        } else if (res.status === 404) {
          throw new Error('API Error (404): The /api/scan endpoint was not found. Please verify the backend server is running.');
        } else if (res.status === 413) {
          throw new Error('API Error (413): The image payload is too large. Please select a smaller photo or lower resolution.');
        } else {
          throw new Error(`API Error (status ${res.status} ${res.statusText || 'Unknown'}): Failed to process product scan.`);
        }
      }

      const data = await res.json();
      if (!data.success || !data.data) {
        throw new Error(data.error || data.message || 'API returned an invalid scan payload without product data.');
      }

      // 4. Success State
      setCurrentScanResult(data.data);
      setUnidentified(null);
      addToHistory(data.data, 'camera', optimized.base64Data);
      finishYardSaleScan(data.data);
      setIsScannerOpen(false);
    } catch (err: any) {
      if (holdIfOffline(lastPayload.current, err)) return;
      console.error('Scan error:', err);
      const detailedMessage = err?.message || 'An unexpected error occurred while analyzing the product photo.';
      setErrorMessage(detailedMessage);
      cancelYardBatch();
      setIsScannerOpen(false);
    } finally {
      setIsLoading(false);
    }
  };

  /**
   * Search Text with pre-validation and explicit error propagation
   */
  const handleSearchText = async (textQuery: string) => {
    lastPayload.current = null;
    setIsLoading(true);
    setLookupPreview(null);
    setErrorMessage(null);
    setLastCapturedImage(undefined);

    try {
      // 1. Input Payload Validation
      const cleanedQuery = validateSearchQuery(textQuery);

      const payload = { textQuery: cleanedQuery, linkBarcode: takePendingBarcode() };
      lastPayload.current = payload;
      if (holdIfOffline(payload)) return;

      // 2. Send API Request
      const res = await scanFetch(payload);

      // 3. Response Handling
      if (!res.ok) {
        let serverErrorMsg = '';
        try {
          const errorJson = await res.json();
          serverErrorMsg = errorJson.error || errorJson.message || '';
        } catch {
          const rawText = await res.text().catch(() => '');
          serverErrorMsg = rawText.length < 200 ? rawText : '';
        }

        if (serverErrorMsg) {
          throw new Error(`Search API Error (${res.status}): ${serverErrorMsg}`);
        } else if (res.status === 404) {
          throw new Error('Search API Error (404): The /api/scan endpoint was not found.');
        } else {
          throw new Error(`Search API Error (status ${res.status}): Failed to search product.`);
        }
      }

      const data = await res.json();
      if (!data.success || !data.data) {
        throw new Error(data.error || 'Failed to find product data for query.');
      }

      setCurrentScanResult(data.data);
      setUnidentified(null);
      addToHistory(data.data, 'search');
      finishYardSaleScan(data.data);
      setIsSearchOpen(false);
      setIsScannerOpen(false);
    } catch (err: any) {
      if (holdIfOffline(lastPayload.current, err)) return;
      console.error('Search error:', err);
      setErrorMessage(err?.message || 'Search query could not be completed.');
      cancelYardBatch();
      setIsSearchOpen(false);
      setIsScannerOpen(false);
    } finally {
      setIsLoading(false);
    }
  };

  /**
   * Barcode Scan with pre-validation and explicit error propagation
   */
  const handleScanBarcode = async (barcode: string) => {
    lastPayload.current = null;
    setIsLoading(true);
    setLookupPreview(null);
    setErrorMessage(null);
    setUnidentified(null);
    setLastCapturedImage(undefined);
    let active = true;

    try {
      // 1. Input Validation
      const cleanCode = validateBarcode(barcode);

      // 2. Fire instant barcode DB preview in parallel with the full priced scan
      fetch('/api/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ barcode: cleanCode }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (active && d?.success && d.found && d.product?.name) {
            setLookupPreview({ name: d.product.name, brand: d.product.brand, imageUrl: d.product.imageUrl });
          }
        })
        .catch(() => {});

      const payload = { barcode: cleanCode };
      lastPayload.current = payload;
      if (holdIfOffline(payload)) return;

      const res = await scanFetch(payload);

      // 3. Response Handling
      if (!res.ok) {
        let serverErrorMsg = '';
        let errorCode = '';
        try {
          const errorJson = await res.json();
          serverErrorMsg = errorJson.error || errorJson.message || '';
          errorCode = errorJson.code || '';
        } catch {
          const rawText = await res.text().catch(() => '');
          serverErrorMsg = rawText.length < 200 ? rawText : '';
        }

        if (serverErrorMsg && errorCode === 'BARCODE_MISREAD') {
          throw new Error(serverErrorMsg);
        } else if (serverErrorMsg) {
          throw new Error(`Barcode Lookup Error (${res.status}): ${serverErrorMsg}`);
        } else if (res.status === 404) {
          throw new Error('Barcode Lookup Error (404): The /api/scan endpoint was not found.');
        } else {
          throw new Error(`Barcode Lookup Error (status ${res.status}): Could not lookup code ${cleanCode}`);
        }
      }

      const data = await res.json();
      if (data.success && data.found === false) {
        // Real lookup found nothing: do NOT show a guessed product.
        setCurrentScanResult(null);
        pendingBarcode.current = { code: data.barcode || cleanCode, at: Date.now() };
        setUnidentified({
          barcode: data.barcode || cleanCode,
          message: data.message || "We couldn't identify this barcode.",
          lookupIncomplete: !!data.lookupIncomplete,
        });
        setIsScannerOpen(false);
        return;
      }
      if (!data.success || !data.data) {
        throw new Error(data.error || `Barcode ${cleanCode} could not be resolved.`);
      }

      setCurrentScanResult(data.data);
      setUnidentified(null);
      addToHistory(data.data, 'barcode');
      finishYardSaleScan(data.data);
      setIsScannerOpen(false);
    } catch (err: any) {
      if (holdIfOffline(lastPayload.current, err)) return;
      console.error('Barcode scan error:', err);
      setErrorMessage(err?.message || `Barcode ${barcode} lookup failed.`);
      cancelYardBatch();
      setIsScannerOpen(false);
    } finally {
      active = false;
      setIsLoading(false);
      setLookupPreview(null);
    }
  };

  // /?barcode= and /?q= run a normal scan (quota + cache/Gemini). /?scan=1 opens the scanner.
  // A module flag survives React strict-mode remounting so this doesn't scan twice.
  useEffect(() => {
    const search = launchSearch.current;
    if (!search || consumedPriceLaunch === search) return;
    const params = new URLSearchParams(search);
    if (params.has('checkout')) return;
    const barcode = (params.get('barcode') || '').trim();
    const q = (params.get('q') || '').trim();
    const openScan = params.get('scan') === '1';
    if (!barcode && !q && !openScan) return;
    consumedPriceLaunch = search;
    const keep = new URLSearchParams(window.location.search);
    keep.delete('barcode');
    keep.delete('q');
    keep.delete('scan');
    const next = keep.toString();
    window.history.replaceState({}, '', window.location.pathname + (next ? `?${next}` : ''));
    if (barcode) void handleScanBarcode(barcode);
    else if (q) void handleSearchText(q);
    else setIsScannerOpen(true);
  }, []);

  const handlePresetScan = async (preset: SampleProductPreset) => {
    lastPayload.current = null;
    setIsLoading(true);
    setErrorMessage(null);
    setLastCapturedImage(preset.imageUrl);

    try {
      const payload = { textQuery: searchQueryForPreset(preset.brand, preset.name) };
      lastPayload.current = payload;
      if (holdIfOffline(payload)) return;

      const res = await scanFetch(payload);

      if (!res.ok) {
        const errorJson = await res.json().catch(() => ({}));
        throw new Error(errorJson.error || `Preset scan failed (status ${res.status})`);
      }

      const data = await res.json();
      if (!data.success || !data.data) {
        throw new Error(data.error || 'Failed to analyze product preset.');
      }

      setCurrentScanResult(data.data);
      setUnidentified(null);
      addToHistory(data.data, 'preset', preset.imageUrl);
    } catch (err: any) {
      if (holdIfOffline(lastPayload.current, err)) return;
      setErrorMessage(err?.message || 'Preset scan failed.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleCorrectScan = async (correctName: string) => {
    lastPayload.current = null;
    setIsLoading(true);
    setLookupPreview(null);
    setErrorMessage(null);

    try {
      const cleaned = validateSearchQuery(correctName);

      const payload = {
          imageBase64: lastCapturedImage,
          correctionHint: cleaned,
          textQuery: cleaned,
        };
      lastPayload.current = payload;
      if (holdIfOffline(payload)) return;

      const res = await scanFetch(payload);

      if (!res.ok) {
        const errorJson = await res.json().catch(() => ({}));
        throw new Error(errorJson.error || `Correction update failed (status ${res.status})`);
      }

      const data = await res.json();
      if (!data.success || !data.data) {
        throw new Error(data.error || 'Failed to update product scan with correction.');
      }

      setCurrentScanResult(data.data);
      setUnidentified(null);
      addToHistory(data.data, 'search', lastCapturedImage);
    } catch (err: any) {
      if (holdIfOffline(lastPayload.current, err)) return;
      console.error('Correction error:', err);
      setErrorMessage(err?.message || 'Failed to update item information.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSaveCurrentScan = (notes?: string) => {
    if (!currentScanResult) return;

    setSavedItems((prev) => {
      const existingIndex = prev.findIndex(
        (item) => item.scanResult.productName === currentScanResult.productName
      );

      if (existingIndex >= 0) {
        return prev.map((item, idx) =>
          idx === existingIndex
            ? { ...item, isBookmarked: !item.isBookmarked, userNotes: notes || item.userNotes }
            : item
        );
      } else {
        const newItem: SavedScanItem = {
          id: 'scan_' + Date.now(),
          timestamp: Date.now(),
          thumbnailUrl: lastCapturedImage,
          scanResult: currentScanResult,
          userNotes: notes,
          scanType: 'search',
          isBookmarked: true,
        };
        return [newItem, ...prev];
      }
    });
  };

  const handleToggleBookmark = (id: string) => {
    setSavedItems((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, isBookmarked: !item.isBookmarked } : item
      )
    );
  };

  const handleUpdateTags = (id: string, tags: string[]) => {
    setSavedItems((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, tags } : item
      )
    );
  };

  const handleSetTargetPrice = (id: string, targetPrice: number | undefined) => {
    const target = savedItems.find((item) => item.id === id);
    if (target) {
      if (targetPrice === undefined) {
        if (user) removeServerAlert(target.scanResult.productName);
      } else if (user) {
        saveServerAlert(target.scanResult.productName, target.scanResult.brand, targetPrice).then((r) => {
          if (!r.ok) setErrorMessage(r.error || 'Could not save the email alert.');
        });
      } else if (appConfig?.accounts?.enabled) {
        pendingAlert.current = { name: target.scanResult.productName, brand: target.scanResult.brand, price: targetPrice };
        setAccountModal({ reason: 'Sign in with your email and we will email you when this item looks like it has dropped to your target price.' });
      }
    }
    setSavedItems((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, targetPrice } : item
      )
    );
  };

  /** One-tap "watch this price" from a result: email alert at the great-deal price. */
  const handleWatchResult = (r: ProductScanResult) => {
    const price = r.greatDealPrice > 0 ? r.greatDealPrice : r.goodPrice;
    if (!(price > 0)) return;
    if (user) {
      saveServerAlert(r.productName, r.brand, price).then((res) => {
        if (res.ok) setCheckoutNotice(`Done. We will email you if ${r.productName} drops to about $${price.toFixed(2)}.`);
        else setErrorMessage(res.error || 'Could not save the email alert.');
      });
    } else if (appConfig?.accounts?.enabled) {
      pendingAlert.current = { name: r.productName, brand: r.brand, price };
      setAccountModal({ reason: 'Sign in with your email and we will email you if this item drops to its great-deal price.' });
    }
  };

  const [dismissedAlerts, setDismissedAlerts] = useState<Set<string>>(new Set());
  
  const activeAlerts = savedItems.filter(item => 
    item.targetPrice && item.scanResult.goodPrice <= item.targetPrice && !dismissedAlerts.has(item.id)
  );

  const isCurrentSaved = currentScanResult
    ? savedItems.some((item) => item.scanResult.productName === currentScanResult.productName && item.isBookmarked)
    : false;

  const handleDeleteSavedItem = (id: string) => {
    setSavedItems((prev) => prev.filter((item) => item.id !== id));
  };

  const handleClearAllHistory = () => {
    if (window.confirm('Clear all saved product scan history?')) {
      setSavedItems([]);
    }
  };

  // Render the core app body with sleek obsidian aesthetic
  const renderAppContent = () => (
    <div className="min-h-screen text-slate-900 dark:text-slate-100 font-sans selection:bg-pink-600 selection:text-white">
      {/* Header */}
      <Header
        onOpenScanner={() => setIsScannerOpen(true)}
        onOpenHistory={() => setIsHistoryOpen(true)}
        onOpenTrip={() => setIsTripOpen(true)}
        tripCount={tripItems.length}
        onOpenYard={() => setIsYardOpen(true)}
        yardCount={yardItems.reduce((sum, item) => sum + item.quantity, 0)}
        onOpenReceipts={() => setIsReceiptsOpen(true)}
        receiptCount={receiptCount}
        onOpenFlips={() => setIsFlipsOpen(true)}
        flipsCount={activeFlipCount(flips)}
        onOpenSearch={() => setIsSearchOpen(true)}
        savedCount={savedItems.length}
        isDarkMode={isDarkMode}
        onToggleTheme={() => {
          themeChosen.current = true;
          setIsDarkMode((dark) => !dark);
        }}
        onOpenAccount={appConfig?.accounts?.enabled ? () => setAccountModal({}) : undefined}
        signedIn={!!user}
      />

      {/* Main Container */}
      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-8">
        <OfflineQueueBanner
          items={offlineQueue}
          syncing={syncingQueue}
          onSync={() => { void flushRef.current(); }}
          onRemove={(id) => setOfflineQueue((prev) => removeQueuedScan(prev, id))}
        />
        {checkoutNotice && (
          <div role="status" className="p-4 bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-200 rounded-2xl text-sm font-semibold flex items-center justify-between gap-3">
            <span className="flex items-center gap-2.5"><CheckCircle2 size={18} className="shrink-0" aria-hidden />{checkoutNotice}</span>
            <button type="button" onClick={() => setCheckoutNotice(null)} className="underline shrink-0 font-bold">Dismiss</button>
          </div>
        )}

        {/* Free scan counter */}
        {usage && !usage.isPro && usage.limit !== null && (
          <div className="ss-card flex items-center justify-between gap-3 px-4 py-3 rounded-2xl text-sm font-semibold text-slate-700 dark:text-slate-200">
            <span className="flex items-center gap-2.5">
              <span className={`h-2.5 w-2.5 rounded-full ${usage.exhausted ? 'bg-rose-500' : 'bg-emerald-500'}`} aria-hidden />
              {usage.exhausted
                ? 'No free scans left today'
                : `${usage.remaining} of ${usage.limit} free scans left today`}
            </span>
            {appConfig?.paid.enabled ? (
              <button
                type="button"
                onClick={() => setLimitModal({})}
                className="text-pink-700 dark:text-pink-300 font-extrabold underline underline-offset-4"
              >
                Go Pro
              </button>
            ) : null}
          </div>
        )}

        {/* Error Banner */}
        {errorMessage && !limitModal && (
          <motion.div
            ref={errorRef}
            role="alert"
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            className="p-4 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-800 dark:text-rose-200 rounded-2xl flex items-center justify-between gap-3 text-sm font-semibold shadow-soft"
          >
            <div className="flex items-center gap-2.5">
              <AlertCircle size={20} className="shrink-0 text-rose-500" aria-hidden />
              <span>{errorMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              className="font-extrabold underline shrink-0"
            >
              Dismiss
            </button>
          </motion.div>
        )}

        {/* Barcode not found in any real database: never show a guessed product */}
        {unidentified && !isLoading && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            className="p-5 sm:p-6 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-3xl space-y-4 shadow-soft"
          >
            <div className="flex items-start gap-3">
              <AlertCircle size={24} className="shrink-0 text-amber-500 mt-0.5" aria-hidden />
              <div className="space-y-1">
                <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">We couldn't identify this barcode</h3>
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  Barcode <span className="font-mono font-bold">{unidentified.barcode}</span> isn't in the product databases we check, so we won't guess. {unidentified.lookupIncomplete ? 'Some databases were unavailable, so trying again in a minute may help. ' : ''}Take a photo of the front of the product, or search by name.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => { setUnidentified(null); setIsScannerOpen(true); }}
                className="ss-btn-primary px-4 min-h-11 text-sm"
              >
                <Camera size={16} aria-hidden />
                <span>Take a photo of the product front</span>
              </button>
              <button
                type="button"
                onClick={() => { setUnidentified(null); setIsSearchOpen(true); }}
                className="ss-btn-secondary px-4 min-h-11 text-sm"
              >
                <Search size={16} aria-hidden />
                <span>Search by name</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setUnidentified(null);
                  cancelYardBatch();
                }}
                className="px-4 min-h-11 rounded-xl text-slate-600 dark:text-slate-300 text-sm font-bold underline"
              >
                Dismiss
              </button>
            </div>
          </motion.div>
        )}

        {/* Global Loading Overlay */}
        {isLoading && (
          <div role="status" aria-live="polite" className="ss-card rounded-3xl p-10 sm:p-14 text-center space-y-6">
            {lookupPreview?.imageUrl ? (
              <img
                src={lookupPreview.imageUrl}
                alt={lookupPreview.name}
                className="w-24 h-24 mx-auto rounded-2xl object-cover border border-slate-200 dark:border-white/10 bg-white"
              />
            ) : (
              <div className="relative w-24 h-24 mx-auto">
                <div className="absolute inset-0 rounded-full border-4 border-pink-100 dark:border-pink-500/20" />
                <div className="absolute inset-0 rounded-full border-4 border-pink-500 border-t-transparent animate-spin" />
                <Sparkles className="absolute inset-0 m-auto text-pink-600 dark:text-pink-300 animate-pulse" size={30} aria-hidden />
              </div>
            )}
            <div className="space-y-2">
              <h3 className="text-xl font-black text-slate-900 dark:text-white">
                {lookupPreview ? lookupPreview.name : 'Analyzing product and market pricing\u2026'}
              </h3>
              <p className="text-sm font-medium text-slate-600 dark:text-slate-300 max-w-md mx-auto">
                {yardBatch
                  ? 'This price check will be added to your yard sale list. It counts as one scan.'
                  : lookupPreview
                  ? 'Finding the price\u2026 Estimates are not live store prices.'
                  : 'Looking up the product and estimating prices. Estimates are not live store prices.'}
              </p>
            </div>
          </div>
        )}

        {/* If product scan exists, show result view */}
        {!isLoading && currentScanResult ? (
          <ProductResultView
            result={currentScanResult}
            capturedImageUrl={lastCapturedImage}
            onPricesFound={(found) => {
              // The scan may have changed while we searched, so match on the product.
              const name = currentScanResult.productName;
              setCurrentScanResult((cur) => (cur && cur.productName === name ? mergeFoundPrices(cur, found) : cur));
              setSavedItems((prev) => prev.map((s) => (s.scanResult.productName === name && (needsPriceSearch(s.scanResult) || s.scanResult.priceSearch === 'none') ? { ...s, scanResult: mergeFoundPrices(s.scanResult, found) } : s)));
            }}
            onSaveToHistory={handleSaveCurrentScan}
            isSaved={isCurrentSaved}
            onNewScan={() => setIsScannerOpen(true)}
            onCorrectScan={handleCorrectScan}
            onOpenSearch={() => setIsSearchOpen(true)}
            onWatchPrice={appConfig?.accounts?.enabled ? () => handleWatchResult(currentScanResult) : undefined}
            salePrefill={salePrefill}
            onSalePrefillUsed={() => setSalePrefill(null)}
            history={savedItems}
            inTrip={tripItems.some((t) => t.id === tripItemId(currentScanResult.productName))}
            onAddToTrip={() => {
              setTripItems((prev) => upsertTripItem(prev, tripItemFromScan(currentScanResult)));
              setIsTripOpen(true);
            }}
            inYardSale={yardItems.some((item) => item.id === yardSaleItemId(currentScanResult.productName))}
            onAddToYardSale={() => {
              const id = yardSaleItemId(currentScanResult.productName);
              if (!yardItems.some((item) => item.id === id)) {
                const item = yardSaleItemFromScan(currentScanResult);
                if (item) setYardItems((prev) => addYardSaleItem(prev, item));
              }
              setIsYardOpen(true);
            }}
            isPro={accountIsPro}
            onUpgrade={appConfig?.paid.enabled ? () => setLimitModal({ message: 'Pro gives you unlimited scans and more price alerts, so you catch the next price drop too.' }) : undefined}
            onLogBought={() => {
              setFlipPrefill({
                productName: currentScanResult.productName,
                brand: currentScanResult.brand,
                upc: currentScanResult.identification?.upc,
                expectedSale: typeof currentScanResult.goodPrice === 'number' && currentScanResult.goodPrice > 0 ? currentScanResult.goodPrice : undefined,
              });
              setPrefillToken(Date.now());
              setIsFlipsOpen(true);
            }}
          />
        ) : !isLoading ? (
          /* Landing: hero, how it works, samples, features, Pro */
          <div className="space-y-14 sm:space-y-20">
            {sharedGifts ? <SharedGiftList list={sharedGifts} /> : null}

            {!isBfPage && !isDealsPage && !sharedGifts && <BlackFridayBanner onScan={() => setIsScannerOpen(true)} onSearch={() => setIsSearchOpen(true)} />}

            {sharedGifts ? null : isDealsPage ? (
              <DealsPage />
            ) : isBfPage ? (
              <BlackFridayLanding
                isLoading={isLoading}
                onCheck={(name, prefill) => {
                  setSalePrefill(prefill);
                  handleSearchText(name);
                }}
              />
            ) : (
              <Hero
                onOpenScanner={() => setIsScannerOpen(true)}
                onOpenSearch={() => setIsSearchOpen(true)}
                onOpenYardSale={() => setIsYardOpen(true)}
              />
            )}

            {!isDealsPage && <HowItWorks />}

            {/* RECENT PAST SCANS SECTION */}
            {!isDealsPage && savedItems.length > 0 && (
              <section aria-labelledby="recent-title" className="space-y-5">
                <SectionHeading
                  eyebrow="Your history"
                  title="Recent scans"
                  action={
                    <button
                      type="button"
                      onClick={() => setIsHistoryOpen(true)}
                      className="text-sm text-pink-700 dark:text-pink-300 font-extrabold hover:underline flex items-center gap-1 shrink-0 min-h-11"
                    >
                      <span>View all ({savedItems.length})</span>
                      <ArrowRight size={15} aria-hidden />
                    </button>
                  }
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {savedItems.slice(0, 3).map((item) => (
                    <button
                      type="button"
                      key={item.id}
                      onClick={() => {
                        setCurrentScanResult(item.scanResult);
                        setLastCapturedImage(item.thumbnailUrl);
                      }}
                      className="group ss-card ss-card-hover relative p-4 rounded-3xl text-left flex gap-4 items-center overflow-hidden"
                    >
                      {item.thumbnailUrl ? (
                        <img
                          src={item.thumbnailUrl}
                          alt=""
                          className="w-20 h-20 rounded-2xl object-cover shrink-0 border border-slate-200 dark:border-white/10"
                        />
                      ) : (
                        <div className="w-20 h-20 rounded-2xl bg-pink-50 dark:bg-pink-500/15 text-pink-600 dark:text-pink-300 flex items-center justify-center shrink-0">
                          <Tag size={26} aria-hidden />
                        </div>
                      )}

                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[11px] font-extrabold text-slate-600 dark:text-slate-400 uppercase tracking-wider block truncate">
                            {item.scanResult.brand}
                          </span>
                          {item.isBookmarked && (
                            <Bookmark size={14} className="fill-pink-600 text-pink-600 shrink-0" aria-label="Bookmarked" />
                          )}
                        </div>

                        <h3 className="text-sm font-extrabold text-slate-900 dark:text-white line-clamp-2 leading-snug">
                          {item.scanResult.productName}
                        </h3>

                        <div className="flex items-center gap-2 pt-0.5">
                          {typeof item.scanResult.goodPrice === 'number' ? (
                            <span className="text-base font-black text-pink-700 dark:text-pink-300">
                              {formatUsd(item.scanResult.goodPrice)}
                            </span>
                          ) : (
                            <span className="text-sm font-bold text-slate-500 dark:text-slate-400">Price unavailable</span>
                          )}
                          {typeof item.scanResult.msrp === 'number' && (
                            <span className="text-xs text-slate-500 dark:text-slate-400 line-through">
                              {formatUsd(item.scanResult.msrp)}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* PRESET SAMPLE PRODUCTS GRID */}
            {!isDealsPage && <section aria-labelledby="samples-title" className="space-y-5">
              <SectionHeading
                eyebrow="See it in action"
                title="Try a sample product"
                hint="Tap any item to see how a SwiftScan price check looks."
              />

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-5">
                {SAMPLE_PRESETS.map((preset) => (
                  <button
                    type="button"
                    key={preset.id}
                    onClick={() => handlePresetScan(preset)}
                    className="group ss-card ss-card-hover relative rounded-3xl p-2.5 sm:p-3 text-left flex flex-col overflow-hidden"
                  >
                    <div className="relative aspect-square w-full rounded-2xl overflow-hidden bg-slate-100 dark:bg-ink-800">
                      <img
                        src={preset.imageUrl}
                        alt={preset.name}
                        loading="lazy"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                      />
                      <span className="absolute top-2 left-2 bg-white/90 dark:bg-ink-950/80 text-slate-800 dark:text-white text-[11px] font-extrabold px-2.5 py-1 rounded-full backdrop-blur-md">
                        {preset.category}
                      </span>
                    </div>

                    <div className="space-y-0.5 pt-3 px-1">
                      <span className="text-[11px] font-extrabold text-slate-600 dark:text-slate-400 uppercase tracking-wider block">
                        {preset.brand}
                      </span>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white line-clamp-2 leading-snug">
                        {preset.name}
                      </h3>
                    </div>

                    <div className="mt-3 mx-1 mb-1 pt-3 border-t border-slate-100 dark:border-white/[0.07] flex items-center justify-between text-xs font-extrabold text-pink-700 dark:text-pink-300">
                      <span>Check the price</span>
                      <ArrowRight size={15} className="group-hover:translate-x-1 transition-transform" aria-hidden />
                    </div>
                  </button>
                ))}
              </div>
            </section>}

            {!isDealsPage && (
              <Features
                alertsAvailable={!!appConfig?.accounts?.enabled}
                onOpenYardSale={() => setIsYardOpen(true)}
              />
            )}

            {!isDealsPage && (
            <ProSection
              paidEnabled={!!appConfig?.paid.enabled}
              isPro={!!(usage?.isPro || user?.isPro)}
              price={appConfig?.paid.price}
              onSignInRequired={() => setAccountModal({ reason: 'Sign in with your email first so Pro follows you to any device.' })}
            />
            )}
          </div>
        ) : null}
      </main>

      {/* Mobile scan button: always within thumb reach */}
      {showScanFab && !currentScanResult && !isScannerOpen && (
        <div className="fixed inset-x-0 bottom-0 z-30 flex justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-6 bg-gradient-to-t from-slate-50 via-slate-50/80 to-transparent dark:from-ink-950 dark:via-ink-950/80 sm:hidden pointer-events-none">
          <button
            type="button"
            onClick={() => setIsScannerOpen(true)}
            className="ss-btn-primary pointer-events-auto min-h-[3.5rem] w-full max-w-sm text-base"
          >
            <Camera size={21} aria-hidden />
            <span>Scan an item</span>
          </button>
        </div>
      )}

      <Footer affiliate={appConfig?.affiliate || {}} />

      <UpgradeModal
        open={!!limitModal}
        message={limitModal?.message}
        remaining={limitModal?.message ? 0 : usage?.remaining}
        paidEnabled={!!appConfig?.paid.enabled}
        price={appConfig?.paid.price}
        annualPrice={appConfig?.paid.annualPrice}
        weekendPass={appConfig?.paid.weekendPass}
        plans={appConfig?.paid.plans}
        scanned={currentScanResult ? { name: currentScanResult.productName, imageUrl: lastCapturedImage || currentScanResult.identification?.imageUrl } : savedItems[0] ? { name: savedItems[0].scanResult.productName, imageUrl: savedItems[0].thumbnailUrl } : null}
        onClose={() => { setLimitModal(null); setErrorMessage(null); }}
        onSignInRequired={() => setAccountModal({ reason: 'Sign in with your email first so Pro follows you to any device.' })}
      />

      <AccountModal
        open={!!accountModal}
        user={user}
        paidEnabled={!!appConfig?.paid.enabled}
        reason={accountModal?.reason}
        onClose={() => setAccountModal(null)}
        onAuthChanged={handleAuthChanged}
        onOpenOwner={() => {
          setAccountModal(null);
          setOwnerOpen(true);
        }}
      />
      {ownerOpen && user?.isAdmin ? (
        <Suspense fallback={null}>
          <OwnerDashboard onClose={() => setOwnerOpen(false)} />
        </Suspense>
      ) : null}

      {/* Camera Scanner Modal */}
      <CameraScannerModal
        isOpen={isScannerOpen}
        onClose={() => {
          cancelYardBatch();
          setIsScannerOpen(false);
        }}
        onCaptureImage={handleScanImage}
        onScanBarcode={handleScanBarcode}
        isLoading={isLoading}
        lookupPreview={lookupPreview}
        batchNote={yardBatch ? 'Adding this item to your yard sale list. Same price check as a normal scan.' : null}
      />

      {/* Manual Search Modal */}
      <ManualSearchModal
        isOpen={isSearchOpen}
        onClose={() => {
          cancelYardBatch();
          setIsSearchOpen(false);
        }}
        onSearch={handleSearchText}
        isLoading={isLoading}
        batchNote={yardBatch ? 'This search is added to your yard sale list and counts as one scan.' : null}
      />

      {/* Past Scan History Drawer */}
      <ScanHistoryDrawer
        isOpen={isHistoryOpen}
        onClose={() => setIsHistoryOpen(false)}
        savedItems={savedItems}
        onSelectItem={(item) => {
          setCurrentScanResult(item.scanResult);
          setLastCapturedImage(item.thumbnailUrl);
        }}
        onToggleBookmark={handleToggleBookmark}
        onUpdateTags={handleUpdateTags}
        onSetTargetPrice={handleSetTargetPrice}
        onDeleteItem={handleDeleteSavedItem}
        onClearAll={handleClearAllHistory}
        onCompare={() => {
          setIsHistoryOpen(false);
          setCompareOpen(true);
        }}
        alertsHint={
          user
            ? 'We check once a day and email you when the estimated price is at or below your target. Estimates, not live store prices.'
            : appConfig?.accounts?.enabled
              ? 'Sign in to get an email when the price drops. Without signing in, this only shows a banner while the app is open.'
              : undefined
        }
      />

      {/* In-store Cart Check Trip Drawer */}
      <TripDrawer
        isOpen={isTripOpen}
        onClose={() => setIsTripOpen(false)}
        items={tripItems}
        onUpdateShelfPrice={(id, price) => setTripItems((prev) => updateTripShelf(prev, id, price))}
        onRemoveItem={(id) => setTripItems((prev) => removeTripItem(prev, id))}
        onClear={() => setTripItems([])}
        onScanMore={() => setIsScannerOpen(true)}
      />

      <ReceiptsDrawer
        isOpen={isReceiptsOpen}
        onClose={() => {
          setIsReceiptsOpen(false);
          if (window.location.pathname.replace(/\/$/, '') === '/receipts') {
            window.history.replaceState({}, '', '/');
          }
        }}
        isPro={accountIsPro}
        signedIn={!!user}
        seed={receiptSeed}
        onSeedUsed={() => setReceiptSeed(null)}
        onSignIn={() => setAccountModal({ reason: 'Sign in to email a reminder 3 days before a return or warranty deadline.' })}
        onUpgrade={() => setLimitModal({ message: 'SwiftScan Pro keeps unlimited receipts, exports a CSV, and emails deadline reminders.' })}
      />

      <YardSaleDrawer
        isOpen={isYardOpen}
        onClose={() => setIsYardOpen(false)}
        items={yardItems}
        isPro={accountIsPro}
        scansLeft={accountIsPro ? null : usage?.remaining ?? null}
        onUpdateQuantity={(id, quantity) => setYardItems((prev) => updateYardQuantity(prev, id, quantity))}
        onUpdateAsking={(id, price) => setYardItems((prev) => updateYardAsking(prev, id, price))}
        onUpdateFlip={(id, patch) => setYardItems((prev) => updateYardFlip(prev, id, patch))}
        onRemoveItem={(id) => setYardItems((prev) => removeYardSaleItem(prev, id))}
        onClear={() => setYardItems([])}
        onScanNext={() => beginYardScan('camera')}
        onSearch={() => beginYardScan('search')}
        onGoPro={appConfig?.paid.enabled ? openYardUpgrade : undefined}
        onLogBought={(item) => {
          setFlipPrefill({
            productName: item.productName,
            brand: item.brand,
            expectedSale: item.fairPrice,
            buyPrice: item.askingPrice,
            source: 'Yard sale',
          });
          setPrefillToken(Date.now());
          setIsYardOpen(false);
          setIsFlipsOpen(true);
        }}
        onCompare={() => {
          setIsYardOpen(false);
          setCompareOpen(true);
        }}
      />

      <FlipsDrawer
        isOpen={isFlipsOpen}
        onClose={() => setIsFlipsOpen(false)}
        flips={flips}
        isPro={accountIsPro}
        prefill={flipPrefill}
        prefillToken={prefillToken}
        onChange={setFlips}
        onGoPro={appConfig?.paid.enabled ? () => setLimitModal({}) : undefined}
        onCompare={() => {
          setIsFlipsOpen(false);
          setCompareOpen(true);
        }}
      />

      <FlipCompareModal
        open={compareOpen}
        onClose={() => setCompareOpen(false)}
        history={savedItems}
        yard={yardItems}
      />
    </div>
  );

  return renderAppContent();
}

