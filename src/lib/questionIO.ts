import * as XLSX from 'xlsx';
import type {QuestionItem} from '../types/admin';
import {normalizeSubjectName} from './curriculum';

export interface ParsedQuestionDraft {
  grade: number;
  subject: string;
  unit: number;
  stream: string | null;
  category: 'practice' | 'exam' | 'quiz';
  question_type?: 'multiple_choice' | 'true_false' | 'fill_blank';
  exam_year: number | null;
  question_text: string;
  options: {
    A: string;
    B: string;
    C: string;
    D: string;
  };
  correct_answer: string;
  explanation: string | null;
  difficulty: 'easy' | 'medium' | 'hard';
  source_file?: string | null;
}

export function isFillBlankQuestion(item: {
  question_type?: string | null;
  question_text?: string | null;
  options?: {A?: string; B?: string; C?: string; D?: string};
}): boolean {
  const qt = String(item.question_type || '').trim().toLowerCase();
  if (
    qt === 'fill_blank' ||
    qt === 'fill_in_blank' ||
    qt === 'fill_in_the_blank' ||
    qt === 'fill-in-blank' ||
    qt === 'fill-in-the-blank' ||
    qt === 'blank' ||
    qt === 'blank_space' ||
    qt === 'short_answer' ||
    qt === 'completion' ||
    qt === 'fib' ||
    qt.includes('blank') ||
    qt.includes('fill')
  ) {
    return true;
  }
  const hasBlank = /_{2,}|\[blank\]|\(blank\)|\{\{blank\}\}/i.test(
    String(item.question_text || '')
  );
  const b = String(item.options?.B || '').trim();
  const c = String(item.options?.C || '').trim();
  const d = String(item.options?.D || '').trim();
  return hasBlank && !b && !c && !d;
}

export function isTrueFalseQuestion(item: {
  question_type?: string | null;
  question_text?: string | null;
  options?: {A?: string; B?: string; C?: string; D?: string};
}): boolean {
  if (isFillBlankQuestion(item)) return false;
  const qt = String(item.question_type || '').trim().toLowerCase();
  if (
    qt === 'true_false' ||
    qt === 'true/false' ||
    qt === 'true-false' ||
    qt === 'boolean' ||
    qt === 'tf' ||
    qt === 't_f'
  ) {
    return true;
  }
  const a = String(item.options?.A || '').trim().toLowerCase();
  const b = String(item.options?.B || '').trim().toLowerCase();
  const c = String(item.options?.C || '').trim();
  const d = String(item.options?.D || '').trim();
  return !c && !d && ((a === 'true' && b === 'false') || (a === 'false' && b === 'true'));
}

export function resolveQuestionType(item: {
  question_type?: string | null;
  question_text?: string | null;
  options?: {A?: string; B?: string; C?: string; D?: string};
}): 'multiple_choice' | 'true_false' | 'fill_blank' {
  if (isFillBlankQuestion(item)) return 'fill_blank';
  if (isTrueFalseQuestion(item)) return 'true_false';
  return 'multiple_choice';
}

export interface ParsedFileEntry {
  id: string;
  fileName: string;
  fileSize: number;
  sourceType: 'json' | 'csv' | 'excel';
  valid: ParsedQuestionDraft[];
  errors: Array<{row: number; message: string; fileName?: string}>;
}

export interface ParsedImportResult {
  valid: ParsedQuestionDraft[];
  errors: Array<{row: number; message: string; fileName?: string}>;
  sourceType: 'json' | 'csv' | 'excel';
  files?: ParsedFileEntry[];
}

