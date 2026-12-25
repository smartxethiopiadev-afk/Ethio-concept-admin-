import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {
  AlertTriangle,
  Award,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  FileText,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Video,
  Wrench,
  X,
} from 'lucide-react';
import type {
  ContentAuditResponse,
  ContentCompatibilityIssue,
  DuplicateContentGroup,
} from '../types/admin';
import {apiRequest} from '../lib/api';

interface DuplicatesAuditPanelProps {
  onDataChanged?: () => void;
  onSummaryChange?: (summary: {
    duplicateGroupCount: number;
    issueCount: number;
  }) => void;
}

type AuditTypeFilter = 'all' | 'short_note' | 'question_json' | 'entrance_json' | 'video';

const TYPE_META: Record<
  string,
  {label: string; badgeClass: string; Icon: React.ComponentType<{className?: string}>}
> = {
  short_note: {
    label: 'Short Note',
    badgeClass:
      'bg-violet-50 text-violet-800 border-violet-200 dark:bg-violet-950/50 dark:text-violet-300 dark:border-violet-800/60',
    Icon: FileText,
  },
  question_json: {
    label: 'Practice Q',
    badgeClass:
      'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60',
    Icon: BookOpen,
  },
  entrance_json: {
    label: 'Entrance Exam',
    badgeClass:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60',
    Icon: Award,
  },
  video: {
    label: 'Video',
    badgeClass:
      'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800/60',
    Icon: Video,
  },
};

const shortUrl = (url: string): string => {
  const clean = url.trim();
  if (!clean) return 'No URL';
  try {
    const u = new URL(clean);
    const parts = u.pathname.split('/').filter(Boolean);
    const tail = parts[parts.length - 1] || u.pathname;
    const text = `${u.hostname.replace(/^www\./, '')}/…/${decodeURIComponent(tail)}`;
    return text.length > 54 ? `${text.slice(0, 51)}…` : text;
  } catch {
    return clean.length > 54 ? `${clean.slice(0, 51)}…` : clean;
  }
};

const formatDateShort = (iso: string): string => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: '2-digit'});
};

