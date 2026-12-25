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
  | 'questions'
  | 'contents'
  | 'leaderboard'
  | 'feedback'
  | 'playstore'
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
    huggingfaceRepo?: string | null;
    email: boolean;
    emailProvider?: 'gmail' | 'resend' | null;
    playstore?: boolean;
    playstorePackage?: string | null;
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

export interface PaymentDuplicateMatch {
  id: string;
  student_id: string | null;
  student_name: string;
  student_phone: string;
  amount: number;
  payment_method: string | null;
  transaction_ref: string | null;
  package_name: string | null;
  status: string;
  telegram_file_id: string | null;
  receipt_image_url: string | null;
  created_at: string;
  reviewed_at: string | null;
}

export interface PaymentDuplicateInfo {
  matchType: 'tx_ref' | 'sha256' | 'perceptual';
  similarityPct: number;
  distance?: number;
  isApprovedMatch: boolean;
  matchedPayment: PaymentDuplicateMatch;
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
  receipt_sha256?: string | null;
  receipt_dhash?: string | null;
  approved_by?: string | null;
  duplicate_override_reason?: string | null;
  duplicate_info?: PaymentDuplicateInfo | null;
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
  unit_number: number;
  part_number: number;
  stream: string | null;
  video_type?: string | null;
  content_type:
    | 'short_note'
    | 'question_json'
    | 'entrance_json'
    | 'video'
    | 'motivation'
    | 'how_to_start'
    | string;
  file_url: string;
  pdf_url?: string | null;
  questions_url?: string | null;
  video_url?: string | null;
  play_link?: string | null;
  download_url?: string | null;
  youtube_video_id?: string | null;
  thumbnail_url?: string | null;
  cover_image_url?: string | null;
  duration_text?: string | null;
  order_index?: number | null;
  summary?: string | null;
  description: string | null;
  is_active: boolean;
  created_at: string;
  updated_at?: string | null;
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
  unit_number?: number | null;
  question_id: string | null;
  reason: string;
  details: string | null;
  status: 'pending' | 'open' | 'in_review' | 'resolved' | string;
  created_at: string;
}

export interface QuestionItem {
  id: string;
  grade: number;
  subject: string;
  unit: number;
  stream: string | null;
  category: 'practice' | 'exam' | 'quiz' | string;
  question_type?: 'multiple_choice' | 'true_false' | 'fill_blank' | string;
  exam_year: number | null;
  question_text: string;
  options: {
    A: string;
    B: string;
    C: string;
    D: string;
  };
  correct_answer: 'A' | 'B' | 'C' | 'D' | string;
  explanation: string | null;
  difficulty: 'easy' | 'medium' | 'hard' | string;
  source_file?: string | null;
  content_id?: string | null;
  content_title?: string | null;
  item_index?: number | null;
  created_at: string;
  updated_at?: string | null;
}

export interface QuestionPackSummary {
  id: string;
  title: string;
  grade: number;
  subject: string;
  unit_number: number;
  part_number: number;
  stream: string;
  content_type: 'question_json' | 'entrance_json' | string;
  questions_url: string;
  hf_path?: string | null;
  total: number;
  practice: number;
  exam: number;
  is_active: boolean;
  onHuggingFace: boolean;
  loadError?: string | null;
}

export interface GradeQuestionSummary {
  grade: number;
  total: number;
  practice: number;
  exam: number;
  packsCount: number;
  subjectsCount: number;
  coveredUnits?: number;
}

export interface QuestionUnitStat {
  grade: number;
  subject: string;
  unit: number;
  total: number;
  practice: number;
  exam: number;
  quiz: number;
  packsCount: number;
}

export interface HuggingFaceFileStat {
  path: string;
  hfPath?: string | null;
  url: string;
  size: number | null;
  fileKind: 'question_json' | 'entrance_json' | 'short_note' | 'video' | 'other';
  grade: number | null;
  subject: string | null;
  unit_number: number | null;
  part_number: number | null;
  total: number;
  practice: number;
  exam: number;
  inDatabase: boolean;
  dbContentId?: string | null;
  dbTitle?: string | null;
  onHuggingFace: boolean;
  status: 'ok' | 'error' | 'linked';
  error?: string | null;
}

export interface HuggingFaceUnitBreakdown {
  key: string;
  grade: number;
  subject: string;
  unit_number: number;
  totalQuestions: number;
  practiceCount: number;
  examCount: number;
  shortNotesCount: number;
  videosCount: number;
  dbLinkedCount: number;
  hfUnlinkedCount: number;
}

export interface HuggingFaceOverview {
  repo: string;
  hasWriteToken: boolean;
  repoReachable: boolean;
  repoError?: string | null;
  totalFiles: number;
  totalJsonFiles: number;
  linkedCount: number;
  unlinkedCount: number;
  totalQuestions: number;
  practiceCount: number;
  examCount: number;
  dbLinkedQuestions: number;
  unlinkedQuestions: number;
  checkedAt: string;
  files: HuggingFaceFileStat[];
  unitBreakdown: HuggingFaceUnitBreakdown[];
}

