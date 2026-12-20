import React, {useCallback, useEffect, useState} from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {RefreshCw} from 'lucide-react';
import {apiRequest} from '../lib/api';
import {formatEtb} from '../lib/format';
import type {AdminTab, AnalyticsData} from '../types/admin';
import {DatabaseSetupNotice} from './DatabaseSetupNotice';

interface AnalyticsViewProps {
  onNavigate: (tab: AdminTab) => void;
}

interface AnalyticsResponse {
  configured: boolean;
  missing?: string[];
  warnings?: string[];
  analytics: AnalyticsData | null;
}

const METHOD_COLORS = ['#10b981', '#0ea5e9', '#6366f1', '#f59e0b', '#64748b'];

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({onNavigate}) => {
  const [rangeDays, setRangeDays] = useState<7 | 14 | 30>(14);
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<AnalyticsResponse>(
        `/api/analytics?days=${rangeDays}`
      );
      setData(res);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load analytics.'
      );
    } finally {
      setLoading(false);
    }
  }, [rangeDays]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-24 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse"
            />
          ))}
        </div>
        <div className="h-72 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900 p-6">
        <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
        <button
          type="button"
          onClick={loadAnalytics}
          className="mt-3 inline-flex items-center gap-2 min-h-[44px] px-4 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-medium"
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
        missing={data.missing || []}
        onRetry={loadAnalytics}
        onNavigate={onNavigate}
      />
    );
  }

  const analytics = data?.analytics;
  if (!analytics) return null;
  const warnings = data?.warnings || [];

  return (
    <div className="space-y-6">
      {warnings.length > 0 && (
        <div
          role="alert"
          className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/70 p-4 space-y-1"
        >
          <div className="text-xs sm:text-sm font-semibold text-amber-900 dark:text-amber-200">
            Some Supabase tables reported errors:
          </div>
          <ul className="list-disc pl-5 space-y-0.5 text-xs font-mono text-amber-800 dark:text-amber-300 break-all">
            {warnings.map((w, idx) => (
              <li key={idx}>{w}</li>
            ))}
          </ul>
          {warnings.some((w) => w.includes('42501')) && (
            <p className="pt-1 text-xs text-amber-900 dark:text-amber-200">
              Fix: Run <span className="font-mono font-semibold">supabase_fix_permissions.sql</span> once in your Supabase SQL Editor (grants access only to <span className="font-mono">service_role</span>).
            </p>
          )}
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
            Analytics & Performance Charts
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Revenue trajectory, payment channel share, grade distribution, and exam averages
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80">
            {([7, 14, 30] as const).map((days) => (
              <button
                key={days}
                type="button"
                onClick={() => setRangeDays(days)}
                className={`min-h-[36px] px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  rangeDays === days
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {days}D
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={loadAnalytics}
            disabled={loading}
            aria-label="Refresh analytics"
            className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Key Ratios */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Receipt Approval Rate
          </div>
          <div className="mt-2 font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {analytics.kpis.approvalRate}%
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {analytics.kpis.totalPayments} total submissions
          </div>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Active Paid Rate
          </div>
          <div className="mt-2 font-display text-2xl sm:text-3xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
            {analytics.kpis.activeSubRate}%
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            of {analytics.kpis.totalStudents} students
          </div>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Avg. Order Value
          </div>
          <div className="mt-2 font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {formatEtb(analytics.kpis.avgOrderEtb)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {formatEtb(analytics.kpis.totalRevenueEtb)} verified
          </div>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Avg. Exam Score
          </div>
          <div className="mt-2 font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {analytics.kpis.avgExamScore.toFixed(1)}%
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Grade 12 mock attempts
          </div>
        </div>
      </div>

      {/* Primary Area Chart: Revenue Over Time */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Revenue Trend ({rangeDays} Days)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Daily verified payment totals in ETB
            </p>
          </div>
        </div>
        <div className="h-64 sm:h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={analytics.timeline}
              margin={{top: 8, right: 12, left: -8, bottom: 0}}
            >
              <defs>
                <linearGradient id="revFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                  <stop offset="95%" stopColor="#10b981" stopOpacity={0.0} />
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
                formatter={(value: unknown) => [formatEtb(Number(value)), 'Revenue']}
              />
              <Area
                type="monotone"
                dataKey="revenueEtb"
                stroke="#10b981"
                strokeWidth={2.5}
                fillOpacity={1}
                fill="url(#revFill)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Row 2: Payment Methods Donut + Payment Status Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Payment Channel Share
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
            Volume across Telebirr, CBE Birr, and banks
          </p>
          {analytics.paymentMethods.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-sm text-slate-500">
              No payment data recorded yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 items-center gap-4">
              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={analytics.paymentMethods}
                      dataKey="count"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={48}
                      outerRadius={76}
                      paddingAngle={3}
                    >
                      {analytics.paymentMethods.map((entry, idx) => (
                        <Cell
                          key={entry.name}
                          fill={METHOD_COLORS[idx % METHOD_COLORS.length]}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        border: '1px solid #334155',
                        borderRadius: '10px',
                        fontSize: '12px',
                        color: '#f8fafc',
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="space-y-2.5 text-xs">
                {analytics.paymentMethods.map((m, idx) => (
                  <div
                    key={m.name}
                    className="flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{
                          backgroundColor:
                            METHOD_COLORS[idx % METHOD_COLORS.length],
                        }}
                      />
                      <span className="truncate font-medium text-slate-700 dark:text-slate-300">
                        {m.name}
                      </span>
                    </div>
                    <div className="font-mono text-slate-900 dark:text-slate-100 tabular-nums shrink-0">
                      {m.count} ({formatEtb(m.amountEtb)})
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Verification Status Distribution
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
            Approved, pending, and rejected submissions
          </p>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={analytics.paymentStatuses}
                margin={{top: 8, right: 12, left: -16, bottom: 0}}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke="rgba(148,163,184,0.22)"
                />
                <XAxis
                  dataKey="name"
                  tick={{fontSize: 12, fill: '#64748b'}}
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
                />
                <Bar dataKey="count" radius={[6, 6, 0, 0]} maxBarSize={56}>
                  {analytics.paymentStatuses.map((s) => (
                    <Cell key={s.name} fill={s.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Row 3: Students by Grade & Stream + Daily Signups */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Students by Grade & Stream
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
            Enrollment split across Grades 9–12
          </p>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={analytics.studentsByGrade}
                margin={{top: 8, right: 12, left: -16, bottom: 0}}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke="rgba(148,163,184,0.22)"
                />
                <XAxis
                  dataKey="grade"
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
                />
                <Legend wrapperStyle={{fontSize: '12px'}} />
                <Bar dataKey="Natural" stackId="a" fill="#10b981" radius={[0, 0, 0, 0]} />
                <Bar dataKey="Social" stackId="a" fill="#0ea5e9" radius={[0, 0, 0, 0]} />
                <Bar dataKey="Common" stackId="a" fill="#64748b" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Daily Student Signups ({rangeDays} Days)
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
            New account registrations over time
          </p>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={analytics.timeline}
                margin={{top: 8, right: 12, left: -16, bottom: 0}}
              >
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
                />
                <Bar
                  dataKey="signups"
                  name="New Students"
                  fill="#0ea5e9"
                  radius={[5, 5, 0, 0]}
                  maxBarSize={36}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Row 4: Content Inventory + Exam Scores by Subject */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Curriculum Assets (Active vs Hidden)
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
            Content availability by resource category
          </p>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={analytics.contentBreakdown}
                margin={{top: 8, right: 12, left: -16, bottom: 0}}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke="rgba(148,163,184,0.22)"
                />
                <XAxis
                  dataKey="name"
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
                />
                <Legend wrapperStyle={{fontSize: '12px'}} />
                <Bar dataKey="active" name="Active" fill="#10b981" radius={[4, 4, 0, 0]} />
                <Bar dataKey="inactive" name="Hidden" fill="#94a3b8" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Average Exam Score by Subject (%)
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
            Grade 12 national exam practice performance
          </p>
          {analytics.examBySubject.length === 0 ? (
            <div className="h-60 flex items-center justify-center text-sm text-slate-500">
              No exam scores recorded yet.
            </div>
          ) : (
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={analytics.examBySubject}
                  layout="vertical"
                  margin={{top: 4, right: 18, left: 16, bottom: 0}}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    horizontal={false}
                    stroke="rgba(148,163,184,0.22)"
                  />
                  <XAxis
                    type="number"
                    domain={[0, 100]}
                    tick={{fontSize: 11, fill: '#64748b'}}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="subject"
                    width={82}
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
                    formatter={(val: unknown) => [`${Number(val).toFixed(1)}%`, 'Avg Score']}
                  />
                  <Bar
                    dataKey="avgScore"
                    fill="#6366f1"
                    radius={[0, 5, 5, 0]}
                    maxBarSize={22}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