export const ENTRANCE_EXAM_SAMPLES: ParsedQuestionDraft[] = [
  {
    grade: 12,
    subject: 'Physics',
    unit: 3,
    stream: 'Natural',
    category: 'exam',
    exam_year: 2016,
    question_text:
      'Two resistors of 6 Ω and 3 Ω are connected in parallel across a 12 V battery. What is the total current drawn from the battery?',
    options: {A: '2 A', B: '4 A', C: '6 A', D: '8 A'},
    correct_answer: 'C',
    explanation:
      'Equivalent resistance Rp = (6 × 3) / (6 + 3) = 2 Ω. Total current I = V / Rp = 12 / 2 = 6 A.',
    difficulty: 'medium',
  },
  {
    grade: 12,
    subject: 'Mathematics',
    unit: 2,
    stream: 'Natural',
    category: 'exam',
    exam_year: 2016,
    question_text:
      'What is the derivative of f(x) = 3x⁴ − 5x² + 7 with respect to x?',
    options: {
      A: '12x³ − 10x',
      B: '12x³ − 5x + 7',
      C: '3x³ − 10x',
      D: '12x⁴ − 10x',
    },
    correct_answer: 'A',
    explanation:
      'Applying the power rule term-by-term: f′(x) = 12x³ − 10x + 0 = 12x³ − 10x.',
    difficulty: 'easy',
  },
  {
    grade: 12,
    subject: 'Chemistry',
    unit: 2,
    stream: 'Natural',
    category: 'exam',
    exam_year: 2015,
    question_text:
      'Which of the following represents the conjugate base of HSO₄⁻ in aqueous solution?',
    options: {A: 'H₂SO₄', B: 'SO₄²⁻', C: 'H₃O⁺', D: 'OH⁻'},
    correct_answer: 'B',
    explanation:
      'Removing one proton (H⁺) from HSO₄⁻ produces its conjugate base, the sulfate ion SO₄²⁻.',
    difficulty: 'easy',
  },
  {
    grade: 12,
    subject: 'English',
    unit: 1,
    stream: 'General',
    category: 'exam',
    exam_year: 2016,
    question_text:
      'Choose the word closest in meaning to "meticulous": The researcher kept meticulous records of every trial.',
    options: {A: 'careless', B: 'thorough', C: 'hurried', D: 'incomplete'},
    correct_answer: 'B',
    explanation:
      '"Meticulous" means showing great attention to detail; very careful and thorough.',
    difficulty: 'easy',
  },
  {
    grade: 12,
    subject: 'Economics',
    unit: 3,
    stream: 'Social',
    category: 'exam',
    exam_year: 2015,
    question_text:
      'Which of the following is included when calculating Gross Domestic Product (GDP) by the expenditure approach?',
    options: {
      A: 'Transfer payments',
      B: 'Second-hand car sales',
      C: 'Government spending on new roads',
      D: 'Purely financial stock trades',
    },
    correct_answer: 'C',
    explanation:
      'GDP = C + I + G + (X − M). Government purchases of newly produced goods/services (like roads) are counted in G.',
    difficulty: 'medium',
  },
];

export const PRACTICE_QUIZ_SAMPLES: ParsedQuestionDraft[] = [
  {
    grade: 10,
    subject: 'Biology',
    unit: 1,
    stream: 'General',
    category: 'practice',
    question_type: 'multiple_choice',
    exam_year: null,
    question_text:
      'Which organelle is primarily responsible for ATP synthesis during aerobic cellular respiration?',
    options: {A: 'Ribosome', B: 'Mitochondrion', C: 'Golgi apparatus', D: 'Lysosome'},
    correct_answer: 'B',
    explanation:
      'Mitochondria carry out the Krebs cycle and oxidative phosphorylation to produce ATP.',
    difficulty: 'easy',
  },
  {
    grade: 10,
    subject: 'Biology',
    unit: 1,
    stream: 'General',
    category: 'practice',
    question_type: 'true_false',
    exam_year: null,
    question_text:
      'True or False: Plant cells contain both a cell wall made of cellulose and chloroplasts for photosynthesis.',
    options: {A: 'True', B: 'False', C: '', D: ''},
    correct_answer: 'A',
    explanation:
      'Plant cells have a rigid cellulose cell wall outside the plasma membrane and chloroplasts that perform photosynthesis.',
    difficulty: 'easy',
  },
  {
    grade: 11,
    subject: 'Mathematics',
    unit: 1,
    stream: 'Natural',
    category: 'practice',
    question_type: 'multiple_choice',
    exam_year: null,
    question_text: 'If log₂(x − 1) = 3, what is the value of x?',
    options: {A: '7', B: '8', C: '9', D: '10'},
    correct_answer: 'C',
    explanation: 'Converting to exponential form: x − 1 = 2³ = 8, so x = 9.',
    difficulty: 'easy',
  },
  {
    grade: 11,
    subject: 'Physics',
    unit: 2,
    stream: 'Natural',
    category: 'practice',
    question_type: 'true_false',
    exam_year: null,
    question_text:
      'True or False: An object moving in a circle at constant speed has zero acceleration.',
    options: {A: 'True', B: 'False', C: '', D: ''},
    correct_answer: 'B',
    explanation:
      'Its velocity direction changes continuously, so it experiences centripetal acceleration directed toward the center.',
    difficulty: 'medium',
  },
  {
    grade: 9,
    subject: 'ICT',
    unit: 2,
    stream: 'General',
    category: 'practice',
    question_type: 'multiple_choice',
    exam_year: null,
    question_text:
      'Which type of memory is volatile and temporarily stores data while a computer is running?',
    options: {A: 'ROM', B: 'RAM', C: 'SSD', D: 'Flash Drive'},
    correct_answer: 'B',
    explanation:
      'RAM (Random Access Memory) is volatile memory that clears its contents when power is turned off.',
    difficulty: 'easy',
  },
  {
    grade: 9,
    subject: 'Chemistry',
    unit: 1,
    stream: 'General',
    category: 'quiz',
    question_type: 'true_false',
    exam_year: null,
    question_text:
      'True or False: Atoms of the same element always have the same number of protons.',
    options: {A: 'True', B: 'False', C: '', D: ''},
    correct_answer: 'A',
    explanation:
      'The atomic number (number of protons) uniquely identifies each chemical element.',
    difficulty: 'easy',
  },
  {
    grade: 10,
    subject: 'Biology',
    unit: 1,
    stream: 'General',
    category: 'practice',
    question_type: 'fill_blank',
    exam_year: null,
    question_text:
      'The green pigment in chloroplasts that absorbs sunlight for photosynthesis is called _______.',
    options: {A: 'Chlorophyll', B: '', C: '', D: ''},
    correct_answer: 'Chlorophyll',
    explanation:
      'Chlorophyll absorbs blue and red wavelengths of light to drive photosynthesis.',
    difficulty: 'easy',
  },
  {
    grade: 11,
    subject: 'Physics',
    unit: 2,
    stream: 'Natural',
    category: 'practice',
    question_type: 'fill_blank',
    exam_year: null,
    question_text:
      'The SI unit of electric current is the _______.',
    options: {A: 'Ampere', B: '', C: '', D: ''},
    correct_answer: 'Ampere',
    explanation:
      'Electric current is measured in amperes (A), equal to one coulomb per second.',
    difficulty: 'easy',
  },
];

