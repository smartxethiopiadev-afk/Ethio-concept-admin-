import React, {useCallback, useEffect, useState} from 'react';
import {RefreshCw, Trophy} from 'lucide-react';
import {apiRequest} from '../lib/api';
import {formatDateTime, formatDurationSeconds} from '../lib/format';
import type {AdminTab, LeaderboardEntry} from '../types/admin';
import {DatabaseSetupNotice} from './DatabaseSetupNotice';

interface LeaderboardViewProps {
  onNavigate: (tab: AdminTab) => void;
}

interface LeaderboardResponse {
  configured: boolean;
  missing?: string[];
  items: LeaderboardEntry[];
}

const SUBJECTS = [
  'all',
  'Mathematics',
  'Physics',
  'Chemistry',
  'Biology',
  'English',
  'SAT',
  'Economics',
  'Geography',
  'History',
];

export const LeaderboardView: React.FC<LeaderboardViewProps> = ({
  onNavigate,
}) => {
  const [stream, setStream] = useState('all');
  const [subject, setSubject] = useState('all');
  const [items, setItems] = useState<LeaderboardEntry[]>([]);
  const [configured, setConfigured] = useState(true);
  const [missing, setMissing] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLeaderboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({stream, subject});
      const res = await apiRequest<LeaderboardResponse>(
        `/api/leaderboard?${qs.toString()}`
      );
      setConfigured(res.configured);
      setMissing(res.missing || []);
      setItems(res.items || []);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load leaderboard.'
      );
    } finally {
      setLoading(false);
    }
  }, [stream, subject]);

  useEffect(() => {
    loadLeaderboard();
  }, [loadLeaderboard]);

  if (!configured) {
    return (
      <DatabaseSetupNotice
        missing={missing}
        onRetry={loadLeaderboard}
        onNavigate={onNavigate}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
            Grade 12 National Exam Leaderboard
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Live student rankings by accuracy and completion speed
          </p>
        </div>
        <button
          type="button"
          onClick={loadLeaderboard}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 self-start sm:self-auto"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 self-start">
          {(['all', 'Natural', 'Social'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStream(st)}
              className={`min-h-[38px] px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                stream === st
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {st === 'all' ? 'All Streams' : st}
            </button>
          ))}
        </div>

        <select
          aria-label="Filter by subject"
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          className="min-h-[44px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-base sm:text-sm sm:w-56"
        >
          {SUBJECTS.map((sub) => (
            <option key={sub} value={sub}>
              {sub === 'all' ? 'All Subjects' : sub}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 p-4 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        {loading && items.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            Loading Grade 12 rankings...
          </div>
        ) : items.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Trophy className="w-7 h-7 text-slate-400 mx-auto" />
            <p className="text-sm text-slate-500 dark:text-slate-400">
              No exam leaderboard attempts recorded yet for this filter.
            </p>
          </div>
        ) : (
          <>
            <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800">
              {items.map((row) => (
                <div key={row.id} className="p-4 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center font-mono text-xs font-bold text-slate-900 dark:text-slate-100 tabular-nums shrink-0">
                      #{row.rank}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {row.student_name}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {row.subject}
                        {row.stream ? ` · ${row.stream}` : ''}
                        {' · '}
                        <span className="font-mono tabular-nums">
                          {formatDurationSeconds(row.time_spent_seconds)}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono text-sm font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                      {row.score_percentage.toFixed(1)}%
                    </div>
                    <div className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {row.correct_count}/{row.total_questions}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/80 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-4">Rank</th>
                    <th className="py-2.5 px-4">Student</th>
                    <th className="py-2.5 px-4">Stream</th>
                    <th className="py-2.5 px-4">Subject</th>
                    <th className="py-2.5 px-4 text-right">Correct</th>
                    <th className="py-2.5 px-4 text-right">Score</th>
                    <th className="py-2.5 px-4 text-right">Time</th>
                    <th className="py-2.5 px-4 text-right">Recorded</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {items.map((row) => (
                    <tr
                      key={row.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                    >
                      <td className="py-2.5 px-4 font-mono font-bold tabular-nums">
                        #{row.rank}
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {row.student_name}
                        </div>
                        <div className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          {row.student_phone}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">
                        {row.stream || '—'}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">
                        {row.subject}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {row.correct_count}/{row.total_questions}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                        {row.score_percentage.toFixed(1)}%
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {formatDurationSeconds(row.time_spent_seconds)}
                      </td>
                      <td className="py-2.5 px-4 text-right text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {formatDateTime(row.created_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
