import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Edit3,
  ExternalLink,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import {apiRequest} from '../lib/api';
import type {AdminTab, LearningContent} from '../types/admin';
import {BottomSheetModal} from './BottomSheetModal';
import {DatabaseSetupNotice} from './DatabaseSetupNotice';

interface ContentsViewProps {
  onNavigate: (tab: AdminTab) => void;
}

interface ContentsResponse {
  configured: boolean;
  missing?: string[];
  items: LearningContent[];
}

interface MatrixRow {
  key: string;
  grade: number;
  subject: string;
  unit: number;
  shortNote?: LearningContent;
  questions?: LearningContent;
  video?: LearningContent;
}

const DEFAULT_FORM = {
  title: '',
  grade: 12,
  subject: 'Mathematics',
  unit: 1,
  stream: '',
  content_type: 'short_note',
  file_url: 'https://huggingface.co/datasets/schoolpage/ethio-concept-media/resolve/main/',
  description: '',
  is_active: true,
};

export const ContentsView: React.FC<ContentsViewProps> = ({onNavigate}) => {
  const [viewMode, setViewMode] = useState<'matrix' | 'list'>('matrix');
  const [gradeFilter, setGradeFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [items, setItems] = useState<LearningContent[]>([]);
  const [configured, setConfigured] = useState(true);
  const [missing, setMissing] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(DEFAULT_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const loadContents = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        grade: gradeFilter,
        content_type: typeFilter,
      });
      if (searchQuery.trim()) qs.set('q', searchQuery.trim());
      const res = await apiRequest<ContentsResponse>(
        `/api/contents?${qs.toString()}`
      );
      setConfigured(res.configured);
      setMissing(res.missing || []);
      setItems(res.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load curriculum.');
    } finally {
      setLoading(false);
    }
  }, [gradeFilter, typeFilter, searchQuery]);

  useEffect(() => {
    const t = setTimeout(() => {
      loadContents();
    }, 150);
    return () => clearTimeout(t);
  }, [loadContents]);

  const matrixRows = useMemo<MatrixRow[]>(() => {
    const map = new Map<string, MatrixRow>();
    for (const item of items) {
      const key = `${item.grade}-${item.subject}-${item.unit}`;
      let row = map.get(key);
      if (!row) {
        row = {
          key,
          grade: item.grade,
          subject: item.subject,
          unit: item.unit,
        };
        map.set(key, row);
      }
      if (item.content_type === 'short_note') row.shortNote = item;
      else if (
        item.content_type === 'question_json' ||
        item.content_type === 'entrance_json'
      ) {
        row.questions = item;
      } else if (item.content_type === 'video') {
        row.video = item;
      }
    }
    return Array.from(map.values()).sort(
      (a, b) =>
        a.grade - b.grade ||
        a.subject.localeCompare(b.subject) ||
        a.unit - b.unit
    );
  }, [items]);

  const openCreate = (preset?: Partial<typeof DEFAULT_FORM>) => {
    setEditingId(null);
    setForm({...DEFAULT_FORM, ...preset});
    setFormError(null);
    setEditorOpen(true);
  };

  const openEdit = (item: LearningContent) => {
    setEditingId(item.id);
    setForm({
      title: item.title,
      grade: item.grade,
      subject: item.subject,
      unit: item.unit,
      stream: item.stream || '',
      content_type: item.content_type,
      file_url: item.file_url,
      description: item.description || '',
      is_active: item.is_active,
    });
    setFormError(null);
    setEditorOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      if (editingId) {
        await apiRequest(`/api/contents/${encodeURIComponent(editingId)}`, {
          method: 'PATCH',
          body: JSON.stringify(form),
        });
      } else {
        await apiRequest('/api/contents', {
          method: 'POST',
          body: JSON.stringify(form),
        });
      }
      setEditorOpen(false);
      await loadContents();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Failed to save content item.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (item: LearningContent) => {
    try {
      await apiRequest(`/api/contents/${encodeURIComponent(item.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({is_active: !item.is_active}),
      });
      await loadContents();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle status.');
    }
  };

  const handleDelete = async (item: LearningContent) => {
    try {
      await apiRequest(`/api/contents/${encodeURIComponent(item.id)}`, {
        method: 'DELETE',
      });
      setEditorOpen(false);
      await loadContents();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to delete item.');
    }
  };

  if (!configured) {
    return (
      <DatabaseSetupNotice
        missing={missing}
        onRetry={loadContents}
        onNavigate={onNavigate}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
            Learning Content & Health Check
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Audit missing Short Note PDFs, question JSON counts, and Hugging Face links
          </p>
        </div>
        <div className="flex items-center gap-2 self-start sm:self-auto flex-wrap">
          <button
            type="button"
            onClick={() => onNavigate('questions')}
            className="inline-flex items-center justify-center min-h-[40px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap"
          >
            Question Bank
          </button>
          <button
            type="button"
            onClick={loadContents}
            disabled={loading}
            className="inline-flex items-center justify-center min-h-[40px] min-w-[40px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200"
            aria-label="Refresh curriculum"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => openCreate()}
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Add Content</span>
          </button>
        </div>
      </div>

      {/* Filters & View Switch */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 self-start">
          <button
            type="button"
            onClick={() => setViewMode('matrix')}
            className={`min-h-[38px] px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
              viewMode === 'matrix'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Health Matrix
          </button>
          <button
            type="button"
            onClick={() => setViewMode('list')}
            className={`min-h-[38px] px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
              viewMode === 'list'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            All Assets ({items.length})
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 flex-1 lg:max-w-2xl">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search subject or title..."
              className="w-full min-h-[44px] pl-10 pr-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-base sm:text-sm"
            />
          </div>
          <select
            aria-label="Filter by grade"
            value={gradeFilter}
            onChange={(e) => setGradeFilter(e.target.value)}
            className="min-h-[44px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-base sm:text-sm"
          >
            <option value="all">All Grades</option>
            <option value="9">Grade 9</option>
            <option value="10">Grade 10</option>
            <option value="11">Grade 11</option>
            <option value="12">Grade 12</option>
          </select>
          <select
            aria-label="Filter by content type"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="min-h-[44px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-base sm:text-sm"
          >
            <option value="all">All Types</option>
            <option value="short_note">Short Notes</option>
            <option value="question_json">Question JSON</option>
            <option value="entrance_json">Entrance JSON</option>
            <option value="video">Video Lessons</option>
          </select>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 p-4 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        {loading && items.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            Scanning curriculum units...
          </div>
        ) : items.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              No curriculum records found for the current filters.
            </p>
            <button
              type="button"
              onClick={() => openCreate()}
              className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
            >
              <Plus className="w-4 h-4" />
              <span>Add First Curriculum Item</span>
            </button>
          </div>
        ) : viewMode === 'matrix' ? (
          <>
            {/* Mobile Matrix Cards */}
            <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800">
              {matrixRows.map((row) => (
                <div key={row.key} className="p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                      Grade {row.grade} · {row.subject}
                    </div>
                    <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      Unit {row.unit}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Notes</div>
                      {row.shortNote ? (
                        <button
                          type="button"
                          onClick={() => openEdit(row.shortNote!)}
                          className="mt-0.5 inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Ready</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            openCreate({
                              grade: row.grade,
                              subject: row.subject,
                              unit: row.unit,
                              content_type: 'short_note',
                              title: `Grade ${row.grade} ${row.subject} Unit ${row.unit} Notes`,
                            })
                          }
                          className="mt-0.5 inline-flex items-center gap-1 text-red-600 dark:text-red-400 font-medium"
                        >
                          <AlertCircle className="w-3.5 h-3.5" />
                          <span>Missing</span>
                        </button>
                      )}
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">
                        Questions
                      </div>
                      {row.questions ? (
                        <button
                          type="button"
                          onClick={() => openEdit(row.questions!)}
                          className="mt-0.5 font-mono text-slate-900 dark:text-slate-100 font-medium tabular-nums"
                        >
                          {row.questions.parsed_questions
                            ? `${row.questions.parsed_questions.total} Q`
                            : 'Ready'}
                        </button>
                      ) : (
                        <span className="mt-0.5 block text-slate-400">—</span>
                      )}
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Video</div>
                      {row.video ? (
                        <button
                          type="button"
                          onClick={() => openEdit(row.video!)}
                          className="mt-0.5 text-emerald-700 dark:text-emerald-400 font-medium"
                        >
                          Linked
                        </button>
                      ) : (
                        <span className="mt-0.5 block text-slate-400">—</span>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Matrix Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/80 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-4">Grade</th>
                    <th className="py-2.5 px-4">Subject</th>
                    <th className="py-2.5 px-4">Unit</th>
                    <th className="py-2.5 px-4">Short Note PDF</th>
                    <th className="py-2.5 px-4">Question JSON</th>
                    <th className="py-2.5 px-4">Video Lesson</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {matrixRows.map((row) => (
                    <tr
                      key={row.key}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                    >
                      <td className="py-2.5 px-4 font-mono tabular-nums">
                        G{row.grade}
                      </td>
                      <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100">
                        {row.subject}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        Unit {row.unit}
                      </td>
                      <td className="py-2.5 px-4">
                        {row.shortNote ? (
                          <button
                            type="button"
                            onClick={() => openEdit(row.shortNote!)}
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>
                              {row.shortNote.is_active ? 'Active PDF' : 'Hidden PDF'}
                            </span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              openCreate({
                                grade: row.grade,
                                subject: row.subject,
                                unit: row.unit,
                                content_type: 'short_note',
                                title: `Grade ${row.grade} ${row.subject} Unit ${row.unit} Notes`,
                              })
                            }
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-red-600 dark:text-red-400 hover:underline"
                          >
                            <AlertCircle className="w-3.5 h-3.5" />
                            <span>Missing Note (+ Add)</span>
                          </button>
                        )}
                      </td>
                      <td className="py-2.5 px-4">
                        {row.questions ? (
                          <button
                            type="button"
                            onClick={() => openEdit(row.questions!)}
                            className="text-xs font-mono text-slate-800 dark:text-slate-200 hover:underline tabular-nums"
                          >
                            {row.questions.parsed_questions
                              ? `${row.questions.parsed_questions.total} Q (${row.questions.parsed_questions.practice}P / ${row.questions.parsed_questions.exam}E)`
                              : 'JSON Linked'}
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">None</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4">
                        {row.video ? (
                          <button
                            type="button"
                            onClick={() => openEdit(row.video!)}
                            className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                          >
                            {row.video.is_active ? 'Stream Ready' : 'Disabled'}
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">None</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {items.map((item) => (
              <div
                key={item.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    <span>{item.title}</span>
                    {!item.is_active && (
                      <span className="text-xs font-normal text-amber-700 dark:text-amber-400">
                        · Inactive
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
                    <span>Grade {item.grade}</span>
                    <span aria-hidden="true">·</span>
                    <span>{item.subject}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">Unit {item.unit}</span>
                    <span aria-hidden="true">·</span>
                    <span>{item.content_type}</span>
                    {item.parsed_questions && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {item.parsed_questions.total} questions
                        </span>
                      </>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <a
                    href={item.file_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Open resource URL"
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <ExternalLink className="w-4 h-4" />
                  </a>
                  <button
                    type="button"
                    onClick={() => handleToggleActive(item)}
                    className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    {item.is_active ? 'Disable' : 'Enable'}
                  </button>
                  <button
                    type="button"
                    onClick={() => openEdit(item)}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900"
                    aria-label="Edit content item"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Add / Edit Content Modal */}
      <BottomSheetModal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingId ? 'Edit Curriculum Asset' : 'Add Curriculum Asset'}
        subtitle="Link PDFs, question JSON banks, or video lessons from Hugging Face"
      >
        <form onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div className="rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 px-3.5 py-2.5 text-sm text-red-700 dark:text-red-300">
              {formError}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Title
            </label>
            <input
              type="text"
              required
              value={form.title}
              onChange={(e) => setForm({...form, title: e.target.value})}
              placeholder="e.g. Grade 12 Physics Unit 3 Electrostatics"
              className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-base sm:text-sm"
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Grade
              </label>
              <select
                value={form.grade}
                onChange={(e) => setForm({...form, grade: Number(e.target.value)})}
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-base sm:text-sm"
              >
                <option value={9}>Grade 9</option>
                <option value={10}>Grade 10</option>
                <option value={11}>Grade 11</option>
                <option value={12}>Grade 12</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Unit
              </label>
              <input
                type="number"
                min={1}
                required
                value={form.unit}
                onChange={(e) => setForm({...form, unit: Number(e.target.value)})}
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-base sm:text-sm font-mono"
              />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Type
              </label>
              <select
                value={form.content_type}
                onChange={(e) => setForm({...form, content_type: e.target.value})}
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-base sm:text-sm"
              >
                <option value="short_note">Short Note PDF</option>
                <option value="question_json">Question JSON</option>
                <option value="entrance_json">Entrance JSON</option>
                <option value="video">Video Lesson</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Subject
              </label>
              <input
                type="text"
                required
                value={form.subject}
                onChange={(e) => setForm({...form, subject: e.target.value})}
                placeholder="Mathematics, Physics, Biology..."
                className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-base sm:text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Stream (Optional)
              </label>
              <select
                value={form.stream}
                onChange={(e) => setForm({...form, stream: e.target.value})}
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-base sm:text-sm"
              >
                <option value="">Common / Both</option>
                <option value="Natural">Natural Science</option>
                <option value="Social">Social Science</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              HTTPS Resource URL
            </label>
            <input
              type="url"
              required
              value={form.file_url}
              onChange={(e) => setForm({...form, file_url: e.target.value})}
              className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-base sm:text-sm font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Description / Question Breakdown
            </label>
            <input
              type="text"
              value={form.description}
              onChange={(e) => setForm({...form, description: e.target.value})}
              placeholder="e.g. 50 questions: 50 practice, 0 exam"
              className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-base sm:text-sm"
            />
          </div>

          <label className="flex items-center gap-2.5 min-h-[40px] cursor-pointer">
            <input
              type="checkbox"
              checked={form.is_active}
              onChange={(e) => setForm({...form, is_active: e.target.checked})}
              className="w-4 h-4 accent-emerald-600"
            />
            <span className="text-sm text-slate-800 dark:text-slate-200">
              Active and visible in student app
            </span>
          </label>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 pt-2">
            {editingId ? (
              <button
                type="button"
                onClick={() => {
                  const target = items.find((i) => i.id === editingId);
                  if (target) handleDelete(target);
                }}
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-lg border border-red-300 dark:border-red-900 text-red-700 dark:text-red-400 text-xs font-semibold"
              >
                <Trash2 className="w-4 h-4" />
                <span>Delete Item</span>
              </button>
            ) : (
              <div />
            )}
            <button
              type="submit"
              disabled={saving}
              className="min-h-[46px] px-5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-semibold"
            >
              {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Create Asset'}
            </button>
          </div>
        </form>
      </BottomSheetModal>
    </div>
  );
};
