import { getAffiliateUrl, getAffiliateConfig, hasAffiliateIds, isAmazonLink } from '../utils/affiliate';
import { publicPriceUrl } from '../utils/pricePage';
import React, { useEffect, useRef, useState } from 'react';
import {
  Star,
  CheckCircle2,
  XCircle,
  Download,
  TrendingDown,
  ExternalLink,
  Bookmark,
  Share2,
  Tag,
  ShieldCheck,
  ArrowRight,
  Info,
  Layers,
  Copy,
  Check,
  DollarSign,
  MessageSquare,
  Send,
  Loader2,
  HelpCircle,
  Bot,
  User,
  BrainCircuit,
  MapPin,
  AlertTriangle,
  Scale,
  ShoppingCart,
  Receipt,
} from 'lucide-react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer
} from 'recharts';
import { ProductScanResult, ProductQAMessage, CouponSearch, SavedScanItem } from '../types';
import { hasItemPrice, needsPriceSearch, type FoundPrices } from '../utils/findPrices';
import { findCoupons, findPrices, findRating, type ProductRating } from '../utils/api';
import { starFills } from '../utils/stars';
import { unitPriceLabel } from '../utils/unitPrice';
import { formatUsd } from '../utils/money';
import { orderPriceTiers, readPrice } from '../utils/prices';
import { toPublicError } from '../utils/publicError';
import { storePageForRetailer } from '../data/stores';
import { ReportIncorrectScanModal } from './ReportIncorrectScanModal';
import { AdBanner } from './AdBanner';
import { FlipCalculator } from './FlipCalculator';
import { SaleCheckCard } from './SaleCheckCard';
import { GiftListCard } from './GiftListCard';
import { BuyTimingCard } from './BuyTimingCard';
import { PurchaseCard } from './PurchaseCard';
import { SAVE_RECEIPT_EVENT, recordedPriceFromScan, type ReceiptSeed } from '../utils/receipts';
import { CompareModal } from './CompareModal';
import { DealMeterCard } from './DealMeterCard';
import { PriceMatchCard, SavingsCard } from './PriceMatchCard';

