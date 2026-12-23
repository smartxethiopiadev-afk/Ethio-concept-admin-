import React, {useCallback, useEffect, useState} from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  BookOpen,
  Clock,
  CreditCard,
  Download,
  RefreshCw,
  Users,
} from 'lucide-react';
import {apiRequest} from '../lib/api';
import {formatEtb, formatRelativeTime, isOverdue12h} from '../lib/format';
import {
  getOfficialGradeUnitCount,
  getSubjectsForGrade,
  normalizeSubjectName,
} from '../lib/curriculum';
import {
  ENTRANCE_EXAM_SAMPLES,
  PRACTICE_QUIZ_SAMPLES,
  downloadQuestionsAsCsv,
  downloadQuestionsAsExcel,
  downloadQuestionsAsJson,
} from '../lib/questionIO';
import type {
  AdminTab,
  DailyTrendPoint,
  DashboardStats,
  HuggingFaceOverview,
  LearningContent,
  PaymentSubmission,
} from '../types/admin';
import {DatabaseSetupNotice} from './DatabaseSetupNotice';

interface OverviewViewProps {
  onNavigate: (tab: AdminTab, preset?: {paymentStatus?: string}) => void;
}

interface StatsResponse {
  configured: boolean;
  demoMode?: boolean;
  missing: string[];
  warnings?: string[];
  stats: DashboardStats | null;
  trends?: DailyTrendPoint[];
  recentPending: PaymentSubmission[];
}

