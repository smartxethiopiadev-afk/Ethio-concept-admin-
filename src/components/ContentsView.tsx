import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileJson,
  FileText,
  Film,
  Link2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Unlink,
} from 'lucide-react';
import {apiRequest} from '../lib/api';
import {
  CURRICULUM_SUBJECTS,
  STREAM_OPTIONS,
  formatStreamLabel,
  getCurriculumUnits,
  getPdfEmbedUrl,
  getSubjectsForGrade,
  getUnitNumbersFor,
  isSafeHttpUrl,
  normalizeSubjectName,
} from '../lib/curriculum';
import type {
  AdminTab,
  HuggingFaceFileStat,
  HuggingFaceOverview,
  LearningContent,
} from '../types/admin';
import {BottomSheetModal} from './BottomSheetModal';
import {CurriculumCoveragePanel} from './CurriculumCoveragePanel';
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
  unit_number: number;
  shortNotes: LearningContent[];
  questions: LearningContent[];
  videos: LearningContent[];
  hfQuestionTotal: number;
  hfPracticeTotal: number;
  hfExamTotal: number;
}

type ContentTab = 'coverage' | 'matrix' | 'list' | 'hf';
type HfLinkFilter = 'all' | 'linked' | 'unlinked';

const SUBJECT_SUGGESTIONS = CURRICULUM_SUBJECTS;

const CONTENT_TYPE_META: Record<
  string,
  {label: string; short: string; colorClass: string}
> = {
  short_note: {
    label: 'Short Note PDF',
    short: 'Note PDF',
    colorClass: 'text-sky-700 dark:text-sky-400',
  },
  question_json: {
    label: 'Question JSON',
    short: 'Question JSON',
    colorClass: 'text-emerald-700 dark:text-emerald-400',
  },
  entrance_json: {
    label: 'Entrance Exam JSON',
    short: 'Entrance JSON',
    colorClass: 'text-teal-700 dark:text-teal-400',
  },
  video: {
    label: 'Video Lesson',
    short: 'Video',
    colorClass: 'text-violet-700 dark:text-violet-400',
  },
  motivation: {
    label: 'Motivation Video',
    short: 'Motivation',
    colorClass: 'text-amber-700 dark:text-amber-400',
  },
  how_to_start: {
    label: 'How To Start',
    short: 'How To Start',
    colorClass: 'text-indigo-700 dark:text-indigo-400',
  },
};

const isVideoType = (ct: string) =>
  ct === 'video' || ct === 'motivation' || ct === 'how_to_start';

const isQuestionType = (ct: string) =>
  ct === 'question_json' || ct === 'entrance_json';

const isHfUrl = (url?: string | null) =>
  Boolean(url && /huggingface\.co|\.hf\.co/i.test(url));

function formatBytes(bytes: number | null): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function buildTitleFromHfFile(f: HuggingFaceFileStat): string {
  const parts: string[] = [];
  if (f.grade) parts.push(`Grade ${f.grade}`);
  if (f.subject) parts.push(f.subject);
  if (f.unit_number) parts.push(`Unit ${f.unit_number}`);
  if (f.part_number) parts.push(`Part ${f.part_number}`);
  const typeLabel =
    f.fileKind === 'short_note'
      ? 'Short Notes'
      : f.fileKind === 'entrance_json'
        ? 'Entrance Exam'
        : f.fileKind === 'question_json'
          ? 'Questions'
          : f.fileKind === 'video'
            ? 'Video Lesson'
            : 'Resource';
  if (parts.length > 0) {
    return `${parts.join(' ')} ${typeLabel}`;
  }
  const base = f.path.split('/').pop() || f.path;
  return base.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
}

const DEFAULT_FORM = {
  title: '',
  grade: 12,
  subject: 'Mathematics',
  unit_number: 1,
  part_number: 1,
  stream: 'General',
  video_type: 'curriculum',
  content_type: 'short_note',
  file_url: '',
  pdf_url: '',
  questions_url: '',
  video_url: '',
  play_link: '',
  download_url: '',
  youtube_video_id: '',
  thumbnail_url: '',
  cover_image_url: '',
  duration_text: '',
  order_index: 0,
  summary: '',
  description: '',
  is_active: true,
};

