import {useCallback, useEffect, useState} from 'react';
import {
  BookOpen,
  CreditCard,
  Database,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquareWarning,
  Moon,
  RotateCcw,
  Settings,
  Sun,
  Trophy,
  Users,
  WifiOff,
} from 'lucide-react';
import {BottomSheetModal} from './components/BottomSheetModal';
import {ContentsView} from './components/ContentsView';
import {FeedbackView} from './components/FeedbackView';
import {LeaderboardView} from './components/LeaderboardView';
import {LoginScreen} from './components/LoginScreen';
import {OverviewView} from './components/OverviewView';
import {PWAInstallBanner} from './components/PWAInstallBanner';
import {PWAInstallButton} from './components/PWAInstallButton';
import {PaymentsView} from './components/PaymentsView';
import {SettingsView} from './components/SettingsView';
import {StudentsView} from './components/StudentsView';
import {useOnlineStatus} from './hooks/useOnlineStatus';
import {apiRequest, setAuthToken, setOnUnauthorized} from './lib/api';
import type {AdminTab, AuthStatus} from './types/admin';

const NAV_ITEMS: Array<{
  id: AdminTab;
  label: string;
  shortLabel: string;
  icon: typeof LayoutDashboard;
}> = [
  {id: 'overview', label: 'Overview', shortLabel: 'Overview', icon: LayoutDashboard},
  {id: 'payments', label: 'Payments', shortLabel: 'Payments', icon: CreditCard},
  {id: 'students', label: 'Students', shortLabel: 'Students', icon: Users},
  {id: 'contents', label: 'Content Health', shortLabel: 'Content', icon: BookOpen},
  {id: 'leaderboard', label: 'G12 Leaderboard', shortLabel: 'Rankings', icon: Trophy},
  {
    id: 'feedback',
    label: 'Feedback Reports',
    shortLabel: 'Feedback',
    icon: MessageSquareWarning,
  },
  {id: 'settings', label: 'Settings', shortLabel: 'Settings', icon: Settings},
];

