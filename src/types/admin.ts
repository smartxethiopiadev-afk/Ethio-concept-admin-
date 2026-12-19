export type AdminTab =
  | 'overview'
  | 'payments'
  | 'students'
  | 'contents'
  | 'leaderboard'
  | 'feedback'
  | 'settings';

export interface AuthStatus {
  hasEnvPassword: boolean;
  isClaimed: boolean;
  demoMode: boolean;
  integrations: {
    supabase: boolean;
    telegram: boolean;
    huggingface: boolean;
  };
}

export interface DailyTrendPoint {
  date: string;
  label: string;
  revenueEtb: number;
  signups: number;
}

export interface DashboardStats {
  totalStudents: number;
  newStudents24h: number;
  activeSubscriptions: number;
  freeOrExpiredTiers: number;
  pendingPayments: number;
  overduePayments12h: number;
  approvedPaymentsTotal: number;
  todayRevenueEtb: number;
  totalRevenueEtb: number;
  contentCounts: {
    short_note: number;
    question_json: number;
    entrance_json: number;
    video: number;
    total: number;
  };
}

export interface PaymentSubmission {
  id: string;
  student_id: string | null;
  student_name: string;
  student_phone: string;
  grade: number | null;
  stream: string | null;
  amount: number;
  payment_method: string | null;
  transaction_ref: string | null;
  package_name: string | null;
  duration_minutes: number | null;
  status: 'pending' | 'approved' | 'rejected' | string;
  telegram_file_id: string | null;
  receipt_image_url: string | null;
  rejection_reason: string | null;
  created_at: string;
  reviewed_at: string | null;
}

export interface StudentRecord {
  id: string;
  full_name: string;
  phone_number: string;
  grade: number | null;
  stream: string | null;
  is_active: boolean;
  active_device_id: string | null;
  active_session_token: string | null;
  package_expires_at: string | null;
  pending_packages: unknown[] | null;
  created_at: string;
}

export interface LearningContent {
  id: string;
  title: string;
  grade: number;
  subject: string;
  unit: number;
  stream: string | null;
  content_type: 'short_note' | 'question_json' | 'entrance_json' | 'video' | string;
  file_url: string;
  description: string | null;
  is_active: boolean;
  created_at: string;
  parsed_questions?: {
    total: number;
    practice: number;
    exam: number;
  } | null;
}

export interface LeaderboardEntry {
  rank: number;
  id: string;
  student_id: string | null;
  student_name: string;
  student_phone: string;
  stream: string | null;
  subject: string;
  score_percentage: number;
  correct_count: number;
  total_questions: number;
  time_spent_seconds: number;
  created_at: string;
}

export interface FeedbackReport {
  id: string;
  student_id: string | null;
  student_name: string;
  student_phone: string;
  grade: number | null;
  subject: string | null;
  question_id: string | null;
  reason: string;
  details: string | null;
  status: 'open' | 'in_review' | 'resolved' | string;
  created_at: string;
}
