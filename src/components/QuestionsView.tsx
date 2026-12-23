import React, {
  memo,
  startTransition,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CloudUpload,
  Code2,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  FileUp,
  Link2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Unlink,
  Upload,
} from 'lucide-react';
import {apiRequest, getAuthToken} from '../lib/api';
import {
  CURRICULUM_SUBJECTS,
  STREAM_OPTIONS,
  formatStreamLabel,
  getCurriculumUnits,
  getCurriculumUnitTitle,
  getOfficialGradeUnitCount,
  getSubjectsForGrade,
  getUnitNumbersFor,
  matchesStreamFilter,
  normalizeSubjectName,
} from '../lib/curriculum';
import {
  ENTRANCE_EXAM_SAMPLES,
  PRACTICE_QUIZ_SAMPLES,
  buildPracticeSampleItems,
  buildSampleJsonText,
  downloadQuestionsAsCsv,
  downloadQuestionsAsExcel,
  downloadQuestionsAsJson,
  isFillBlankQuestion,
  isTrueFalseQuestion,
  parseMultipleQuestionFiles,
  parseQuestionsFromJsonObject,
  rebuildMultiFileSummary,
  resolveQuestionType,
  type ParsedFileEntry,
  type ParsedImportResult,
  type ParsedQuestionDraft,
  type SampleJsonMode,
} from '../lib/questionIO';
import type {
  AdminTab,
  GradeQuestionSummary,
  HuggingFaceFileStat,
  HuggingFaceOverview,
  QuestionItem,
  QuestionPackSummary,
  QuestionUnitStat,
} from '../types/admin';
import {BottomSheetModal} from './BottomSheetModal';

interface QuestionsViewProps {
  onNavigate?: (tab: AdminTab) => void;
}

interface OverallQuestionCounts {
  total: number;
  practice: number;
  exam: number;
  packsCount: number;
  subjectsCount: number;
  failedPacksCount?: number;
  expectedTotal?: number;
}

interface QuestionDiagnostics {
  failedPacksCount: number;
  failedPacks: Array<{
    id: string;
    title: string;
    grade: number;
    subject: string;
    unit_number: number;
    error?: string | null;
  }>;
  dbTableCount?: number;
}

interface QuestionsResponse {
  configured: boolean;
  demoMode?: boolean;
  hasWriteToken?: boolean;
  repo?: string;
  packs?: QuestionPackSummary[];
  totalPacks?: number;
  packOffset?: number;
  processedPacks?: number;
  hasMorePacks?: boolean;
  gradeBreakdown?: GradeQuestionSummary[];
  unitBreakdown?: QuestionUnitStat[];
  overallCounts?: OverallQuestionCounts;
  diagnostics?: QuestionDiagnostics;
  filteredTotal?: number;
  items: QuestionItem[];
}

interface BulkImportResponse {
  ok: boolean;
  inserted: number;
  skipped: number;
  packsUpdated?: number;
  storage?: string;
  errors?: Array<{row: number; message: string}>;
}

interface HfImportResponse {
  ok: boolean;
  sourceFile: string;
  total?: number;
  practice?: number;
  exam?: number;
  inserted?: number;
  storage?: string;
  items?: ParsedQuestionDraft[];
}

interface HfPushResponse {
  ok: boolean;
  repo: string;
  path: string;
  total: number;
  practice: number;
  exam: number;
  fileUrl: string;
  commitUrl: string;
}

type WorkspaceTab = 'bank' | 'huggingface' | 'io';

const PACK_FETCH_BATCH_SIZE = 20;

const EMPTY_FORM = {
  content_id: '',
  grade: 12,
  subject: 'Physics',
  unit: 1,
  stream: 'Natural',
  category: 'exam' as 'practice' | 'exam' | 'quiz',
  question_type: 'multiple_choice' as 'multiple_choice' | 'true_false' | 'fill_blank',
  exam_year: '2016',
  difficulty: 'medium' as 'easy' | 'medium' | 'hard',
  question_text: '',
  optionA: '',
  optionB: '',
  optionC: '',
  optionD: '',
  correct_answer: 'A' as string,
  explanation: '',
};

const QUESTION_MEMORY_CACHE_TTL_MS = 10 * 60_000;

interface QuestionsMemorySnapshot {
  token: string | null;
  savedAt: number;
  allQuestions: QuestionItem[];
  packs: QuestionPackSummary[];
  gradeBreakdown: GradeQuestionSummary[];
  unitBreakdown: QuestionUnitStat[];
  overallCounts: OverallQuestionCounts | null;
  diagnostics: QuestionDiagnostics | null;
  hasWriteToken: boolean;
  demoMode: boolean;
}

let questionsMemoryCache: QuestionsMemorySnapshot | null = null;

// Per-object WeakMap caches so filtering & aggregation never recompute lowercase strings or normalized subjects
const questionSearchIndex = new WeakMap<QuestionItem, string>();
const questionNormSubIndex = new WeakMap<QuestionItem, string>();

function getNormalizedQuestionSubject(item: QuestionItem): string {
  const cached = questionNormSubIndex.get(item);
  if (cached !== undefined) return cached;
  const norm = (normalizeSubjectName(item.subject) || item.subject || 'General').trim();
  questionNormSubIndex.set(item, norm);
  return norm;
}

function getQuestionSearchBlob(item: QuestionItem): string {
  const cached = questionSearchIndex.get(item);
  if (cached !== undefined) return cached;
  const blob =
    `${item.question_text} ${item.subject} ${item.explanation || ''} ${item.options.A} ${item.options.B} ${item.options.C} ${item.options.D}`.toLowerCase();
  questionSearchIndex.set(item, blob);
  return blob;
}

interface QuestionRowProps {
  item: QuestionItem;
  isExpanded: boolean;
  isConfirming: boolean;
  isChecked: boolean;
  isDeleting: boolean;
  onToggleSelect: (id: string) => void;
  onPreview: (id: string) => void;
  onToggleExpand: (id: string) => void;
  onEdit: (item: QuestionItem) => void;
  onRequestDelete: (id: string) => void;
  onCancelDelete: () => void;
  onConfirmDelete: (id: string) => void;
}

