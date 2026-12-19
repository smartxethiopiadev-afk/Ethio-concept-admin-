import {useCallback, useEffect, useState} from 'react';
import {
  BarChart3,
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
import {SettingsView} from './components/SettingsView';
import {StudentsView} from './components/StudentsView';
import {TeamView} from './components/TeamView';
import {useOnlineStatus} from './hooks/useOnlineStatus';
import {usePWAInstall} from './hooks/usePWAInstall';
import {apiRequest, setAuthToken, setOnUnauthorized} from './lib/api';
import {getRoleLabel} from './lib/roles';
import type {AdminSessionUser, AdminTab, AuthStatus} from './types/admin';

const NAV_ITEMS: Array<{
  id: AdminTab;
  label: string;
  shortLabel: string;
  icon: typeof LayoutDashboard;
}> = [
  {id: 'overview', label: 'Overview', shortLabel: 'Overview', icon: LayoutDashboard},
  {id: 'analytics', label: 'Analytics', shortLabel: 'Analytics', icon: BarChart3},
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
  {id: 'team', label: 'Team & Invites', shortLabel: 'Team', icon: UserCog},
  {id: 'settings', label: 'Settings', shortLabel: 'Settings', icon: Settings},
];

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
      setCurrentUser(null);
    });
    fetchAuthStatus();
  }, [fetchAuthStatus]);

  const canAccessTab = useCallback(
    (tab: AdminTab): boolean => {
      if (!currentUser) return false;
      if (currentUser.role === 'super_admin') return true;
      if (tab === 'team') return false;
      return currentUser.assignedModules.includes(tab);
    },
    [currentUser]
  );

  const visibleNavItems = NAV_ITEMS.filter((item) => canAccessTab(item.id));

  useEffect(() => {
    if (authenticated && currentUser && !canAccessTab(activeTab)) {
      const firstAllowed = visibleNavItems[0]?.id || 'overview';
      setActiveTab(firstAllowed);
    }
  }, [authenticated, currentUser, activeTab, canAccessTab, visibleNavItems]);

  const handleAuthenticated = useCallback((user: AdminSessionUser) => {
    setCurrentUser(user);
    setAuthenticated(true);
    setInviteToken(null);
    const firstAllowed =
      user.role === 'super_admin' || user.assignedModules.includes('overview')
        ? 'overview'
        : user.assignedModules[0] || 'overview';
    setActiveTab(firstAllowed);
  }, []);

  const handleNavigate = useCallback(
    (tab: AdminTab, preset?: {paymentStatus?: string}) => {
      if (!canAccessTab(tab)) return;
      if (preset?.paymentStatus) {
        setPaymentStatusPreset(preset.paymentStatus);
      }
      setActiveTab(tab);
      setMenuOpen(false);
      window.scrollTo({top: 0, behavior: 'instant' as ScrollBehavior});
    },
    [canAccessTab]
  );

  const handleSignOut = useCallback(() => {
    setAuthToken(null);
    setAuthenticated(false);
    setCurrentUser(null);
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
    );
  }

  if (!authenticated) {
    return (
      <>
        <LoginScreen
          authStatus={authStatus}
          theme={theme}
          onToggleTheme={toggleTheme}
          onAuthenticated={handleAuthenticated}
          onRefreshStatus={fetchAuthStatus}
        />
        <PWAInstallModal
          open={installModalOpen}
          onClose={handleCloseInstallModal}
        />
      </>
    );
  }

  return (
    <div className="min-h-dvh flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Unified Top Menu Bar (Desktop links inline + Mobile hamburger drawer trigger) */}
      <header className="sticky top-0 z-40 pt-safe bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto h-14 px-4 sm:px-6 flex items-center justify-between gap-4">
          {/* Left: Hamburger (mobile) + Brand */}
          <div className="flex items-center gap-2.5 min-w-0 shrink-0">
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden min-h-[40px] min-w-[40px] -ml-1.5 flex items-center justify-center rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <Menu className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => handleNavigate('overview')}
              className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0"
            >
              Ethio Concept
            </button>
          </div>

          {/* Center: Full Desktop Top Menu Navigation (Zero Bottom Bar) */}
          <nav
            aria-label="Primary navigation"
            className="hidden lg:flex items-center gap-1 overflow-x-auto no-scrollbar"
          >
            {visibleNavItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavigate(item.id)}
                  className={`relative min-h-[40px] px-3 py-1.5 text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <span>{item.shortLabel}</span>
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute left-3 right-3 -bottom-[9px] h-0.5 rounded-full bg-emerald-600 dark:bg-emerald-400"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right: Theme Toggle + Sign Out (No persistent Install button) */}
          <div className="flex items-center gap-1.5 shrink-0">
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
            <button
              type="button"
              onClick={handleSignOut}
              aria-label="Sign out"
              className="hidden sm:inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-red-50 dark:hover:bg-red-950/30 hover:text-red-700 dark:hover:text-red-400 hover:border-red-200 dark:hover:border-red-900 transition-colors whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Non-Sticky Scrollable Top Quick Menu (All options reachable at the top) */}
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
                className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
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

      {/* Main Content */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 py-5 sm:py-6 space-y-5">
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
              onNavigate={handleNavigate}
            />
          )}
          {activeTab === 'students' && canAccessTab('students') && (
            <StudentsView onNavigate={handleNavigate} />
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
          {activeTab === 'team' && currentUser?.role === 'super_admin' && (
            <TeamView currentUser={currentUser} />
          )}
          {activeTab === 'settings' && (
            <SettingsView
              authStatus={authStatus}
              currentUser={currentUser}
              theme={theme}
              onToggleTheme={toggleTheme}
              onSignOut={handleSignOut}
            />
          )}
        </div>
      </main>

      {/* Mobile Full Navigation Drawer (Top Menu Trigger) */}
      {menuOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex bg-slate-950/60 backdrop-blur-xs"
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

            <div className="p-3 border-t border-slate-200 dark:border-slate-800 pb-safe">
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
      {!isOnline && (
        <div
          role="status"
          className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-4 z-50 flex items-center gap-2.5 rounded-xl bg-amber-600 text-white px-4 py-2.5 text-xs font-medium shadow-lg"
        >
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>Offline Mode — Reconnect to verify live database changes.</span>
        </div>
      )}
    </div>
  );
}
