import type {
  FeedbackReport,
  LearningContent,
  PaymentSubmission,
  QuestionItem,
  StudentRecord,
} from '../src/types/admin.ts';

export interface SampleLeaderboardRow {
  id: string;
  student_id: string | null;
  student_name: string;
  student_phone: string;
  stream: string | null;
  grade: number;
  subject: string;
  score_percentage: number;
  correct_count: number;
  total_questions: number;
  time_spent_seconds: number;
  created_at: string;
}

export interface SampleStore {
  students: StudentRecord[];
  payments: PaymentSubmission[];
  contents: LearningContent[];
  leaderboard: SampleLeaderboardRow[];
  feedback: FeedbackReport[];
  questions: QuestionItem[];
}

function hoursAgo(h: number): string {
  return new Date(Date.now() - h * 60 * 60 * 1000).toISOString();
}

function daysFromNow(d: number): string {
  return new Date(Date.now() + d * 24 * 60 * 60 * 1000).toISOString();
}

export function createInitialSampleStore(): SampleStore {
  const students: StudentRecord[] = [
    {
      id: 'st-101',
      full_name: 'Abebe Kebede',
      phone_number: '0911245890',
      grade: 12,
      stream: 'Natural',
      is_active: true,
      active_device_id: 'AND-SM-A546E-98A42C',
      active_session_token: 'sess-demo-101',
      package_expires_at: daysFromNow(24),
      pending_packages: [],
      created_at: hoursAgo(6),
    },
    {
      id: 'st-102',
      full_name: 'Tigist Alemu',
      phone_number: '0923456712',
      grade: 12,
      stream: 'Natural',
      is_active: true,
      active_device_id: 'AND-RM-NOTE12-44F90B',
      active_session_token: 'sess-demo-102',
      package_expires_at: daysFromNow(180),
      pending_packages: [{package_name: 'Entrance Exam Booster', duration_minutes: 43200}],
      created_at: hoursAgo(14),
    },
    {
      id: 'st-103',
      full_name: 'Dawit Tesfaye',
      phone_number: '0712883401',
      grade: 12,
      stream: 'Social',
      is_active: true,
      active_device_id: 'IOS-IP13-7218D0',
      active_session_token: 'sess-demo-103',
      package_expires_at: daysFromNow(5),
      pending_packages: [],
      created_at: hoursAgo(38),
    },
    {
      id: 'st-104',
      full_name: 'Selamawit Girma',
      phone_number: '0934991205',
      grade: 11,
      stream: 'Natural',
      is_active: true,
      active_device_id: null,
      active_session_token: null,
      package_expires_at: null,
      pending_packages: [],
      created_at: hoursAgo(72),
    },
    {
      id: 'st-105',
      full_name: 'Yonas Bekele',
      phone_number: '0918774321',
      grade: 10,
      stream: null,
      is_active: true,
      active_device_id: 'AND-TEC-SPARK10-61B2',
      active_session_token: 'sess-demo-105',
      package_expires_at: daysFromNow(11),
      pending_packages: [],
      created_at: hoursAgo(96),
    },
    {
      id: 'st-106',
      full_name: 'Hanna Mekonnen',
      phone_number: '0941220987',
      grade: 12,
      stream: 'Social',
      is_active: true,
      active_device_id: 'AND-SM-A145F-19CC0A',
      active_session_token: 'sess-demo-106',
      package_expires_at: hoursAgo(48),
      pending_packages: [],
      created_at: hoursAgo(120),
    },
    {
      id: 'st-107',
      full_name: 'Biniam Tadesse',
      phone_number: '0913556789',
      grade: 9,
      stream: null,
      is_active: false,
      active_device_id: 'AND-INF-HOT30-88E1',
      active_session_token: 'sess-demo-107',
      package_expires_at: null,
      pending_packages: [],
      created_at: hoursAgo(150),
    },
    {
      id: 'st-108',
      full_name: 'Rahel Desta',
      phone_number: '0705441239',
      grade: 12,
      stream: 'Natural',
      is_active: true,
      active_device_id: 'AND-SM-S21-33A7F9',
      active_session_token: 'sess-demo-108',
      package_expires_at: daysFromNow(320),
      pending_packages: [],
      created_at: hoursAgo(190),
    },
    {
      id: 'st-109',
      full_name: 'Samuel Worku',
      phone_number: '0927114890',
      grade: 11,
      stream: 'Social',
      is_active: true,
      active_device_id: 'AND-RM-10C-55D211',
      active_session_token: 'sess-demo-109',
      package_expires_at: daysFromNow(14),
      pending_packages: [],
      created_at: hoursAgo(220),
    },
    {
      id: 'st-110',
      full_name: 'Meron Assefa',
      phone_number: '0912349012',
      grade: 12,
      stream: 'Natural',
      is_active: true,
      active_device_id: 'AND-TEC-CAMON20-02FF',
      active_session_token: 'sess-demo-110',
      package_expires_at: daysFromNow(28),
      pending_packages: [],
      created_at: hoursAgo(10),
    },
  ];

  const payments: PaymentSubmission[] = [
    {
      id: 'pay-201',
      student_id: 'st-101',
      student_name: 'Abebe Kebede',
      student_phone: '0911245890',
      grade: 12,
      stream: 'Natural',
      amount: 500,
      payment_method: 'Telebirr',
      transaction_ref: 'BLC9K4M210',
      package_name: '30-Day Full Entrance Access',
      duration_minutes: 43200,
      status: 'pending',
      telegram_file_id: 'demo_telebirr_201',
      receipt_image_url: null,
      rejection_reason: null,
      created_at: hoursAgo(16),
      reviewed_at: null,
    },
    {
      id: 'pay-202',
      student_id: 'st-104',
      student_name: 'Selamawit Girma',
      student_phone: '0934991205',
      grade: 11,
      stream: 'Natural',
      amount: 1200,
      payment_method: 'CBE Birr',
      transaction_ref: 'FT2635298812',
      package_name: 'Annual All-Subject Pass',
      duration_minutes: 525600,
      status: 'pending',
      telegram_file_id: 'demo_cbe_202',
      receipt_image_url: null,
      rejection_reason: null,
      created_at: hoursAgo(14),
      reviewed_at: null,
    },
    {
      id: 'pay-203',
      student_id: 'st-106',
      student_name: 'Hanna Mekonnen',
      student_phone: '0941220987',
      grade: 12,
      stream: 'Social',
      amount: 200,
      payment_method: 'Awash Bank',
      transaction_ref: 'AWB8834120',
      package_name: '7-Day Sprint Review',
      duration_minutes: 10080,
      status: 'pending',
      telegram_file_id: 'demo_awash_203',
      receipt_image_url: null,
      rejection_reason: null,
      created_at: hoursAgo(3),
      reviewed_at: null,
    },
    {
      id: 'pay-204',
      student_id: 'st-103',
      student_name: 'Dawit Tesfaye',
      student_phone: '0712883401',
      grade: 12,
      stream: 'Social',
      amount: 500,
      payment_method: 'Telebirr',
      transaction_ref: 'BLC9K5X004',
      package_name: '30-Day Full Entrance Access',
      duration_minutes: 43200,
      status: 'pending',
      telegram_file_id: 'demo_telebirr_204',
      receipt_image_url: null,
      rejection_reason: null,
      created_at: hoursAgo(1),
      reviewed_at: null,
    },
    {
      id: 'pay-205',
      student_id: 'st-110',
      student_name: 'Meron Assefa',
      student_phone: '0912349012',
      grade: 12,
      stream: 'Natural',
      amount: 500,
      payment_method: 'Telebirr',
      transaction_ref: 'BLC9K1R778',
      package_name: '30-Day Full Entrance Access',
      duration_minutes: 43200,
      status: 'approved',
      telegram_file_id: 'demo_telebirr_205',
      receipt_image_url: null,
      rejection_reason: null,
      created_at: hoursAgo(4),
      reviewed_at: hoursAgo(2),
    },
    {
      id: 'pay-206',
      student_id: 'st-108',
      student_name: 'Rahel Desta',
      student_phone: '0705441239',
      grade: 12,
      stream: 'Natural',
      amount: 1200,
      payment_method: 'Bank of Abyssinia',
      transaction_ref: 'BOA2291044',
      package_name: 'Annual All-Subject Pass',
      duration_minutes: 525600,
      status: 'approved',
      telegram_file_id: 'demo_boa_206',
      receipt_image_url: null,
      rejection_reason: null,
      created_at: hoursAgo(5),
      reviewed_at: hoursAgo(3),
    },
    {
      id: 'pay-207',
      student_id: 'st-102',
      student_name: 'Tigist Alemu',
      student_phone: '0923456712',
      grade: 12,
      stream: 'Natural',
      amount: 1200,
      payment_method: 'CBE Birr',
      transaction_ref: 'FT2634119002',
      package_name: 'Annual All-Subject Pass',
      duration_minutes: 525600,
      status: 'approved',
      telegram_file_id: 'demo_cbe_207',
      receipt_image_url: null,
      rejection_reason: null,
      created_at: hoursAgo(30),
      reviewed_at: hoursAgo(27),
    },
    {
      id: 'pay-208',
      student_id: 'st-109',
      student_name: 'Samuel Worku',
      student_phone: '0927114890',
      grade: 11,
      stream: 'Social',
      amount: 500,
      payment_method: 'Telebirr',
      transaction_ref: 'BLC8J9Q441',
      package_name: '30-Day Full Entrance Access',
      duration_minutes: 43200,
      status: 'approved',
      telegram_file_id: 'demo_telebirr_208',
      receipt_image_url: null,
      rejection_reason: null,
      created_at: hoursAgo(54),
      reviewed_at: hoursAgo(51),
    },
    {
      id: 'pay-209',
      student_id: 'st-107',
      student_name: 'Biniam Tadesse',
      student_phone: '0913556789',
      grade: 9,
      stream: null,
      amount: 150,
      payment_method: 'Telebirr',
      transaction_ref: 'BLC8H2Z100',
      package_name: '7-Day Sprint Review',
      duration_minutes: 10080,
      status: 'rejected',
      telegram_file_id: 'demo_telebirr_209',
      receipt_image_url: null,
      rejection_reason: 'Blurry or unreadable receipt screenshot',
      created_at: hoursAgo(80),
      reviewed_at: hoursAgo(75),
    },
  ];

  const contents: LearningContent[] = [
    {
      id: 'cnt-301',
      title: 'G12 Mathematics Unit 1: Sequence & Series',
      grade: 12,
      subject: 'Mathematics',
      unit: 1,
      stream: 'Natural',
      content_type: 'short_note',
      file_url: 'https://huggingface.co/datasets/schoolpage/ethio-concept-media/resolve/main/g12/math/u1-notes.pdf',
      description: 'Concise PDF summary with worked entrance examples',
      is_active: true,
      created_at: hoursAgo(400),
    },
    {
      id: 'cnt-302',
      title: 'G12 Mathematics Unit 1 Questions',
      grade: 12,
      subject: 'Mathematics',
      unit: 1,
      stream: 'Natural',
      content_type: 'question_json',
      file_url: 'https://huggingface.co/datasets/schoolpage/ethio-concept-media/resolve/main/g12/math/u1-q.json',
      description: '60 questions: 45 practice, 15 exam',
      is_active: true,
      created_at: hoursAgo(390),
    },
    {
      id: 'cnt-303',
      title: 'G12 Mathematics Unit 1 Video Walkthrough',
      grade: 12,
      subject: 'Mathematics',
      unit: 1,
      stream: 'Natural',
      content_type: 'video',
      file_url: 'https://huggingface.co/datasets/schoolpage/ethio-concept-media/resolve/main/g12/math/u1-video.mp4',
      description: '28 min lesson on arithmetic & geometric progressions',
      is_active: true,
      created_at: hoursAgo(385),
    },
    {
      id: 'cnt-304',
      title: 'G12 Physics Unit 2: Fluid Mechanics Questions',
      grade: 12,
      subject: 'Physics',
      unit: 2,
      stream: 'Natural',
      content_type: 'question_json',
      file_url: 'https://huggingface.co/datasets/schoolpage/ethio-concept-media/resolve/main/g12/physics/u2-q.json',
      description: '50 questions: 40 practice, 10 exam',
      is_active: true,
      created_at: hoursAgo(320),
    },
    {
      id: 'cnt-305',
      title: 'G12 Physics Unit 2 Video Lesson',
      grade: 12,
      subject: 'Physics',
      unit: 2,
      stream: 'Natural',
      content_type: 'video',
      file_url: 'https://huggingface.co/datasets/schoolpage/ethio-concept-media/resolve/main/g12/physics/u2-video.mp4',
      description: 'Bernoulli principle and pressure concepts',
      is_active: true,
      created_at: hoursAgo(310),
    },
    {
      id: 'cnt-306',
      title: 'G12 Chemistry Unit 1: Acid-Base Equilibria Notes',
      grade: 12,
      subject: 'Chemistry',
      unit: 1,
      stream: 'Natural',
      content_type: 'short_note',
      file_url: 'https://huggingface.co/datasets/schoolpage/ethio-concept-media/resolve/main/g12/chem/u1-notes.pdf',
      description: 'pH calculations, buffers, and titration curves',
      is_active: true,
      created_at: hoursAgo(290),
    },
    {
      id: 'cnt-307',
      title: 'G12 Chemistry Unit 1 Entrance Pack',
      grade: 12,
      subject: 'Chemistry',
      unit: 1,
      stream: 'Natural',
      content_type: 'entrance_json',
      file_url: 'https://huggingface.co/datasets/schoolpage/ethio-concept-media/resolve/main/g12/chem/u1-entrance.json',
      description: '80 questions: 50 practice, 30 exam',
      is_active: true,
      created_at: hoursAgo(280),
    },
    {
      id: 'cnt-308',
      title: 'G12 Biology Unit 3: Genetics & Inheritance',
      grade: 12,
      subject: 'Biology',
      unit: 3,
      stream: 'Natural',
      content_type: 'short_note',
      file_url: 'https://huggingface.co/datasets/schoolpage/ethio-concept-media/resolve/main/g12/bio/u3-notes.pdf',
      description: 'Mendelian genetics and DNA replication notes',
      is_active: true,
      created_at: hoursAgo(260),
    },
    {
      id: 'cnt-309',
      title: 'G12 Economics Unit 2: National Income',
      grade: 12,
      subject: 'Economics',
      unit: 2,
      stream: 'Social',
      content_type: 'question_json',
      file_url: 'https://huggingface.co/datasets/schoolpage/ethio-concept-media/resolve/main/g12/econ/u2-q.json',
      description: '45 questions: 45 practice, 0 exam',
      is_active: true,
      created_at: hoursAgo(240),
    },
    {
      id: 'cnt-310',
      title: 'G11 Mathematics Unit 1: Relations & Functions',
      grade: 11,
      subject: 'Mathematics',
      unit: 1,
      stream: 'Natural',
      content_type: 'short_note',
      file_url: 'https://huggingface.co/datasets/schoolpage/ethio-concept-media/resolve/main/g11/math/u1-notes.pdf',
      description: 'Domain, range, inverse and composite functions',
      is_active: true,
      created_at: hoursAgo(200),
    },
    {
      id: 'cnt-311',
      title: 'G11 Mathematics Unit 1 Practice Bank',
      grade: 11,
      subject: 'Mathematics',
      unit: 1,
      stream: 'Natural',
      content_type: 'question_json',
      file_url: 'https://huggingface.co/datasets/schoolpage/ethio-concept-media/resolve/main/g11/math/u1-q.json',
      description: '55 questions: 55 practice, 0 exam',
      is_active: true,
      created_at: hoursAgo(195),
    },
    {
      id: 'cnt-312',
      title: 'G10 English Unit 4: Reading Comprehension',
      grade: 10,
      subject: 'English',
      unit: 4,
      stream: null,
      content_type: 'short_note',
      file_url: 'https://huggingface.co/datasets/schoolpage/ethio-concept-media/resolve/main/g10/eng/u4-notes.pdf',
      description: 'Inference techniques and grammar review',
      is_active: true,
      created_at: hoursAgo(170),
    },
    {
      id: 'cnt-313',
      title: 'G9 Physics Unit 1: Vectors & Motion',
      grade: 9,
      subject: 'Physics',
      unit: 1,
      stream: null,
      content_type: 'question_json',
      file_url: 'https://huggingface.co/datasets/schoolpage/ethio-concept-media/resolve/main/g9/physics/u1-q.json',
      description: '40 questions: 40 practice, 0 exam',
      is_active: false,
      created_at: hoursAgo(150),
    },
  ];

  const leaderboard: SampleLeaderboardRow[] = [
    {
      id: 'lb-1',
      student_id: 'st-108',
      student_name: 'Rahel Desta',
      student_phone: '0705441239',
      stream: 'Natural',
      grade: 12,
      subject: 'Mathematics',
      score_percentage: 95.4,
      correct_count: 62,
      total_questions: 65,
      time_spent_seconds: 5120,
      created_at: hoursAgo(3),
    },
    {
      id: 'lb-2',
      student_id: 'st-102',
      student_name: 'Tigist Alemu',
      student_phone: '0923456712',
      stream: 'Natural',
      grade: 12,
      subject: 'Physics',
      score_percentage: 92.0,
      correct_count: 46,
      total_questions: 50,
      time_spent_seconds: 3980,
      created_at: hoursAgo(6),
    },
    {
      id: 'lb-3',
      student_id: 'st-101',
      student_name: 'Abebe Kebede',
      student_phone: '0911245890',
      stream: 'Natural',
      grade: 12,
      subject: 'Chemistry',
      score_percentage: 88.8,
      correct_count: 71,
      total_questions: 80,
      time_spent_seconds: 4860,
      created_at: hoursAgo(11),
    },
    {
      id: 'lb-4',
      student_id: 'st-103',
      student_name: 'Dawit Tesfaye',
      student_phone: '0712883401',
      stream: 'Social',
      grade: 12,
      subject: 'Economics',
      score_percentage: 87.5,
      correct_count: 70,
      total_questions: 80,
      time_spent_seconds: 4210,
      created_at: hoursAgo(15),
    },
    {
      id: 'lb-5',
      student_id: 'st-110',
      student_name: 'Meron Assefa',
      student_phone: '0912349012',
      stream: 'Natural',
      grade: 12,
      subject: 'Biology',
      score_percentage: 86.0,
      correct_count: 86,
      total_questions: 100,
      time_spent_seconds: 5340,
      created_at: hoursAgo(19),
    },
    {
      id: 'lb-6',
      student_id: 'st-106',
      student_name: 'Hanna Mekonnen',
      student_phone: '0941220987',
      stream: 'Social',
      grade: 12,
      subject: 'Geography',
      score_percentage: 82.0,
      correct_count: 82,
      total_questions: 100,
      time_spent_seconds: 5620,
      created_at: hoursAgo(27),
    },
    {
      id: 'lb-7',
      student_id: 'st-101',
      student_name: 'Abebe Kebede',
      student_phone: '0911245890',
      stream: 'Natural',
      grade: 12,
      subject: 'English',
      score_percentage: 79.2,
      correct_count: 95,
      total_questions: 120,
      time_spent_seconds: 6150,
      created_at: hoursAgo(33),
    },
    {
      id: 'lb-8',
      student_id: 'st-103',
      student_name: 'Dawit Tesfaye',
      student_phone: '0712883401',
      stream: 'Social',
      grade: 12,
      subject: 'History',
      score_percentage: 76.0,
      correct_count: 76,
      total_questions: 100,
      time_spent_seconds: 4990,
      created_at: hoursAgo(42),
    },
  ];

  const feedback: FeedbackReport[] = [
    {
      id: 'fb-1',
      student_id: 'st-102',
      student_name: 'Tigist Alemu',
      student_phone: '0923456712',
      grade: 12,
      subject: 'Physics',
      question_id: 'PHY-12-U2-019',
      reason: 'Possible incorrect answer key',
      details: 'Choice B gives 9.8 m/s² which matches Bernoulli equation reduction, but the key marks Choice C.',
      status: 'open',
      created_at: hoursAgo(2),
    },
    {
      id: 'fb-2',
      student_id: 'st-103',
      student_name: 'Dawit Tesfaye',
      student_phone: '0712883401',
      grade: 12,
      subject: 'Economics',
      question_id: 'ECO-12-U2-007',
      reason: 'Missing graph image',
      details: 'The question refers to Figure 2.1 for aggregate demand shift, but no diagram renders on Android.',
      status: 'open',
      created_at: hoursAgo(9),
    },
    {
      id: 'fb-3',
      student_id: 'st-108',
      student_name: 'Rahel Desta',
      student_phone: '0705441239',
      grade: 12,
      subject: 'Mathematics',
      question_id: 'MAT-12-U1-034',
      reason: 'Typo in equation exponent',
      details: 'The series formula shows 2^(n+1) instead of 2^(n-1) in the explanation step.',
      status: 'in_review',
      created_at: hoursAgo(26),
    },
    {
      id: 'fb-4',
      student_id: 'st-105',
      student_name: 'Yonas Bekele',
      student_phone: '0918774321',
      grade: 10,
      subject: 'English',
      question_id: null,
      reason: 'PDF note downloaded slowly',
      details: 'Unit 4 PDF took ~12 seconds on 3G; compressing images would help.',
      status: 'resolved',
      created_at: hoursAgo(64),
    },
  ];

  const questions: QuestionItem[] = [
    {
      id: 'q-1001',
      grade: 12,
      subject: 'Physics',
      unit: 3,
      stream: 'Natural',
      category: 'exam',
      exam_year: 2016,
      question_text:
        'A point charge of +4 μC is placed 0.2 m away from a charge of -2 μC in a vacuum. What is the magnitude of the electrostatic force between them? (k = 9 × 10⁹ N·m²/C²)',
      options: {
        A: '0.9 N',
        B: '1.8 N',
        C: '3.6 N',
        D: '7.2 N',
      },
      correct_answer: 'B',
      explanation:
        'Using Coulomb’s Law: F = k|q₁q₂|/r² = (9×10⁹ × 4×10⁻⁶ × 2×10⁻⁶) / (0.2)² = 0.072 / 0.04 = 1.8 N.',
      difficulty: 'medium',
      source_file: 'g12/physics/entrance-2016.json',
      created_at: hoursAgo(240),
    },
    {
      id: 'q-1002',
      grade: 12,
      subject: 'Mathematics',
      unit: 1,
      stream: 'Natural',
      category: 'exam',
      exam_year: 2016,
      question_text:
        'If the first term of an arithmetic progression is 5 and the 10th term is 32, what is the sum of the first 10 terms?',
      options: {
        A: '175',
        B: '185',
        C: '195',
        D: '210',
      },
      correct_answer: 'B',
      explanation:
        'S₁₀ = (n/2)(a₁ + a₁₀) = (10/2)(5 + 32) = 5 × 37 = 185.',
      difficulty: 'easy',
      source_file: 'g12/math/entrance-2016.json',
      created_at: hoursAgo(220),
    },
    {
      id: 'q-1003',
      grade: 12,
      subject: 'Chemistry',
      unit: 1,
      stream: 'Natural',
      category: 'exam',
      exam_year: 2015,
      question_text:
        'What is the pH of a 0.001 M aqueous solution of HCl at 25°C?',
      options: {
        A: '1.0',
        B: '2.0',
        C: '3.0',
        D: '11.0',
      },
      correct_answer: 'C',
      explanation:
        'HCl is a strong acid that dissociates completely, so [H⁺] = 10⁻³ M. pH = -log₁₀(10⁻³) = 3.0.',
      difficulty: 'easy',
      source_file: 'g12/chemistry/entrance-2015.json',
      created_at: hoursAgo(200),
    },
    {
      id: 'q-1004',
      grade: 12,
      subject: 'Biology',
      unit: 4,
      stream: 'Natural',
      category: 'exam',
      exam_year: 2016,
      question_text:
        'Which enzyme is responsible for unwinding the DNA double helix at the replication fork?',
      options: {
        A: 'DNA ligase',
        B: 'DNA helicase',
        C: 'DNA polymerase III',
        D: 'RNA primase',
      },
      correct_answer: 'B',
      explanation:
        'DNA helicase breaks hydrogen bonds between complementary nitrogenous bases to unwind the double helix during replication.',
      difficulty: 'easy',
      source_file: 'g12/biology/entrance-2016.json',
      created_at: hoursAgo(180),
    },
    {
      id: 'q-1005',
      grade: 12,
      subject: 'Economics',
      unit: 2,
      stream: 'Social',
      category: 'exam',
      exam_year: 2015,
      question_text:
        'When the price elasticity of demand for a good is greater than 1 (|Ed| > 1), demand is classified as:',
      options: {
        A: 'Perfectly inelastic',
        B: 'Inelastic',
        C: 'Unitary elastic',
        D: 'Elastic',
      },
      correct_answer: 'D',
      explanation:
        'A good has elastic demand when the percentage change in quantity demanded exceeds the percentage change in price (|Ed| > 1).',
      difficulty: 'easy',
      source_file: 'g12/economics/entrance-2015.json',
      created_at: hoursAgo(160),
    },
    {
      id: 'q-1006',
      grade: 12,
      subject: 'English',
      unit: 2,
      stream: 'Common',
      category: 'exam',
      exam_year: 2016,
      question_text:
        'Had Selam studied harder during the semester, she _______ the national entrance examination with distinction.',
      options: {
        A: 'will pass',
        B: 'would pass',
        C: 'would have passed',
        D: 'passed',
      },
      correct_answer: 'C',
      explanation:
        'This is a Type 3 (inverted) conditional referring to an unreal past condition, so the main clause uses "would have + past participle".',
      difficulty: 'medium',
      source_file: 'g12/english/entrance-2016.json',
      created_at: hoursAgo(140),
    },
    {
      id: 'q-1007',
      grade: 12,
      subject: 'History',
      unit: 5,
      stream: 'Social',
      category: 'practice',
      exam_year: null,
      question_text:
        'The Battle of Adwa, where Ethiopian forces decisively defeated the Italian army, took place in:',
      options: {
        A: 'March 1889',
        B: 'March 1896',
        C: 'May 1936',
        D: 'May 1941',
      },
      correct_answer: 'B',
      explanation:
        'The Battle of Adwa occurred on March 1, 1896 (Yekatit 23, 1888 E.C.), safeguarding Ethiopia’s sovereignty.',
      difficulty: 'easy',
      source_file: 'g12/history/u5-practice.json',
      created_at: hoursAgo(110),
    },
    {
      id: 'q-1008',
      grade: 11,
      subject: 'Physics',
      unit: 2,
      stream: 'Natural',
      category: 'practice',
      exam_year: null,
      question_text:
        'A projectile is launched horizontally from a 45 m high cliff with speed 20 m/s. Ignoring air resistance, how long does it take to hit the ground? (g = 10 m/s²)',
      options: {
        A: '2 s',
        B: '3 s',
        C: '4.5 s',
        D: '9 s',
      },
      correct_answer: 'B',
      explanation:
        'Vertical displacement: h = ½gt² → 45 = 5t² → t² = 9 → t = 3 s.',
      difficulty: 'medium',
      source_file: 'g11/physics/u2-practice.json',
      created_at: hoursAgo(90),
    },
  ];

  return {students, payments, contents, leaderboard, feedback, questions};
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function renderSampleReceiptSvg(payment: PaymentSubmission | undefined, fileId: string): string {
  const provider = escapeXml(payment?.payment_method || 'Telebirr');
  const amount = escapeXml(`${Number(payment?.amount || 500).toLocaleString('en-US')}.00 ETB`);
  const ref = escapeXml(payment?.transaction_ref || fileId.replace(/^demo_/, '').toUpperCase());
  const sender = escapeXml(payment?.student_name || 'Sample Student');
  const phone = escapeXml(payment?.student_phone || '0911245890');
  const pkg = escapeXml(payment?.package_name || '30-Day Full Entrance Access');
  const dateStr = escapeXml(
    payment?.created_at
      ? new Date(payment.created_at).toLocaleString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      : new Date().toLocaleDateString('en-US')
  );

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="540" height="720" viewBox="0 0 540 720">
  <rect width="540" height="720" fill="#F1F5F9"/>
  <rect x="30" y="30" width="480" height="660" rx="20" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="2"/>
  <rect x="30" y="30" width="480" height="128" rx="20" fill="#0F172A"/>
  <rect x="30" y="138" width="480" height="20" fill="#0F172A"/>
  <circle cx="270" cy="82" r="24" fill="#10B981"/>
  <path d="M258 82 L266 90 L282 74" fill="none" stroke="#FFFFFF" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  <text x="270" y="134" font-family="system-ui, -apple-system, sans-serif" font-size="18" font-weight="700" fill="#F8FAFC" text-anchor="middle">${provider} Payment Receipt</text>

  <text x="270" y="210" font-family="system-ui, sans-serif" font-size="13" fill="#64748B" text-anchor="middle">TOTAL PAID</text>
  <text x="270" y="252" font-family="monospace" font-size="34" font-weight="700" fill="#0F172A" text-anchor="middle">${amount}</text>

  <line x1="62" y1="286" x2="478" y2="286" stroke="#E2E8F0" stroke-dasharray="6 6" stroke-width="2"/>

  <text x="66" y="330" font-family="system-ui, sans-serif" font-size="13" fill="#64748B">Status</text>
  <text x="474" y="330" font-family="system-ui, sans-serif" font-size="14" font-weight="700" fill="#059669" text-anchor="end">Completed</text>

  <text x="66" y="376" font-family="system-ui, sans-serif" font-size="13" fill="#64748B">Transaction ID</text>
  <text x="474" y="376" font-family="monospace" font-size="14" font-weight="600" fill="#0F172A" text-anchor="end">${ref}</text>

  <text x="66" y="422" font-family="system-ui, sans-serif" font-size="13" fill="#64748B">Payer Name</text>
  <text x="474" y="422" font-family="system-ui, sans-serif" font-size="14" font-weight="600" fill="#0F172A" text-anchor="end">${sender}</text>

  <text x="66" y="468" font-family="system-ui, sans-serif" font-size="13" fill="#64748B">Phone Number</text>
  <text x="474" y="468" font-family="monospace" font-size="14" fill="#0F172A" text-anchor="end">${phone}</text>

  <text x="66" y="514" font-family="system-ui, sans-serif" font-size="13" fill="#64748B">Recipient</text>
  <text x="474" y="514" font-family="system-ui, sans-serif" font-size="14" font-weight="600" fill="#0F172A" text-anchor="end">Ethio Concept Center</text>

  <text x="66" y="560" font-family="system-ui, sans-serif" font-size="13" fill="#64748B">Package</text>
  <text x="474" y="560" font-family="system-ui, sans-serif" font-size="13" font-weight="600" fill="#0F172A" text-anchor="end">${pkg}</text>

  <text x="66" y="606" font-family="system-ui, sans-serif" font-size="13" fill="#64748B">Timestamp</text>
  <text x="474" y="606" font-family="monospace" font-size="13" fill="#334155" text-anchor="end">${dateStr}</text>

  <rect x="66" y="636" width="408" height="34" rx="8" fill="#FEF3C7"/>
  <text x="270" y="658" font-family="system-ui, sans-serif" font-size="11" font-weight="600" fill="#92400E" text-anchor="middle">SAMPLE PREVIEW RECEIPT — DEMO DATA MODE</text>
</svg>`;
}