const QuestionRow = memo<QuestionRowProps>(
  ({
    item,
    isExpanded,
    isConfirming,
    isChecked,
    isDeleting,
    onToggleSelect,
    onPreview,
    onToggleExpand,
    onEdit,
    onRequestDelete,
    onCancelDelete,
    onConfirmDelete,
  }) => {
    const cleanSub = getNormalizedQuestionSubject(item) || 'No subject';
    const unitTitle = getCurriculumUnitTitle(cleanSub, item.grade, item.unit);
    const shortUnitTitle = unitTitle.replace(/^Unit\s+\d+:\s*/i, '');

    return (
      <div
        className={`transition-colors ${
          isChecked
            ? 'bg-emerald-50/50 dark:bg-emerald-950/20'
            : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
        }`}
      >
        <div className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="flex items-start gap-3 flex-1 min-w-0">
            <input
              type="checkbox"
              checked={isChecked}
              onChange={() => onToggleSelect(item.id)}
              aria-label="Select question"
              className="mt-1 w-4 h-4 accent-emerald-600 rounded shrink-0 cursor-pointer"
            />
            <button
              type="button"
              onClick={() => onPreview(item.id)}
              className="text-left flex-1 min-w-0 space-y-1.5"
            >
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-mono font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                  G{item.grade}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  {cleanSub}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  Unit {item.unit}
                  {shortUnitTitle && shortUnitTitle !== `Unit ${item.unit}`
                    ? ` (${shortUnitTitle})`
                    : ''}
                </span>
                <span aria-hidden="true">·</span>
                <span
                  className={
                    item.category === 'exam'
                      ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                      : 'font-medium text-slate-600 dark:text-slate-400'
                  }
                >
                  {item.category === 'exam'
                    ? `Entrance${item.exam_year ? ` ${item.exam_year}` : ''}`
                    : item.category === 'quiz'
                      ? 'Quiz'
                      : 'Practice'}
                </span>
                {isTrueFalseQuestion(item) && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono font-semibold text-amber-700 dark:text-amber-400">
                      T/F
                    </span>
                  </>
                )}
                {isFillBlankQuestion(item) && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono font-semibold text-sky-700 dark:text-sky-400">
                      Blank
                    </span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span>{formatStreamLabel(item.stream)}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                  Ans: {item.correct_answer}
                </span>
              </div>
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100 leading-snug line-clamp-2">
                {item.question_text}
              </p>
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-start">
            <button
              type="button"
              onClick={() => onPreview(item.id)}
              aria-label="Open question preview"
              title="Open & read question"
              className="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-lg border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/60"
            >
              <Eye className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">View</span>
            </button>
            <button
              type="button"
              onClick={() => onToggleExpand(item.id)}
              aria-label={isExpanded ? 'Collapse preview' : 'Expand options'}
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {isExpanded ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </button>
            <button
              type="button"
              onClick={() => onEdit(item)}
              aria-label="Edit question"
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Edit3 className="w-3.5 h-3.5" />
            </button>
            {isConfirming ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => onConfirmDelete(item.id)}
                  className="min-h-[36px] px-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {isDeleting ? '...' : 'Confirm'}
                </button>
                <button
                  type="button"
                  onClick={onCancelDelete}
                  className="min-h-[36px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => onRequestDelete(item.id)}
                aria-label="Delete question"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:border-red-200 dark:hover:border-red-900"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {isExpanded && (
          <div className="px-4 pb-4 pt-1 border-t border-slate-100 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-950/40 space-y-3">
            {isFillBlankQuestion(item) ? (
              <div className="pt-2">
                <div className="px-3.5 py-2.5 rounded-lg border border-emerald-500/60 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 text-xs sm:text-sm flex items-center justify-between gap-2">
                  <span>
                    <strong className="font-semibold">Blank Answer: </strong>
                    {item.correct_answer || item.options.A}
                  </span>
                  <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
                {(['A', 'B', 'C', 'D'] as const).map((key) => {
                  const optText = item.options[key];
                  if (!optText) return null;
                  const isRight = item.correct_answer === key;
                  return (
                    <div
                      key={key}
                      className={`px-3 py-2 rounded-lg border text-xs sm:text-sm flex items-start gap-2 ${
                        isRight
                          ? 'border-emerald-500/60 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 font-medium'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <span className="font-mono font-bold shrink-0">{key}.</span>
                      <span className="flex-1">{optText}</span>
                      {isRight && (
                        <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {item.explanation && (
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                <strong className="font-semibold text-slate-800 dark:text-slate-200">
                  Explanation:{' '}
                </strong>
                {item.explanation}
              </p>
            )}
            {item.source_file && (
              <p className="text-[11px] font-mono text-slate-400">
                Source: {item.source_file}
              </p>
            )}
          </div>
        )}
      </div>
    );
  }
);
QuestionRow.displayName = 'QuestionRow';

function formatFileBytes(bytes: number | null): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const QuestionsView: React.FC<QuestionsViewProps> = ({onNavigate}) => {
  const [subTab, setSubTab] = useState<WorkspaceTab>('bank');

  // Question bank state (all real questions loaded from learning_contents + Hugging Face JSON packs + Supabase)
  const [allQuestions, setAllQuestions] = useState<QuestionItem[]>([]);
  const [packs, setPacks] = useState<QuestionPackSummary[]>([]);
  const [gradeBreakdown, setGradeBreakdown] = useState<GradeQuestionSummary[]>([]);
  const [unitBreakdown, setUnitBreakdown] = useState<QuestionUnitStat[]>([]);
  const [overallCounts, setOverallCounts] = useState<OverallQuestionCounts | null>(null);
  const [diagnostics, setDiagnostics] = useState<QuestionDiagnostics | null>(null);
  const [hasWriteToken, setHasWriteToken] = useState(true);
  const [demoMode, setDemoMode] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingProgress, setLoadingProgress] = useState<{
    loaded: number;
    total: number;
    processedPacks: number;
    totalPacks: number;
    percent: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters & Pagination
  const [packFilter, setPackFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [gradeFilter, setGradeFilter] = useState('all');
  const [subjectFilter, setSubjectFilter] = useState('all');
  const [unitFilter, setUnitFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [streamFilter, setStreamFilter] = useState('all');
  const [pageSize, setPageSize] = useState<number | 'all'>(50);
  const [page, setPage] = useState(1);

  // Selection & Filter-level Bulk Edit / Delete state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [confirmBulkDelete, setConfirmBulkDelete] = useState<'none' | 'selected' | 'filtered'>(
    'none'
  );
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [bulkEditTarget, setBulkEditTarget] = useState<'selected' | 'filtered'>('filtered');
  const [bulkEditForm, setBulkEditForm] = useState({
    grade: '',
    subject: '',
    unit: '',
    category: '',
    stream: '',
    difficulty: '',
  });
  const [bulkEditing, setBulkEditing] = useState(false);
  const [bulkEditError, setBulkEditError] = useState<string | null>(null);

  // Subject-by-Unit Matrix UI state
  const [unitMatrixOpen, setUnitMatrixOpen] = useState(true);
  const [unitCoverageFilter, setUnitCoverageFilter] = useState<
    'all' | 'remaining' | 'covered'
  >('all');
  const [expandedSubjects, setExpandedSubjects] = useState<Record<string, boolean>>({});

  // Expanded preview + reader modal + inline delete confirm
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Add / Edit modal
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Hugging Face state
  const [hfOverview, setHfOverview] = useState<HuggingFaceOverview | null>(null);
  const [hfLoading, setHfLoading] = useState(false);
  const [hfError, setHfError] = useState<string | null>(null);
  const [hfImportUrl, setHfImportUrl] = useState('');
  const [hfImporting, setHfImporting] = useState<string | null>(null);
  const [hfPreview, setHfPreview] = useState<HfImportResponse | null>(null);
  const [hfPushPath, setHfPushPath] = useState('questions/ethio_concept_bank.json');
  const [hfCommitMsg, setHfCommitMsg] = useState('');
  const [hfPushing, setHfPushing] = useState(false);
  const [hfPushResult, setHfPushResult] = useState<HfPushResponse | null>(null);
  const [hfLinkFilter, setHfLinkFilter] = useState<'all' | 'linked' | 'unlinked'>('all');
  const [hfSearch, setHfSearch] = useState('');
  const [confirmHfDeletePath, setConfirmHfDeletePath] = useState<string | null>(null);
  const [hfDeleteDbToo, setHfDeleteDbToo] = useState(false);
  const [deletingHfPath, setDeletingHfPath] = useState<string | null>(null);

  // Import / Export & Sample JSON Form state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const addMoreFileInputRef = useRef<HTMLInputElement | null>(null);
  const loadSeqRef = useRef(0);
  const [dragActive, setDragActive] = useState(false);
  const [importFileName, setImportFileName] = useState<string | null>(null);
  const [importPreview, setImportPreview] = useState<ParsedImportResult | null>(null);
  const [parsingFile, setParsingFile] = useState(false);
  const [importTargetPackId, setImportTargetPackId] = useState('');
  const [committingImport, setCommittingImport] = useState(false);
  const [importProgress, setImportProgress] = useState<{
    batch: number;
    totalBatches: number;
    saved: number;
    total: number;
  } | null>(null);
  const [jsonFormMode, setJsonFormMode] = useState<SampleJsonMode>('practice');
  const [jsonFormText, setJsonFormText] = useState(() => buildSampleJsonText('practice'));
  const [jsonFormError, setJsonFormError] = useState<string | null>(null);
  const [copiedJsonSample, setCopiedJsonSample] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
    }, 180);
    return () => clearTimeout(t);
  }, [searchQuery]);

  // Streams ALL real questions from Hugging Face pack-by-pack (0% -> 100%)
  // and hydrates instantly from module-level memory cache when switching tabs.
  const loadQuestions = useCallback(async (refresh = false) => {
    const currentToken = getAuthToken();
    if (
      !refresh &&
      questionsMemoryCache &&
      questionsMemoryCache.token === currentToken &&
      Date.now() - questionsMemoryCache.savedAt < QUESTION_MEMORY_CACHE_TTL_MS &&
      questionsMemoryCache.allQuestions.length > 0
    ) {
      setAllQuestions(questionsMemoryCache.allQuestions);
      setPacks(questionsMemoryCache.packs);
      setGradeBreakdown(questionsMemoryCache.gradeBreakdown);
      setUnitBreakdown(questionsMemoryCache.unitBreakdown);
      setOverallCounts(questionsMemoryCache.overallCounts);
      setDiagnostics(questionsMemoryCache.diagnostics);
      setHasWriteToken(questionsMemoryCache.hasWriteToken);
      setDemoMode(questionsMemoryCache.demoMode);
      setLoadingProgress(null);
      setLoading(false);
      return;
    }

    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    setLoadingProgress({
      loaded: 0,
      total: 0,
      processedPacks: 0,
      totalPacks: 0,
      percent: 0,
    });
    if (refresh) {
      questionsMemoryCache = null;
      setAllQuestions([]);
      setPacks([]);
      setDiagnostics(null);
    }

    try {
      const packMap = new Map<string, QuestionPackSummary>();
      const collected: QuestionItem[] = [];
      const seenItemKeys = new Set<string>();
      const failedPacksList: QuestionDiagnostics['failedPacks'] = [];
      const subjectSet = new Set<string>();
      let practiceCount = 0;
      let examCount = 0;
      let dbTableCount = 0;
      let expectedTotal = 0;
      let totalPacks = 0;
      let packOffset = 0;
      let hasMore = true;
      let latestHasWriteToken = true;
      let latestDemoMode = false;
      let latestGradeBreakdown: GradeQuestionSummary[] = [];
      let latestUnitBreakdown: QuestionUnitStat[] = [];

      while (hasMore && packOffset < 2000 && loadSeqRef.current === seq) {
        const qs = new URLSearchParams();
        qs.set('packOffset', String(packOffset));
        qs.set('packLimit', String(PACK_FETCH_BATCH_SIZE));
        if (refresh) qs.set('refresh', 'true');

        const res = await apiRequest<QuestionsResponse>(`/api/questions?${qs.toString()}`);
        if (loadSeqRef.current !== seq) return;

        if (packOffset === 0) {
          latestHasWriteToken = res.hasWriteToken !== false;
          latestDemoMode = Boolean(res.demoMode);
          setHasWriteToken(latestHasWriteToken);
          setDemoMode(latestDemoMode);
          if (res.overallCounts?.expectedTotal) {
            expectedTotal = res.overallCounts.expectedTotal;
          }
          dbTableCount = res.diagnostics?.dbTableCount || 0;
        }

        for (const p of res.packs || []) {
          packMap.set(p.id, p);
        }

        for (const item of res.items || []) {
          const normSub = getNormalizedQuestionSubject(item);
          const subLower = normSub.toLowerCase();
          const textKey = item.question_text.trim().toLowerCase().replace(/\s+/g, ' ');
          const dedupKey = `${item.grade}|${subLower}|${item.unit}|${item.category}|${textKey}`;
          if (seenItemKeys.has(dedupKey)) continue;
          seenItemKeys.add(dedupKey);
          // Warm WeakMap search blob once during load so typing/filtering later is instant
          getQuestionSearchBlob(item);
          collected.push(item);
          if (item.category === 'exam') examCount += 1;
          else practiceCount += 1;
          if (normSub) subjectSet.add(normSub);
        }

        if (res.diagnostics?.failedPacks?.length) {
          for (const fp of res.diagnostics.failedPacks) {
            if (!failedPacksList.some((x) => x.id === fp.id)) {
              failedPacksList.push(fp);
            }
          }
        }

        if (res.gradeBreakdown?.length) latestGradeBreakdown = res.gradeBreakdown;
        if (res.unitBreakdown?.length) latestUnitBreakdown = res.unitBreakdown;

        totalPacks = res.totalPacks ?? packMap.size;
        const processedPacks = res.processedPacks ?? packMap.size;
        hasMore = Boolean(res.hasMorePacks);

        const nextPacks = Array.from(packMap.values());
        const nextOverall: OverallQuestionCounts = {
          total: collected.length,
          practice: practiceCount,
          exam: examCount,
          packsCount: totalPacks || nextPacks.length,
          subjectsCount: subjectSet.size,
          failedPacksCount: failedPacksList.length,
          expectedTotal: Math.max(expectedTotal, collected.length),
        };
        const nextDiagnostics: QuestionDiagnostics = {
          failedPacksCount: failedPacksList.length,
          failedPacks: failedPacksList.slice(0, 20),
          dbTableCount,
        };
        const snapshotItems = collected.slice();

        const pct =
          totalPacks > 0
            ? Math.min(100, Math.round((processedPacks / totalPacks) * 100))
            : 100;
        setLoadingProgress({
          loaded: collected.length,
          total: Math.max(expectedTotal, collected.length),
          processedPacks,
          totalPacks,
          percent: hasMore ? Math.min(99, pct) : 100,
        });

        startTransition(() => {
          setPacks(nextPacks);
          setAllQuestions(snapshotItems);
          if (latestGradeBreakdown.length) setGradeBreakdown(latestGradeBreakdown);
          if (latestUnitBreakdown.length) setUnitBreakdown(latestUnitBreakdown);
          setOverallCounts(nextOverall);
          setDiagnostics(nextDiagnostics);
        });

        if (!hasMore || (res.packs || []).length === 0) {
          questionsMemoryCache = {
            token: currentToken,
            savedAt: Date.now(),
            allQuestions: snapshotItems,
            packs: nextPacks,
            gradeBreakdown: latestGradeBreakdown,
            unitBreakdown: latestUnitBreakdown,
            overallCounts: nextOverall,
            diagnostics: nextDiagnostics,
            hasWriteToken: latestHasWriteToken,
            demoMode: latestDemoMode,
          };
          break;
        }
        packOffset = processedPacks;
      }
      setLoadingProgress(null);
    } catch (err) {
      if (loadSeqRef.current !== seq) return;
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to load questions from learning_contents.'
      );
    } finally {
      if (loadSeqRef.current === seq) {
        setLoading(false);
        setLoadingProgress(null);
      }
    }
  }, []);

  const loadHfOverview = useCallback(async (refresh = false) => {
    setHfLoading(true);
    setHfError(null);
    try {
      const res = await apiRequest<HuggingFaceOverview>(
        refresh ? '/api/huggingface/overview?refresh=true' : '/api/huggingface/overview'
      );
      setHfOverview(res);
    } catch (err) {
      setHfError(
        err instanceof Error ? err.message : 'Could not load Hugging Face overview.'
      );
    } finally {
      setHfLoading(false);
    }
  }, []);

  useEffect(() => {
    loadQuestions();
  }, [loadQuestions]);

  // Lazy-load Hugging Face sync tree only when the user actually opens the Hugging Face tab
  useEffect(() => {
    if (subTab === 'huggingface' && !hfOverview && !hfLoading) {
      loadHfOverview();
    }
  }, [subTab, hfOverview, hfLoading, loadHfOverview]);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    setTimeout(() => {
      setNotice((prev) => (prev === msg ? null : prev));
    }, 5500);
  }, []);

  // Defer filter values so clicks on grade/subject/unit/search controls always stay 60fps
  const deferredSearch = useDeferredValue(debouncedSearch);
  const deferredPackFilter = useDeferredValue(packFilter);
  const deferredGradeFilter = useDeferredValue(gradeFilter);
  const deferredSubjectFilter = useDeferredValue(subjectFilter);
  const deferredUnitFilter = useDeferredValue(unitFilter);
  const deferredCategoryFilter = useDeferredValue(categoryFilter);
  const deferredStreamFilter = useDeferredValue(streamFilter);

  // Instant client-side filtering across ALL loaded questions using precomputed WeakMap blobs
  const filteredQuestions = useMemo(() => {
    const qLower = deferredSearch.toLowerCase();
    const wantedSubLower = deferredSubjectFilter.toLowerCase();
    const wantedCatLower = deferredCategoryFilter.toLowerCase();
    return allQuestions.filter((item) => {
      if (deferredPackFilter !== 'all' && item.content_id !== deferredPackFilter) return false;
      if (deferredGradeFilter !== 'all' && String(item.grade) !== deferredGradeFilter)
        return false;
      if (deferredSubjectFilter !== 'all') {
        if (getNormalizedQuestionSubject(item).toLowerCase() !== wantedSubLower) return false;
      }
      if (deferredUnitFilter !== 'all' && String(item.unit) !== deferredUnitFilter) return false;
      if (
        deferredCategoryFilter !== 'all' &&
        item.category.toLowerCase() !== wantedCatLower
      ) {
        return false;
      }
      if (
        deferredStreamFilter !== 'all' &&
        !matchesStreamFilter(item.stream, deferredStreamFilter)
      ) {
        return false;
      }
      if (!qLower) return true;
      return getQuestionSearchBlob(item).includes(qLower);
    });
  }, [
    allQuestions,
    deferredPackFilter,
    deferredGradeFilter,
    deferredSubjectFilter,
    deferredUnitFilter,
    deferredCategoryFilter,
    deferredStreamFilter,
    deferredSearch,
  ]);

  const filteredTotal = filteredQuestions.length;

  const effectivePageSize = pageSize === 'all' ? Math.max(1, filteredTotal) : pageSize;
  const totalPages =
    pageSize === 'all' ? 1 : Math.max(1, Math.ceil(filteredTotal / effectivePageSize));
  const safePage = Math.min(page, totalPages);
  const pageStart = filteredTotal === 0 ? 0 : (safePage - 1) * effectivePageSize + 1;
  const pageEnd =
    pageSize === 'all'
      ? filteredTotal
      : Math.min(filteredTotal, safePage * effectivePageSize);

  const questions = useMemo(() => {
    if (pageSize === 'all') return filteredQuestions;
    const startIdx = (safePage - 1) * effectivePageSize;
    return filteredQuestions.slice(startIdx, startIdx + effectivePageSize);
  }, [filteredQuestions, pageSize, safePage, effectivePageSize]);

  const fetchAllFilteredQuestions = useCallback(async (): Promise<QuestionItem[]> => {
    return filteredQuestions;
  }, [filteredQuestions]);

  const visiblePacks = useMemo(() => {
    return packs.filter((p) => {
      if (gradeFilter !== 'all' && String(p.grade) !== gradeFilter) return false;
      if (
        subjectFilter !== 'all' &&
        (normalizeSubjectName(p.subject) || p.subject).toLowerCase() !==
          subjectFilter.toLowerCase()
      ) {
        return false;
      }
      if (categoryFilter === 'exam' && p.exam === 0 && p.content_type !== 'entrance_json') {
        return false;
      }
      return true;
    });
  }, [packs, gradeFilter, subjectFilter, categoryFilter]);

  const subjects = useMemo(() => {
    const gNum = gradeFilter === 'all' ? 'all' : Number(gradeFilter);
    const set = new Set<string>(getSubjectsForGrade(gNum));
    for (const p of packs) {
      if (gradeFilter !== 'all' && String(p.grade) !== gradeFilter) continue;
      const normalized = normalizeSubjectName(p.subject);
      if (normalized) set.add(normalized);
    }
    for (const q of allQuestions) {
      if (gradeFilter !== 'all' && String(q.grade) !== gradeFilter) continue;
      const normalized = normalizeSubjectName(q.subject);
      if (normalized) set.add(normalized);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [packs, allQuestions, gradeFilter]);

  const availableUnits = useMemo(() => {
    const gNum = gradeFilter === 'all' ? 'all' : Number(gradeFilter);
    const set = new Set<number>(getUnitNumbersFor(subjectFilter, gNum));
    for (const q of allQuestions) {
      if (gradeFilter !== 'all' && String(q.grade) !== gradeFilter) continue;
      if (
        subjectFilter !== 'all' &&
        (normalizeSubjectName(q.subject) || q.subject).toLowerCase() !==
          subjectFilter.toLowerCase()
      ) {
        continue;
      }
      if (Number.isFinite(q.unit) && q.unit >= 1) set.add(q.unit);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [allQuestions, gradeFilter, subjectFilter]);

  const selectedUnitCatalog = useMemo(() => {
    if (gradeFilter === 'all' || subjectFilter === 'all') return [];
    return getCurriculumUnits(subjectFilter, Number(gradeFilter));
  }, [gradeFilter, subjectFilter]);

  const modalSubjects = useMemo(() => {
    return getSubjectsForGrade(Number(form.grade) || 12);
  }, [form.grade]);

  const modalUnits = useMemo(() => {
    return getCurriculumUnits(form.subject, Number(form.grade) || 12);
  }, [form.subject, form.grade]);

  const previewIndex = useMemo(() => {
    if (!previewId) return -1;
    return questions.findIndex((q) => q.id === previewId);
  }, [questions, previewId]);

  const previewQuestion = previewIndex >= 0 ? questions[previewIndex] : null;

  useEffect(() => {
    if (!previewQuestion) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' && previewIndex < questions.length - 1) {
        setPreviewId(questions[previewIndex + 1].id);
      } else if (e.key === 'ArrowLeft' && previewIndex > 0) {
        setPreviewId(questions[previewIndex - 1].id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [previewQuestion, previewIndex, questions]);

  // Single-pass index of all questions by Grade / Subject / Unit so summary cards & matrix update in O(N)
  const indexedStats = useMemo(() => {
    const allSubjects = new Set<string>();
    const gradeMap = new Map<
      number,
      {
        total: number;
        exam: number;
        practice: number;
        packsCount: number;
        subjects: Set<string>;
        units: Set<string>;
      }
    >();
    const unitStatMap = new Map<
      string,
      {total: number; practice: number; exam: number; quiz: number}
    >();
    const unitsByGradeSubject = new Map<string, Set<number>>();
    let totalExam = 0;
    let totalPractice = 0;

    for (const g of [9, 10, 11, 12]) {
      gradeMap.set(g, {
        total: 0,
        exam: 0,
        practice: 0,
        packsCount: 0,
        subjects: new Set(),
        units: new Set(),
      });
    }
    for (const p of packs) {
      const gm = gradeMap.get(p.grade);
      if (gm) {
        gm.packsCount += 1;
        const ps = normalizeSubjectName(p.subject) || p.subject;
        if (ps) gm.subjects.add(ps);
      }
    }

    if (allQuestions.length > 0) {
      for (const q of allQuestions) {
        const sub = getNormalizedQuestionSubject(q);
        const subLower = sub.toLowerCase();
        const u = Math.max(1, Number(q.unit) || 1);
        if (sub) allSubjects.add(sub);
        if (q.category === 'exam') totalExam += 1;
        else totalPractice += 1;

        const gm = gradeMap.get(q.grade);
        if (gm) {
          gm.total += 1;
          if (q.category === 'exam') gm.exam += 1;
          else gm.practice += 1;
          if (sub) gm.subjects.add(sub);
          gm.units.add(`${subLower}|${u}`);
        }

        const uKey = `${q.grade}|${subLower}|${u}`;
        let cur = unitStatMap.get(uKey);
        if (!cur) {
          cur = {total: 0, practice: 0, exam: 0, quiz: 0};
          unitStatMap.set(uKey, cur);
        }
        cur.total += 1;
        if (q.category === 'exam') cur.exam += 1;
        else if (q.category === 'quiz') cur.quiz += 1;
        else cur.practice += 1;

        const gsKey = `${q.grade}|${subLower}`;
        let uSet = unitsByGradeSubject.get(gsKey);
        if (!uSet) {
          uSet = new Set();
          unitsByGradeSubject.set(gsKey, uSet);
        }
        uSet.add(u);
      }
    } else {
      for (const ub of unitBreakdown) {
        const sub = (normalizeSubjectName(ub.subject) || ub.subject || 'General').trim();
        const subLower = sub.toLowerCase();
        const uKey = `${ub.grade}|${subLower}|${ub.unit}`;
        let cur = unitStatMap.get(uKey);
        if (!cur) {
          cur = {total: 0, practice: 0, exam: 0, quiz: 0};
          unitStatMap.set(uKey, cur);
        }
        cur.total += ub.total;
        cur.practice += ub.practice;
        cur.exam += ub.exam;
        cur.quiz += ub.quiz;

        const gsKey = `${ub.grade}|${subLower}`;
        let uSet = unitsByGradeSubject.get(gsKey);
        if (!uSet) {
          uSet = new Set();
          unitsByGradeSubject.set(gsKey, uSet);
        }
        uSet.add(ub.unit);
      }
    }

    return {
      totalExam,
      totalPractice,
      subjectsCount: allSubjects.size,
      gradeMap,
      unitStatMap,
      unitsByGradeSubject,
    };
  }, [allQuestions, packs, unitBreakdown]);

  const summaryCounts = useMemo<OverallQuestionCounts>(() => {
    if (allQuestions.length > 0) {
      return {
        total: Math.max(allQuestions.length, overallCounts?.total ?? 0),
        exam: indexedStats.totalExam,
        practice: indexedStats.totalPractice,
        packsCount: packs.length || overallCounts?.packsCount || 0,
        subjectsCount: indexedStats.subjectsCount || overallCounts?.subjectsCount || 0,
        failedPacksCount: overallCounts?.failedPacksCount,
        expectedTotal: overallCounts?.expectedTotal,
      };
    }
    if (overallCounts) return overallCounts;
    return {
      total: 0,
      exam: 0,
      practice: 0,
      packsCount: packs.length,
      subjectsCount: subjects.length,
    };
  }, [allQuestions.length, indexedStats, overallCounts, packs.length, subjects.length]);

  const resolvedGradeBreakdown = useMemo<GradeQuestionSummary[]>(() => {
    if (allQuestions.length > 0) {
      return [9, 10, 11, 12].map((g) => {
        const gm = indexedStats.gradeMap.get(g)!;
        return {
          grade: g,
          total: gm.total,
          practice: gm.practice,
          exam: gm.exam,
          packsCount: gm.packsCount,
          subjectsCount: gm.subjects.size,
          coveredUnits: gm.units.size,
        };
      });
    }
    if (gradeBreakdown.length > 0) return gradeBreakdown;
    return [9, 10, 11, 12].map((g) => ({
      grade: g,
      total: 0,
      practice: 0,
      exam: 0,
      packsCount: 0,
      subjectsCount: 0,
      coveredUnits: 0,
    }));
  }, [allQuestions.length, indexedStats, gradeBreakdown]);

  // Build exact Grade -> Subject -> Unit + Remaining Units map from indexed stats
  const gradeSubjectUnitTree = useMemo(() => {
    const {unitStatMap, unitsByGradeSubject, gradeMap} = indexedStats;
    const gradesToShow =
      gradeFilter === 'all' ? [9, 10, 11, 12] : [Number(gradeFilter)];

    return gradesToShow.map((g) => {
      const subjectSet = new Set<string>(getSubjectsForGrade(g));
      const gm = gradeMap.get(g);
      if (gm) {
        for (const s of gm.subjects) subjectSet.add(s);
      }
      if (subjectFilter !== 'all') {
        const wanted = subjectFilter.toLowerCase();
        for (const s of Array.from(subjectSet)) {
          if (s.toLowerCase() !== wanted) subjectSet.delete(s);
        }
      }

      const subjectList = Array.from(subjectSet)
        .sort((a, b) => a.localeCompare(b))
        .map((sub) => {
          const officialUnits = getCurriculumUnits(sub, g);
          const unitNums = new Set<number>(officialUnits.map((u) => u.unitNumber));
          const extraUnits = unitsByGradeSubject.get(`${g}|${sub.toLowerCase()}`);
          if (extraUnits) {
            for (const u of extraUnits) unitNums.add(u);
          }
          if (unitNums.size === 0) {
            unitNums.add(1);
          }

          const units = Array.from(unitNums)
            .sort((a, b) => a - b)
            .map((unitNum) => {
              const def = officialUnits.find((u) => u.unitNumber === unitNum);
              const stats = unitStatMap.get(`${g}|${sub.toLowerCase()}|${unitNum}`) || {
                total: 0,
                practice: 0,
                exam: 0,
                quiz: 0,
              };
              const fullTitle = def?.enUnit || `Unit ${unitNum}`;
              const shortTitle = fullTitle.replace(/^Unit\s+\d+:\s*/i, '');
              return {
                unitNumber: unitNum,
                fullTitle,
                shortTitle: shortTitle !== fullTitle ? shortTitle : '',
                ...stats,
              };
            });

          const totalQ = units.reduce((s, u) => s + u.total, 0);
          const practiceQ = units.reduce((s, u) => s + u.practice + u.quiz, 0);
          const examQ = units.reduce((s, u) => s + u.exam, 0);
          const coveredUnits = units.filter((u) => u.total > 0);
          const remainingUnits = units.filter((u) => u.total === 0);

          return {
            key: `${g}|${sub.toLowerCase()}`,
            grade: g,
            subject: sub,
            totalQ,
            practiceQ,
            examQ,
            units,
            coveredCount: coveredUnits.length,
            remainingUnits,
          };
        })
        .filter((s) => {
          if (unitCoverageFilter === 'remaining') return s.remainingUnits.length > 0;
          if (unitCoverageFilter === 'covered') return s.remainingUnits.length === 0 && s.totalQ > 0;
          return true;
        });

      const totalGradeQ = subjectList.reduce((acc, s) => acc + s.totalQ, 0);
      const totalUnits = subjectList.reduce((acc, s) => acc + s.units.length, 0);
      const coveredUnits = subjectList.reduce((acc, s) => acc + s.coveredCount, 0);
      const remainingCount = subjectList.reduce(
        (acc, s) => acc + s.remainingUnits.length,
        0
      );

      return {
        grade: g,
        totalGradeQ,
        totalUnits,
        coveredUnits,
        remainingCount,
        officialTotalUnits: getOfficialGradeUnitCount(g),
        subjects: subjectList,
      };
    });
  }, [
    indexedStats,
    gradeFilter,
    subjectFilter,
    unitCoverageFilter,
  ]);

  const selectGradeTab = (nextGrade: string) => {
    setGradeFilter(nextGrade);
    setPackFilter('all');
    setUnitFilter('all');
    setPage(1);
    if (nextGrade !== 'all' && subjectFilter !== 'all') {
      const valid = getSubjectsForGrade(Number(nextGrade));
      if (!valid.some((s) => s.toLowerCase() === subjectFilter.toLowerCase())) {
        setSubjectFilter('all');
      }
    }
  };

  const openCreateModal = (preset?: {
    grade?: number;
    subject?: string;
    unit?: number;
  }) => {
    setEditingId(null);
    const activePack =
      !preset && packFilter !== 'all'
        ? packs.find((p) => p.id === packFilter)
        : undefined;
    const defaultGrade =
      preset?.grade ??
      activePack?.grade ??
      (gradeFilter !== 'all' ? Number(gradeFilter) : 12);
    const defaultSub =
      preset?.subject ??
      activePack?.subject ??
      (subjectFilter !== 'all' ? subjectFilter : getSubjectsForGrade(defaultGrade)[0] || 'Physics');
    setForm({
      ...EMPTY_FORM,
      content_id: activePack?.id || '',
      grade: defaultGrade,
      subject: defaultSub,
      unit:
        preset?.unit ??
        activePack?.unit_number ??
        (unitFilter !== 'all' ? Number(unitFilter) : 1),
      category:
        activePack?.content_type === 'entrance_json'
          ? 'exam'
          : activePack?.content_type === 'question_json'
            ? 'practice'
            : categoryFilter === 'practice' || categoryFilter === 'quiz'
              ? categoryFilter
              : defaultGrade === 12
                ? 'exam'
                : 'practice',
    });
    setFormError(null);
    setEditorOpen(true);
  };

  const openEditModal = useCallback((item: QuestionItem) => {
    setEditingId(item.id);
    setForm({
      content_id: item.content_id || '',
      grade: item.grade,
      subject: normalizeSubjectName(item.subject) || 'Physics',
      unit: item.unit,
      stream:
        item.stream && /^nat/i.test(item.stream)
          ? 'Natural'
          : item.stream && /^soc/i.test(item.stream)
            ? 'Social'
            : 'General',
      category:
        item.category === 'exam' || item.category === 'quiz' ? item.category : 'practice',
      question_type: resolveQuestionType(item),
      exam_year: item.exam_year ? String(item.exam_year) : '',
      difficulty:
        item.difficulty === 'easy' || item.difficulty === 'hard'
          ? item.difficulty
          : 'medium',
      question_text: item.question_text,
      optionA: item.options.A || '',
      optionB: item.options.B || '',
      optionC: item.options.C || '',
      optionD: item.options.D || '',
      correct_answer: isFillBlankQuestion(item)
        ? String(item.correct_answer || item.options.A || '')
        : (['A', 'B', 'C', 'D'].includes(item.correct_answer)
            ? item.correct_answer
            : 'A'),
      explanation: item.explanation || '',
    });
    setFormError(null);
    setEditorOpen(true);
  }, []);

  const handleSaveQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
    const isTf = form.question_type === 'true_false';
    const isBlank = form.question_type === 'fill_blank';
    const blankAns = (form.correct_answer || form.optionA).trim();
    const payload = {
      content_id: form.content_id || undefined,
      grade: Number(form.grade),
      subject: normalizeSubjectName(form.subject) || form.subject.trim(),
      unit: Number(form.unit),
      stream: form.stream || 'General',
      category: form.category,
      question_type: form.question_type,
      exam_year:
        form.category === 'exam' && /^\d{4}$/.test(form.exam_year.trim())
          ? Number(form.exam_year.trim())
          : null,
      difficulty: form.difficulty,
      question_text: form.question_text.trim(),
      options: isBlank
        ? {A: blankAns, B: '', C: '', D: ''}
        : isTf
          ? {A: 'True', B: 'False', C: '', D: ''}
          : {
              A: form.optionA.trim(),
              B: form.optionB.trim(),
              C: form.optionC.trim(),
              D: form.optionD.trim(),
            },
      correct_answer: isBlank
        ? blankAns
        : isTf && form.correct_answer !== 'B'
          ? 'A'
          : form.correct_answer,
      explanation: form.explanation.trim() || null,
    };

    try {
      if (editingId) {
        await apiRequest(`/api/questions/${encodeURIComponent(editingId)}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        showNotice('Question updated inside learning_contents pack.');
      } else {
        await apiRequest('/api/questions', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showNotice('Question saved inside learning_contents & Hugging Face.');
      }
      setEditorOpen(false);
      await loadQuestions(true);
      if (subTab === 'huggingface') loadHfOverview(true);
      else setHfOverview(null);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save question.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteQuestion = useCallback(
    async (id: string) => {
      setDeletingId(id);
      setError(null);
      try {
        await apiRequest(`/api/questions/${encodeURIComponent(id)}`, {
          method: 'DELETE',
        });
        setConfirmDeleteId(null);
        setExpandedId((prev) => (prev === id ? null : prev));
        setPreviewId((prev) => (prev === id ? null : prev));
        setSelectedIds((prev) => {
          if (!prev.has(id)) return prev;
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        showNotice('Question deleted from learning_contents pack.');
        await loadQuestions(true);
        if (subTab === 'huggingface') loadHfOverview(true);
        else setHfOverview(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to delete question.');
      } finally {
        setDeletingId(null);
      }
    },
    [loadQuestions, loadHfOverview, showNotice, subTab]
  );

  const handleToggleExpand = useCallback((id: string) => {
    setExpandedId((prev) => (prev === id ? null : id));
  }, []);

  const handleCancelDelete = useCallback(() => {
    setConfirmDeleteId(null);
  }, []);

  const toggleSelectId = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setConfirmBulkDelete('none');
  }, []);

  const handleBulkDeleteIds = async (target: 'selected' | 'filtered') => {
    const idsToDelete =
      target === 'selected'
        ? Array.from(selectedIds)
        : filteredQuestions.map((q) => q.id);
    if (idsToDelete.length === 0) return;

    setBulkDeleting(true);
    setError(null);
    try {
      const CHUNK = 1500;
      let deletedTotal = 0;
      let packsTotal = 0;
      for (let i = 0; i < idsToDelete.length; i += CHUNK) {
        const res = await apiRequest<{ok: boolean; deleted: number; packsUpdated: number}>(
          '/api/questions/bulk-delete',
          {
            method: 'POST',
            body: JSON.stringify({ids: idsToDelete.slice(i, i + CHUNK)}),
          }
        );
        deletedTotal += res.deleted || 0;
        packsTotal += res.packsUpdated || 0;
      }
      setConfirmBulkDelete('none');
      setSelectedIds(new Set());
      showNotice(
        `Deleted ${deletedTotal.toLocaleString()} question(s) across ${Math.max(1, packsTotal)} pack(s).`
      );
      await loadQuestions(true);
      loadHfOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk delete failed.');
    } finally {
      setBulkDeleting(false);
    }
  };

  const openBulkEditModal = (target: 'selected' | 'filtered') => {
    setBulkEditTarget(target);
    setBulkEditForm({
      grade: '',
      subject: '',
      unit: '',
      category: '',
      stream: '',
      difficulty: '',
    });
    setBulkEditError(null);
    setBulkEditOpen(true);
  };

  const handleSubmitBulkEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    const idsToEdit =
      bulkEditTarget === 'selected'
        ? Array.from(selectedIds)
        : filteredQuestions.map((q) => q.id);
    if (idsToEdit.length === 0) {
      setBulkEditError('No questions selected to edit.');
      return;
    }
    const updates: Record<string, unknown> = {};
    if (bulkEditForm.grade) updates.grade = Number(bulkEditForm.grade);
    if (bulkEditForm.subject.trim()) updates.subject = bulkEditForm.subject.trim();
    if (bulkEditForm.unit.trim()) updates.unit = Number(bulkEditForm.unit);
    if (bulkEditForm.category) updates.category = bulkEditForm.category;
    if (bulkEditForm.stream) updates.stream = bulkEditForm.stream;
    if (bulkEditForm.difficulty) updates.difficulty = bulkEditForm.difficulty;

    if (Object.keys(updates).length === 0) {
      setBulkEditError('Select at least one field (Grade, Subject, Unit, Category, Stream, or Difficulty) to update.');
      return;
    }

    setBulkEditing(true);
    setBulkEditError(null);
    try {
      const CHUNK = 1500;
      let updatedTotal = 0;
      for (let i = 0; i < idsToEdit.length; i += CHUNK) {
        const res = await apiRequest<{ok: boolean; updated: number}>(
          '/api/questions/bulk-edit',
          {
            method: 'POST',
            body: JSON.stringify({
              ids: idsToEdit.slice(i, i + CHUNK),
              updates,
            }),
          }
        );
        updatedTotal += res.updated || 0;
      }
      setBulkEditOpen(false);
      setSelectedIds(new Set());
      showNotice(`Updated ${updatedTotal.toLocaleString()} question(s).`);
      await loadQuestions(true);
      loadHfOverview();
    } catch (err) {
      setBulkEditError(err instanceof Error ? err.message : 'Bulk edit failed.');
    } finally {
      setBulkEditing(false);
    }
  };

  // File Import Handlers (Multi-file + Sample JSON Form)
  const formatImportLabel = (files: ParsedFileEntry[] | undefined, fallback: string) => {
    if (!files || files.length === 0) return fallback;
    if (files.length === 1) return files[0].fileName;
    return `${files.length} files (${files.reduce((acc, f) => acc + f.valid.length, 0).toLocaleString()} valid)`;
  };

  const handleFilesSelected = async (fileList: File[] | FileList | null, append = false) => {
    const files = fileList ? Array.from(fileList) : [];
    if (files.length === 0) return;
    setParsingFile(true);
    setError(null);
    try {
      const existing = append && importPreview?.files ? importPreview.files : [];
      const parsed = await parseMultipleQuestionFiles(files, existing);
      setImportPreview(parsed);
      setImportFileName(formatImportLabel(parsed.files, files[0].name));
      showNotice(
        `Parsed ${files.length} ${files.length === 1 ? 'file' : 'files'}: ${parsed.valid.length.toLocaleString()} valid question(s) ready.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not parse uploaded files.');
      if (!append) setImportPreview(null);
    } finally {
      setParsingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (addMoreFileInputRef.current) addMoreFileInputRef.current.value = '';
    }
  };

  const handleRemoveImportFile = (fileId: string) => {
    if (!importPreview?.files) return;
    const nextFiles = importPreview.files.filter((f) => f.id !== fileId);
    if (nextFiles.length === 0) {
      setImportPreview(null);
      setImportFileName(null);
      return;
    }
    const rebuilt = rebuildMultiFileSummary(nextFiles);
    setImportPreview(rebuilt);
    setImportFileName(formatImportLabel(rebuilt.files, 'bulk-upload'));
  };

  const commitBulkItemsInBatches = async (
    itemsToSave: ParsedQuestionDraft[],
    sourceLabel: string
  ) => {
    const BATCH_SIZE = 500;
    // Sort by grade -> subject -> unit -> category so each pack stays grouped in fewer commits
    const ordered = [...itemsToSave].sort((a, b) => {
      if (a.grade !== b.grade) return a.grade - b.grade;
      const subCmp = a.subject.localeCompare(b.subject);
      if (subCmp !== 0) return subCmp;
      if (a.unit !== b.unit) return a.unit - b.unit;
      return a.category.localeCompare(b.category);
    });

    const batches: ParsedQuestionDraft[][] = [];
    for (let i = 0; i < ordered.length; i += BATCH_SIZE) {
      batches.push(ordered.slice(i, i + BATCH_SIZE));
    }

    let totalInserted = 0;
    let totalSkipped = 0;
    let maxPacksUpdated = 0;

    for (let bIdx = 0; bIdx < batches.length; bIdx++) {
      const batch = batches[bIdx];
      setImportProgress({
        batch: bIdx + 1,
        totalBatches: batches.length,
        saved: totalInserted,
        total: ordered.length,
      });
      const res = await apiRequest<BulkImportResponse>('/api/questions/bulk', {
        method: 'POST',
        body: JSON.stringify({
          content_id: importTargetPackId || undefined,
          source_file: sourceLabel || 'bulk-upload',
          items: batch,
        }),
      });
      totalInserted += res.inserted || 0;
      totalSkipped += res.skipped || 0;
      maxPacksUpdated = Math.max(maxPacksUpdated, res.packsUpdated || 1);
    }

    return {totalInserted, totalSkipped, packsUpdated: maxPacksUpdated};
  };

  const handleCommitBulkImport = async () => {
    if (!importPreview || importPreview.valid.length === 0) return;
    setCommittingImport(true);
    setError(null);
    try {
      const res = await commitBulkItemsInBatches(
        importPreview.valid,
        importFileName || 'bulk-upload'
      );
      showNotice(
        `Saved ${res.totalInserted.toLocaleString()} questions across ${res.packsUpdated} pack(s)${
          res.totalSkipped > 0 ? ` (${res.totalSkipped} skipped)` : ''
        }.`
      );
      setImportPreview(null);
      setImportFileName(null);
      setImportTargetPackId('');
      await loadQuestions(true);
      loadHfOverview();
      setSubTab('bank');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk import failed.');
    } finally {
      setCommittingImport(false);
      setImportProgress(null);
    }
  };

  const handleLoadJsonSample = (mode: SampleJsonMode) => {
    setJsonFormMode(mode);
    setJsonFormError(null);
    const activeOverrides = {
      grade: gradeFilter !== 'all' ? Number(gradeFilter) : undefined,
      subject: subjectFilter !== 'all' ? subjectFilter : undefined,
      unit: unitFilter !== 'all' ? Number(unitFilter) : undefined,
    };
    setJsonFormText(buildSampleJsonText(mode, activeOverrides));
  };

  const handleCopyJsonSample = async () => {
    try {
      await navigator.clipboard.writeText(jsonFormText);
      setCopiedJsonSample(true);
      setTimeout(() => setCopiedJsonSample(false), 2000);
    } catch {
      setJsonFormError('Could not copy automatically. Select the text and copy manually.');
    }
  };

  const parseJsonFormPayload = (): ParsedImportResult | null => {
    setJsonFormError(null);
    const trimmed = jsonFormText.trim();
    if (!trimmed) {
      setJsonFormError('Paste or write JSON questions before validating.');
      return null;
    }
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(trimmed);
    } catch {
      setJsonFormError('Invalid JSON syntax. Check commas, quotes, and brackets.');
      return null;
    }
    const result = parseQuestionsFromJsonObject(parsedJson, `json-form-${jsonFormMode}.json`);
    if (result.valid.length === 0 && result.errors.length === 0) {
      setJsonFormError(
        'No questions found. Use { "questions": [...] }, { "practice": [...], "exam": [...] }, or an array [...].'
      );
      return null;
    }
    return result;
  };

  const handlePreviewJsonForm = () => {
    const parsed = parseJsonFormPayload();
    if (!parsed) return;
    const entryName = `json-form-${jsonFormMode}.json`;
    const newEntry: ParsedFileEntry = {
      id: `${entryName}-${Date.now()}`,
      fileName: entryName,
      fileSize: new Blob([jsonFormText]).size,
      sourceType: 'json',
      valid: parsed.valid,
      errors: parsed.errors,
    };
    const existing = (importPreview?.files || []).filter(
      (f) => !f.fileName.startsWith('json-form-')
    );
    const merged = rebuildMultiFileSummary([...existing, newEntry]);
    setImportPreview(merged);
    setImportFileName(formatImportLabel(merged.files, entryName));
    if (parsed.valid.length === 0) {
      setJsonFormError(parsed.errors[0]?.message || 'All JSON items failed validation.');
    } else {
      showNotice(
        `Added ${parsed.valid.length} question(s) from Sample JSON Form to preview.`
      );
    }
  };

  const handleSaveJsonFormDirectly = async () => {
    const parsed = parseJsonFormPayload();
    if (!parsed) return;
    if (parsed.valid.length === 0) {
      setJsonFormError(parsed.errors[0]?.message || 'Fix JSON errors before saving.');
      return;
    }
    setCommittingImport(true);
    setError(null);
    setJsonFormError(null);
    try {
      const res = await commitBulkItemsInBatches(
        parsed.valid,
        `json-form-${jsonFormMode}.json`
      );
      showNotice(
        `Saved ${res.totalInserted.toLocaleString()} question(s) from JSON Form into ${res.packsUpdated} pack(s).`
      );
      await loadQuestions(true);
      loadHfOverview();
      setSubTab('bank');
    } catch (err) {
      setJsonFormError(err instanceof Error ? err.message : 'Failed to save JSON questions.');
    } finally {
      setCommittingImport(false);
      setImportProgress(null);
    }
  };

  const handleExportFiltered = async (format: 'json' | 'xlsx' | 'csv') => {
    if (filteredTotal === 0) return;
    setExportingFormat(format);
    setError(null);
    try {
      const list =
        filteredTotal <= questions.length
          ? questions
          : await fetchAllFilteredQuestions();
      if (format === 'json') {
        downloadQuestionsAsJson(list, 'ethio_concept_questions_hf.json');
      } else if (format === 'xlsx') {
        downloadQuestionsAsExcel(list, 'ethio_concept_questions.xlsx');
      } else {
        downloadQuestionsAsCsv(list, 'ethio_concept_questions.csv');
      }
      showNotice(`Exported ${list.length.toLocaleString()} questions (${format.toUpperCase()}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export questions.');
    } finally {
      setExportingFormat(null);
    }
  };

  // Hugging Face Handlers
  const handleHfAction = async (url: string, mode: 'preview' | 'import') => {
    const clean = url.trim();
    if (!clean) return;
    setHfImporting(clean);
    setHfError(null);
    try {
      const res = await apiRequest<HfImportResponse>('/api/huggingface/import', {
        method: 'POST',
        body: JSON.stringify({url: clean, mode}),
      });
      if (mode === 'preview') {
        setHfPreview(res);
      } else {
        showNotice(
          `Linked ${res.sourceFile} (${res.inserted || 0} questions) into learning_contents.`
        );
        setHfPreview(null);
        await loadQuestions(true);
        loadHfOverview();
        setSubTab('bank');
      }
    } catch (err) {
      setHfError(
        err instanceof Error ? err.message : 'Failed to read Hugging Face JSON.'
      );
    } finally {
      setHfImporting(null);
    }
  };

  const handlePushToHf = async (e: React.FormEvent) => {
    e.preventDefault();
    if (filteredTotal === 0) {
      setHfError('No questions match your current filter to push.');
      return;
    }
    setHfPushing(true);
    setHfError(null);
    setHfPushResult(null);
    try {
      const itemsToPush =
        filteredTotal <= questions.length
          ? questions
          : await fetchAllFilteredQuestions();
      const res = await apiRequest<HfPushResponse>('/api/huggingface/push', {
        method: 'POST',
        body: JSON.stringify({
          path: hfPushPath.trim(),
          commitMessage: hfCommitMsg.trim() || undefined,
          items: itemsToPush.slice(0, 1000),
        }),
      });
      setHfPushResult(res);
      showNotice(`Pushed ${res.total} questions to ${res.repo}/${res.path}.`);
      loadHfOverview();
    } catch (err) {
      setHfError(
        err instanceof Error ? err.message : 'Failed to push JSON to Hugging Face.'
      );
    } finally {
      setHfPushing(false);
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
      await loadHfOverview();
      loadQuestions(true);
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

  const filteredHfFiles = useMemo(() => {
    if (!hfOverview?.files) return [];
    const q = hfSearch.trim().toLowerCase();
    return hfOverview.files.filter((f) => {
      if (hfLinkFilter === 'linked' && !f.inDatabase) return false;
      if (hfLinkFilter === 'unlinked' && f.inDatabase) return false;
      if (!q) return true;
      return `${f.path} ${f.subject || ''} ${f.dbTitle || ''} ${f.grade || ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [hfOverview, hfLinkFilter, hfSearch]);

  const hasActiveFilters =
    packFilter !== 'all' ||
    gradeFilter !== 'all' ||
    subjectFilter !== 'all' ||
    unitFilter !== 'all' ||
    categoryFilter !== 'all' ||
    streamFilter !== 'all' ||
    searchQuery.trim() !== '';

  const clearAllFilters = () => {
    setPackFilter('all');
    setSearchQuery('');
    setDebouncedSearch('');
    setGradeFilter('all');
    setSubjectFilter('all');
    setUnitFilter('all');
    setCategoryFilter('all');
    setStreamFilter('all');
    setPage(1);
  };

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Question Bank
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Synced with mobile quiz curriculum · Grades 9–12 &amp; Entrance Exam JSON packs
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={() => {
              loadQuestions(true);
              loadHfOverview(true);
            }}
            disabled={loading || hfLoading}
            aria-label="Refresh questions and Hugging Face counts"
            className="inline-flex items-center justify-center min-h-[40px] min-w-[40px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition-colors"
          >
            <RefreshCw
              className={`w-4 h-4 ${loading || hfLoading ? 'animate-spin' : ''}`}
            />
          </button>
          <button
            type="button"
            onClick={() => setSubTab('io')}
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap transition-colors"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import / Samples</span>
          </button>
          <button
            type="button"
            onClick={() => openCreateModal()}
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>Add Question</span>
          </button>
        </div>
      </div>

      {/* Notices */}
      {!demoMode && !hasWriteToken && (
        <div
          role="status"
          className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/70 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <span>
            Reading live questions from <span className="font-mono font-semibold">learning_contents</span> Hugging Face JSON links. To add, edit, delete, or import directly back to Hugging Face, set a write-enabled <span className="font-mono font-semibold">HF_TOKEN</span> in Vercel environment variables.
          </span>
        </div>
      )}

      {diagnostics && diagnostics.failedPacksCount > 0 && (
        <div
          role="alert"
          className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/70 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5 min-w-0">
              <div className="font-semibold tabular-nums">
                {diagnostics.failedPacksCount} question{' '}
                {diagnostics.failedPacksCount === 1 ? 'pack' : 'packs'} could not be fetched from Hugging Face right now.
              </div>
              <div className="text-[11px] text-amber-800 dark:text-amber-300 truncate">
                {diagnostics.failedPacks
                  .slice(0, 3)
                  .map((p) => `G${p.grade} ${p.subject} U${p.unit_number} (${p.error || 'Error'})`)
                  .join(' · ')}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => loadQuestions(true)}
            disabled={loading}
            className="inline-flex items-center justify-center gap-1.5 min-h-[34px] px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Retry Failed Packs</span>
          </button>
        </div>
      )}

      {loadingProgress && (
        <div
          role="status"
          className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-4 py-3 space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-2">
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-600 dark:text-emerald-400" />
              <span>
                Loading questions from Hugging Face... ({loadingProgress.percent}%)
              </span>
            </span>
            <span className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
              {loadingProgress.totalPacks > 0
                ? `${loadingProgress.processedPacks} / ${loadingProgress.totalPacks} packs · `
                : ''}
              {loadingProgress.loaded.toLocaleString()}
              {loadingProgress.total > loadingProgress.loaded
                ? ` / ~${loadingProgress.total.toLocaleString()} Q`
                : ' Q'}
            </span>
          </div>
          <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full bg-emerald-600 dark:bg-emerald-500 transition-all duration-300"
              style={{width: `${Math.max(4, loadingProgress.percent)}%`}}
            />
          </div>
        </div>
      )}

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
          className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 px-4 py-3 text-xs text-red-700 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {/* 4-Column Flat KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800 overflow-hidden">
        <button
          type="button"
          onClick={() => {
            setSubTab('bank');
            setCategoryFilter('all');
            setPage(1);
          }}
          className="p-4 text-left border-r lg:border-r-0 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
        >
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Real Questions Loaded
          </div>
          <div className="mt-1.5 font-display text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {summaryCounts.total.toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {summaryCounts.packsCount} packs · {summaryCounts.subjectsCount} subjects
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setSubTab('bank');
            setCategoryFilter('exam');
            setPage(1);
          }}
          className="p-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
        >
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Entrance Exam
          </div>
          <div className="mt-1.5 font-display text-2xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
            {summaryCounts.exam.toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Grade 12 national prep
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setSubTab('bank');
            setCategoryFilter('practice');
            setPage(1);
          }}
          className="p-4 text-left border-r lg:border-r-0 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
        >
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Practice &amp; Quiz
          </div>
          <div className="mt-1.5 font-display text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {summaryCounts.practice.toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Unit-level exercises
          </div>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('huggingface')}
          className="p-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
        >
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Hugging Face Live
          </div>
          <div className="mt-1.5 font-display text-2xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
            {hfLoading && !hfOverview
              ? '...'
              : (hfOverview?.totalQuestions ?? 0).toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
            {hfOverview
              ? `${hfOverview.dbLinkedQuestions.toLocaleString()} linked · ${hfOverview.unlinkedQuestions.toLocaleString()} new`
              : 'Inspect dataset repo'}
          </div>
        </button>
      </div>

      {/* Grade Breakdown Selector Bar (Grades 9–12 Separated) */}
      {subTab === 'bank' && (
        <div className="grid grid-cols-2 sm:grid-cols-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 overflow-hidden">
          <button
            type="button"
            onClick={() => selectGradeTab('all')}
            className={`col-span-2 sm:col-span-1 px-3.5 py-3 text-left transition-colors ${
              gradeFilter === 'all'
                ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-b-2 sm:border-b-0 sm:border-t-2 border-t-emerald-600 dark:border-t-emerald-400'
                : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                All Grades
              </span>
              <span className="font-mono text-xs font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                {summaryCounts.total.toLocaleString()}
              </span>
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {summaryCounts.packsCount} packs · 9–12
            </div>
          </button>

          {resolvedGradeBreakdown.map((g) => {
            const active = gradeFilter === String(g.grade);
            const totalOfficial = getOfficialGradeUnitCount(g.grade);
            return (
              <button
                key={g.grade}
                type="button"
                onClick={() => selectGradeTab(String(g.grade))}
                className={`px-3.5 py-3 text-left transition-colors ${
                  active
                    ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-t-2 border-t-emerald-600 dark:border-t-emerald-400'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Grade {g.grade}
                  </span>
                  <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                    {g.total.toLocaleString()}
                  </span>
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                  {g.practice.toLocaleString()}P · {g.exam.toLocaleString()}E ·{' '}
                  {g.coveredUnits ?? 0}/{totalOfficial}U
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Grade -> Subject -> Unit Coverage & Remaining Units Panel */}
      {subTab === 'bank' && (
        <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={() => setUnitMatrixOpen((v) => !v)}
              className="flex items-center gap-2 text-left min-w-0"
            >
              {unitMatrixOpen ? (
                <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
              )}
              <div className="min-w-0">
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {gradeFilter === 'all'
                    ? 'Grade 9–12 · Subject by Unit & Remaining Units'
                    : `Grade ${gradeFilter} · Subject by Unit & Remaining Units`}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {gradeSubjectUnitTree
                    .reduce((acc, g) => acc + g.coveredUnits, 0)
                    .toLocaleString()}{' '}
                  /{' '}
                  {gradeSubjectUnitTree
                    .reduce((acc, g) => acc + g.totalUnits, 0)
                    .toLocaleString()}{' '}
                  units covered ·{' '}
                  <span className="text-amber-700 dark:text-amber-400 font-semibold">
                    {gradeSubjectUnitTree
                      .reduce((acc, g) => acc + g.remainingCount, 0)
                      .toLocaleString()}{' '}
                    units remaining
                  </span>
                </p>
              </div>
            </button>

            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-800 self-start sm:self-auto shrink-0">
              {(
                [
                  {id: 'all', label: 'All'},
                  {id: 'remaining', label: 'Remaining'},
                  {id: 'covered', label: 'Complete'},
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setUnitCoverageFilter(opt.id);
                    setUnitMatrixOpen(true);
                  }}
                  className={`min-h-[30px] px-2.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
                    unitCoverageFilter === opt.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {unitMatrixOpen && (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {gradeSubjectUnitTree.map((gradeBlock) => (
                <div key={gradeBlock.grade} className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {/* Grade Banner inside tree */}
                  <div className="px-4 py-2.5 bg-slate-50/40 dark:bg-slate-950/40 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold px-2 py-0.5 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900">
                        G{gradeBlock.grade}
                      </span>
                      <span className="font-display text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100">
                        Grade {gradeBlock.grade}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {gradeBlock.subjects.length} subjects
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs font-mono tabular-nums">
                      <span className="font-bold text-slate-900 dark:text-slate-100">
                        {gradeBlock.totalGradeQ.toLocaleString()} Q
                      </span>
                      <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                        {gradeBlock.coveredUnits}/{gradeBlock.totalUnits} covered
                      </span>
                      {gradeBlock.remainingCount > 0 ? (
                        <span className="text-amber-700 dark:text-amber-400 font-semibold">
                          {gradeBlock.remainingCount} remaining
                        </span>
                      ) : (
                        <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                          0 remaining
                        </span>
                      )}
                    </div>
                  </div>

                  {gradeBlock.subjects.length === 0 ? (
                    <div className="px-4 py-5 text-xs text-slate-500 dark:text-slate-400">
                      No subjects match the selected coverage filter for Grade {gradeBlock.grade}.
                    </div>
                  ) : (
                    gradeBlock.subjects.map((sub) => {
                      const isExpanded =
                        expandedSubjects[sub.key] ??
                        (gradeFilter !== 'all' || subjectFilter !== 'all');
                      const pct = Math.round(
                        (sub.coveredCount / Math.max(1, sub.units.length)) * 100
                      );
                      const remainingLabels = sub.remainingUnits
                        .map((u) => `U${u.unitNumber}`)
                        .join(', ');

                      return (
                        <div key={sub.key} className="px-4 py-3 space-y-2.5">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedSubjects((prev) => ({
                                  ...prev,
                                  [sub.key]: !isExpanded,
                                }))
                              }
                              className="flex items-start sm:items-center gap-2 text-left min-w-0 flex-1"
                            >
                              {isExpanded ? (
                                <ChevronUp className="w-4 h-4 text-slate-400 shrink-0 mt-0.5 sm:mt-0" />
                              ) : (
                                <ChevronDown className="w-4 h-4 text-slate-400 shrink-0 mt-0.5 sm:mt-0" />
                              )}
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                  <span className="font-display text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                                    {sub.subject}
                                  </span>
                                  <span className="font-mono text-xs font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                                    {sub.totalQ.toLocaleString()} Q
                                  </span>
                                  {sub.examQ > 0 && (
                                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                      ({sub.practiceQ}P · {sub.examQ}E)
                                    </span>
                                  )}
                                </div>
                                <div className="mt-0.5 text-[11px] tabular-nums">
                                  <span className="text-slate-600 dark:text-slate-400">
                                    {sub.coveredCount}/{sub.units.length} units
                                  </span>
                                  {sub.remainingUnits.length > 0 ? (
                                    <span className="text-amber-700 dark:text-amber-400 font-medium ml-1.5">
                                      · Remaining ({sub.remainingUnits.length}): {remainingLabels}
                                    </span>
                                  ) : (
                                    <span className="text-emerald-700 dark:text-emerald-400 font-medium ml-1.5">
                                      · All units covered
                                    </span>
                                  )}
                                </div>
                              </div>
                            </button>

                            <div className="flex items-center gap-2.5 shrink-0 pl-6 sm:pl-0">
                              <div className="w-24 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-all ${
                                    sub.remainingUnits.length === 0
                                      ? 'bg-emerald-500'
                                      : 'bg-amber-500'
                                  }`}
                                  style={{width: `${pct}%`}}
                                />
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setGradeFilter(String(sub.grade));
                                  setSubjectFilter(sub.subject);
                                  setUnitFilter('all');
                                  setPackFilter('all');
                                  setPage(1);
                                }}
                                className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap"
                              >
                                Filter
                              </button>
                            </div>
                          </div>

                          {isExpanded && (
                            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2 pl-0 sm:pl-6">
                              {sub.units.map((u) => {
                                const isMissing = u.total === 0;
                                const isSelected =
                                  gradeFilter === String(sub.grade) &&
                                  subjectFilter.toLowerCase() === sub.subject.toLowerCase() &&
                                  unitFilter === String(u.unitNumber);
                                return (
                                  <div
                                    key={u.unitNumber}
                                    className={`rounded-lg border p-2.5 flex flex-col justify-between gap-1.5 transition-colors ${
                                      isSelected
                                        ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/40'
                                        : isMissing
                                          ? 'border-dashed border-amber-300 dark:border-amber-800/80 bg-amber-50/30 dark:bg-amber-950/15'
                                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-emerald-400'
                                    }`}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setGradeFilter(String(sub.grade));
                                        setSubjectFilter(sub.subject);
                                        setUnitFilter(String(u.unitNumber));
                                        setPackFilter('all');
                                        setPage(1);
                                      }}
                                      title={u.fullTitle}
                                      className="text-left space-y-0.5 min-w-0"
                                    >
                                      <div className="flex items-center justify-between gap-1">
                                        <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                                          U{u.unitNumber}
                                        </span>
                                        <span
                                          className={`font-mono text-xs font-bold tabular-nums ${
                                            isMissing
                                              ? 'text-amber-700 dark:text-amber-400'
                                              : 'text-emerald-700 dark:text-emerald-400'
                                          }`}
                                        >
                                          {u.total > 0 ? `${u.total} Q` : '0 Q'}
                                        </span>
                                      </div>
                                      {u.shortTitle && (
                                        <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                                          {u.shortTitle}
                                        </div>
                                      )}
                                    </button>

                                    <div className="flex items-center justify-between gap-1 text-[10px] tabular-nums">
                                      {isMissing ? (
                                        <>
                                          <span className="text-amber-700 dark:text-amber-400 font-semibold">
                                            Remaining
                                          </span>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              openCreateModal({
                                                grade: sub.grade,
                                                subject: sub.subject,
                                                unit: u.unitNumber,
                                              })
                                            }
                                            className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap"
                                          >
                                            + Add
                                          </button>
                                        </>
                                      ) : (
                                        <span className="text-slate-500 dark:text-slate-400 font-mono">
                                          {u.practice + u.quiz}P{u.exam > 0 ? ` · ${u.exam}E` : ''}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Underline Workspace Tabs */}
      <div className="border-b border-slate-200 dark:border-slate-800 flex items-center gap-5 overflow-x-auto no-scrollbar">
        {[
          {id: 'bank' as const, label: `Questions (${filteredTotal.toLocaleString()})`},
          {
            id: 'huggingface' as const,
            label: `Hugging Face Sync${hfOverview ? ` (${hfOverview.totalJsonFiles})` : ''}`,
          },
          {id: 'io' as const, label: 'Import / Export'},
        ].map((tab) => {
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => startTransition(() => setSubTab(tab.id))}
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

      {/* ==================== TAB 1: QUESTION BANK CRUD ==================== */}
      {subTab === 'bank' && (
        <div className="space-y-4">
          {/* learning_contents Pack Filter */}
          {packs.length > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-400 whitespace-nowrap">
                Content Pack:
              </label>
              <select
                aria-label="Filter by learning_contents question pack"
                value={packFilter}
                onChange={(e) => {
                  setPackFilter(e.target.value);
                  setPage(1);
                }}
                className="min-h-[40px] flex-1 max-w-2xl px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs sm:text-sm"
              >
                <option value="all">
                  {gradeFilter === 'all'
                    ? `All learning_contents packs (${visiblePacks.length} packs)`
                    : `All Grade ${gradeFilter} packs (${visiblePacks.length} packs)`}
                </option>
                {visiblePacks.map((p) => (
                  <option key={p.id} value={p.id}>
                    G{p.grade} · {p.subject} · U{p.unit_number} — {p.title} ({p.total} Q
                    {p.exam > 0 ? ` · ${p.exam}E` : ''})
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Filters: Search + Subject + Unit + Category + Stream */}
          <div className="space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Search question, option, or explanation..."
                className="w-full min-h-[42px] pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <select
                aria-label="Filter by subject"
                value={subjectFilter}
                onChange={(e) => {
                  setSubjectFilter(e.target.value);
                  setUnitFilter('all');
                  setPackFilter('all');
                  setPage(1);
                }}
                className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs sm:text-sm"
              >
                <option value="all">
                  {gradeFilter === 'all' ? 'All Subjects' : `All Grade ${gradeFilter} Subjects`}
                </option>
                {subjects.map((sub) => (
                  <option key={sub} value={sub}>
                    {sub}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by unit"
                value={unitFilter}
                onChange={(e) => {
                  setUnitFilter(e.target.value);
                  setPage(1);
                }}
                className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs sm:text-sm"
              >
                <option value="all">All Units</option>
                {availableUnits.map((u) => {
                  const cat = selectedUnitCatalog.find((x) => x.unitNumber === u);
                  const shortName = cat
                    ? ` — ${cat.enUnit.replace(/^Unit\s+\d+:\s*/i, '')}`
                    : '';
                  return (
                    <option key={u} value={String(u)}>
                      Unit {u}
                      {shortName}
                    </option>
                  );
                })}
              </select>

              <select
                aria-label="Filter by category"
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value);
                  setPage(1);
                }}
                className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs sm:text-sm"
              >
                <option value="all">All Categories</option>
                <option value="exam">Entrance Exam</option>
                <option value="practice">Practice</option>
                <option value="quiz">Quiz</option>
              </select>

              <select
                aria-label="Filter by stream"
                value={streamFilter}
                onChange={(e) => {
                  setStreamFilter(e.target.value);
                  setPage(1);
                }}
                className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs sm:text-sm"
              >
                <option value="all">All Streams</option>
                <option value="Natural">Natural (+ General)</option>
                <option value="Social">Social (+ General)</option>
                <option value="General">General (Natural &amp; Social)</option>
              </select>
            </div>

            {/* Filter Action Strip: Direct Add, Select, Edit & Delete right at the Filter */}
            <div className="rounded-xl bg-slate-50/80 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2.5">
                {filteredTotal > 0 && (
                  <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={
                        questions.length > 0 && questions.every((q) => selectedIds.has(q.id))
                      }
                      onChange={(e) => {
                        setConfirmBulkDelete('none');
                        if (e.target.checked) {
                          setSelectedIds((prev) => {
                            const next = new Set(prev);
                            for (const q of questions) next.add(q.id);
                            return next;
                          });
                        } else {
                          setSelectedIds((prev) => {
                            const next = new Set(prev);
                            for (const q of questions) next.delete(q.id);
                            return next;
                          });
                        }
                      }}
                      className="w-4 h-4 accent-emerald-600 rounded"
                    />
                    <span>Select Page</span>
                  </label>
                )}

                {filteredTotal > questions.length && (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmBulkDelete('none');
                      setSelectedIds(new Set(filteredQuestions.map((q) => q.id)));
                    }}
                    className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline tabular-nums"
                  >
                    Select All Matched ({filteredTotal.toLocaleString()})
                  </button>
                )}

                <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                  {selectedIds.size > 0 ? (
                    <strong className="text-emerald-700 dark:text-emerald-400">
                      {selectedIds.size.toLocaleString()} selected
                    </strong>
                  ) : hasActiveFilters ? (
                    `Matched ${filteredTotal.toLocaleString()} of ${summaryCounts.total.toLocaleString()}`
                  ) : (
                    `Showing all ${filteredTotal.toLocaleString()} questions`
                  )}
                </span>

                {selectedIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedIds(new Set());
                      setConfirmBulkDelete('none');
                    }}
                    className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 underline"
                  >
                    Unselect
                  </button>
                )}

                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      clearAllFilters();
                      setSelectedIds(new Set());
                      setConfirmBulkDelete('none');
                    }}
                    className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                  >
                    Clear filters
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {(categoryFilter === 'practice' || categoryFilter === 'quiz') && (
                  <button
                    type="button"
                    onClick={() =>
                      downloadQuestionsAsJson(
                        buildPracticeSampleItems({
                          grade: gradeFilter !== 'all' ? Number(gradeFilter) : undefined,
                          subject: subjectFilter !== 'all' ? subjectFilter : undefined,
                          unit: unitFilter !== 'all' ? Number(unitFilter) : undefined,
                        }),
                        'practice_sample_all_types.json'
                      )
                    }
                    className="inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-lg border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/60"
                    title="Download Practice sample JSON with Multiple Choice, True/False & Blank Space"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Sample JSON (MCQ + T/F + Blank)</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => openCreateModal()}
                  className="inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Plus className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Add Here</span>
                </button>

                {(selectedIds.size > 0 || (hasActiveFilters && filteredTotal > 0)) && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        openBulkEditModal(selectedIds.size > 0 ? 'selected' : 'filtered')
                      }
                      className="inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 tabular-nums"
                    >
                      <Edit3 className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                      <span>
                        {selectedIds.size > 0
                          ? `Edit Selected (${selectedIds.size.toLocaleString()})`
                          : `Edit Filtered (${filteredTotal.toLocaleString()})`}
                      </span>
                    </button>

                    {confirmBulkDelete !== 'none' ? (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={bulkDeleting}
                          onClick={() =>
                            handleBulkDeleteIds(
                              confirmBulkDelete === 'selected' ? 'selected' : 'filtered'
                            )
                          }
                          className="min-h-[32px] px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold disabled:opacity-50 tabular-nums"
                        >
                          {bulkDeleting
                            ? 'Deleting...'
                            : `Confirm Delete ${
                                confirmBulkDelete === 'selected'
                                  ? selectedIds.size.toLocaleString()
                                  : filteredTotal.toLocaleString()
                              }`}
                        </button>
                        <button
                          type="button"
                          disabled={bulkDeleting}
                          onClick={() => setConfirmBulkDelete('none')}
                          className="min-h-[32px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold text-slate-600 dark:text-slate-300"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmBulkDelete(
                            selectedIds.size > 0 ? 'selected' : 'filtered'
                          )
                        }
                        className="inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50/70 dark:bg-red-950/30 text-xs font-semibold text-red-700 dark:text-red-400 hover:bg-red-100/70 dark:hover:bg-red-950/60 tabular-nums"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>
                          {selectedIds.size > 0
                            ? `Delete Selected (${selectedIds.size.toLocaleString()})`
                            : `Delete Filtered (${filteredTotal.toLocaleString()})`}
                        </span>
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            {loading && questions.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                Loading questions across all curriculum packs...
              </div>
            ) : questions.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  No questions match your current filters.
                </p>
                <div className="flex items-center justify-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => openCreateModal()}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Add Question</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubTab('io')}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Import CSV / Excel / JSON</span>
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/80 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
                  <span className="font-mono tabular-nums">
                    Showing {pageStart.toLocaleString()}–{pageEnd.toLocaleString()} of{' '}
                    {filteredTotal.toLocaleString()}
                  </span>
                  <div className="flex items-center gap-2 flex-wrap">
                    <select
                      aria-label="Questions per page"
                      value={pageSize === 'all' ? 'all' : String(pageSize)}
                      onChange={(e) => {
                        const val = e.target.value;
                        setPageSize(val === 'all' ? 'all' : Number(val));
                        setPage(1);
                      }}
                      className="min-h-[32px] px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold"
                    >
                      <option value="50">50 / page</option>
                      <option value="100">100 / page</option>
                      <option value="250">250 / page</option>
                      <option value="all">Show All ({filteredTotal.toLocaleString()})</option>
                    </select>
                    {totalPages > 1 && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={safePage <= 1 || loading}
                          onClick={() => setPage((p) => Math.max(1, p - 1))}
                          className="inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold disabled:opacity-40"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                          <span>Prev</span>
                        </button>
                        <span className="font-mono px-1.5 tabular-nums">
                          {safePage} / {totalPages}
                        </span>
                        <button
                          type="button"
                          disabled={safePage >= totalPages || loading}
                          onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                          className="inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold disabled:opacity-40"
                        >
                          <span>Next</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {questions.map((item) => (
                    <QuestionRow
                      key={item.id}
                      item={item}
                      isExpanded={expandedId === item.id}
                      isConfirming={confirmDeleteId === item.id}
                      isChecked={selectedIds.has(item.id)}
                      isDeleting={deletingId === item.id}
                      onToggleSelect={toggleSelectId}
                      onPreview={setPreviewId}
                      onToggleExpand={handleToggleExpand}
                      onEdit={openEditModal}
                      onRequestDelete={setConfirmDeleteId}
                      onCancelDelete={handleCancelDelete}
                      onConfirmDelete={handleDeleteQuestion}
                    />
                  ))}
                </div>

                {totalPages > 1 && (
                  <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/80 flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
                    <span className="font-mono tabular-nums">
                      Page {safePage} of {totalPages}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={safePage <= 1 || loading}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        className="inline-flex items-center gap-1 min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold disabled:opacity-40"
                      >
                        <ChevronLeft className="w-4 h-4" />
                        <span>Previous</span>
                      </button>
                      <button
                        type="button"
                        disabled={safePage >= totalPages || loading}
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        className="inline-flex items-center gap-1 min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold disabled:opacity-40"
                      >
                        <span>Next</span>
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 2: HUGGING FACE SYNC ==================== */}
      {subTab === 'huggingface' && (
        <div className="space-y-4">
          {hfError && (
            <div
              role="alert"
              className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 px-4 py-3 text-xs text-red-700 dark:text-red-300"
            >
              {hfError}
            </div>
          )}

          {/* Repo Summary Bar */}
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Connected Dataset Repository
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
                      ? 'Connected'
                      : 'Fallback / Link mode'}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {hfOverview?.repoError
                  ? hfOverview.repoError
                  : hfOverview?.hasWriteToken
                    ? 'HF_TOKEN is configured server-side — direct dataset push enabled.'
                    : 'Add HF_TOKEN (write token) and optional HF_DATASET_REPO in Vercel to push JSONs directly.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => loadHfOverview(true)}
              disabled={hfLoading}
              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${hfLoading ? 'animate-spin' : ''}`} />
              <span>Rescan HF</span>
            </button>
          </div>

          {/* Push & Import Side by Side */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Import by HF URL */}
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Import JSON from Hugging Face URL
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Reads JSON server-side from huggingface.co or *.hf.co
                </p>
              </div>
              <input
                type="url"
                value={hfImportUrl}
                onChange={(e) => setHfImportUrl(e.target.value)}
                placeholder="https://huggingface.co/datasets/.../resolve/main/questions.json"
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950 text-xs font-mono"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!hfImportUrl.trim() || hfImporting !== null}
                  onClick={() => handleHfAction(hfImportUrl, 'preview')}
                  className="min-h-[38px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  {hfImporting === hfImportUrl.trim() ? 'Loading...' : 'Preview Count'}
                </button>
                <button
                  type="button"
                  disabled={!hfImportUrl.trim() || hfImporting !== null}
                  onClick={() => handleHfAction(hfImportUrl, 'import')}
                  className="min-h-[38px] px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  Import to Bank
                </button>
              </div>
              {hfPreview && (
                <div className="rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/30 p-3 text-xs text-emerald-900 dark:text-emerald-200 flex items-center justify-between gap-2">
                  <span className="tabular-nums">
                    Found <strong>{hfPreview.total}</strong> questions in{' '}
                    <span className="font-mono">{hfPreview.sourceFile}</span> ({hfPreview.practice}P /{' '}
                    {hfPreview.exam}E)
                  </span>
                  <button
                    type="button"
                    onClick={() => handleHfAction(hfImportUrl, 'import')}
                    className="font-semibold underline shrink-0"
                  >
                    Import Now
                  </button>
                </div>
              )}
            </div>

            {/* Push Filtered Questions to HF */}
            <form
              onSubmit={handlePushToHf}
              className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3"
            >
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Push Filtered Bank to Hugging Face
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  Uploads up to 1,000 filtered questions ({filteredTotal.toLocaleString()} matched) as structured JSON
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  required
                  value={hfPushPath}
                  onChange={(e) => setHfPushPath(e.target.value)}
                  placeholder="questions/g12_physics.json"
                  className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950 text-xs font-mono"
                />
                <input
                  type="text"
                  value={hfCommitMsg}
                  onChange={(e) => setHfCommitMsg(e.target.value)}
                  placeholder="Commit note (optional)"
                  className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950 text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={hfPushing || filteredTotal === 0}
                className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-4 rounded-lg bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-slate-200 text-white dark:text-slate-900 text-xs font-semibold disabled:opacity-50"
              >
                <CloudUpload className="w-4 h-4" />
                <span>
                  {hfPushing
                    ? 'Pushing to Hugging Face...'
                    : `Push ${Math.min(1000, filteredTotal).toLocaleString()} Questions`}
                </span>
              </button>
              {hfPushResult && (
                <div className="rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/30 p-3 text-xs text-emerald-900 dark:text-emerald-200 flex items-center justify-between gap-2">
                  <span>
                    Committed {hfPushResult.total} Q to{' '}
                    <span className="font-mono">{hfPushResult.path}</span>
                  </span>
                  <a
                    href={hfPushResult.commitUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-semibold underline shrink-0"
                  >
                    <span>View</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              )}
            </form>
          </div>

          {/* Linked vs Unlinked Summary Strip */}
          {hfOverview && (
            <div className="grid grid-cols-2 lg:grid-cols-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800 overflow-hidden">
              <div className="p-3.5 border-r lg:border-r-0 border-slate-200 dark:border-slate-800">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  DB-Linked Questions
                </div>
                <div className="mt-1 font-display text-xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                  {hfOverview.dbLinkedQuestions.toLocaleString()}
                </div>
              </div>
              <div className="p-3.5">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Unlinked HF Questions
                </div>
                <div className="mt-1 font-display text-xl font-bold text-amber-700 dark:text-amber-400 tabular-nums">
                  {hfOverview.unlinkedQuestions.toLocaleString()}
                </div>
              </div>
              <div className="p-3.5 border-r lg:border-r-0 border-slate-200 dark:border-slate-800">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Linked Files (In DB)
                </div>
                <div className="mt-1 font-display text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                  {hfOverview.linkedCount.toLocaleString()}
                </div>
              </div>
              <div className="p-3.5">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Unlinked Files (Not in DB)
                </div>
                <div className="mt-1 font-display text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                  {hfOverview.unlinkedCount.toLocaleString()}
                </div>
              </div>
            </div>
          )}

          {/* Grade / Subject / Unit Question Breakdown */}
          {hfOverview && hfOverview.unitBreakdown && hfOverview.unitBreakdown.length > 0 && (
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="px-4 sm:px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Questions by Grade · Subject · Unit
                </h3>
                <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {hfOverview.unitBreakdown.length} units
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-4">Unit</th>
                      <th className="py-2.5 px-4 text-right">Total Q</th>
                      <th className="py-2.5 px-4 text-right">Practice</th>
                      <th className="py-2.5 px-4 text-right">Exam</th>
                      <th className="py-2.5 px-4 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs sm:text-sm">
                    {hfOverview.unitBreakdown.map((u) => (
                      <tr key={u.key} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          <span className="font-mono text-xs text-slate-500 dark:text-slate-400 mr-1.5">
                            G{u.grade}
                          </span>
                          {normalizeSubjectName(u.subject) || u.subject}
                          <span className="font-mono text-xs text-slate-500 dark:text-slate-400 ml-1.5">
                            · U{u.unit_number}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums">
                          {u.totalQuestions.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                          {u.practiceCount.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-emerald-700 dark:text-emerald-400 tabular-nums">
                          {u.examCount.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                          <span className="text-emerald-700 dark:text-emerald-400">
                            {u.dbLinkedCount} DB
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

          {/* Per-File Live Counts Table */}
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-4 sm:px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Dataset Files &amp; Live Counts
                </h3>
                <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  ({filteredHfFiles.length})
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-800">
                  {[
                    {id: 'all' as const, label: 'All'},
                    {id: 'linked' as const, label: 'In DB'},
                    {id: 'unlinked' as const, label: 'Unlinked'},
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setHfLinkFilter(opt.id)}
                      className={`min-h-[30px] px-2.5 rounded-md text-xs font-semibold transition-colors ${
                        hfLinkFilter === opt.id
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <input
                  type="search"
                  value={hfSearch}
                  onChange={(e) => setHfSearch(e.target.value)}
                  placeholder="Filter path..."
                  className="min-h-[32px] w-40 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
            </div>

            {!hfOverview || filteredHfFiles.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                {hfLoading
                  ? 'Scanning Hugging Face repository...'
                  : 'No Hugging Face files match the current filter.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-4">File Path</th>
                      <th className="py-2.5 px-4">DB Status</th>
                      <th className="py-2.5 px-4">Scope</th>
                      <th className="py-2.5 px-4 text-right">Total</th>
                      <th className="py-2.5 px-4 text-right">Practice</th>
                      <th className="py-2.5 px-4 text-right">Exam</th>
                      <th className="py-2.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs sm:text-sm">
                    {filteredHfFiles.map((f: HuggingFaceFileStat) => {
                      const targetPath = f.hfPath || f.path;
                      const confirming = confirmHfDeletePath === targetPath;
                      const isJson =
                        f.fileKind === 'question_json' || f.fileKind === 'entrance_json';
                      return (
                        <tr
                          key={`${f.url}-${f.path}`}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                        >
                          <td className="py-2.5 px-4 max-w-[260px]">
                            <div className="font-mono text-xs text-slate-900 dark:text-slate-100 truncate">
                              {f.path}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {f.error
                                ? f.error
                                : f.size
                                  ? formatFileBytes(f.size)
                                  : f.fileKind}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 whitespace-nowrap text-xs">
                            {f.inDatabase ? (
                              <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                                <Link2 className="w-3 h-3" />
                                <span>In DB</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400">
                                <Unlink className="w-3 h-3" />
                                <span>Unlinked</span>
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap tabular-nums">
                            {f.grade ? `G${f.grade}` : '—'} ·{' '}
                            {normalizeSubjectName(f.subject) || 'No subject'}
                            {f.unit_number ? ` · U${f.unit_number}` : ''}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                            {f.total.toLocaleString()}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                            {f.practice.toLocaleString()}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono text-emerald-700 dark:text-emerald-400 tabular-nums">
                            {f.exam.toLocaleString()}
                          </td>
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            {confirming ? (
                              <div className="inline-flex items-center gap-1.5">
                                {f.inDatabase && f.dbContentId && (
                                  <label className="inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={hfDeleteDbToo}
                                      onChange={(e) => setHfDeleteDbToo(e.target.checked)}
                                      className="accent-red-600"
                                    />
                                    <span>+DB</span>
                                  </label>
                                )}
                                <button
                                  type="button"
                                  disabled={deletingHfPath === targetPath}
                                  onClick={() => handleDeleteHfFile(f, hfDeleteDbToo)}
                                  className="min-h-[30px] px-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold disabled:opacity-50"
                                >
                                  {deletingHfPath === targetPath ? '...' : 'Confirm'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmHfDeletePath(null);
                                    setHfDeleteDbToo(false);
                                  }}
                                  className="min-h-[30px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1.5">
                                {!f.inDatabase && onNavigate && (
                                  <button
                                    type="button"
                                    onClick={() => onNavigate('contents')}
                                    className="inline-flex items-center gap-1 min-h-[30px] px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                                  >
                                    Link
                                  </button>
                                )}
                                {isJson && (
                                  <button
                                    type="button"
                                    disabled={hfImporting !== null}
                                    onClick={() => {
                                      setHfImportUrl(f.url);
                                      handleHfAction(f.url, 'import');
                                    }}
                                    className="inline-flex items-center gap-1 min-h-[30px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                                  >
                                    {hfImporting === f.url
                                      ? '...'
                                      : f.inDatabase
                                        ? 'Sync DB'
                                        : 'Link Pack'}
                                  </button>
                                )}
                                {f.onHuggingFace && (
                                  <button
                                    type="button"
                                    disabled={!hfOverview?.hasWriteToken}
                                    title={
                                      hfOverview?.hasWriteToken
                                        ? 'Delete from Hugging Face'
                                        : 'Set HF_TOKEN (write token) on server to delete from HF'
                                    }
                                    onClick={() => {
                                      setConfirmHfDeletePath(targetPath);
                                      setHfDeleteDbToo(false);
                                    }}
                                    aria-label="Delete from Hugging Face"
                                    className="min-h-[30px] min-w-[30px] inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-40"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 3: IMPORT / EXPORT & SAMPLES ==================== */}
      {subTab === 'io' && (
        <div className="space-y-4">
          {/* Multi-File Drag & Drop Upload */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              handleFilesSelected(e.dataTransfer.files, Boolean(importPreview?.files?.length));
            }}
            className={`rounded-xl border-2 border-dashed p-6 sm:p-8 text-center transition-colors ${
              dragActive
                ? 'border-emerald-500 bg-emerald-50/50 dark:bg-emerald-950/30'
                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900'
            }`}
          >
            <FileUp className="w-8 h-8 text-emerald-600 dark:text-emerald-400 mx-auto" />
            <h3 className="mt-2 font-display text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
              Upload Multiple Question Files (JSON, CSV, or Excel)
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-lg mx-auto">
              Select or drag &amp; drop one or many <span className="font-mono">.json</span>,{' '}
              <span className="font-mono">.xlsx</span>, <span className="font-mono">.xls</span>, or{' '}
              <span className="font-mono">.csv</span> files at once. All files are combined, validated, and auto-grouped by Grade, Subject &amp; Unit.
            </p>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".json,.csv,.xlsx,.xls"
              className="hidden"
              onChange={(e) => handleFilesSelected(e.target.files, false)}
            />
            <input
              ref={addMoreFileInputRef}
              type="file"
              multiple
              accept=".json,.csv,.xlsx,.xls"
              className="hidden"
              onChange={(e) => handleFilesSelected(e.target.files, true)}
            />
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={parsingFile}
                className="inline-flex items-center justify-center gap-2 min-h-[42px] px-5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-60"
              >
                <Upload className="w-4 h-4" />
                <span>{parsingFile ? 'Reading files...' : 'Choose Multiple Files'}</span>
              </button>
              {importPreview?.files && importPreview.files.length > 0 && (
                <button
                  type="button"
                  onClick={() => addMoreFileInputRef.current?.click()}
                  disabled={parsingFile}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 disabled:opacity-60"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add More Files</span>
                </button>
              )}
            </div>
          </div>

          {importProgress && (
            <div
              role="status"
              className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 px-4 py-3 text-xs text-emerald-900 dark:text-emerald-200 flex items-center justify-between gap-3"
            >
              <span>
                Uploading batch {importProgress.batch} of {importProgress.totalBatches} to Hugging Face &amp; learning_contents...
              </span>
              <span className="font-mono font-semibold tabular-nums">
                {importProgress.saved.toLocaleString()} / {importProgress.total.toLocaleString()}
              </span>
            </div>
          )}

          {/* Live Multi-File Validation Preview */}
          {importPreview && (
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    Validation Preview · <span className="font-mono">{importFileName}</span>
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    <strong className="text-emerald-700 dark:text-emerald-400">
                      {importPreview.valid.length.toLocaleString()} valid
                    </strong>{' '}
                    ·{' '}
                    <strong
                      className={
                        importPreview.errors.length > 0
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-500'
                      }
                    >
                      {importPreview.errors.length.toLocaleString()} errors
                    </strong>
                    {importPreview.files && importPreview.files.length > 1
                      ? ` across ${importPreview.files.length} files`
                      : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {packs.length > 0 && (
                    <select
                      aria-label="Target learning_contents pack"
                      value={importTargetPackId}
                      onChange={(e) => setImportTargetPackId(e.target.value)}
                      className="min-h-[38px] max-w-[230px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    >
                      <option value="">Auto-group by Grade / Unit</option>
                      {packs.map((p) => (
                        <option key={p.id} value={p.id}>
                          G{p.grade} {p.subject} U{p.unit_number} ({p.content_type})
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setImportPreview(null);
                      setImportFileName(null);
                    }}
                    className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    Discard All
                  </button>
                  <button
                    type="button"
                    disabled={importPreview.valid.length === 0 || committingImport}
                    onClick={handleCommitBulkImport}
                    className="min-h-[38px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    {committingImport
                      ? 'Saving...'
                      : `Save ${importPreview.valid.length.toLocaleString()} to Pack`}
                  </button>
                </div>
              </div>

              {/* Per-File Breakdown */}
              {importPreview.files && importPreview.files.length > 0 && (
                <div className="px-4 sm:px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-2">
                  <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                    Uploaded Files ({importPreview.files.length})
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {importPreview.files.map((f) => (
                      <div
                        key={f.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {f.fileName}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {formatFileBytes(f.fileSize)} ·{' '}
                            <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                              {f.valid.length} valid
                            </span>
                            {f.errors.length > 0 && (
                              <span className="text-red-600 dark:text-red-400 font-semibold ml-1.5">
                                · {f.errors.length} err
                              </span>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveImportFile(f.id)}
                          aria-label={`Remove ${f.fileName}`}
                          className="min-h-[30px] min-w-[30px] inline-flex items-center justify-center rounded-md text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {importPreview.errors.length > 0 && (
                <div className="px-4 sm:px-5 py-3 bg-red-50/60 dark:bg-red-950/30 border-b border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 space-y-1">
                  <div className="font-semibold">Rows with issues (will be skipped):</div>
                  <ul className="list-disc pl-5 space-y-0.5">
                    {importPreview.errors.slice(0, 8).map((err, i) => (
                      <li key={i}>
                        {err.fileName ? `[${err.fileName}] ` : ''}Row {err.row}: {err.message}
                      </li>
                    ))}
                    {importPreview.errors.length > 8 && (
                      <li>...and {importPreview.errors.length - 8} more</li>
                    )}
                  </ul>
                </div>
              )}

              {importPreview.valid.length > 0 && (
                <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-80 overflow-y-auto">
                  {importPreview.valid.slice(0, 25).map((q, idx) => (
                    <div key={idx} className="px-4 sm:px-5 py-3 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                          G{q.grade}
                        </span>
                        <span>·</span>
                        <span>{q.subject}</span>
                        <span>·</span>
                        <span>Unit {q.unit}</span>
                        <span>·</span>
                        <span>{q.category}</span>
                        <span>·</span>
                        <span className="font-mono text-slate-600 dark:text-slate-300">
                          {resolveQuestionType(q) === 'fill_blank'
                            ? 'Blank'
                            : resolveQuestionType(q) === 'true_false'
                              ? 'T/F'
                              : 'MCQ'}
                        </span>
                        <span>·</span>
                        <span className="font-mono text-emerald-700 dark:text-emerald-400 font-semibold">
                          Ans: {q.correct_answer}
                        </span>
                        {q.source_file && (
                          <>
                            <span>·</span>
                            <span className="font-mono text-[10px] text-slate-400">
                              {q.source_file}
                            </span>
                          </>
                        )}
                      </div>
                      <p className="text-xs sm:text-sm text-slate-900 dark:text-slate-100">
                        {q.question_text}
                      </p>
                    </div>
                  ))}
                  {importPreview.valid.length > 25 && (
                    <div className="px-5 py-2.5 text-xs text-slate-500 dark:text-slate-400 text-center">
                      Showing first 25 of {importPreview.valid.length.toLocaleString()} valid questions
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Sample JSON Form & Direct Paste */}
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div>
                <div className="flex items-center gap-2">
                  <Code2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Sample JSON Form &amp; Direct Paste
                  </h3>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Copy, edit, or paste valid JSON questions matching the mobile quiz schema and import directly.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    {id: 'practice' as const, label: 'Practice (All 3 Types)'},
                    {id: 'true_false' as const, label: 'True / False JSON'},
                    {id: 'fill_blank' as const, label: 'Blank Space JSON'},
                    {id: 'exam' as const, label: 'Entrance JSON'},
                    {id: 'pack' as const, label: 'Full Pack JSON'},
                  ] as const
                ).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleLoadJsonSample(preset.id)}
                    className={`min-h-[32px] px-2.5 rounded-lg border text-xs font-semibold transition-colors ${
                      jsonFormMode === preset.id
                        ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            {jsonFormError && (
              <div className="rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 px-3.5 py-2 text-xs text-red-700 dark:text-red-300">
                {jsonFormError}
              </div>
            )}

            <textarea
              aria-label="Sample JSON question input form"
              rows={11}
              spellCheck={false}
              value={jsonFormText}
              onChange={(e) => {
                setJsonFormText(e.target.value);
                if (jsonFormError) setJsonFormError(null);
              }}
              placeholder='{"questions": [{"grade": 10, "subject": "Biology", "unit_number": 1, "question_text": "...", "options": {"A": "...", "B": "...", "C": "...", "D": "..."}, "correct_answer": "A"}]}'
              className="w-full p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyJsonSample}
                  className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {copiedJsonSample ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedJsonSample ? 'Copied' : 'Copy JSON'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const blob = new Blob([jsonFormText], {type: 'application/json'});
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `sample_${jsonFormMode}_questions.json`;
                    document.body.appendChild(a);
                    a.click();
                    document.body.removeChild(a);
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download .json</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setJsonFormText('');
                    setJsonFormError(null);
                  }}
                  className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Clear
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={committingImport}
                  onClick={handlePreviewJsonForm}
                  className="min-h-[38px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  Validate &amp; Add to Preview
                </button>
                <button
                  type="button"
                  disabled={committingImport}
                  onClick={handleSaveJsonFormDirectly}
                  className="min-h-[38px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {committingImport ? 'Saving...' : 'Save JSON Questions'}
                </button>
              </div>
            </div>
          </div>

          {/* Sample Templates & Export */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Download Sample Templates
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Ready-to-edit Entrance Exam &amp; Practice Quiz examples
                </p>
              </div>

              <div className="space-y-3 divide-y divide-slate-200 dark:divide-slate-800">
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Grade 12 Entrance Exam Samples ({ENTRANCE_EXAM_SAMPLES.length} items)
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        downloadQuestionsAsJson(
                          ENTRANCE_EXAM_SAMPLES,
                          'entrance_exam_sample.json'
                        )
                      }
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>JSON</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        downloadQuestionsAsExcel(
                          ENTRANCE_EXAM_SAMPLES,
                          'entrance_exam_sample.xlsx'
                        )
                      }
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>Excel (.xlsx)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        downloadQuestionsAsCsv(
                          ENTRANCE_EXAM_SAMPLES,
                          'entrance_exam_sample.csv'
                        )
                      }
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>CSV</span>
                    </button>
                  </div>
                </div>

                <div className="pt-3 space-y-2">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Practice &amp; Unit Quiz Samples ({PRACTICE_QUIZ_SAMPLES.length} items — MCQ, True/False &amp; Blank Space)
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        downloadQuestionsAsJson(
                          buildPracticeSampleItems({
                            grade: gradeFilter !== 'all' ? Number(gradeFilter) : undefined,
                            subject: subjectFilter !== 'all' ? subjectFilter : undefined,
                            unit: unitFilter !== 'all' ? Number(unitFilter) : undefined,
                          }),
                          'practice_sample_all_types.json'
                        )
                      }
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/60"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>JSON (MCQ + T/F + Blank)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        downloadQuestionsAsJson(
                          PRACTICE_QUIZ_SAMPLES.filter((q) => isTrueFalseQuestion(q)),
                          'practice_true_false_sample.json'
                        )
                      }
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>True/False JSON</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        downloadQuestionsAsJson(
                          PRACTICE_QUIZ_SAMPLES.filter((q) => isFillBlankQuestion(q)),
                          'practice_blank_space_sample.json'
                        )
                      }
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Blank Space JSON</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        downloadQuestionsAsExcel(
                          PRACTICE_QUIZ_SAMPLES,
                          'practice_sample_all_types.xlsx'
                        )
                      }
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>Excel (.xlsx)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        downloadQuestionsAsCsv(
                          PRACTICE_QUIZ_SAMPLES,
                          'practice_sample_all_types.csv'
                        )
                      }
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>CSV</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Export Current Question Bank
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  Downloads all {filteredTotal.toLocaleString()} currently filtered questions
                </p>
              </div>
              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={filteredTotal === 0 || exportingFormat !== null}
                  onClick={() => handleExportFiltered('json')}
                  className="w-full flex items-center justify-between min-h-[44px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 disabled:opacity-50"
                >
                  <span className="inline-flex items-center gap-2">
                    <FileText className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    {exportingFormat === 'json'
                      ? 'Preparing JSON...'
                      : 'Export Hugging Face JSON'}
                  </span>
                  <Download className="w-3.5 h-3.5 text-slate-400" />
                </button>
                <button
                  type="button"
                  disabled={filteredTotal === 0 || exportingFormat !== null}
                  onClick={() => handleExportFiltered('xlsx')}
                  className="w-full flex items-center justify-between min-h-[44px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 disabled:opacity-50"
                >
                  <span className="inline-flex items-center gap-2">
                    <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    {exportingFormat === 'xlsx'
                      ? 'Preparing Excel...'
                      : 'Export Excel Spreadsheet (.xlsx)'}
                  </span>
                  <Download className="w-3.5 h-3.5 text-slate-400" />
                </button>
                <button
                  type="button"
                  disabled={filteredTotal === 0 || exportingFormat !== null}
                  onClick={() => handleExportFiltered('csv')}
                  className="w-full flex items-center justify-between min-h-[44px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 disabled:opacity-50"
                >
                  <span className="inline-flex items-center gap-2">
                    <Download className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    {exportingFormat === 'csv' ? 'Preparing CSV...' : 'Export CSV'}
                  </span>
                  <Download className="w-3.5 h-3.5 text-slate-400" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== ADD / EDIT QUESTION MODAL ==================== */}
      <BottomSheetModal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingId ? 'Edit Question' : 'Add Question'}
        subtitle="Add Grade 9–12 practice or entrance exam multiple-choice items"
      >
        <form onSubmit={handleSaveQuestion} className="space-y-4">
          {!editingId && (
            <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
              <span className="text-slate-600 dark:text-slate-400">
                Have multiple files or JSON text?
              </span>
              <button
                type="button"
                onClick={() => {
                  setEditorOpen(false);
                  setSubTab('io');
                  setJsonFormText(
                    buildSampleJsonText(form.category === 'exam' ? 'exam' : 'practice', {
                      grade: form.grade,
                      subject: form.subject,
                      unit: form.unit,
                    })
                  );
                }}
                className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap"
              >
                Open Sample JSON &amp; Multi-File →
              </button>
            </div>
          )}

          {formError && (
            <div className="rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
              {formError}
            </div>
          )}

          {!editingId && packs.length > 0 && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Target <span className="font-mono">learning_contents</span> Pack
              </label>
              <select
                value={form.content_id}
                onChange={(e) => {
                  const pid = e.target.value;
                  const match = packs.find((p) => p.id === pid);
                  setForm({
                    ...form,
                    content_id: pid,
                    grade: match?.grade ?? form.grade,
                    subject: match?.subject ?? form.subject,
                    unit: match?.unit_number ?? form.unit,
                    category:
                      match?.content_type === 'entrance_json'
                        ? 'exam'
                        : match?.content_type === 'question_json'
                          ? 'practice'
                          : form.category,
                  });
                }}
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs sm:text-sm"
              >
                <option value="">Auto-match or create new pack by Grade / Subject / Unit</option>
                {packs.map((p) => (
                  <option key={p.id} value={p.id}>
                    G{p.grade} · {p.subject} · U{p.unit_number} — {p.title} ({p.total} Q)
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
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
                    unit: Math.min(form.unit, maxUnits),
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
                Subject
              </label>
              <input
                type="text"
                required
                list="subject-suggestions"
                value={form.subject}
                onChange={(e) => {
                  const nextSub = e.target.value;
                  const maxUnits = getCurriculumUnits(nextSub, form.grade).length || 17;
                  setForm({
                    ...form,
                    subject: nextSub,
                    unit: Math.min(form.unit, maxUnits),
                  });
                }}
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm"
              />
              <datalist id="subject-suggestions">
                {Array.from(new Set([...modalSubjects, ...CURRICULUM_SUBJECTS])).map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Unit
              </label>
              {modalUnits.length > 0 ? (
                <select
                  value={form.unit}
                  onChange={(e) => setForm({...form, unit: Number(e.target.value)})}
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
                  value={form.unit}
                  onChange={(e) => setForm({...form, unit: Number(e.target.value)})}
                  className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm font-mono"
                />
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Category
              </label>
              <select
                value={form.category}
                onChange={(e) =>
                  setForm({
                    ...form,
                    category: e.target.value as 'practice' | 'exam' | 'quiz',
                  })
                }
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm"
              >
                <option value="exam">Entrance Exam</option>
                <option value="practice">Practice</option>
                <option value="quiz">Quiz</option>
              </select>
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
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Exam Year
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={4}
                placeholder="2016"
                disabled={form.category !== 'exam'}
                value={form.exam_year}
                onChange={(e) =>
                  setForm({...form, exam_year: e.target.value.replace(/\D/g, '')})
                }
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm font-mono disabled:opacity-50"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Difficulty
              </label>
              <select
                value={form.difficulty}
                onChange={(e) =>
                  setForm({
                    ...form,
                    difficulty: e.target.value as 'easy' | 'medium' | 'hard',
                  })
                }
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm"
              >
                <option value="easy">Easy</option>
                <option value="medium">Medium</option>
                <option value="hard">Hard</option>
              </select>
            </div>
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Question Type
              </label>
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden text-xs font-semibold">
                <button
                  type="button"
                  onClick={() =>
                    setForm({
                      ...form,
                      question_type: 'multiple_choice',
                      correct_answer: ['A', 'B', 'C', 'D'].includes(form.correct_answer)
                        ? form.correct_answer
                        : 'A',
                    })
                  }
                  className={`px-3 min-h-[32px] transition-colors ${
                    form.question_type === 'multiple_choice'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  Multiple Choice
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setForm({
                      ...form,
                      question_type: 'true_false',
                      optionA: 'True',
                      optionB: 'False',
                      optionC: '',
                      optionD: '',
                      correct_answer: form.correct_answer === 'B' ? 'B' : 'A',
                    })
                  }
                  className={`px-3 min-h-[32px] border-l border-slate-200 dark:border-slate-700 transition-colors ${
                    form.question_type === 'true_false'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  True / False
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setForm({
                      ...form,
                      question_type: 'fill_blank',
                      optionA:
                        ['A', 'B', 'C', 'D'].includes(form.correct_answer)
                          ? ''
                          : form.correct_answer,
                      optionB: '',
                      optionC: '',
                      optionD: '',
                      correct_answer:
                        ['A', 'B', 'C', 'D'].includes(form.correct_answer)
                          ? ''
                          : form.correct_answer,
                    })
                  }
                  className={`px-3 min-h-[32px] border-l border-slate-200 dark:border-slate-700 transition-colors ${
                    form.question_type === 'fill_blank'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  Blank Space
                </button>
              </div>
            </div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Question Text
            </label>
            <textarea
              required
              rows={3}
              value={form.question_text}
              onChange={(e) => setForm({...form, question_text: e.target.value})}
              placeholder={
                form.question_type === 'fill_blank'
                  ? 'Write sentence with _______ for the blank space...'
                  : form.question_type === 'true_false'
                    ? 'True or False: Write your statement clearly...'
                    : 'Write the question prompt clearly...'
              }
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm"
            />
          </div>

          {form.question_type === 'fill_blank' ? (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Correct Blank Space Answer
              </label>
              <input
                type="text"
                required
                value={form.correct_answer}
                onChange={(e) =>
                  setForm({
                    ...form,
                    optionA: e.target.value,
                    optionB: '',
                    optionC: '',
                    optionD: '',
                    correct_answer: e.target.value,
                  })
                }
                placeholder="Type the exact answer for the blank (e.g. Chlorophyll)"
                className="w-full min-h-[42px] px-3.5 rounded-lg border border-emerald-500 ring-1 ring-emerald-500/30 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
          ) : form.question_type === 'true_false' ? (
            <div className="grid grid-cols-2 gap-3">
              {(
                [
                  ['A', 'True'],
                  ['B', 'False'],
                ] as const
              ).map(([letter, label]) => {
                const selected = form.correct_answer === letter;
                return (
                  <button
                    key={letter}
                    type="button"
                    onClick={() =>
                      setForm({
                        ...form,
                        optionA: 'True',
                        optionB: 'False',
                        optionC: '',
                        optionD: '',
                        correct_answer: letter,
                      })
                    }
                    className={`min-h-[46px] px-4 rounded-lg border text-sm font-semibold flex items-center justify-between transition-colors ${
                      selected
                        ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 ring-1 ring-emerald-500/30'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span>
                      <span className="font-mono mr-1.5">{letter}.</span>
                      {label}
                    </span>
                    {selected && <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {([
                ['A', 'optionA', true],
                ['B', 'optionB', true],
                ['C', 'optionC', false],
                ['D', 'optionD', false],
              ] as const).map(([letter, key, req]) => (
                <div key={letter}>
                  <label className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    <span>Option {letter}</span>
                    <button
                      type="button"
                      onClick={() => setForm({...form, correct_answer: letter})}
                      className={`text-[11px] font-semibold ${
                        form.correct_answer === letter
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-slate-400 hover:text-slate-600'
                      }`}
                    >
                      {form.correct_answer === letter ? '✓ Correct' : 'Mark correct'}
                    </button>
                  </label>
                  <input
                    type="text"
                    required={req}
                    value={form[key]}
                    onChange={(e) => setForm({...form, [key]: e.target.value})}
                    placeholder={`Choice ${letter}`}
                    className={`w-full min-h-[42px] px-3 rounded-lg border text-sm bg-white dark:bg-slate-950 ${
                      form.correct_answer === letter
                        ? 'border-emerald-500 ring-1 ring-emerald-500/30'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  />
                </div>
              ))}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Explanation (Optional)
            </label>
            <textarea
              rows={2}
              value={form.explanation}
              onChange={(e) => setForm({...form, explanation: e.target.value})}
              placeholder="Step-by-step solution shown after student answers..."
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditorOpen(false)}
              className="min-h-[42px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[42px] px-5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold"
            >
              {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Create Question'}
            </button>
          </div>
        </form>
      </BottomSheetModal>

      {/* ==================== QUESTION READER MODAL ==================== */}
      <BottomSheetModal
        open={Boolean(previewQuestion)}
        onClose={() => setPreviewId(null)}
        title={
          previewQuestion
            ? `Question ${pageStart + previewIndex} of ${filteredTotal}`
            : 'Question Preview'
        }
        subtitle={
          previewQuestion
            ? `Grade ${previewQuestion.grade} · ${
                normalizeSubjectName(previewQuestion.subject) || 'No subject'
              } · ${getCurriculumUnitTitle(
                previewQuestion.subject,
                previewQuestion.grade,
                previewQuestion.unit
              )} · ${formatStreamLabel(previewQuestion.stream)}`
            : undefined
        }
      >
        {previewQuestion && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
              <span
                className={
                  previewQuestion.category === 'exam'
                    ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                    : 'font-semibold text-sky-700 dark:text-sky-400'
                }
              >
                {previewQuestion.category === 'exam'
                  ? `Entrance Exam${previewQuestion.exam_year ? ` (${previewQuestion.exam_year})` : ''}`
                  : previewQuestion.category === 'quiz'
                    ? 'Quiz'
                    : 'Practice'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="capitalize">Difficulty: {previewQuestion.difficulty}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                Answer: {previewQuestion.correct_answer}
              </span>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 p-4 sm:p-5">
              <p className="text-sm sm:text-base font-medium text-slate-900 dark:text-slate-100 leading-relaxed whitespace-pre-wrap">
                {previewQuestion.question_text}
              </p>
            </div>

            {isFillBlankQuestion(previewQuestion) ? (
              <div className="p-4 rounded-xl border border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-950 dark:text-emerald-100 flex items-center justify-between gap-3 text-sm">
                <span>
                  <strong className="font-semibold">Blank Space Answer: </strong>
                  {previewQuestion.correct_answer || previewQuestion.options.A}
                </span>
                <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              </div>
            ) : (
              <div className="space-y-2.5">
                {(['A', 'B', 'C', 'D'] as const).map((letter) => {
                  const text = previewQuestion.options[letter];
                  if (!text) return null;
                  const isRight = previewQuestion.correct_answer === letter;
                  return (
                    <div
                      key={letter}
                      className={`p-3.5 rounded-xl border flex items-start gap-3 text-sm ${
                        isRight
                          ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-950 dark:text-emerald-100 font-medium'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <span
                        className={`w-6 h-6 rounded-md flex items-center justify-center font-mono text-xs font-bold shrink-0 ${
                          isRight
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {letter}
                      </span>
                      <span className="flex-1 leading-relaxed">{text}</span>
                      {isRight && (
                        <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-1" />
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {previewQuestion.explanation && (
              <div className="rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900/60 p-4 space-y-1">
                <div className="text-xs font-semibold text-sky-900 dark:text-sky-300">
                  Explanation
                </div>
                <p className="text-xs sm:text-sm text-sky-950 dark:text-sky-100 leading-relaxed whitespace-pre-wrap">
                  {previewQuestion.explanation}
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={previewIndex <= 0}
                  onClick={() => {
                    if (previewIndex > 0) {
                      setPreviewId(questions[previewIndex - 1].id);
                    }
                  }}
                  className="inline-flex items-center gap-1 min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Previous</span>
                </button>
                <button
                  type="button"
                  disabled={previewIndex >= questions.length - 1}
                  onClick={() => {
                    if (previewIndex < questions.length - 1) {
                      setPreviewId(questions[previewIndex + 1].id);
                    }
                  }}
                  className="inline-flex items-center gap-1 min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
                >
                  <span>Next</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {confirmDeleteId === previewQuestion.id ? (
                  <>
                    <button
                      type="button"
                      disabled={deletingId === previewQuestion.id}
                      onClick={() => handleDeleteQuestion(previewQuestion.id)}
                      className="min-h-[38px] px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold disabled:opacity-50"
                    >
                      {deletingId === previewQuestion.id ? 'Deleting...' : 'Confirm Delete'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(previewQuestion.id)}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-lg border border-red-200 dark:border-red-900/70 text-xs font-semibold text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const target = previewQuestion;
                    setPreviewId(null);
                    openEditModal(target);
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Edit Question</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </BottomSheetModal>

      {/* ==================== BULK EDIT FILTERED / SELECTED MODAL ==================== */}
      <BottomSheetModal
        open={bulkEditOpen}
        onClose={() => setBulkEditOpen(false)}
        title={
          bulkEditTarget === 'selected'
            ? `Bulk Edit ${selectedIds.size.toLocaleString()} Selected Questions`
            : `Bulk Edit ${filteredTotal.toLocaleString()} Filtered Questions`
        }
        subtitle="Leave any field unchanged to keep existing values"
      >
        <form onSubmit={handleSubmitBulkEdit} className="space-y-4">
          {bulkEditError && (
            <div className="rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
              {bulkEditError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Grade
              </label>
              <select
                value={bulkEditForm.grade}
                onChange={(e) => setBulkEditForm({...bulkEditForm, grade: e.target.value})}
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm"
              >
                <option value="">Keep existing</option>
                <option value="9">Grade 9</option>
                <option value="10">Grade 10</option>
                <option value="11">Grade 11</option>
                <option value="12">Grade 12</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Subject
              </label>
              <input
                type="text"
                list="bulk-subject-suggestions"
                value={bulkEditForm.subject}
                onChange={(e) => setBulkEditForm({...bulkEditForm, subject: e.target.value})}
                placeholder="Keep existing"
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm"
              />
              <datalist id="bulk-subject-suggestions">
                {CURRICULUM_SUBJECTS.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Unit Number
              </label>
              <input
                type="number"
                min={1}
                value={bulkEditForm.unit}
                onChange={(e) => setBulkEditForm({...bulkEditForm, unit: e.target.value})}
                placeholder="Keep existing"
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Category
              </label>
              <select
                value={bulkEditForm.category}
                onChange={(e) =>
                  setBulkEditForm({...bulkEditForm, category: e.target.value})
                }
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm"
              >
                <option value="">Keep existing</option>
                <option value="practice">Practice</option>
                <option value="exam">Entrance Exam</option>
                <option value="quiz">Quiz</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Stream
              </label>
              <select
                value={bulkEditForm.stream}
                onChange={(e) => setBulkEditForm({...bulkEditForm, stream: e.target.value})}
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm"
              >
                <option value="">Keep existing</option>
                {STREAM_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Difficulty
              </label>
              <select
                value={bulkEditForm.difficulty}
                onChange={(e) =>
                  setBulkEditForm({...bulkEditForm, difficulty: e.target.value})
                }
                className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm"
              >
                <option value="">Keep existing</option>
                <option value="easy">Easy</option>
                <option value="medium">Medium</option>
                <option value="hard">Hard</option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setBulkEditOpen(false)}
              className="min-h-[42px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={bulkEditing}
              className="min-h-[42px] px-5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold"
            >
              {bulkEditing ? 'Updating...' : 'Apply Changes'}
            </button>
          </div>
        </form>
      </BottomSheetModal>
    </div>
  );
};
