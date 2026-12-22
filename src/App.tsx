import {useCallback, useEffect, useRef, useState} from 'react';
import {
  BarChart3,
  BookOpen,
  CreditCard,
  Database,
  FileQuestion,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquareWarning,
  Monitor,
  Moon,
  RotateCcw,
  Settings,
  Smartphone,
  Store,
  Sun,
  Trophy,
  UserCog,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import {AcceptInviteScreen} from './components/AcceptInviteScreen';
import {AnalyticsView} from './components/AnalyticsView';
import {ContentsView} from './components/ContentsView';
import {FeedbackView} from './components/FeedbackView';
import {LeaderboardView} from './components/LeaderboardView';
import {LoginScreen} from './components/LoginScreen';
import {OverviewView} from './components/OverviewView';
import {PWAInstallModal} from './components/PWAInstallModal';
import {PaymentsView} from './components/PaymentsView';
import {PlayStoreView} from './components/PlayStoreView';
import {QuestionsView} from './components/QuestionsView';
import {SettingsView} from './components/SettingsView';
import {StudentsView} from './components/StudentsView';
import {TeamView} from './components/TeamView';
import {useOnlineStatus} from './hooks/useOnlineStatus';
import {usePWAInstall} from './hooks/usePWAInstall';
import {
  apiRequest,
  clearSessionAndOfflineData,
  lockOfflineSession,
  prefetchAdminData,
  restoreAuthTokenFromCache,
  setOnUnauthorized,
} from './lib/api';
import {
  formatRelativeCacheTime,
  loadCachedAuthStatus,
  saveCachedAuthStatus,
} from './lib/offlineCache';
import {OFFLINE_IDLE_LOCK_MS} from './lib/offlineCrypto';
import {getRoleLabel} from './lib/roles';
import type {AdminSessionUser, AdminTab, AuthStatus} from './types/admin';

type NavGroup = 'Workspace' | 'Operations' | 'Curriculum' | 'Admin';

const NAV_ITEMS: Array<{
  id: AdminTab;
  label: string;
  shortLabel: string;
  group: NavGroup;
  icon: typeof LayoutDashboard;
}> = [
  {id: 'overview', label: 'Overview', shortLabel: 'Home', group: 'Workspace', icon: LayoutDashboard},
  {id: 'analytics', label: 'Analytics', shortLabel: 'Analytics', group: 'Workspace', icon: BarChart3},
  {id: 'payments', label: 'Payments', shortLabel: 'Payments', group: 'Operations', icon: CreditCard},
  {id: 'students', label: 'Students', shortLabel: 'Students', group: 'Operations', icon: Users},
  {id: 'leaderboard', label: 'G12 Leaderboard', shortLabel: 'Rankings', group: 'Operations', icon: Trophy},
  {
    id: 'feedback',
    label: 'Feedback Reports',
    shortLabel: 'Feedback',
    group: 'Operations',
    icon: MessageSquareWarning,
  },
  {
    id: 'playstore',
    label: 'Google Play Store',
    shortLabel: 'Play Store',
    group: 'Operations',
    icon: Store,
  },
  {
    id: 'questions',
    label: 'Question Bank',
    shortLabel: 'Questions',
    group: 'Curriculum',
    icon: FileQuestion,
  },
  {
    id: 'contents',
    label: 'Content Health',
    shortLabel: 'Content',
    group: 'Curriculum',
    icon: BookOpen,
  },
  {id: 'team', label: 'Team & Invites', shortLabel: 'Team', group: 'Admin', icon: UserCog},
  {id: 'settings', label: 'Settings', shortLabel: 'Settings', group: 'Admin', icon: Settings},
];

const NAV_GROUPS: NavGroup[] = ['Workspace', 'Operations', 'Curriculum', 'Admin'];

export default function App() {
  const isOnline = useOnlineStatus();
  const {isInstalled} = usePWAInstall();

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof document !== 'undefined') {
      return document.documentElement.classList.contains('dark')
        ? 'dark'
        : 'light';
    }
    return 'light';
  });

  const [phoneMode, setPhoneMode] = useState<boolean>(() => {
    if (typeof document !== 'undefined') {
      return document.documentElement.getAttribute('data-phone-mode') === 'true';
    }
    return false;
  });

  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authenticated, setAuthenticated] = useState(false);
  const [currentUser, setCurrentUser] = useState<AdminSessionUser | null>(null);
  const [inviteToken, setInviteToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const token = new URLSearchParams(window.location.search).get('invite');
    return token && token.trim().length > 0 ? token.trim() : null;
  });
  const [bootError, setBootError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [paymentStatusPreset, setPaymentStatusPreset] = useState<string>('pending');
  const [menuOpen, setMenuOpen] = useState(false);
  const [installModalOpen, setInstallModalOpen] = useState(false);
  const [installDismissed, setInstallDismissed] = useState(false);
  const [resettingDemo, setResettingDemo] = useState(false);
  const [demoRefreshKey, setDemoRefreshKey] = useState(0);
  const [lastCachedAt, setLastCachedAt] = useState<number | null>(null);
  const [usingCachedData, setUsingCachedData] = useState(false);
  const [offlineReadOnly, setOfflineReadOnly] = useState(false);
  const mainScrollRef = useRef<HTMLElement | null>(null);
  const prevOnlineRef = useRef<boolean>(isOnline);

  // Auto-open Install App modal right when the website loads (unless already installed, dismissed this visit, or accepting an invite)
  useEffect(() => {
    if (isInstalled || installDismissed || inviteToken) return;
    const timer = setTimeout(() => {
      setInstallModalOpen(true);
    }, 300);
    return () => clearTimeout(timer);
  }, [isInstalled, installDismissed, inviteToken]);

  // Close mobile menu drawer on Escape
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  const handleCloseInstallModal = useCallback(() => {
    setInstallModalOpen(false);
    setInstallDismissed(true);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      if (next === 'dark') {
        document.documentElement.classList.add('dark');
      } else {
        document.documentElement.classList.remove('dark');
      }
      const metaTheme = document.querySelector('meta[name="theme-color"]');
      if (metaTheme) {
        metaTheme.setAttribute('content', next === 'dark' ? '#020617' : '#FFFFFF');
      }
      try {
        localStorage.setItem('ethio_theme', next);
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const togglePhoneMode = useCallback(() => {
    setPhoneMode((prev) => {
      const next = !prev;
      if (next) {
        document.documentElement.setAttribute('data-phone-mode', 'true');
      } else {
        document.documentElement.removeAttribute('data-phone-mode');
      }
      try {
        localStorage.setItem('ethio_phone_mode', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      setMenuOpen(false);
      return next;
    });
  }, []);

  const fetchAuthStatus = useCallback(async () => {
    setBootError(null);
    try {
      const status = await apiRequest<AuthStatus>('/api/auth/status');
      saveCachedAuthStatus(status);
      setAuthStatus(status);
    } catch (err) {
      const cachedStatus = loadCachedAuthStatus();
      if (cachedStatus) {
        setAuthStatus(cachedStatus);
        setUsingCachedData(true);
        return;
      }
      setBootError(
        err instanceof Error ? err.message : 'Unable to reach admin server.'
      );
    }
  }, []);

  useEffect(() => {
    setOnUnauthorized(() => {
      setAuthenticated(false);
      setCurrentUser(null);
    });

    // Purge any legacy locally stored session tokens; auth stays strictly in memory.
    restoreAuthTokenFromCache();

    fetchAuthStatus();
  }, [fetchAuthStatus]);

  // Listen for offline cache events so the banner shows accurate sync status
  useEffect(() => {
    const onCacheServed = (e: Event) => {
      const detail = (e as CustomEvent<{cachedAt?: number}>).detail;
      setUsingCachedData(true);
      if (detail?.cachedAt) setLastCachedAt(detail.cachedAt);
    };
    const onCacheUpdated = (e: Event) => {
      const detail = (e as CustomEvent<{cachedAt?: number}>).detail;
      if (navigator.onLine) setUsingCachedData(false);
      if (detail?.cachedAt) setLastCachedAt(detail.cachedAt);
    };
    window.addEventListener('ethio-cache-served', onCacheServed);
    window.addEventListener('ethio-cache-updated', onCacheUpdated);
    return () => {
      window.removeEventListener('ethio-cache-served', onCacheServed);
      window.removeEventListener('ethio-cache-updated', onCacheUpdated);
    };
  }, []);

  // Re-sync live data automatically when connectivity returns (only for live online sessions)
  useEffect(() => {
    const wasOffline = !prevOnlineRef.current;
    prevOnlineRef.current = isOnline;
    if (isOnline && wasOffline) {
      if (!offlineReadOnly) setUsingCachedData(false);
      fetchAuthStatus();
      if (authenticated && currentUser && !offlineReadOnly) {
        prefetchAdminData(currentUser, true)
          .then(() => setDemoRefreshKey((k) => k + 1))
          .catch(() => {});
      }
    }
  }, [isOnline, authenticated, currentUser, offlineReadOnly, fetchAuthStatus]);

  // 20-minute inactivity auto-lock when unlocked in Read-Only Offline Mode
  useEffect(() => {
    if (!authenticated || !offlineReadOnly) return;
    let timer: ReturnType<typeof setTimeout>;
    const resetTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        lockOfflineSession();
        setAuthenticated(false);
        setCurrentUser(null);
        setOfflineReadOnly(false);
      }, OFFLINE_IDLE_LOCK_MS);
    };
    resetTimer();
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'scroll', 'touchstart'];
    for (const ev of events) {
      window.addEventListener(ev, resetTimer, {passive: true});
    }
    return () => {
      clearTimeout(timer);
      for (const ev of events) {
        window.removeEventListener(ev, resetTimer);
      }
    };
  }, [authenticated, offlineReadOnly]);

  const canAccessTab = useCallback(
    (tab: AdminTab): boolean => {
      if (!currentUser) return false;
      if (currentUser.role === 'super_admin') return true;
      if (tab === 'team') return false;
      if (tab === 'questions' && currentUser.assignedModules.includes('contents')) {
        return true;
      }
      return currentUser.assignedModules.includes(tab);
    },
    [currentUser]
  );

  const visibleNavItems = NAV_ITEMS.filter((item) => canAccessTab(item.id));
  const activeNavItem = visibleNavItems.find((item) => item.id === activeTab);
  const phonePrimaryOrder: AdminTab[] = [
    'overview',
    'payments',
    'questions',
    'students',
    'analytics',
    'contents',
    'feedback',
    'playstore',
    'leaderboard',
    'team',
    'settings',
  ];
  const phoneBottomItems = phonePrimaryOrder
    .map((id) => visibleNavItems.find((item) => item.id === id))
    .filter((item): item is (typeof NAV_ITEMS)[number] => Boolean(item))
    .slice(0, 4);

  useEffect(() => {
    if (authenticated && currentUser && !canAccessTab(activeTab)) {
      const firstAllowed = visibleNavItems[0]?.id || 'overview';
      setActiveTab(firstAllowed);
    }
  }, [authenticated, currentUser, activeTab, canAccessTab, visibleNavItems]);

  const handleAuthenticated = useCallback((user: AdminSessionUser) => {
    setCurrentUser(user);
    setAuthenticated(true);
    setOfflineReadOnly(false);
    setInviteToken(null);
    const firstAllowed =
      user.role === 'super_admin' || user.assignedModules.includes('overview')
        ? 'overview'
        : user.assignedModules[0] || 'overview';
    setActiveTab(firstAllowed);
    prefetchAdminData(user, true).catch(() => {});
  }, []);

  const handleOfflineUnlocked = useCallback((user: AdminSessionUser, cachedAt: number) => {
    setCurrentUser(user);
    setAuthenticated(true);
    setOfflineReadOnly(true);
    setUsingCachedData(true);
    setLastCachedAt(cachedAt);
    setInviteToken(null);
    const firstAllowed =
      user.role === 'super_admin' || user.assignedModules.includes('overview')
        ? 'overview'
        : user.assignedModules[0] || 'overview';
    setActiveTab(firstAllowed);
  }, []);

  const handleLockOfflineVault = useCallback(() => {
    lockOfflineSession();
    setAuthenticated(false);
    setCurrentUser(null);
    setOfflineReadOnly(false);
    setMenuOpen(false);
  }, []);

  const handleNavigate = useCallback(
    (tab: AdminTab, preset?: {paymentStatus?: string}) => {
      if (!canAccessTab(tab)) return;
      if (preset?.paymentStatus) {
        setPaymentStatusPreset(preset.paymentStatus);
      }
      setActiveTab(tab);
      setMenuOpen(false);
      if (mainScrollRef.current) {
        mainScrollRef.current.scrollTo({top: 0, behavior: 'instant' as ScrollBehavior});
      }
      window.scrollTo({top: 0, behavior: 'instant' as ScrollBehavior});
    },
    [canAccessTab]
  );

  const handleSignOut = useCallback(() => {
    clearSessionAndOfflineData().catch(() => {});
    setAuthenticated(false);
    setCurrentUser(null);
    setOfflineReadOnly(false);
    setUsingCachedData(false);
    setLastCachedAt(null);
    setMenuOpen(false);
  }, []);

  const handleResetDemo = useCallback(async () => {
    setResettingDemo(true);
    try {
      await apiRequest('/api/demo/reset', {method: 'POST'});
      setDemoRefreshKey((k) => k + 1);
    } catch {
      // ignore
    } finally {
      setResettingDemo(false);
    }
  }, []);

  if (!authStatus) {
    return (
      <>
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
        <PWAInstallModal
          open={installModalOpen}
          onClose={handleCloseInstallModal}
        />
      </>
    );
  }

  if (!authenticated && inviteToken) {
    return (
      <div
        className={
          phoneMode
            ? 'phone-mode-backdrop fixed inset-0 h-dvh w-full flex justify-center overflow-hidden'
            : 'min-h-dvh'
        }
      >
        <div
          className={
            phoneMode
              ? 'phone-mode-shell w-full h-full flex flex-col bg-slate-50 dark:bg-slate-950 overflow-y-auto overscroll-contain'
              : 'min-h-dvh'
          }
        >
          <AcceptInviteScreen
            inviteToken={inviteToken}
            theme={theme}
            onToggleTheme={toggleTheme}
            onAccepted={async (user) => {
              await fetchAuthStatus();
              handleAuthenticated(user);
            }}
            onBackToLogin={() => {
              window.history.replaceState({}, '', window.location.pathname);
              setInviteToken(null);
            }}
          />
        </div>
      </div>
    );
  }

  if (!authenticated) {
    return (
      <>
        <div
          className={
            phoneMode
              ? 'phone-mode-backdrop fixed inset-0 h-dvh w-full flex justify-center overflow-hidden'
              : 'min-h-dvh'
          }
        >
          <div
            className={
              phoneMode
                ? 'phone-mode-shell w-full h-full flex flex-col bg-slate-50 dark:bg-slate-950 overflow-y-auto overscroll-contain'
                : 'min-h-dvh'
            }
          >
            <LoginScreen
              authStatus={authStatus}
              theme={theme}
              isOnline={isOnline}
              onToggleTheme={toggleTheme}
              onAuthenticated={handleAuthenticated}
              onOfflineUnlocked={handleOfflineUnlocked}
              onRefreshStatus={fetchAuthStatus}
            />
          </div>
        </div>
        <PWAInstallModal
          open={installModalOpen}
          onClose={handleCloseInstallModal}
        />
      </>
    );
  }

  return (
    <div
      className={
        phoneMode
          ? 'phone-mode-backdrop fixed inset-0 h-dvh w-full flex justify-center overflow-hidden'
          : 'min-h-dvh flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100'
      }
    >
      <div
        className={
          phoneMode
            ? 'phone-mode-shell w-full h-full flex flex-col overflow-hidden bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 relative'
            : 'flex-1 flex min-h-dvh'
        }
      >
      {/* Modern Desktop Fixed Sidebar (Hidden in Phone Mode & Mobile Viewports) */}
      {!phoneMode && (
        <aside
          aria-label="Sidebar navigation"
          className="hidden lg:flex flex-col w-[248px] shrink-0 sticky top-0 h-dvh bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800"
        >
          <div className="h-14 px-5 flex items-center gap-2.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
            <div className="w-7 h-7 rounded-lg bg-emerald-600 text-white flex items-center justify-center font-display text-xs font-extrabold tracking-tight shrink-0">
              EC
            </div>
            <button
              type="button"
              onClick={() => handleNavigate(visibleNavItems[0]?.id || 'overview')}
              className="font-display text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100 truncate text-left"
            >
              Ethio Concept
            </button>
          </div>

          <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
            {NAV_GROUPS.map((group) => {
              const items = visibleNavItems.filter((it) => it.group === group);
              if (items.length === 0) return null;
              return (
                <div key={group} className="space-y-1">
                  <div className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    {group}
                  </div>
                  {items.map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleNavigate(item.id)}
                        className={`w-full flex items-center gap-2.5 min-h-[38px] px-2.5 rounded-lg text-[13px] font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-emerald-600/10 text-emerald-700 dark:text-emerald-400 font-semibold'
                            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" strokeWidth={active ? 2.2 : 1.8} />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </nav>

          <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2 shrink-0">
            {currentUser && (
              <div className="px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {currentUser.fullName}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {getRoleLabel(currentUser.role)}
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={handleSignOut}
              className="w-full flex items-center justify-center gap-2 min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-red-50 dark:hover:bg-red-950/30 hover:text-red-700 dark:hover:text-red-400 hover:border-red-200 dark:hover:border-red-900 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </aside>
      )}

      {/* Right Workspace Column (Top Bar + Main + Phone Bottom Bar) */}
      <div className="flex-1 min-w-0 flex flex-col">
      {/* Unified Top Bar (Pinned Mobile App Bar in Phone Mode, Crisp Header in Desktop Mode) */}
      <header
        className={`${
          phoneMode ? 'shrink-0 z-40' : 'sticky top-0 z-30'
        } pt-safe bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800`}
      >
        <div
          className={`h-14 flex items-center justify-between gap-3 ${
            phoneMode ? 'px-3.5' : 'px-4 sm:px-6 lg:px-8'
          }`}
        >
          {/* Left: Hamburger + Active Page / Breadcrumb */}
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              aria-label="Open navigation menu"
              className={`${
                phoneMode ? '' : 'lg:hidden'
              } min-h-[38px] min-w-[38px] -ml-1.5 flex items-center justify-center rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors`}
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 min-w-0">
              {!phoneMode && activeNavItem && (
                <>
                  <span className="hidden lg:inline text-xs font-medium text-slate-400 dark:text-slate-500 whitespace-nowrap">
                    {activeNavItem.group}
                  </span>
                  <span className="hidden lg:inline text-xs text-slate-300 dark:text-slate-700">
                    /
                  </span>
                </>
              )}
              <span className="font-display text-sm sm:text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap truncate">
                {activeNavItem?.label || 'Ethio Concept'}
              </span>
            </div>
          </div>

          {/* Right: Phone/Desktop Switcher + Theme Toggle */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={togglePhoneMode}
              title={phoneMode ? 'Switch to Desktop view' : 'Use as a Phone (App Mode)'}
              aria-label={phoneMode ? 'Switch to Desktop view' : 'Switch to Phone mode'}
              className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              {phoneMode ? (
                <>
                  <Monitor className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Desktop</span>
                </>
              ) : (
                <>
                  <Smartphone className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Phone Mode</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={
                theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'
              }
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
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

      {/* Mobile/Tablet Non-Sticky Scrollable Quick Menu (Standard Mode only) */}
      {!phoneMode && (
        <nav
          aria-label="Mobile section links"
          className="lg:hidden bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-3 overflow-x-auto no-scrollbar"
        >
          <div className="flex items-center gap-1 min-w-max py-1.5">
            {visibleNavItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavigate(item.id)}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'bg-emerald-600/10 text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {item.shortLabel}
                </button>
              );
            })}
          </div>
        </nav>
      )}

      {/* Main Content */}
      <main
        ref={mainScrollRef}
        className={
          phoneMode
            ? 'flex-1 min-h-0 overflow-y-auto overscroll-contain w-full px-4 py-4 pb-6 space-y-4'
            : 'flex-1 w-full max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 space-y-5'
        }
      >
        {authStatus.demoMode && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900/70 px-4 py-2.5">
            <div className="flex items-center gap-2.5 text-xs sm:text-sm text-sky-900 dark:text-sky-200">
              <Database className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
              <span>
                <strong>Sample Data Mode:</strong> Add{' '}
                <span className="font-mono text-xs">SUPABASE_URL</span> &amp;{' '}
                <span className="font-mono text-xs">SUPABASE_SERVICE_ROLE_KEY</span>{' '}
                in Vercel to connect live data.
              </span>
            </div>
            {currentUser?.role === 'super_admin' && (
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
            )}
          </div>
        )}

        {offlineReadOnly && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/70 px-4 py-2.5">
            <div className="flex items-center gap-2.5 text-xs sm:text-sm text-amber-900 dark:text-amber-200">
              <WifiOff className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>
                <strong>Read-Only Offline Mode:</strong> Viewing encrypted cache
                {lastCachedAt ? ` (synced ${formatRelativeCacheTime(lastCachedAt)})` : ''}.
                {isOnline
                  ? ' Internet is back — lock & sign in online to resume live edits.'
                  : ' Approvals and edits are paused until you reconnect online.'}
              </span>
            </div>
            <button
              type="button"
              onClick={handleLockOfflineVault}
              className="inline-flex items-center justify-center gap-1.5 min-h-[34px] px-3 rounded-lg border border-amber-300 dark:border-amber-800 bg-white dark:bg-slate-900 hover:bg-amber-100 dark:hover:bg-amber-950 text-xs font-semibold text-amber-900 dark:text-amber-200 whitespace-nowrap shrink-0 self-start sm:self-auto"
            >
              <span>{isOnline ? 'Sign In Online' : 'Lock Vault'}</span>
            </button>
          </div>
        )}

        <div key={demoRefreshKey}>
          {activeTab === 'overview' && canAccessTab('overview') && (
            <OverviewView onNavigate={handleNavigate} />
          )}
          {activeTab === 'analytics' && canAccessTab('analytics') && (
            <AnalyticsView onNavigate={handleNavigate} />
          )}
          {activeTab === 'payments' && canAccessTab('payments') && (
            <PaymentsView
              key={paymentStatusPreset}
              initialStatus={paymentStatusPreset}
              currentUser={currentUser}
              onNavigate={handleNavigate}
            />
          )}
          {activeTab === 'students' && canAccessTab('students') && (
            <StudentsView onNavigate={handleNavigate} />
          )}
          {activeTab === 'questions' && canAccessTab('questions') && (
            <QuestionsView onNavigate={handleNavigate} />
          )}
          {activeTab === 'contents' && canAccessTab('contents') && (
            <ContentsView onNavigate={handleNavigate} />
          )}
          {activeTab === 'leaderboard' && canAccessTab('leaderboard') && (
            <LeaderboardView onNavigate={handleNavigate} />
          )}
          {activeTab === 'feedback' && canAccessTab('feedback') && (
            <FeedbackView onNavigate={handleNavigate} />
          )}
          {activeTab === 'playstore' && canAccessTab('playstore') && (
            <PlayStoreView />
          )}
          {activeTab === 'team' && currentUser?.role === 'super_admin' && (
            <TeamView currentUser={currentUser} />
          )}
          {activeTab === 'settings' && (
            <SettingsView
              authStatus={authStatus}
              currentUser={currentUser}
              theme={theme}
              phoneMode={phoneMode}
              onTogglePhoneMode={togglePhoneMode}
              onToggleTheme={toggleTheme}
              onSignOut={handleSignOut}
            />
          )}
        </div>
      </main>

      {/* Native Mobile App Bottom Tab Bar (Pinned flush at bottom in Phone Mode) */}
      {phoneMode && (
        <nav
          aria-label="Mobile app navigation"
          className="shrink-0 z-40 pb-safe bg-white/95 dark:bg-slate-900/95 backdrop-blur-lg border-t border-slate-200/90 dark:border-slate-800 shadow-[0_-4px_20px_rgba(15,23,42,0.06)]"
        >
          <div className="grid grid-cols-5 h-[68px] px-1">
            {phoneBottomItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavigate(item.id)}
                  className={`flex flex-col items-center justify-center gap-1 text-[10px] font-semibold transition-colors ${
                    active
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <span
                    className={`w-12 h-7 rounded-full flex items-center justify-center transition-colors ${
                      active ? 'bg-emerald-600/15 dark:bg-emerald-500/20' : ''
                    }`}
                  >
                    <Icon className="w-[18px] h-[18px]" strokeWidth={active ? 2.4 : 1.8} />
                  </span>
                  <span className="truncate max-w-full px-0.5 leading-none">
                    {item.id === 'overview' ? 'Home' : item.shortLabel}
                  </span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              className={`flex flex-col items-center justify-center gap-1 text-[10px] font-semibold transition-colors ${
                menuOpen || !phoneBottomItems.some((i) => i.id === activeTab)
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <span
                className={`w-12 h-7 rounded-full flex items-center justify-center transition-colors ${
                  menuOpen || !phoneBottomItems.some((i) => i.id === activeTab)
                    ? 'bg-emerald-600/15 dark:bg-emerald-500/20'
                    : ''
                }`}
              >
                <Menu className="w-[18px] h-[18px]" strokeWidth={1.9} />
              </span>
              <span className="leading-none">More</span>
            </button>
          </div>
        </nav>
      )}

      {/* Full Navigation Drawer */}
      {menuOpen && (
        <div
          className={`fixed inset-0 z-50 ${
            phoneMode ? 'flex' : 'lg:hidden flex'
          } bg-slate-950/60 backdrop-blur-xs`}
          onClick={() => setMenuOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div
            className="w-72 max-w-[85vw] h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
              <span className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                Ethio Concept Center
              </span>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                aria-label="Close navigation menu"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {currentUser && (
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {currentUser.fullName}
                </div>
                <div className="text-xs text-emerald-700 dark:text-emerald-400 font-medium truncate">
                  {getRoleLabel(currentUser.role)}
                </div>
              </div>
            )}

            <nav className="flex-1 overflow-y-auto p-3 space-y-1">
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavigate(item.id)}
                    className={`w-full flex items-center gap-3 min-h-[46px] px-3.5 rounded-xl text-sm font-medium transition-colors ${
                      active
                        ? 'bg-emerald-600/10 text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>

            <div className="p-3 border-t border-slate-200 dark:border-slate-800 pb-safe space-y-2">
              <button
                type="button"
                onClick={togglePhoneMode}
                className="w-full flex items-center justify-center gap-2 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {phoneMode ? (
                  <>
                    <Monitor className="w-4 h-4" />
                    <span>Switch to Desktop View</span>
                  </>
                ) : (
                  <>
                    <Smartphone className="w-4 h-4" />
                    <span>Use as a Phone (App Mode)</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                className="w-full flex items-center justify-center gap-2 min-h-[46px] rounded-xl border border-red-300 dark:border-red-900 text-red-700 dark:text-red-400 text-sm font-semibold hover:bg-red-50 dark:hover:bg-red-950/30"
              >
                <LogOut className="w-4 h-4" />
                <span>Sign Out</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Auto-Open PWA Install Popup Modal */}
      <PWAInstallModal
        open={installModalOpen}
        onClose={handleCloseInstallModal}
      />

      {/* Offline Connectivity Banner */}
      {(!isOnline || usingCachedData) && (
        <div
          role="status"
          className={`fixed ${
            phoneMode ? 'bottom-20 left-3 right-3' : 'bottom-4 left-4 right-4 sm:left-auto sm:right-4'
          } z-50 flex items-center gap-2.5 rounded-xl bg-amber-600 text-white px-4 py-2.5 text-xs font-medium shadow-lg`}
        >
          <WifiOff className="w-4 h-4 shrink-0" />
          <span className="truncate">
            {!isOnline
              ? `Offline Mode — Showing cached data${lastCachedAt ? ` (synced ${formatRelativeCacheTime(lastCachedAt)})` : ''}.`
              : `Connection weak — Showing cached data${lastCachedAt ? ` (${formatRelativeCacheTime(lastCachedAt)})` : ''}.`}
          </span>
        </div>
      )}
      </div>
      </div>
    </div>
  );
}