export type SampleJsonMode = 'practice' | 'true_false' | 'fill_blank' | 'exam' | 'pack';

function formatSampleEntry(
  q: ParsedQuestionDraft,
  overrides?: {grade?: number; subject?: string; unit?: number},
  applyOverride = false
) {
  const qType = resolveQuestionType(q);
  const blankAnswer = qType === 'fill_blank' ? q.correct_answer || q.options.A : '';
  return {
    grade: applyOverride && overrides?.grade ? overrides.grade : q.grade,
    subject: applyOverride && overrides?.subject ? overrides.subject : q.subject,
    unit_number: applyOverride && overrides?.unit ? overrides.unit : q.unit,
    stream: q.stream || 'General',
    category: q.category,
    question_type: qType,
    exam_year: q.exam_year ?? null,
    difficulty: q.difficulty,
    question_text: q.question_text,
    options:
      qType === 'fill_blank'
        ? {A: blankAnswer, B: '', C: '', D: ''}
        : qType === 'true_false'
          ? {A: 'True', B: 'False', C: '', D: ''}
          : q.options,
    correct_answer: qType === 'fill_blank' ? blankAnswer : q.correct_answer,
    explanation: q.explanation,
  };
}

export function buildSampleJsonText(
  mode: SampleJsonMode = 'practice',
  overrides?: {grade?: number; subject?: string; unit?: number}
): string {
  const grade =
    overrides?.grade && [9, 10, 11, 12].includes(overrides.grade)
      ? overrides.grade
      : mode === 'exam'
        ? 12
        : 10;
  const subject =
    normalizeSubjectName(overrides?.subject || '') ||
    (mode === 'exam' ? 'Physics' : 'Biology');
  const unit = overrides?.unit && overrides.unit >= 1 ? overrides.unit : 1;
  const cleanOverrides = {grade, subject, unit};

  if (mode === 'exam') {
    const cleanSlug = subject.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    const stream = ['history', 'geography', 'economics', 'civics'].includes(cleanSlug)
      ? 'Social'
      : 'Natural';
    const hfFolder = `entrance/${stream.toLowerCase()}`;
    const hfPath = `${hfFolder}/g12_${cleanSlug}_entrance.json`;
    const sampleItems = ENTRANCE_EXAM_SAMPLES.slice(0, 2).map((q, idx) => ({
      ...formatSampleEntry({...q, category: 'exam'}, {...cleanOverrides, grade: 12}, idx === 0),
      grade: 12,
      stream,
      question_category: 'entrance_12',
      order_index: idx + 1,
      question_number: idx + 1,
    }));
    return JSON.stringify(
      {
        metadata: {
          content_type: 'entrance_json',
          grade: 12,
          stream,
          subject,
          question_category: 'entrance_12',
          hf_folder: hfFolder,
          hf_path: hfPath,
          total: sampleItems.length,
          source: 'Ethio Concept Admin',
          question_types: ['multiple_choice'],
        },
        questions: sampleItems,
      },
      null,
      2
    );
  }

  if (mode === 'true_false') {
    const tfItems = PRACTICE_QUIZ_SAMPLES.filter((q) => isTrueFalseQuestion(q)).map(
      (q, idx) => formatSampleEntry({...q, category: 'practice'}, cleanOverrides, idx === 0)
    );
    return JSON.stringify(
      {
        metadata: {
          grade,
          subject,
          unit_number: unit,
          source: 'Ethio Concept Admin',
          question_types: ['true_false'],
          total: tfItems.length,
        },
        practice: tfItems,
      },
      null,
      2
    );
  }

  if (mode === 'fill_blank') {
    const blankItems = PRACTICE_QUIZ_SAMPLES.filter((q) => isFillBlankQuestion(q)).map(
      (q, idx) => formatSampleEntry({...q, category: 'practice'}, cleanOverrides, idx === 0)
    );
    return JSON.stringify(
      {
        metadata: {
          grade,
          subject,
          unit_number: unit,
          source: 'Ethio Concept Admin',
          question_types: ['fill_blank'],
          total: blankItems.length,
        },
        practice: blankItems,
      },
      null,
      2
    );
  }

  if (mode === 'pack') {
    const practiceMcq = PRACTICE_QUIZ_SAMPLES.find(
      (q) => resolveQuestionType(q) === 'multiple_choice'
    )!;
    const practiceTf = PRACTICE_QUIZ_SAMPLES.find(
      (q) => resolveQuestionType(q) === 'true_false'
    )!;
    const practiceBlank = PRACTICE_QUIZ_SAMPLES.find(
      (q) => resolveQuestionType(q) === 'fill_blank'
    )!;
    return JSON.stringify(
      {
        metadata: {
          grade,
          subject,
          unit_number: unit,
          source: 'Ethio Concept Admin',
          question_types: ['multiple_choice', 'true_false', 'fill_blank'],
        },
        practice: [
          formatSampleEntry(practiceMcq, cleanOverrides, true),
          formatSampleEntry(practiceTf, cleanOverrides, true),
          formatSampleEntry(practiceBlank, cleanOverrides, true),
        ],
        exam: ENTRANCE_EXAM_SAMPLES.slice(0, 1).map((q) =>
          formatSampleEntry(
            {...q, category: 'exam', grade: 12, exam_year: 2016},
            cleanOverrides,
            true
          )
        ),
      },
      null,
      2
    );
  }

  // Default 'practice' mode: includes Multiple Choice, True/False, AND Fill-in-the-Blank items
  const practiceMcq = PRACTICE_QUIZ_SAMPLES.filter(
    (q) => resolveQuestionType(q) === 'multiple_choice'
  ).slice(0, 2);
  const practiceTf = PRACTICE_QUIZ_SAMPLES.filter(
    (q) => resolveQuestionType(q) === 'true_false'
  ).slice(0, 2);
  const practiceBlank = PRACTICE_QUIZ_SAMPLES.filter(
    (q) => resolveQuestionType(q) === 'fill_blank'
  ).slice(0, 2);
  const mixed = [
    formatSampleEntry(practiceMcq[0], cleanOverrides, true),
    formatSampleEntry(practiceTf[0], cleanOverrides, true),
    formatSampleEntry(practiceBlank[0], cleanOverrides, true),
    ...(practiceMcq[1] ? [formatSampleEntry(practiceMcq[1], cleanOverrides, false)] : []),
    ...(practiceTf[1] ? [formatSampleEntry(practiceTf[1], cleanOverrides, false)] : []),
    ...(practiceBlank[1] ? [formatSampleEntry(practiceBlank[1], cleanOverrides, false)] : []),
  ];
  return JSON.stringify(
    {
      metadata: {
        grade,
        subject,
        unit_number: unit,
        source: 'Ethio Concept Admin',
        question_types: ['multiple_choice', 'true_false', 'fill_blank'],
        total: mixed.length,
        multiple_choice_count: mixed.filter((q) => q.question_type === 'multiple_choice').length,
        true_false_count: mixed.filter((q) => q.question_type === 'true_false').length,
        fill_blank_count: mixed.filter((q) => q.question_type === 'fill_blank').length,
      },
      practice: mixed,
    },
    null,
    2
  );
}

