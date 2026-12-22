import React, {useEffect, useState} from 'react';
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
import {clearPersistedSession} from '../lib/offlineCache';
import type {AdminSessionUser, AuthStatus} from '../types/admin';

interface LoginScreenProps {
  authStatus: AuthStatus;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onAuthenticated: (user: AdminSessionUser) => void;
  onRefreshStatus: () => Promise<void>;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  authStatus,
  theme,
  onToggleTheme,
  onAuthenticated,
  onRefreshStatus,
}) => {
  const needsClaim = !authStatus.hasEnvPassword && !authStatus.isClaimed;
  const canTryDemo = !authStatus.hasEnvPassword && authStatus.demoMode;
  const [mode, setMode] = useState<'master' | 'team'>('master');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isClaimFlow = mode === 'master' && needsClaim;

  // Ensure any leftover legacy token is purged and password fields are cleared on unmount
  useEffect(() => {
    clearPersistedSession();
    return () => {
      setPassword('');
      setConfirmPassword('');
    };
  }, []);

  const switchMode = (next: 'master' | 'team') => {
    setMode(next);
    setError(null);
    setPassword('');
    setConfirmPassword('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode === 'team') {
      if (!email.trim() || !email.includes('@')) {
        setError('Enter your invited team email address.');
        return;
      }
      if (!password.trim()) {
        setError('Enter your password.');
        return;
      }
    } else if (isClaimFlow) {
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
      const endpoint = isClaimFlow ? '/api/auth/claim' : '/api/auth/login';
      const payload =
        mode === 'team' ? {email: email.trim(), password} : {password};
      const res = await apiRequest<{
        token: string;
        expiresAt: number;
        user: AdminSessionUser;
      }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setAuthToken(res.token);
      clearPersistedSession();
      setPassword('');
      setConfirmPassword('');
      await onRefreshStatus();
      onAuthenticated(res.user);
    } catch (err) {
      setPassword('');
      setConfirmPassword('');
      const msg = err instanceof Error ? err.message : 'Authentication failed.';
      setError(msg);
      if (
        msg.toLowerCase().includes('not configured') ||
        msg.toLowerCase().includes('not been completed')
      ) {
        onRefreshStatus().catch(() => {});
      }
    } finally {
      setLoading(false);
    }
  };

  const handleDemoAccess = async () => {
    setError(null);
    setDemoLoading(true);
    try {
      const res = await apiRequest<{
        token: string;
        expiresAt: number;
        user: AdminSessionUser;
      }>('/api/auth/demo', {method: 'POST'});
      setAuthToken(res.token);
      clearPersistedSession();
      setPassword('');
      setConfirmPassword('');
      await onRefreshStatus();
      onAuthenticated(res.user);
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
      </header>

      <main className="flex-1 flex flex-col items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 shadow-sm">
          <div className="w-11 h-11 rounded-xl bg-emerald-600/10 text-emerald-700 dark:text-emerald-400 flex items-center justify-center mb-5">
            {isClaimFlow ? (
              <ShieldCheck className="w-5 h-5" />
            ) : (
              <Lock className="w-5 h-5" />
            )}
          </div>

          <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {isClaimFlow
              ? 'Set Super Admin Password'
              : mode === 'team'
                ? 'Team Member Sign In'
                : 'Admin Console Sign In'}
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            {isClaimFlow
              ? 'Create a master password to lock this instance, or open the dashboard immediately with sample preview data.'
              : mode === 'team'
                ? 'Sign in with the email address and password you set from your invitation link.'
                : 'Enter the master Super Admin passcode for full access to all modules and team management.'}
          </p>

          {/* Sign-In Mode Switcher */}
          <div
            role="tablist"
            aria-label="Sign in method"
            className="mt-5 grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'master'}
              onClick={() => switchMode('master')}
              className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                mode === 'master'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Super Admin
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'team'}
              onClick={() => switchMode('team')}
              className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                mode === 'team'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Team Email
            </button>
          </div>

          {canTryDemo && (
            <button
              type="button"
              onClick={handleDemoAccess}
              disabled={demoLoading || loading}
              className="mt-4 w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-lg border border-emerald-600 bg-emerald-600/10 hover:bg-emerald-600/15 text-emerald-800 dark:text-emerald-300 text-sm font-semibold transition-colors disabled:opacity-60"
            >
              <Database className="w-4 h-4 shrink-0" />
              <span>
                {demoLoading ? 'Opening Preview...' : 'Open with Sample Data (Demo)'}
              </span>
              <ArrowRight className="w-4 h-4 shrink-0" />
            </button>
          )}

          {canTryDemo && (
            <div className="my-4 flex items-center gap-3 text-xs text-slate-400">
              <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
              <span>or {isClaimFlow ? 'claim password' : 'sign in'}</span>
              <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
            </div>
          )}

          <form
            onSubmit={handleSubmit}
            autoComplete="off"
            className={canTryDemo ? 'space-y-4' : 'mt-5 space-y-4'}
          >
            {mode === 'team' && (
              <div>
                <label
                  htmlFor="admin-email"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Invited Email Address
                </label>
                <input
                  id="admin-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="code.admin@ethioconcept.org"
                  className="w-full min-h-[46px] px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-base sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-transparent"
                  required
                />
              </div>
            )}

            <div>
              <label
                htmlFor="admin-password"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                {isClaimFlow
                  ? 'New Password (min 8 characters)'
                  : mode === 'team'
                    ? 'Password'
                    : 'Master Passcode'}
              </label>
              <div className="relative">
                <input
                  id="admin-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="off"
                  data-lpignore="true"
                  data-form-type="other"
                  spellCheck={false}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'team' ? 'Enter your password' : 'Enter passcode'}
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

            {isClaimFlow && (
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
                  autoComplete="off"
                  data-lpignore="true"
                  data-form-type="other"
                  spellCheck={false}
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
                : isClaimFlow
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
              Invites:{' '}
              <strong className="font-medium text-slate-700 dark:text-slate-200">
                {authStatus.integrations.email ? 'Email Ready' : 'Link Sharing'}
              </strong>
            </span>
          </div>
        </div>
      </main>
    </div>
  );
};