export interface PlayStoreReview {
  reviewId: string;
  authorName: string;
  starRating: number;
  text: string;
  title?: string | null;
  language?: string | null;
  appVersionName?: string | null;
  appVersionCode?: number | null;
  device?: string | null;
  androidOsVersion?: number | null;
  thumbsUpCount?: number;
  thumbsDownCount?: number;
  lastModified: string | null;
  developerReply?: {
    text: string;
    lastModified: string | null;
  } | null;
}

export interface PlayStoreTrackRelease {
  name: string;
  status: string;
  versionCodes: string[];
  userFraction?: number | null;
  releaseNotes: Array<{language: string; text: string}>;
}

export interface PlayStoreTrack {
  track: string;
  releases: PlayStoreTrackRelease[];
}

export interface PlayStoreInstallPoint {
  date: string;
  dailyDeviceInstalls: number;
  dailyUserInstalls: number;
  dailyUserUninstalls: number;
  activeDeviceInstalls: number;
  totalUserInstalls: number;
}

export interface PlayStoreListing {
  language: string;
  title: string;
  shortDescription: string;
  fullDescription: string;
}

export interface PlayStoreOverview {
  configured: boolean;
  packageName: string | null;
  hasServiceAccount: boolean;
  hasGcsBucket: boolean;
  storeUrl: string | null;
  checkedAt: string;
  error?: string | null;
  warnings?: string[];
  summary?: {
    averageRating: number | null;
    totalReviews: number;
    repliedCount: number;
    unrepliedCount: number;
    starDistribution: Record<string, number>;
    latestProductionVersion: string | null;
    latestProductionStatus: string | null;
    latestProductionRollout: number | null;
    totalUserInstalls: number | null;
    activeDeviceInstalls: number | null;
    last30dUserInstalls: number | null;
    last30dUninstalls: number | null;
    reportMonth: string | null;
  };
  listing?: PlayStoreListing | null;
  tracks?: PlayStoreTrack[];
  reviews?: PlayStoreReview[];
  installs?: PlayStoreInstallPoint[];
}

export interface QuestionLinkCheckResponse {
  ok: boolean;
  resolvedUrl: string;
  total: number;
  practice: number;
  exam: number;
  description: string;
  detectedUnits?: number[];
  detectedGrade?: number | null;
  detectedSubject?: string | null;
  detectedStream?: string | null;
  detectedContentType?: 'question_json' | 'entrance_json';
  detectedExamYear?: string | null;
  detectedTitle?: string | null;
  types: {
    mcq: number;
    trueFalse: number;
    fillBlank: number;
  };
  sample: Array<{
    question_text: string;
    question_type: 'multiple_choice' | 'true_false' | 'fill_blank' | string;
    category: string;
    correct_answer: string;
    options: {A: string; B: string; C: string; D: string};
  }>;
}

export interface QuestionLinkBatchCheckResult
  extends Partial<QuestionLinkCheckResponse> {
  url: string;
  ok: boolean;
  error?: string;
}

export interface ContentAuditItem {
  id: string;
  content_type: 'short_note' | 'question_json' | 'entrance_json' | 'video' | string;
  grade: number;
  stream: string;
  subject: string;
  unit_number: number;
  part_number: number;
  title: string;
  url: string;
  description: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface DuplicateContentGroup {
  key: string;
  content_type: 'short_note' | 'question_json' | 'entrance_json' | 'video' | string;
  grade: number;
  subject: string;
  unit_number: number;
  stream: string;
  count: number;
  recommendedKeepId: string;
  extraIds: string[];
  items: ContentAuditItem[];
}

export interface ContentCompatibilityIssue {
  id: string;
  issueType:
    | 'grade_9_11_entrance'
    | 'missing_questions_url'
    | 'missing_pdf_url'
    | 'inactive_item'
    | 'civics_subject_name'
    | 'ict_subject_name'
    | 'entrance_stream_mismatch';
  severity: 'high' | 'medium';
  title: string;
  reason: string;
  fixLabel: string;
  item: ContentAuditItem;
  patch: Record<string, unknown>;
}

export interface ContentAuditResponse {
  configured: boolean;
  demoMode?: boolean;
  summary: {
    totalRows: number;
    duplicateGroupCount: number;
    totalExtraDuplicates: number;
    shortNoteDuplicateGroups: number;
    questionDuplicateGroups: number;
    entranceDuplicateGroups: number;
    videoDuplicateGroups: number;
    issueCount: number;
  };
  duplicateGroups: DuplicateContentGroup[];
  issues: ContentCompatibilityIssue[];
}