export function buildPracticeSampleItems(overrides?: {
  grade?: number;
  subject?: string;
  unit?: number;
}): ParsedQuestionDraft[] {
  return PRACTICE_QUIZ_SAMPLES.map((q, idx) => ({
    ...q,
    grade:
      idx < 2 && overrides?.grade && [9, 10, 11, 12].includes(overrides.grade)
        ? overrides.grade
        : q.grade,
    subject:
      idx < 2 && overrides?.subject
        ? normalizeSubjectName(overrides.subject) || q.subject
        : q.subject,
    unit:
      idx < 2 && overrides?.unit && overrides.unit >= 1
        ? overrides.unit
        : q.unit,
  }));
}

function getField(row: Record<string, unknown>, candidates: string[]): unknown {
  const lowerMap = new Map<string, unknown>();
  for (const [k, v] of Object.entries(row)) {
    lowerMap.set(k.trim().toLowerCase().replace(/[\s-]+/g, '_'), v);
  }
  for (const cand of candidates) {
    const key = cand.trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (lowerMap.has(key) && lowerMap.get(key) !== undefined && lowerMap.get(key) !== '') {
      return lowerMap.get(key);
    }
  }
  return undefined;
}

function normalizeAnswerLetter(raw: unknown): 'A' | 'B' | 'C' | 'D' | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'boolean') return raw ? 'A' : 'B';
  const s = String(raw).trim().toUpperCase();
  if (['A', 'B', 'C', 'D'].includes(s)) return s as 'A' | 'B' | 'C' | 'D';
  if (s === 'TRUE' || s === 'T') return 'A';
  if (s === 'FALSE' || s === 'F') return 'B';
  if (s === '0' || s === '1ST' || s === 'OPTION A' || s === 'CHOICE A' || s === '(A)' || s === '[A]')
    return 'A';
  if (s === '1' || s === '2ND' || s === 'OPTION B' || s === 'CHOICE B' || s === '(B)' || s === '[B]')
    return 'B';
  if (s === '2' || s === '3RD' || s === 'OPTION C' || s === 'CHOICE C' || s === '(C)' || s === '[C]')
    return 'C';
  if (
    s === '3' ||
    s === '4' ||
    s === '4TH' ||
    s === 'OPTION D' ||
    s === 'CHOICE D' ||
    s === '(D)' ||
    s === '[D]'
  )
    return 'D';
  const lead = s.match(/^[\[(]?([ABCD])[\]).:\s]/);
  if (lead) return lead[1] as 'A' | 'B' | 'C' | 'D';
  return null;
}

