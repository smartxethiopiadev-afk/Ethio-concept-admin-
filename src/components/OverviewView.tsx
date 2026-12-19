import React, {useCallback, useEffect, useState} from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Clock,
  CreditCard,
  RefreshCw,
  Users,
} from 'lucide-react';
import {apiRequest} from '../lib/api';
import {formatEtb, formatRelativeTime, isOverdue12h} from '../lib/format';
import type {AdminTab, DashboardStats, PaymentSubmission} from '../types/admin';
import {DatabaseSetupNotice} from './DatabaseSetupNotice';

interface OverviewViewProps {
  onNavigate: (tab: AdminTab, preset?: {paymentStatus?: string}) => void;
}

interface StatsResponse {
  configured: boolean;
  missing: string[];
  stats: DashboardStats | null;
  recentPending: PaymentSubmission[];
}

export const OverviewView: React.FC<OverviewViewProps> = ({onNavigate}) => {
  const [data, setData] = useState<StatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadStats = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<StatsResponse>('/api/stats');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load overview.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStats();
  }, [loadStats]);

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-28 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse"
            />
          ))}
        </div>
        <div className="h-64 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900 p-6">
        <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
        <button
          type="button"
          onClick={loadStats}
          className="mt-3 inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-medium"
        >
          <RefreshCw className="w-4 h-4" />
          <span>Retry</span>
        </button>
      </div>
    );
  }

  if (data && !data.configured) {
    return (
      <DatabaseSetupNotice
        missing={data.missing}
        onRetry={loadStats}
        onNavigate={(tab) => onNavigate(tab)}
      />
    );
  }

  const stats = data?.stats;
  const recentPending = data?.recentPending || [];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
            Operations Overview
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Live student enrollment, payment verification queue, and curriculum coverage
          </p>
        </div>
        <button
          type="button"
          onClick={loadStats}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">Refresh</span>
        </button>
      </div>

      {stats && stats.overduePayments12h > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/70 px-4 py-3.5">
          <div className="flex items-start sm:items-center gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
            <div className="text-sm text-amber-900 dark:text-amber-200">
              <strong className="font-semibold tabular-nums">
                {stats.overduePayments12h} overdue payment{' '}
                {stats.overduePayments12h === 1 ? 'receipt' : 'receipts'}
              </strong>{' '}
              waiting more than 12 hours for verification.
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('payments', {paymentStatus: 'pending'})}
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
          >
            <span>Review Queue</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {stats && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>Total Students</span>
              <Users className="w-4 h-4 text-slate-400" />
            </div>
            <div className="mt-2 font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {stats.totalStudents.toLocaleString()}
            </div>
            <div className="mt-1.5 text-xs text-emerald-700 dark:text-emerald-400 tabular-nums">
              +{stats.newStudents24h} in last 24h
            </div>
          </div>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>Active Plans</span>
              <Users className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div className="mt-2 font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {stats.activeSubscriptions.toLocaleString()}
            </div>
            <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {stats.freeOrExpiredTiers.toLocaleString()} free or expired
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('payments', {paymentStatus: 'pending'})}
            className="text-left rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-500/60 p-4 sm:p-5 transition-colors"
          >
            <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>Pending Receipts</span>
              <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            </div>
            <div className="mt-2 font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {stats.pendingPayments.toLocaleString()}
            </div>
            <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {stats.overduePayments12h > 0
                ? `${stats.overduePayments12h} overdue (>12h)`
                : 'Within 12h SLA'}
            </div>
          </button>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>Today&apos;s Revenue</span>
              <CreditCard className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div className="mt-2 font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {formatEtb(stats.todayRevenueEtb)}
            </div>
            <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {stats.approvedPaymentsTotal.toLocaleString()} total verified
            </div>
          </div>
        </div>
      )}

      {stats && (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5">
          <div className="flex items-center justify-between gap-4 pb-3.5 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Active Curriculum Assets
              </h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('contents')}
              className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline min-h-[36px] px-2"
            >
              Open Health Check &rarr;
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-4">
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Short Note PDFs
              </div>
              <div className="mt-1 font-mono text-xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {stats.contentCounts.short_note}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Question Units
              </div>
              <div className="mt-1 font-mono text-xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {stats.contentCounts.question_json}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Entrance Exams
              </div>
              <div className="mt-1 font-mono text-xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {stats.contentCounts.entrance_json}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Video Lessons
              </div>
              <div className="mt-1 font-mono text-xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {stats.contentCounts.video}
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="flex items-center justify-between gap-4 px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Recent Pending Receipts
          </h3>
          <button
            type="button"
            onClick={() => onNavigate('payments', {paymentStatus: 'pending'})}
            className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline min-h-[36px] px-2"
          >
            View All &rarr;
          </button>
        </div>

        {recentPending.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No pending receipts right now. All incoming student payments are verified.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {recentPending.map((item) => {
              const overdue = isOverdue12h(item.created_at);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate('payments', {paymentStatus: 'pending'})}
                  className="w-full text-left px-4 sm:px-5 py-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors flex items-center justify-between gap-4 min-h-[60px]"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {item.student_name || 'Student'}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono tabular-nums">
                        {item.student_phone}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{item.payment_method || 'Bank Transfer'}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          overdue
                            ? 'text-red-600 dark:text-red-400 font-medium'
                            : ''
                        }
                      >
                        {formatRelativeTime(item.created_at)}
                        {overdue ? ' (Overdue)' : ''}
                      </span>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {formatEtb(item.amount)}
                    </div>
                    <div className="text-xs text-emerald-700 dark:text-emerald-400">
                      Verify &rarr;
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
