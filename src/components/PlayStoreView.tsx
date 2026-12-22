import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Download,
  MessageSquare,
  Package,
  RefreshCw,
  Search,
  Send,
  Smartphone,
  Star,
  Store,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {apiRequest} from '../lib/api';
import type {PlayStoreOverview, PlayStoreReview} from '../types/admin';

type PlayTab = 'overview' | 'reviews' | 'releases';

function formatNumber(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return new Intl.NumberFormat('en-US').format(n);
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatShortDate(ymd: string): string {
  const parts = ymd.split('-');
  if (parts.length !== 3) return ymd;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (Number.isNaN(d.getTime())) return ymd;
  return d.toLocaleDateString('en-US', {month: 'short', day: 'numeric'});
}

function statusLabel(status: string | null | undefined): string {
  if (!status) return 'Unknown';
  switch (status.toLowerCase()) {
    case 'completed':
      return 'Live';
    case 'inprogress':
      return 'Rolling out';
    case 'halted':
      return 'Halted';
    case 'draft':
      return 'Draft';
    default:
      return status;
  }
}

function statusTone(status: string | null | undefined): string {
  switch ((status || '').toLowerCase()) {
    case 'completed':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'inprogress':
      return 'text-sky-700 dark:text-sky-400';
    case 'halted':
      return 'text-red-700 dark:text-red-400';
    default:
      return 'text-slate-600 dark:text-slate-400';
  }
}

function StarRow({rating, size = 'sm'}: {rating: number; size?: 'sm' | 'md'}) {
  const cls = size === 'md' ? 'w-4 h-4' : 'w-3.5 h-3.5';
  return (
    <div className="inline-flex items-center gap-0.5" aria-label={`${rating} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          className={`${cls} ${
            n <= rating
              ? 'fill-amber-400 text-amber-400'
              : 'text-slate-300 dark:text-slate-700'
          }`}
        />
      ))}
    </div>
  );
}

export const PlayStoreView: React.FC = () => {
  const [data, setData] = useState<PlayStoreOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<PlayTab>('overview');

  // Review filters & inline reply state
  const [starFilter, setStarFilter] = useState<'all' | '5' | '4' | '3' | '2' | '1'>('all');
  const [replyFilter, setReplyFilter] = useState<'all' | 'unreplied' | 'replied'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [replyingId, setReplyingId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [replyNotice, setReplyNotice] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<PlayStoreOverview>('/api/playstore/overview');
      setData(res);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to load Google Play Store data.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filteredReviews = useMemo<PlayStoreReview[]>(() => {
    const list = data?.reviews || [];
    const q = searchQuery.trim().toLowerCase();
    return list.filter((rev) => {
      if (starFilter !== 'all' && String(rev.starRating) !== starFilter) {
        return false;
      }
      if (replyFilter === 'replied' && !rev.developerReply) return false;
      if (replyFilter === 'unreplied' && rev.developerReply) return false;
      if (q) {
        const hay = `${rev.authorName} ${rev.title || ''} ${rev.text} ${rev.appVersionName || ''} ${rev.device || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data?.reviews, starFilter, replyFilter, searchQuery]);

  const chartData = useMemo(() => {
    const rows = data?.installs || [];
    return rows.map((p) => ({
      ...p,
      label: formatShortDate(p.date),
    }));
  }, [data?.installs]);

  const openReplyBox = (review: PlayStoreReview) => {
    setReplyingId(review.reviewId);
    setReplyDraft(review.developerReply?.text || '');
    setReplyNotice(null);
  };

  const submitReply = async (reviewId: string) => {
    const trimmed = replyDraft.trim();
    if (!trimmed) return;
    setSendingReply(true);
    setReplyNotice(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        replyText: string;
        lastModified: string;
      }>(`/api/playstore/reviews/${encodeURIComponent(reviewId)}/reply`, {
        method: 'POST',
        body: JSON.stringify({replyText: trimmed}),
      });
      setData((prev) => {
        if (!prev || !prev.reviews) return prev;
        const updated = prev.reviews.map((r) =>
          r.reviewId === reviewId
            ? {
                ...r,
                developerReply: {
                  text: res.replyText,
                  lastModified: res.lastModified,
                },
              }
            : r
        );
        const repliedCount = updated.filter((r) => Boolean(r.developerReply)).length;
        return {
          ...prev,
          reviews: updated,
          summary: prev.summary
            ? {
                ...prev.summary,
                repliedCount,
                unrepliedCount: updated.length - repliedCount,
              }
            : prev.summary,
        };
      });
      setReplyingId(null);
      setReplyDraft('');
      setReplyNotice({type: 'ok', text: 'Reply published to Google Play Store.'});
    } catch (err) {
      setReplyNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to publish reply.',
      });
    } finally {
      setSendingReply(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-56 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-24 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse"
            />
          ))}
        </div>
        <div className="h-64 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 max-w-2xl space-y-3">
        <div className="flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
              Unable to reach Google Play Store
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
              {error}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => loadData(true)}
          className="inline-flex items-center gap-2 min-h-[38px] px-4 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Try Again</span>
        </button>
      </div>
    );
  }

  if (!data?.configured) {
    const checklist = [
      {
        env: 'GOOGLE_PLAY_PACKAGE_NAME',
        ready: Boolean(data?.packageName),
        desc: 'Your Android app package ID (for example: com.ethioconcept.app).',
      },
      {
        env: 'GOOGLE_PLAY_SERVICE_ACCOUNT_JSON',
        ready: Boolean(data?.hasServiceAccount),
        desc: 'Google Cloud Service Account JSON key (raw JSON or base64) stored strictly as a server environment variable.',
      },
      {
        env: 'GOOGLE_PLAY_GCS_BUCKET',
        ready: Boolean(data?.hasGcsBucket),
        desc: 'Optional Play Console Cloud Storage bucket (pubsite_prod_rev_...) to plot official daily installs and uninstalls.',
      },
    ];

    return (
      <div className="space-y-5 max-w-3xl">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
              Google Play Store
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              Connect Google Play Console to view live installs, ratings, reviews, and release tracks
            </p>
          </div>
          <button
            type="button"
            onClick={() => loadData(true)}
            disabled={refreshing}
            className="inline-flex items-center justify-center gap-2 min-h-[38px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 self-start sm:self-auto"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Check Connection</span>
          </button>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-emerald-600/10 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <Store className="w-5 h-5" />
            </div>
            <div className="space-y-1 min-w-0">
              <h3 className="font-display text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
                Server Environment Setup Required
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                No sample or placeholder metrics are shown here. Add the variables below in your server environment (Vercel / hosting dashboard) and redeploy to stream real Google Play Console data securely.
              </p>
            </div>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {checklist.map((item) => (
              <div
                key={item.env}
                className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 break-all">
                    {item.env}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                    {item.desc}
                  </div>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 text-xs font-medium shrink-0 ${
                    item.ready
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {item.ready ? (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Detected</span>
                    </>
                  ) : (
                    <>
                      <Clock className="w-4 h-4" />
                      <span>Missing</span>
                    </>
                  )}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Google Play Console Checklist
          </h3>
          <ol className="list-decimal list-inside space-y-2 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            <li>
              In Google Cloud Console, enable <span className="font-medium text-slate-900 dark:text-slate-200">Google Play Android Developer API</span> and create a Service Account with a JSON key.
            </li>
            <li>
              In Google Play Console → <span className="font-medium text-slate-900 dark:text-slate-200">Users and permissions</span>, invite the Service Account email with <span className="font-medium text-slate-900 dark:text-slate-200">View app information</span> and <span className="font-medium text-slate-900 dark:text-slate-200">Reply to reviews</span> permissions.
            </li>
            <li>
              For downloads &amp; active installs charts, copy your <span className="font-mono text-[11px] text-slate-800 dark:text-slate-200">pubsite_prod_rev_...</span> bucket URI from Play Console → <span className="font-medium text-slate-900 dark:text-slate-200">Download reports</span> into <span className="font-mono text-[11px]">GOOGLE_PLAY_GCS_BUCKET</span> and grant the service account <span className="font-medium text-slate-900 dark:text-slate-200">View financial data / Download reports</span>.
            </li>
          </ol>
        </div>
      </div>
    );
  }

  const summary = data.summary;
  const reviews = data.reviews || [];
  const tracks = data.tracks || [];
  const totalDist = Math.max(1, summary?.totalReviews || 0);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 truncate">
              {data.listing?.title || 'Google Play Store'}
            </h2>
            {data.packageName && (
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                {data.packageName}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Live data synced {formatDate(data.checkedAt)}
            {summary?.reportMonth ? ` · Install CSV ${summary.reportMonth}` : ''}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {data.storeUrl && (
            <a
              href={data.storeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <span>Open Listing</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </a>
          )}
          <button
            type="button"
            onClick={() => loadData(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-60 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* API Error or Warnings */}
      {data.error && (
        <div className="rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 p-4 flex items-start gap-2.5 text-xs text-red-800 dark:text-red-300">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{data.error}</span>
        </div>
      )}
      {data.warnings && data.warnings.length > 0 && (
        <div className="rounded-xl bg-amber-50 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-900/60 p-3.5 space-y-1 text-xs text-amber-900 dark:text-amber-300">
          {data.warnings.map((w, idx) => (
            <div key={idx} className="flex items-start gap-2">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      {/* Flat Hairline KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Total Installs</span>
            <Download className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {formatNumber(summary?.totalUserInstalls)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {summary?.last30dUserInstalls !== null && summary?.last30dUserInstalls !== undefined
              ? `+${formatNumber(summary.last30dUserInstalls)} in last 30d`
              : data.hasGcsBucket
              ? 'Waiting for monthly CSV export'
              : 'Link GOOGLE_PLAY_GCS_BUCKET'}
          </div>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Active Devices</span>
            <Smartphone className="w-4 h-4 text-sky-600 dark:text-sky-400" />
          </div>
          <div className="font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {formatNumber(summary?.activeDeviceInstalls)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {summary?.last30dUninstalls !== null && summary?.last30dUninstalls !== undefined
              ? `${formatNumber(summary.last30dUninstalls)} uninstalls (30d)`
              : 'From Play Console stats CSV'}
          </div>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Average Rating</span>
            <Star className="w-4 h-4 fill-amber-400 text-amber-400" />
          </div>
          <div className="font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {summary?.averageRating !== null && summary?.averageRating !== undefined
              ? summary.averageRating.toFixed(2)
              : '—'}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {formatNumber(summary?.totalReviews || 0)} recent reviews ·{' '}
            {formatNumber(summary?.unrepliedCount || 0)} unreplied
          </div>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Production Release</span>
            <Package className="w-4 h-4 text-slate-500 dark:text-slate-400" />
          </div>
          <div className="font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100 truncate">
            {summary?.latestProductionVersion || '—'}
          </div>
          <div className={`text-[11px] font-medium ${statusTone(summary?.latestProductionStatus)}`}>
            {statusLabel(summary?.latestProductionStatus)}
            {typeof summary?.latestProductionRollout === 'number'
              ? ` · ${Math.round(summary.latestProductionRollout * 100)}% rollout`
              : ''}
          </div>
        </div>
      </div>

      {/* Underline Sub-Navigation */}
      <div className="border-b border-slate-200 dark:border-slate-800 flex items-center gap-6 overflow-x-auto no-scrollbar">
        {[
          {id: 'overview' as const, label: 'Overview & Downloads'},
          {
            id: 'reviews' as const,
            label: `Reviews (${reviews.length})`,
          },
          {
            id: 'releases' as const,
            label: `Releases & Tracks (${tracks.length})`,
          },
        ].map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`pb-3 text-xs sm:text-sm font-semibold whitespace-nowrap border-b-2 transition-colors ${
                active
                  ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Overview & Downloads */}
      {activeTab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                  Daily User Installs vs. Uninstalls
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Official Google Play Console daily report
                </p>
              </div>
              {summary?.last30dUserInstalls !== null &&
                summary?.last30dUserInstalls !== undefined &&
                summary?.last30dUninstalls !== null &&
                summary?.last30dUninstalls !== undefined && (
                  <div className="inline-flex items-center gap-1 text-xs font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {summary.last30dUserInstalls >= summary.last30dUninstalls ? (
                      <TrendingUp className="w-3.5 h-3.5" />
                    ) : (
                      <TrendingDown className="w-3.5 h-3.5 text-red-600" />
                    )}
                    <span
                      className={
                        summary.last30dUserInstalls >= summary.last30dUninstalls
                          ? ''
                          : 'text-red-600 dark:text-red-400'
                      }
                    >
                      Net {summary.last30dUserInstalls - summary.last30dUninstalls >= 0 ? '+' : ''}
                      {formatNumber(summary.last30dUserInstalls - summary.last30dUninstalls)}
                    </span>
                  </div>
                )}
            </div>

            {chartData.length > 0 ? (
              <div className="h-[260px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData} margin={{top: 8, right: 8, left: -16, bottom: 0}}>
                    <defs>
                      <linearGradient id="playInstallsFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#059669" stopOpacity={0.28} />
                        <stop offset="95%" stopColor="#059669" stopOpacity={0.02} />
                      </linearGradient>
                      <linearGradient id="playUninstallsFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#ef4444" stopOpacity={0.2} />
                        <stop offset="95%" stopColor="#ef4444" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.22)" />
                    <XAxis
                      dataKey="label"
                      tick={{fontSize: 11, fill: '#64748b'}}
                      tickLine={false}
                      axisLine={false}
                    />
                    <YAxis
                      tick={{fontSize: 11, fill: '#64748b'}}
                      tickLine={false}
                      axisLine={false}
                      allowDecimals={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'rgba(15,23,42,0.95)',
                        border: 'none',
                        borderRadius: '10px',
                        color: '#f8fafc',
                        fontSize: '12px',
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="dailyUserInstalls"
                      name="User Installs"
                      stroke="#059669"
                      strokeWidth={2}
                      fill="url(#playInstallsFill)"
                    />
                    <Area
                      type="monotone"
                      dataKey="dailyUserUninstalls"
                      name="Uninstalls"
                      stroke="#ef4444"
                      strokeWidth={1.75}
                      fill="url(#playUninstallsFill)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="h-[220px] flex flex-col items-center justify-center text-center px-6 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                <Download className="w-6 h-6 text-slate-400 mb-2" />
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  No install report CSV loaded yet
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 max-w-sm">
                  Set <span className="font-mono">GOOGLE_PLAY_GCS_BUCKET</span> to your Play Console Cloud Storage bucket to display daily downloads, active devices, and uninstall trends.
                </p>
              </div>
            )}
          </div>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4">
            <div>
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                Rating Breakdown
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Based on {formatNumber(summary?.totalReviews || 0)} recent Play Store reviews
              </p>
            </div>

            <div className="space-y-2.5">
              {['5', '4', '3', '2', '1'].map((star) => {
                const count = summary?.starDistribution?.[star] || 0;
                const pct = Math.round((count / totalDist) * 100);
                return (
                  <button
                    key={star}
                    type="button"
                    onClick={() => {
                      setStarFilter(star as '5' | '4' | '3' | '2' | '1');
                      setActiveTab('reviews');
                    }}
                    className="w-full flex items-center gap-2.5 text-xs hover:opacity-80 transition-opacity"
                  >
                    <span className="w-6 font-medium tabular-nums text-slate-700 dark:text-slate-300 text-left">
                      {star}★
                    </span>
                    <div className="flex-1 h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-amber-400"
                        style={{width: `${summary?.totalReviews ? pct : 0}%`}}
                      />
                    </div>
                    <span className="w-10 text-right tabular-nums text-slate-500 dark:text-slate-400">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            {data.listing && (
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Store Listing ({data.listing.language})
                </div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {data.listing.title}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  {data.listing.shortDescription || 'No short description set.'}
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 2: Reviews & Developer Replies */}
      {activeTab === 'reviews' && (
        <div className="space-y-4">
          {replyNotice && (
            <div
              className={`rounded-xl border px-4 py-2.5 text-xs flex items-center gap-2 ${
                replyNotice.type === 'ok'
                  ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/60 text-emerald-800 dark:text-emerald-300'
                  : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900/60 text-red-800 dark:text-red-300'
              }`}
            >
              {replyNotice.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{replyNotice.text}</span>
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search reviews by author, message, version, or device..."
                className="w-full min-h-[40px] pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600/40"
              />
            </div>

            <div className="flex items-center gap-2">
              <select
                value={starFilter}
                onChange={(e) =>
                  setStarFilter(e.target.value as 'all' | '5' | '4' | '3' | '2' | '1')
                }
                aria-label="Filter by star rating"
                className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                <option value="all">All Stars</option>
                <option value="5">5 Stars</option>
                <option value="4">4 Stars</option>
                <option value="3">3 Stars</option>
                <option value="2">2 Stars</option>
                <option value="1">1 Star</option>
              </select>
              <select
                value={replyFilter}
                onChange={(e) =>
                  setReplyFilter(e.target.value as 'all' | 'unreplied' | 'replied')
                }
                aria-label="Filter by reply status"
                className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                <option value="all">All Replies</option>
                <option value="unreplied">Needs Reply</option>
                <option value="replied">Replied</option>
              </select>
            </div>
          </div>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800">
            {filteredReviews.length === 0 ? (
              <div className="p-8 text-center space-y-1">
                <MessageSquare className="w-6 h-6 text-slate-400 mx-auto mb-1" />
                <div className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  No matching reviews
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {reviews.length === 0
                    ? 'Google Play has not returned any recent reviews yet.'
                    : 'Adjust your search or filters to view more reviews.'}
                </div>
              </div>
            ) : (
              filteredReviews.map((review) => {
                const isEditing = replyingId === review.reviewId;
                return (
                  <div key={review.reviewId} className="p-4 sm:p-5 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <StarRow rating={review.starRating} />
                        <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {review.authorName}
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formatDate(review.lastModified)}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-2 flex-wrap">
                        {review.appVersionName && (
                          <span className="font-mono">v{review.appVersionName}</span>
                        )}
                        {review.device && <span>{review.device}</span>}
                        {review.androidOsVersion && (
                          <span>Android SDK {review.androidOsVersion}</span>
                        )}
                      </div>
                    </div>

                    <div className="space-y-1">
                      {review.title && (
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {review.title}
                        </div>
                      )}
                      <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                        {review.text || 'Rating submitted without comment.'}
                      </p>
                    </div>

                    {review.developerReply && !isEditing && (
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                            Developer Reply
                          </span>
                          <span>{formatDate(review.developerReply.lastModified)}</span>
                        </div>
                        <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                          {review.developerReply.text}
                        </p>
                      </div>
                    )}

                    {isEditing ? (
                      <div className="space-y-2 pt-1">
                        <textarea
                          rows={3}
                          maxLength={350}
                          value={replyDraft}
                          onChange={(e) => setReplyDraft(e.target.value)}
                          placeholder="Write your public Google Play Store reply (max 350 characters)..."
                          className="w-full p-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600/40"
                        />
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                            {replyDraft.length}/350
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setReplyingId(null);
                                setReplyDraft('');
                              }}
                              className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={sendingReply || !replyDraft.trim()}
                              onClick={() => submitReply(review.reviewId)}
                              className="inline-flex items-center gap-1.5 min-h-[34px] px-3.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50"
                            >
                              <Send className="w-3.5 h-3.5" />
                              <span>{sendingReply ? 'Publishing...' : 'Publish Reply'}</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div>
                        <button
                          type="button"
                          onClick={() => openReplyBox(review)}
                          className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                        >
                          {review.developerReply ? 'Edit reply' : 'Reply on Google Play'}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Tab 3: Releases & Tracks */}
      {activeTab === 'releases' && (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800">
          {tracks.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No release tracks returned from Google Play Console.
            </div>
          ) : (
            tracks.map((track) => (
              <div key={track.track} className="p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-bold capitalize text-slate-900 dark:text-slate-100">
                    {track.track}
                  </h3>
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                    {track.releases.length} release{track.releases.length === 1 ? '' : 's'}
                  </span>
                </div>

                {track.releases.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No active releases on this track.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {track.releases.map((rel, idx) => (
                      <div
                        key={`${track.track}-${idx}`}
                        className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 p-3.5 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2">
                            <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                              {rel.name}
                            </span>
                            {rel.versionCodes.length > 0 && (
                              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                code {rel.versionCodes.join(', ')}
                              </span>
                            )}
                          </div>
                          <span className={`text-xs font-semibold ${statusTone(rel.status)}`}>
                            {statusLabel(rel.status)}
                            {typeof rel.userFraction === 'number'
                              ? ` · ${Math.round(rel.userFraction * 100)}%`
                              : ''}
                          </span>
                        </div>
                        {rel.releaseNotes.length > 0 && (
                          <p className="text-xs text-slate-600 dark:text-slate-400 whitespace-pre-wrap leading-relaxed">
                            {rel.releaseNotes[0].text}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
