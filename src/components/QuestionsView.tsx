import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  Award,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileJson2,
  FolderTree,
  GraduationCap,
  Layers,
  Link2,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AdminTab,
  LearningContent,
  QuestionLinkBatchCheckResult,
  QuestionLinkCheckResponse,
} from '../types/admin';
import {apiRequest, getAuthToken} from '../lib/api';
import {
  CURRICULUM_CATALOG,
  CURRICULUM_SUBJECTS,
  OFFICIAL_CURRICULUM_SUBJECTS,
  STREAM_OPTIONS,
  formatStreamLabel,
  getCurriculumUnitTitle,
  getCurriculumUnits,
  getSubjectsForGrade,
  getUnitNumbersFor,
  normalizeSubjectName,
} from '../lib/curriculum';
import {buildSampleJsonText, type SampleJsonMode} from '../lib/questionIO';
import {
  ENTRANCE_HF_FOLDER_TREE,
  ENTRANCE_SUBJECT_SAMPLE_PACKS,
  buildAllEntranceSubjectsSampleJson,
  buildEntranceSubjectSampleJson,
  type EntranceSubjectSamplePack,
} from '../lib/entranceSamples';
import {DuplicatesAuditPanel} from './DuplicatesAuditPanel';

interface QuestionsViewProps {
  onNavigate?: (tab: AdminTab) => void;
}

type SubTab = 'all' | 'practice' | 'entrance' | 'missing' | 'duplicates' | 'map';
type LinkType = 'question_json' | 'entrance_json';

interface QuestionLinksResponse {
  configured: boolean;
  demoMode?: boolean;
  items: LearningContent[];
}

interface LinkFormState {
  id: string | null;
  content_type: LinkType;
  grade: number;
  stream: string;
  subject: string;
  customSubject: string;
  unit_number: number;
  unit_numbers: number[];
  part_number: number;
  order_index: number;
  examYear: string;
  title: string;
  questions_url: string;
  description: string;
  is_active: boolean;
}

const ENTRANCE_SUBJECTS: readonly string[] = [
  'Mathematics',
  'Physics',
  'Chemistry',
  'Biology',
  'English',
  'Aptitude / SAT',
  'Economics',
  'History',
  'Geography',
  'Civics',
  'Agriculture',
  'ICT',
  'Amharic',
];

const DEFAULT_STREAM_FOR_SUBJECT = (subject: string, grade: number): string => {
  if (grade === 9 || grade === 10) return 'General';
  const s = normalizeSubjectName(subject).toLowerCase();
  if (s === 'physics' || s === 'chemistry' || s === 'biology' || s === 'agriculture') {
    return 'Natural';
  }
  if (s === 'history' || s === 'geography' || s === 'economics') {
    return 'Social';
  }
  return 'General';
};

const getLinkUrl = (item: LearningContent): string =>
  (item.questions_url || item.file_url || item.download_url || '').trim();

const formatShortUrl = (url: string): string => {
  const clean = url.trim();
  if (!clean) return 'No URL';
  try {
    const u = new URL(clean);
    const pathParts = u.pathname.split('/').filter(Boolean);
    const file = pathParts[pathParts.length - 1] || u.pathname;
    const host = u.hostname.replace(/^www\./, '');
    const combined = `${host}/…/${decodeURIComponent(file)}`;
    return combined.length > 52 ? `${combined.slice(0, 49)}…` : combined;
  } catch {
    return clean.length > 52 ? `${clean.slice(0, 49)}…` : clean;
  }
};

const isHfBlobUrl = (url: string): boolean =>
  /^https:\/\/(?:huggingface\.co|[^/]+\.hf\.co)\/datasets\/[^/]+\/[^/]+\/blob\//i.test(
    url.trim()
  );

const buildAutoTitle = (
  contentType: LinkType,
  grade: number,
  subject: string,
  unitNumber: number,
  partNumber: number,
  examYear: string
): string => {
  const cleanSubj = subject.trim() || 'Subject';
  const partSuffix = partNumber > 1 ? ` Part ${partNumber}` : '';
  if (contentType === 'entrance_json') {
    const yr = examYear.trim();
    return yr
      ? `Grade ${grade} ${cleanSubj} ${yr} Entrance Exam${partSuffix}`
      : `Grade ${grade} ${cleanSubj} Entrance Exam${partSuffix}`;
  }
  return `Grade ${grade} ${cleanSubj} Unit ${unitNumber}${partSuffix} Questions`;
};

const parseUnitsText = (raw: string): number[] => {
  const picked = new Set<number>();
  for (const token of raw.trim().split(/[,\s;]+/)) {
    if (!token) continue;
    const rangeMatch = token.match(/^(\d{1,2})\s*[-–]\s*(\d{1,2})$/);
    if (rangeMatch) {
      const a = Number(rangeMatch[1]);
      const b = Number(rangeMatch[2]);
      const lo = Math.max(1, Math.min(a, b));
      const hi = Math.min(99, Math.max(a, b));
      for (let x = lo; x <= hi; x++) picked.add(x);
    } else if (/^\d{1,2}$/.test(token)) {
      const n = Number(token);
      if (n >= 1 && n <= 99) picked.add(n);
    }
  }
  return Array.from(picked).sort((a, b) => a - b);
};

