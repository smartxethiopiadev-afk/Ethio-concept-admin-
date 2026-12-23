import React, {useMemo, useState} from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Edit3,
  Eye,
  FileJson,
  FileText,
  Film,
  Plus,
  Search,
  Sparkles,
  Unlink,
} from 'lucide-react';
import {
  OFFICIAL_CURRICULUM_SUBJECTS,
  formatStreamLabel,
  getCurriculumUnitDef,
  getCurriculumUnits,
  getSubjectsForGrade,
  getUnitNumbersFor,
  normalizeSubjectName,
} from '../lib/curriculum';
import type {
  AdminTab,
  HuggingFaceFileStat,
  HuggingFaceOverview,
  LearningContent,
} from '../types/admin';
import {BottomSheetModal} from './BottomSheetModal';

export interface CoverageUnit {
  key: string;
  grade: number;
  subject: string;
  unit_number: number;
  unitTitle: string;
  unitDesc: string;
  dbQuestions: LearningContent[];
  dbShortNotes: LearningContent[];
  dbVideos: LearningContent[];
  hfUnlinkedQuestions: HuggingFaceFileStat[];
  hfUnlinkedNotes: HuggingFaceFileStat[];
  hfQuestionTotal: number;
  hasDbQuestions: boolean;
  hasDbNotes: boolean;
  hasAnyQuestions: boolean;
  hasAnyNotes: boolean;
  hasVideos: boolean;
  status: 'both' | 'questions_only' | 'notes_only' | 'missing';
}

interface SubjectGroup {
  key: string;
  grade: number;
  subject: string;
  units: CoverageUnit[];
  qUnitCount: number;
  nUnitCount: number;
  bothUnitCount: number;
  totalQuestions: number;
  totalNotes: number;
}

interface GradeGroup {
  grade: number;
  subjects: SubjectGroup[];
  unitCount: number;
  qUnitCount: number;
  nUnitCount: number;
  bothUnitCount: number;
  totalQuestions: number;
  totalNotes: number;
}

type CoverageStatusFilter =
  | 'all'
  | 'both'
  | 'questions_only'
  | 'notes_only'
  | 'incomplete';

interface CurriculumCoveragePanelProps {
  items: LearningContent[];
  hfOverview: HuggingFaceOverview | null;
  loading: boolean;
  onOpenCreate: (preset: {
    grade: number;
    subject: string;
    unit_number: number;
    content_type: 'short_note' | 'question_json' | 'video';
    title: string;
  }) => void;
  onOpenEdit: (item: LearningContent) => void;
  onOpenNotePreview: (item: LearningContent) => void;
  onOpenHfNotePreview: (file: HuggingFaceFileStat) => void;
  onOpenCreateFromHfFile: (file: HuggingFaceFileStat) => void;
  onNavigate: (tab: AdminTab) => void;
}

const isVideoType = (ct: string) =>
  ct === 'video' || ct === 'motivation' || ct === 'how_to_start';

const isQuestionType = (ct: string) =>
  ct === 'question_json' || ct === 'entrance_json';

function makeUnitKey(grade: number, subject: string, unitNumber: number): string {
  return `${grade}|${subject.trim().toLowerCase()}|${unitNumber}`;
}