export default function App() {
  const isOnline = useOnlineStatus();

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof document !== 'undefined') {
      return document.documentElement.classList.contains('dark')
        ? 'dark'
        : 'light';
    }
    return 'light';
  });

  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authenticated, setAuthenticated] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [paymentStatusPreset, setPaymentStatusPreset] = useState<string>('pending');
  const [moreSheetOpen, setMoreSheetOpen] = useState(false);
  const [installBannerDismissed, setInstallBannerDismissed] = useState(false);
  const [resettingDemo, setResettingDemo] = useState(false);
  const [demoRefreshKey, setDemoRefreshKey] = useState(0);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      if (next === 'dark') {
        document.documentElement.classList.add('dark');
      } else {
        document.documentElement.classList.remove('dark');
      }
      try {
        localStorage.setItem('ethio_theme', next);
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const fetchAuthStatus = useCallback(async () => {
    setBootError(null);
    try {
      const status = await apiRequest<AuthStatus>('/api/auth/status');
      setAuthStatus(status);
    } catch (err) {
      setBootError(
        err instanceof Error ? err.message : 'Unable to reach admin server.'
      );
    }
  }, []);

  useEffect(() => {
    setOnUnauthorized(() => {
      setAuthenticated(false);
    });
    fetchAuthStatus();
  }, [fetchAuthStatus]);

  const handleNavigate = useCallback(
    (tab: AdminTab, preset?: {paymentStatus?: string}) => {
      if (preset?.paymentStatus) {
        setPaymentStatusPreset(preset.paymentStatus);
      }
      setActiveTab(tab);
      setMoreSheetOpen(false);
      window.scrollTo({top: 0, behavior: 'instant' as ScrollBehavior});
    },
    []
  );

  const handleSignOut = useCallback(() => {
    setAuthToken(null);
    setAuthenticated(false);
    setMoreSheetOpen(false);
  }, []);

  const handleResetDemo = useCallback(async () => {
    setResettingDemo(true);
    try {
      await apiRequest('/api/demo/reset', {method: 'POST'});
      setDemoRefreshKey((k) => k + 1);
    } catch {
      // ignore reset errors in live mode
    } finally {
      setResettingDemo(false);
    }
  }, []);

  if (!authStatus) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
        {bootError ? (
          <div className="max-w-sm w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 text-center space-y-3">
            <p className="text-sm text-red-600 dark:text-red-400">{bootError}</p>
            <button
              type="button"
              onClick={fetchAuthStatus}
              className="min-h-[44px] px-4 rounded-lg bg-emerald-600 text-white text-sm font-medium"
            >
              Retry
            </button>
          </div>
        ) : (
          <div className="text-sm text-slate-500 dark:text-slate-400">
            Loading Ethio Concept Admin...
          </div>
        )}
      </div>
    );
  }

  if (!authenticated) {
    return (
      <LoginScreen
        authStatus={authStatus}
        theme={theme}
        onToggleTheme={toggleTheme}
        onAuthenticated={() => setAuthenticated(true)}
        onRefreshStatus={fetchAuthStatus}
        showInstallBanner={!installBannerDismissed}
        onDismissInstallBanner={() => setInstallBannerDismissed(true)}
      />
    );
  }

  const currentNav = NAV_ITEMS.find((n) => n.id === activeTab) || NAV_ITEMS[0];
  const isMoreActive =
    activeTab === 'leaderboard' ||
    activeTab === 'feedback' ||
    activeTab === 'settings';

  return (
    <div className="min-h-dvh flex flex-col lg:flex-row bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 z-30">
        <div className="h-14 px-5 flex items-center border-b border-slate-200 dark:border-slate-800">
          <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
            Ethio Concept Center
          </span>
        </div>

        <nav
          aria-label="Primary sidebar navigation"
          className="flex-1 overflow-y-auto px-3 py-4 space-y-1"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                className={`w-full flex items-center gap-3 min-h-[42px] px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-emerald-600/10 text-emerald-700 dark:text-emerald-400'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full flex items-center gap-3 min-h-[42px] px-3 py-2 rounded-lg text-sm font-medium text-slate-600 dark:text-slate-400 hover:bg-red-50 dark:hover:bg-red-950/30 hover:text-red-700 dark:hover:text-red-400 transition-colors"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Sticky Top Header */}
        <header className="sticky top-0 z-30 pt-safe bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800">
          <div className="h-[52px] lg:h-14 px-4 sm:px-6 flex items-center justify-between gap-4">
            <div className="min-w-0 flex items-center gap-2">
              <span className="lg:hidden font-display text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                {currentNav.label}
              </span>
              <span className="hidden lg:inline text-sm font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                Admin Console /{' '}
                <strong className="font-semibold text-slate-900 dark:text-slate-100">
                  {currentNav.label}
                </strong>
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <PWAInstallButton compact />
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={
                  theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'
                }
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                {theme === 'dark' ? (
                  <Sun className="w-4 h-4" />
                ) : (
                  <Moon className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>
        </header>

        {/* Viewport Body */}
        <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 py-5 pb-24 lg:pb-8 space-y-4">
          {!installBannerDismissed && (
            <PWAInstallBanner
              onDismiss={() => setInstallBannerDismissed(true)}
            />
          )}

          {authStatus.demoMode && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900/70 px-4 py-2.5">
              <div className="flex items-center gap-2.5 text-xs sm:text-sm text-sky-900 dark:text-sky-200">
                <Database className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                <span>
                  <strong>Sample Data Mode:</strong> Connect{' '}
                  <span className="font-mono text-xs">SUPABASE_URL</span> &amp;{' '}
                  <span className="font-mono text-xs">SUPABASE_SERVICE_ROLE_KEY</span>{' '}
                  in Vercel to switch to live records.
                </span>
              </div>
              <button
                type="button"
                onClick={handleResetDemo}
                disabled={resettingDemo}
                className="inline-flex items-center justify-center gap-1.5 min-h-[34px] px-3 rounded-lg border border-sky-300 dark:border-sky-800 bg-white dark:bg-slate-900 hover:bg-sky-100 dark:hover:bg-sky-950 text-xs font-semibold text-sky-800 dark:text-sky-300 whitespace-nowrap shrink-0 self-start sm:self-auto"
              >
                <RotateCcw
                  className={`w-3.5 h-3.5 ${resettingDemo ? 'animate-spin' : ''}`}
                />
                <span>Reset Demo</span>
              </button>
            </div>
          )}

          <div key={demoRefreshKey}>
            {activeTab === 'overview' && (
              <OverviewView onNavigate={handleNavigate} />
            )}
            {activeTab === 'payments' && (
              <PaymentsView
                key={paymentStatusPreset}
                initialStatus={paymentStatusPreset}
                onNavigate={handleNavigate}
              />
            )}
            {activeTab === 'students' && (
              <StudentsView onNavigate={handleNavigate} />
            )}
            {activeTab === 'contents' && (
              <ContentsView onNavigate={handleNavigate} />
            )}
            {activeTab === 'leaderboard' && (
              <LeaderboardView onNavigate={handleNavigate} />
            )}
            {activeTab === 'feedback' && (
              <FeedbackView onNavigate={handleNavigate} />
            )}
            {activeTab === 'settings' && (
              <SettingsView
                authStatus={authStatus}
                theme={theme}
                onToggleTheme={toggleTheme}
                onSignOut={handleSignOut}
              />
            )}
          </div>
        </main>
      </div>

      {/* Mobile Bottom Tab Bar */}
      <nav
        aria-label="Mobile bottom navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-safe"
      >
        <div className="grid grid-cols-5 h-[60px] items-center">
          {(
            [
              {id: 'overview', label: 'Overview', icon: LayoutDashboard},
              {id: 'payments', label: 'Payments', icon: CreditCard},
              {id: 'students', label: 'Students', icon: Users},
              {id: 'contents', label: 'Content', icon: BookOpen},
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleNavigate(tab.id)}
                className={`flex flex-col items-center justify-center min-h-[48px] px-1 transition-colors ${
                  active
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[10px] font-medium tracking-tight mt-1 whitespace-nowrap">
                  {tab.label}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setMoreSheetOpen(true)}
            className={`flex flex-col items-center justify-center min-h-[48px] px-1 transition-colors ${
              isMoreActive
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Menu className="w-5 h-5" />
            <span className="text-[10px] font-medium tracking-tight mt-1 whitespace-nowrap">
              More
            </span>
          </button>
        </div>
      </nav>

      {/* Mobile More Sheet */}
      <BottomSheetModal
        open={moreSheetOpen}
        onClose={() => setMoreSheetOpen(false)}
        title="More Modules"
        subtitle="Ethio Concept Center Admin"
      >
        <div className="space-y-2">
          {(
            [
              {
                id: 'leaderboard',
                label: 'Grade 12 Exam Leaderboard',
                desc: 'Live rankings by stream & subject',
                icon: Trophy,
              },
              {
                id: 'feedback',
                label: 'Student Feedback & Reports',
                desc: 'Triage question errors and app bugs',
                icon: MessageSquareWarning,
              },
              {
                id: 'settings',
                label: 'Settings & Secrets Status',
                desc: 'Theme, PWA install, and API checks',
                icon: Settings,
              },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                className={`w-full text-left flex items-center gap-3.5 min-h-[56px] px-4 py-3 rounded-xl border transition-colors ${
                  active
                    ? 'border-emerald-600 bg-emerald-600/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <Icon className="w-5 h-5 shrink-0" />
                <div className="min-w-0">
                  <div className="text-sm font-semibold">{item.label}</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {item.desc}
                  </div>
                </div>
              </button>
            );
          })}

          <button
            type="button"
            onClick={handleSignOut}
            className="w-full flex items-center justify-center gap-2 min-h-[48px] mt-3 rounded-xl border border-red-300 dark:border-red-900 text-red-700 dark:text-red-400 text-sm font-semibold"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out</span>
          </button>
        </div>
      </BottomSheetModal>

      {/* Offline Connectivity Banner */}
      {!isOnline && (
        <div
          role="status"
          className="fixed bottom-20 lg:bottom-4 left-4 right-4 sm:left-auto sm:right-4 z-50 flex items-center gap-2.5 rounded-xl bg-amber-600 text-white px-4 py-2.5 text-xs font-medium shadow-lg"
        >
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>Offline Mode — Reconnect to verify live database changes.</span>
        </div>
      )}
    </div>
  );
}
