import React, {useCallback, useEffect, useState} from 'react';
import {CheckCircle2, Clock, MessageSquareWarning, RefreshCw} from 'lucide-react';
import {apiRequest} from '../lib/api';
import {formatRelativeTime} from '../lib/format';
import type {AdminTab, FeedbackReport} from '../types/admin';
import {DatabaseSetupNotice} from './DatabaseSetupNotice';

interface FeedbackViewProps {
  onNavigate: (tab: AdminTab) => void;
}

interface FeedbackResponse {
  configured: boolean;
  missing?: string[];
  items: FeedbackReport[];
}

export const FeedbackView: React.FC<FeedbackViewProps> = ({onNavigate}) => {
  const [statusFilter, setStatusFilter] = useState('open');
  const [items, setItems] = useState<FeedbackReport[]>([]);
  const [configured, setConfigured] = useState(true);
  const [missing, setMissing] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const loadFeedback = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({status: statusFilter});
      const res = await apiRequest<FeedbackResponse>(
        `/api/feedback?${qs.toString()}`
      );
      setConfigured(res.configured);
      setMissing(res.missing || []);
      setItems(res.items || []);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load feedback reports.'
      );
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    loadFeedback();
  }, [loadFeedback]);

  const handleStatusChange = async (
    id: string,
    status: 'open' | 'in_review' | 'resolved'
  ) => {
    setUpdatingId(id);
    try {
      await apiRequest(`/api/feedback/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({status}),
      });
      await loadFeedback();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to update report status.'
      );
    } finally {
      setUpdatingId(null);
    }
  };

  if (!configured) {
    return (
      <DatabaseSetupNotice
        missing={missing}
        onRetry={loadFeedback}
        onNavigate={onNavigate}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
            Student Feedback & Question Reports
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Triage reported question typos, wrong answer keys, or technical bugs
          </p>
        </div>
        <button
          type="button"
          onClick={loadFeedback}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 self-start sm:self-auto"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 self-start overflow-x-auto no-scrollbar">
        {[
          {id: 'open', label: 'Open'},
          {id: 'in_review', label: 'In Review'},
          {id: 'resolved', label: 'Resolved'},
          {id: 'all', label: 'All'},
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setStatusFilter(tab.id)}
            className={`min-h-[38px] px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              statusFilter === tab.id
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 p-4 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        {loading && items.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            Loading student reports...
          </div>
        ) : items.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <MessageSquareWarning className="w-7 h-7 text-slate-400 mx-auto" />
            <p className="text-sm text-slate-500 dark:text-slate-400">
              No student reports in this category.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {items.map((rep) => (
              <div key={rep.id} className="p-4 sm:p-5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {rep.reason}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
                      <span>{rep.student_name || 'Student'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {rep.student_phone}
                      </span>
                      {rep.subject && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>
                            {rep.grade ? `G${rep.grade} ` : ''}
                            {rep.subject}
                          </span>
                        </>
                      )}
                      {rep.question_id && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">Q#{rep.question_id}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>{formatRelativeTime(rep.created_at)}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {rep.status === 'resolved' ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Resolved</span>
                      </span>
                    ) : rep.status === 'in_review' ? (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400">
                        <Clock className="w-3.5 h-3.5" />
                        <span>In Review</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-red-700 dark:text-red-400">
                        <MessageSquareWarning className="w-3.5 h-3.5" />
                        <span>Open</span>
                      </span>
                    )}
                  </div>
                </div>

                {rep.details && (
                  <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                    {rep.details}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {(['open', 'in_review', 'resolved'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      disabled={updatingId === rep.id || rep.status === st}
                      onClick={() => handleStatusChange(rep.id, st)}
                      className={`min-h-[38px] px-3 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                        rep.status === st
                          ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                          : 'border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {st === 'open'
                        ? 'Mark Open'
                        : st === 'in_review'
                          ? 'In Review'
                          : 'Resolve'}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