export const OverviewView: React.FC<OverviewViewProps> = ({onNavigate}) => {
  const [data, setData] = useState<StatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [chartMetric, setChartMetric] = useState<'revenue' | 'signups'>('revenue');
  const [contentItems, setContentItems] = useState<LearningContent[]>([]);
  const [hfStats, setHfStats] = useState<HuggingFaceOverview | null>(null);
  const hfTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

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

    apiRequest<{configured: boolean; items: LearningContent[]}>(
      '/api/contents?grade=all&content_type=all'
    )
      .then((res) => {
        if (res.configured && Array.isArray(res.items)) {
          setContentItems(res.items);
        }
      })
      .catch(() => {
        // Gracefully ignore if role lacks contents access
      });

    if (hfTimerRef.current) clearTimeout(hfTimerRef.current);
    hfTimerRef.current = setTimeout(() => {
      hfTimerRef.current = null;
      apiRequest<HuggingFaceOverview>('/api/huggingface/overview')
        .then((res) => {
          if (res && typeof res.totalQuestions === 'number') {
            setHfStats(res);
          }
        })
        .catch(() => {
          // Gracefully ignore if HF overview is unavailable
        });
    }, 700);
  }, []);

  useEffect(() => {
    loadStats();
    return () => {
      if (hfTimerRef.current) {
        clearTimeout(hfTimerRef.current);
        hfTimerRef.current = null;
      }
    };
  }, [loadStats]);

  const trends = data?.trends || [];

  const gradeCoverage = React.useMemo(() => {
    const map = new Map<
      number,
      {
        grade: number;
        subjects: Set<string>;
        qUnits: Set<string>;
        nUnits: Set<string>;
        allUnits: Set<string>;
        totalQuestions: number;
      }
    >();
    for (const g of [9, 10, 11, 12]) {
      map.set(g, {
        grade: g,
        subjects: new Set(getSubjectsForGrade(g)),
        qUnits: new Set(),
        nUnits: new Set(),
        allUnits: new Set(),
        totalQuestions: 0,
      });
    }
    for (const item of contentItems) {
      if (![9, 10, 11, 12].includes(item.grade)) continue;
      const subject = normalizeSubjectName(item.subject) || item.subject?.trim();
      if (!subject) continue;
      const unitNum = Math.max(1, Number(item.unit_number ?? item.unit ?? 1) || 1);
      const uKey = `${subject.toLowerCase()}|${unitNum}`;
      const row = map.get(item.grade)!;
      row.subjects.add(subject);
      row.allUnits.add(uKey);
      if (item.content_type === 'question_json' || item.content_type === 'entrance_json') {
        row.qUnits.add(uKey);
      } else if (item.content_type === 'short_note') {
        row.nUnits.add(uKey);
      }
    }
    if (hfStats?.unitBreakdown) {
      for (const u of hfStats.unitBreakdown) {
        const row = map.get(u.grade);
        if (!row) continue;
        row.totalQuestions += u.totalQuestions || 0;
        const sub = normalizeSubjectName(u.subject) || u.subject;
        if (sub && u.totalQuestions > 0) {
          row.qUnits.add(`${sub.toLowerCase()}|${u.unit_number}`);
        }
      }
    }
    return Array.from(map.values())
      .sort((a, b) => a.grade - b.grade)
      .map((r) => ({
        grade: r.grade,
        subjectCount: r.subjects.size,
        unitCount: getOfficialGradeUnitCount(r.grade) || r.allUnits.size,
        qUnitCount: r.qUnits.size,
        nUnitCount: r.nUnits.size,
        totalQuestions: r.totalQuestions,
      }));
  }, [contentItems, hfStats]);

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
  const warnings = data?.warnings || [];

  return (
    <div className="space-y-6">
      {warnings.length > 0 && (
        <div
          role="alert"
          className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/70 p-4 space-y-1.5"
        >
          <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-amber-900 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>Some Supabase tables reported errors:</span>
          </div>
          <ul className="list-disc pl-6 space-y-0.5 text-xs font-mono text-amber-800 dark:text-amber-300 break-all">
            {warnings.map((w, idx) => (
              <li key={idx}>{w}</li>
            ))}
          </ul>
          {warnings.some((w) => w.includes('42501')) && (
            <p className="pt-1 pl-6 text-xs text-amber-900 dark:text-amber-200">
              Fix: Run <span className="font-mono font-semibold">supabase_fix_permissions.sql</span> once in your Supabase SQL Editor (grants access only to <span className="font-mono">service_role</span>).
            </p>
          )}
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
            Operations Overview
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Enrollment, payment verification queue, live chart trend, and curriculum health
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={() => onNavigate('questions')}
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap"
          >
            <BookOpen className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>Question Bank</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('payments', {paymentStatus: 'pending'})}
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors whitespace-nowrap"
          >
            <span>Verify Receipts</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={loadStats}
            disabled={loading}
            aria-label="Refresh overview"
            className="inline-flex items-center justify-center min-h-[40px] min-w-[40px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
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
        <div className="grid grid-cols-2 lg:grid-cols-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800 overflow-hidden">
          <button
            type="button"
            onClick={() => onNavigate('students')}
            className="text-left p-4 sm:p-5 border-r lg:border-r-0 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
          >
            <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>Total Students</span>
              <Users className="w-4 h-4 text-slate-400" />
            </div>
            <div className="mt-2 font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {stats.totalStudents.toLocaleString()}
            </div>
            <div className="mt-1 text-xs text-emerald-700 dark:text-emerald-400 tabular-nums">
              +{stats.newStudents24h} in last 24h
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('students')}
            className="text-left p-4 sm:p-5 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
          >
            <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>Active Plans</span>
              <Users className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div className="mt-2 font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {stats.activeSubscriptions.toLocaleString()}
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {stats.freeOrExpiredTiers.toLocaleString()} free or expired
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('payments', {paymentStatus: 'pending'})}
            className="text-left p-4 sm:p-5 border-r lg:border-r-0 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
          >
            <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>Pending Receipts</span>
              <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            </div>
            <div className="mt-2 font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {stats.pendingPayments.toLocaleString()}
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {stats.overduePayments12h > 0
                ? `${stats.overduePayments12h} overdue (>12h)`
                : 'Within 12h SLA'}
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('payments', {paymentStatus: 'approved'})}
            className="text-left p-4 sm:p-5 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
          >
            <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>Today&apos;s Revenue</span>
              <CreditCard className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div className="mt-2 font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {formatEtb(stats.todayRevenueEtb)}
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {formatEtb(stats.totalRevenueEtb)} total ({stats.approvedPaymentsTotal})
            </div>
          </button>
        </div>
      )}

      {/* Recharts 7-Day Area Chart + Curriculum Inventory */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                7-Day Trend Chart
              </h3>
            </div>
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setChartMetric('revenue')}
                className={`min-h-[30px] px-2.5 rounded-md text-xs font-semibold transition-colors ${
                  chartMetric === 'revenue'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Revenue (ETB)
              </button>
              <button
                type="button"
                onClick={() => setChartMetric('signups')}
                className={`min-h-[30px] px-2.5 rounded-md text-xs font-semibold transition-colors ${
                  chartMetric === 'signups'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Signups
              </button>
            </div>
          </div>

          <div className="pt-4 h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={trends}
                margin={{top: 8, right: 12, left: -12, bottom: 0}}
              >
                <defs>
                  <linearGradient id="overviewGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop
                      offset="5%"
                      stopColor={chartMetric === 'revenue' ? '#10b981' : '#0ea5e9'}
                      stopOpacity={0.35}
                    />
                    <stop
                      offset="95%"
                      stopColor={chartMetric === 'revenue' ? '#10b981' : '#0ea5e9'}
                      stopOpacity={0}
                    />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke="rgba(148,163,184,0.22)"
                />
                <XAxis
                  dataKey="label"
                  tick={{fontSize: 11, fill: '#64748b'}}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{fontSize: 11, fill: '#64748b'}}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    border: '1px solid #334155',
                    borderRadius: '10px',
                    fontSize: '12px',
                    color: '#f8fafc',
                  }}
                  formatter={(value: unknown) =>
                    chartMetric === 'revenue'
                      ? [formatEtb(Number(value)), 'Revenue']
                      : [Number(value), 'Signups']
                  }
                />
                <Area
                  type="monotone"
                  dataKey={chartMetric === 'revenue' ? 'revenueEtb' : 'signups'}
                  stroke={chartMetric === 'revenue' ? '#10b981' : '#0ea5e9'}
                  strokeWidth={2.5}
                  fill="url(#overviewGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {stats && (
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2 pb-3.5 border-b border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Curriculum Inventory
                  </h3>
                </div>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 mt-2">
                {[
                  {
                    label: 'Total Questions (Live)',
                    val: hfStats
                      ? `${hfStats.totalQuestions.toLocaleString()} (${hfStats.practiceCount}P/${hfStats.examCount}E)`
                      : '—',
                    highlight: true,
                  },
                  {label: 'Short Note PDFs', val: stats.contentCounts.short_note},
                  {label: 'Question Packs', val: stats.contentCounts.question_json},
                  {label: 'Entrance Exams', val: stats.contentCounts.entrance_json},
                  {label: 'Video Lessons', val: stats.contentCounts.video},
                ].map((row) => (
                  <div
                    key={row.label}
                    className="py-2 flex items-center justify-between gap-2 text-sm"
                  >
                    <span className="text-slate-600 dark:text-slate-400">
                      {row.label}
                    </span>
                    <span
                      className={`font-mono font-semibold tabular-nums ${
                        'highlight' in row && row.highlight
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {row.val}
                    </span>
                  </div>
                ))}
              </div>
              <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-2">
                  <Download className="w-3.5 h-3.5" />
                  <span>Sample Question Templates</span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      downloadQuestionsAsJson(
                        [...ENTRANCE_EXAM_SAMPLES, ...PRACTICE_QUIZ_SAMPLES],
                        'ethio-sample-questions.json'
                      )
                    }
                    className="min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200"
                  >
                    JSON
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadQuestionsAsExcel(
                        [...ENTRANCE_EXAM_SAMPLES, ...PRACTICE_QUIZ_SAMPLES],
                        'ethio-sample-questions.xlsx'
                      )
                    }
                    className="min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200"
                  >
                    Excel
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadQuestionsAsCsv(
                        [...ENTRANCE_EXAM_SAMPLES, ...PRACTICE_QUIZ_SAMPLES],
                        'ethio-sample-questions.csv'
                      )
                    }
                    className="min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200"
                  >
                    CSV
                  </button>
                </div>
              </div>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onNavigate('questions')}
                className="min-h-[40px] rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors"
              >
                Question Bank
              </button>
              <button
                type="button"
                onClick={() => onNavigate('contents')}
                className="min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 transition-colors"
              >
                Coverage Map
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Grade-by-Grade Questions vs Short Notes Coverage Strip */}
      {gradeCoverage.length > 0 && (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Questions &amp; Short Notes Coverage by Grade
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Track which Grade, Subject, and Unit have Questions vs Short Note PDFs entered
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('contents')}
              className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline min-h-[34px] px-2"
            >
              Open Unit Map &rarr;
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
            {gradeCoverage.map((row) => {
              const denom = row.unitCount || 1;
              const qPct = Math.round((row.qUnitCount / denom) * 100);
              const nPct = Math.round((row.nUnitCount / denom) * 100);
              return (
                <button
                  key={row.grade}
                  type="button"
                  onClick={() => onNavigate('contents')}
                  className="p-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                      Grade {row.grade}
                    </span>
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                      {row.subjectCount} subj · {row.unitCount} units
                    </span>
                  </div>
                  <div className="space-y-2">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] tabular-nums">
                        <span className="font-medium text-emerald-700 dark:text-emerald-400">
                          Questions{row.totalQuestions > 0 ? ` (${row.totalQuestions.toLocaleString()})` : ''}
                        </span>
                        <span className="font-mono text-slate-600 dark:text-slate-300">
                          {row.qUnitCount}/{row.unitCount} units
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-emerald-500"
                          style={{width: `${qPct}%`}}
                        />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] tabular-nums">
                        <span className="font-medium text-sky-700 dark:text-sky-400">
                          Short Notes
                        </span>
                        <span className="font-mono text-slate-600 dark:text-slate-300">
                          {row.nUnitCount}/{row.unitCount} units
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-sky-500"
                          style={{width: `${nPct}%`}}
                        />
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Pending Queue */}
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