export const ContentsView: React.FC<ContentsViewProps> = ({onNavigate}) => {
  const [viewMode, setViewMode] = useState<ContentTab>('coverage');
  const [gradeFilter, setGradeFilter] = useState('all');
  const [subjectFilter, setSubjectFilter] = useState('all');
  const [unitFilter, setUnitFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [previewNote, setPreviewNote] = useState<{
    title: string;
    url: string;
    downloadUrl?: string | null;
    grade?: number | null;
    subject?: string | null;
    unit?: number | null;
    summary?: string | null;
    item?: LearningContent;
  } | null>(null);

  // HF explorer filters
  const [hfLinkFilter, setHfLinkFilter] = useState<HfLinkFilter>('all');
  const [hfKindFilter, setHfKindFilter] = useState('all');
  const [hfSearch, setHfSearch] = useState('');

  // Data state
  const [items, setItems] = useState<LearningContent[]>([]);
  const [allItems, setAllItems] = useState<LearningContent[]>([]);
  const [configured, setConfigured] = useState(true);
  const [missing, setMissing] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [hfOverview, setHfOverview] = useState<HuggingFaceOverview | null>(null);
  const [hfLoading, setHfLoading] = useState(false);
  const [hfError, setHfError] = useState<string | null>(null);

  // Modal editor state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(DEFAULT_FORM);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [modalDeleteConfirm, setModalDeleteConfirm] = useState(false);
  const [modalDeleteHfToo, setModalDeleteHfToo] = useState(false);
  const [deletingModal, setDeletingModal] = useState(false);

  // Inline delete confirm in list & HF tables
  const [confirmDbDeleteId, setConfirmDbDeleteId] = useState<string | null>(null);
  const [dbDeleteHfToo, setDbDeleteHfToo] = useState(false);
  const [deletingDbId, setDeletingDbId] = useState<string | null>(null);

  const [confirmHfDeletePath, setConfirmHfDeletePath] = useState<string | null>(null);
  const [hfDeleteDbToo, setHfDeleteDbToo] = useState(false);
  const [deletingHfPath, setDeletingHfPath] = useState<string | null>(null);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    setTimeout(() => {
      setNotice((prev) => (prev === msg ? null : prev));
    }, 5000);
  }, []);

  const loadContents = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        grade: gradeFilter,
        content_type: typeFilter,
      });
      if (subjectFilter !== 'all') qs.set('subject', subjectFilter);
      if (unitFilter !== 'all') qs.set('unit', unitFilter);
      if (searchQuery.trim()) qs.set('q', searchQuery.trim());
      const res = await apiRequest<ContentsResponse>(
        `/api/contents?${qs.toString()}`
      );
      setConfigured(res.configured);
      setMissing(res.missing || []);
      setItems(res.items || []);
      if (
        gradeFilter === 'all' &&
        subjectFilter === 'all' &&
        unitFilter === 'all' &&
        typeFilter === 'all' &&
        !searchQuery.trim()
      ) {
        setAllItems(res.items || []);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load curriculum assets.'
      );
    } finally {
      setLoading(false);
    }
  }, [gradeFilter, subjectFilter, unitFilter, typeFilter, searchQuery]);

  const loadAllItemsForCoverage = useCallback(async () => {
    try {
      const res = await apiRequest<ContentsResponse>(
        '/api/contents?grade=all&content_type=all'
      );
      if (res.configured) {
        setAllItems(res.items || []);
      }
    } catch {
      // Ignore silent background coverage refresh errors
    }
  }, []);

  const loadHfOverview = useCallback(async () => {
    setHfLoading(true);
    setHfError(null);
    try {
      const res = await apiRequest<HuggingFaceOverview>('/api/huggingface/overview');
      setHfOverview(res);
    } catch (err) {
      setHfError(
        err instanceof Error
          ? err.message
          : 'Failed to scan Hugging Face dataset.'
      );
    } finally {
      setHfLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      loadContents();
    }, 120);
    return () => clearTimeout(t);
  }, [loadContents]);

  useEffect(() => {
    if ((viewMode === 'hf' || viewMode === 'matrix') && !hfOverview && !hfLoading) {
      loadHfOverview();
    }
  }, [viewMode, hfOverview, hfLoading, loadHfOverview]);

  const refreshAll = useCallback(() => {
    loadContents();
    loadAllItemsForCoverage();
    if (viewMode === 'hf' || viewMode === 'matrix' || hfOverview) {
      loadHfOverview();
    }
  }, [loadContents, loadAllItemsForCoverage, loadHfOverview, viewMode, hfOverview]);

  const hfUnitMap = useMemo(() => {
    const map = new Map<
      string,
      {total: number; practice: number; exam: number; unlinked: number}
    >();
    if (!hfOverview?.unitBreakdown) return map;
    for (const u of hfOverview.unitBreakdown) {
      map.set(`${u.grade}|${u.subject.toLowerCase()}|${u.unit_number}`, {
        total: u.totalQuestions,
        practice: u.practiceCount,
        exam: u.examCount,
        unlinked: u.hfUnlinkedCount,
      });
    }
    return map;
  }, [hfOverview]);

  const availableSubjects = useMemo(() => {
    const gNum = gradeFilter === 'all' ? 'all' : Number(gradeFilter);
    const set = new Set<string>(getSubjectsForGrade(gNum));
    for (const item of items) {
      if (gradeFilter !== 'all' && String(item.grade) !== gradeFilter) continue;
      const normalized = normalizeSubjectName(item.subject);
      if (normalized) set.add(normalized);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [items, gradeFilter]);

  const availableUnits = useMemo(() => {
    const gNum = gradeFilter === 'all' ? 'all' : Number(gradeFilter);
    const set = new Set<number>(getUnitNumbersFor(subjectFilter, gNum));
    for (const item of items) {
      if (gradeFilter !== 'all' && String(item.grade) !== gradeFilter) continue;
      if (
        subjectFilter !== 'all' &&
        normalizeSubjectName(item.subject).toLowerCase() !== subjectFilter.toLowerCase()
      ) {
        continue;
      }
      const u = item.unit_number ?? item.unit ?? 1;
      if (Number.isFinite(u) && u >= 1) set.add(u);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [items, gradeFilter, subjectFilter]);

  const modalSubjects = useMemo(() => {
    return getSubjectsForGrade(Number(form.grade) || 12);
  }, [form.grade]);

  const modalUnits = useMemo(() => {
    return getCurriculumUnits(form.subject, Number(form.grade) || 12);
  }, [form.subject, form.grade]);

  const openShortNotePreview = (item: LearningContent) => {
    const url = (item.pdf_url || item.file_url || item.download_url || '').trim();
    if (!url) {
      openEdit(item);
      return;
    }
    setPreviewNote({
      title: item.title,
      url,
      downloadUrl: item.download_url || url,
      grade: item.grade,
      subject: normalizeSubjectName(item.subject) || item.subject,
      unit: item.unit_number ?? item.unit,
      summary: item.summary || item.description,
      item,
    });
  };

  const matrixRows = useMemo<MatrixRow[]>(() => {
    const map = new Map<string, MatrixRow>();
    for (const item of items) {
      const unitNum = item.unit_number ?? item.unit ?? 1;
      const key = `${item.grade}|${item.subject.toLowerCase()}|${unitNum}`;
      let row = map.get(key);
      if (!row) {
        const hfStats = hfUnitMap.get(key);
        row = {
          key,
          grade: item.grade,
          subject: item.subject,
          unit_number: unitNum,
          shortNotes: [],
          questions: [],
          videos: [],
          hfQuestionTotal: hfStats?.total ?? 0,
          hfPracticeTotal: hfStats?.practice ?? 0,
          hfExamTotal: hfStats?.exam ?? 0,
        };
        map.set(key, row);
      }
      if (item.content_type === 'short_note') row.shortNotes.push(item);
      else if (isQuestionType(item.content_type)) row.questions.push(item);
      else if (isVideoType(item.content_type)) row.videos.push(item);
    }
    return Array.from(map.values()).sort(
      (a, b) =>
        a.grade - b.grade ||
        a.subject.localeCompare(b.subject) ||
        a.unit_number - b.unit_number
    );
  }, [items, hfUnitMap]);

  const missingSlotCount = useMemo(() => {
    let missingSlots = 0;
    for (const r of matrixRows) {
      if (r.shortNotes.length === 0) missingSlots += 1;
      if (r.questions.length === 0) missingSlots += 1;
      if (r.videos.length === 0) missingSlots += 1;
    }
    return missingSlots;
  }, [matrixRows]);

  const assetBreakdownLabel = useMemo(() => {
    let notes = 0;
    let qs = 0;
    let vids = 0;
    for (const item of items) {
      if (item.content_type === 'short_note') notes += 1;
      else if (isQuestionType(item.content_type)) qs += 1;
      else if (isVideoType(item.content_type)) vids += 1;
    }
    return `${notes}N · ${qs}Q · ${vids}V`;
  }, [items]);

  const filteredHfFiles = useMemo(() => {
    if (!hfOverview?.files) return [];
    const q = hfSearch.trim().toLowerCase();
    return hfOverview.files.filter((f) => {
      if (hfLinkFilter === 'linked' && !f.inDatabase) return false;
      if (hfLinkFilter === 'unlinked' && f.inDatabase) return false;
      if (hfKindFilter !== 'all' && f.fileKind !== hfKindFilter) return false;
      if (!q) return true;
      return `${f.path} ${f.subject || ''} ${f.dbTitle || ''} ${f.grade || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [hfOverview, hfLinkFilter, hfKindFilter, hfSearch]);

  const openCreate = (preset?: Partial<typeof DEFAULT_FORM>) => {
    const repo = hfOverview?.repo || 'schoolpage/ethio-concept-media';
    const baseHf = `https://huggingface.co/datasets/${repo}/resolve/main/`;
    setEditingId(null);
    setModalDeleteConfirm(false);
    setModalDeleteHfToo(false);
    setShowAdvanced(Boolean(preset?.download_url || preset?.play_link || preset?.youtube_video_id));
    setForm({
      ...DEFAULT_FORM,
      file_url: preset?.file_url ?? baseHf,
      ...preset,
    });
    setFormError(null);
    setEditorOpen(true);
  };

  const openEdit = (item: LearningContent) => {
    setEditingId(item.id);
    setModalDeleteConfirm(false);
    setModalDeleteHfToo(false);
    setShowAdvanced(
      Boolean(
        item.thumbnail_url ||
          item.cover_image_url ||
          item.download_url ||
          item.youtube_video_id
      )
    );
    setForm({
      title: item.title,
      grade: item.grade,
      subject: item.subject,
      unit_number: item.unit_number ?? item.unit ?? 1,
      part_number: item.part_number ?? 1,
      stream: item.stream || 'General',
      video_type: item.video_type || 'curriculum',
      content_type: item.content_type,
      file_url: item.file_url || '',
      pdf_url: item.pdf_url || '',
      questions_url: item.questions_url || '',
      video_url: item.video_url || '',
      play_link: item.play_link || '',
      download_url: item.download_url || '',
      youtube_video_id: item.youtube_video_id || '',
      thumbnail_url: item.thumbnail_url || '',
      cover_image_url: item.cover_image_url || '',
      duration_text: item.duration_text || '',
      order_index: item.order_index ?? 0,
      summary: item.summary || '',
      description: item.description || '',
      is_active: item.is_active,
    });
    setFormError(null);
    setEditorOpen(true);
  };

  const openCreateFromHfFile = (f: HuggingFaceFileStat) => {
    const inferredType =
      f.fileKind === 'short_note' ||
      f.fileKind === 'question_json' ||
      f.fileKind === 'entrance_json' ||
      f.fileKind === 'video'
        ? f.fileKind
        : 'question_json';

    const desc =
      f.total > 0
        ? `${f.total} questions: ${f.practice} practice, ${f.exam} exam`
        : '';

    openCreate({
      title: buildTitleFromHfFile(f),
      grade: f.grade || 12,
      subject: f.subject || 'Mathematics',
      unit_number: f.unit_number || 1,
      part_number: f.part_number || 1,
      content_type: inferredType,
      stream: 'General',
      file_url: f.url,
      pdf_url: inferredType === 'short_note' ? f.url : '',
      questions_url: isQuestionType(inferredType) ? f.url : '',
      video_url: inferredType === 'video' ? f.url : '',
      download_url: inferredType === 'short_note' ? f.url : '',
      description: desc,
      is_active: true,
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormError(null);

    // Ensure primary URL syncs across matching SQL column + legacy file_url
    const primaryUrl =
      (form.content_type === 'short_note'
        ? form.pdf_url || form.file_url
        : isQuestionType(form.content_type)
          ? form.questions_url || form.file_url
          : isVideoType(form.content_type)
            ? form.video_url || form.play_link || form.file_url
            : form.file_url
      ).trim();

    if (!primaryUrl && !form.youtube_video_id.trim()) {
      setFormError('Please provide at least one resource URL (or YouTube Video ID).');
      setSaving(false);
      return;
    }

    const payload = {
      title: form.title.trim(),
      grade: Number(form.grade),
      subject: form.subject.trim(),
      unit_number: Math.max(1, Number(form.unit_number) || 1),
      part_number: Math.max(1, Number(form.part_number) || 1),
      stream: form.stream || 'General',
      video_type: isVideoType(form.content_type) ? form.video_type || 'curriculum' : 'curriculum',
      content_type: form.content_type,
      file_url: primaryUrl || `https://youtube.com/watch?v=${form.youtube_video_id.trim()}`,
      pdf_url: form.pdf_url.trim() || (form.content_type === 'short_note' ? primaryUrl : null),
      questions_url:
        form.questions_url.trim() || (isQuestionType(form.content_type) ? primaryUrl : null),
      video_url:
        form.video_url.trim() || (isVideoType(form.content_type) ? primaryUrl : null),
      play_link: form.play_link.trim() || null,
      download_url: form.download_url.trim() || null,
      youtube_video_id: form.youtube_video_id.trim() || null,
      thumbnail_url: form.thumbnail_url.trim() || null,
      cover_image_url: form.cover_image_url.trim() || null,
      duration_text: form.duration_text.trim() || null,
      order_index: Number(form.order_index) || 0,
      summary: form.summary.trim() || null,
      description: form.description.trim() || null,
      is_active: form.is_active,
    };

    try {
      if (editingId) {
        await apiRequest(`/api/contents/${encodeURIComponent(editingId)}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        showNotice('Curriculum asset updated.');
      } else {
        await apiRequest('/api/contents', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showNotice('Added to learning_contents database.');
      }
      setEditorOpen(false);
      refreshAll();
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
      setError(err instanceof Error ? err.message : 'Failed to update status.');
    }
  };

  const handleDeleteDbItem = async (
    item: LearningContent,
    deleteHfToo: boolean,
    fromModal = false
  ) => {
    if (fromModal) setDeletingModal(true);
    else setDeletingDbId(item.id);
    setError(null);
    setFormError(null);
    try {
      const qs = deleteHfToo ? '?deleteHfFile=true' : '';
      const res = await apiRequest<{ok: boolean; hfDeleted?: boolean; hfError?: string}>(
        `/api/contents/${encodeURIComponent(item.id)}${qs}`,
        {method: 'DELETE'}
      );
      if (fromModal) {
        setEditorOpen(false);
        setModalDeleteConfirm(false);
      }
      setConfirmDbDeleteId(null);
      setDbDeleteHfToo(false);
      if (deleteHfToo && res.hfError) {
        showNotice(`Deleted from DB (HF note: ${res.hfError})`);
      } else {
        showNotice(
          deleteHfToo && res.hfDeleted
            ? 'Deleted from DB and Hugging Face.'
            : 'Deleted from database.'
        );
      }
      refreshAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete item.';
      if (fromModal) setFormError(msg);
      else setError(msg);
    } finally {
      if (fromModal) setDeletingModal(false);
      else setDeletingDbId(null);
    }
  };

  const handleDeleteHfFile = async (f: HuggingFaceFileStat, removeDbLink: boolean) => {
    const targetPath = f.hfPath || f.path;
    if (!targetPath) return;
    setDeletingHfPath(targetPath);
    setHfError(null);
    try {
      const res = await apiRequest<{ok: boolean; removedDb?: boolean}>(
        '/api/huggingface/file',
        {
          method: 'DELETE',
          body: JSON.stringify({
            path: targetPath,
            removeDbLink,
            dbContentId: f.dbContentId || undefined,
          }),
        }
      );
      setConfirmHfDeletePath(null);
      setHfDeleteDbToo(false);
      showNotice(
        res.removedDb
          ? `Deleted ${targetPath} from Hugging Face and DB.`
          : `Deleted ${targetPath} from Hugging Face.`
      );
      refreshAll();
    } catch (err) {
      setHfError(
        err instanceof Error
          ? err.message
          : 'Failed to delete file from Hugging Face.'
      );
    } finally {
      setDeletingHfPath(null);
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

  const editingItem = editingId ? items.find((i) => i.id === editingId) : null;
  const editingHasHfUrl = Boolean(
    editingItem &&
      (isHfUrl(editingItem.file_url) ||
        isHfUrl(editingItem.pdf_url) ||
        isHfUrl(editingItem.questions_url) ||
        isHfUrl(editingItem.video_url))
  );

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Learning Content &amp; Hugging Face Hub
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Manage Short Notes, Question JSONs, Videos, and audit linked vs unlinked Hugging Face files
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={() => onNavigate('questions')}
            className="inline-flex items-center justify-center min-h-[40px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap transition-colors"
          >
            Question Bank
          </button>
          <button
            type="button"
            onClick={refreshAll}
            disabled={loading || hfLoading}
            aria-label="Refresh content and Hugging Face"
            className="inline-flex items-center justify-center min-h-[40px] min-w-[40px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition-colors"
          >
            <RefreshCw
              className={`w-4 h-4 ${loading || hfLoading ? 'animate-spin' : ''}`}
            />
          </button>
          <button
            type="button"
            onClick={() => openCreate()}
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>Add Content</span>
          </button>
        </div>
      </div>

      {/* Notices */}
      {notice && (
        <div
          role="status"
          className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 px-4 py-2.5 text-xs font-medium text-emerald-800 dark:text-emerald-200 flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 px-4 py-3 text-xs sm:text-sm text-red-700 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {/* 4-Column Flat Hairline KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800 overflow-hidden">
        <button
          type="button"
          onClick={() => setViewMode('list')}
          className="p-4 text-left border-r lg:border-r-0 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
        >
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            DB Assets
          </div>
          <div className="mt-1.5 font-display text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {items.length.toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {assetBreakdownLabel}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setViewMode('hf');
            setHfLinkFilter('linked');
          }}
          className="p-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
        >
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Live HF Questions (Linked)
          </div>
          <div className="mt-1.5 font-display text-2xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
            {hfLoading && !hfOverview
              ? '—'
              : (hfOverview?.dbLinkedQuestions ?? 0).toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {hfOverview
              ? `${hfOverview.linkedCount} files linked in DB`
              : 'Scanning repo...'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setViewMode('hf');
            setHfLinkFilter('unlinked');
          }}
          className="p-4 text-left border-r lg:border-r-0 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
        >
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Unlinked HF Files
          </div>
          <div
            className={`mt-1.5 font-display text-2xl font-bold tabular-nums ${
              (hfOverview?.unlinkedCount ?? 0) > 0
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {hfLoading && !hfOverview
              ? '—'
              : (hfOverview?.unlinkedCount ?? 0).toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {hfOverview
              ? `${hfOverview.unlinkedQuestions.toLocaleString()} Q not yet in DB`
              : 'Not in DB'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setViewMode('matrix')}
          className="p-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
        >
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Missing Unit Slots
          </div>
          <div
            className={`mt-1.5 font-display text-2xl font-bold tabular-nums ${
              missingSlotCount > 0
                ? 'text-slate-900 dark:text-slate-100'
                : 'text-emerald-700 dark:text-emerald-400'
            }`}
          >
            {missingSlotCount.toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Across {matrixRows.length} active {matrixRows.length === 1 ? 'unit' : 'units'}
          </div>
        </button>
      </div>

      {/* Underline Workspace Tabs */}
      <div className="border-b border-slate-200 dark:border-slate-800 flex items-center gap-6 overflow-x-auto no-scrollbar">
        {[
          {id: 'coverage' as const, label: 'Coverage Map (G · S · U)'},
          {id: 'matrix' as const, label: `Health Matrix (${matrixRows.length})`},
          {id: 'list' as const, label: `All Assets (${items.length})`},
          {
            id: 'hf' as const,
            label: `Hugging Face Sync${hfOverview ? ` (${hfOverview.totalFiles})` : ''}`,
          },
        ].map((tab) => {
          const active = viewMode === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setViewMode(tab.id)}
              className={`relative pb-3 text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors ${
                active
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {tab.label}
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute left-0 right-0 bottom-0 h-0.5 bg-emerald-600 dark:bg-emerald-400"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* ==================== TAB 0: COVERAGE MAP (GRADE -> SUBJECT -> UNIT) ==================== */}
      {viewMode === 'coverage' && (
        <CurriculumCoveragePanel
          items={allItems.length > 0 ? allItems : items}
          hfOverview={hfOverview}
          loading={loading}
          onOpenCreate={(preset) => openCreate(preset)}
          onOpenEdit={(item) => openEdit(item)}
          onOpenNotePreview={(item) => openShortNotePreview(item)}
          onOpenHfNotePreview={(f) =>
            setPreviewNote({
              title: buildTitleFromHfFile(f),
              url: f.url,
              downloadUrl: f.url,
              grade: f.grade,
              subject: normalizeSubjectName(f.subject) || f.subject,
              unit: f.unit_number,
            })
          }
          onOpenCreateFromHfFile={(f) => openCreateFromHfFile(f)}
          onNavigate={onNavigate}
        />
      )}

      {/* Filters for DB Matrix / List views */}
      {(viewMode === 'matrix' || viewMode === 'list') && (
        <div className="space-y-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search title, subject, summary, or link..."
              className="w-full min-h-[42px] pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
            />
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            <select
              aria-label="Filter by grade"
              value={gradeFilter}
              onChange={(e) => setGradeFilter(e.target.value)}
              className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs sm:text-sm"
            >
              <option value="all">All Grades</option>
              <option value="9">Grade 9</option>
              <option value="10">Grade 10</option>
              <option value="11">Grade 11</option>
              <option value="12">Grade 12</option>
            </select>
            <select
              aria-label="Filter by subject"
              value={subjectFilter}
              onChange={(e) => setSubjectFilter(e.target.value)}
              className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs sm:text-sm"
            >
              <option value="all">All Subjects</option>
              {availableSubjects.map((sub) => (
                <option key={sub} value={sub}>
                  {sub}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by unit"
              value={unitFilter}
              onChange={(e) => setUnitFilter(e.target.value)}
              className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs sm:text-sm"
            >
              <option value="all">All Units</option>
              {availableUnits.map((u) => (
                <option key={u} value={String(u)}>
                  Unit {u}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by content type"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs sm:text-sm"
            >
              <option value="all">All Types</option>
              <option value="short_note">Short Notes</option>
              <option value="question_json">Question JSON</option>
              <option value="entrance_json">Entrance JSON</option>
              <option value="video">Video Lessons</option>
              <option value="motivation">Motivation</option>
              <option value="how_to_start">How To Start</option>
            </select>
          </div>
        </div>
      )}

      {/* ==================== TAB 1: HEALTH MATRIX ==================== */}
      {viewMode === 'matrix' && (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          {loading && items.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              Scanning curriculum units...
            </div>
          ) : matrixRows.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                No curriculum records match the current filters.
              </p>
              <button
                type="button"
                onClick={() => openCreate()}
                className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
              >
                <Plus className="w-4 h-4" />
                <span>Add Curriculum Asset</span>
              </button>
            </div>
          ) : (
            <>
              {/* Mobile Cards */}
              <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800">
                {matrixRows.map((row) => {
                  const primaryNote = row.shortNotes[0];
                  const primaryQ = row.questions[0];
                  const primaryVid = row.videos[0];
                  const qCount =
                    row.hfQuestionTotal > 0
                      ? row.hfQuestionTotal
                      : primaryQ?.parsed_questions?.total || 0;
                  return (
                    <div key={row.key} className="p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                          Grade {row.grade} · {row.subject}
                        </div>
                        <span className="font-mono text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                          Unit {row.unit_number}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-xs">
                        <div>
                          <div className="text-slate-400 dark:text-slate-500">Notes</div>
                          {primaryNote ? (
                            <button
                              type="button"
                              onClick={() => openShortNotePreview(primaryNote)}
                              className="mt-1 inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>
                                {row.shortNotes.length > 1
                                  ? `Read (${row.shortNotes.length})`
                                  : 'Read Note'}
                              </span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                openCreate({
                                  grade: row.grade,
                                  subject: row.subject,
                                  unit_number: row.unit_number,
                                  content_type: 'short_note',
                                  title: `Grade ${row.grade} ${row.subject} Unit ${row.unit_number} Notes`,
                                })
                              }
                              className="mt-1 inline-flex items-center gap-1 text-red-600 dark:text-red-400 font-medium"
                            >
                              <AlertCircle className="w-3.5 h-3.5" />
                              <span>+ Add</span>
                            </button>
                          )}
                        </div>
                        <div>
                          <div className="text-slate-400 dark:text-slate-500">Questions</div>
                          {primaryQ ? (
                            <button
                              type="button"
                              onClick={() => openEdit(primaryQ)}
                              className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums"
                            >
                              {qCount > 0 ? `${qCount} Q` : 'Linked'}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                openCreate({
                                  grade: row.grade,
                                  subject: row.subject,
                                  unit_number: row.unit_number,
                                  content_type: 'question_json',
                                  title: `Grade ${row.grade} ${row.subject} Unit ${row.unit_number} Questions`,
                                })
                              }
                              className="mt-1 text-slate-500 hover:text-emerald-600 font-medium"
                            >
                              + Add
                            </button>
                          )}
                        </div>
                        <div>
                          <div className="text-slate-400 dark:text-slate-500">Video</div>
                          {primaryVid ? (
                            <button
                              type="button"
                              onClick={() => openEdit(primaryVid)}
                              className="mt-1 text-violet-700 dark:text-violet-400 font-medium"
                            >
                              {row.videos.length > 1
                                ? `${row.videos.length} parts`
                                : 'Ready'}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                openCreate({
                                  grade: row.grade,
                                  subject: row.subject,
                                  unit_number: row.unit_number,
                                  content_type: 'video',
                                  title: `Grade ${row.grade} ${row.subject} Unit ${row.unit_number} Video`,
                                })
                              }
                              className="mt-1 text-slate-500 hover:text-emerald-600 font-medium"
                            >
                              + Add
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-4">Grade</th>
                      <th className="py-3 px-4">Subject</th>
                      <th className="py-3 px-4">Unit</th>
                      <th className="py-3 px-4">Short Note PDF</th>
                      <th className="py-3 px-4">Questions (Live HF Count)</th>
                      <th className="py-3 px-4">Video Lessons</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                    {matrixRows.map((row) => {
                      const primaryNote = row.shortNotes[0];
                      const primaryQ = row.questions[0];
                      const primaryVid = row.videos[0];
                      const qCount =
                        row.hfQuestionTotal > 0
                          ? row.hfQuestionTotal
                          : primaryQ?.parsed_questions?.total || 0;
                      const pCount =
                        row.hfQuestionTotal > 0
                          ? row.hfPracticeTotal
                          : primaryQ?.parsed_questions?.practice || 0;
                      const eCount =
                        row.hfQuestionTotal > 0
                          ? row.hfExamTotal
                          : primaryQ?.parsed_questions?.exam || 0;
                      return (
                        <tr
                          key={row.key}
                          className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="py-3 px-4 font-mono text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-300">
                            G{row.grade}
                          </td>
                          <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">
                            {row.subject}
                          </td>
                          <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                            Unit {row.unit_number}
                          </td>
                          <td className="py-3 px-4">
                            {primaryNote ? (
                              <button
                                type="button"
                                onClick={() => openShortNotePreview(primaryNote)}
                                className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>
                                  {row.shortNotes.length > 1
                                    ? `Read (${row.shortNotes.length} Notes)`
                                    : primaryNote.is_active
                                      ? 'Open PDF'
                                      : 'Open Hidden PDF'}
                                </span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  openCreate({
                                    grade: row.grade,
                                    subject: row.subject,
                                    unit_number: row.unit_number,
                                    content_type: 'short_note',
                                    title: `Grade ${row.grade} ${row.subject} Unit ${row.unit_number} Notes`,
                                  })
                                }
                                className="inline-flex items-center gap-1.5 text-xs font-medium text-red-600 dark:text-red-400 hover:underline"
                              >
                                <AlertCircle className="w-3.5 h-3.5" />
                                <span>Missing (+ Add)</span>
                              </button>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            {primaryQ ? (
                              <button
                                type="button"
                                onClick={() => openEdit(primaryQ)}
                                className="inline-flex items-center gap-1.5 text-xs font-mono text-slate-900 dark:text-slate-100 hover:underline tabular-nums"
                              >
                                <FileJson className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                                <span>
                                  {qCount > 0
                                    ? `${qCount} Q (${pCount}P / ${eCount}E)`
                                    : `${row.questions.length} JSON linked`}
                                </span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  openCreate({
                                    grade: row.grade,
                                    subject: row.subject,
                                    unit_number: row.unit_number,
                                    content_type: 'question_json',
                                    title: `Grade ${row.grade} ${row.subject} Unit ${row.unit_number} Questions`,
                                  })
                                }
                                className="text-xs text-slate-400 hover:text-emerald-600 hover:underline"
                              >
                                + Add JSON
                              </button>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            {primaryVid ? (
                              <button
                                type="button"
                                onClick={() => openEdit(primaryVid)}
                                className="inline-flex items-center gap-1.5 text-xs font-medium text-violet-700 dark:text-violet-400 hover:underline"
                              >
                                <Film className="w-3.5 h-3.5" />
                                <span>
                                  {row.videos.length > 1
                                    ? `${row.videos.length} Videos`
                                    : primaryVid.duration_text || 'Stream Ready'}
                                </span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  openCreate({
                                    grade: row.grade,
                                    subject: row.subject,
                                    unit_number: row.unit_number,
                                    content_type: 'video',
                                    title: `Grade ${row.grade} ${row.subject} Unit ${row.unit_number} Video`,
                                  })
                                }
                                className="text-xs text-slate-400 hover:text-violet-600 hover:underline"
                              >
                                + Add Video
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* ==================== TAB 2: ALL DB ASSETS ==================== */}
      {viewMode === 'list' && (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          {loading && items.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              Loading database assets...
            </div>
          ) : items.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              No curriculum records found for your current filters.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {items.map((item) => {
                const meta = CONTENT_TYPE_META[item.content_type] || {
                  label: item.content_type,
                  short: item.content_type,
                  colorClass: 'text-slate-600 dark:text-slate-400',
                };
                const itemHasHf =
                  isHfUrl(item.file_url) ||
                  isHfUrl(item.pdf_url) ||
                  isHfUrl(item.questions_url) ||
                  isHfUrl(item.video_url);
                const confirming = confirmDbDeleteId === item.id;
                const openUrl =
                  item.pdf_url ||
                  item.questions_url ||
                  item.video_url ||
                  item.play_link ||
                  item.file_url;

                return (
                  <div
                    key={item.id}
                    className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                        <span className="truncate">{item.title}</span>
                        {!item.is_active && (
                          <span className="text-xs font-medium text-amber-700 dark:text-amber-400">
                            · Hidden
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-mono font-medium text-slate-700 dark:text-slate-300 tabular-nums">
                          G{item.grade}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{item.subject}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          Unit {item.unit_number ?? item.unit}
                          {item.part_number > 1 ? ` · Part ${item.part_number}` : ''}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className={`font-medium ${meta.colorClass}`}>
                          {meta.short}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{formatStreamLabel(item.stream)}</span>
                        {item.duration_text && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">{item.duration_text}</span>
                          </>
                        )}
                        {item.parsed_questions && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-medium">
                              {item.parsed_questions.total} Q ({item.parsed_questions.practice}P /{' '}
                              {item.parsed_questions.exam}E)
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {confirming ? (
                        <div className="flex flex-wrap items-center gap-2">
                          {itemHasHf && hfOverview?.hasWriteToken && (
                            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={dbDeleteHfToo}
                                onChange={(e) => setDbDeleteHfToo(e.target.checked)}
                                className="accent-red-600"
                              />
                              <span>Also delete from HF</span>
                            </label>
                          )}
                          <button
                            type="button"
                            disabled={deletingDbId === item.id}
                            onClick={() => handleDeleteDbItem(item, dbDeleteHfToo)}
                            className="min-h-[36px] px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold disabled:opacity-50"
                          >
                            {deletingDbId === item.id ? 'Deleting...' : 'Confirm Delete'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDbDeleteId(null);
                              setDbDeleteHfToo(false);
                            }}
                            className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <>
                          {item.content_type === 'short_note' && openUrl && (
                            <button
                              type="button"
                              onClick={() => openShortNotePreview(item)}
                              className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/60"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Read</span>
                            </button>
                          )}
                          {openUrl && isSafeHttpUrl(openUrl) && (
                            <a
                              href={openUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label="Open resource URL"
                              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => handleToggleActive(item)}
                            className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            {item.is_active ? 'Hide' : 'Show'}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(item)}
                            aria-label="Edit item"
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-200"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDbDeleteId(item.id);
                              setDbDeleteHfToo(false);
                            }}
                            aria-label="Delete item"
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:border-red-200 dark:hover:border-red-900"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 3: HUGGING FACE SYNC & EXPLORER ==================== */}
      {viewMode === 'hf' && (
        <div className="space-y-4">
          {hfError && (
            <div
              role="alert"
              className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 px-4 py-3 text-xs text-red-700 dark:text-red-300"
            >
              {hfError}
            </div>
          )}

          {/* Repo Status Strip */}
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <Cloud className="w-3.5 h-3.5" />
                <span>Hugging Face Dataset Repository</span>
              </div>
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <span className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 break-all">
                  {hfOverview?.repo || 'schoolpage/ethio-concept-media'}
                </span>
                <span
                  className={`text-xs font-medium ${
                    hfOverview?.repoReachable
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {hfLoading && !hfOverview
                    ? 'Scanning...'
                    : hfOverview?.repoReachable
                      ? 'Live Repo Connected'
                      : 'DB Link Fallback'}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {hfOverview?.repoError
                  ? hfOverview.repoError
                  : hfOverview?.hasWriteToken
                    ? 'Write token configured server-side — direct delete from Hugging Face enabled.'
                    : 'Read-only mode. Set HF_TOKEN (write token) in Vercel env vars to delete files directly from Hugging Face.'}
              </p>
            </div>
            <button
              type="button"
              onClick={loadHfOverview}
              disabled={hfLoading}
              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${hfLoading ? 'animate-spin' : ''}`} />
              <span>Rescan Repo</span>
            </button>
          </div>

          {/* Grade · Subject · Unit Live Breakdown */}
          {hfOverview && hfOverview.unitBreakdown && hfOverview.unitBreakdown.length > 0 && (
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="px-4 sm:px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Question Counts by Grade · Subject · Unit
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Cross-checked between Hugging Face files and Supabase learning_contents links
                  </p>
                </div>
                <span className="font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                  {hfOverview.totalQuestions.toLocaleString()} total Q ({hfOverview.practiceCount}P / {hfOverview.examCount}E)
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-4">Grade · Subject · Unit</th>
                      <th className="py-2.5 px-4 text-right">Total Q</th>
                      <th className="py-2.5 px-4 text-right">Practice</th>
                      <th className="py-2.5 px-4 text-right">Exam</th>
                      <th className="py-2.5 px-4 text-right">Notes</th>
                      <th className="py-2.5 px-4 text-right">Videos</th>
                      <th className="py-2.5 px-4 text-right">DB / Unlinked</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs sm:text-sm">
                    {hfOverview.unitBreakdown.map((u) => (
                      <tr
                        key={u.key}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                      >
                        <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          <span className="font-mono text-xs text-slate-500 dark:text-slate-400 mr-1.5">
                            G{u.grade}
                          </span>
                          {u.subject}
                          <span className="font-mono text-xs text-slate-500 dark:text-slate-400 ml-1.5">
                            · U{u.unit_number}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          {u.totalQuestions.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                          {u.practiceCount.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                          {u.examCount.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-sky-700 dark:text-sky-400">
                          {u.shortNotesCount}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-violet-700 dark:text-violet-400">
                          {u.videosCount}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                          <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                            {u.dbLinkedCount} in DB
                          </span>
                          {u.hfUnlinkedCount > 0 && (
                            <span className="text-amber-700 dark:text-amber-400 ml-1.5">
                              / {u.hfUnlinkedCount} new
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Explorer Filters */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 self-start">
              {[
                {id: 'all' as const, label: `All (${hfOverview?.totalFiles ?? 0})`},
                {id: 'linked' as const, label: `In DB (${hfOverview?.linkedCount ?? 0})`},
                {
                  id: 'unlinked' as const,
                  label: `Not in DB (${hfOverview?.unlinkedCount ?? 0})`,
                },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setHfLinkFilter(opt.id)}
                  className={`min-h-[34px] px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap tabular-nums ${
                    hfLinkFilter === opt.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 flex-1 lg:max-w-lg">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={hfSearch}
                  onChange={(e) => setHfSearch(e.target.value)}
                  placeholder="Filter file path or subject..."
                  className="w-full min-h-[40px] pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm"
                />
              </div>
              <select
                aria-label="Filter by HF file type"
                value={hfKindFilter}
                onChange={(e) => setHfKindFilter(e.target.value)}
                className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm"
              >
                <option value="all">All File Types</option>
                <option value="question_json">Question JSON</option>
                <option value="entrance_json">Entrance JSON</option>
                <option value="short_note">Short Note PDF</option>
                <option value="video">Video Files</option>
                <option value="other">Other Files</option>
              </select>
            </div>
          </div>

          {/* HF Files Table */}
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            {hfLoading && !hfOverview ? (
              <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                Scanning Hugging Face dataset repository...
              </div>
            ) : filteredHfFiles.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                No Hugging Face files match the current filter.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredHfFiles.map((f) => {
                  const targetPath = f.hfPath || f.path;
                  const confirming = confirmHfDeletePath === targetPath;
                  const isJson =
                    f.fileKind === 'question_json' || f.fileKind === 'entrance_json';
                  const KindIcon =
                    f.fileKind === 'short_note'
                      ? FileText
                      : isJson
                        ? FileJson
                        : f.fileKind === 'video'
                          ? Film
                          : BookOpen;

                  return (
                    <div
                      key={`${f.url}-${f.path}`}
                      className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-start gap-2 min-w-0">
                          <KindIcon className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <div className="font-mono text-xs sm:text-sm font-medium text-slate-900 dark:text-slate-100 break-all">
                              {f.path}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                              <span
                                className={`inline-flex items-center gap-1 font-semibold ${
                                  f.inDatabase
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-amber-700 dark:text-amber-400'
                                }`}
                              >
                                {f.inDatabase ? (
                                  <>
                                    <Link2 className="w-3 h-3" />
                                    <span>In DB</span>
                                  </>
                                ) : (
                                  <>
                                    <Unlink className="w-3 h-3" />
                                    <span>Not in DB</span>
                                  </>
                                )}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums">
                                {f.grade ? `G${f.grade}` : 'G—'} ·{' '}
                                {normalizeSubjectName(f.subject) || 'No subject'}
                                {f.unit_number ? ` · U${f.unit_number}` : ''}
                                {f.part_number && f.part_number > 1 ? ` · P${f.part_number}` : ''}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>{formatBytes(f.size)}</span>
                              {f.total > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                                    {f.total.toLocaleString()} Q ({f.practice}P / {f.exam}E)
                                  </span>
                                </>
                              )}
                              {f.dbTitle && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="truncate max-w-[200px] text-slate-600 dark:text-slate-300">
                                    {f.dbTitle}
                                  </span>
                                </>
                              )}
                              {f.error && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-red-600 dark:text-red-400">
                                    {f.error}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {confirming ? (
                          <div className="flex flex-wrap items-center gap-2">
                            {f.inDatabase && f.dbContentId && (
                              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={hfDeleteDbToo}
                                  onChange={(e) => setHfDeleteDbToo(e.target.checked)}
                                  className="accent-red-600"
                                />
                                <span>Also remove DB link</span>
                              </label>
                            )}
                            <button
                              type="button"
                              disabled={deletingHfPath === targetPath}
                              onClick={() => handleDeleteHfFile(f, hfDeleteDbToo)}
                              className="min-h-[36px] px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold disabled:opacity-50"
                            >
                              {deletingHfPath === targetPath ? 'Deleting...' : 'Delete from HF'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmHfDeletePath(null);
                                setHfDeleteDbToo(false);
                              }}
                              className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <>
                            {!f.inDatabase ? (
                              <button
                                type="button"
                                onClick={() => openCreateFromHfFile(f)}
                                className="inline-flex items-center gap-1 min-h-[36px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>Add to DB</span>
                              </button>
                            ) : (
                              f.dbContentId && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const match = items.find((i) => i.id === f.dbContentId);
                                    if (match) openEdit(match);
                                  }}
                                  className="inline-flex items-center gap-1 min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                  <span>Edit DB</span>
                                </button>
                              )
                            )}
                            {f.fileKind === 'short_note' && isSafeHttpUrl(f.url) && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewNote({
                                    title: buildTitleFromHfFile(f),
                                    url: f.url,
                                    downloadUrl: f.url,
                                    grade: f.grade,
                                    subject: normalizeSubjectName(f.subject) || f.subject,
                                    unit: f.unit_number,
                                  })
                                }
                                className="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-lg border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100/70 whitespace-nowrap"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>Read PDF</span>
                              </button>
                            )}
                            {isJson && (
                              <button
                                type="button"
                                onClick={() => onNavigate('questions')}
                                className="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap"
                              >
                                <Sparkles className="w-3.5 h-3.5" />
                                <span>Bank</span>
                              </button>
                            )}
                            {isSafeHttpUrl(f.url) && (
                              <a
                                href={f.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label="Open Hugging Face file"
                                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            )}
                            {f.onHuggingFace && (
                              <button
                                type="button"
                                disabled={!hfOverview?.hasWriteToken}
                                title={
                                  hfOverview?.hasWriteToken
                                    ? 'Delete file from Hugging Face dataset'
                                    : 'Configure HF_TOKEN (write token) on server to delete from HF'
                                }
                                onClick={() => {
                                  setConfirmHfDeletePath(targetPath);
                                  setHfDeleteDbToo(false);
                                }}
                                aria-label="Delete from Hugging Face"
                                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:border-red-200 dark:hover:border-red-900 disabled:opacity-40"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== ADD / EDIT CONTENT MODAL ==================== */}
      <BottomSheetModal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingId ? 'Edit Curriculum Asset' : 'Add Curriculum Asset'}
        subtitle="Full schema for Short Note PDFs, Question/Entrance JSONs, and Video Lessons"
      >
        <form onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div className="rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 px-3.5 py-2.5 text-xs sm:text-sm text-red-700 dark:text-red-300">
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
              className="w-full min-h-[42px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm"
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Grade
              </label>
              <select
                value={form.grade}
                onChange={(e) => {
                  const nextGrade = Number(e.target.value);
                  const validSubs = getSubjectsForGrade(nextGrade);
                  const nextSub = validSubs.includes(normalizeSubjectName(form.subject))
                    ? form.subject
                    : validSubs[0] || form.subject;
                  const maxUnits = getCurriculumUnits(nextSub, nextGrade).length || 17;
                  setForm({
                    ...form,
                    grade: nextGrade,
                    subject: nextSub,
                    unit_number: Math.min(form.unit_number, maxUnits),
                  });
                }}
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm"
              >
                <option value={9}>Grade 9</option>
                <option value={10}>Grade 10</option>
                <option value={11}>Grade 11</option>
                <option value={12}>Grade 12</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Unit #
              </label>
              {modalUnits.length > 0 ? (
                <select
                  value={form.unit_number}
                  onChange={(e) =>
                    setForm({...form, unit_number: Number(e.target.value)})
                  }
                  className="w-full min-h-[42px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs sm:text-sm"
                >
                  {modalUnits.map((u) => (
                    <option key={u.unitNumber} value={u.unitNumber}>
                      U{u.unitNumber}: {u.enUnit.replace(/^Unit\s+\d+:\s*/i, '')}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="number"
                  min={1}
                  required
                  value={form.unit_number}
                  onChange={(e) =>
                    setForm({...form, unit_number: Number(e.target.value)})
                  }
                  className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm font-mono"
                />
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Part #
              </label>
              <input
                type="number"
                min={1}
                value={form.part_number}
                onChange={(e) =>
                  setForm({...form, part_number: Number(e.target.value)})
                }
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Stream
              </label>
              <select
                value={form.stream}
                onChange={(e) => setForm({...form, stream: e.target.value})}
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm"
              >
                {STREAM_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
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
                list="contents-subject-list"
                value={form.subject}
                onChange={(e) => setForm({...form, subject: e.target.value})}
                placeholder="Mathematics, Physics, Biology..."
                className="w-full min-h-[42px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm"
              />
              <datalist id="contents-subject-list">
                {Array.from(new Set([...modalSubjects, ...SUBJECT_SUGGESTIONS])).map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Content Type
              </label>
              <select
                value={form.content_type}
                onChange={(e) => setForm({...form, content_type: e.target.value})}
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm"
              >
                <option value="short_note">Short Note PDF</option>
                <option value="question_json">Question JSON</option>
                <option value="entrance_json">Entrance Exam JSON</option>
                <option value="video">Video Lesson</option>
                <option value="motivation">Motivation Video</option>
                <option value="how_to_start">How To Start</option>
              </select>
            </div>
          </div>

          {/* Primary URL field tailored to content_type */}
          {form.content_type === 'short_note' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                PDF URL (pdf_url)
              </label>
              <input
                type="url"
                value={form.pdf_url || form.file_url}
                onChange={(e) =>
                  setForm({
                    ...form,
                    pdf_url: e.target.value,
                    file_url: e.target.value,
                  })
                }
                placeholder="https://huggingface.co/datasets/.../notes.pdf"
                className="w-full min-h-[42px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs font-mono"
              />
            </div>
          )}

          {isQuestionType(form.content_type) && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Questions JSON URL (questions_url)
              </label>
              <input
                type="url"
                value={form.questions_url || form.file_url}
                onChange={(e) =>
                  setForm({
                    ...form,
                    questions_url: e.target.value,
                    file_url: e.target.value,
                  })
                }
                placeholder="https://huggingface.co/datasets/.../questions.json"
                className="w-full min-h-[42px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs font-mono"
              />
            </div>
          )}

          {isVideoType(form.content_type) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Video URL (video_url)
                </label>
                <input
                  type="url"
                  value={form.video_url || form.file_url}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      video_url: e.target.value,
                      file_url: e.target.value,
                    })
                  }
                  placeholder="https://huggingface.co/datasets/.../lesson.mp4"
                  className="w-full min-h-[42px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Video Category (video_type)
                </label>
                <select
                  value={form.video_type}
                  onChange={(e) => setForm({...form, video_type: e.target.value})}
                  className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm"
                >
                  <option value="curriculum">Curriculum</option>
                  <option value="motivation">Motivation</option>
                  <option value="how_to_start">How To Start</option>
                  <option value="review">Exam Review</option>
                </select>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Summary (Short Note / Preview)
              </label>
              <input
                type="text"
                value={form.summary}
                onChange={(e) => setForm({...form, summary: e.target.value})}
                placeholder="Brief topic overview..."
                className="w-full min-h-[42px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Description / Question Count
              </label>
              <input
                type="text"
                value={form.description}
                onChange={(e) => setForm({...form, description: e.target.value})}
                placeholder="e.g. 50 questions: 40 practice, 10 exam"
                className="w-full min-h-[42px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
          </div>

          {/* Expandable Extra Media & Schema Fields */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-50/70 dark:bg-slate-900/60"
            >
              <span>Extra Media &amp; Advanced Schema Fields</span>
              {showAdvanced ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </button>
            {showAdvanced && (
              <div className="p-3.5 space-y-3 border-t border-slate-200 dark:border-slate-800">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Play Link (play_link)
                    </label>
                    <input
                      type="url"
                      value={form.play_link}
                      onChange={(e) => setForm({...form, play_link: e.target.value})}
                      className="w-full min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Download URL (download_url)
                    </label>
                    <input
                      type="url"
                      value={form.download_url}
                      onChange={(e) =>
                        setForm({...form, download_url: e.target.value})
                      }
                      className="w-full min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      YouTube Video ID
                    </label>
                    <input
                      type="text"
                      value={form.youtube_video_id}
                      onChange={(e) =>
                        setForm({...form, youtube_video_id: e.target.value})
                      }
                      placeholder="dQw4w9WgXcQ"
                      className="w-full min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Duration (duration_text)
                    </label>
                    <input
                      type="text"
                      value={form.duration_text}
                      onChange={(e) =>
                        setForm({...form, duration_text: e.target.value})
                      }
                      placeholder="18:45"
                      className="w-full min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Thumbnail URL
                    </label>
                    <input
                      type="url"
                      value={form.thumbnail_url}
                      onChange={(e) =>
                        setForm({...form, thumbnail_url: e.target.value})
                      }
                      className="w-full min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Order Index
                    </label>
                    <input
                      type="number"
                      value={form.order_index}
                      onChange={(e) =>
                        setForm({...form, order_index: Number(e.target.value)})
                      }
                      className="w-full min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs font-mono"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Cover Image URL
                  </label>
                  <input
                    type="url"
                    value={form.cover_image_url}
                    onChange={(e) =>
                      setForm({...form, cover_image_url: e.target.value})
                    }
                    className="w-full min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs font-mono"
                  />
                </div>
              </div>
            )}
          </div>

          <label className="flex items-center gap-2.5 min-h-[38px] cursor-pointer">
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

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
            {editingItem ? (
              modalDeleteConfirm ? (
                <div className="flex flex-wrap items-center gap-2">
                  {editingHasHfUrl && hfOverview?.hasWriteToken && (
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={modalDeleteHfToo}
                        onChange={(e) => setModalDeleteHfToo(e.target.checked)}
                        className="accent-red-600"
                      />
                      <span>Also delete HF file</span>
                    </label>
                  )}
                  <button
                    type="button"
                    disabled={deletingModal}
                    onClick={() =>
                      handleDeleteDbItem(editingItem, modalDeleteHfToo, true)
                    }
                    className="min-h-[40px] px-3.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    {deletingModal ? 'Deleting...' : 'Confirm Delete'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setModalDeleteConfirm(false)}
                    className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setModalDeleteConfirm(true)}
                  className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-lg border border-red-300 dark:border-red-900 text-red-700 dark:text-red-400 text-xs font-semibold hover:bg-red-50 dark:hover:bg-red-950/30"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Delete Item</span>
                </button>
              )
            ) : (
              <div />
            )}

            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] px-5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-semibold"
            >
              {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Create Asset'}
            </button>
          </div>
        </form>
      </BottomSheetModal>

      {/* ==================== SHORT NOTE PDF READER MODAL ==================== */}
      <BottomSheetModal
        open={Boolean(previewNote)}
        onClose={() => setPreviewNote(null)}
        title={previewNote?.title || 'Short Note Reader'}
        subtitle={
          previewNote
            ? [
                previewNote.grade ? `Grade ${previewNote.grade}` : null,
                previewNote.subject || null,
                previewNote.unit ? `Unit ${previewNote.unit}` : null,
              ]
                .filter(Boolean)
                .join(' · ')
            : undefined
        }
      >
        {previewNote && (
          <div className="space-y-4">
            {previewNote.summary && (
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                {previewNote.summary}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {isSafeHttpUrl(previewNote.url) && (
                  <a
                    href={previewNote.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open Full PDF</span>
                  </a>
                )}
                {previewNote.downloadUrl && isSafeHttpUrl(previewNote.downloadUrl) && (
                  <a
                    href={previewNote.downloadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    download
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download</span>
                  </a>
                )}
              </div>
              {previewNote.item && (
                <button
                  type="button"
                  onClick={() => {
                    const target = previewNote.item!;
                    setPreviewNote(null);
                    openEdit(target);
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Edit</span>
                </button>
              )}
            </div>

            {isSafeHttpUrl(previewNote.url) ? (
              <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 h-[62vh] min-h-[380px]">
                <iframe
                  title={previewNote.title}
                  src={getPdfEmbedUrl(previewNote.url)}
                  className="w-full h-full border-0"
                  sandbox="allow-same-origin allow-scripts allow-popups"
                />
              </div>
            ) : (
              <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 p-4 text-xs text-amber-800 dark:text-amber-300">
                This short note does not have a valid http(s) PDF link yet.
              </div>
            )}
          </div>
        )}
      </BottomSheetModal>
    </div>
  );
};