export const DuplicatesAuditPanel: React.FC<DuplicatesAuditPanelProps> = ({
  onDataChanged,
  onSummaryChange,
}) => {
  const [data, setData] = useState<ContentAuditResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [typeFilter, setTypeFilter] = useState<AuditTypeFilter>('all');
  const [search, setSearch] = useState('');
  const [keepMap, setKeepMap] = useState<Record<string, string>>({});

  const [busyGroupKey, setBusyGroupKey] = useState<string | null>(null);
  const [busyRowId, setBusyRowId] = useState<string | null>(null);
  const [busyIssueId, setBusyIssueId] = useState<string | null>(null);
  const [fixingAllIssues, setFixingAllIssues] = useState(false);

  const [confirmCleanAllOpen, setConfirmCleanAllOpen] = useState(false);
  const [cleaningAll, setCleaningAll] = useState(false);

  const loadAudit = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<ContentAuditResponse>('/api/content-audit/duplicates');
      setData(res);
      setKeepMap((prev) => {
        const next: Record<string, string> = {};
        for (const g of res.duplicateGroups) {
          const validKeep =
            prev[g.key] && g.items.some((it) => it.id === prev[g.key])
              ? prev[g.key]
              : g.recommendedKeepId;
          next[g.key] = validKeep;
        }
        return next;
      });
      onSummaryChange?.({
        duplicateGroupCount: res.summary.duplicateGroupCount,
        issueCount: res.summary.issueCount,
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to scan database for duplicates.'
      );
    } finally {
      setLoading(false);
    }
  }, [onSummaryChange]);

  useEffect(() => {
    loadAudit();
  }, [loadAudit]);

  const filteredGroups = useMemo(() => {
    const groups = data?.duplicateGroups || [];
    const q = search.trim().toLowerCase();
    return groups.filter((g) => {
      if (typeFilter !== 'all' && g.content_type !== typeFilter) return false;
      if (!q) return true;
      const itemsText = g.items.map((it) => `${it.title} ${it.url}`).join(' ');
      return `grade ${g.grade} g${g.grade} ${g.subject} unit ${g.unit_number} u${g.unit_number} ${g.stream} ${itemsText}`
        .toLowerCase()
        .includes(q);
    });
  }, [data, typeFilter, search]);

  const totalExtrasInFiltered = useMemo(
    () => filteredGroups.reduce((sum, g) => sum + Math.max(0, g.items.length - 1), 0),
    [filteredGroups]
  );

  const handleCleanGroup = async (group: DuplicateContentGroup) => {
    const keepId = keepMap[group.key] || group.recommendedKeepId;
    const idsToDelete = group.items.filter((it) => it.id !== keepId).map((it) => it.id);
    if (idsToDelete.length === 0) return;

    setBusyGroupKey(group.key);
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/api/content-audit/fix', {
        method: 'POST',
        body: JSON.stringify({action: 'delete_ids', ids: idsToDelete}),
      });
      setNotice(
        `Cleaned ${group.subject} G${group.grade}${
          group.content_type === 'entrance_json' ? ` (${group.stream})` : ` U${group.unit_number}`
        }: deleted ${idsToDelete.length} duplicate(s).`
      );
      onDataChanged?.();
      await loadAudit();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clean duplicate group.');
    } finally {
      setBusyGroupKey(null);
    }
  };

  const handleDeleteSingleItem = async (id: string, title: string) => {
    setBusyRowId(id);
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/api/content-audit/fix', {
        method: 'POST',
        body: JSON.stringify({action: 'delete_ids', ids: [id]}),
      });
      setNotice(`Deleted "${title}".`);
      onDataChanged?.();
      await loadAudit();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete item.');
    } finally {
      setBusyRowId(null);
    }
  };

  const handleSwitchType = async (
    id: string,
    nextType: 'question_json' | 'entrance_json'
  ) => {
    setBusyRowId(id);
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/api/content-audit/fix', {
        method: 'POST',
        body: JSON.stringify({
          action: 'fix_issues',
          fixes: [{id, patch: {content_type: nextType}}],
        }),
      });
      setNotice(
        `Updated content_type to ${
          nextType === 'entrance_json' ? 'Entrance Exam' : 'Practice (question_json)'
        }.`
      );
      onDataChanged?.();
      await loadAudit();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to switch content type.');
    } finally {
      setBusyRowId(null);
    }
  };

  const handleCleanAllFiltered = async () => {
    const idsToDelete: string[] = [];
    for (const g of filteredGroups) {
      const keepId = keepMap[g.key] || g.recommendedKeepId;
      for (const it of g.items) {
        if (it.id !== keepId) idsToDelete.push(it.id);
      }
    }
    if (idsToDelete.length === 0) return;

    setCleaningAll(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ok: boolean; deletedCount: number}>(
        '/api/content-audit/fix',
        {
          method: 'POST',
          body: JSON.stringify({action: 'delete_ids', ids: idsToDelete}),
        }
      );
      setConfirmCleanAllOpen(false);
      setNotice(
        `Removed ${res.deletedCount || idsToDelete.length} duplicate link(s) from Supabase.`
      );
      onDataChanged?.();
      await loadAudit();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clean all duplicates.');
    } finally {
      setCleaningAll(false);
    }
  };

  const handleFixIssue = async (issue: ContentCompatibilityIssue) => {
    setBusyIssueId(issue.id);
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/api/content-audit/fix', {
        method: 'POST',
        body: JSON.stringify({
          action: 'fix_issues',
          fixes: [{id: issue.item.id, patch: issue.patch}],
        }),
      });
      setNotice(`Fixed: ${issue.item.title} (${issue.fixLabel}).`);
      onDataChanged?.();
      await loadAudit();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply fix.');
    } finally {
      setBusyIssueId(null);
    }
  };

  const handleFixAllIssues = async () => {
    const allIssues = data?.issues || [];
    if (allIssues.length === 0) return;

    setFixingAllIssues(true);
    setError(null);
    setNotice(null);
    try {
      // Merge multiple patches for the same row ID into one clean update
      const mergedMap = new Map<string, Record<string, unknown>>();
      for (const issue of allIssues) {
        const prev = mergedMap.get(issue.item.id) || {};
        mergedMap.set(issue.item.id, {...prev, ...issue.patch});
      }
      const fixes = Array.from(mergedMap.entries()).map(([id, patch]) => ({id, patch}));

      const res = await apiRequest<{ok: boolean; fixedCount: number}>(
        '/api/content-audit/fix',
        {
          method: 'POST',
          body: JSON.stringify({action: 'fix_issues', fixes}),
        }
      );
      setNotice(
        `Applied mobile app compatibility fixes to ${res.fixedCount || fixes.length} record(s).`
      );
      onDataChanged?.();
      await loadAudit();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fix compatibility issues.');
    } finally {
      setFixingAllIssues(false);
    }
  };

  const summary = data?.summary;

  return (
    <div className="space-y-5">
      {/* Header row */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
            Database Duplicate Checker &amp; Mobile App Compatibility
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Finds units with 2+ links (Short Notes, Practice Questions, Entrance Exams) and fixes issues preventing mobile app loading.
          </p>
        </div>
        <button
          type="button"
          onClick={loadAudit}
          disabled={loading}
          className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Rescan Database</span>
        </button>
      </div>

      {/* Notices */}
      {notice && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 px-3.5 py-2.5 text-xs sm:text-sm text-emerald-800 dark:text-emerald-200">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span className="flex-1">{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 px-3.5 py-2.5 text-xs sm:text-sm text-rose-800 dark:text-rose-200">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span className="flex-1">{error}</span>
          <button type="button" onClick={() => setError(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {loading && !data ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center">
          <Loader2 className="w-6 h-6 animate-spin text-emerald-600 mx-auto" />
          <p className="mt-2 text-xs sm:text-sm text-slate-500">
            Scanning Supabase learning_contents for duplicates &amp; mobile issues...
          </p>
        </div>
      ) : (
        <>
          {/* KPI Summary Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <button
              type="button"
              onClick={() => setTypeFilter('short_note')}
              className="text-left rounded-xl border border-violet-200/80 dark:border-violet-900/60 bg-violet-50/50 dark:bg-violet-950/20 p-3.5 cursor-pointer hover:border-violet-400 transition-colors"
            >
              <div className="flex items-center justify-between text-violet-700 dark:text-violet-300 text-xs font-medium">
                <span>Short Note Dups</span>
                <FileText className="w-4 h-4" />
              </div>
              <div className="mt-1 text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {summary?.shortNoteDuplicateGroups ?? 0}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                units with 2+ PDFs
              </div>
            </button>

            <button
              type="button"
              onClick={() => setTypeFilter('question_json')}
              className="text-left rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 p-3.5 cursor-pointer hover:border-emerald-400 transition-colors"
            >
              <div className="flex items-center justify-between text-emerald-700 dark:text-emerald-300 text-xs font-medium">
                <span>Question Dups</span>
                <BookOpen className="w-4 h-4" />
              </div>
              <div className="mt-1 text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {summary?.questionDuplicateGroups ?? 0}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                units with 2+ JSONs
              </div>
            </button>

            <button
              type="button"
              onClick={() => setTypeFilter('entrance_json')}
              className="text-left rounded-xl border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/50 dark:bg-amber-950/20 p-3.5 cursor-pointer hover:border-amber-400 transition-colors"
            >
              <div className="flex items-center justify-between text-amber-700 dark:text-amber-300 text-xs font-medium">
                <span>Entrance Dups</span>
                <Award className="w-4 h-4" />
              </div>
              <div className="mt-1 text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {summary?.entranceDuplicateGroups ?? 0}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                exams with 2+ links
              </div>
            </button>

            <div className="rounded-xl border border-rose-200/80 dark:border-rose-900/60 bg-rose-50/50 dark:bg-rose-950/20 p-3.5">
              <div className="flex items-center justify-between text-rose-700 dark:text-rose-300 text-xs font-medium">
                <span>Mobile App Issues</span>
                <Wrench className="w-4 h-4" />
              </div>
              <div className="mt-1 text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {summary?.issueCount ?? 0}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                type / URL / stream mismatches
              </div>
            </div>
          </div>

          {/* Mobile App Compatibility Issues */}
          {data && data.issues.length > 0 && (
            <div className="rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/40 dark:bg-rose-950/20 p-4 space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2">
                  <Wrench className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                  <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100">
                    Mobile App Compatibility Issues ({data.issues.length})
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={handleFixAllIssues}
                  disabled={fixingAllIssues}
                  className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-xs font-semibold text-white disabled:opacity-60 cursor-pointer"
                >
                  {fixingAllIssues ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>Fix All Issues</span>
                </button>
              </div>

              <div className="space-y-2 max-h-96 overflow-y-auto pr-0.5">
                {data.issues.map((issue) => {
                  const meta = TYPE_META[issue.item.content_type] || TYPE_META.question_json;
                  return (
                    <div
                      key={issue.id}
                      className="rounded-lg border border-rose-200/70 dark:border-rose-900/50 bg-white dark:bg-slate-900 p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-semibold ${meta.badgeClass}`}
                          >
                            {meta.label}
                          </span>
                          <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                            G{issue.item.grade} · {issue.item.subject} · U{issue.item.unit_number}
                          </span>
                          <span
                            className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${
                              issue.severity === 'high'
                                ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                                : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                            }`}
                          >
                            {issue.title}
                          </span>
                        </div>
                        <p className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                          {issue.item.title}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {issue.reason}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleFixIssue(issue)}
                        disabled={busyIssueId === issue.id || fixingAllIssues}
                        className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-xs font-semibold text-white shrink-0 disabled:opacity-50 cursor-pointer"
                      >
                        {busyIssueId === issue.id && (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        )}
                        <span>{issue.fixLabel}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Duplicate Filter Toolbar */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  {id: 'all', label: `All (${summary?.duplicateGroupCount ?? 0})`},
                  {
                    id: 'short_note',
                    label: `Short Notes (${summary?.shortNoteDuplicateGroups ?? 0})`,
                  },
                  {
                    id: 'question_json',
                    label: `Questions (${summary?.questionDuplicateGroups ?? 0})`,
                  },
                  {
                    id: 'entrance_json',
                    label: `Entrance (${summary?.entranceDuplicateGroups ?? 0})`,
                  },
                  {
                    id: 'video',
                    label: `Videos (${summary?.videoDuplicateGroups ?? 0})`,
                  },
                ] as Array<{id: AuditTypeFilter; label: string}>
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setTypeFilter(pill.id)}
                  className={`h-8 px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    typeFilter === pill.id
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <div className="relative flex-1 sm:w-56">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter grade, subject, unit..."
                  className="w-full h-8 pl-8 pr-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              {totalExtrasInFiltered > 0 && (
                <button
                  type="button"
                  onClick={() => setConfirmCleanAllOpen(true)}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-xs font-semibold text-white shrink-0 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete All Extras ({totalExtrasInFiltered})</span>
                </button>
              )}
            </div>
          </div>

          {/* Duplicate Groups List */}
          {filteredGroups.length === 0 ? (
            <div className="rounded-xl border border-dashed border-emerald-300 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20 p-10 text-center">
              <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
              <h4 className="mt-2.5 text-sm font-bold text-slate-900 dark:text-slate-100">
                No duplicate links found in this filter!
              </h4>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Every unit here has a clean single link in Supabase.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredGroups.map((group) => {
                const meta = TYPE_META[group.content_type] || TYPE_META.question_json;
                const Icon = meta.Icon;
                const keepId = keepMap[group.key] || group.recommendedKeepId;
                const extraCount = Math.max(0, group.items.length - 1);
                const isGroupBusy = busyGroupKey === group.key;

                return (
                  <div
                    key={group.key}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-4 py-3 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-semibold ${meta.badgeClass}`}
                        >
                          <Icon className="w-3 h-3" />
                          {meta.label}
                        </span>
                        <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          Grade {group.grade} · {group.subject} ·{' '}
                          {group.content_type === 'entrance_json'
                            ? group.stream
                            : `Unit ${group.unit_number}`}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 text-[11px] font-bold">
                          {group.count} links
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleCleanGroup(group)}
                        disabled={isGroupBusy || cleaningAll}
                        className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-xs font-semibold text-white shrink-0 disabled:opacity-50 cursor-pointer"
                      >
                        {isGroupBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                        <span>Keep Selected &amp; Delete {extraCount}</span>
                      </button>
                    </div>

                    <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {group.items.map((item) => {
                        const isKeep = item.id === keepId;
                        const isRecommended = item.id === group.recommendedKeepId;
                        const isQuestionOrEntrance =
                          item.content_type === 'question_json' ||
                          item.content_type === 'entrance_json';

                        return (
                          <div
                            key={item.id}
                            className={`px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-3 transition-colors ${
                              isKeep
                                ? 'bg-emerald-50/40 dark:bg-emerald-950/15'
                                : 'bg-white dark:bg-slate-900'
                            }`}
                          >
                            <label className="flex items-start gap-2.5 flex-1 min-w-0 cursor-pointer">
                              <input
                                type="radio"
                                name={`keep-${group.key}`}
                                checked={isKeep}
                                onChange={() =>
                                  setKeepMap((prev) => ({...prev, [group.key]: item.id}))
                                }
                                className="mt-1 w-4 h-4 text-emerald-600 focus:ring-emerald-500 shrink-0"
                              />
                              <div className="min-w-0 space-y-0.5">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                                    {item.title || 'Untitled'}
                                  </span>
                                  {isKeep && (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-[10px] font-bold">
                                      KEEP
                                    </span>
                                  )}
                                  {!isKeep && (
                                    <span className="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 text-[10px] font-bold">
                                      DELETE
                                    </span>
                                  )}
                                  {isRecommended && (
                                    <span className="px-1.5 py-0.5 rounded bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 text-[10px] font-medium">
                                      Best match
                                    </span>
                                  )}
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                      item.is_active
                                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                                        : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                                    }`}
                                  >
                                    {item.is_active ? 'Active' : 'Hidden'}
                                  </span>
                                </div>
                                <div className="flex items-center gap-2 flex-wrap text-[11px] text-slate-500 dark:text-slate-400">
                                  <a
                                    href={item.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => e.stopPropagation()}
                                    className="inline-flex items-center gap-1 font-mono text-sky-600 dark:text-sky-400 hover:underline truncate max-w-[300px]"
                                  >
                                    <span className="truncate">{shortUrl(item.url)}</span>
                                    <ExternalLink className="w-3 h-3 shrink-0" />
                                  </a>
                                  <span>·</span>
                                  <span>Updated {formatDateShort(item.updated_at || item.created_at)}</span>
                                  {item.description && (
                                    <>
                                      <span>·</span>
                                      <span className="truncate max-w-[200px]">
                                        {item.description}
                                      </span>
                                    </>
                                  )}
                                </div>
                              </div>
                            </label>

                            <div className="flex items-center gap-1.5 shrink-0 pl-6 sm:pl-0">
                              {isQuestionOrEntrance && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleSwitchType(
                                      item.id,
                                      item.content_type === 'entrance_json'
                                        ? 'question_json'
                                        : 'entrance_json'
                                    )
                                  }
                                  disabled={busyRowId === item.id}
                                  className="h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                >
                                  {item.content_type === 'entrance_json'
                                    ? 'To Practice'
                                    : 'To Entrance'}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleDeleteSingleItem(item.id, item.title)}
                                disabled={busyRowId === item.id}
                                aria-label="Delete this duplicate link"
                                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                              >
                                {busyRowId === item.id ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Trash2 className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Confirm Clean All Duplicates Modal */}
      {confirmCleanAllOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-rose-200 dark:border-rose-900/70 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2 text-rose-700 dark:text-rose-400">
                <Trash2 className="w-4 h-4 shrink-0" />
                <h3 className="text-sm sm:text-base font-bold">
                  Clean {filteredGroups.length} Duplicate Group(s)?
                </h3>
              </div>
              <button
                type="button"
                onClick={() => !cleaningAll && setConfirmCleanAllOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="px-5 py-4 space-y-2 text-xs sm:text-sm text-slate-600 dark:text-slate-300">
              <p>
                This will <strong>keep 1 selected link</strong> in each of the{' '}
                <strong>{filteredGroups.length}</strong> duplicate groups and permanently
                delete <strong>{totalExtrasInFiltered}</strong> extra duplicate row(s) from
                Supabase.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50">
              <button
                type="button"
                onClick={() => setConfirmCleanAllOpen(false)}
                disabled={cleaningAll}
                className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleCleanAllFiltered}
                disabled={cleaningAll}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-rose-600 hover:bg-rose-700 text-xs sm:text-sm font-semibold text-white cursor-pointer disabled:opacity-60"
              >
                {cleaningAll && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Confirm &amp; Delete {totalExtrasInFiltered}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
