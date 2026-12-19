import React, {useState} from 'react';
import {
  ArrowRight,
  Database,
  Eye,
  EyeOff,
  Lock,
  Moon,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import {apiRequest, setAuthToken} from '../lib/api';
import type {AuthStatus} from '../types/admin';
import {PWAInstallBanner} from './PWAInstallBanner';
import {PWAInstallButton} from './PWAInstallButton';

interface LoginScreenProps {
  authStatus: AuthStatus;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onAuthenticated: () => void;
  onRefreshStatus: () => Promise<void>;
  showInstallBanner: boolean;
  onDismissInstallBanner: () => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  authStatus,
  theme,
  onToggleTheme,
  onAuthenticated,
  onRefreshStatus,
  showInstallBanner,
  onDismissInstallBanner,
}) => {
  const needsClaim = !authStatus.hasEnvPassword && !authStatus.isClaimed;
  const canTryDemo = !authStatus.hasEnvPassword && authStatus.demoMode;
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (needsClaim) {
      if (password.length < 8) {
        setError('Admin password must be at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    } else if (!password.trim()) {
      setError('Enter your administrator password.');
      return;
    }

    setLoading(true);
    try {
      const endpoint = needsClaim ? '/api/auth/claim' : '/api/auth/login';
      const res = await apiRequest<{token: string; expiresAt: number}>(
        endpoint,
        {
          method: 'POST',
          body: JSON.stringify({password}),
        }
      );
      setAuthToken(res.token);
      await onRefreshStatus();
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleDemoAccess = async () => {
    setError(null);
    setDemoLoading(true);
    try {
      const res = await apiRequest<{token: string; expiresAt: number}>(
        '/api/auth/demo',
        {method: 'POST'}
      );
      setAuthToken(res.token);
      await onRefreshStatus();
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start demo preview.');
    } finally {
      setDemoLoading(false);
    }
  };

  return (
    <div className="min-h-dvh flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <header className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <span className="font-display text-base font-bold tracking-tight whitespace-nowrap shrink-0">
          Ethio Concept Center
        </span>
        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton compact />
          <button
            type="button"
            onClick={onToggleTheme}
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
      </header>

      <main className="flex-1 flex flex-col items-center justify-center p-4 sm:p-6 gap-4">
        {showInstallBanner && (
          <div className="w-full max-w-md">
            <PWAInstallBanner onDismiss={onDismissInstallBanner} />
          </div>
        )}

        <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 shadow-sm">
          <div className="w-11 h-11 rounded-xl bg-emerald-600/10 text-emerald-700 dark:text-emerald-400 flex items-center justify-center mb-5">
            {needsClaim ? (
              <ShieldCheck className="w-5 h-5" />
            ) : (
              <Lock className="w-5 h-5" />
            )}
          </div>

          <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {needsClaim ? 'Set Administrator Password' : 'Admin Console Sign In'}
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            {needsClaim
              ? 'Create a master password to lock this instance, or open the dashboard immediately with sample preview data.'
              : 'Enter the master administrator passcode to verify payments, manage device locks, and inspect curriculum health.'}
          </p>

          {canTryDemo && (
            <button
              type="button"
              onClick={handleDemoAccess}
              disabled={demoLoading || loading}
              className="mt-5 w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-lg border border-emerald-600 bg-emerald-600/10 hover:bg-emerald-600/15 text-emerald-800 dark:text-emerald-300 text-sm font-semibold transition-colors disabled:opacity-60"
            >
              <Database className="w-4 h-4 shrink-0" />
              <span>
                {demoLoading ? 'Opening Preview...' : 'Open with Sample Data (Demo)'}
              </span>
              <ArrowRight className="w-4 h-4 shrink-0" />
            </button>
          )}

          {canTryDemo && (
            <div className="my-5 flex items-center gap-3 text-xs text-slate-400">
              <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
              <span>or {needsClaim ? 'claim password' : 'sign in'}</span>
              <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
            </div>
          )}

          <form onSubmit={handleSubmit} className={canTryDemo ? 'space-y-4' : 'mt-6 space-y-4'}>
            <div>
              <label
                htmlFor="admin-password"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                {needsClaim ? 'New Password (min 8 characters)' : 'Administrator Password'}
              </label>
              <div className="relative">
                <input
                  id="admin-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={needsClaim ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter passcode"
                  className="w-full min-h-[46px] pl-3.5 pr-12 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-base sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-transparent"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            {needsClaim && (
              <div>
                <label
                  htmlFor="admin-confirm-password"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Confirm Password
                </label>
                <input
                  id="admin-confirm-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repeat passcode"
                  className="w-full min-h-[46px] px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-base sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-transparent"
                  required
                />
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 px-3.5 py-2.5 text-sm text-red-700 dark:text-red-300"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading || demoLoading}
              className="w-full min-h-[48px] rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              {loading
                ? 'Verifying...'
                : needsClaim
                  ? 'Claim Admin Access'
                  : 'Sign In to Dashboard'}
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <span>
              Mode:{' '}
              <strong className="font-medium text-slate-700 dark:text-slate-200">
                {authStatus.demoMode ? 'Sample Data Preview' : 'Live Supabase'}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Telegram:{' '}
              <strong className="font-medium text-slate-700 dark:text-slate-200">
                {authStatus.integrations.telegram ? 'Live Proxy' : 'Demo Receipts'}
              </strong>
            </span>
          </div>
        </div>
      </main>
    </div>
  );
};