function normalizeSingleRow(
  raw: Record<string, unknown>,
  fallbackCategory: 'practice' | 'exam' | 'quiz' = 'practice',
  fallbackSource?: string,
  fallbackMeta?: {grade?: number; subject?: string; unit?: number}
): {item?: ParsedQuestionDraft; error?: string} {
  const qText = String(
    getField(raw, ['question_text', 'question', 'stem', 'prompt', 'text', 'title']) ?? ''
  ).trim();
  if (!qText || qText.length < 4) {
    return {error: 'Missing question text (minimum 4 characters)'};
  }

  let optA = '';
  let optB = '';
  let optC = '';
  let optD = '';

  const nestedOpts = getField(raw, ['options', 'choices', 'o', 'answers']);
  if (nestedOpts && typeof nestedOpts === 'object' && !Array.isArray(nestedOpts)) {
    const o = nestedOpts as Record<string, unknown>;
    optA = String(o.A ?? o.a ?? o['1'] ?? o['0'] ?? '').trim();
    optB = String(o.B ?? o.b ?? o['2'] ?? o['1'] ?? '').trim();
    optC = String(o.C ?? o.c ?? o['3'] ?? o['2'] ?? '').trim();
    optD = String(o.D ?? o.d ?? o['4'] ?? o['3'] ?? '').trim();
  } else if (Array.isArray(nestedOpts)) {
    optA = String(nestedOpts[0] ?? '').trim();
    optB = String(nestedOpts[1] ?? '').trim();
    optC = String(nestedOpts[2] ?? '').trim();
    optD = String(nestedOpts[3] ?? '').trim();
  } else {
    optA = String(
      getField(raw, ['option_a', 'optiona', 'a', 'choice_a', 'opt_a', 'option1']) ?? ''
    ).trim();
    optB = String(
      getField(raw, ['option_b', 'optionb', 'b', 'choice_b', 'opt_b', 'option2']) ?? ''
    ).trim();
    optC = String(
      getField(raw, ['option_c', 'optionc', 'c', 'choice_c', 'opt_c', 'option3']) ?? ''
    ).trim();
    optD = String(
      getField(raw, ['option_d', 'optiond', 'd', 'choice_d', 'opt_d', 'option4']) ?? ''
    ).trim();
  }

  const ansRaw = getField(raw, [
    'correct_answer',
    'answer',
    'blank_answer',
    'expected_answer',
    'correct',
    'correct_option',
    'correctoption',
    'correctanswer',
    'right_answer',
    'correctindex',
    'correct_index',
    'ans',
    'key',
  ]);

  const rawTypeHint = String(
    getField(raw, ['question_type', 'type', 'format', 'kind']) ?? ''
  )
    .trim()
    .toLowerCase();
  const isTfHint =
    rawTypeHint === 'true_false' ||
    rawTypeHint === 'true/false' ||
    rawTypeHint === 'true-false' ||
    rawTypeHint === 'boolean' ||
    rawTypeHint === 'tf' ||
    rawTypeHint === 't_f' ||
    rawTypeHint.includes('true');
  const isBlankHint =
    rawTypeHint === 'fill_blank' ||
    rawTypeHint === 'fill_in_blank' ||
    rawTypeHint === 'fill_in_the_blank' ||
    rawTypeHint === 'fill-in-blank' ||
    rawTypeHint === 'fill-in-the-blank' ||
    rawTypeHint === 'blank' ||
    rawTypeHint === 'blank_space' ||
    rawTypeHint === 'short_answer' ||
    rawTypeHint === 'completion' ||
    rawTypeHint === 'fib' ||
    rawTypeHint.includes('blank') ||
    rawTypeHint.includes('fill');

  const ansTextTrimmed =
    ansRaw !== undefined && ansRaw !== null ? String(ansRaw).trim() : '';
  const hasBlankPlaceholder =
    /_{2,}|\[blank\]|\(blank\)|\{\{blank\}\}/i.test(qText);
  const inferredBlank =
    isBlankHint ||
    (!isTfHint &&
      !optB &&
      !optC &&
      !optD &&
      (hasBlankPlaceholder || (!optA && Boolean(ansTextTrimmed))));

  if (!optA && !optB && isTfHint) {
    optA = 'True';
    optB = 'False';
  }

  let ans: string | null = null;
  if (inferredBlank) {
    const blankAns = ansTextTrimmed || optA;
    if (!blankAns) {
      return {error: 'Blank space answer (correct_answer / answer) is required'};
    }
    optA = blankAns;
    optB = '';
    optC = '';
    optD = '';
    ans = blankAns;
  } else {
    if (!optA || !optB) {
      return {error: 'At least Option A and Option B are required'};
    }

    ans = normalizeAnswerLetter(ansRaw);
    if (!ans && ansTextTrimmed) {
      const ansLower = ansTextTrimmed.toLowerCase();
      if (ansLower && ansLower === optA.toLowerCase()) ans = 'A';
      else if (ansLower && ansLower === optB.toLowerCase()) ans = 'B';
      else if (ansLower && ansLower === optC.toLowerCase()) ans = 'C';
      else if (ansLower && ansLower === optD.toLowerCase()) ans = 'D';
    }
    if (!ans) {
      return {
        error: `Invalid correct_answer (${String(ansRaw ?? 'empty')}); expected A, B, C, or D`,
      };
    }
  }

  const gradeRaw = Number(getField(raw, ['grade', 'level', 'class']) ?? fallbackMeta?.grade ?? 12);
  const grade = [9, 10, 11, 12].includes(gradeRaw) ? gradeRaw : 12;

  const subject =
    normalizeSubjectName(
      String(getField(raw, ['subject', 'course']) ?? fallbackMeta?.subject ?? '')
    ) || 'Mathematics';
  const unitRaw = Number(
    getField(raw, ['unit', 'unit_number', 'chapter', 'topic_unit']) ?? fallbackMeta?.unit ?? 1
  );
  const unit = Number.isFinite(unitRaw) && unitRaw >= 1 ? Math.round(unitRaw) : 1;

  const streamRaw = String(getField(raw, ['stream', 'track']) ?? '').trim();
  const stream = streamRaw
    ? /^nat/i.test(streamRaw)
      ? 'Natural'
      : /^soc/i.test(streamRaw)
        ? 'Social'
        : 'General'
    : 'General';

  const catRaw = String(
    getField(raw, ['question_category', 'category', 'type', 'question_type', 'mode']) ??
      fallbackCategory
  )
    .trim()
    .toLowerCase();
  const category: 'practice' | 'exam' | 'quiz' =
    catRaw === 'exam' ||
    catRaw === 'entrance_12' ||
    catRaw.includes('exam') ||
    catRaw.includes('entrance')
      ? 'exam'
      : catRaw.includes('quiz')
        ? 'quiz'
        : 'practice';

  const yearVal = getField(raw, ['exam_year', 'year']);
  const examYear =
    yearVal !== undefined && /^\d{4}$/.test(String(yearVal).trim())
      ? Number(String(yearVal).trim())
      : null;

  const diffRaw = String(getField(raw, ['difficulty', 'level_difficulty']) ?? 'medium')
    .trim()
    .toLowerCase();
  const difficulty: 'easy' | 'medium' | 'hard' =
    diffRaw === 'easy' || diffRaw === 'hard' ? diffRaw : 'medium';

  const explanationRaw = getField(raw, ['explanation', 'solution', 'rationale', 'note']);
  const explanation = explanationRaw ? String(explanationRaw).trim() : null;

  const questionType: 'multiple_choice' | 'true_false' | 'fill_blank' = inferredBlank
    ? 'fill_blank'
    : isTfHint || isTrueFalseQuestion({options: {A: optA, B: optB, C: optC, D: optD}})
      ? 'true_false'
      : 'multiple_choice';

  return {
    item: {
      grade,
      subject,
      unit,
      stream,
      category,
      question_type: questionType,
      exam_year: examYear,
      question_text: qText,
      options: {A: optA, B: optB, C: optC, D: optD},
      correct_answer: ans,
      explanation,
      difficulty,
      source_file: fallbackSource || null,
    },
  };
}

