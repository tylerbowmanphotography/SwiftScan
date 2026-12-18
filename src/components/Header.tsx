import React from 'react';
import { Camera, Search, History, ScanBarcode, Moon, Sun, UserRound, ShoppingCart, Tags, Wallet, Receipt } from 'lucide-react';

interface HeaderProps {
  onOpenScanner: () => void;
  onOpenHistory: () => void;
  onOpenTrip?: () => void;
  tripCount?: number;
  onOpenYard?: () => void;
  yardCount?: number;
  onOpenReceipts?: () => void;
  receiptCount?: number;
  onOpenFlips?: () => void;
  flipsCount?: number;
  onOpenSearch: () => void;
  savedCount: number;
  isDarkMode: boolean;
  onToggleTheme: () => void;
  /** Shown only when accounts are available on the server. */
  onOpenAccount?: () => void;
  signedIn?: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  onOpenScanner,
  onOpenHistory,
  onOpenTrip,
  tripCount = 0,
  onOpenYard,
  yardCount = 0,
  onOpenReceipts,
  receiptCount = 0,
  onOpenFlips,
  flipsCount = 0,
  onOpenSearch,
  savedCount,
  isDarkMode,
  onToggleTheme,
  onOpenAccount,
  signedIn,
}) => {
  const path = typeof window !== 'undefined' ? window.location.pathname.replace(/\/$/, '') || '/' : '/';
  const onDeals = path === '/deals' || path.startsWith('/deals/');

  return (
    <header className="sticky top-0 z-40 border-b border-stone-200/80 bg-[#f7f6f3]/90 backdrop-blur-xl supports-[backdrop-filter]:bg-[#f7f6f3]/80 dark:border-white/10 dark:bg-ink-950/85">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-2 px-3 sm:gap-3 sm:px-6">
        {/* Brand. On marketing routes this goes home; on / it scrolls to the top. */}
        <a
          href="/"
          onClick={(e) => {
            if (path === '/') {
              e.preventDefault();
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }
          }}
          className="group flex shrink-0 items-center gap-2.5"
          aria-label="SwiftScan home"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-pink-600 text-white transition-transform group-hover:scale-105">
            <ScanBarcode size={21} aria-hidden />
          </span>
          <span className="hidden text-xl font-black tracking-tight text-slate-900 min-[420px]:inline dark:text-white">
            Swift<span className="text-pink-600 dark:text-pink-400">Scan</span>
          </span>
        </a>

        <nav aria-label="Primary" className="flex shrink-0 items-center">
          <a
            href="/deals"
            aria-current={onDeals ? 'page' : undefined}
            className={`rounded-xl px-2.5 py-2 text-sm font-extrabold ${
              onDeals
                ? 'bg-pink-50 text-pink-700 dark:bg-pink-500/15 dark:text-pink-200'
                : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-white/10'
            }`}
          >
            Deals
          </a>
        </nav>

        {/* Actions */}
        <div className="ml-auto flex items-center gap-1.5 overflow-x-auto sm:gap-2">
          {onOpenAccount && (
            <button
              type="button"
              onClick={onOpenAccount}
              className="ss-icon-btn"
              title={signedIn ? 'Your account' : 'Sign in'}
              aria-label={signedIn ? 'Your account' : 'Sign in'}
            >
              <UserRound size={19} className={signedIn ? 'text-pink-600 dark:text-pink-300' : ''} aria-hidden />
              {signedIn && <span className="absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-emerald-500 dark:border-ink-950" />}
            </button>
          )}

          <button
            type="button"
            onClick={onToggleTheme}
            className="ss-icon-btn"
            title="Toggle light or dark theme"
            aria-label="Toggle light or dark theme"
          >
            {isDarkMode ? <Sun size={19} aria-hidden /> : <Moon size={19} aria-hidden />}
          </button>

          <button
            type="button"
            onClick={onOpenSearch}
            className="ss-icon-btn"
            title="Search products by name or model"
            aria-label="Search products by name or model"
          >
            <Search size={19} aria-hidden />
          </button>

          <button
            type="button"
            onClick={onOpenHistory}
            className="ss-icon-btn sm:w-auto sm:gap-2 sm:px-3.5"
            title="Open past scan history"
            aria-label="Open past scan history"
          >
            <History size={19} className="text-pink-600 dark:text-pink-300" aria-hidden />
            <span className="hidden text-xs font-bold sm:inline">History</span>
            {savedCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-pink-600 px-1 text-[10px] font-extrabold text-white shadow sm:static sm:h-auto sm:min-w-0 sm:px-1.5 sm:py-0.5">
                {savedCount}
              </span>
            )}
          </button>

          {onOpenReceipts && (
            <button
              type="button"
              onClick={onOpenReceipts}
              className="ss-icon-btn relative sm:w-auto sm:gap-2 sm:px-3.5"
              title="Receipts and deadlines"
              aria-label="Open receipts and deadlines"
            >
              <Receipt size={19} className={receiptCount > 0 ? 'text-pink-600 dark:text-pink-300' : ''} aria-hidden />
              <span className="hidden text-xs font-bold sm:inline">Receipts</span>
              {receiptCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-pink-600 px-1 text-[10px] font-extrabold text-white shadow sm:static sm:h-auto sm:min-w-0 sm:px-1.5 sm:py-0.5">
                  {receiptCount}
                </span>
              )}
            </button>
          )}

          {onOpenFlips && (
            <button
              type="button"
              onClick={onOpenFlips}
              className="ss-icon-btn relative sm:w-auto sm:gap-2 sm:px-3.5"
              title="Open My Flips"
              aria-label="Open My Flips"
            >
              <Wallet size={19} className={flipsCount > 0 ? 'text-pink-600 dark:text-pink-300' : ''} aria-hidden />
              <span className="hidden text-xs font-bold lg:inline">Flips</span>
              {flipsCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-pink-600 px-1 text-[10px] font-extrabold text-white shadow sm:static sm:h-auto sm:min-w-0 sm:px-1.5 sm:py-0.5">
                  {flipsCount}
                </span>
              )}
            </button>
          )}

          {onOpenYard && (
            <button
              type="button"
              onClick={onOpenYard}
              className="ss-icon-btn relative sm:w-auto sm:gap-2 sm:px-3.5"
              title="Open yard sale list"
              aria-label="Open yard sale list"
            >
              <Tags size={19} className={yardCount > 0 ? 'text-pink-600 dark:text-pink-300' : ''} aria-hidden />
              <span className="hidden text-xs font-bold sm:inline">Yard sale</span>
              {yardCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-pink-600 px-1 text-[10px] font-extrabold text-white shadow sm:static sm:h-auto sm:min-w-0 sm:px-1.5 sm:py-0.5">
                  {yardCount}
                </span>
              )}
            </button>
          )}

          {onOpenTrip && (
            <button
              type="button"
              onClick={onOpenTrip}
              className="ss-icon-btn relative"
              title="Open Cart Check trip list"
              aria-label="Open Cart Check trip list"
            >
              <ShoppingCart size={19} className={tripCount > 0 ? 'text-pink-600 dark:text-pink-300' : ''} aria-hidden />
              {tripCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-pink-600 px-1 text-[10px] font-extrabold text-white shadow">
                  {tripCount}
                </span>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={onOpenScanner}
            className="ss-btn-primary ml-1 hidden h-11 shrink-0 px-5 text-sm sm:inline-flex"
          >
            <Camera size={17} aria-hidden />
            <span>Scan</span>
          </button>
        </div>
      </div>
    </header>
  );
};