export const CurriculumCoveragePanel: React.FC<CurriculumCoveragePanelProps> = ({
  items,
  hfOverview,
  loading,
  onOpenCreate,
  onOpenEdit,
  onOpenNotePreview,
  onOpenHfNotePreview,
  onOpenCreateFromHfFile,
  onNavigate,
}) => {
  const [gradeFilter, setGradeFilter] = useState<'all' | '9' | '10' | '11' | '12'>('all');
  const [subjectFilter, setSubjectFilter] = useState('all');
  const [unitFilter, setUnitFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<CoverageStatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedUnitKey, setSelectedUnitKey] = useState<string | null>(null);

  const hfUnitQuestionMap = useMemo(() => {
    const map = new Map<string, number>();
    if (!hfOverview?.unitBreakdown) return map;
    for (const u of hfOverview.unitBreakdown) {
      const cleanSubject = normalizeSubjectName(u.subject) || u.subject;
      if (!cleanSubject) continue;
      const key = makeUnitKey(u.grade, cleanSubject, u.unit_number);
      map.set(key, (map.get(key) || 0) + (u.totalQuestions || 0));
    }
    return map;
  }, [hfOverview]);

  const allUnits = useMemo<CoverageUnit[]>(() => {
    const map = new Map<string, CoverageUnit>();

    const getOrCreate = (grade: number, rawSubject: string, unitNumber: number) => {
      const subject = normalizeSubjectName(rawSubject) || rawSubject.trim();
      if (!subject || !grade) return null;
      const safeUnit = Math.max(1, Number(unitNumber) || 1);
      const key = makeUnitKey(grade, subject, safeUnit);
      let entry = map.get(key);
      if (!entry) {
        const def = getCurriculumUnitDef(subject, grade, safeUnit);
        entry = {
          key,
          grade,
          subject,
          unit_number: safeUnit,
          unitTitle: def?.enUnit || `Unit ${safeUnit}`,
          unitDesc: def?.enDesc || '',
          dbQuestions: [],
          dbShortNotes: [],
          dbVideos: [],
          hfUnlinkedQuestions: [],
          hfUnlinkedNotes: [],
          hfQuestionTotal: hfUnitQuestionMap.get(key) || 0,
          hasDbQuestions: false,
          hasDbNotes: false,
          hasAnyQuestions: false,
          hasAnyNotes: false,
          hasVideos: false,
          status: 'missing',
        };
        map.set(key, entry);
      }
      return entry;
    };

    // Seed all official (grade, subject) pairs from curriculum_units.dart (312 units total)
    const gradeSubjectPairs = new Map<string, {grade: number; subject: string}>();
    const recordPair = (grade: number, rawSubject: string) => {
      const subject = normalizeSubjectName(rawSubject) || rawSubject.trim();
      if (!subject || !grade) return;
      const pKey = `${grade}|${subject.toLowerCase()}`;
      if (!gradeSubjectPairs.has(pKey)) {
        gradeSubjectPairs.set(pKey, {grade, subject});
      }
    };

    for (const g of [9, 10, 11, 12]) {
      for (const subj of getSubjectsForGrade(g)) {
        recordPair(g, subj);
      }
    }

    for (const item of items) {
      recordPair(item.grade, item.subject);
      const unitNum = item.unit_number ?? item.unit ?? 1;
      const entry = getOrCreate(item.grade, item.subject, unitNum);
      if (!entry) continue;
      if (item.content_type === 'short_note') entry.dbShortNotes.push(item);
      else if (isQuestionType(item.content_type)) entry.dbQuestions.push(item);
      else if (isVideoType(item.content_type)) entry.dbVideos.push(item);
    }

    if (hfOverview?.files) {
      for (const f of hfOverview.files) {
        if (f.inDatabase || !f.grade || !f.subject) continue;
        recordPair(f.grade, f.subject);
        const unitNum = f.unit_number || 1;
        const entry = getOrCreate(f.grade, f.subject, unitNum);
        if (!entry) continue;
        if (f.fileKind === 'question_json' || f.fileKind === 'entrance_json') {
          entry.hfUnlinkedQuestions.push(f);
        } else if (f.fileKind === 'short_note') {
          entry.hfUnlinkedNotes.push(f);
        }
      }
    }

    // Create exact unit tiles per (grade, subject) matching mobile app curriculum_units.dart
    for (const pair of gradeSubjectPairs.values()) {
      const officialUnits = getCurriculumUnits(pair.subject, pair.grade);
      for (const unitDef of officialUnits) {
        getOrCreate(pair.grade, pair.subject, unitDef.unitNumber);
      }
    }

    for (const entry of map.values()) {
      entry.hasDbQuestions = entry.dbQuestions.length > 0;
      entry.hasDbNotes = entry.dbShortNotes.length > 0;
      entry.hasAnyQuestions =
        entry.hasDbQuestions || entry.hfUnlinkedQuestions.length > 0;
      entry.hasAnyNotes = entry.hasDbNotes || entry.hfUnlinkedNotes.length > 0;
      entry.hasVideos = entry.dbVideos.length > 0;

      if (entry.hfQuestionTotal === 0) {
        let sum = 0;
        for (const qItem of entry.dbQuestions) {
          sum += qItem.parsed_questions?.total || 0;
        }
        for (const hfQ of entry.hfUnlinkedQuestions) {
          sum += hfQ.total || 0;
        }
        entry.hfQuestionTotal = sum;
      }

      if (entry.hasDbQuestions && entry.hasDbNotes) {
        entry.status = 'both';
      } else if (entry.hasDbQuestions) {
        entry.status = 'questions_only';
      } else if (entry.hasDbNotes) {
        entry.status = 'notes_only';
      } else {
        entry.status = 'missing';
      }
    }

    return Array.from(map.values()).sort(
      (a, b) =>
        a.grade - b.grade ||
        a.subject.localeCompare(b.subject) ||
        a.unit_number - b.unit_number
    );
  }, [items, hfOverview, hfUnitQuestionMap]);

  const summary = useMemo(() => {
    let totalUnits = 0;
    let qUnits = 0;
    let nUnits = 0;
    let bothUnits = 0;
    let qOnlyUnits = 0;
    let nOnlyUnits = 0;
    let unlinkedOnlyUnits = 0;
    let totalQuestions = 0;
    let totalNotes = 0;

    for (const u of allUnits) {
      totalUnits += 1;
      if (u.hasDbQuestions) qUnits += 1;
      if (u.hasDbNotes) nUnits += 1;
      if (u.status === 'both') bothUnits += 1;
      else if (u.status === 'questions_only') qOnlyUnits += 1;
      else if (u.status === 'notes_only') nOnlyUnits += 1;
      else if (u.hfUnlinkedQuestions.length > 0 || u.hfUnlinkedNotes.length > 0) {
        unlinkedOnlyUnits += 1;
      }
      totalQuestions += u.hfQuestionTotal;
      totalNotes += u.dbShortNotes.length;
    }

    return {
      totalUnits,
      qUnits,
      nUnits,
      bothUnits,
      qOnlyUnits,
      nOnlyUnits,
      incompleteUnits: totalUnits - bothUnits,
      unlinkedOnlyUnits,
      totalQuestions,
      totalNotes,
    };
  }, [allUnits]);

  const availableSubjects = useMemo(() => {
    const gNum = gradeFilter === 'all' ? 'all' : Number(gradeFilter);
    const set = new Set<string>(
      gNum === 'all' ? OFFICIAL_CURRICULUM_SUBJECTS : getSubjectsForGrade(gNum)
    );
    for (const u of allUnits) {
      if (gradeFilter !== 'all' && String(u.grade) !== gradeFilter) continue;
      set.add(u.subject);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allUnits, gradeFilter]);

  const availableUnits = useMemo(() => {
    const gNum = gradeFilter === 'all' ? 'all' : Number(gradeFilter);
    const set = new Set<number>(getUnitNumbersFor(subjectFilter, gNum));
    for (const u of allUnits) {
      if (gradeFilter !== 'all' && String(u.grade) !== gradeFilter) continue;
      if (
        subjectFilter !== 'all' &&
        u.subject.toLowerCase() !== subjectFilter.toLowerCase()
      ) {
        continue;
      }
      set.add(u.unit_number);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [allUnits, gradeFilter, subjectFilter]);

  const filteredUnits = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allUnits.filter((u) => {
      if (gradeFilter !== 'all' && String(u.grade) !== gradeFilter) return false;
      if (subjectFilter !== 'all' && u.subject.toLowerCase() !== subjectFilter.toLowerCase()) {
        return false;
      }
      if (unitFilter !== 'all' && String(u.unit_number) !== unitFilter) return false;

      if (statusFilter === 'both' && u.status !== 'both') return false;
      if (statusFilter === 'questions_only' && u.status !== 'questions_only') return false;
      if (statusFilter === 'notes_only' && u.status !== 'notes_only') return false;
      if (statusFilter === 'incomplete' && u.status === 'both') return false;

      if (!q) return true;
      const titles = [
        u.unitTitle,
        u.unitDesc,
        ...u.dbQuestions.map((x) => x.title),
        ...u.dbShortNotes.map((x) => x.title),
        ...u.hfUnlinkedQuestions.map((x) => x.path),
        ...u.hfUnlinkedNotes.map((x) => x.path),
      ].join(' ');
      return `grade ${u.grade} g${u.grade} ${u.subject} unit ${u.unit_number} u${u.unit_number} ${titles}`
        .toLowerCase()
        .includes(q);
    });
  }, [allUnits, gradeFilter, subjectFilter, unitFilter, statusFilter, searchQuery]);

  const gradeGroups = useMemo<GradeGroup[]>(() => {
    const gMap = new Map<number, Map<string, SubjectGroup>>();

    for (const u of filteredUnits) {
      let sMap = gMap.get(u.grade);
      if (!sMap) {
        sMap = new Map<string, SubjectGroup>();
        gMap.set(u.grade, sMap);
      }
      const sKey = `${u.grade}|${u.subject.toLowerCase()}`;
      let sGroup = sMap.get(sKey);
      if (!sGroup) {
        sGroup = {
          key: sKey,
          grade: u.grade,
          subject: u.subject,
          units: [],
          qUnitCount: 0,
          nUnitCount: 0,
          bothUnitCount: 0,
          totalQuestions: 0,
          totalNotes: 0,
        };
        sMap.set(sKey, sGroup);
      }
      sGroup.units.push(u);
      if (u.hasDbQuestions) sGroup.qUnitCount += 1;
      if (u.hasDbNotes) sGroup.nUnitCount += 1;
      if (u.status === 'both') sGroup.bothUnitCount += 1;
      sGroup.totalQuestions += u.hfQuestionTotal;
      sGroup.totalNotes += u.dbShortNotes.length;
    }

    return Array.from(gMap.entries())
      .sort(([a], [b]) => a - b)
      .map(([grade, sMap]) => {
        const subjects = Array.from(sMap.values()).sort((a, b) =>
          a.subject.localeCompare(b.subject)
        );
        return {
          grade,
          subjects,
          unitCount: subjects.reduce((s, x) => s + x.units.length, 0),
          qUnitCount: subjects.reduce((s, x) => s + x.qUnitCount, 0),
          nUnitCount: subjects.reduce((s, x) => s + x.nUnitCount, 0),
          bothUnitCount: subjects.reduce((s, x) => s + x.bothUnitCount, 0),
          totalQuestions: subjects.reduce((s, x) => s + x.totalQuestions, 0),
          totalNotes: subjects.reduce((s, x) => s + x.totalNotes, 0),
        };
      });
  }, [filteredUnits]);

  const selectedUnit = useMemo(
    () => (selectedUnitKey ? allUnits.find((u) => u.key === selectedUnitKey) || null : null),
    [allUnits, selectedUnitKey]
  );

  return (
    <div className="space-y-4">
      {/* Coverage Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800 overflow-hidden">
        <button
          type="button"
          onClick={() => setStatusFilter('both')}
          className="p-4 text-left border-r lg:border-r-0 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
        >
          <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>Both Q &amp; Note</span>
          </div>
          <div className="mt-1.5 font-display text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {summary.bothUnits}
            <span className="text-xs font-normal text-slate-400 dark:text-slate-500 ml-1">
              / {summary.totalUnits} units
            </span>
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Complete in DB
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('questions_only')}
          className="p-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
        >
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
            <FileJson className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>Questions Only</span>
          </div>
          <div className="mt-1.5 font-display text-2xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
            {summary.qOnlyUnits}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {summary.qUnits} units have Q · missing note
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('notes_only')}
          className="p-4 text-left border-r lg:border-r-0 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
        >
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
            <FileText className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
            <span>Short Note Only</span>
          </div>
          <div className="mt-1.5 font-display text-2xl font-bold text-sky-700 dark:text-sky-400 tabular-nums">
            {summary.nOnlyUnits}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {summary.nUnits} units have PDF · missing Q
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('incomplete')}
          className="p-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
        >
          <div className="flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>Needs Attention</span>
          </div>
          <div className="mt-1.5 font-display text-2xl font-bold text-amber-700 dark:text-amber-400 tabular-nums">
            {summary.incompleteUnits}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {summary.unlinkedOnlyUnits > 0
              ? `${summary.unlinkedOnlyUnits} HF-only not in DB`
              : 'Missing Q or Note PDF'}
          </div>
        </button>
      </div>

      {/* Filters Row */}
      <div className="space-y-2.5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          {/* Grade quick selector */}
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 overflow-x-auto no-scrollbar max-w-full">
            {(
              [
                {id: 'all', label: 'All Grades'},
                {id: '9', label: 'Grade 9'},
                {id: '10', label: 'Grade 10'},
                {id: '11', label: 'Grade 11'},
                {id: '12', label: 'Grade 12'},
              ] as const
            ).map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => {
                  setGradeFilter(g.id);
                  setUnitFilter('all');
                }}
                className={`min-h-[32px] px-3 rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
                  gradeFilter === g.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {g.label}
              </button>
            ))}
          </div>

          {/* Status Filter */}
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 overflow-x-auto no-scrollbar max-w-full">
            {(
              [
                {id: 'all', label: 'All'},
                {id: 'both', label: 'Both'},
                {id: 'questions_only', label: 'Q Only'},
                {id: 'notes_only', label: 'Note Only'},
                {id: 'incomplete', label: 'Incomplete'},
              ] as const
            ).map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setStatusFilter(st.id)}
                className={`min-h-[32px] px-2.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
                  statusFilter === st.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search grade, subject, unit, or title..."
              className="w-full min-h-[40px] pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
            />
          </div>
          <select
            aria-label="Filter coverage by subject"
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
            aria-label="Filter coverage by unit"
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
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-500 dark:text-slate-400 px-1">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500 inline-block" />
          <span>Questions in DB</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-sky-500 inline-block" />
          <span>Short Note PDF in DB</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 inline-block" />
          <span>On Hugging Face (not yet in DB)</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-slate-200 dark:bg-slate-700 inline-block" />
          <span>Missing</span>
        </span>
      </div>

      {/* Grouped Grade -> Subject -> Unit Coverage Cards */}
      {loading && items.length === 0 ? (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-10 text-center text-sm text-slate-500 dark:text-slate-400">
          Building Grade · Subject · Unit coverage map...
        </div>
      ) : gradeGroups.length === 0 ? (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-10 text-center space-y-2">
          <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
            No units match the selected filters.
          </p>
          <button
            type="button"
            onClick={() => {
              setGradeFilter('all');
              setSubjectFilter('all');
              setUnitFilter('all');
              setStatusFilter('all');
              setSearchQuery('');
            }}
            className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
          >
            Clear all filters
          </button>
        </div>
      ) : (
        <div className="space-y-5">
          {gradeGroups.map((group) => (
            <section
              key={group.grade}
              className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden"
            >
              {/* Grade Header */}
              <div className="px-4 sm:px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="font-mono text-xs font-bold px-2 py-0.5 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900">
                    G{group.grade}
                  </span>
                  <h3 className="font-display text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
                    Grade {group.grade}
                  </h3>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {group.subjects.length} {group.subjects.length === 1 ? 'subject' : 'subjects'} ·{' '}
                    {group.unitCount} {group.unitCount === 1 ? 'unit' : 'units'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs font-medium tabular-nums">
                  <span className="text-emerald-700 dark:text-emerald-400">
                    Questions: {group.qUnitCount}/{group.unitCount} units
                    {group.totalQuestions > 0 ? ` (${group.totalQuestions.toLocaleString()} Q)` : ''}
                  </span>
                  <span className="text-sky-700 dark:text-sky-400">
                    Short Notes: {group.nUnitCount}/{group.unitCount} units
                  </span>
                </div>
              </div>

              {/* Subjects inside Grade */}
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {group.subjects.map((sub) => {
                  const totalU = sub.units.length || 1;
                  const qPct = Math.round((sub.qUnitCount / totalU) * 100);
                  const nPct = Math.round((sub.nUnitCount / totalU) * 100);

                  return (
                    <div key={sub.key} className="p-4 sm:p-5 space-y-3.5">
                      {/* Subject Header + Dual Progress Bars */}
                      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                              {sub.subject}
                            </h4>
                            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                              {sub.bothUnitCount}/{sub.units.length} complete
                            </span>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-3 w-full md:w-auto md:min-w-[340px]">
                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-[11px] font-medium tabular-nums">
                              <span className="text-emerald-700 dark:text-emerald-400">
                                Questions
                              </span>
                              <span className="font-mono text-slate-600 dark:text-slate-400">
                                {sub.qUnitCount}/{sub.units.length}
                                {sub.totalQuestions > 0 ? ` · ${sub.totalQuestions}Q` : ''}
                              </span>
                            </div>
                            <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-emerald-500 transition-all"
                                style={{width: `${qPct}%`}}
                              />
                            </div>
                          </div>

                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-[11px] font-medium tabular-nums">
                              <span className="text-sky-700 dark:text-sky-400">
                                Short Notes
                              </span>
                              <span className="font-mono text-slate-600 dark:text-slate-400">
                                {sub.nUnitCount}/{sub.units.length}
                                {sub.totalNotes > 0 ? ` · ${sub.totalNotes} PDF` : ''}
                              </span>
                            </div>
                            <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-sky-500 transition-all"
                                style={{width: `${nPct}%`}}
                              />
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Unit Tiles Grid (exact per Grade & Subject count from curriculum_units.dart) */}
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-5 gap-2.5">
                        {sub.units.map((u) => {
                          const hasHfOnly =
                            !u.hasDbQuestions &&
                            !u.hasDbNotes &&
                            (u.hfUnlinkedQuestions.length > 0 ||
                              u.hfUnlinkedNotes.length > 0);
                          const shortTitle = u.unitTitle.replace(/^Unit\s+\d+:\s*/i, '');
                          const borderClass =
                            u.status === 'both'
                              ? 'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/30 dark:bg-emerald-950/15'
                              : u.status === 'questions_only'
                                ? 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                                : u.status === 'notes_only'
                                  ? 'border-sky-200 dark:border-sky-900/70 bg-sky-50/25 dark:bg-sky-950/15'
                                  : hasHfOnly
                                    ? 'border-amber-200 dark:border-amber-900/70 bg-amber-50/30 dark:bg-amber-950/15'
                                    : 'border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40';

                          return (
                            <button
                              key={u.key}
                              type="button"
                              onClick={() => setSelectedUnitKey(u.key)}
                              title={`${u.unitTitle}${u.unitDesc ? ` — ${u.unitDesc}` : ''}`}
                              className={`text-left rounded-lg border p-2.5 hover:border-emerald-500 dark:hover:border-emerald-500 transition-colors space-y-2 ${borderClass}`}
                            >
                              <div className="space-y-0.5">
                                <div className="flex items-center justify-between gap-1">
                                  <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                                    Unit {u.unit_number}
                                  </span>
                                  {u.hasVideos && (
                                    <Film
                                      className="w-3 h-3 text-violet-500 shrink-0"
                                      aria-label="Has video lesson"
                                    />
                                  )}
                                </div>
                                {shortTitle && shortTitle !== `Unit ${u.unit_number}` && (
                                  <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                                    {shortTitle}
                                  </div>
                                )}
                              </div>

                              <div className="space-y-1 text-[11px] font-medium tabular-nums">
                                {/* Question Row */}
                                <div className="flex items-center justify-between gap-1">
                                  <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400">
                                    <span
                                      className={`w-2 h-2 rounded-xs shrink-0 ${
                                        u.hasDbQuestions
                                          ? 'bg-emerald-500'
                                          : u.hfUnlinkedQuestions.length > 0
                                            ? 'bg-amber-500'
                                            : 'bg-slate-200 dark:bg-slate-700'
                                      }`}
                                    />
                                    <span>Q</span>
                                  </span>
                                  <span
                                    className={`font-mono ${
                                      u.hasDbQuestions
                                        ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                        : u.hfUnlinkedQuestions.length > 0
                                          ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                          : 'text-slate-400 dark:text-slate-600'
                                    }`}
                                  >
                                    {u.hasDbQuestions
                                      ? u.hfQuestionTotal > 0
                                        ? `${u.hfQuestionTotal}`
                                        : 'In DB'
                                      : u.hfUnlinkedQuestions.length > 0
                                        ? 'HF'
                                        : '—'}
                                  </span>
                                </div>

                                {/* Short Note Row */}
                                <div className="flex items-center justify-between gap-1">
                                  <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400">
                                    <span
                                      className={`w-2 h-2 rounded-xs shrink-0 ${
                                        u.hasDbNotes
                                          ? 'bg-sky-500'
                                          : u.hfUnlinkedNotes.length > 0
                                            ? 'bg-amber-500'
                                            : 'bg-slate-200 dark:bg-slate-700'
                                      }`}
                                    />
                                    <span>Note</span>
                                  </span>
                                  <span
                                    className={`font-mono ${
                                      u.hasDbNotes
                                        ? 'text-sky-700 dark:text-sky-400 font-semibold'
                                        : u.hfUnlinkedNotes.length > 0
                                          ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                          : 'text-slate-400 dark:text-slate-600'
                                    }`}
                                  >
                                    {u.hasDbNotes
                                      ? `${u.dbShortNotes.length} PDF`
                                      : u.hfUnlinkedNotes.length > 0
                                        ? 'HF'
                                        : '—'}
                                  </span>
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Unit Details Drawer / Modal */}
      <BottomSheetModal
        open={Boolean(selectedUnit)}
        onClose={() => setSelectedUnitKey(null)}
        title={
          selectedUnit
            ? `Grade ${selectedUnit.grade} · ${selectedUnit.subject} · ${selectedUnit.unitTitle}`
            : 'Unit Details'
        }
        subtitle={
          selectedUnit?.unitDesc ||
          'Questions and Short Notes status in Database & Hugging Face'
        }
      >
        {selectedUnit && (
          <div className="space-y-5">
            {/* Questions Section */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  <FileJson className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <span>Questions</span>
                  {selectedUnit.hfQuestionTotal > 0 && (
                    <span className="font-mono text-xs text-emerald-700 dark:text-emerald-400 tabular-nums">
                      ({selectedUnit.hfQuestionTotal.toLocaleString()} total Q)
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const u = selectedUnit;
                    setSelectedUnitKey(null);
                    onOpenCreate({
                      grade: u.grade,
                      subject: u.subject,
                      unit_number: u.unit_number,
                      content_type: 'question_json',
                      title: `Grade ${u.grade} ${u.subject} Unit ${u.unit_number} Questions`,
                    });
                  }}
                  className="inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Q</span>
                </button>
              </div>

              {selectedUnit.dbQuestions.length === 0 &&
              selectedUnit.hfUnlinkedQuestions.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 p-3.5 text-xs text-slate-500 dark:text-slate-400">
                  No Question JSON added for this unit yet.
                </div>
              ) : (
                <div className="space-y-2">
                  {selectedUnit.dbQuestions.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {item.title}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2">
                          <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                            In DB
                          </span>
                          <span>· {formatStreamLabel(item.stream)}</span>
                          {item.parsed_questions && (
                            <span className="font-mono tabular-nums">
                              · {item.parsed_questions.total} Q ({item.parsed_questions.practice}P / {item.parsed_questions.exam}E)
                            </span>
                          )}
                          {!item.is_active && (
                            <span className="text-amber-600 dark:text-amber-400">· Hidden</span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedUnitKey(null);
                            onNavigate('questions');
                          }}
                          className="inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <Sparkles className="w-3 h-3" />
                          <span>Open</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedUnitKey(null);
                            onOpenEdit(item);
                          }}
                          aria-label="Edit question pack"
                          className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}

                  {selectedUnit.hfUnlinkedQuestions.map((f) => (
                    <div
                      key={f.url}
                      className="rounded-lg border border-amber-200 dark:border-amber-900/70 bg-amber-50/40 dark:bg-amber-950/20 p-3 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-mono text-xs text-slate-900 dark:text-slate-100 truncate">
                          {f.path}
                        </div>
                        <div className="mt-0.5 text-[11px] text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                          <Unlink className="w-3 h-3" />
                          <span>
                            On HF only (not in DB)
                            {f.total > 0 ? ` · ${f.total} Q` : ''}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedUnitKey(null);
                          onOpenCreateFromHfFile(f);
                        }}
                        className="inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shrink-0"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add to DB</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Short Notes Section */}
            <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  <FileText className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                  <span>Short Notes (PDF)</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const u = selectedUnit;
                    setSelectedUnitKey(null);
                    onOpenCreate({
                      grade: u.grade,
                      subject: u.subject,
                      unit_number: u.unit_number,
                      content_type: 'short_note',
                      title: `Grade ${u.grade} ${u.subject} Unit ${u.unit_number} Notes`,
                    });
                  }}
                  className="inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Note</span>
                </button>
              </div>

              {selectedUnit.dbShortNotes.length === 0 &&
              selectedUnit.hfUnlinkedNotes.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 p-3.5 text-xs text-slate-500 dark:text-slate-400">
                  No Short Note PDF added for this unit yet.
                </div>
              ) : (
                <div className="space-y-2">
                  {selectedUnit.dbShortNotes.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {item.title}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2">
                          <span className="text-sky-700 dark:text-sky-400 font-semibold">
                            In DB
                          </span>
                          <span>· {formatStreamLabel(item.stream)}</span>
                          {!item.is_active && (
                            <span className="text-amber-600 dark:text-amber-400">· Hidden</span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedUnitKey(null);
                            onOpenNotePreview(item);
                          }}
                          className="inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-lg border border-sky-200 dark:border-sky-900 bg-sky-50/70 dark:bg-sky-950/30 text-xs font-semibold text-sky-700 dark:text-sky-400"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Read</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedUnitKey(null);
                            onOpenEdit(item);
                          }}
                          aria-label="Edit short note"
                          className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}

                  {selectedUnit.hfUnlinkedNotes.map((f) => (
                    <div
                      key={f.url}
                      className="rounded-lg border border-amber-200 dark:border-amber-900/70 bg-amber-50/40 dark:bg-amber-950/20 p-3 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-mono text-xs text-slate-900 dark:text-slate-100 truncate">
                          {f.path}
                        </div>
                        <div className="mt-0.5 text-[11px] text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                          <Unlink className="w-3 h-3" />
                          <span>On HF only (not in DB)</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedUnitKey(null);
                            onOpenHfNotePreview(f);
                          }}
                          className="inline-flex items-center gap-1 min-h-[32px] px-2 rounded-lg border border-sky-200 dark:border-sky-900 bg-white dark:bg-slate-900 text-xs font-semibold text-sky-700 dark:text-sky-400"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedUnitKey(null);
                            onOpenCreateFromHfFile(f);
                          }}
                          className="inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Add</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Optional Videos Section */}
            {selectedUnit.dbVideos.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <Film className="w-3.5 h-3.5 text-violet-500" />
                  <span>Video Lessons ({selectedUnit.dbVideos.length})</span>
                </div>
                <div className="space-y-1.5">
                  {selectedUnit.dbVideos.map((vid) => (
                    <div
                      key={vid.id}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex items-center gap-2 text-xs">
                        <BookOpen className="w-3.5 h-3.5 text-violet-500 shrink-0" />
                        <span className="truncate font-medium text-slate-900 dark:text-slate-100">
                          {vid.title}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedUnitKey(null);
                          onOpenEdit(vid);
                        }}
                        className="text-xs font-semibold text-violet-700 dark:text-violet-400 hover:underline shrink-0"
                      >
                        Edit
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </BottomSheetModal>
    </div>
  );
};
