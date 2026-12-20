export type AdminRole =
  | 'super_admin'
  | 'code_admin'
  | 'finance_admin'
  | 'support_admin';

export type AdminTab =
  | 'overview'
  | 'analytics'
  | 'payments'
  | 'students'
  | 'contents'
  | 'leaderboard'
  | 'feedback'
  | 'team'
  | 'settings';

export interface AdminSessionUser {
  id: string;
  email: string;
  fullName: string;
  role: AdminRole;
  assignedModules: AdminTab[];
  workScope?: string | null;
}

export interface AdminMember {
  id: string;
  email: string;
  full_name: string;
  role: AdminRole;
  assigned_modules: AdminTab[];
  work_scope: string | null;
  is_active: boolean;
  invited_by: string | null;
  last_login_at: string | null;
  created_at: string;
}

export interface AdminInvite {
  id: string;
  email: string;
  full_name: string;
  role: AdminRole;
  assigned_modules: AdminTab[];
  work_scope: string | null;
  status: 'pending' | 'accepted' | 'revoked' | 'expired' | string;
  invited_by: string;
  expires_at: string;
  accepted_at: string | null;
  created_at: string;
}

export interface AuthStatus {
  hasEnvPassword: boolean;
  isClaimed: boolean;
  demoMode: boolean;
  emailConfigured: boolean;
  emailProvider?: 'gmail' | 'resend' | null;
  integrations: {
    supabase: boolean;
    telegram: boolean;
    huggingface: boolean;
    email: boolean;
    emailProvider?: 'gmail' | 'resend' | null;
  };
}

export interface DailyTrendPoint {
  date: string;
  label: string;
  revenueEtb: number;
  signups: number;
  paymentsCount?: number;
}

export interface AnalyticsData {
  rangeDays: number;
  kpis: {
    approvalRate: number;
    activeSubRate: number;
    avgOrderEtb: number;
    avgExamScore: number;
    totalRevenueEtb: number;
    totalPayments: number;
    totalStudents: number;
  };
  timeline: Array<{
    date: string;
    label: string;
    revenueEtb: number;
    signups: number;
    approvedCount: number;
  }>;
  paymentMethods: Array<{
    name: string;
    count: number;
    amountEtb: number;
  }>;
  paymentStatuses: Array<{
    name: string;
    count: number;
    color: string;
  }>;
  studentsByGrade: Array<{
    grade: string;
    Natural: number;
    Social: number;
    Common: number;
    total: number;
  }>;
  contentBreakdown: Array<{
    name: string;
    active: number;
    inactive: number;
  }>;
  examBySubject: Array<{
    subject: string;
    avgScore: number;
    attempts: number;
  }>;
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