function StarRatingLink({ stars, count, source, sourceUrl }: { stars: number; count?: number; source: string; sourceUrl: string }) {
  const fills = starFills(stars);
  return (
    <a
      href={sourceUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1.5 pt-1 text-pink-700 dark:text-pink-300 hover:text-pink-800"
      title={`Rating on ${source}`}
    >
      <span className="inline-flex" aria-hidden>
        {fills.map((fill, i) => (
          <span key={i} className="relative inline-block w-4 h-4">
            <Star size={16} className="text-pink-200 dark:text-pink-950" />
            {fill !== 'empty' && (
              <span className="absolute left-0 top-0 overflow-hidden" style={{ width: fill === 'half' ? '50%' : '100%' }}>
                <Star size={16} className="fill-pink-500 text-pink-500" />
              </span>
            )}
          </span>
        ))}
      </span>
      <span className="text-sm font-bold text-slate-900 dark:text-white">{stars.toFixed(1)}</span>
      {count ? <span className="text-xs text-slate-500 dark:text-slate-400">({count.toLocaleString()})</span> : null}
      <span className="text-xs font-semibold underline">{source}</span>
    </a>
  );
}

interface ProductResultViewProps {
  result: ProductScanResult;
  capturedImageUrl?: string;
  onSaveToHistory: (notes?: string) => void;
  isSaved?: boolean;
  onNewScan: () => void;
  onCorrectScan?: (correctQuery: string) => void;
  onOpenSearch?: () => void;
  /** Set when email alerts are available: one-tap alert at the great-deal price. */
  onWatchPrice?: () => void;
  salePrefill?: { tag: string; was: string } | null;
  onSalePrefillUsed?: () => void;
  history?: SavedScanItem[];
  onAddToTrip?: () => void;
  inTrip?: boolean;
  onAddToYardSale?: () => void;
  inYardSale?: boolean;
  onLogBought?: () => void;
  /** Prices found after the scan came back without one. */
  onPricesFound?: (found: FoundPrices) => void;
  /** For the Pro nudge on the savings card. */
  isPro?: boolean;
  onUpgrade?: () => void;
}

export const ProductResultView: React.FC<ProductResultViewProps> = ({
  result,
  capturedImageUrl,
  onSaveToHistory,
  isSaved = false,
  onNewScan,
  onCorrectScan,
  onOpenSearch,
  onWatchPrice,
  salePrefill,
  onSalePrefillUsed,
  history = [],
  onAddToTrip,
  inTrip = false,
  onAddToYardSale,
  inYardSale = false,
  onLogBought,
  isPro = false,
  onUpgrade,
  onPricesFound,
}) => {
  const [copied, setCopied] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const [showCompareModal, setShowCompareModal] = useState(false);
  const [activeTab, setActiveTab] = useState<'overview' | 'ask' | 'proscons' | 'prices' | 'coupons' | 'localStores' | 'reviews' | 'specs'>('overview');

  // Product Q&A state
  const [qaMessages, setQaMessages] = useState<ProductQAMessage[]>([]);
  const [questionInput, setQuestionInput] = useState('');
  const [isAsking, setIsAsking] = useState(false);
  const [qaError, setQaError] = useState<string | null>(null);

  const mapsSearchUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${result.productName} near me`)}`;

  // A rating from the price check is shown immediately. The separate lookup runs only
  // if that rating was omitted, and only after the Reviews tab is opened. The server caches it.
  const embedded = result.starRating;
  const [lazyRating, setLazyRating] = useState<ProductRating | null>(null);
  const [ratingAsked, setRatingAsked] = useState(false);
  useEffect(() => {
    setLazyRating(null);
    setRatingAsked(false);
  }, [result.productName, result.brand]);
  const shown = embedded
    ? embedded
    : lazyRating
      ? { stars: lazyRating.rating, count: lazyRating.reviewCount, source: lazyRating.source, sourceUrl: lazyRating.sourceUrl }
      : null;
  const loadRating = () => {
    if (embedded || ratingAsked) return;
    setRatingAsked(true);
    findRating(result.productName, result.brand).then((r) => setLazyRating(r));
  };

  // No price on the scan: look in stores, resale sites and similar items.
  const [priceSearch, setPriceSearch] = useState<'idle' | 'busy' | 'failed'>('idle');
  const productRef = useRef('');
  const lookForPrices = () => {
    const name = result.productName;
    productRef.current = name;
    setPriceSearch('busy');
    findPrices(name, result.brand).then((found) => {
      if (productRef.current !== name) return;
      if (found) onPricesFound?.(found);
      setPriceSearch(found ? 'idle' : 'failed');
    });
  };
  const wantsPrices = !!onPricesFound && needsPriceSearch(result);
  useEffect(() => {
    if (wantsPrices) lookForPrices();
    else {
      productRef.current = '';
      setPriceSearch('idle');
    }
  }, [result.productName, wantsPrices]);

  // Coupons State (searched on demand when the Coupons tab is opened)
  const [couponSearch, setCouponSearch] = useState<CouponSearch | null>(null);
  const [isFetchingCoupons, setIsFetchingCoupons] = useState(false);
  const [couponsError, setCouponsError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const fetchCoupons = async () => {
    setIsFetchingCoupons(true);
    setCouponsError(null);
    try {
      setCouponSearch(await findCoupons(result.productName, result.brand, result.category));
    } catch (err: any) {
      setCouponsError(err?.message || 'Could not search for coupons.');
    } finally {
      setIsFetchingCoupons(false);
    }
  };

  const copyCouponCode = (code: string) => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopiedCode(code);
    setTimeout(() => setCopiedCode((c) => (c === code ? null : c)), 2000);
  };

  const SUGGESTED_QUESTIONS = [
    'Is this compatible with iOS & Android?',
    'What is included in the box?',
    'Is it durable enough for daily workouts?',
    'Does it come with a manufacturer warranty?',
    'How does it compare to main competitors?',
  ];

  const handleAskQuestion = async (customQuestion?: string) => {
    const qText = (customQuestion || questionInput).trim();
    if (!qText || isAsking) return;

    const userMsg: ProductQAMessage = {
      id: 'q_' + Date.now(),
      sender: 'user',
      text: qText,
      timestamp: Date.now(),
    };

    setQaMessages((prev) => [...prev, userMsg]);
    setQuestionInput('');
    setIsAsking(true);
    setQaError(null);

    try {
      const res = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productName: result.productName,
          brand: result.brand,
          category: result.category,
          summary: result.summary,
          question: qText,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to get answer from Gemini AI.');
      }

      const geminiMsg: ProductQAMessage = {
        id: 'a_' + Date.now(),
        sender: 'gemini',
        text: data.answer,
        timestamp: Date.now(),
      };

      setQaMessages((prev) => [...prev, geminiMsg]);
    } catch (err: any) {
      console.error('Q&A error:', err);
      setQaError(toPublicError(err?.message || 'Failed to reach Gemini AI. Please try again.') || 'Could not get an answer. Please try again.');
    } finally {
      setIsAsking(false);
    }
  };

  const getPriceBadgeStyle = (rating: string) => {
    switch (rating) {
      case 'STEAL':
        return {
          bg: 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-500/15 dark:border-emerald-500/30 dark:text-emerald-300',
          label: 'Steal',
        };
      case 'GOOD_DEAL':
        return {
          bg: 'bg-pink-50 border-pink-200 text-pink-700 dark:bg-pink-500/15 dark:border-pink-500/30 dark:text-pink-300',
          label: 'Good deal',
        };
      case 'FAIR':
        return {
          bg: 'bg-amber-50 border-amber-200 text-amber-800 dark:bg-amber-500/15 dark:border-amber-500/30 dark:text-amber-300',
          label: 'Fair price',
        };
      case 'OVERPRICED':
      default:
        return {
          bg: 'bg-rose-50 border-rose-200 text-rose-700 dark:bg-rose-500/15 dark:border-rose-500/30 dark:text-rose-300',
          label: 'Overpriced',
        };
    }
  };

  const badgeStyle = result.priceRating && hasItemPrice(result) ? getPriceBadgeStyle(result.priceRating) : null;
  const tiers = orderPriceTiers(readPrice(result.msrp), readPrice(result.goodPrice), readPrice(result.greatDealPrice));
  const unitPrice = unitPriceLabel(tiers.goodPrice ?? tiers.msrp, result.productName);
  const priceCards = [
    tiers.msrp != null ? { label: 'Typical price', value: tiers.msrp, className: 'bg-slate-50 dark:bg-slate-800/60 border-slate-100 dark:border-slate-700/60', labelClass: 'text-slate-500 dark:text-slate-400', valueClass: 'text-slate-700 dark:text-slate-200' } : null,
    tiers.goodPrice != null ? { label: 'Good deal', value: tiers.goodPrice, className: 'bg-pink-50/60 dark:bg-pink-950/40 border-pink-100 dark:border-pink-900/50', labelClass: 'text-pink-700 dark:text-pink-300', valueClass: 'text-pink-700 dark:text-pink-300' } : null,
    tiers.greatDealPrice != null ? { label: 'Great deal', value: tiers.greatDealPrice, className: 'bg-emerald-50/60 dark:bg-emerald-950/40 border-emerald-100 dark:border-emerald-900/50', labelClass: 'text-emerald-600 dark:text-emerald-400', valueClass: 'text-emerald-600 dark:text-emerald-400' } : null,
  ].filter((card): card is NonNullable<typeof card> => card != null);

  const ident = result.identification;
  const isDbVerified = !!(ident && ident.verified && ident.method === 'database');
  const isPhotoId = ident?.method === 'photo';
  // Only AI photo identification has a confidence number, and it is shown as an unverified estimate.
  const confidenceVal = isPhotoId && typeof result.confidence === 'number'
    ? Math.min(70, Math.round(result.confidence > 1 ? result.confidence : result.confidence * 100))
    : 0;
  const hasRating = typeof result.rating === 'number' && !isNaN(result.rating);
  const hasReviewCount = typeof result.totalReviewsCount === 'number' && result.totalReviewsCount > 0;
  const idBadgeLabel = isDbVerified
    ? `BARCODE MATCH · ${ident?.source || 'DATABASE'}`
    : isPhotoId
    ? `AI PHOTO GUESS · ${confidenceVal}% (UNVERIFIED)`
    : ident?.method === 'search' || ident?.method === 'correction'
    ? 'MATCHED FROM YOUR SEARCH'
    : 'UNVERIFIED';
  const idBadgeClass = isDbVerified
    ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30'
    : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/30';

  const formatCurrency = (amount: number) => formatUsd(amount);

  const sharePublicLink = async () => {
    const url = publicPriceUrl(result);
    const title = `${result.productName} price check`;
    const text = `${result.productName}: AI estimate on SwiftScan`;
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ title, text, url });
        return;
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard unavailable; the public URL is still result.shareUrl */
    }
  };

  const pricedComparisons = (result.priceComparison || []).filter((item) => typeof item.price === 'number' && item.price > 0);
  const lowestPriceItem = pricedComparisons.length > 0
    ? [...pricedComparisons].sort((a, b) => (a.price as number) - (b.price as number))[0]
    : null;
  const historyPoints = (result.priceHistory?.points || []).filter((p) => p && typeof p.price === 'number' && p.price > 0 && p.t > 0);

  return (
    <div className="w-full max-w-3xl mx-auto space-y-6 pb-24">
      <AdBanner />
      {/* Top Banner Card with Image & Title */}
      <div className="ss-card rounded-3xl p-6 relative overflow-hidden">
        <div className="flex flex-col sm:flex-row gap-6 items-start sm:items-center">
          {(capturedImageUrl || ident?.imageUrl) ? (
            <div className="relative w-28 h-28 sm:w-36 sm:h-36 rounded-2xl overflow-hidden bg-slate-100 dark:bg-slate-800 shrink-0 border border-slate-200 dark:border-slate-700 shadow-inner group">
              <img
                src={capturedImageUrl || ident?.imageUrl}
                alt={result.productName}
                className="w-full h-full object-cover"
              />
              <span className="absolute bottom-1.5 right-1.5 bg-black/70 text-[10px] font-bold text-white px-2 py-0.5 rounded-md backdrop-blur-sm">
                {capturedImageUrl ? 'PHOTO' : 'DATABASE'}
              </span>
              <button
                type="button"
                onClick={() => {
                  const link = document.createElement('a');
                  link.href = (capturedImageUrl || ident?.imageUrl) as string;
                  link.download = `scan-${result.productName.replace(/[^a-z0-9]/gi, '_').toLowerCase()}.jpg`;
                  document.body.appendChild(link);
                  link.click();
                  document.body.removeChild(link);
                }}
                className="absolute top-1.5 left-1.5 bg-black/50 backdrop-blur-md text-white p-1.5 rounded-lg opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity hover:bg-black/80 border border-white/10"
                title="Save Photo to Device"
              >
                <Download size={14} />
              </button>
            </div>
          ) : (
            <div className="w-28 h-28 rounded-2xl bg-pink-50 dark:bg-pink-950/40 text-pink-600 dark:text-pink-400 flex items-center justify-center shrink-0 border border-pink-100 dark:border-pink-900/50">
              <Tag size={40} />
            </div>
          )}

          <div className="flex-1 space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wider px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  {result.brand}
                </span>
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  • {result.category}
                </span>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <div className={`flex items-center gap-1.5 font-extrabold px-3 py-1 rounded-full text-xs border ${idBadgeClass}`}>
                  {isDbVerified ? <ShieldCheck size={13} /> : <AlertTriangle size={13} />}
                  <span>{idBadgeLabel}</span>
                </div>

                <button
                  type="button"
                  onClick={() => setShowReportModal(true)}
                  className="flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 dark:bg-amber-500/10 dark:hover:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/30 transition-all shadow-sm active:scale-95 cursor-pointer"
                  title="Alert or correct misidentified scan item"
                >
                  <AlertTriangle size={13} />
                  <span>Incorrect Item?</span>
                </button>
              </div>
            </div>

            <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-slate-900 dark:text-white leading-tight">
              {result.productName}
            </h1>

            {shown && <StarRatingLink stars={shown.stars} count={shown.count} source={shown.source} sourceUrl={shown.sourceUrl} />}

            {/* Rating row: only shown when backed by a real source, never invented */}
            {(hasRating || result.reviewSentiment) && (
              <div className="flex items-center gap-3 pt-1">
                {hasRating && (
                  <div className="flex items-center gap-1 text-amber-400">
                    <Star size={16} className="fill-current" />
                    <span className="text-sm font-bold text-slate-900 dark:text-white ml-1">
                      {result.rating!.toFixed(1)} / 5.0
                    </span>
                  </div>
                )}
                {hasRating && hasReviewCount && (
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    ({result.totalReviewsCount!.toLocaleString()} reviews)
                  </span>
                )}
                {result.reviewSentiment && (
                  <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 rounded-md border border-slate-200 dark:border-slate-700">
                    {result.reviewSentiment.replace(/_/g, ' ')} (est.)
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Action Header Controls */}
        <div className="mt-6 pt-5 border-t border-slate-100 dark:border-white/[0.07] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onSaveToHistory()}
              className={`px-3.5 min-h-11 rounded-xl text-sm font-bold flex items-center gap-2 transition-all whitespace-nowrap ${
                isSaved
                  ? 'bg-emerald-600 text-white shadow-md shadow-emerald-600/20'
                  : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200'
              }`}
            >
              <Bookmark size={15} className={isSaved ? 'fill-white' : ''} />
              <span>{isSaved ? 'Saved in Collections' : 'Save Scan'}</span>
            </button>

            <button
              type="button"
              onClick={sharePublicLink}
              className="px-4 min-h-11 rounded-xl bg-slate-100 dark:bg-white/[0.07] hover:bg-slate-200 dark:hover:bg-white/10 text-slate-700 dark:text-slate-200 text-sm font-bold whitespace-nowrap transition-colors border border-slate-200/60 dark:border-slate-700/60 flex items-center gap-2"
              title="Share price check"
            >
              <Share2 size={15} />
              <span>{copied ? 'Link copied' : 'Share'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowCompareModal(true)}
              className="px-4 min-h-11 rounded-xl bg-slate-100 dark:bg-white/[0.07] hover:bg-slate-200 dark:hover:bg-white/10 text-slate-700 dark:text-slate-200 text-sm font-bold whitespace-nowrap transition-colors border border-slate-200/60 dark:border-slate-700/60 flex items-center gap-2"
              title="Compare with another scan"
            >
              <Scale size={15} />
              <span>Compare</span>
            </button>

            {onAddToTrip && (
              <button
                type="button"
                onClick={onAddToTrip}
                className={`px-4 min-h-11 rounded-xl text-sm font-bold whitespace-nowrap transition-colors border flex items-center gap-2 ${
                  inTrip
                    ? 'bg-pink-50 dark:bg-pink-950/40 text-pink-700 dark:text-pink-300 border-pink-200 dark:border-pink-800/60'
                    : 'bg-slate-100 dark:bg-white/[0.07] hover:bg-slate-200 dark:hover:bg-white/10 text-slate-700 dark:text-slate-200 border-slate-200/60 dark:border-slate-700/60'
                }`}
                title="Add to Cart Check trip list"
              >
                <ShoppingCart size={15} />
                <span>{inTrip ? 'In Trip' : 'Add to trip'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                const recorded = recordedPriceFromScan(result);
                const detail: ReceiptSeed = {
                  source: 'scan',
                  itemTitle: result.productName,
                  latestPrice: recorded?.price,
                  latestPriceAt: recorded?.at,
                };
                window.dispatchEvent(new CustomEvent(SAVE_RECEIPT_EVENT, { detail }));
              }}
              className="px-4 min-h-11 rounded-xl bg-slate-100 dark:bg-white/[0.07] hover:bg-slate-200 dark:hover:bg-white/10 text-slate-700 dark:text-slate-200 text-sm font-bold whitespace-nowrap transition-colors border border-slate-200/60 dark:border-slate-700/60 flex items-center gap-2"
              title="Save this item as a receipt"
            >
              <Receipt size={15} />
              <span>Save receipt</span>
            </button>
            {onLogBought && (
              <button
                type="button"
                onClick={onLogBought}
                className="px-4 min-h-11 rounded-xl bg-pink-600 text-white text-sm font-bold whitespace-nowrap transition-colors flex items-center gap-2"
                title="Log this item as bought"
              >
                <DollarSign size={15} />
                <span>Log as bought</span>
              </button>
            )}

            {onAddToYardSale && (
              <button
                type="button"
                onClick={onAddToYardSale}
                className={`px-4 min-h-11 rounded-xl text-sm font-bold whitespace-nowrap transition-colors border flex items-center gap-2 ${
                  inYardSale
                    ? 'bg-pink-50 dark:bg-pink-950/40 text-pink-700 dark:text-pink-300 border-pink-200 dark:border-pink-800/60'
                    : 'bg-slate-100 dark:bg-white/[0.07] hover:bg-slate-200 dark:hover:bg-white/10 text-slate-700 dark:text-slate-200 border-slate-200/60 dark:border-slate-700/60'
                }`}
                title="Add to yard sale list"
              >
                <Tag size={15} />
                <span>{inYardSale ? 'In yard sale' : 'Add to yard sale'}</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onNewScan}
            className="ss-btn-primary px-4 sm:px-5 min-h-11 text-sm whitespace-nowrap"
          >
            <span>Scan Another</span>
            <ArrowRight size={14} />
          </button>
        </div>
      </div>

      {/* HOW THIS PRODUCT WAS IDENTIFIED (honest provenance, no fake certainty) */}
      <div className="ss-card rounded-3xl p-5 space-y-3.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className={`p-2.5 rounded-2xl border shrink-0 ${
              isDbVerified
                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border-emerald-200/60 dark:border-emerald-800/60'
                : 'bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 border-amber-200/60 dark:border-amber-800/60'
            }`}>
              {isDbVerified ? <ShieldCheck size={20} /> : <AlertTriangle size={20} />}
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {isDbVerified ? 'Identified from barcode database' : ident?.source === 'SwiftScan users' ? 'Matched from an earlier SwiftScan scan of this barcode (unverified)' : ident?.source === 'Web search' ? 'Matched from the barcode by web search (unverified)' : isPhotoId ? 'Identified by AI from your photo (unverified)' : ident?.method === 'search' || ident?.method === 'correction' ? 'Product from your search' : 'Identification not verified'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {isDbVerified
                  ? `UPC ${ident?.upc || ''} matched in ${ident?.source}. Name and brand come from that database. Prices below are AI estimates.`
                  : isPhotoId
                  ? 'The AI read this from the photo and may be wrong. Check the name against your product. Prices below are AI estimates.'
                  : ident?.method === 'search' || ident?.method === 'correction'
                  ? 'This is the product you typed. Prices below are AI estimates.'
                  : 'This scan was saved before barcode verification was added and may be inaccurate.'}
              </p>
            </div>
          </div>
        </div>

        {isPhotoId && confidenceVal > 0 && (
          <div className="space-y-1.5 pt-1">
            <div className="w-full h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
              <div className="h-full rounded-full bg-amber-500" style={{ width: `${confidenceVal}%` }} />
            </div>
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              <span>AI estimate: {confidenceVal}% (capped, not verified)</span>
            </div>
          </div>
        )}
      </div>

      {/* PRICE ADVISOR & DEAL ASSESSMENT CARD */}
      <div className="ss-card rounded-3xl p-6 space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2.5 bg-pink-50 dark:bg-pink-950/50 text-pink-600 dark:text-pink-400 rounded-xl border border-pink-100 dark:border-pink-900/40">
              <DollarSign size={20} />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">Price & Value Assessment</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">AI price estimates. Confirm at the retailer before buying.</p>
            </div>
          </div>

          {badgeStyle && (
            <span className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${badgeStyle.bg}`}>
              {badgeStyle.label}
            </span>
          )}
        </div>

        {priceCards.length === 0 ? (
          <p className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-5 text-center text-sm font-bold text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300">
            {priceSearch === 'busy' ? (
              <span className="inline-flex items-center gap-2" role="status">
                <Loader2 size={16} className="animate-spin" /> Checking stores, resale sites and similar items…
              </span>
            ) : (
              <>
                {priceSearch === 'failed'
                  ? "We couldn't search for prices just now."
                  : result.priceSearch === 'none'
                    ? 'No price found in stores, resale sites or similar items.'
                    : 'No price for this exact item'}
                {onPricesFound && (priceSearch === 'failed' || result.priceSearch === 'none') && (
                  <button type="button" onClick={lookForPrices} className="mt-2 block w-full text-pink-600 underline dark:text-pink-400">
                    Look again
                  </button>
                )}
              </>
            )}
          </p>
        ) : (
          <div className={`grid gap-3 ${priceCards.length === 1 ? 'grid-cols-1' : priceCards.length === 2 ? 'grid-cols-2' : 'grid-cols-3'}`}>
            {priceCards.map((card) => (
              <div key={card.label} className={`p-4 rounded-2xl border text-center ${card.className}`}>
                <span className={`text-[11px] font-bold uppercase tracking-wider block mb-1 ${card.labelClass}`}>
                  {card.label}
                </span>
                <span className={`text-base sm:text-xl font-bold tabular-nums ${card.valueClass}`}>
                  {formatCurrency(card.value)}
                </span>
              </div>
            ))}
          </div>
        )}

        {priceCards.length > 0 && (priceSearch !== 'idle' || result.priceSearch === 'none') && (
          <p className="text-center text-xs font-semibold text-slate-500 dark:text-slate-400" role="status">
            {priceSearch === 'busy' ? (
              <span className="inline-flex items-center gap-2">
                <Loader2 size={14} className="animate-spin" /> These are AI estimates. Looking for real prices…
              </span>
            ) : (
              <>
                {priceSearch === 'failed' ? "We couldn't search for real prices just now." : 'No real price found online, so these are AI estimates.'}{' '}
                <button type="button" onClick={lookForPrices} className="text-pink-600 underline dark:text-pink-400">
                  Look again
                </button>
              </>
            )}
          </p>
        )}

        {unitPrice && (
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 text-center -mt-2">
            Unit price: {unitPrice}
          </p>
        )}

        {/* VERDICT & ADVICE BANNER */}
        <div className="p-5 sm:p-6 bg-[#f7f6f3] dark:bg-ink-950 border border-stone-200 dark:border-white/10 rounded-2xl space-y-2">
          <div className="flex items-center gap-2 text-pink-600 dark:text-pink-400 text-xs font-extrabold uppercase tracking-wider">
            <ShieldCheck size={15} />
            <span>Price Verdict</span>
          </div>
          <p className="text-sm sm:text-base font-bold leading-relaxed text-[#141413] dark:text-slate-100">
            {result.verdict}
          </p>
          <p className="text-sm text-stone-600 dark:text-slate-300 leading-relaxed pt-2 border-t border-stone-200/80 dark:border-white/10">
            {result.priceAdvice}
          </p>
        </div>

        {/* PRICE POSITION SCALE (built only from the estimates above) */}
        {result.historicalPriceRange && typeof result.historicalPriceRange.lowestEver === 'number' && typeof result.historicalPriceRange.highestPrice === 'number' && typeof tiers.goodPrice === 'number' && (() => {
          const lo = result.historicalPriceRange!.lowestEver as number;
          const hi = result.historicalPriceRange!.highestPrice as number;
          const span = hi - lo;
          const pos = (v: number) => (span > 0 ? Math.max(0, Math.min(100, ((v - lo) / span) * 100)) : 50);
          const target = pos(tiers.goodPrice as number);
          const average = result.historicalPriceRange!.averagePrice;
          return (
            <div className="pt-1 space-y-3">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-300">
                <span>Estimated range</span>
                <span className="text-slate-500 dark:text-slate-400">AI estimate</span>
              </div>
              <div className="relative pt-5 pb-1">
                <div className="h-3 w-full rounded-full bg-gradient-to-r from-emerald-400 via-amber-300 to-rose-400" />
                <div className="absolute top-0 -translate-x-1/2 flex flex-col items-center" style={{ left: `${target}%` }}>
                  <span className="rounded-md bg-slate-900 dark:bg-white px-1.5 py-0.5 text-[10px] font-extrabold text-white dark:text-slate-900 whitespace-nowrap">Good deal</span>
                  <span className="h-2 w-0.5 bg-slate-900 dark:bg-white" />
                </div>
                <div className="absolute top-[1.55rem] h-4 w-4 -translate-x-1/2 -translate-y-0.5 rounded-full border-[3px] border-white dark:border-ink-900 bg-pink-600 shadow" style={{ left: `${target}%` }} />
              </div>
              <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 font-medium">
                <span>Low <strong className="block text-sm text-slate-900 dark:text-white font-extrabold">{formatCurrency(lo)}</strong></span>
                <span className="text-center">Average <strong className="block text-sm text-slate-900 dark:text-white font-extrabold">{typeof average === 'number' ? formatCurrency(average) : '—'}</strong></span>
                <span className="text-right">High <strong className="block text-sm text-slate-900 dark:text-white font-extrabold">{formatCurrency(hi)}</strong></span>
              </div>
            </div>
          );
        })()}

        {result.priceHistory && result.priceHistory.checks >= 2 && result.priceHistory.low && result.priceHistory.high ? (
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-snug">
            SwiftScan has price-checked this {result.priceHistory.checks} times
            {result.priceHistory.since ? ` since ${new Date(result.priceHistory.since).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : ''}.
            Its fair price ranged {formatCurrency(result.priceHistory.low)}
            {result.priceHistory.high > result.priceHistory.low ? `–${formatCurrency(result.priceHistory.high)}` : ''}.
            <span className="text-slate-500 dark:text-slate-400"> These are SwiftScan estimates, not store prices.</span>
          </p>
        ) : null}
      </div>

      <SaleCheckCard result={result} onWatchPrice={onWatchPrice} prefill={salePrefill} onPrefillUsed={onSalePrefillUsed} />
      <SavingsCard result={result} isPro={isPro} onUpgrade={onUpgrade} />
      <PriceMatchCard result={result} />
      <DealMeterCard result={result} />
      <div key={result.productName}>
      <FlipCalculator
        productName={result.productName}
        brand={result.brand}
        specs={result.keySpecs}
        goodPrice={result.goodPrice}
        msrp={result.msrp}
        greatDealPrice={result.greatDealPrice}
      />
      </div>

      <BuyTimingCard result={result} />
      <GiftListCard result={result} />
      <PurchaseCard result={result} />

      {/* NAVIGATION TABS FOR DETAILED SECTIONS */}
      <div className="sticky top-16 z-20 -mx-4 bg-slate-50/95 px-4 py-1 dark:bg-ink-950/95 sm:mx-0 sm:px-0">
      <div role="tablist" className="flex w-full min-w-0 flex-nowrap items-center gap-1 overflow-x-auto scrollbar-none rounded-2xl bg-slate-200 p-1.5 dark:bg-ink-900">
        {(
          [
            { id: 'overview', label: 'Summary' },
            { id: 'ask', label: 'Ask Gemini 💬' },
            { id: 'proscons', label: 'Pros & Cons' },
            { id: 'prices', label: 'Store Prices' },
            { id: 'coupons', label: 'Coupons 🏷️' },
            { id: 'localStores', label: 'Local Stores 📍' },
            { id: 'reviews', label: 'Reviews' },
            { id: 'specs', label: 'Specs' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => {
              setActiveTab(tab.id);
              if (tab.id === 'coupons' && !couponSearch && !isFetchingCoupons) {
                fetchCoupons();
              }
              if (tab.id === 'reviews') loadRating();
            }}
            className={`shrink-0 min-h-11 py-2.5 px-4 text-sm font-bold rounded-xl transition-all whitespace-nowrap ${
              activeTab === tab.id
                ? 'bg-white dark:bg-pink-600 text-pink-700 dark:text-white shadow-md'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>
      </div>

      {/* TAB CONTENT: OVERVIEW & SUMMARY */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* Summary Box */}
          <div className="ss-card rounded-3xl p-6 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Info size={16} className="text-pink-600" />
              <span>Product Summary</span>
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {result.summary}
            </p>
          </div>

          {/* DEDICATED GOOGLE GEMINI AI PRODUCT DESCRIPTION CARD */}
          <div className="bg-white dark:bg-black rounded-3xl p-6 shadow-sm border border-pink-100 dark:border-pink-900/40 space-y-4 relative overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <div className="p-2 bg-pink-50 dark:bg-pink-950/50 text-pink-600 dark:text-pink-400 rounded-xl">
                  <BrainCircuit size={20} />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">Product Overview</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">Summary of build, specs, and typical value</p>
                </div>
              </div>
            </div>

            <div className="prose dark:prose-invert max-w-none text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed space-y-3">
              <p>
                {result.geminiDescription || result.summary || `${result.productName} by ${result.brand} (${result.category}).`}
              </p>
            </div>

            {/* Quick Ask CTA Banner inside Description Card */}
            <div className="mt-4 p-4 bg-pink-50/70 dark:bg-pink-950/40 rounded-2xl border border-pink-100 dark:border-pink-900/40 flex flex-col sm:flex-row items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <MessageSquare size={18} className="text-pink-600 dark:text-pink-400 shrink-0" />
                <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                  Have specific questions about this product?
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('ask')}
                className="w-full sm:w-auto px-4 py-2 bg-pink-600 hover:bg-pink-700 text-white font-bold text-xs rounded-xl shadow-md transition-all flex items-center justify-center gap-1.5 shrink-0"
              >
                <span>Ask Google Gemini</span>
                <ArrowRight size={14} />
              </button>
            </div>
          </div>

          {/* PROS AND CONS QUICK HIGHLIGHT */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* PROS */}
            <div className="bg-emerald-50/70 dark:bg-emerald-950/30 rounded-3xl p-5 border border-emerald-100 dark:border-emerald-900/40 space-y-3">
              <h4 className="text-xs font-bold text-emerald-700 dark:text-emerald-400 uppercase tracking-wider flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 size={16} />
                  <span>The Good (Pros)</span>
                </span>
                <span className="bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300 px-2 py-0.5 rounded-full text-[10px]">
                  {result.pros.length} key points
                </span>
              </h4>
              <ul className="space-y-2.5">
                {result.pros.map((pro, idx) => (
                  <li key={idx} className="flex items-start gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 mt-1.5 shrink-0" />
                    <span>{pro}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* CONS */}
            <div className="bg-rose-50/70 dark:bg-rose-950/30 rounded-3xl p-5 border border-rose-100 dark:border-rose-900/40 space-y-3">
              <h4 className="text-xs font-bold text-rose-700 dark:text-rose-400 uppercase tracking-wider flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <XCircle size={16} />
                  <span>The Caveats (Cons)</span>
                </span>
                <span className="bg-rose-100 dark:bg-rose-900/50 text-rose-800 dark:text-rose-300 px-2 py-0.5 rounded-full text-[10px]">
                  {result.cons.length} items
                </span>
              </h4>
              <ul className="space-y-2.5">
                {result.cons.map((con, idx) => (
                  <li key={idx} className="flex items-start gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-500 mt-1.5 shrink-0" />
                    <span>{con}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* TAB CONTENT: ASK GOOGLE GEMINI Q&A */}
      {activeTab === 'ask' && (
        <div className="space-y-6">
          <div className="ss-card rounded-3xl p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
              <div className="flex items-center gap-2.5">
                <div className="p-2.5 bg-pink-50 dark:bg-pink-950/50 text-pink-600 dark:text-pink-400 rounded-xl border border-pink-100 dark:border-pink-900/40">
                  <HelpCircle size={22} />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">Ask About This Product</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">Ask questions regarding compatibility, warranty, performance, or alternatives</p>
                </div>
              </div>
            </div>

            {/* SUGGESTED QUICK QUESTIONS */}
            <div className="space-y-2">
              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider block">
                Suggested Questions
              </span>
              <div className="flex flex-wrap gap-2">
                {SUGGESTED_QUESTIONS.map((sq, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleAskQuestion(sq)}
                    disabled={isAsking}
                    className="px-3 py-2 bg-slate-50 dark:bg-slate-800/80 hover:bg-pink-50 dark:hover:bg-pink-950/50 hover:text-pink-700 dark:hover:text-pink-300 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-semibold border border-slate-200/80 dark:border-slate-700/80 transition-all text-left flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <MessageSquare size={13} className="text-pink-600 dark:text-pink-400 shrink-0" />
                    <span>{sq}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Q&A MESSAGES THREAD */}
            <div className="space-y-4 pt-2">
              {qaMessages.length === 0 ? (
                <div className="p-8 text-center bg-slate-50 dark:bg-slate-800/40 rounded-2xl border border-dashed border-slate-200 dark:border-slate-700/80 space-y-2">
                  <Bot size={32} className="mx-auto text-pink-600 dark:text-pink-400 opacity-80" />
                  <p className="text-xs font-bold text-slate-700 dark:text-slate-300">No questions asked yet</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                    Type a question below or tap any suggested question above to get instant AI answers about {result.productName}.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {qaMessages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`flex gap-3 ${msg.sender === 'user' ? 'justify-end' : 'justify-start'}`}
                    >
                      {msg.sender === 'gemini' && (
                        <div className="w-8 h-8 rounded-xl bg-pink-600 text-white flex items-center justify-center shrink-0 shadow-sm mt-0.5">
                          <Bot size={16} />
                        </div>
                      )}

                      <div
                        className={`max-w-[85%] rounded-2xl p-4 text-xs sm:text-sm leading-relaxed ${
                          msg.sender === 'user'
                            ? 'bg-pink-600 text-white font-medium rounded-tr-xs'
                            : 'bg-slate-50 dark:bg-slate-800/90 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700/80 rounded-tl-xs space-y-1'
                        }`}
                      >
                        {msg.sender === 'gemini' && (
                          <div className="text-[10px] font-bold uppercase tracking-wider text-pink-700 dark:text-pink-300 pb-1 mb-1 border-b border-slate-200/60 dark:border-slate-700/60">
                            <span>SwiftScan Answer</span>
                          </div>
                        )}
                        <p className="whitespace-pre-wrap">{msg.text}</p>
                      </div>

                      {msg.sender === 'user' && (
                        <div className="w-8 h-8 rounded-xl bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0 mt-0.5 font-bold text-xs">
                          <User size={16} />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* LOADING INDICATOR */}
              {isAsking && (
                <div className="flex items-center gap-3 p-4 bg-pink-50/60 dark:bg-pink-950/30 rounded-2xl border border-pink-100 dark:border-pink-900/40 text-xs font-semibold text-pink-700 dark:text-pink-300">
                  <Loader2 size={18} className="animate-spin text-pink-600" />
                  <span>Google Gemini is analyzing specifications and reviews to answer...</span>
                </div>
              )}

              {/* ERROR STATE */}
              {qaError && (
                <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 dark:bg-rose-950/60 dark:border-rose-900 dark:text-rose-300 rounded-xl text-xs font-semibold">
                  {qaError}
                </div>
              )}
            </div>

            {/* INPUT FORM */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleAskQuestion();
              }}
              className="relative pt-2"
            >
              <div className="relative flex items-center">
                <input
                  type="text"
                  value={questionInput}
                  onChange={(e) => setQuestionInput(e.target.value)}
                  placeholder={`Ask Gemini anything about ${result.productName}...`}
                  disabled={isAsking}
                  className="w-full py-3.5 pl-4 pr-14 bg-slate-50 dark:bg-slate-800/80 rounded-2xl text-xs sm:text-sm border border-slate-200 dark:border-slate-700 focus:border-pink-600 outline-none transition-all text-slate-900 dark:text-white font-medium"
                />
                <button
                  type="submit"
                  disabled={!questionInput.trim() || isAsking}
                  className="absolute right-2.5 p-2 bg-pink-600 hover:bg-pink-700 text-white rounded-xl disabled:opacity-40 transition-all shadow-md shadow-pink-600/20"
                  title="Send Question to Gemini"
                >
                  {isAsking ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* TAB CONTENT: DEDICATED PROS & CONS ANALYSIS */}
      {activeTab === 'proscons' && (
        <div className="space-y-6">
          {/* Header Banner for Pros & Cons */}
          <div className="ss-card rounded-3xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <ShieldCheck size={18} className="text-pink-600" />
                  <span>Aggregated Review Sentiment & Insights</span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  AI-generated summary. Not based on counted customer reviews.
                </p>
              </div>

              {result.reviewSentiment && (
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold px-3 py-1.5 rounded-xl bg-pink-50 dark:bg-pink-950/50 text-pink-700 dark:text-pink-300 border border-pink-100 dark:border-pink-900/50">
                    Sentiment (est.): {result.reviewSentiment.replace(/_/g, ' ')}
                  </span>
                </div>
              )}
            </div>

            {/* Visual Grid of Pros & Cons */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
              {/* Detailed Pros Card */}
              <div className="bg-emerald-50/50 dark:bg-emerald-950/20 rounded-2xl p-5 border border-emerald-200/80 dark:border-emerald-900/50 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 size={20} className="shrink-0" />
                    <h4 className="font-bold text-sm uppercase tracking-wider">Top Advantages (Pros)</h4>
                  </div>
                  <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300">
                    {result.pros.length} High Notes
                  </span>
                </div>

                <div className="space-y-3">
                  {result.pros.map((pro, idx) => (
                    <div key={idx} className="p-3 bg-white dark:bg-black/90 rounded-xl border border-emerald-100 dark:border-emerald-900/40 shadow-xs flex items-start gap-3">
                      <span className="w-5 h-5 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-400 font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">
                        ✓
                      </span>
                      <p className="text-xs font-medium text-slate-800 dark:text-slate-200 leading-relaxed">
                        {pro}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Detailed Cons Card */}
              <div className="bg-rose-50/50 dark:bg-rose-950/20 rounded-2xl p-5 border border-rose-200/80 dark:border-rose-900/50 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-rose-700 dark:text-rose-400">
                    <XCircle size={20} className="shrink-0" />
                    <h4 className="font-bold text-sm uppercase tracking-wider">Known Drawbacks (Cons)</h4>
                  </div>
                  <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-rose-100 dark:bg-rose-900/60 text-rose-800 dark:text-rose-300">
                    {result.cons.length} Points
                  </span>
                </div>

                <div className="space-y-3">
                  {result.cons.map((con, idx) => (
                    <div key={idx} className="p-3 bg-white dark:bg-black/90 rounded-xl border border-rose-100 dark:border-rose-900/40 shadow-xs flex items-start gap-3">
                      <span className="w-5 h-5 rounded-full bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-400 font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">
                        ✕
                      </span>
                      <p className="text-xs font-medium text-slate-800 dark:text-slate-200 leading-relaxed">
                        {con}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB CONTENT: STORE PRICES */}
      {activeTab === 'prices' && (
        <div className="ss-card rounded-3xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <TrendingDown size={18} className="text-pink-600" />
              <span>Current Retailer Prices</span>
            </h3>
            {lowestPriceItem && (
              <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 px-3 py-1 rounded-full border border-emerald-200 dark:border-emerald-900/40">
                Lowest: {formatCurrency(lowestPriceItem.price)} at {lowestPriceItem.retailer}
              </span>
            )}
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {result.priceComparison.map((item, idx) => (
              <div key={idx} className="py-4 flex items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm text-slate-900 dark:text-white">
                      {item.retailer}
                    </span>
                    {item.dealTag && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-pink-50 dark:bg-pink-950 text-pink-700 dark:text-pink-300 border border-pink-100 dark:border-pink-900/50">
                        {item.dealTag}
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                    {item.inStock ? 'In Stock' : 'Out of Stock / Backorder'}
                  </span>
                </div>

                <div className="flex items-center gap-3">
                  <span className="text-base font-extrabold text-slate-900 dark:text-white">
                    {typeof item.price === 'number' ? formatCurrency(item.price) : 'Price unavailable'}
                  </span>
                  <a
                    href={getAffiliateUrl(item.url, item.retailer, result.productName)}
                    target="_blank"
                    rel="noopener noreferrer sponsored"
                    className="px-3 py-1.5 rounded-xl bg-pink-600 text-white font-bold text-xs shadow-sm hover:bg-pink-700 transition-colors flex items-center gap-1"
                    title={hasAffiliateIds() ? 'Affiliate link: we may earn a commission at no extra cost to you' : undefined}
                  >
                    <span>View Deal</span>
                    <ExternalLink size={13} />
                  </a>
                  {storePageForRetailer(item.retailer) && (
                    <a
                      href={`/deals/${storePageForRetailer(item.retailer)!.slug}`}
                      className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:text-pink-700 dark:border-white/10 dark:text-slate-200"
                    >
                      Check this store
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>

          {getAffiliateConfig().amazonTag && (
            <a
              href={getAffiliateUrl(`https://www.amazon.com/s?k=${encodeURIComponent(result.productName)}`)}
              target="_blank"
              rel="noopener noreferrer sponsored"
              className="mt-2 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold text-xs shadow-sm hover:opacity-90 transition-opacity"
            >
              <span>See it on Amazon</span>
              <ExternalLink size={13} />
            </a>
          )}

          {hasAffiliateIds() && (
            <p className="mt-3 text-[10px] text-slate-500 dark:text-slate-400 leading-snug">
              {getAffiliateConfig().amazonTag
                ? 'As an Amazon Associate I earn from qualifying purchases. '
                : ''}
              Links above may be affiliate links; we may earn a commission at no extra cost to you.
            </p>
          )}

          {historyPoints.length >= 2 && (
          <div className="mt-8 pt-6 border-t border-slate-100 dark:border-slate-800">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2 mb-1">
              <TrendingDown size={18} className="text-pink-600" />
              <span>SwiftScan price checks</span>
            </h3>
            <p className="mb-4 text-[11px] text-slate-500 dark:text-slate-400">Estimates from SwiftScan checks of this product, not store prices.</p>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={historyPoints.map((p) => ({ label: new Date(p.t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), price: p.price }))} margin={{ top: 5, right: 20, left: 8, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.2} vertical={false} />
                  <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#94a3b8' }} dy={10} />
                  <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#94a3b8' }} domain={['dataMin', 'dataMax']} tickFormatter={(val) => formatCurrency(Number(val))} />
                  <Tooltip
                    contentStyle={{ backgroundColor: '#0f172a', border: 'none', borderRadius: '12px', color: '#fff', fontSize: '12px' }}
                    itemStyle={{ color: 'var(--color-pink-600)', fontWeight: 'bold' }}
                    formatter={(value) => [formatCurrency(Number(value)), 'SwiftScan estimate']}
                  />
                  <Line
                    type="monotone"
                    dataKey="price"
                    stroke="var(--color-pink-600)"
                    strokeWidth={3}
                    dot={{ fill: 'var(--color-pink-600)', strokeWidth: 2, r: 4, stroke: '#fff' }}
                    activeDot={{ r: 6, strokeWidth: 0 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
          )}
        </div>
      )}

      {/* TAB CONTENT: LOCAL STORES */}
      {activeTab === 'coupons' && (
        <div className="ss-card rounded-3xl p-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Tag size={18} className="text-pink-600" />
              <span>Coupons &amp; Deals</span>
            </h3>
            {isFetchingCoupons && (
              <span className="flex items-center gap-1.5 text-xs text-pink-700 dark:text-pink-300 font-medium">
                <Loader2 size={14} className="animate-spin" /> Searching the web…
              </span>
            )}
          </div>

          {couponsError && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 dark:bg-rose-950/60 dark:border-rose-900 dark:text-rose-300 rounded-xl text-xs font-semibold flex items-center justify-between gap-3">
              <span>{couponsError}</span>
              <button type="button" onClick={fetchCoupons} className="underline font-bold">Try again</button>
            </div>
          )}

          {couponSearch && !isFetchingCoupons && (
            <>
              {couponSearch.coupons.length === 0 ? (
                <p className="p-4 text-center text-sm text-slate-600 dark:text-slate-400">
                  {couponSearch.searched
                    ? 'No current coupons found for this item. Try the searches below.'
                    : 'Coupon search is unavailable right now. Try the searches below.'}
                </p>
              ) : (
                <div className="space-y-3">
                  {couponSearch.coupons.map((c, idx) => (
                    <div key={idx} className="p-4 flex flex-col sm:flex-row justify-between gap-3 bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-100 dark:border-slate-700/50">
                      <div className="space-y-1 min-w-0">
                        <span className="text-[11px] font-bold uppercase tracking-wide text-pink-700 dark:text-pink-300">{c.store}</span>
                        <span className="font-bold text-sm text-slate-900 dark:text-white block">{c.title}</span>
                        <span className="text-xs text-slate-500 block">
                          {c.expires ? `Ends ${c.expires} · ` : ''}Found on {c.sourceDomain}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 self-start sm:self-center">
                        {c.code && (
                          <button
                            type="button"
                            onClick={() => copyCouponCode(c.code!)}
                            className="px-3 py-2 border-2 border-dashed border-pink-400 text-pink-700 dark:text-pink-300 font-mono font-bold text-xs rounded-xl flex items-center gap-1.5"
                            aria-label={`Copy code ${c.code}`}
                          >
                            {copiedCode === c.code ? <Check size={13} /> : <Copy size={13} />}
                            <span>{copiedCode === c.code ? 'Copied' : c.code}</span>
                          </button>
                        )}
                        <a
                          href={getAffiliateUrl(c.sourceUrl)}
                          target="_blank"
                          rel="noopener noreferrer sponsored"
                          className="px-4 py-2 bg-pink-50 hover:bg-pink-100 dark:bg-pink-950 dark:hover:bg-pink-900 text-pink-700 dark:text-pink-400 font-bold text-xs rounded-xl transition-colors flex items-center gap-1.5"
                        >
                          <span>View deal</span>
                          <ExternalLink size={13} />
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {couponSearch.links.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {couponSearch.links.map((l) => (
                    <a
                      key={l.url}
                      href={l.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 text-xs font-semibold rounded-full bg-slate-100 dark:bg-white/[0.06] text-slate-700 dark:text-slate-300 hover:text-pink-700 flex items-center gap-1"
                    >
                      <span>{l.label}</span>
                      <ExternalLink size={11} />
                    </a>
                  ))}
                </div>
              )}

              <p className="text-[11px] text-slate-500 flex items-start gap-1.5">
                <Info size={12} className="shrink-0 mt-0.5" />
                <span>
                  Coupons are found on the web and aren't guaranteed. Check the terms at the store before you buy.
                  {hasAffiliateIds() ? ' Some links may earn us a commission.' : ''}
                </span>
              </p>
            </>
          )}
        </div>
      )}

      {activeTab === 'localStores' && (
        <div className="ss-card rounded-3xl p-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <MapPin size={18} className="text-pink-600" />
              <span>Find it nearby</span>
            </h3>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Open Google Maps to search for {result.productName} near you. SwiftScan does not invent store addresses.
          </p>
          <a
            href={mapsSearchUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="ss-btn-primary inline-flex min-h-11 px-5 text-sm"
          >
            <MapPin size={16} aria-hidden />
            <span>Search Google Maps</span>
          </a>
        </div>
      )}

      {/* TAB CONTENT: REVIEWS */}
      {activeTab === 'reviews' && (
        <div className="ss-card rounded-3xl p-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Customer Reviews Highlight</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">Real customer reviews live on the retailer sites.</p>
            </div>
            {shown && (
              <div className="text-right">
                <StarRatingLink stars={shown.stars} count={shown.count} source={shown.source} sourceUrl={shown.sourceUrl} />
              </div>
            )}
          </div>

          {(!result.topReviews || result.topReviews.length === 0) && (
            <div className="p-4 bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-100 dark:border-slate-700/50 text-xs text-slate-500 dark:text-slate-300 space-y-2">
              <p>
                {shown
                  ? `The ${shown.stars.toFixed(1)} average is from ${shown.source}. Full written reviews stay on that page. SwiftScan does not invent review quotes.`
                  : "We don't have a verified star rating for this product, so none is shown rather than making one up."}
              </p>
              <a
                href={`https://www.google.com/search?q=${encodeURIComponent(result.productName + ' reviews')}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block font-bold text-pink-700 dark:text-pink-300 underline"
              >
                Search reviews for this product
              </a>
            </div>
          )}
          <div className="space-y-3">
            {(result.topReviews || []).map((rev, idx) => (
              <div key={idx} className="p-4 bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-100 dark:border-slate-700/50 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-xs text-slate-900 dark:text-white">{rev.author}</span>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400">• {rev.source}</span>
                  </div>
                  <div className="flex items-center gap-0.5">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <Star
                        key={i}
                        size={12}
                        className={i < Math.floor(rev.rating) ? 'fill-amber-400 text-amber-400' : 'text-slate-300 dark:text-slate-600'}
                      />
                    ))}
                  </div>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 italic">"{rev.comment}"</p>
                <span className="text-[10px] text-slate-500 dark:text-slate-400 block text-right">{rev.date}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB CONTENT: KEY SPECS */}
      {activeTab === 'specs' && (
        <div className="ss-card rounded-3xl p-6 space-y-4">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Layers size={18} className="text-pink-600" />
            <span>Key Specifications</span>
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {result.keySpecs.map((spec, idx) => (
              <div key={idx} className="p-4 bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-100 dark:border-slate-700/50">
                <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider block">{spec.label}</span>
                <span className="text-xs font-bold text-slate-900 dark:text-white mt-1 block">{spec.value}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* AFFILIATE DISCLOSURE */}
      <div className="text-center px-4 pt-2">
        <p className="text-[10px] text-slate-400/80">
          Disclosure: This site may earn a commission from purchases made through links on this page.
        </p>
      </div>

      {/* Report Incorrect Scan Modal */}
      <ReportIncorrectScanModal
        isOpen={showReportModal}
        onClose={() => setShowReportModal(false)}
        currentProductName={result.productName}
        currentBrand={result.brand}
        capturedImageUrl={capturedImageUrl}
        onSubmitCorrection={(correctName) => {
          if (onCorrectScan) {
            onCorrectScan(correctName);
          }
        }}
        onRetakePhoto={onNewScan}
        onManualSearch={() => {
          if (onOpenSearch) onOpenSearch();
        }}
      />

      {showCompareModal && (
        <CompareModal
          current={result}
          history={history}
          onClose={() => setShowCompareModal(false)}
          onScanAnother={onNewScan}
        />
      )}
    </div>
  );
};
