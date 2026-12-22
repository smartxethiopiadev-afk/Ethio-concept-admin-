import React, {useEffect, useState} from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  MailCheck,
  Moon,
  Sun,
} from 'lucide-react';
import {apiRequest, setAuthToken} from '../lib/api';
import {clearPersistedSession} from '../lib/offlineCache';
import {ALL_ADMIN_MODULES, getRoleLabel} from '../lib/roles';
import type {AdminRole, AdminSessionUser, AdminTab} from '../types/admin';

interface VerifiedInvite {
  email: string;
  full_name: string;
  role: AdminRole;
  assigned_modules: AdminTab[];
  work_scope: string | null;
  invited_by: string;
  expires_at: string;
}

interface AcceptInviteScreenProps {
  inviteToken: string;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onAccepted: (user: AdminSessionUser) => void;
  onBackToLogin: () => void;
}

export const AcceptInviteScreen: React.FC<AcceptInviteScreenProps> = ({
  inviteToken,
  theme,
  onToggleTheme,
  onAccepted,
  onBackToLogin,
}) => {
  const [verifying, setVerifying] = useState(true);
  const [invite, setInvite] = useState<VerifiedInvite | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    clearPersistedSession();
    return () => {
      setPassword('');
      setConfirmPassword('');
    };
  }, []);

  useEffect(() => {
    let active = true;
    const verify = async () => {
      setVerifying(true);
      setVerifyError(null);
      try {
        const res = await apiRequest<{valid: boolean; invite: VerifiedInvite}>(
          `/api/invites/verify?token=${encodeURIComponent(inviteToken)}`
        );
        if (!active) return;
        setInvite(res.invite);
      } catch (err) {
        if (!active) return;
        setVerifyError(
          err instanceof Error
            ? err.message
            : 'This invitation link is invalid or expired.'
        );
      } finally {
        if (active) setVerifying(false);
      }
    };
    verify();
    return () => {
      active = false;
    };
  }, [inviteToken]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (password.length < 8) {
      setFormError('Password must be at least 8 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setFormError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest<{
        token: string;
        expiresAt: number;
        user: AdminSessionUser;
      }>('/api/invites/accept', {
        method: 'POST',
        body: JSON.stringify({token: inviteToken, password}),
      });
      setAuthToken(res.token);
      setPassword('');
      setConfirmPassword('');
      window.history.replaceState({}, '', window.location.pathname);
      onAccepted(res.user);
    } catch (err) {
      setPassword('');
      setConfirmPassword('');
      setFormError(
        err instanceof Error ? err.message : 'Unable to activate your account.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const moduleLabels = (invite?.assigned_modules || []).map(
    (id) => ALL_ADMIN_MODULES.find((m) => m.id === id)?.label || id
  );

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
          {verifying ? (
            <div className="py-10 text-center space-y-2">
              <div className="text-sm font-medium text-slate-700 dark:text-slate-200">
                Verifying your invitation link...
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Checking role assignment and link validity
              </div>
            </div>
          ) : verifyError || !invite ? (
            <div className="space-y-4">
              <div className="w-11 h-11 rounded-xl bg-red-600/10 text-red-700 dark:text-red-400 flex items-center justify-center">
                <AlertCircle className="w-5 h-5" />
              </div>
              <div>
                <h1 className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                  Invitation Unavailable
                </h1>
                <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  {verifyError || 'This invitation link cannot be used.'}
                </p>
              </div>
              <button
                type="button"
                onClick={onBackToLogin}
                className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 text-sm font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back to Sign In</span>
              </button>
            </div>
          ) : (
            <div>
              <div className="w-11 h-11 rounded-xl bg-emerald-600/10 text-emerald-700 dark:text-emerald-400 flex items-center justify-center mb-5">
                <MailCheck className="w-5 h-5" />
              </div>

              <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                Welcome, {invite.full_name}
              </h1>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Create your new password to activate your account. This one-time link expires immediately after submission.
              </p>

              {/* Assignment Summary */}
              <div className="mt-5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Account Email</span>
                  <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                    {invite.email}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Assigned Role</span>
                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                    {getRoleLabel(invite.role)}
                  </span>
                </div>
                {invite.work_scope && (
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div className="text-slate-500 dark:text-slate-400 mb-0.5">
                      Work Scope
                    </div>
                    <div className="text-slate-800 dark:text-slate-200 leading-relaxed">
                      {invite.work_scope}
                    </div>
                  </div>
                )}
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500 dark:text-slate-400 mb-0.5">
                    Assigned Modules
                  </div>
                  <div className="text-slate-800 dark:text-slate-200 leading-relaxed">
                    {invite.role === 'super_admin'
                      ? 'Full dashboard access (all modules)'
                      : moduleLabels.join(' · ')}
                  </div>
                </div>
              </div>

              <form onSubmit={handleSubmit} autoComplete="off" className="mt-5 space-y-4">
                <div>
                  <label
                    htmlFor="invite-password"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    New Password (min 8 characters)
                  </label>
                  <div className="relative">
                    <input
                      id="invite-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="off"
                      data-lpignore="true"
                      data-form-type="other"
                      spellCheck={false}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Create a strong password"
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

                <div>
                  <label
                    htmlFor="invite-confirm-password"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Confirm New Password
                  </label>
                  <input
                    id="invite-confirm-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="off"
                    data-lpignore="true"
                    data-form-type="other"
                    spellCheck={false}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Repeat your new password"
                    className="w-full min-h-[46px] px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-base sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-transparent"
                    required
                  />
                </div>

                {formError && (
                  <div
                    role="alert"
                    className="rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 px-3.5 py-2.5 text-sm text-red-700 dark:text-red-300"
                  >
                    {formError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {submitting
                      ? 'Activating Account...'
                      : 'Create Password & Open Dashboard'}
                  </span>
                </button>
              </form>

              <div className="mt-5 pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>Invited by {invite.invited_by}</span>
                <button
                  type="button"
                  onClick={onBackToLogin}
                  className="font-medium text-slate-700 dark:text-slate-300 hover:underline"
                >
                  Back to Sign In
                </button>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
