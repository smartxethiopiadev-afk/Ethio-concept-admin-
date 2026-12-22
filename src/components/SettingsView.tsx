import React, {useCallback, useEffect, useState} from 'react';
import {
  CheckCircle2,
  Clock,
  HardDrive,
  LogOut,
  Moon,
  RefreshCw,
  Smartphone,
  Sun,
  Trash2,
} from 'lucide-react';
import {prefetchAdminData} from '../lib/api';
import {
  clearOfflineApiCache,
  formatCacheSize,
  formatRelativeCacheTime,
  getOfflineCacheSummary,
} from '../lib/offlineCache';
import {getRoleLabel} from '../lib/roles';
import type {AdminSessionUser, AuthStatus} from '../types/admin';
import {PWAInstallButton} from './PWAInstallButton';

interface SettingsViewProps {
  authStatus: AuthStatus;
  currentUser: AdminSessionUser | null;
  theme: 'light' | 'dark';
  phoneMode: boolean;
  onTogglePhoneMode: () => void;
  onToggleTheme: () => void;
  onSignOut: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  authStatus,
  currentUser,
  theme,
  phoneMode,
  onTogglePhoneMode,
  onToggleTheme,
  onSignOut,
}) => {
  const [cacheInfo, setCacheInfo] = useState(() => getOfflineCacheSummary());
  const [syncingCache, setSyncingCache] = useState(false);

  const refreshCacheInfo = useCallback(() => {
    setCacheInfo(getOfflineCacheSummary());
  }, []);

  useEffect(() => {
    window.addEventListener('ethio-cache-updated', refreshCacheInfo);
    window.addEventListener('ethio-cache-cleared', refreshCacheInfo);
    return () => {
      window.removeEventListener('ethio-cache-updated', refreshCacheInfo);
      window.removeEventListener('ethio-cache-cleared', refreshCacheInfo);
    };
  }, [refreshCacheInfo]);

  const handleSyncOffline = async () => {
    if (!currentUser) return;
    setSyncingCache(true);
    try {
      await prefetchAdminData(currentUser, true);
      refreshCacheInfo();
    } finally {
      setSyncingCache(false);
    }
  };

  const handleClearOffline = async () => {
    await clearOfflineApiCache();
    refreshCacheInfo();
  };

  const integrations = [
    {
      name: 'Admin Passcode Secret',
      env: 'ADMIN_SECRET_PASSWORD',
      ready: authStatus.hasEnvPassword,
      detail: authStatus.hasEnvPassword
        ? 'Configured via server environment'
        : 'Using claimed session password (add secret for persistent production lock)',
    },
    {
      name: 'Supabase PostgreSQL',
      env: 'SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY',
      ready: authStatus.integrations.supabase,
      detail: authStatus.integrations.supabase
        ? 'Server-side service role connected'
        : 'Pending credentials in environment secrets',
    },
    {
      name: 'Telegram Bot Receipt Proxy',
      env: 'TELEGRAM_BOT_TOKEN',
      ready: authStatus.integrations.telegram,
      detail: authStatus.integrations.telegram
        ? 'Streaming telegram_file_id receipts via server proxy'
        : 'Pending bot token for Telegram receipt previews',
    },
    {
      name: 'Hugging Face Question Dataset',
      env: 'HF_TOKEN + HF_DATASET_REPO',
      ready: authStatus.integrations.huggingface,
      detail: authStatus.integrations.huggingface
        ? `Token configured for live counting & direct pushes${authStatus.integrations.huggingfaceRepo ? ` (${authStatus.integrations.huggingfaceRepo})` : ''}`
        : 'Add HF_TOKEN (write token) and optional HF_DATASET_REPO in Vercel to count & push question JSONs directly',
    },
    {
      name: 'Invitation Email Service (Gmail SMTP)',
      env: 'GMAIL_USER + GMAIL_APP_PASSWORD',
      ready: authStatus.integrations.email,
      detail: authStatus.integrations.email
        ? authStatus.integrations.emailProvider === 'gmail'
          ? 'Sending one-time invite links directly via Gmail SMTP'
          : 'Sending one-time invite links via Resend fallback'
        : 'Add your Gmail & 16-char Google App Password in Vercel to send from the dashboard (manual links always work)',
    },
    {
      name: 'Google Play Console API',
      env: 'GOOGLE_PLAY_PACKAGE_NAME + GOOGLE_PLAY_SERVICE_ACCOUNT_JSON (+ optional GOOGLE_PLAY_GCS_BUCKET)',
      ready: Boolean(authStatus.integrations.playstore),
      detail: authStatus.integrations.playstore
        ? `Connected for ${authStatus.integrations.playstorePackage || 'Android app'} (reviews, replies, tracks & install reports)`
        : 'Add package name & service account JSON on the server to display live downloads, ratings, and reviews',
    },
  ];

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
          Settings & Integration Readiness
        </h2>
        <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
          Manage appearance, PWA installation, and verify server-side secret connections
        </p>
      </div>

      {/* Preferences */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800">
        <div className="p-4 sm:p-5 flex items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-emerald-600/10 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0 mt-0.5">
              <Smartphone className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Use as a Phone (App Mode)
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Simplifies the layout into a clean mobile app with stacked cards and bottom navigation every time you open the site
              </div>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={phoneMode}
            aria-label="Use as a Phone app mode"
            onClick={onTogglePhoneMode}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
              phoneMode
                ? 'bg-emerald-600'
                : 'bg-slate-300 dark:bg-slate-700'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                phoneMode ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        <div className="p-4 sm:p-5 flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Interface Theme
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Switch between crisp daylight and low-glare dark mode
            </div>
          </div>
          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex items-center justify-center gap-2 min-h-[42px] px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            {theme === 'dark' ? (
              <>
                <Sun className="w-4 h-4 shrink-0" />
                <span>Light Mode</span>
              </>
            ) : (
              <>
                <Moon className="w-4 h-4 shrink-0" />
                <span>Dark Mode</span>
              </>
            )}
          </button>
        </div>

        <div className="p-4 sm:p-5 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Install Mobile / Desktop App
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Run EthioAdmin as a standalone PWA with offline shell caching
            </div>
          </div>
          <PWAInstallButton showInstalledLabel />
        </div>

        <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-sky-600/10 text-sky-700 dark:text-sky-400 flex items-center justify-center shrink-0 mt-0.5">
              <HardDrive className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Offline Data Cache
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {cacheInfo.entryCount > 0
                  ? `${cacheInfo.entryCount} saved snapshots (${formatCacheSize(cacheInfo.approxBytes)}) · Synced ${formatRelativeCacheTime(cacheInfo.lastUpdatedAt)}. Passwords, hashes, and secrets are never cached offline.`
                  : 'Caches past views and receipts for offline use. Passwords, hashes, invite links, and secrets are never cached offline.'}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleSyncOffline}
              disabled={syncingCache || !currentUser}
              className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${syncingCache ? 'animate-spin' : ''}`}
              />
              <span>{syncingCache ? 'Syncing...' : 'Sync Now'}</span>
            </button>
            <button
              type="button"
              onClick={handleClearOffline}
              disabled={cacheInfo.entryCount === 0}
              aria-label="Clear offline cache"
              className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          </div>
        </div>

        <div className="p-4 sm:p-5 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Administrator Session
            </div>
            {currentUser ? (
              <div className="text-xs text-slate-500 dark:text-slate-400 space-y-0.5 break-words">
                <div>
                  <strong className="font-medium text-slate-700 dark:text-slate-200">
                    {currentUser.fullName}
                  </strong>{' '}
                  · {currentUser.email} ·{' '}
                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                    {getRoleLabel(currentUser.role)}
                  </span>
                </div>
                {currentUser.workScope && (
                  <div>Scope: {currentUser.workScope}</div>
                )}
              </div>
            ) : (
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Kept strictly in memory — passwords and session tokens are never saved in local storage
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center justify-center gap-2 min-h-[42px] px-3.5 py-2 rounded-lg border border-red-300 dark:border-red-900 text-xs font-semibold text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 whitespace-nowrap shrink-0"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>

      {/* Server Integration Status */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Server-Side Environment Integrations
          </h3>
        </div>
        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {integrations.map((item) => (
            <div
              key={item.name}
              className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  {item.name}
                </div>
                <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  {item.env}
                </div>
                <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {item.detail}
                </div>
              </div>
              <div className="shrink-0">
                {item.ready ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Configured</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
                    <Clock className="w-4 h-4" />
                    <span>Pending</span>
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