const extractBatchUrls = (raw: string): string[] => {
  if (!raw.trim()) return [];
  // Split on commas, semicolons, whitespace, newlines, and JSON/bracket wrappers.
  const tokens = raw.split(/[,;\s\r\n"'\[\](){}]+/);
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const token of tokens) {
    const cleaned = token
      .trim()
      .replace(/^[^hH]+(?=https?:\/\/)/i, '')
      .replace(/[,;'"\])}]+$/g, '');
    if (!/^https?:\/\/[^\s,]+$/i.test(cleaned)) continue;
    if (!seen.has(cleaned)) {
      seen.add(cleaned);
      urls.push(cleaned);
    }
  }
  return urls;
};

interface BatchDraftRow {
  id: string;
  url: string;
  resolvedUrl: string;
  ok: boolean;
  error?: string;
  content_type: LinkType;
  grade: number;
  stream: string;
  subject: string;
  unitsText: string;
  examYear: string;
  title: string;
  description: string;
  total: number;
  types: {mcq: number; trueFalse: number; fillBlank: number};
  is_active: boolean;
  selected: boolean;
}

const triggerJsonDownload = (content: string, fileName: string) => {
  const blob = new Blob([content], {type: 'application/json;charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

// Module-level memory cache for instant tab switching
let linksCache: {
  token: string | null;
  savedAt: number;
  items: LearningContent[];
  demoMode: boolean;
} | null = null;
const LINKS_CACHE_TTL_MS = 5 * 60_000;

export const QuestionsView: React.FC<QuestionsViewProps> = () => {
  const [items, setItems] = useState<LearningContent[]>([]);
  const [loading, setLoading] = useState(true);
  const [demoMode, setDemoMode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [subTab, setSubTab] = useState<SubTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [gradeFilter, setGradeFilter] = useState<'all' | '9' | '10' | '11' | '12'>('all');
  const [subjectFilter, setSubjectFilter] = useState<string>('all');
  const [unitFilter, setUnitFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  const [mapGrade, setMapGrade] = useState<number>(12);
  const [missingGradeFilter, setMissingGradeFilter] = useState<'all' | '9' | '10' | '11' | '12'>('all');
  const [missingSubjectFilter, setMissingSubjectFilter] = useState<string>('all');
  const [missingViewMode, setMissingViewMode] = useState<'remaining' | 'complete' | 'all'>('remaining');
  const [missingSearch, setMissingSearch] = useState('');

  // Add / Edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<LinkFormState>({
    id: null,
    content_type: 'question_json',
    grade: 12,
    stream: 'Natural',
    subject: 'Physics',
    customSubject: '',
    unit_number: 1,
    unit_numbers: [1],
    part_number: 1,
    order_index: 1,
    examYear: '',
    title: '',
    questions_url: '',
    description: '',
    is_active: true,
  });
  const [unitRangeInput, setUnitRangeInput] = useState('');
  const [titleManuallyEdited, setTitleManuallyEdited] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Optional on-demand link checker inside modal
  const [checkingFormLink, setCheckingFormLink] = useState(false);
  const [formCheckResult, setFormCheckResult] = useState<QuestionLinkCheckResponse | null>(null);
  const [formCheckError, setFormCheckError] = useState<string | null>(null);
  const [autoFilledFields, setAutoFilledFields] = useState<string[]>([]);

  // Multiple JSON links batch auto-detect modal
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchUrlsText, setBatchUrlsText] = useState('');
  const [batchHintType, setBatchHintType] = useState<'auto' | LinkType>('auto');
  const [batchChecking, setBatchChecking] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [batchRows, setBatchRows] = useState<BatchDraftRow[]>([]);
  const [batchSaving, setBatchSaving] = useState(false);
  const [batchCopied, setBatchCopied] = useState(false);
  const [bulkCopied, setBulkCopied] = useState(false);

  // Row actions state
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Bulk selection & bulk delete state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkDeleteConfirmOpen, setBulkDeleteConfirmOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const selectAllRef = useRef<HTMLInputElement | null>(null);
  const [auditBadgeCount, setAuditBadgeCount] = useState<number | null>(null);
  const handleAuditSummaryChange = useCallback(
    (s: {duplicateGroupCount: number; issueCount: number}) => {
      setAuditBadgeCount(s.duplicateGroupCount + s.issueCount);
    },
    []
  );

  // Per-row Check/Preview modal
  const [checkModalItem, setCheckModalItem] = useState<LearningContent | null>(null);
  const [checkModalLoading, setCheckModalLoading] = useState(false);
  const [checkModalResult, setCheckModalResult] = useState<QuestionLinkCheckResponse | null>(null);
  const [checkModalError, setCheckModalError] = useState<string | null>(null);
  const [savingCount, setSavingCount] = useState(false);

  // Sample JSON menu & Entrance HF sample modal
  const [sampleMenuOpen, setSampleMenuOpen] = useState(false);
  const [entranceSampleModalOpen, setEntranceSampleModalOpen] = useState(false);
  const [selectedSamplePack, setSelectedSamplePack] =
    useState<EntranceSubjectSamplePack | null>(
      () => ENTRANCE_SUBJECT_SAMPLE_PACKS[0] ?? null
    );
  const [copiedSampleKey, setCopiedSampleKey] = useState<string | null>(null);
  const sampleMenuRef = useRef<HTMLDivElement | null>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sampleCopyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setNotice(null), 4000);
  }, []);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (sampleMenuRef.current && !sampleMenuRef.current.contains(e.target as Node)) {
        setSampleMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
      if (sampleCopyTimerRef.current) clearTimeout(sampleCopyTimerRef.current);
    };
  }, []);

  const loadLinks = useCallback(async (forceRefresh = false) => {
    const token = getAuthToken();
    if (
      !forceRefresh &&
      linksCache &&
      linksCache.token === token &&
      Date.now() - linksCache.savedAt < LINKS_CACHE_TTL_MS
    ) {
      setItems(linksCache.items);
      setDemoMode(linksCache.demoMode);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<QuestionLinksResponse>('/api/question-links');
      const list = Array.isArray(res.items) ? res.items : [];
      linksCache = {
        token,
        savedAt: Date.now(),
        items: list,
        demoMode: Boolean(res.demoMode),
      };
      setItems(list);
      setDemoMode(Boolean(res.demoMode));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to load question links from Supabase.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadLinks();
  }, [loadLinks]);

  // Fast derived KPI stats (zero network calls)
  const stats = useMemo(() => {
    let practiceCount = 0;
    let entranceCount = 0;
    let activeCount = 0;
    let reportedQuestions = 0;
    const grades = new Set<number>();

    for (const item of items) {
      if (item.content_type === 'entrance_json') entranceCount += 1;
      else practiceCount += 1;
      if (item.is_active) activeCount += 1;
      if (item.grade) grades.add(item.grade);
      if (item.parsed_questions?.total) {
        reportedQuestions += item.parsed_questions.total;
      }
    }
    return {
      total: items.length,
      practiceCount,
      entranceCount,
      activeCount,
      inactiveCount: items.length - activeCount,
      reportedQuestions,
      gradesCount: grades.size,
    };
  }, [items]);

  const filterSubjectOptions = useMemo(() => {
    const base =
      gradeFilter === 'all'
        ? [...CURRICULUM_SUBJECTS]
        : getSubjectsForGrade(Number(gradeFilter));
    const set = new Set<string>(base);
    for (const it of items) {
      if (gradeFilter !== 'all' && String(it.grade) !== gradeFilter) continue;
      if (it.subject) set.add(it.subject);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [gradeFilter, items]);

  const filterUnitOptions = useMemo(() => {
    const nums = getUnitNumbersFor(
      subjectFilter,
      gradeFilter === 'all' ? 'all' : Number(gradeFilter)
    );
    const set = new Set<number>(nums);
    for (const it of items) {
      if (gradeFilter !== 'all' && String(it.grade) !== gradeFilter) continue;
      if (subjectFilter !== 'all' && it.subject.toLowerCase() !== subjectFilter.toLowerCase()) {
        continue;
      }
      if (it.unit_number >= 1) set.add(it.unit_number);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [gradeFilter, subjectFilter, items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (subTab === 'practice' && item.content_type !== 'question_json') return false;
      if (subTab === 'entrance' && item.content_type !== 'entrance_json') return false;
      if (gradeFilter !== 'all' && String(item.grade) !== gradeFilter) return false;
      if (
        subjectFilter !== 'all' &&
        normalizeSubjectName(item.subject).toLowerCase() !==
          normalizeSubjectName(subjectFilter).toLowerCase() &&
        item.subject.toLowerCase() !== subjectFilter.toLowerCase()
      ) {
        return false;
      }
      if (unitFilter !== 'all' && String(item.unit_number) !== unitFilter) return false;
      if (statusFilter === 'active' && !item.is_active) return false;
      if (statusFilter === 'inactive' && item.is_active) return false;
      if (!q) return true;
      const hay = `${item.title} ${item.subject} ${item.stream || ''} ${
        item.description || ''
      } ${getLinkUrl(item)} grade ${item.grade} g${item.grade} unit ${
        item.unit_number
      } u${item.unit_number}`.toLowerCase();
      return hay.includes(q);
    });
  }, [items, subTab, gradeFilter, subjectFilter, unitFilter, statusFilter, searchQuery]);

  // Fast index for Curriculum Map tab
  const practiceIndex = useMemo(() => {
    const map = new Map<string, LearningContent[]>();
    for (const item of items) {
      if (item.content_type !== 'question_json') continue;
      const normSubj = normalizeSubjectName(item.subject) || item.subject;
      const key = `${item.grade}|${normSubj.toLowerCase()}|${item.unit_number}`;
      const list = map.get(key) || [];
      list.push(item);
      map.set(key, list);
    }
    return map;
  }, [items]);

  const entranceBySubject = useMemo(() => {
    const map = new Map<string, LearningContent[]>();
    for (const item of items) {
      if (item.content_type !== 'entrance_json') continue;
      const normSubj = normalizeSubjectName(item.subject) || item.subject;
      const key = normSubj.toLowerCase();
      const list = map.get(key) || [];
      list.push(item);
      map.set(key, list);
    }
    return map;
  }, [items]);

  // Subject choices inside Add/Edit modal
  const formSubjectOptions = useMemo(() => {
    if (form.content_type === 'entrance_json') {
      return [...ENTRANCE_SUBJECTS];
    }
    const official = getSubjectsForGrade(form.grade);
    const list = official.length > 0 ? official : [...OFFICIAL_CURRICULUM_SUBJECTS];
    return Array.from(new Set([...list, 'Aptitude / SAT', 'Amharic']));
  }, [form.content_type, form.grade]);

  const formUnits = useMemo(() => {
    const activeSubj = form.subject === '__custom__' ? form.customSubject : form.subject;
    return getCurriculumUnits(activeSubj, form.grade);
  }, [form.subject, form.customSubject, form.grade]);

  // Exact Database Coverage & Remaining Units Breakdown (by Grade, Subject, Unit)
  const coverage = useMemo(() => {
    const grades = [9, 10, 11, 12] as const;
    type SubjectCoverageRow = {
      key: string;
      grade: number;
      subject: string;
      totalUnits: number;
      linkedUnits: number[];
      missingUnits: Array<{unitNumber: number; title: string}>;
      missingCount: number;
      pct: number;
    };
    type GradeCoverageSummary = {
      grade: number;
      totalUnits: number;
      linkedUnits: number;
      missingUnits: number;
      totalSubjects: number;
      completeSubjects: number;
      pct: number;
    };

    const subjectRows: SubjectCoverageRow[] = [];
    const gradeSummaries: GradeCoverageSummary[] = [];
    let grandTotalUnits = 0;
    let grandLinkedUnits = 0;

    for (const g of grades) {
      let gTotal = 0;
      let gLinked = 0;
      let gSubjects = 0;
      let gCompleteSubjects = 0;

      for (const subj of OFFICIAL_CURRICULUM_SUBJECTS) {
        const units = CURRICULUM_CATALOG[subj]?.[g] || [];
        if (units.length === 0) continue;
        gSubjects += 1;

        const linkedNums: number[] = [];
        const missingList: Array<{unitNumber: number; title: string}> = [];

        for (const u of units) {
          const key = `${g}|${subj.toLowerCase()}|${u.unitNumber}`;
          if ((practiceIndex.get(key)?.length || 0) > 0) {
            linkedNums.push(u.unitNumber);
          } else {
            missingList.push({unitNumber: u.unitNumber, title: u.enUnit});
          }
        }

        const total = units.length;
        const pct = total > 0 ? Math.round((linkedNums.length / total) * 100) : 0;
        gTotal += total;
        gLinked += linkedNums.length;
        if (missingList.length === 0) gCompleteSubjects += 1;

        subjectRows.push({
          key: `${g}-${subj}`,
          grade: g,
          subject: subj,
          totalUnits: total,
          linkedUnits: linkedNums,
          missingUnits: missingList,
          missingCount: missingList.length,
          pct,
        });
      }

      grandTotalUnits += gTotal;
      grandLinkedUnits += gLinked;
      gradeSummaries.push({
        grade: g,
        totalUnits: gTotal,
        linkedUnits: gLinked,
        missingUnits: gTotal - gLinked,
        totalSubjects: gSubjects,
        completeSubjects: gCompleteSubjects,
        pct: gTotal > 0 ? Math.round((gLinked / gTotal) * 100) : 0,
      });
    }

    const entranceMissingSubjects = ENTRANCE_SUBJECTS.filter((subj) => {
      const norm = normalizeSubjectName(subj).toLowerCase();
      return (entranceBySubject.get(norm)?.length || 0) === 0;
    });

    const entranceCoveredCount = ENTRANCE_SUBJECTS.length - entranceMissingSubjects.length;

    return {
      grandTotalUnits,
      grandLinkedUnits,
      grandMissingUnits: grandTotalUnits - grandLinkedUnits,
      grandPct:
        grandTotalUnits > 0
          ? Math.round((grandLinkedUnits / grandTotalUnits) * 100)
          : 0,
      gradeSummaries,
      subjectRows,
      entranceTotalSubjects: ENTRANCE_SUBJECTS.length,
      entranceCoveredCount,
      entranceMissingSubjects,
    };
  }, [practiceIndex, entranceBySubject]);

  const filteredMissingRows = useMemo(() => {
    const q = missingSearch.trim().toLowerCase();
    return coverage.subjectRows.filter((row) => {
      if (missingGradeFilter !== 'all' && String(row.grade) !== missingGradeFilter) {
        return false;
      }
      if (
        missingSubjectFilter !== 'all' &&
        row.subject.toLowerCase() !== missingSubjectFilter.toLowerCase()
      ) {
        return false;
      }
      if (missingViewMode === 'remaining' && row.missingCount === 0) return false;
      if (missingViewMode === 'complete' && row.missingCount > 0) return false;
      if (!q) return true;
      const unitsText = row.missingUnits.map((u) => `u${u.unitNumber} unit ${u.unitNumber} ${u.title}`).join(' ');
      return `grade ${row.grade} g${row.grade} ${row.subject} ${unitsText}`.toLowerCase().includes(q);
    });
  }, [coverage.subjectRows, missingGradeFilter, missingSubjectFilter, missingViewMode, missingSearch]);

  const openAddModal = useCallback(
    (preset?: {
      content_type?: LinkType;
      grade?: number;
      subject?: string;
      unit_number?: number;
      unit_numbers?: number[];
      stream?: string;
      title?: string;
    }) => {
      const contentType: LinkType =
        preset?.content_type || (subTab === 'entrance' ? 'entrance_json' : 'question_json');
      const grade =
        preset?.grade ||
        (gradeFilter !== 'all' ? Number(gradeFilter) : contentType === 'entrance_json' ? 12 : 12);
      const validSubjects =
        contentType === 'entrance_json'
          ? [...ENTRANCE_SUBJECTS]
          : getSubjectsForGrade(grade);
      const subject =
        preset?.subject ||
        (subjectFilter !== 'all' && subjectFilter
          ? subjectFilter
          : validSubjects[0] || 'Mathematics');
      const presetUnits =
        preset?.unit_numbers && preset.unit_numbers.length > 0
          ? Array.from(new Set(preset.unit_numbers)).sort((a, b) => a - b)
          : [preset?.unit_number || (unitFilter !== 'all' ? Number(unitFilter) : 1)];
      const unitNumber = presetUnits[0];
      const stream = preset?.stream || DEFAULT_STREAM_FOR_SUBJECT(subject, grade);
      const title =
        preset?.title ||
        buildAutoTitle(contentType, grade, subject, unitNumber, 1, '');

      setForm({
        id: null,
        content_type: contentType,
        grade,
        stream,
        subject,
        customSubject: '',
        unit_number: unitNumber,
        unit_numbers: presetUnits,
        part_number: 1,
        order_index: 1,
        examYear: '',
        title,
        questions_url: '',
        description: '',
        is_active: true,
      });
      setUnitRangeInput('');
      setTitleManuallyEdited(Boolean(preset?.title));
      setFormError(null);
      setFormCheckResult(null);
      setFormCheckError(null);
      setAutoFilledFields([]);
      setModalOpen(true);
    },
    [subTab, gradeFilter, subjectFilter, unitFilter]
  );

  const openEditModal = useCallback((item: LearningContent) => {
    const contentType: LinkType =
      item.content_type === 'entrance_json' ? 'entrance_json' : 'question_json';
    const knownSubjects =
      contentType === 'entrance_json'
        ? [...ENTRANCE_SUBJECTS]
        : [...getSubjectsForGrade(item.grade), 'Aptitude / SAT', 'Amharic'];
    const normSubj = normalizeSubjectName(item.subject) || item.subject;
    const isKnown = knownSubjects.some(
      (s) => s.toLowerCase() === item.subject.toLowerCase() || s.toLowerCase() === normSubj.toLowerCase()
    );
    const matchedSubject = knownSubjects.find(
      (s) => s.toLowerCase() === item.subject.toLowerCase() || s.toLowerCase() === normSubj.toLowerCase()
    );
    const yearMatch = item.title.match(/\b(20\d{2})\b/);

    const editUnit = Math.max(1, item.unit_number || item.unit || 1);
    setForm({
      id: item.id,
      content_type: contentType,
      grade: [9, 10, 11, 12].includes(item.grade) ? item.grade : 12,
      stream: item.stream || DEFAULT_STREAM_FOR_SUBJECT(item.subject, item.grade),
      subject: isKnown && matchedSubject ? matchedSubject : '__custom__',
      customSubject: isKnown ? '' : item.subject,
      unit_number: editUnit,
      unit_numbers: [editUnit],
      part_number: Math.max(1, item.part_number || 1),
      order_index: Math.max(1, item.order_index || 1),
      examYear: contentType === 'entrance_json' && yearMatch ? yearMatch[1] : '',
      title: item.title || '',
      questions_url: getLinkUrl(item),
      description: item.description || '',
      is_active: item.is_active !== false,
    });
    setUnitRangeInput('');
    setTitleManuallyEdited(true);
    setFormError(null);
    setFormCheckResult(null);
    setFormCheckError(null);
    setAutoFilledFields([]);
    setModalOpen(true);
  }, []);

  const updateFormField = useCallback(
    <K extends keyof LinkFormState>(field: K, value: LinkFormState[K]) => {
      setForm((prev) => {
        const next: LinkFormState = {...prev, [field]: value};
        if (field === 'grade' && typeof value === 'number') {
          if (next.content_type === 'question_json' && next.subject !== '__custom__') {
            const avail = getSubjectsForGrade(value);
            if (avail.length > 0 && !avail.includes(next.subject) && next.subject !== 'Aptitude / SAT' && next.subject !== 'Amharic') {
              next.subject = avail[0];
            }
            const maxUnits = getCurriculumUnits(next.subject, value).length;
            if (maxUnits > 0) {
              const filtered = next.unit_numbers.filter((u) => u >= 1 && u <= maxUnits);
              next.unit_numbers = filtered.length > 0 ? filtered : [1];
              next.unit_number = next.unit_numbers[0];
            }
          }
          const activeSubj = next.subject === '__custom__' ? next.customSubject : next.subject;
          next.stream = DEFAULT_STREAM_FOR_SUBJECT(activeSubj, value);
        }
        if (field === 'subject' && typeof value === 'string' && value !== '__custom__') {
          next.stream = DEFAULT_STREAM_FOR_SUBJECT(value, next.grade);
          if (next.content_type === 'question_json') {
            const maxUnits = getCurriculumUnits(value, next.grade).length;
            if (maxUnits > 0) {
              const filtered = next.unit_numbers.filter((u) => u >= 1 && u <= maxUnits);
              next.unit_numbers = filtered.length > 0 ? filtered : [1];
              next.unit_number = next.unit_numbers[0];
            }
          }
        }
        if (field === 'content_type') {
          const nextType = value as LinkType;
          if (nextType === 'entrance_json') {
            next.grade = 12;
          }
          const activeSubj = next.subject === '__custom__' ? next.customSubject : next.subject;
          next.stream = DEFAULT_STREAM_FOR_SUBJECT(activeSubj, next.grade);
        }
        if (field === 'unit_numbers' && Array.isArray(value)) {
          const sorted = Array.from(
            new Set(value.map((n) => Math.max(1, Math.min(99, Math.round(Number(n) || 1)))))
          ).sort((a, b) => a - b);
          next.unit_numbers = sorted;
          next.unit_number = sorted[0] || 1;
        }
        if (!titleManuallyEdited && field !== 'title') {
          const activeSubj =
            next.subject === '__custom__' ? next.customSubject : next.subject;
          next.title = buildAutoTitle(
            next.content_type,
            next.grade,
            activeSubj,
            next.unit_number,
            next.part_number,
            next.examYear
          );
        }
        return next;
      });
    },
    [titleManuallyEdited]
  );

  const toggleFormUnit = useCallback(
    (unitNum: number) => {
      setForm((prev) => {
        const exists = prev.unit_numbers.includes(unitNum);
        const nextList = exists
          ? prev.unit_numbers.filter((u) => u !== unitNum)
          : [...prev.unit_numbers, unitNum];
        const sorted = Array.from(new Set(nextList)).sort((a, b) => a - b);
        const nextPrimary = sorted[0] || unitNum;
        const next: LinkFormState = {
          ...prev,
          unit_numbers: sorted,
          unit_number: nextPrimary,
        };
        if (!titleManuallyEdited && sorted.length > 0) {
          const activeSubj =
            next.subject === '__custom__' ? next.customSubject : next.subject;
          next.title = buildAutoTitle(
            next.content_type,
            next.grade,
            activeSubj,
            nextPrimary,
            next.part_number,
            next.examYear
          );
        }
        return next;
      });
    },
    [titleManuallyEdited]
  );

  const handleApplyUnitRange = useCallback(() => {
    const raw = unitRangeInput.trim();
    if (!raw) return;
    const picked = new Set<number>(form.unit_numbers);
    for (const token of raw.split(/[,\s;]+/)) {
      const rangeMatch = token.match(/^(\d{1,2})\s*[-–]\s*(\d{1,2})$/);
      if (rangeMatch) {
        const a = Number(rangeMatch[1]);
        const b = Number(rangeMatch[2]);
        const lo = Math.max(1, Math.min(a, b));
        const hi = Math.min(99, Math.max(a, b));
        for (let x = lo; x <= hi; x++) picked.add(x);
      } else if (/^\d{1,2}$/.test(token)) {
        const n = Number(token);
        if (n >= 1 && n <= 99) picked.add(n);
      }
    }
    if (picked.size === 0) {
      setFormError('Enter unit numbers like "1, 2, 3" or "1-5".');
      return;
    }
    setFormError(null);
    updateFormField('unit_numbers', Array.from(picked).sort((a, b) => a - b));
    setUnitRangeInput('');
  }, [unitRangeInput, form.unit_numbers, updateFormField]);

  const handleCheckFormLink = async () => {
    const cleanUrl = form.questions_url.trim();
    if (!cleanUrl) {
      setFormCheckError('Paste a JSON link first.');
      return;
    }
    setCheckingFormLink(true);
    setFormCheckError(null);
    setFormCheckResult(null);
    setAutoFilledFields([]);
    try {
      const res = await apiRequest<QuestionLinkCheckResponse>('/api/question-links/check', {
        method: 'POST',
        body: JSON.stringify({
          url: cleanUrl,
        }),
      });
      setFormCheckResult(res);

      const filled: string[] = [];
      setForm((prev) => {
        const nextType: LinkType =
          res.detectedContentType === 'entrance_json' || res.detectedContentType === 'question_json'
            ? res.detectedContentType
            : prev.content_type;
        if (res.detectedContentType) {
          filled.push(nextType === 'entrance_json' ? 'Entrance Exam' : 'Practice');
        }

        const nextGrade =
          res.detectedGrade && [9, 10, 11, 12].includes(res.detectedGrade)
            ? res.detectedGrade
            : nextType === 'entrance_json'
              ? 12
              : prev.grade;
        if (res.detectedGrade) {
          filled.push(`Grade ${nextGrade}`);
        }

        let nextSubject = prev.subject;
        let nextCustomSubject = prev.customSubject;
        let activeSubj = prev.subject === '__custom__' ? prev.customSubject : prev.subject;

        if (res.detectedSubject) {
          const normDetected = normalizeSubjectName(res.detectedSubject) || res.detectedSubject;
          const avail =
            nextType === 'entrance_json'
              ? [...ENTRANCE_SUBJECTS]
              : Array.from(
                  new Set([
                    ...(getSubjectsForGrade(nextGrade).length > 0
                      ? getSubjectsForGrade(nextGrade)
                      : OFFICIAL_CURRICULUM_SUBJECTS),
                    'Aptitude / SAT',
                    'Amharic',
                  ])
                );
          const matched = avail.find(
            (s) =>
              s.toLowerCase() === res.detectedSubject!.toLowerCase() ||
              s.toLowerCase() === normDetected.toLowerCase()
          );
          if (matched) {
            nextSubject = matched;
            nextCustomSubject = '';
            activeSubj = matched;
          } else {
            nextSubject = '__custom__';
            nextCustomSubject = normDetected;
            activeSubj = normDetected;
          }
          filled.push(activeSubj);
        }

        const nextStream =
          res.detectedStream && ['General', 'Natural', 'Social'].includes(res.detectedStream)
            ? res.detectedStream
            : DEFAULT_STREAM_FOR_SUBJECT(activeSubj, nextGrade);

        const nextUnits =
          res.detectedUnits && res.detectedUnits.length > 0
            ? Array.from(new Set(res.detectedUnits)).sort((a, b) => a - b)
            : prev.unit_numbers;
        if (res.detectedUnits && res.detectedUnits.length > 0) {
          filled.push(nextUnits.map((u) => `U${u}`).join(', '));
        }

        const nextExamYear = res.detectedExamYear || prev.examYear;
        if (res.detectedExamYear && nextType === 'entrance_json') {
          filled.push(res.detectedExamYear);
        }

        const nextPrimaryUnit = nextUnits[0] || 1;
        const nextTitle =
          res.detectedTitle?.trim() ||
          buildAutoTitle(
            nextType,
            nextGrade,
            activeSubj,
            nextPrimaryUnit,
            prev.part_number,
            nextExamYear
          );

        return {
          ...prev,
          content_type: nextType,
          grade: nextGrade,
          stream: nextStream,
          subject: nextSubject,
          customSubject: nextCustomSubject,
          unit_numbers: nextUnits,
          unit_number: nextPrimaryUnit,
          examYear: nextExamYear,
          title: nextTitle,
          questions_url: res.resolvedUrl || prev.questions_url,
          description: res.description || prev.description,
        };
      });
      setTitleManuallyEdited(false);
      setAutoFilledFields(filled);
    } catch (err) {
      setFormCheckError(
        err instanceof Error ? err.message : 'Could not check JSON link.'
      );
    } finally {
      setCheckingFormLink(false);
    }
  };

  const openBatchModal = useCallback(() => {
    setBatchError(null);
    setBatchModalOpen(true);
  }, []);

  const parsedBatchUrls = useMemo(
    () => extractBatchUrls(batchUrlsText),
    [batchUrlsText]
  );

  const handlePasteBatchUrls = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) return;
      const incoming = extractBatchUrls(text);
      if (incoming.length > 0) {
        setBatchUrlsText((prev) => {
          const existing = extractBatchUrls(prev);
          const merged = Array.from(new Set([...existing, ...incoming]));
          return merged.join(', ');
        });
      } else {
        setBatchUrlsText((prev) => (prev.trim() ? `${prev.trim()}, ${text}` : text));
      }
      setBatchError(null);
    } catch {
      setBatchError('Clipboard permission denied. Paste links using Ctrl+V.');
    }
  };

  const handleFormatBatchAsComma = () => {
    if (parsedBatchUrls.length === 0) return;
    setBatchUrlsText(parsedBatchUrls.join(', '));
    setBatchError(null);
  };

  const handleCopyBatchUrls = async () => {
    if (parsedBatchUrls.length === 0) return;
    try {
      await navigator.clipboard.writeText(parsedBatchUrls.join(', '));
      setBatchCopied(true);
      setTimeout(() => setBatchCopied(false), 1800);
    } catch {
      setBatchError('Could not copy automatically.');
    }
  };

  const handleRemoveParsedBatchUrl = (urlToRemove: string) => {
    const remaining = parsedBatchUrls.filter((u) => u !== urlToRemove);
    setBatchUrlsText(remaining.join(', '));
  };

  const handleBatchCheckUrls = async () => {
    const uniqueUrls = parsedBatchUrls.slice(0, 40);
    if (uniqueUrls.length === 0) {
      setBatchError('Paste valid https:// JSON links separated by commas (e.g. link1, link2).');
      return;
    }

    setBatchChecking(true);
    setBatchError(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        total: number;
        validCount: number;
        results: QuestionLinkBatchCheckResult[];
      }>('/api/question-links/check-batch', {
        method: 'POST',
        body: JSON.stringify({
          urls: uniqueUrls,
          content_type: batchHintType === 'auto' ? undefined : batchHintType,
        }),
      });

      const drafts: BatchDraftRow[] = (res.results || []).map((r, idx) => {
        const type: LinkType =
          r.detectedContentType === 'entrance_json' || r.detectedContentType === 'question_json'
            ? r.detectedContentType
            : batchHintType !== 'auto'
              ? batchHintType
              : 'question_json';
        const grade =
          r.detectedGrade && [9, 10, 11, 12].includes(r.detectedGrade)
            ? r.detectedGrade
            : type === 'entrance_json'
              ? 12
              : 12;
        const subject = r.detectedSubject
          ? normalizeSubjectName(r.detectedSubject) || r.detectedSubject
          : 'Mathematics';
        const stream =
          r.detectedStream && ['General', 'Natural', 'Social'].includes(r.detectedStream)
            ? r.detectedStream
            : DEFAULT_STREAM_FOR_SUBJECT(subject, grade);
        const units =
          r.detectedUnits && r.detectedUnits.length > 0 ? r.detectedUnits : [1];
        const examYear = r.detectedExamYear || '';
        const title =
          r.detectedTitle?.trim() ||
          buildAutoTitle(type, grade, subject, units[0], 1, examYear);

        return {
          id: `batch-${Date.now()}-${idx}`,
          url: r.url,
          resolvedUrl: r.resolvedUrl || r.url,
          ok: Boolean(r.ok),
          error: r.error,
          content_type: type,
          grade,
          stream,
          subject,
          unitsText: units.join(', '),
          examYear,
          title,
          description: r.description || '',
          total: r.total || 0,
          types: r.types || {mcq: 0, trueFalse: 0, fillBlank: 0},
          is_active: true,
          selected: Boolean(r.ok),
        };
      });

      setBatchRows(drafts);
      if (drafts.filter((d) => d.ok).length === 0) {
        setBatchError('None of those links returned valid question JSON. Check the errors below.');
      }
    } catch (err) {
      setBatchError(
        err instanceof Error ? err.message : 'Failed to check JSON links.'
      );
    } finally {
      setBatchChecking(false);
    }
  };

  const updateBatchRow = useCallback(
    (id: string, patch: Partial<BatchDraftRow>) => {
      setBatchRows((prev) =>
        prev.map((row) => {
          if (row.id !== id) return row;
          const next = {...row, ...patch};
          if (patch.grade !== undefined || patch.subject !== undefined) {
            next.stream = DEFAULT_STREAM_FOR_SUBJECT(next.subject, next.grade);
          }
          if (
            patch.title === undefined &&
            (patch.content_type !== undefined ||
              patch.grade !== undefined ||
              patch.subject !== undefined ||
              patch.unitsText !== undefined ||
              patch.examYear !== undefined)
          ) {
            const parsed = parseUnitsText(next.unitsText);
            const firstU = parsed[0] || 1;
            next.title = buildAutoTitle(
              next.content_type,
              next.grade,
              next.subject,
              firstU,
              1,
              next.examYear
            );
          }
          return next;
        })
      );
    },
    []
  );

  const removeBatchRow = useCallback((id: string) => {
    setBatchRows((prev) => prev.filter((r) => r.id !== id));
  }, []);

  const batchSummary = useMemo(() => {
    let selectedLinks = 0;
    let totalRowsToSave = 0;
    let totalQuestions = 0;
    for (const r of batchRows) {
      if (!r.ok || !r.selected) continue;
      const units = parseUnitsText(r.unitsText);
      if (units.length === 0 || !r.subject.trim()) continue;
      selectedLinks += 1;
      totalRowsToSave += units.length;
      totalQuestions += r.total;
    }
    return {
      selectedLinks,
      totalRowsToSave,
      totalQuestions,
      validCount: batchRows.filter((r) => r.ok).length,
      failedCount: batchRows.filter((r) => !r.ok).length,
    };
  }, [batchRows]);

  const handleBatchConfirmSave = async () => {
    const payloadItems = batchRows
      .filter((r) => r.ok && r.selected && r.subject.trim())
      .map((r) => {
        const unitNumbers = parseUnitsText(r.unitsText);
        if (unitNumbers.length === 0) return null;
        return {
          content_type: r.content_type,
          grade: r.grade,
          stream: r.stream || DEFAULT_STREAM_FOR_SUBJECT(r.subject, r.grade),
          subject: r.subject.trim(),
          unit_number: unitNumbers[0],
          unit_numbers: unitNumbers,
          part_number: 1,
          order_index: 1,
          title: unitNumbers.length > 1 ? '' : r.title.trim(),
          questions_url: r.resolvedUrl || r.url,
          description: r.description.trim() || null,
          is_active: r.is_active,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    if (payloadItems.length === 0) {
      setBatchError('Select at least one valid link with a subject and unit number.');
      return;
    }

    setBatchSaving(true);
    setBatchError(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        count: number;
        items: LearningContent[];
      }>('/api/question-links/batch', {
        method: 'POST',
        body: JSON.stringify({items: payloadItems}),
      });
      const created = Array.isArray(res.items) ? res.items : [];
      setItems((prev) => {
        const next = [...created, ...prev].sort(
          (a, b) =>
            a.grade - b.grade ||
            a.subject.localeCompare(b.subject) ||
            a.unit_number - b.unit_number ||
            a.part_number - b.part_number
        );
        if (linksCache) linksCache = {...linksCache, items: next, savedAt: Date.now()};
        return next;
      });
      setBatchModalOpen(false);
      setBatchUrlsText('');
      setBatchRows([]);
      showNotice(
        `Saved ${created.length} link(s) from ${payloadItems.length} JSON file(s) to Supabase.`
      );
    } catch (err) {
      setBatchError(
        err instanceof Error ? err.message : 'Failed to save batch links to Supabase.'
      );
    } finally {
      setBatchSaving(false);
    }
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const activeSubject =
      form.subject === '__custom__' ? form.customSubject.trim() : form.subject.trim();
    const cleanUrl = form.questions_url.trim();

    if (!activeSubject) {
      setFormError('Select or enter a subject.');
      return;
    }
    if (!cleanUrl || !/^https:\/\//i.test(cleanUrl)) {
      setFormError('Enter a valid https:// JSON link.');
      return;
    }
    const unitList = Array.from(
      new Set(
        form.unit_numbers.filter((u) => Number.isFinite(u) && u >= 1 && u <= 99)
      )
    ).sort((a, b) => a - b);
    if (unitList.length === 0) {
      setFormError('Select at least one unit.');
      return;
    }
    const unitNum = unitList[0];
    const partNum = Math.max(1, Math.round(Number(form.part_number) || 1));
    const orderIdx = Math.max(1, Math.round(Number(form.order_index) || 1));
    const finalTitle =
      form.title.trim() ||
      buildAutoTitle(
        form.content_type,
        form.grade,
        activeSubject,
        unitNum,
        partNum,
        form.examYear
      );

    setSaving(true);
    setFormError(null);
    try {
      const basePayload = {
        content_type: form.content_type,
        grade: form.grade,
        stream: form.stream || 'General',
        subject: activeSubject,
        unit_number: unitNum,
        part_number: partNum,
        order_index: orderIdx,
        title: titleManuallyEdited ? form.title.trim() : '',
        questions_url: cleanUrl,
        description: form.description.trim() || null,
        is_active: form.is_active,
      };

      const sortLinks = (arr: LearningContent[]) =>
        arr.sort(
          (a, b) =>
            a.grade - b.grade ||
            a.subject.localeCompare(b.subject) ||
            a.unit_number - b.unit_number ||
            a.part_number - b.part_number
        );

      if (form.id) {
        const res = await apiRequest<{ok: boolean; item: LearningContent}>(
          `/api/question-links/${encodeURIComponent(form.id)}`,
          {method: 'PATCH', body: JSON.stringify({...basePayload, title: finalTitle})}
        );
        let addedExtras: LearningContent[] = [];
        const extraUnits = unitList.slice(1);
        if (extraUnits.length > 0) {
          const addRes = await apiRequest<{
            ok: boolean;
            count?: number;
            item: LearningContent;
            items?: LearningContent[];
          }>('/api/question-links', {
            method: 'POST',
            body: JSON.stringify({
              ...basePayload,
              unit_numbers: extraUnits,
              title: titleManuallyEdited ? finalTitle : '',
            }),
          });
          addedExtras = addRes.items?.length ? addRes.items : [addRes.item];
        }
        setItems((prev) => {
          const next = sortLinks([
            ...addedExtras,
            ...prev.map((it) => (it.id === form.id ? res.item : it)),
          ]);
          if (linksCache) linksCache = {...linksCache, items: next, savedAt: Date.now()};
          return next;
        });
        showNotice(
          addedExtras.length > 0
            ? `Updated Unit ${unitNum} and added ${addedExtras.length} extra unit link(s).`
            : 'Updated link in Supabase.'
        );
      } else {
        const res = await apiRequest<{
          ok: boolean;
          count?: number;
          item: LearningContent;
          items?: LearningContent[];
        }>('/api/question-links', {
          method: 'POST',
          body: JSON.stringify({
            ...basePayload,
            unit_numbers: unitList,
            title: unitList.length > 1 && !titleManuallyEdited ? '' : finalTitle,
          }),
        });
        const created = res.items?.length ? res.items : [res.item];
        setItems((prev) => {
          const next = sortLinks([...created, ...prev]);
          if (linksCache) linksCache = {...linksCache, items: next, savedAt: Date.now()};
          return next;
        });
        showNotice(
          created.length > 1
            ? `Added ${created.length} unit links (${unitList.map((u) => `U${u}`).join(', ')}) to Supabase.`
            : 'Added link to Supabase.'
        );
      }
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save link.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (item: LearningContent) => {
    setTogglingId(item.id);
    setError(null);
    const nextActive = !item.is_active;
    try {
      const res = await apiRequest<{ok: boolean; item: LearningContent}>(
        `/api/question-links/${encodeURIComponent(item.id)}`,
        {method: 'PATCH', body: JSON.stringify({is_active: nextActive})}
      );
      setItems((prev) => {
        const next = prev.map((it) => (it.id === item.id ? res.item : it));
        if (linksCache) linksCache = {...linksCache, items: next, savedAt: Date.now()};
        return next;
      });
      showNotice(nextActive ? 'Link set to Active.' : 'Link hidden from students.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update status.');
    } finally {
      setTogglingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    setError(null);
    try {
      await apiRequest(`/api/question-links/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      setItems((prev) => {
        const next = prev.filter((it) => it.id !== id);
        if (linksCache) linksCache = {...linksCache, items: next, savedAt: Date.now()};
        return next;
      });
      setConfirmDeleteId(null);
      setSelectedIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      showNotice('Removed link from Supabase.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete link.');
    } finally {
      setDeletingId(null);
    }
  };

  const selectedFilteredCount = useMemo(() => {
    let count = 0;
    for (const item of filteredItems) {
      if (selectedIds.has(item.id)) count += 1;
    }
    return count;
  }, [filteredItems, selectedIds]);

  const allFilteredSelected =
    filteredItems.length > 0 && selectedFilteredCount === filteredItems.length;
  const someFilteredSelected =
    selectedFilteredCount > 0 && selectedFilteredCount < filteredItems.length;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someFilteredSelected;
    }
  }, [someFilteredSelected]);

  // Prune any selected IDs that are no longer in items (e.g. after refresh).
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const validIds = new Set(items.map((it) => it.id));
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [items]);

  const toggleSelectItem = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleSelectAllFiltered = useCallback(() => {
    setSelectedIds((prev) => {
      const allSelected =
        filteredItems.length > 0 && filteredItems.every((it) => prev.has(it.id));
      const next = new Set(prev);
      if (allSelected) {
        for (const it of filteredItems) next.delete(it.id);
      } else {
        for (const it of filteredItems) next.add(it.id);
      }
      return next;
    });
  }, [filteredItems]);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
  }, []);

  const selectedItemsList = useMemo(
    () => items.filter((it) => selectedIds.has(it.id)),
    [items, selectedIds]
  );

  const handleCopySelectedUrls = async () => {
    const urls = Array.from(
      new Set(selectedItemsList.map((it) => getLinkUrl(it)).filter(Boolean))
    );
    if (urls.length === 0) {
      showNotice('No URLs found in the selected items.');
      return;
    }
    try {
      await navigator.clipboard.writeText(urls.join(', '));
      setBulkCopied(true);
      setTimeout(() => setBulkCopied(false), 1800);
      showNotice(`Copied ${urls.length} link(s) separated by commas.`);
    } catch {
      showNotice('Could not copy automatically.');
    }
  };

  const handleBulkDelete = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBulkDeleting(true);
    setError(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        deletedCount: number;
        deletedIds?: string[];
      }>('/api/question-links/batch-delete', {
        method: 'POST',
        body: JSON.stringify({ids}),
      });
      const removedSet = new Set(
        Array.isArray(res.deletedIds) && res.deletedIds.length > 0 ? res.deletedIds : ids
      );
      setItems((prev) => {
        const next = prev.filter((it) => !removedSet.has(it.id));
        if (linksCache) linksCache = {...linksCache, items: next, savedAt: Date.now()};
        return next;
      });
      setSelectedIds(new Set());
      setBulkDeleteConfirmOpen(false);
      showNotice(
        `Deleted ${(res.deletedCount || removedSet.size).toLocaleString()} link(s) from Supabase.`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to bulk delete selected links.'
      );
    } finally {
      setBulkDeleting(false);
    }
  };

  const handleCopyLink = async (id: string, url: string) => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(id);
      setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 1800);
    } catch {
      showNotice('Could not copy automatically.');
    }
  };

  const handlePasteUrlIntoForm = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (text) {
        updateFormField('questions_url', text);
      }
    } catch {
      setFormError('Clipboard permission denied. Paste manually using Ctrl+V.');
    }
  };

  const handleOpenRowCheck = async (item: LearningContent) => {
    const url = getLinkUrl(item);
    setCheckModalItem(item);
    setCheckModalResult(null);
    setCheckModalError(null);
    if (!url) {
      setCheckModalError('No URL configured for this item.');
      return;
    }
    setCheckModalLoading(true);
    try {
      const res = await apiRequest<QuestionLinkCheckResponse>('/api/question-links/check', {
        method: 'POST',
        body: JSON.stringify({
          url,
          content_type: item.content_type,
        }),
      });
      setCheckModalResult(res);
    } catch (err) {
      setCheckModalError(
        err instanceof Error ? err.message : 'Failed to verify JSON link.'
      );
    } finally {
      setCheckModalLoading(false);
    }
  };

  const handleSaveCheckedCount = async () => {
    if (!checkModalItem || !checkModalResult) return;
    setSavingCount(true);
    try {
      const res = await apiRequest<{ok: boolean; item: LearningContent}>(
        `/api/question-links/${encodeURIComponent(checkModalItem.id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            description: checkModalResult.description,
            questions_url: checkModalResult.resolvedUrl,
          }),
        }
      );
      setItems((prev) => {
        const next = prev.map((it) => (it.id === checkModalItem.id ? res.item : it));
        if (linksCache) linksCache = {...linksCache, items: next, savedAt: Date.now()};
        return next;
      });
      setCheckModalItem(res.item);
      showNotice(`Saved verified count: ${checkModalResult.total.toLocaleString()} questions.`);
    } catch (err) {
      setCheckModalError(
        err instanceof Error ? err.message : 'Failed to save count to Supabase.'
      );
    } finally {
      setSavingCount(false);
    }
  };

  const handleDownloadSample = (mode: SampleJsonMode, fileName: string) => {
    const text = buildSampleJsonText(mode, {
      grade: gradeFilter !== 'all' ? Number(gradeFilter) : 12,
      subject: subjectFilter !== 'all' ? subjectFilter : 'Physics',
      unit: unitFilter !== 'all' ? Number(unitFilter) : 1,
    });
    triggerJsonDownload(text, fileName);
    setSampleMenuOpen(false);
    showNotice(`Downloaded ${fileName}.`);
  };

  const openEntranceSampleModal = () => {
    if (!selectedSamplePack && ENTRANCE_SUBJECT_SAMPLE_PACKS.length > 0) {
      setSelectedSamplePack(ENTRANCE_SUBJECT_SAMPLE_PACKS[0]);
    }
    setSampleMenuOpen(false);
    setEntranceSampleModalOpen(true);
  };

  const copySampleText = async (text: string, key: string, label: string) => {
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        copied = false;
      }
    }
    if (copied) {
      setCopiedSampleKey(key);
      if (sampleCopyTimerRef.current) clearTimeout(sampleCopyTimerRef.current);
      sampleCopyTimerRef.current = setTimeout(() => setCopiedSampleKey(null), 1800);
      showNotice(`Copied ${label}.`);
    } else {
      showNotice('Could not copy automatically.');
    }
  };

  const naturalSamplePacks = useMemo(
    () => ENTRANCE_SUBJECT_SAMPLE_PACKS.filter((p) => p.stream === 'Natural'),
    []
  );
  const socialSamplePacks = useMemo(
    () => ENTRANCE_SUBJECT_SAMPLE_PACKS.filter((p) => p.stream === 'Social'),
    []
  );
  const activeSampleJsonText = useMemo(() => {
    if (!entranceSampleModalOpen) return '';
    return selectedSamplePack
      ? buildEntranceSubjectSampleJson(selectedSamplePack)
      : buildAllEntranceSubjectsSampleJson();
  }, [entranceSampleModalOpen, selectedSamplePack]);
  const activeSampleFileName = selectedSamplePack
    ? selectedSamplePack.fileName
    : 'entrance_all_subjects_sample.json';
  const activeSampleCopyKey = selectedSamplePack ? selectedSamplePack.slug : 'all';

  const clearFilters = () => {
    setSearchQuery('');
    setGradeFilter('all');
    setSubjectFilter('all');
    setUnitFilter('all');
    setStatusFilter('all');
  };

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    gradeFilter !== 'all' ||
    subjectFilter !== 'all' ||
    unitFilter !== 'all' ||
    statusFilter !== 'all';

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="font-display text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Question Links
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Manage Practice &amp; Entrance Exam JSON links directly in Supabase · Grades 9–12
            {demoMode ? ' · Demo mode' : ''}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <button
            type="button"
            onClick={() => loadLinks(true)}
            disabled={loading}
            aria-label="Refresh question links"
            className="inline-flex items-center justify-center min-h-[40px] min-w-[40px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>

          {/* Sample JSON Dropdown */}
          <div className="relative" ref={sampleMenuRef}>
            <button
              type="button"
              onClick={() => setSampleMenuOpen((o) => !o)}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4 text-slate-500" />
              <span className="hidden xs:inline">Sample JSON</span>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            </button>
            {sampleMenuOpen && (
              <div className="absolute right-0 mt-1.5 w-64 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg py-1.5 z-30">
                <button
                  type="button"
                  onClick={() =>
                    handleDownloadSample('practice', 'sample_practice_mixed.json')
                  }
                  className="w-full text-left px-3.5 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center gap-2 cursor-pointer"
                >
                  <FileJson2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>
                    <strong className="block">Practice (MCQ + T/F + Blank)</strong>
                    <span className="text-[11px] text-slate-500">All 3 question types</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleDownloadSample('true_false', 'sample_true_false.json')
                  }
                  className="w-full text-left px-3.5 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center gap-2 cursor-pointer"
                >
                  <FileJson2 className="w-4 h-4 text-sky-600 shrink-0" />
                  <span>
                    <strong className="block">True / False JSON</strong>
                    <span className="text-[11px] text-slate-500">Boolean question template</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleDownloadSample('fill_blank', 'sample_blank_space.json')
                  }
                  className="w-full text-left px-3.5 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center gap-2 cursor-pointer"
                >
                  <FileJson2 className="w-4 h-4 text-violet-600 shrink-0" />
                  <span>
                    <strong className="block">Blank Space JSON</strong>
                    <span className="text-[11px] text-slate-500">Fill-in-the-blank template</span>
                  </span>
                </button>
                <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                <button
                  type="button"
                  onClick={openEntranceSampleModal}
                  className="w-full text-left px-3.5 py-2 text-xs hover:bg-amber-50/70 dark:hover:bg-amber-950/30 text-slate-700 dark:text-slate-200 flex items-center gap-2 cursor-pointer"
                >
                  <FolderTree className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>
                    <strong className="block">Entrance Exam (HF Folder)</strong>
                    <span className="text-[11px] text-slate-500">
                      All 12 subjects · 2 Qs each
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadSample('exam', 'sample_entrance_exam.json')}
                  className="w-full text-left px-3.5 py-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center gap-2 cursor-pointer"
                >
                  <Award className="w-4 h-4 text-amber-500 shrink-0" />
                  <span>
                    <strong className="block">Quick Entrance JSON</strong>
                    <span className="text-[11px] text-slate-500">Single G12 exam template</span>
                  </span>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={openBatchModal}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-lg border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100 dark:hover:bg-sky-900/50 text-xs sm:text-sm font-semibold text-sky-800 dark:text-sky-300 transition-colors cursor-pointer"
          >
            <Layers className="w-4 h-4" />
            <span>Multiple Links</span>
          </button>

          <button
            type="button"
            onClick={() => openAddModal({content_type: 'entrance_json', grade: 12})}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-lg border border-amber-300 dark:border-amber-700/70 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-xs sm:text-sm font-semibold text-amber-800 dark:text-amber-300 transition-colors cursor-pointer"
          >
            <Award className="w-4 h-4" />
            <span>Add Entrance</span>
          </button>

          <button
            type="button"
            onClick={() => openAddModal({content_type: 'question_json'})}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-xs sm:text-sm font-semibold text-white shadow-xs transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add Question Link</span>
          </button>
        </div>
      </div>

      {/* Alerts */}
      {notice && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 px-3.5 py-2.5 text-xs sm:text-sm text-emerald-800 dark:text-emerald-200">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span className="flex-1">{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="p-0.5 hover:opacity-75 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 px-3.5 py-2.5 text-xs sm:text-sm text-rose-800 dark:text-rose-200">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span className="flex-1">{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="p-0.5 hover:opacity-75 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Instant KPI Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
            <span className="text-xs font-medium">Total Links</span>
            <Link2 className="w-4 h-4 text-slate-400" />
          </div>
          <p className="mt-1.5 text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {stats.total.toLocaleString()}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            {stats.activeCount} active · {stats.inactiveCount} hidden
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
            <span className="text-xs font-medium">Linked Units</span>
            <BookOpen className="w-4 h-4 text-emerald-500" />
          </div>
          <p className="mt-1.5 text-xl sm:text-2xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
            {coverage.grandLinkedUnits}
            <span className="text-sm font-medium text-slate-400 dark:text-slate-500">
              {' '}/ {coverage.grandTotalUnits}
            </span>
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            {coverage.grandPct}% complete ({stats.practiceCount} packs)
          </p>
        </div>

        <button
          type="button"
          onClick={() => setSubTab('missing')}
          className="text-left rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/60 dark:bg-amber-950/25 hover:bg-amber-50 dark:hover:bg-amber-950/40 p-3.5 sm:p-4 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-amber-800 dark:text-amber-300">
            <span className="text-xs font-semibold">Remaining Units</span>
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          </div>
          <p className="mt-1.5 text-xl sm:text-2xl font-bold text-amber-900 dark:text-amber-200 tabular-nums">
            {coverage.grandMissingUnits.toLocaleString()}
          </p>
          <p className="mt-0.5 text-[11px] text-amber-700/90 dark:text-amber-400/90">
            Missing from DB · Tap to view
          </p>
        </button>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
            <span className="text-xs font-medium">Entrance Exams</span>
            <Award className="w-4 h-4 text-amber-500" />
          </div>
          <p className="mt-1.5 text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {stats.entranceCount.toLocaleString()}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            {coverage.entranceCoveredCount}/{coverage.entranceTotalSubjects} subj ·{' '}
            {coverage.entranceMissingSubjects.length} missing
          </p>
        </div>

        <div className="col-span-2 sm:col-span-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
            <span className="text-xs font-medium">Questions Listed</span>
            <GraduationCap className="w-4 h-4 text-sky-500" />
          </div>
          <p className="mt-1.5 text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {stats.reportedQuestions > 0
              ? stats.reportedQuestions.toLocaleString()
              : '—'}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            {stats.gradesCount > 0
              ? `${stats.gradesCount} grade(s) covered`
              : 'From saved metadata'}
          </p>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex items-center gap-1 border-b border-slate-200 dark:border-slate-800 overflow-x-auto">
        {(
          [
            {id: 'all', label: 'All Links', count: stats.total},
            {id: 'practice', label: 'Practice', count: stats.practiceCount},
            {id: 'entrance', label: 'Entrance Exams', count: stats.entranceCount},
            {
              id: 'missing',
              label: 'Remaining / Missing',
              count: coverage.grandMissingUnits,
              alert: coverage.grandMissingUnits > 0,
            },
            {
              id: 'duplicates',
              label: 'Duplicates & Fix',
              count: auditBadgeCount,
              alert: (auditBadgeCount ?? 0) > 0,
            },
            {id: 'map', label: 'Curriculum Map', count: null},
          ] as Array<{id: SubTab; label: string; count: number | null; alert?: boolean}>
        ).map((tab) => {
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2.5 text-xs sm:text-sm font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? tab.alert
                    ? 'border-amber-500 text-amber-800 dark:text-amber-300'
                    : 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <span>{tab.label}</span>
              {tab.count !== null && (
                <span
                  className={`text-[11px] tabular-nums px-1.5 py-0.5 rounded-md ${
                    tab.alert
                      ? active
                        ? 'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200'
                        : 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                      : active
                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* List View: All / Practice / Entrance */}
      {(subTab === 'all' || subTab === 'practice' || subTab === 'entrance') && (
        <div className="space-y-4">
          {/* Filter Bar */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
              <div className="relative lg:col-span-4">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search title, subject, unit, or link..."
                  className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500"
                />
              </div>

              <select
                value={gradeFilter}
                onChange={(e) => {
                  const val = e.target.value as 'all' | '9' | '10' | '11' | '12';
                  setGradeFilter(val);
                  setUnitFilter('all');
                }}
                aria-label="Filter by grade"
                className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs sm:text-sm text-slate-800 dark:text-slate-200 lg:col-span-2 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
              >
                <option value="all">All Grades</option>
                <option value="9">Grade 9</option>
                <option value="10">Grade 10</option>
                <option value="11">Grade 11</option>
                <option value="12">Grade 12</option>
              </select>

              <select
                value={subjectFilter}
                onChange={(e) => {
                  setSubjectFilter(e.target.value);
                  setUnitFilter('all');
                }}
                aria-label="Filter by subject"
                className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs sm:text-sm text-slate-800 dark:text-slate-200 lg:col-span-2 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
              >
                <option value="all">All Subjects</option>
                {filterSubjectOptions.map((subj) => (
                  <option key={subj} value={subj}>
                    {subj}
                  </option>
                ))}
              </select>

              <select
                value={unitFilter}
                onChange={(e) => setUnitFilter(e.target.value)}
                aria-label="Filter by unit"
                className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs sm:text-sm text-slate-800 dark:text-slate-200 lg:col-span-2 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
              >
                <option value="all">All Units</option>
                {filterUnitOptions.map((u) => (
                  <option key={u} value={String(u)}>
                    Unit {u}
                  </option>
                ))}
              </select>

              <select
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')
                }
                aria-label="Filter by status"
                className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs sm:text-sm text-slate-800 dark:text-slate-200 lg:col-span-2 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
              >
                <option value="all">All Status</option>
                <option value="active">Active Only</option>
                <option value="inactive">Hidden Only</option>
              </select>
            </div>

            {(hasActiveFilters || filteredItems.length > 0) && (
              <div className="mt-2.5 flex items-center justify-between flex-wrap gap-2 text-xs text-slate-500 dark:text-slate-400">
                <div className="flex items-center gap-3 flex-wrap">
                  <span>
                    Showing{' '}
                    <strong className="text-slate-800 dark:text-slate-200">
                      {filteredItems.length}
                    </strong>{' '}
                    of {items.length} links
                  </span>
                  {filteredItems.length > 0 && (
                    <button
                      type="button"
                      onClick={toggleSelectAllFiltered}
                      className="inline-flex items-center gap-1.5 font-medium text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>
                        {allFilteredSelected
                          ? `Deselect visible (${filteredItems.length})`
                          : `Select all visible (${filteredItems.length})`}
                      </span>
                    </button>
                  )}
                </div>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="text-emerald-600 dark:text-emerald-400 hover:underline font-medium cursor-pointer"
                  >
                    Clear filters
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Bulk Selection Action Bar */}
          {selectedIds.size > 0 && (
            <div className="sticky top-2 z-20 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 rounded-xl border border-rose-200 dark:border-rose-800/80 bg-rose-50 dark:bg-rose-950/60 px-3.5 py-2.5 shadow-sm backdrop-blur-xs">
              <div className="flex items-center gap-2 text-xs sm:text-sm text-rose-900 dark:text-rose-200 flex-wrap">
                <span className="inline-flex items-center justify-center min-w-[24px] h-6 px-2 rounded-md bg-rose-600 text-white text-xs font-bold tabular-nums">
                  {selectedIds.size}
                </span>
                <span className="font-semibold">
                  {selectedIds.size === 1
                    ? '1 link selected'
                    : `${selectedIds.size} links selected`}
                </span>
                {selectedIds.size > selectedFilteredCount && (
                  <span className="text-[11px] text-rose-700/80 dark:text-rose-300/80">
                    ({selectedFilteredCount} visible in current filter)
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {filteredItems.length > 0 && !allFilteredSelected && (
                  <button
                    type="button"
                    onClick={toggleSelectAllFiltered}
                    className="h-8 px-2.5 rounded-lg border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Select All ({filteredItems.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleCopySelectedUrls}
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {bulkCopied ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{bulkCopied ? 'Copied' : 'Copy Links (,)'}</span>
                </button>
                <button
                  type="button"
                  onClick={clearSelection}
                  className="h-8 px-2.5 rounded-lg border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => setBulkDeleteConfirmOpen(true)}
                  disabled={bulkDeleting}
                  className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-xs font-semibold text-white shadow-xs transition-colors disabled:opacity-60 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Selected ({selectedIds.size})</span>
                </button>
              </div>
            </div>
          )}

          {/* Loading / Empty / Table */}
          {loading ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center">
              <Loader2 className="w-6 h-6 animate-spin text-emerald-600 mx-auto" />
              <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
                Loading links from Supabase...
              </p>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-10 text-center">
              <Link2 className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
              <h3 className="mt-3 text-sm font-semibold text-slate-800 dark:text-slate-200">
                No {subTab === 'entrance' ? 'entrance exam' : 'question'} links found
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Upload your JSON file anywhere (Hugging Face, GitHub, Drive, CDN), then paste the direct link here to publish it immediately to the mobile app.
              </p>
              <div className="mt-4 flex items-center justify-center gap-2 flex-wrap">
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Reset Filters
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    openAddModal({
                      content_type:
                        subTab === 'entrance' ? 'entrance_json' : 'question_json',
                    })
                  }
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-xs font-semibold text-white cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>
                    {subTab === 'entrance' ? 'Add Entrance Exam Link' : 'Add Question Link'}
                  </span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 pl-3.5 pr-1 w-9">
                          <input
                            ref={selectAllRef}
                            type="checkbox"
                            checked={allFilteredSelected}
                            onChange={toggleSelectAllFiltered}
                            aria-label="Select all visible links"
                            className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-rose-600 focus:ring-rose-500 cursor-pointer align-middle"
                          />
                        </th>
                        <th className="py-2.5 px-3 font-semibold">Type</th>
                        <th className="py-2.5 px-3 font-semibold">Grade / Stream</th>
                        <th className="py-2.5 px-3 font-semibold">Subject &amp; Unit</th>
                        <th className="py-2.5 px-3 font-semibold">Title &amp; Supabase Link</th>
                        <th className="py-2.5 px-3 font-semibold">Count</th>
                        <th className="py-2.5 px-3 font-semibold">Status</th>
                        <th className="py-2.5 px-3.5 font-semibold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs sm:text-sm">
                      {filteredItems.map((item) => {
                        const url = getLinkUrl(item);
                        const isEntrance = item.content_type === 'entrance_json';
                        const isSelected = selectedIds.has(item.id);
                        const unitTitle = !isEntrance
                          ? getCurriculumUnitTitle(item.subject, item.grade, item.unit_number)
                          : '';
                        return (
                          <tr
                            key={item.id}
                            className={`transition-colors ${
                              isSelected
                                ? 'bg-rose-50/60 dark:bg-rose-950/25 hover:bg-rose-50/90 dark:hover:bg-rose-950/35'
                                : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                            }`}
                          >
                            <td className="py-3 pl-3.5 pr-1 whitespace-nowrap">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => toggleSelectItem(item.id)}
                                aria-label={`Select ${item.title}`}
                                className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-rose-600 focus:ring-rose-500 cursor-pointer align-middle"
                              />
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                                  isEntrance
                                    ? 'bg-amber-50 text-amber-800 border border-amber-200/80 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60'
                                    : 'bg-emerald-50 text-emerald-800 border border-emerald-200/80 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60'
                                }`}
                              >
                                {isEntrance ? (
                                  <Award className="w-3 h-3" />
                                ) : (
                                  <BookOpen className="w-3 h-3" />
                                )}
                                {isEntrance ? 'Entrance' : 'Practice'}
                              </span>
                            </td>

                            <td className="py-3 px-3 whitespace-nowrap">
                              <div className="font-semibold text-slate-900 dark:text-slate-100">
                                Grade {item.grade}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {formatStreamLabel(item.stream).replace(' (Natural & Social)', '')}
                              </div>
                            </td>

                            <td className="py-3 px-3 min-w-[165px]">
                              <div className="font-medium text-slate-900 dark:text-slate-100">
                                {item.subject}
                              </div>
                              <div
                                className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[200px]"
                                title={unitTitle || `Unit ${item.unit_number}`}
                              >
                                Unit {item.unit_number}
                                {item.part_number > 1 ? ` · Part ${item.part_number}` : ''}
                                {unitTitle && unitTitle.includes(':')
                                  ? ` — ${unitTitle.split(':').slice(1).join(':').trim()}`
                                  : ''}
                              </div>
                            </td>

                            <td className="py-3 px-3 max-w-[320px]">
                              <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                {item.title}
                              </div>
                              <div className="mt-0.5 flex items-center gap-1.5">
                                <a
                                  href={url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-[11px] font-mono text-sky-600 dark:text-sky-400 hover:underline truncate max-w-[240px]"
                                  title={url}
                                >
                                  {formatShortUrl(url)}
                                </a>
                                <button
                                  type="button"
                                  onClick={() => handleCopyLink(item.id, url)}
                                  title="Copy link"
                                  className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
                                >
                                  {copiedId === item.id ? (
                                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </div>
                            </td>

                            <td className="py-3 px-3 whitespace-nowrap text-xs text-slate-700 dark:text-slate-300 tabular-nums">
                              {item.parsed_questions?.total ? (
                                <span className="font-semibold">
                                  {item.parsed_questions.total.toLocaleString()} Qs
                                </span>
                              ) : item.description ? (
                                <span
                                  className="text-[11px] text-slate-500 truncate block max-w-[120px]"
                                  title={item.description}
                                >
                                  {item.description}
                                </span>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>

                            <td className="py-3 px-3 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => handleToggleActive(item)}
                                disabled={togglingId === item.id}
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                                  item.is_active
                                    ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:text-emerald-300'
                                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-400'
                                }`}
                                title="Click to toggle student visibility"
                              >
                                {togglingId === item.id ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : item.is_active ? (
                                  <Eye className="w-3 h-3" />
                                ) : (
                                  <EyeOff className="w-3 h-3" />
                                )}
                                {item.is_active ? 'Active' : 'Hidden'}
                              </button>
                            </td>

                            <td className="py-3 px-3.5 whitespace-nowrap text-right">
                              {confirmDeleteId === item.id ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handleDelete(item.id)}
                                    disabled={deletingId === item.id}
                                    className="px-2 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-[11px] font-semibold text-white cursor-pointer"
                                  >
                                    {deletingId === item.id ? '...' : 'Delete'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleOpenRowCheck(item)}
                                    title="Check JSON link & count questions"
                                    className="p-1.5 rounded-lg text-slate-500 hover:text-sky-600 hover:bg-sky-50 dark:hover:bg-sky-950/40 transition-colors cursor-pointer"
                                  >
                                    <Sparkles className="w-4 h-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openEditModal(item)}
                                    title="Edit Supabase link & metadata"
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                    <span>Edit</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(item.id)}
                                    title="Delete link from Supabase"
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Mobile Cards */}
              <div className="md:hidden space-y-2.5">
                {filteredItems.map((item) => {
                  const url = getLinkUrl(item);
                  const isEntrance = item.content_type === 'entrance_json';
                  const isSelected = selectedIds.has(item.id);
                  return (
                    <div
                      key={item.id}
                      className={`rounded-xl border p-3.5 space-y-2.5 transition-colors ${
                        isSelected
                          ? 'border-rose-300 dark:border-rose-800 bg-rose-50/50 dark:bg-rose-950/25 ring-1 ring-rose-500/20'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelectItem(item.id)}
                            aria-label={`Select ${item.title}`}
                            className="mt-0.5 w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-rose-600 focus:ring-rose-500 shrink-0 cursor-pointer"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                  isEntrance
                                    ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                                    : 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                                }`}
                              >
                                {isEntrance ? 'Entrance' : 'Practice'}
                              </span>
                              <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                                G{item.grade} · {item.subject} · U{item.unit_number}
                                {item.part_number > 1 ? ` P${item.part_number}` : ''}
                              </span>
                            </div>
                            <h3 className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                              {item.title}
                            </h3>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleToggleActive(item)}
                          disabled={togglingId === item.id}
                          className={`shrink-0 px-2 py-1 rounded-md text-[10px] font-semibold ${
                            item.is_active
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                              : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                          }`}
                        >
                          {item.is_active ? 'Active' : 'Hidden'}
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-950 rounded-lg px-2.5 py-1.5">
                        <a
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[11px] font-mono text-sky-600 dark:text-sky-400 truncate flex-1"
                        >
                          {url}
                        </a>
                        <button
                          type="button"
                          onClick={() => handleCopyLink(item.id, url)}
                          className="p-1 text-slate-500"
                        >
                          {copiedId === item.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {item.parsed_questions?.total
                            ? `${item.parsed_questions.total.toLocaleString()} questions`
                            : item.description || formatStreamLabel(item.stream)}
                        </span>
                        {confirmDeleteId === item.id ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleDelete(item.id)}
                              disabled={deletingId === item.id}
                              className="px-2.5 py-1 rounded-md bg-rose-600 text-[11px] font-semibold text-white"
                            >
                              {deletingId === item.id ? '...' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px]"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenRowCheck(item)}
                              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-sky-600 dark:text-sky-400"
                              aria-label="Check link"
                            >
                              <Sparkles className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(item)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(item.id)}
                              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-rose-500"
                              aria-label="Delete link"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {/* Remaining / Missing from Database Tab */}
      {subTab === 'missing' && (
        <div className="space-y-5">
          {/* Grade Summary Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {coverage.gradeSummaries.map((gs) => {
              const selected = missingGradeFilter === String(gs.grade);
              return (
                <button
                  key={`gs-${gs.grade}`}
                  type="button"
                  onClick={() =>
                    setMissingGradeFilter(selected ? 'all' : (String(gs.grade) as '9' | '10' | '11' | '12'))
                  }
                  className={`text-left rounded-xl border p-3.5 sm:p-4 transition-all cursor-pointer ${
                    selected
                      ? 'border-amber-500 bg-amber-50/70 dark:bg-amber-950/35 ring-2 ring-amber-500/20'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-amber-300 dark:hover:border-amber-800'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      Grade {gs.grade}
                    </span>
                    <span
                      className={`text-[11px] font-bold tabular-nums px-2 py-0.5 rounded-md ${
                        gs.missingUnits === 0
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300'
                      }`}
                    >
                      {gs.missingUnits === 0
                        ? 'Complete'
                        : `${gs.missingUnits} left`}
                    </span>
                  </div>
                  <div className="mt-2 h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        gs.pct === 100 ? 'bg-emerald-500' : 'bg-amber-500'
                      }`}
                      style={{width: `${gs.pct}%`}}
                    />
                  </div>
                  <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    <span>
                      {gs.linkedUnits}/{gs.totalUnits} units done
                    </span>
                    <span className="font-semibold text-slate-700 dark:text-slate-300">
                      {gs.pct}%
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Filters */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
              <div className="relative lg:col-span-4">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={missingSearch}
                  onChange={(e) => setMissingSearch(e.target.value)}
                  placeholder="Search grade, subject, or unit name..."
                  className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                />
              </div>

              <select
                value={missingGradeFilter}
                onChange={(e) =>
                  setMissingGradeFilter(e.target.value as 'all' | '9' | '10' | '11' | '12')
                }
                aria-label="Filter missing by grade"
                className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs sm:text-sm text-slate-800 dark:text-slate-200 lg:col-span-2"
              >
                <option value="all">All Grades</option>
                <option value="9">Grade 9</option>
                <option value="10">Grade 10</option>
                <option value="11">Grade 11</option>
                <option value="12">Grade 12</option>
              </select>

              <select
                value={missingSubjectFilter}
                onChange={(e) => setMissingSubjectFilter(e.target.value)}
                aria-label="Filter missing by subject"
                className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs sm:text-sm text-slate-800 dark:text-slate-200 lg:col-span-3"
              >
                <option value="all">All Subjects</option>
                {OFFICIAL_CURRICULUM_SUBJECTS.map((subj) => (
                  <option key={`ms-${subj}`} value={subj}>
                    {subj}
                  </option>
                ))}
              </select>

              <select
                value={missingViewMode}
                onChange={(e) =>
                  setMissingViewMode(e.target.value as 'remaining' | 'complete' | 'all')
                }
                aria-label="Filter completion status"
                className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs sm:text-sm text-slate-800 dark:text-slate-200 lg:col-span-3"
              >
                <option value="remaining">Remaining Only</option>
                <option value="all">All Subjects (Done + Left)</option>
                <option value="complete">Completed Only</option>
              </select>
            </div>
          </div>

          {/* Subject-by-Subject Remaining Cards */}
          {filteredMissingRows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-emerald-300 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20 p-10 text-center">
              <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
              <h3 className="mt-2.5 text-sm font-bold text-slate-900 dark:text-slate-100">
                {missingViewMode === 'remaining'
                  ? 'No missing units match this filter!'
                  : 'No subjects match your filter.'}
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {missingViewMode === 'remaining'
                  ? 'Every unit in this selection already has a link saved in Supabase.'
                  : 'Try clearing filters to see all grades and subjects.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {filteredMissingRows.map((row) => {
                const isDone = row.missingCount === 0;
                return (
                  <div
                    key={row.key}
                    className={`rounded-xl border p-4 space-y-3 ${
                      isDone
                        ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/30 dark:bg-emerald-950/15'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                            G{row.grade}
                          </span>
                          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                            {row.subject}
                          </h3>
                        </div>
                        <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {row.linkedUnits.length} of {row.totalUnits} units in DB ({row.pct}%)
                        </p>
                      </div>

                      {isDone ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-[11px] font-semibold shrink-0">
                          <CheckCircle2 className="w-3 h-3" />
                          Complete
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            openAddModal({
                              content_type: 'question_json',
                              grade: row.grade,
                              subject: row.subject,
                              unit_numbers: row.missingUnits.map((u) => u.unitNumber),
                              stream: DEFAULT_STREAM_FOR_SUBJECT(row.subject, row.grade),
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/50 dark:hover:bg-amber-900/60 border border-amber-200 dark:border-amber-800/70 text-[11px] font-semibold text-amber-900 dark:text-amber-300 transition-colors shrink-0 cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          Add All ({row.missingCount})
                        </button>
                      )}
                    </div>

                    {/* Progress bar */}
                    <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          isDone ? 'bg-emerald-500' : 'bg-amber-500'
                        }`}
                        style={{width: `${row.pct}%`}}
                      />
                    </div>

                    {/* Missing Unit Chips */}
                    {row.missingUnits.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                          Remaining Units ({row.missingUnits.length}):
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {row.missingUnits.map((mu) => (
                            <button
                              key={`${row.key}-m-${mu.unitNumber}`}
                              type="button"
                              onClick={() =>
                                openAddModal({
                                  content_type: 'question_json',
                                  grade: row.grade,
                                  subject: row.subject,
                                  unit_number: mu.unitNumber,
                                  stream: DEFAULT_STREAM_FOR_SUBJECT(row.subject, row.grade),
                                })
                              }
                              title={`${mu.title} — Click to add link`}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-dashed border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-[11px] font-semibold text-amber-900 dark:text-amber-200 transition-colors cursor-pointer"
                            >
                              <span>U{mu.unitNumber}</span>
                              <span className="max-w-[130px] truncate font-normal opacity-80 hidden sm:inline">
                                {mu.title.replace(/^Unit \d+:\s*/i, '')}
                              </span>
                              <Plus className="w-3 h-3 shrink-0 opacity-75" />
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Already Linked Units (shown in All / Complete modes) */}
                    {missingViewMode !== 'remaining' && row.linkedUnits.length > 0 && (
                      <div className="space-y-1 pt-1 border-t border-slate-100 dark:border-slate-800">
                        <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                          Already in Supabase ({row.linkedUnits.length}):
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {row.linkedUnits.map((uNum) => (
                            <span
                              key={`${row.key}-d-${uNum}`}
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold"
                            >
                              <Check className="w-2.5 h-2.5" />
                              U{uNum}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Missing Grade 12 Entrance Exams */}
          <div className="rounded-xl border border-amber-200/80 dark:border-amber-900/50 bg-amber-50/40 dark:bg-amber-950/15 p-4 space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2">
                <Award className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Remaining Entrance Exam Subjects (
                  {coverage.entranceMissingSubjects.length} of{' '}
                  {coverage.entranceTotalSubjects} missing)
                </h3>
              </div>
              <span className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                {coverage.entranceCoveredCount} covered
              </span>
            </div>

            {coverage.entranceMissingSubjects.length === 0 ? (
              <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                All Entrance Exam subjects have at least one link in Supabase!
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {coverage.entranceMissingSubjects.map((subj) => (
                  <button
                    key={`miss-ent-${subj}`}
                    type="button"
                    onClick={() =>
                      openAddModal({
                        content_type: 'entrance_json',
                        grade: 12,
                        subject: subj,
                        unit_number: 1,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-dashed border-amber-300 dark:border-amber-800 bg-white dark:bg-slate-900 hover:bg-amber-100 dark:hover:bg-amber-950/40 text-xs font-semibold text-amber-900 dark:text-amber-200 transition-colors cursor-pointer"
                  >
                    <span>{subj}</span>
                    <Plus className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Curriculum Map Tab */}
      {subTab === 'map' && (
        <div className="space-y-5">
          {/* Grade selector */}
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1">
              {[9, 10, 11, 12].map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setMapGrade(g)}
                  className={`px-3.5 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                    mapGrade === g
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Grade {g}
                </button>
              ))}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Click a missing unit to add its link, or a linked unit to edit it in Supabase.
            </p>
          </div>

          {/* Subject Unit Grids */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {OFFICIAL_CURRICULUM_SUBJECTS.filter(
              (subj) => (CURRICULUM_CATALOG[subj]?.[mapGrade]?.length || 0) > 0
            ).map((subj) => {
              const units = CURRICULUM_CATALOG[subj][mapGrade] || [];
              let linkedUnitsCount = 0;
              for (const u of units) {
                const key = `${mapGrade}|${subj.toLowerCase()}|${u.unitNumber}`;
                if ((practiceIndex.get(key)?.length || 0) > 0) linkedUnitsCount += 1;
              }
              const pct = units.length
                ? Math.round((linkedUnitsCount / units.length) * 100)
                : 0;

              return (
                <div
                  key={`${mapGrade}-${subj}`}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        {subj}
                      </h3>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {linkedUnitsCount} of {units.length} units linked
                      </p>
                    </div>
                    <span
                      className={`text-xs font-bold tabular-nums px-2 py-0.5 rounded-md ${
                        pct === 100
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                          : pct > 0
                            ? 'bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300'
                            : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                      }`}
                    >
                      {pct}%
                    </span>
                  </div>

                  <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 transition-all"
                      style={{width: `${pct}%`}}
                    />
                  </div>

                  <div className="grid grid-cols-4 sm:grid-cols-5 gap-1.5">
                    {units.map((u) => {
                      const key = `${mapGrade}|${subj.toLowerCase()}|${u.unitNumber}`;
                      const matches = practiceIndex.get(key) || [];
                      const isLinked = matches.length > 0;
                      return (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => {
                            if (isLinked) {
                              openEditModal(matches[0]);
                            } else {
                              openAddModal({
                                content_type: 'question_json',
                                grade: mapGrade,
                                subject: subj,
                                unit_number: u.unitNumber,
                                stream: DEFAULT_STREAM_FOR_SUBJECT(subj, mapGrade),
                              });
                            }
                          }}
                          title={
                            isLinked
                              ? `${u.enUnit} — ${matches.length} link(s). Click to edit.`
                              : `${u.enUnit} — Missing. Click to add link.`
                          }
                          className={`rounded-lg border px-2 py-2 text-center transition-colors cursor-pointer ${
                            isLinked
                              ? 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50'
                              : 'border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/50 text-slate-500 dark:text-slate-400 hover:border-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300'
                          }`}
                        >
                          <div className="text-xs font-bold leading-none">U{u.unitNumber}</div>
                          <div className="mt-1 text-[10px] leading-none opacity-80">
                            {isLinked ? (matches.length > 1 ? `${matches.length}×` : '✓') : '+'}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Entrance Exam Subjects Coverage */}
          <div className="rounded-xl border border-amber-200/80 dark:border-amber-900/50 bg-amber-50/40 dark:bg-amber-950/15 p-4 space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2">
                <Award className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Grade 12 Entrance Exam Links
                </h3>
              </div>
              <button
                type="button"
                onClick={() => openAddModal({content_type: 'entrance_json', grade: 12})}
                className="text-xs font-semibold text-amber-800 dark:text-amber-300 hover:underline cursor-pointer"
              >
                + Add Entrance Link
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
              {ENTRANCE_SUBJECTS.map((subj) => {
                const norm = normalizeSubjectName(subj).toLowerCase();
                const list = entranceBySubject.get(norm) || [];
                const hasAny = list.length > 0;
                return (
                  <button
                    key={`ent-${subj}`}
                    type="button"
                    onClick={() => {
                      if (hasAny) openEditModal(list[0]);
                      else {
                        openAddModal({
                          content_type: 'entrance_json',
                          grade: 12,
                          subject: subj,
                          unit_number: 1,
                        });
                      }
                    }}
                    className={`rounded-lg border p-2.5 text-left transition-colors cursor-pointer ${
                      hasAny
                        ? 'border-amber-300 dark:border-amber-800 bg-white dark:bg-slate-900 hover:bg-amber-50 dark:hover:bg-amber-950/30'
                        : 'border-dashed border-amber-200 dark:border-amber-900/50 bg-white/60 dark:bg-slate-900/50 hover:border-amber-400'
                    }`}
                  >
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {subj}
                    </div>
                    <div
                      className={`mt-0.5 text-[11px] ${
                        hasAny
                          ? 'text-amber-700 dark:text-amber-300 font-medium'
                          : 'text-slate-400'
                      }`}
                    >
                      {hasAny ? `${list.length} exam link(s)` : '+ Add link'}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Duplicates & Mobile App Compatibility Audit Tab */}
      {subTab === 'duplicates' && (
        <DuplicatesAuditPanel
          onDataChanged={() => loadLinks(true)}
          onSummaryChange={handleAuditSummaryChange}
        />
      )}

      {/* Add / Edit Supabase Link Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4 backdrop-blur-xs">
          <div className="w-full max-w-2xl max-h-[92vh] flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            {/* Modal Header */}
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {form.id
                    ? 'Edit Supabase Question Link'
                    : form.content_type === 'entrance_json'
                      ? 'Add Entrance Exam Link'
                      : 'Add Question JSON Link'}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Saves directly to Supabase <code className="font-mono">learning_contents</code> — instant update
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <form onSubmit={handleSaveForm} className="overflow-y-auto flex-1 px-5 py-4 space-y-4">
              {formError && (
                <div className="flex items-center gap-2 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Type Switcher */}
              <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => updateFormField('content_type', 'question_json')}
                  className={`flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
                    form.content_type === 'question_json'
                      ? 'bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-300 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                  }`}
                >
                  <BookOpen className="w-4 h-4" />
                  <span>Practice Questions</span>
                </button>
                <button
                  type="button"
                  onClick={() => updateFormField('content_type', 'entrance_json')}
                  className={`flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
                    form.content_type === 'entrance_json'
                      ? 'bg-white dark:bg-slate-800 text-amber-700 dark:text-amber-300 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                  }`}
                >
                  <Award className="w-4 h-4" />
                  <span>Entrance Exam</span>
                </button>
              </div>

              {/* Primary Field: JSON URL */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Question JSON Link (HTTPS) <span className="text-rose-500">*</span>
                  </label>
                  <button
                    type="button"
                    onClick={handlePasteUrlIntoForm}
                    className="text-[11px] font-medium text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                  >
                    Paste from clipboard
                  </button>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="url"
                    required
                    value={form.questions_url}
                    onChange={(e) => {
                      updateFormField('questions_url', e.target.value);
                      setFormCheckResult(null);
                      setFormCheckError(null);
                    }}
                    placeholder="https://huggingface.co/.../resolve/main/questions.json"
                    className="flex-1 h-10 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs sm:text-sm font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={handleCheckFormLink}
                    disabled={checkingFormLink || !form.questions_url.trim()}
                    className="inline-flex items-center justify-center gap-1.5 h-10 px-3.5 rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100 dark:hover:bg-sky-900/50 text-xs font-semibold text-sky-700 dark:text-sky-300 disabled:opacity-50 shrink-0 cursor-pointer"
                  >
                    {checkingFormLink ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>{checkingFormLink ? 'Checking...' : 'Check Link'}</span>
                  </button>
                </div>
                {isHfBlobUrl(form.questions_url) && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                    Hugging Face <code className="font-mono">/blob/</code> links are automatically converted to raw <code className="font-mono">/resolve/</code> links when saved.
                  </p>
                )}
                {formCheckError && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400">
                    {formCheckError}
                  </p>
                )}
                {formCheckResult && (
                  <div className="rounded-lg border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 space-y-2">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                        <CheckCircle2 className="w-4 h-4" />
                        Auto-detected — {formCheckResult.total.toLocaleString()} questions found
                      </span>
                      <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-300">
                        <span>MCQ: {formCheckResult.types.mcq}</span>
                        <span>·</span>
                        <span>T/F: {formCheckResult.types.trueFalse}</span>
                        <span>·</span>
                        <span>Blank: {formCheckResult.types.fillBlank}</span>
                      </div>
                    </div>
                    {autoFilledFields.length > 0 && (
                      <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                        <span className="text-[11px] font-medium text-emerald-900 dark:text-emerald-200">
                          Auto-filled:
                        </span>
                        {autoFilledFields.map((label, idx) => (
                          <span
                            key={`${label}-${idx}`}
                            className="inline-flex items-center px-2 py-0.5 rounded bg-white/90 dark:bg-emerald-900/50 border border-emerald-200 dark:border-emerald-700 text-[11px] font-semibold text-emerald-800 dark:text-emerald-200"
                          >
                            {label}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="text-[11px] text-slate-600 dark:text-slate-300 line-clamp-2">
                      Sample: {formCheckResult.sample[0]?.question_text}
                    </div>
                    <p className="text-[11px] font-medium text-emerald-800/90 dark:text-emerald-300/90 pt-1 border-t border-emerald-200/70 dark:border-emerald-800/50">
                      Review the auto-filled details below and click{' '}
                      <strong>
                        {form.unit_numbers.length > 1
                          ? `Save ${form.unit_numbers.length} Unit Links`
                          : 'Save to Supabase'}
                      </strong>{' '}
                      to confirm.
                    </p>
                  </div>
                )}
              </div>

              {/* Grade, Stream, Subject */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Grade
                  </label>
                  <select
                    value={form.grade}
                    onChange={(e) => updateFormField('grade', Number(e.target.value))}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                  >
                    <option value={9}>Grade 9</option>
                    <option value={10}>Grade 10</option>
                    <option value={11}>Grade 11</option>
                    <option value={12}>Grade 12</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Subject
                  </label>
                  <select
                    value={form.subject}
                    onChange={(e) => updateFormField('subject', e.target.value)}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                  >
                    {formSubjectOptions.map((subj) => (
                      <option key={subj} value={subj}>
                        {subj}
                      </option>
                    ))}
                    <option value="__custom__">Other / Custom…</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Stream
                  </label>
                  <select
                    value={form.stream}
                    onChange={(e) => updateFormField('stream', e.target.value)}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                  >
                    {STREAM_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {form.subject === '__custom__' && (
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Custom Subject Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={form.customSubject}
                    onChange={(e) => updateFormField('customSubject', e.target.value)}
                    placeholder="e.g. Aptitude / SAT"
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
              )}

              {/* Multiple Units Picker */}
              {(() => {
                const availableUnitNums =
                  form.content_type === 'question_json' && formUnits.length > 0
                    ? Array.from(
                        new Set([
                          ...formUnits.map((u) => u.unitNumber),
                          ...form.unit_numbers,
                        ])
                      ).sort((a, b) => a - b)
                    : Array.from(
                        new Set([
                          1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
                          ...form.unit_numbers,
                        ])
                      ).sort((a, b) => a - b);

                return (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <label className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                        {form.content_type === 'entrance_json'
                          ? 'Units / Sections (multiple allowed)'
                          : 'Curriculum Units (select one or multiple)'}
                      </label>
                      <div className="flex items-center gap-2 text-[11px]">
                        <button
                          type="button"
                          onClick={() =>
                            updateFormField(
                              'unit_numbers',
                              form.content_type === 'question_json' &&
                                formUnits.length > 0
                                ? formUnits.map((u) => u.unitNumber)
                                : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
                            )
                          }
                          className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                        >
                          Select All
                        </button>
                        <span className="text-slate-300 dark:text-slate-700">|</span>
                        <button
                          type="button"
                          onClick={() => updateFormField('unit_numbers', [])}
                          className="font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 hover:underline cursor-pointer"
                        >
                          Clear
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {availableUnitNums.map((uNum) => {
                        const selected = form.unit_numbers.includes(uNum);
                        const def = formUnits.find((u) => u.unitNumber === uNum);
                        return (
                          <button
                            key={uNum}
                            type="button"
                            onClick={() => toggleFormUnit(uNum)}
                            title={def ? def.enUnit : `Unit ${uNum}`}
                            className={`inline-flex items-center gap-1 min-w-[46px] justify-center px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                              selected
                                ? 'bg-emerald-600 border-emerald-600 text-white shadow-xs'
                                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-emerald-400'
                            }`}
                          >
                            {selected && <Check className="w-3 h-3 shrink-0" />}
                            <span>U{uNum}</span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Optional quick unit range / custom unit numbers */}
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={unitRangeInput}
                        onChange={(e) => setUnitRangeInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleApplyUnitRange();
                          }
                        }}
                        placeholder="Add custom/range: e.g. 1, 3, 5 or 1-8"
                        className="flex-1 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                      />
                      <button
                        type="button"
                        onClick={handleApplyUnitRange}
                        className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer shrink-0"
                      >
                        Add
                      </button>
                    </div>

                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      {form.unit_numbers.length === 0 ? (
                        <span className="text-rose-600 dark:text-rose-400 font-medium">
                          Select at least one unit.
                        </span>
                      ) : form.id ? (
                        form.unit_numbers.length === 1 ? (
                          <span>
                            Updates this link to{' '}
                            <strong>Unit {form.unit_numbers[0]}</strong>
                            {(() => {
                              const def = formUnits.find(
                                (u) => u.unitNumber === form.unit_numbers[0]
                              );
                              return def ? ` (${def.enUnit.replace(/^Unit \d+:\s*/i, '')})` : '';
                            })()}
                            .
                          </span>
                        ) : (
                          <span>
                            Updates this link as{' '}
                            <strong>Unit {form.unit_numbers[0]}</strong> and creates{' '}
                            <strong>{form.unit_numbers.length - 1}</strong> extra link(s) for{' '}
                            {form.unit_numbers
                              .slice(1)
                              .map((u) => `U${u}`)
                              .join(', ')}
                            .
                          </span>
                        )
                      ) : form.unit_numbers.length === 1 ? (
                        <span>
                          Selected: <strong>Unit {form.unit_numbers[0]}</strong>
                          {(() => {
                            const def = formUnits.find(
                              (u) => u.unitNumber === form.unit_numbers[0]
                            );
                            return def ? ` — ${def.enUnit.replace(/^Unit \d+:\s*/i, '')}` : '';
                          })()}
                        </span>
                      ) : (
                        <span>
                          Selected{' '}
                          <strong className="text-emerald-700 dark:text-emerald-400">
                            {form.unit_numbers.length} units
                          </strong>
                          : {form.unit_numbers.map((u) => `U${u}`).join(', ')} — saves{' '}
                          {form.unit_numbers.length} links in Supabase at once.
                        </span>
                      )}
                    </p>
                  </div>
                );
              })()}

              {/* Exam Year / Order & Part */}
              <div className="grid grid-cols-2 gap-3">
                {form.content_type === 'entrance_json' ? (
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Exam Year
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={form.examYear}
                      onChange={(e) => updateFormField('examYear', e.target.value)}
                      placeholder="e.g. 2016"
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                ) : (
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Order
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={form.order_index}
                      onChange={(e) =>
                        updateFormField(
                          'order_index',
                          Math.max(1, Number(e.target.value) || 1)
                        )
                      }
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                )}

                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Part #
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={form.part_number}
                    onChange={(e) =>
                      updateFormField(
                        'part_number',
                        Math.max(1, Number(e.target.value) || 1)
                      )
                    }
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {/* Title */}
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Title <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={form.title}
                  onChange={(e) => {
                    setTitleManuallyEdited(true);
                    updateFormField('title', e.target.value);
                  }}
                  placeholder="Grade 12 Physics Unit 1 Questions"
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              {/* Description / Count */}
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Description / Question Count (optional)
                </label>
                <input
                  type="text"
                  value={form.description}
                  onChange={(e) => updateFormField('description', e.target.value)}
                  placeholder="e.g. 100 questions (100 practice, 0 exam)"
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              {/* Active toggle */}
              <label className="flex items-center gap-2.5 select-none cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={form.is_active}
                  onChange={(e) => updateFormField('is_active', e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <span className="text-xs sm:text-sm text-slate-700 dark:text-slate-300">
                  Active — visible to students in the mobile app
                </span>
              </label>

              {/* Footer buttons inside form */}
              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="h-9 px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || form.unit_numbers.length === 0}
                  className="inline-flex items-center gap-1.5 h-9 px-5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-xs sm:text-sm font-semibold text-white disabled:opacity-60 cursor-pointer"
                >
                  {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>
                    {form.id
                      ? form.unit_numbers.length > 1
                        ? `Save & Add ${form.unit_numbers.length - 1} Extra`
                        : 'Save Changes'
                      : form.unit_numbers.length > 1
                        ? `Save ${form.unit_numbers.length} Unit Links`
                        : 'Save to Supabase'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Per-Row Link Verification Modal */}
      {checkModalItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg max-h-[88vh] flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
              <div className="min-w-0 pr-3">
                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                  Verify JSON Link
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {checkModalItem.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCheckModalItem(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {checkModalLoading ? (
                <div className="py-8 text-center">
                  <Loader2 className="w-6 h-6 animate-spin text-sky-600 mx-auto" />
                  <p className="mt-2 text-xs text-slate-500">Checking link and counting questions...</p>
                </div>
              ) : checkModalError ? (
                <div className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 p-3.5 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{checkModalError}</span>
                </div>
              ) : checkModalResult ? (
                <>
                  <div className="grid grid-cols-3 gap-2.5 text-center">
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
                      <div className="text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                        {checkModalResult.total.toLocaleString()}
                      </div>
                      <div className="text-[10px] uppercase tracking-wider text-slate-500">
                        Total
                      </div>
                    </div>
                    <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/60 dark:bg-emerald-950/20 p-2.5">
                      <div className="text-lg font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
                        {checkModalResult.practice.toLocaleString()}
                      </div>
                      <div className="text-[10px] uppercase tracking-wider text-emerald-700/80 dark:text-emerald-400">
                        Practice
                      </div>
                    </div>
                    <div className="rounded-lg border border-amber-200 dark:border-amber-900/50 bg-amber-50/60 dark:bg-amber-950/20 p-2.5">
                      <div className="text-lg font-bold text-amber-700 dark:text-amber-300 tabular-nums">
                        {checkModalResult.exam.toLocaleString()}
                      </div>
                      <div className="text-[10px] uppercase tracking-wider text-amber-700/80 dark:text-amber-400">
                        Exam
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap text-xs">
                    <span className="px-2 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                      MCQ: <strong>{checkModalResult.types.mcq}</strong>
                    </span>
                    <span className="px-2 py-1 rounded-md bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300">
                      True/False: <strong>{checkModalResult.types.trueFalse}</strong>
                    </span>
                    <span className="px-2 py-1 rounded-md bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300">
                      Blank Space: <strong>{checkModalResult.types.fillBlank}</strong>
                    </span>
                  </div>

                  <div className="space-y-2">
                    <h4 className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                      Sample Questions
                    </h4>
                    {checkModalResult.sample.map((q, idx) => (
                      <div
                        key={idx}
                        className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-2.5 text-xs space-y-1"
                      >
                        <div className="font-medium text-slate-800 dark:text-slate-200">
                          {idx + 1}. {q.question_text}
                        </div>
                        <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                          Answer: {q.correct_answer}
                          {q.question_type !== 'multiple_choice'
                            ? ` (${q.question_type.replace('_', ' ')})`
                            : ''}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              ) : null}
            </div>

            <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50">
              <a
                href={getLinkUrl(checkModalItem)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open Raw JSON
              </a>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCheckModalItem(null)}
                  className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  Close
                </button>
                {checkModalResult && (
                  <button
                    type="button"
                    onClick={handleSaveCheckedCount}
                    disabled={savingCount}
                    className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-xs font-semibold text-white cursor-pointer"
                  >
                    {savingCount && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Save Count to Supabase
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Multiple JSON Links — Auto-Detect & Confirm Modal */}
      {batchModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-2.5 sm:p-4 backdrop-blur-xs">
          <div className="w-full max-w-4xl max-h-[93vh] flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            {/* Header */}
            <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
              <div className="min-w-0 pr-3">
                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Layers className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                  <span>Multiple JSON Links (Auto-Detect)</span>
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Paste multiple links, auto-detect Grade, Subject &amp; Unit, review, and confirm once
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBatchModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body */}
            <div className="overflow-y-auto flex-1 px-4 sm:px-5 py-4 space-y-4">
              {batchError && (
                <div className="flex items-center gap-2 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span className="flex-1">{batchError}</span>
                </div>
              )}

              {/* Step 1: Paste URLs */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <label className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    1. Paste Comma-Separated JSON Links (max 40)
                  </label>
                  <div className="flex items-center gap-2 flex-wrap">
                    <select
                      value={batchHintType}
                      onChange={(e) => setBatchHintType(e.target.value as 'auto' | LinkType)}
                      aria-label="Default type detection mode"
                      className="h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] text-slate-700 dark:text-slate-200"
                    >
                      <option value="auto">Auto-detect type</option>
                      <option value="question_json">Force Practice</option>
                      <option value="entrance_json">Force Entrance Exam</option>
                    </select>
                    <button
                      type="button"
                      onClick={handlePasteBatchUrls}
                      className="h-7 px-2 rounded-md border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 text-[11px] font-semibold text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/50 cursor-pointer"
                    >
                      Paste
                    </button>
                    {parsedBatchUrls.length > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={handleFormatBatchAsComma}
                          title="Format all links as clean comma-separated text"
                          className="h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          Format (,)
                        </button>
                        <button
                          type="button"
                          onClick={handleCopyBatchUrls}
                          className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          {batchCopied ? (
                            <Check className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>{batchCopied ? 'Copied' : 'Copy'}</span>
                        </button>
                      </>
                    )}
                    {batchUrlsText.trim() && (
                      <button
                        type="button"
                        onClick={() => {
                          setBatchUrlsText('');
                          setBatchError(null);
                        }}
                        className="h-7 px-2 rounded-md text-[11px] font-medium text-slate-500 hover:text-rose-600 cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                <textarea
                  rows={4}
                  value={batchUrlsText}
                  onChange={(e) => setBatchUrlsText(e.target.value)}
                  placeholder={`https://huggingface.co/.../g12_physics_u1.json, https://huggingface.co/.../g12_physics_u2.json, https://huggingface.co/.../g12_chemistry_2016_entrance.json`}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                />

                {parsedBatchUrls.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto pt-0.5">
                    {parsedBatchUrls.slice(0, 40).map((url, idx) => (
                      <span
                        key={`${url}-${idx}`}
                        title={url}
                        className="inline-flex items-center gap-1 max-w-[260px] pl-2 pr-1 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[10px] font-mono text-slate-700 dark:text-slate-300"
                      >
                        <span className="truncate">
                          {idx + 1}. {formatShortUrl(url)}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveParsedBatchUrl(url)}
                          aria-label={`Remove link ${idx + 1}`}
                          className="p-0.5 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                        >
                          <X className="w-2.5 h-2.5" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    <strong className="text-slate-700 dark:text-slate-200">
                      {parsedBatchUrls.length}
                    </strong>{' '}
                    unique link(s) detected
                    {parsedBatchUrls.length > 40 ? ' (first 40 will be checked)' : ''}
                    {' · '}comma-separated supported
                  </span>
                  <button
                    type="button"
                    onClick={handleBatchCheckUrls}
                    disabled={batchChecking || parsedBatchUrls.length === 0}
                    className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-lg bg-sky-600 hover:bg-sky-700 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
                  >
                    {batchChecking ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Sparkles className="w-4 h-4" />
                    )}
                    <span>
                      {batchChecking
                        ? 'Checking & Detecting...'
                        : `Check & Auto-Detect All${
                            parsedBatchUrls.length > 0
                              ? ` (${Math.min(parsedBatchUrls.length, 40)})`
                              : ''
                          }`}
                    </span>
                  </button>
                </div>
              </div>

              {/* Step 2: Review & Confirm */}
              {batchRows.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200">
                      2. Confirm Detected Details ({batchSummary.validCount} ready
                      {batchSummary.failedCount > 0
                        ? ` · ${batchSummary.failedCount} failed`
                        : ''}
                      )
                    </h4>
                    <button
                      type="button"
                      onClick={() => setBatchRows([])}
                      className="text-[11px] font-medium text-slate-500 hover:text-rose-600 cursor-pointer"
                    >
                      Clear preview
                    </button>
                  </div>

                  <div className="space-y-2.5">
                    {batchRows.map((row) => {
                      const parsedUnits = parseUnitsText(row.unitsText);
                      const rowSubjects =
                        row.content_type === 'entrance_json'
                          ? [...ENTRANCE_SUBJECTS]
                          : Array.from(
                              new Set([
                                ...OFFICIAL_CURRICULUM_SUBJECTS,
                                'Aptitude / SAT',
                                'Amharic',
                                row.subject,
                              ])
                            );

                      return (
                        <div
                          key={row.id}
                          className={`rounded-xl border p-3 space-y-2.5 ${
                            !row.ok
                              ? 'border-rose-200 dark:border-rose-900/60 bg-rose-50/50 dark:bg-rose-950/20'
                              : row.selected
                                ? 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/35 dark:bg-emerald-950/15'
                                : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/30 opacity-75'
                          }`}
                        >
                          {/* Row header */}
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-start gap-2 min-w-0 flex-1">
                              {row.ok && (
                                <input
                                  type="checkbox"
                                  checked={row.selected}
                                  onChange={(e) =>
                                    updateBatchRow(row.id, {selected: e.target.checked})
                                  }
                                  className="mt-0.5 w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 shrink-0"
                                />
                              )}
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {row.ok ? (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-[10px] font-bold">
                                      <CheckCircle2 className="w-3 h-3" />
                                      Ready · {row.total} Qs
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 text-[10px] font-bold">
                                      <AlertTriangle className="w-3 h-3" />
                                      Failed
                                    </span>
                                  )}
                                  {row.ok && (
                                    <span className="text-[10px] text-slate-500 dark:text-slate-400">
                                      MCQ {row.types.mcq} · T/F {row.types.trueFalse} · Blank{' '}
                                      {row.types.fillBlank}
                                    </span>
                                  )}
                                </div>
                                <div
                                  className="mt-0.5 text-[11px] font-mono text-slate-600 dark:text-slate-400 truncate"
                                  title={row.resolvedUrl}
                                >
                                  {formatShortUrl(row.resolvedUrl)}
                                </div>
                                {!row.ok && row.error && (
                                  <p className="mt-1 text-[11px] text-rose-700 dark:text-rose-300">
                                    {row.error}
                                  </p>
                                )}
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => removeBatchRow(row.id)}
                              title="Remove link"
                              className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 shrink-0 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>

                          {/* Editable fields for valid rows */}
                          {row.ok && (
                            <div className="grid grid-cols-2 sm:grid-cols-12 gap-2">
                              <select
                                value={row.content_type}
                                onChange={(e) =>
                                  updateBatchRow(row.id, {
                                    content_type: e.target.value as LinkType,
                                  })
                                }
                                aria-label="Link type"
                                className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-200 sm:col-span-2"
                              >
                                <option value="question_json">Practice</option>
                                <option value="entrance_json">Entrance</option>
                              </select>

                              <select
                                value={row.grade}
                                onChange={(e) =>
                                  updateBatchRow(row.id, {grade: Number(e.target.value)})
                                }
                                aria-label="Grade"
                                className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-200 sm:col-span-2"
                              >
                                <option value={9}>Grade 9</option>
                                <option value={10}>Grade 10</option>
                                <option value={11}>Grade 11</option>
                                <option value={12}>Grade 12</option>
                              </select>

                              <select
                                value={row.subject}
                                onChange={(e) =>
                                  updateBatchRow(row.id, {subject: e.target.value})
                                }
                                aria-label="Subject"
                                className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-200 col-span-2 sm:col-span-3"
                              >
                                {rowSubjects.map((s) => (
                                  <option key={s} value={s}>
                                    {s}
                                  </option>
                                ))}
                              </select>

                              <input
                                type="text"
                                value={row.unitsText}
                                onChange={(e) =>
                                  updateBatchRow(row.id, {unitsText: e.target.value})
                                }
                                placeholder="Units: 1 or 1-3"
                                title="Enter unit numbers like 1, 2, 3 or 1-4"
                                className={`h-8 px-2 rounded-lg border bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-200 sm:col-span-2 ${
                                  parsedUnits.length === 0
                                    ? 'border-rose-400'
                                    : 'border-slate-200 dark:border-slate-700'
                                }`}
                              />

                              <input
                                type="text"
                                value={row.title}
                                onChange={(e) =>
                                  updateBatchRow(row.id, {title: e.target.value})
                                }
                                placeholder="Title"
                                className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-200 col-span-2 sm:col-span-3"
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between flex-wrap gap-2 px-4 sm:px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 shrink-0">
              <div className="text-xs text-slate-600 dark:text-slate-400">
                {batchSummary.selectedLinks > 0 ? (
                  <span>
                    <strong className="text-emerald-700 dark:text-emerald-400">
                      {batchSummary.selectedLinks} link(s)
                    </strong>{' '}
                    → {batchSummary.totalRowsToSave} unit row(s) ·{' '}
                    {batchSummary.totalQuestions.toLocaleString()} Qs
                  </span>
                ) : (
                  <span>Paste links and click Check &amp; Auto-Detect All</span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setBatchModalOpen(false)}
                  className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleBatchConfirmSave}
                  disabled={batchSaving || batchSummary.selectedLinks === 0}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-xs sm:text-sm font-semibold text-white disabled:opacity-50 cursor-pointer"
                >
                  {batchSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>
                    {batchSummary.selectedLinks > 0
                      ? `Confirm & Save ${batchSummary.totalRowsToSave} Link(s)`
                      : 'Confirm & Save'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Delete Confirmation Modal */}
      {bulkDeleteConfirmOpen && selectedIds.size > 0 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-rose-200 dark:border-rose-900/70 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2 text-rose-700 dark:text-rose-400">
                <Trash2 className="w-4 h-4 shrink-0" />
                <h3 className="text-sm sm:text-base font-bold">
                  Delete {selectedIds.size} Selected Link(s)?
                </h3>
              </div>
              <button
                type="button"
                onClick={() => !bulkDeleting && setBulkDeleteConfirmOpen(false)}
                disabled={bulkDeleting}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer disabled:opacity-50"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="px-5 py-4 space-y-3">
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                This will permanently remove{' '}
                <strong className="text-slate-900 dark:text-slate-100">
                  {selectedIds.size}
                </strong>{' '}
                question link record(s) from Supabase. This action cannot be undone.
              </p>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/50 p-3 max-h-48 overflow-y-auto space-y-1.5">
                {selectedItemsList.slice(0, 8).map((it) => (
                  <div
                    key={it.id}
                    className="flex items-center justify-between gap-2 text-xs text-slate-700 dark:text-slate-300"
                  >
                    <span className="truncate font-medium">{it.title}</span>
                    <span className="shrink-0 text-[10px] text-slate-500">
                      G{it.grade} · U{it.unit_number}
                    </span>
                  </div>
                ))}
                {selectedItemsList.length > 8 && (
                  <div className="pt-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 border-t border-slate-200/70 dark:border-slate-800">
                    + {selectedItemsList.length - 8} more link(s)
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50">
              <button
                type="button"
                onClick={() => setBulkDeleteConfirmOpen(false)}
                disabled={bulkDeleting}
                className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-300 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleBulkDelete}
                disabled={bulkDeleting}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-rose-600 hover:bg-rose-700 text-xs sm:text-sm font-semibold text-white cursor-pointer disabled:opacity-60"
              >
                {bulkDeleting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Trash2 className="w-4 h-4" />
                )}
                <span>
                  {bulkDeleting
                    ? 'Deleting...'
                    : `Confirm Delete (${selectedIds.size})`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Entrance Exam Sample JSON & Hugging Face Folder Structure Modal */}
      {entranceSampleModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-3 sm:p-4 backdrop-blur-xs">
          <div className="w-full max-w-5xl max-h-[92vh] flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            {/* Header */}
            <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                  <FolderTree className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                    Entrance Exam Samples · HF Folder Structure
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Grade 12 · {ENTRANCE_SUBJECT_SAMPLE_PACKS.length} subjects × 2 sample questions ({ENTRANCE_SUBJECT_SAMPLE_PACKS.length * 2} total)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEntranceSampleModalOpen(false)}
                aria-label="Close entrance samples modal"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body */}
            <div className="overflow-y-auto flex-1 p-4 sm:p-5 space-y-4">
              {/* HF Folder Structure Card */}
              <div className="rounded-xl border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/50 dark:bg-amber-950/20 overflow-hidden">
                <div className="flex items-center justify-between gap-2 px-3.5 py-2 border-b border-amber-200/70 dark:border-amber-900/50">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-900 dark:text-amber-200">
                    <FolderTree className="w-3.5 h-3.5" />
                    Hugging Face Folder Structure
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      copySampleText(
                        ENTRANCE_HF_FOLDER_TREE,
                        'tree',
                        'HF folder structure'
                      )
                    }
                    className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-amber-300 dark:border-amber-800 bg-white dark:bg-slate-900 hover:bg-amber-100/60 dark:hover:bg-amber-950/50 text-[11px] font-medium text-amber-900 dark:text-amber-200 cursor-pointer"
                  >
                    {copiedSampleKey === 'tree' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy Tree</span>
                      </>
                    )}
                  </button>
                </div>
                <pre className="px-3.5 py-2.5 text-[11px] leading-relaxed font-mono text-slate-800 dark:text-slate-200 overflow-x-auto">
                  {ENTRANCE_HF_FOLDER_TREE}
                </pre>
              </div>

              {/* Split: Subject List + JSON Preview */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                {/* Left: Subjects */}
                <div className="lg:col-span-5 space-y-3">
                  <button
                    type="button"
                    onClick={() => setSelectedSamplePack(null)}
                    className={`w-full text-left rounded-xl border px-3 py-2.5 transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                      selectedSamplePack === null
                        ? 'border-amber-500 bg-amber-50/80 dark:bg-amber-950/35 text-amber-950 dark:text-amber-100'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 hover:bg-slate-100/80 dark:hover:bg-slate-800/60 text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold flex items-center gap-1.5">
                        <Layers className="w-3.5 h-3.5 text-amber-600" />
                        <span>All 12 Subjects Combined</span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
                        entrance_all_subjects_sample.json
                      </div>
                    </div>
                    <span className="shrink-0 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-200">
                      24 Qs
                    </span>
                  </button>

                  {/* Natural Science Group */}
                  <div className="space-y-1.5">
                    <div className="px-1 text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                      Natural Science ({naturalSamplePacks.length}) · entrance/natural/
                    </div>
                    <div className="space-y-1">
                      {naturalSamplePacks.map((pack) => {
                        const isSelected = selectedSamplePack?.slug === pack.slug;
                        return (
                          <div
                            key={pack.slug}
                            className={`rounded-lg border px-2.5 py-2 flex items-center justify-between gap-2 transition-colors ${
                              isSelected
                                ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30'
                                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => setSelectedSamplePack(pack)}
                              className="min-w-0 flex-1 text-left cursor-pointer"
                            >
                              <div className="flex items-center gap-1.5">
                                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                                  {pack.subject}
                                </span>
                                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 shrink-0">
                                  2 Qs
                                </span>
                              </div>
                              <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                                {pack.hfPath}
                              </div>
                            </button>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                title={`Copy ${pack.subject} JSON`}
                                onClick={() =>
                                  copySampleText(
                                    buildEntranceSubjectSampleJson(pack),
                                    pack.slug,
                                    `${pack.subject} JSON`
                                  )
                                }
                                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                {copiedSampleKey === pack.slug ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                title={`Download ${pack.fileName}`}
                                onClick={() => {
                                  triggerJsonDownload(
                                    buildEntranceSubjectSampleJson(pack),
                                    pack.fileName
                                  );
                                  showNotice(`Downloaded ${pack.fileName}.`);
                                }}
                                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Social Science Group */}
                  <div className="space-y-1.5">
                    <div className="px-1 text-[11px] font-bold uppercase tracking-wider text-sky-700 dark:text-sky-400">
                      Social Science ({socialSamplePacks.length}) · entrance/social/
                    </div>
                    <div className="space-y-1">
                      {socialSamplePacks.map((pack) => {
                        const isSelected = selectedSamplePack?.slug === pack.slug;
                        return (
                          <div
                            key={pack.slug}
                            className={`rounded-lg border px-2.5 py-2 flex items-center justify-between gap-2 transition-colors ${
                              isSelected
                                ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/30'
                                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => setSelectedSamplePack(pack)}
                              className="min-w-0 flex-1 text-left cursor-pointer"
                            >
                              <div className="flex items-center gap-1.5">
                                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                                  {pack.subject}
                                </span>
                                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-900/40 text-sky-700 dark:text-sky-300 shrink-0">
                                  2 Qs
                                </span>
                              </div>
                              <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                                {pack.hfPath}
                              </div>
                            </button>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                title={`Copy ${pack.subject} JSON`}
                                onClick={() =>
                                  copySampleText(
                                    buildEntranceSubjectSampleJson(pack),
                                    pack.slug,
                                    `${pack.subject} JSON`
                                  )
                                }
                                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                {copiedSampleKey === pack.slug ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                title={`Download ${pack.fileName}`}
                                onClick={() => {
                                  triggerJsonDownload(
                                    buildEntranceSubjectSampleJson(pack),
                                    pack.fileName
                                  );
                                  showNotice(`Downloaded ${pack.fileName}.`);
                                }}
                                className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Right: Live JSON Preview */}
                <div className="lg:col-span-7 flex flex-col rounded-xl border border-slate-800 bg-slate-950 overflow-hidden lg:sticky lg:top-0">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 border-b border-slate-800 bg-slate-900">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-100 truncate">
                        {selectedSamplePack
                          ? `${selectedSamplePack.subject} · ${selectedSamplePack.stream}`
                          : 'All 12 Subjects Combined'}
                      </div>
                      <div className="text-[10px] font-mono text-slate-400 truncate">
                        {selectedSamplePack ? selectedSamplePack.hfPath : activeSampleFileName}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          copySampleText(
                            activeSampleJsonText,
                            `preview_${activeSampleCopyKey}`,
                            activeSampleFileName
                          )
                        }
                        className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 text-[11px] font-medium text-slate-100 cursor-pointer"
                      >
                        {copiedSampleKey === `preview_${activeSampleCopyKey}` ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Copy JSON</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          triggerJsonDownload(activeSampleJsonText, activeSampleFileName);
                          showNotice(`Downloaded ${activeSampleFileName}.`);
                        }}
                        className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-amber-600 hover:bg-amber-500 text-[11px] font-semibold text-white cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download</span>
                      </button>
                    </div>
                  </div>
                  <pre className="p-3.5 text-[11px] leading-relaxed font-mono text-slate-100 overflow-auto max-h-[52vh] lg:max-h-[60vh]">
                    {activeSampleJsonText}
                  </pre>
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 shrink-0">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Uses top-level <code className="font-mono font-semibold text-slate-700 dark:text-slate-300">&quot;questions&quot;</code> array for full mobile app compatibility.
              </p>
              <div className="flex items-center justify-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const text = buildAllEntranceSubjectsSampleJson();
                    triggerJsonDownload(text, 'entrance_all_subjects_sample.json');
                    showNotice('Downloaded entrance_all_subjects_sample.json.');
                  }}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-xs sm:text-sm font-semibold text-white cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>Download All (24 Qs)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEntranceSampleModalOpen(false)}
                  className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
