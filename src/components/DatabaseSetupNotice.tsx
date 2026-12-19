import React from 'react';
import {Database, RefreshCw, Settings} from 'lucide-react';
import type {AdminTab} from '../types/admin';

interface DatabaseSetupNoticeProps {
  missing: string[];
  onRetry: () => void;
  onNavigate: (tab: AdminTab) => void;
}

export const DatabaseSetupNotice: React.FC<DatabaseSetupNoticeProps> = ({
  missing,
  onRetry,
  onNavigate,
}) => {
  return (
    <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8">
      <div className="flex flex-col sm:flex-row sm:items-start gap-4">
        <div className="w-11 h-11 rounded-xl bg-amber-500/10 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
          <Database className="w-5 h-5" />
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="font-display text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100">
            Connect Supabase Database Secrets
          </h3>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed max-w-2xl">
            Server-side credentials are required before live student, payment, and
            curriculum records can load. Add the missing environment variables in
            Settings &rarr; Secrets (or Vercel Environment Variables) and retry.
          </p>

          {missing.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono text-slate-700 dark:text-slate-300">
              <span className="text-slate-500 dark:text-slate-400">Missing:</span>
              {missing.map((key, idx) => (
                <React.Fragment key={key}>
                  <span>{key}</span>
                  {idx < missing.length - 1 && (
                    <span className="text-slate-400" aria-hidden="true">
                      ·
                    </span>
                  )}
                </React.Fragment>
              ))}
            </div>
          )}

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Retry Connection</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium transition-colors"
            >
              <Settings className="w-4 h-4" />
              <span>View Integration Guide</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