export function parseQuestionsFromJsonObject(
  parsed: unknown,
  sourceName?: string
): ParsedImportResult {
  const valid: ParsedQuestionDraft[] = [];
  const errors: Array<{row: number; message: string; fileName?: string}> = [];

  const pushRows = (
    rows: unknown[],
    fallbackCategory: 'practice' | 'exam' | 'quiz',
    meta?: {grade?: number; subject?: string; unit?: number}
  ) => {
    rows.forEach((row, idx) => {
      if (!row || typeof row !== 'object') {
        errors.push({
          row: idx + 1,
          message: 'Row is not a JSON object',
          fileName: sourceName,
        });
        return;
      }
      const res = normalizeSingleRow(
        row as Record<string, unknown>,
        fallbackCategory,
        sourceName,
        meta
      );
      if (res.item) valid.push(res.item);
      else errors.push({row: idx + 1, message: res.error || 'Invalid row', fileName: sourceName});
    });
  };

  if (Array.isArray(parsed)) {
    pushRows(parsed, 'practice');
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    const metaObj =
      obj.metadata && typeof obj.metadata === 'object'
        ? (obj.metadata as Record<string, unknown>)
        : {};
    const topMeta = {
      grade: [9, 10, 11, 12].includes(Number(obj.grade ?? metaObj.grade))
        ? Number(obj.grade ?? metaObj.grade)
        : undefined,
      subject:
        normalizeSubjectName(String(obj.subject ?? metaObj.subject ?? '')) || undefined,
      unit:
        Number(obj.unit ?? obj.unit_number ?? metaObj.unit ?? metaObj.unit_number) >= 1
          ? Math.round(
              Number(obj.unit ?? obj.unit_number ?? metaObj.unit ?? metaObj.unit_number)
            )
          : undefined,
    };

    if (Array.isArray(obj.practice)) pushRows(obj.practice, 'practice', topMeta);
    if (Array.isArray(obj.exam)) pushRows(obj.exam, 'exam', topMeta);
    if (Array.isArray(obj.entrance)) pushRows(obj.entrance, 'exam', topMeta);
    if (Array.isArray(obj.quiz)) pushRows(obj.quiz, 'quiz', topMeta);
    if (Array.isArray(obj.questions)) pushRows(obj.questions, 'practice', topMeta);
    if (Array.isArray(obj.mcqs)) pushRows(obj.mcqs, 'practice', topMeta);
    if (Array.isArray(obj.results)) pushRows(obj.results, 'practice', topMeta);
    if (Array.isArray(obj.records)) pushRows(obj.records, 'practice', topMeta);
    if (Array.isArray(obj.items)) pushRows(obj.items, 'practice', topMeta);
    if (Array.isArray(obj.data)) {
      pushRows(obj.data, 'practice', topMeta);
    } else if (obj.data && typeof obj.data === 'object') {
      const inner = obj.data as Record<string, unknown>;
      if (Array.isArray(inner.questions)) pushRows(inner.questions, 'practice', topMeta);
      if (Array.isArray(inner.practice)) pushRows(inner.practice, 'practice', topMeta);
      if (Array.isArray(inner.exam)) pushRows(inner.exam, 'exam', topMeta);
      if (Array.isArray(inner.items)) pushRows(inner.items, 'practice', topMeta);
    }
    if (Array.isArray(obj.units)) {
      for (const uEntry of obj.units) {
        if (!uEntry || typeof uEntry !== 'object') continue;
        const uRec = uEntry as Record<string, unknown>;
        const uNum = Number(uRec.unit ?? uRec.unit_number ?? topMeta.unit ?? 1);
        const unitMeta = {
          ...topMeta,
          unit: Number.isFinite(uNum) && uNum >= 1 ? Math.round(uNum) : topMeta.unit,
        };
        if (Array.isArray(uRec.questions)) pushRows(uRec.questions, 'practice', unitMeta);
        if (Array.isArray(uRec.practice)) pushRows(uRec.practice, 'practice', unitMeta);
        if (Array.isArray(uRec.exam)) pushRows(uRec.exam, 'exam', unitMeta);
      }
    }
    if (
      valid.length === 0 &&
      errors.length === 0 &&
      ('question' in obj || 'question_text' in obj || 'stem' in obj || 'prompt' in obj)
    ) {
      pushRows([obj], 'practice', topMeta);
    }
  } else {
    errors.push({
      row: 1,
      message: 'JSON must be an object, array, or contain questions/practice/exam arrays.',
      fileName: sourceName,
    });
  }

  return {valid, errors, sourceType: 'json'};
}

export async function parseQuestionsFile(file: File): Promise<ParsedImportResult> {
  const lowerName = file.name.toLowerCase();

  if (lowerName.endsWith('.json')) {
    const text = await file.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return {
        valid: [],
        errors: [
          {
            row: 1,
            message: 'Invalid JSON syntax. Check commas, quotes, and brackets.',
            fileName: file.name,
          },
        ],
        sourceType: 'json',
      };
    }
    return parseQuestionsFromJsonObject(parsed, file.name);
  }

  if (lowerName.endsWith('.csv') || lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls')) {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, {type: 'array'});
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      return {
        valid: [],
        errors: [{row: 1, message: 'The spreadsheet has no worksheets.', fileName: file.name}],
        sourceType: lowerName.endsWith('.csv') ? 'csv' : 'excel',
      };
    }
    const sheet = workbook.Sheets[firstSheetName];
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {defval: ''});
    const valid: ParsedQuestionDraft[] = [];
    const errors: Array<{row: number; message: string; fileName?: string}> = [];

    rows.forEach((row, idx) => {
      const res = normalizeSingleRow(row, 'practice', file.name);
      if (res.item) valid.push(res.item);
      else errors.push({row: idx + 2, message: res.error || 'Invalid row', fileName: file.name});
    });

    return {
      valid,
      errors,
      sourceType: lowerName.endsWith('.csv') ? 'csv' : 'excel',
    };
  }

  return {
    valid: [],
    errors: [
      {
        row: 1,
        message: 'Unsupported file format. Upload .json, .csv, .xlsx, or .xls.',
        fileName: file.name,
      },
    ],
    sourceType: 'json',
  };
}

export function rebuildMultiFileSummary(files: ParsedFileEntry[]): ParsedImportResult {
  const valid: ParsedQuestionDraft[] = [];
  const errors: Array<{row: number; message: string; fileName?: string}> = [];
  for (const f of files) {
    valid.push(...f.valid);
    for (const err of f.errors) {
      errors.push({
        row: err.row,
        message: err.message,
        fileName: err.fileName || f.fileName,
      });
    }
  }
  return {
    valid,
    errors,
    sourceType: files[0]?.sourceType || 'json',
    files,
  };
}

export async function parseMultipleQuestionFiles(
  fileList: File[],
  existingFiles: ParsedFileEntry[] = []
): Promise<ParsedImportResult> {
  const parsedEntries = await Promise.all(
    fileList.map(async (file, idx): Promise<ParsedFileEntry> => {
      const result = await parseQuestionsFile(file);
      return {
        id: `${file.name}-${file.size}-${Date.now()}-${idx}`,
        fileName: file.name,
        fileSize: file.size,
        sourceType: result.sourceType,
        valid: result.valid,
        errors: result.errors,
      };
    })
  );

  // Merge with existing files, replacing same fileName+fileSize duplicates if re-selected
  const merged = [...existingFiles];
  for (const next of parsedEntries) {
    const dupIdx = merged.findIndex(
      (f) => f.fileName === next.fileName && f.fileSize === next.fileSize
    );
    if (dupIdx >= 0) {
      merged[dupIdx] = next;
    } else {
      merged.push(next);
    }
  }

  return rebuildMultiFileSummary(merged);
}

function toFlatRows(items: Array<ParsedQuestionDraft | QuestionItem>) {
  return items.map((q) => ({
    grade: q.grade,
    subject: q.subject,
    unit: q.unit,
    stream: q.stream || 'General',
    category: q.category,
    question_type: resolveQuestionType(q),
    exam_year: q.exam_year ?? '',
    difficulty: q.difficulty || 'medium',
    question_text: q.question_text,
    option_a: q.options.A,
    option_b: q.options.B,
    option_c: q.options.C,
    option_d: q.options.D,
    correct_answer: q.correct_answer,
    explanation: q.explanation || '',
  }));
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadQuestionsAsJson(
  items: Array<ParsedQuestionDraft | QuestionItem>,
  filename: string
): void {
  const practice = items
    .filter((q) => q.category !== 'exam')
    .map((q) => ({
      ...q,
      question_type: resolveQuestionType(q),
    }));
  const exam = items
    .filter((q) => q.category === 'exam')
    .map((q) => ({
      ...q,
      question_type: resolveQuestionType(q),
    }));
  const all = [...practice, ...exam];
  const tfCount = all.filter((q) => q.question_type === 'true_false').length;
  const blankCount = all.filter((q) => q.question_type === 'fill_blank').length;
  const mcqCount = all.length - tfCount - blankCount;

  // Avoid duplicating items across both practice/exam and questions keys so re-uploading never double-imports
  const payload: Record<string, unknown> = {
    metadata: {
      source: 'Ethio Concept Center Admin',
      exported_at: new Date().toISOString(),
      total: all.length,
      practice_count: practice.length,
      exam_count: exam.length,
      multiple_choice_count: mcqCount,
      true_false_count: tfCount,
      fill_blank_count: blankCount,
    },
  };
  if (practice.length > 0) payload.practice = practice;
  if (exam.length > 0) payload.exam = exam;
  if (practice.length === 0 && exam.length === 0) payload.questions = [];

  triggerDownload(
    new Blob([JSON.stringify(payload, null, 2)], {type: 'application/json'}),
    filename
  );
}

export function downloadQuestionsAsCsv(
  items: Array<ParsedQuestionDraft | QuestionItem>,
  filename: string
): void {
  const ws = XLSX.utils.json_to_sheet(toFlatRows(items));
  const csv = XLSX.utils.sheet_to_csv(ws);
  triggerDownload(new Blob([csv], {type: 'text/csv;charset=utf-8;'}), filename);
}

export function downloadQuestionsAsExcel(
  items: Array<ParsedQuestionDraft | QuestionItem>,
  filename: string
): void {
  const ws = XLSX.utils.json_to_sheet(toFlatRows(items));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Questions');
  const out = XLSX.write(wb, {bookType: 'xlsx', type: 'array'});
  triggerDownload(
    new Blob([out], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    filename
  );
}
