import 'dotenv/config';
import express from 'express';
import type {Request, Response, NextFunction} from 'express';
import crypto from 'crypto';
import {createClient} from '@supabase/supabase-js';
import type {SupabaseClient} from '@supabase/supabase-js';
import {
  createInitialSampleStore,
  renderSampleReceiptSvg,
  type SampleStore,
} from './sampleData.ts';
import {
  VALID_MODULES,
  VALID_ROLES,
  createInitialSampleTeam,
  defaultModulesForRole,
  generateInviteToken,
  getEmailProvider,
  hashInviteToken,
  hashPassword,
  isValidEmail,
  sanitizeAdminUser,
  sanitizeInvite,
  sanitizeModules,
  sendInvitationEmail,
  sendTestEmail,
  verifyPasswordHash,
  type StoredAdminInvite,
  type StoredAdminUser,
} from './teamAuth.ts';
import type {
  AdminRole,
  AdminSessionUser,
  AdminTab,
  HuggingFaceFileStat,
  HuggingFaceOverview,
  QuestionItem,
} from '../src/types/admin.ts';

// Per-process random fallback only when zero server secrets exist
const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  const jwt = (process.env.JWT_SECRET || '').trim();
  if (jwt) return jwt;
  const seed = (
    process.env.ADMIN_SECRET_PASSWORD ||
    process.env.ADMIN_PASSWORD ||
    process.env.ADMIN_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim();
  if (seed) {
    return crypto
      .createHash('sha256')
      .update(`ethio-concept-admin-session:${seed}`)
      .digest('hex');
  }
  return EPHEMERAL_SECRET;
}

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const INVITE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours max (expires immediately after first use)

// In-memory first-run claimed password hash (used only when ADMIN_SECRET_PASSWORD is unset)
let claimedCredential: {salt: string; hash: string} | null = null;

// In-memory sample data store (used only when Supabase secrets are not configured)
let sampleStore: SampleStore = createInitialSampleStore();

// In-memory team/invite fallback store (used in demo mode or when admin tables are not yet migrated)
const initialTeam = createInitialSampleTeam();
let sampleTeamUsers: StoredAdminUser[] = initialTeam.users;
let sampleTeamInvites: StoredAdminInvite[] = initialTeam.invites;

// Simple sliding-window brute-force limiter for auth endpoints
const loginAttempts = new Map<string, {count: number; resetAt: number}>();

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.ip || 'unknown';
}

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (!rec || now > rec.resetAt) return true;
  return rec.count < 15;
}

function recordFailedAttempt(ip: string): void {
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (!rec || now > rec.resetAt) {
    loginAttempts.set(ip, {count: 1, resetAt: now + 15 * 60 * 1000});
  } else {
    rec.count += 1;
  }
}

function clearFailedAttempts(ip: string): void {
  loginAttempts.delete(ip);
}

function getAdminEnvPassword(): string {
  return (
    process.env.ADMIN_SECRET_PASSWORD ||
    process.env.ADMIN_PASSWORD ||
    process.env.ADMIN_SECRET ||
    ''
  ).trim();
}

function getIntegrationsStatus() {
  const supabaseUrl = (process.env.SUPABASE_URL || '').trim();
  const supabaseKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const tgToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const hfToken = (process.env.HF_TOKEN || '').trim();
  const hfRepo = (process.env.HF_DATASET_REPO || '').trim() || null;
  const emailProvider = getEmailProvider();
  return {
    supabase: Boolean(supabaseUrl && supabaseKey),
    telegram: Boolean(tgToken),
    huggingface: Boolean(hfToken),
    huggingfaceRepo: hfRepo,
    email: Boolean(emailProvider),
    emailProvider,
  };
}

function getSupabase(): SupabaseClient | null {
  const url = (process.env.SUPABASE_URL || '').trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

function formatServerError(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  if (err && typeof err === 'object') {
    const rec = err as {
      message?: unknown;
      code?: unknown;
      details?: unknown;
      hint?: unknown;
      error?: unknown;
    };
    const parts: string[] = [];
    if (typeof rec.message === 'string' && rec.message.trim()) {
      parts.push(rec.message.trim());
    } else if (typeof rec.error === 'string' && rec.error.trim()) {
      parts.push(rec.error.trim());
    }
    if (typeof rec.code === 'string' && rec.code.trim()) {
      parts.push(`[${rec.code.trim()}]`);
    }
    if (typeof rec.hint === 'string' && rec.hint.trim()) {
      parts.push(`Hint: ${rec.hint.trim()}`);
    } else if (typeof rec.details === 'string' && rec.details.trim()) {
      parts.push(rec.details.trim());
    }
    if (parts.length > 0) return parts.join(' ');
    try {
      const json = JSON.stringify(err);
      if (json && json !== '{}') return `${fallback}: ${json}`;
    } catch {
      // ignore
    }
  }
  if (typeof err === 'string' && err.trim()) {
    return err.trim();
  }
  return fallback;
}

function getSuperAdminSessionUser(): AdminSessionUser {
  return {
    id: 'master-super-admin',
    email: 'superadmin@ethioconcept.org',
    fullName: 'Super Admin',
    role: 'super_admin',
    assignedModules: [...VALID_MODULES],
    workScope: 'Full system ownership & team management',
  };
}

function signToken(user: AdminSessionUser): {token: string; expiresAt: number} {
  const expiresAt = Date.now() + TOKEN_TTL_MS;
  const payloadObj = {
    sub: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    assignedModules: user.assignedModules,
    workScope: user.workScope || null,
    iat: Date.now(),
    exp: expiresAt,
    jti: crypto.randomBytes(12).toString('hex'),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payloadB64)
    .digest('base64url');
  return {token: `${payloadB64}.${sig}`, expiresAt};
}

function verifyToken(
  token: string
): {valid: boolean; expiresAt?: number; user?: AdminSessionUser} {
  const parts = token.split('.');
  if (parts.length !== 2) return {valid: false};
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return {valid: false};

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payloadB64)
    .digest();
  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(sigB64, 'base64url');
  } catch {
    return {valid: false};
  }
  if (
    expectedSig.length !== providedSig.length ||
    !crypto.timingSafeEqual(expectedSig, providedSig)
  ) {
    return {valid: false};
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as {
      exp?: number;
      sub?: string;
      email?: string;
      fullName?: string;
      role?: AdminRole;
      assignedModules?: AdminTab[];
      workScope?: string | null;
    };
    if (typeof parsed.exp !== 'number' || parsed.exp <= Date.now()) {
      return {valid: false};
    }
    const role: AdminRole = VALID_ROLES.includes(parsed.role as AdminRole)
      ? (parsed.role as AdminRole)
      : 'super_admin';
    const user: AdminSessionUser = {
      id: parsed.sub || 'master-super-admin',
      email: parsed.email || 'superadmin@ethioconcept.org',
      fullName: parsed.fullName || 'Super Admin',
      role,
      assignedModules: Array.isArray(parsed.assignedModules)
        ? parsed.assignedModules
        : defaultModulesForRole(role),
      workScope: parsed.workScope || null,
    };
    return {valid: true, expiresAt: parsed.exp, user};
  } catch {
    return {valid: false};
  }
}

interface AuthedRequest extends Request {
  adminUser?: AdminSessionUser;
}

function requireAdminAuth(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({error: 'Authentication required.'});
    return;
  }
  const token = authHeader.slice(7).trim();
  const check = verifyToken(token);
  if (!check.valid || !check.user) {
    res.status(401).json({error: 'Session expired or invalid.'});
    return;
  }
  (req as AuthedRequest).adminUser = check.user;
  next();
}

function requireSuperAdmin(req: Request, res: Response, next: NextFunction): void {
  const user = (req as AuthedRequest).adminUser;
  if (!user || user.role !== 'super_admin') {
    res.status(403).json({
      error: 'Super Admin permission is required for this action.',
    });
    return;
  }
  next();
}

function requireModuleAccess(moduleId: AdminTab) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const user = (req as AuthedRequest).adminUser;
    if (!user) {
      res.status(401).json({error: 'Authentication required.'});
      return;
    }
    if (
      user.role === 'super_admin' ||
      user.assignedModules.includes(moduleId) ||
      (moduleId === 'questions' && user.assignedModules.includes('contents'))
    ) {
      next();
      return;
    }
    res.status(403).json({
      error: `Your role (${user.role}) does not have access to ${moduleId}.`,
    });
  };
}

function getRequestBaseOrigin(req: Request): string {
  const appUrl = (process.env.APP_URL || '').trim();
  if (appUrl) {
    try {
      return new URL(appUrl).origin;
    } catch {
      // fall through
    }
  }
  const vercelUrl = (process.env.VERCEL_URL || '').trim();
  if (vercelUrl) {
    return `https://${vercelUrl}`;
  }
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
    .split(',')[0]
    .trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  return host ? `${proto}://${host}` : 'http://localhost:3000';
}

function isMissingTableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as {code?: string; message?: string};
  return (
    e.code === '42P01' ||
    e.code === 'PGRST205' ||
    Boolean(e.message && /relation .* does not exist|Could not find the table/i.test(e.message))
  );
}

function timingSafePasswordMatch(input: string, secret: string): boolean {
  const a = crypto.createHash('sha256').update(input).digest();
  const b = crypto.createHash('sha256').update(secret).digest();
  return crypto.timingSafeEqual(a, b);
}

function parseQuestionCounts(description: string | null | undefined) {
  if (!description) return null;
  const fullMatch = description.match(
    /(\d+)\s*questions?\s*:\s*(\d+)\s*practice\s*,\s*(\d+)\s*exam/i
  );
  if (fullMatch) {
    return {
      total: Number(fullMatch[1]),
      practice: Number(fullMatch[2]),
      exam: Number(fullMatch[3]),
    };
  }
  const simpleMatch = description.match(/(\d+)\s*questions?/i);
  if (simpleMatch) {
    const total = Number(simpleMatch[1]);
    return {total, practice: total, exam: 0};
  }
  return null;
}

function formatPackageLabel(
  packageType: unknown,
  grade: unknown
): string {
  const raw = String(packageType ?? '').trim();
  const p = raw.toLowerCase();
  const g = grade ?? '';
  if (p === 'pkg_all_grades' || p.includes('all_grades')) {
    return 'All Grades VIP (9–12)';
  }
  if (p === 'pkg_exam_12') return 'Grade 12 Entrance Exam (All)';
  if (p === 'pkg_exam_12_natural') return 'Grade 12 Exam (Natural)';
  if (p === 'pkg_exam_12_social') return 'Grade 12 Exam (Social)';
  if (p === 'pkg_note_all') return 'All Grades Short Notes';
  if (p === 'pkg_quiz_all') return 'All Grades Quiz Bank';
  if (p.endsWith('_note')) return `Short Note (${raw})`;
  if (p.endsWith('_quiz')) return `Quiz Bank (${raw})`;
  if (p.startsWith('pkg_grade_')) return `Grade ${g} Full Package`;
  return raw || (g ? `Grade ${g} Package` : 'Package');
}

function formatPaymentMethodLabel(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return 'Telegram Receipt';
  const lower = s.toLowerCase();
  if (lower === 'telegram_receipt' || lower === 'telegram') return 'Telegram Receipt';
  if (lower === 'telebirr') return 'Telebirr';
  if (lower === 'cbe_birr' || lower === 'cbebirr') return 'CBE Birr';
  if (lower === 'cbe' || lower === 'commercial_bank') return 'CBE Bank';
  if (lower === 'abyssinia' || lower === 'boa') return 'Bank of Abyssinia';
  if (lower === 'awash') return 'Awash Bank';
  if (lower === 'chapa') return 'Chapa';
  return s
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function normalizePaymentRow(row: Record<string, unknown>) {
  const submittedAt = String(row.submitted_at || row.created_at || row.inserted_at || '');
  const phone = String(row.user_phone || row.student_phone || row.phone_number || '');
  const rawAmt =
    row.amount_paid ?? row.amount ?? row.amount_etb ?? row.total_amount ?? row.price ?? 0;
  const amount = Number(rawAmt);
  const pkgName = row.package_name
    ? String(row.package_name)
    : formatPackageLabel(row.package_type, row.grade);
  return {
    ...row,
    id: String(row.id ?? ''),
    student_id: row.student_id ? String(row.student_id) : null,
    student_name: String(row.student_name || (phone ? `Student (${phone})` : 'Student')),
    student_phone: phone,
    grade: row.grade !== undefined && row.grade !== null ? Number(row.grade) : null,
    stream: row.stream ? String(row.stream) : null,
    amount: Number.isFinite(amount) ? amount : 0,
    payment_method: formatPaymentMethodLabel(row.payment_method),
    transaction_ref: row.transaction_ref ? String(row.transaction_ref) : null,
    package_name: pkgName,
    duration_minutes:
      row.duration_minutes !== undefined && row.duration_minutes !== null
        ? Number(row.duration_minutes)
        : null,
    status: String(row.status || 'pending'),
    telegram_file_id: row.telegram_file_id ? String(row.telegram_file_id) : null,
    receipt_image_url: row.receipt_image_url ? String(row.receipt_image_url) : null,
    rejection_reason: row.rejection_reason
      ? String(row.rejection_reason)
      : row.status === 'rejected' && row.admin_notes
        ? String(row.admin_notes)
        : null,
    created_at: submittedAt,
    reviewed_at: row.reviewed_at
      ? String(row.reviewed_at)
      : row.approved_at
        ? String(row.approved_at)
        : row.verified_at
          ? String(row.verified_at)
          : row.updated_at
            ? String(row.updated_at)
            : null,
  };
}

function extractStudentExpiry(rec: Record<string, unknown>): string | null {
  const candidates = [
    rec.package_expires_at,
    rec.subscription_expires_at,
    rec.access_expires_at,
    rec.plan_expires_at,
    rec.expires_at,
    rec.expiry_date,
    rec.paid_until,
    rec.premium_until,
  ];
  for (const val of candidates) {
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  // Check array fields (active_packages / unlocked_packages / packages) for the latest future expiry
  const arrCandidates = [rec.active_packages, rec.unlocked_packages, rec.packages];
  let bestIso: string | null = null;
  let bestTime = 0;
  for (const arr of arrCandidates) {
    if (!Array.isArray(arr)) continue;
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const it = item as Record<string, unknown>;
      const exp =
        it.expires_at || it.package_expires_at || it.access_expires_at || it.expiry_date;
      if (typeof exp === 'string' && exp.trim()) {
        const t = new Date(exp).getTime();
        if (Number.isFinite(t) && t > bestTime) {
          bestTime = t;
          bestIso = exp.trim();
        }
      }
    }
  }
  return bestIso;
}

const SENSITIVE_ROW_KEY_RE =
  /(^|_)(password|passcode|pwd|salt|secret|token_hash|session_token|active_session_token|refresh_token|invite_link|raw_token|api_key|private_key|credential|authorization)(_|$)|password|passcode|passwordHash|passwordSalt|sessionToken|refreshToken|inviteLink|rawToken/i;

function normalizeStudentRow(row: Record<string, unknown>) {
  const safeRow: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (SENSITIVE_ROW_KEY_RE.test(k)) continue;
    safeRow[k] = v;
  }

  const statusStr = typeof row.status === 'string' ? row.status.toLowerCase() : '';
  const isActive =
    typeof row.is_active === 'boolean'
      ? row.is_active
      : statusStr
        ? statusStr !== 'suspended' && statusStr !== 'banned' && statusStr !== 'inactive'
        : true;
  const rawPending = row.pending_packages ?? row.queued_packages ?? [];
  const pendingPackages = Array.isArray(rawPending) ? rawPending : [];
  const phone = String(row.phone_number || row.user_phone || row.phone || '');
  const gradeRaw = row.grade;
  const gradeNum =
    gradeRaw !== undefined && gradeRaw !== null && gradeRaw !== '' && Number.isFinite(Number(gradeRaw))
      ? Number(gradeRaw)
      : null;

  return {
    ...safeRow,
    id: String(row.id ?? ''),
    full_name: String(row.full_name || row.name || row.student_name || (phone ? `Student (${phone})` : 'Student')),
    phone_number: phone,
    grade: gradeNum,
    stream: row.stream ? String(row.stream) : null,
    is_active: isActive,
    active_device_id: row.active_device_id
      ? String(row.active_device_id)
      : row.device_id
        ? String(row.device_id)
        : row.bound_device_id
          ? String(row.bound_device_id)
          : null,
    // Never expose raw session tokens to the browser or offline cache
    active_session_token: null,
    package_expires_at: extractStudentExpiry(row),
    pending_packages: pendingPackages,
    created_at: String(
      row.created_at || row.registered_at || row.inserted_at || row.updated_at || ''
    ),
  };
}

function pickExistingColumns(
  sampleRow: Record<string, unknown> | null,
  preferred: Array<[string, unknown]>,
  fallback: Record<string, unknown>
): Record<string, unknown> {
  if (!sampleRow) return fallback;
  const keys = new Set(Object.keys(sampleRow));
  const out: Record<string, unknown> = {};
  for (const [col, val] of preferred) {
    if (keys.has(col)) out[col] = val;
  }
  return Object.keys(out).length > 0 ? out : {};
}

function escapeHtmlTg(str: unknown): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatDurationHuman(minutes: number): string {
  const m = Number(minutes) || 0;
  if (m >= 525600) return '1 Year';
  if (m >= 43200) return `${Math.round(m / 43200)} Month(s)`;
  if (m >= 1440) return `${Math.round(m / 1440)} Day(s)`;
  if (m >= 60) return `${Math.round(m / 60)} Hour(s)`;
  return `${m} Min(s)`;
}

/**
 * Syncs a Dashboard Approve/Reject back to the original Telegram Admin message:
 * removes the inline Approve/Reject buttons and appends the final status caption
 * so admins cannot accidentally approve a rejected receipt (or vice versa) in Telegram.
 */
async function syncTelegramMessageAfterReview(params: {
  payment: Record<string, unknown> | null;
  action: 'approved' | 'rejected';
  adminLabel: string;
  durationMinutes?: number;
  reason?: string;
}): Promise<boolean> {
  const botToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = (process.env.TELEGRAM_ADMIN_CHAT_ID || '').trim();
  const rawMessageId = params.payment?.telegram_message_id;
  const messageId = rawMessageId !== undefined && rawMessageId !== null ? Number(rawMessageId) : NaN;

  if (!botToken || !chatId || !Number.isFinite(messageId)) {
    return false;
  }

  const tgBase = `https://api.telegram.org/bot${botToken}`;
  const nowIso = new Date().toISOString();
  const p = params.payment || {};
  const studentName = String(p.student_name || 'Student');
  const phone = String(p.user_phone || p.student_phone || '');
  const pkgLabel = p.package_name
    ? String(p.package_name)
    : formatPackageLabel(p.package_type, p.grade);
  const ref = String(p.transaction_ref || p.id || '');
  const amount = Number(p.amount_paid ?? p.amount ?? 0);

  const statusLine =
    params.action === 'approved'
      ? `✅ <b>APPROVED (${escapeHtmlTg(formatDurationHuman(params.durationMinutes || 0))})</b> via Admin Dashboard by ${escapeHtmlTg(params.adminLabel)}`
      : `❌ <b>REJECTED</b> via Admin Dashboard by ${escapeHtmlTg(params.adminLabel)}\n📝 <b>Reason:</b> ${escapeHtmlTg(params.reason || 'Rejected')}`;

  const updatedCaption = [
    '🧾 <b>PAYMENT RECEIPT</b>',
    '',
    `👤 <b>Student:</b> ${escapeHtmlTg(studentName)}`,
    phone ? `📱 <b>Phone:</b> <code>${escapeHtmlTg(phone)}</code>` : null,
    `📦 <b>Package:</b> ${escapeHtmlTg(pkgLabel)}`,
    amount > 0 ? `💰 <b>Amount:</b> ${escapeHtmlTg(amount)} ETB` : null,
    ref ? `🆔 <b>Ref:</b> <code>${escapeHtmlTg(ref)}</code>` : null,
    '',
    statusLine,
    `🕒 ${escapeHtmlTg(nowIso)}`,
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, 1020);

  try {
    // 1. Update caption AND strip inline buttons atomically
    const capRes = await fetch(`${tgBase}/editMessageCaption`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        chat_id: chatId,
        message_id: messageId,
        caption: updatedCaption,
        parse_mode: 'HTML',
        reply_markup: {inline_keyboard: []},
      }),
    });
    const capJson = (await capRes.json().catch(() => null)) as {ok?: boolean} | null;
    if (capJson?.ok) return true;

    // 2. Fallback: explicitly strip buttons + send short reply notice
    await fetch(`${tgBase}/editMessageReplyMarkup`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        chat_id: chatId,
        message_id: messageId,
        reply_markup: {inline_keyboard: []},
      }),
    }).catch(() => {});

    await fetch(`${tgBase}/sendMessage`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        chat_id: chatId,
        reply_to_message_id: messageId,
        text: `${statusLine}\n🕒 ${escapeHtmlTg(nowIso)}`,
        parse_mode: 'HTML',
      }),
    }).catch(() => {});

    return true;
  } catch {
    return false;
  }
}

function isAllowedReceiptHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '0.0.0.0' ||
    lower === '::1' ||
    lower === '169.254.169.254' ||
    /^10\./.test(lower) ||
    /^192\.168\./.test(lower) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(lower) ||
    /^\d+\.\d+\.\d+\.\d+$/.test(lower)
  ) {
    return false;
  }

  const supabaseUrl = (process.env.SUPABASE_URL || '').trim();
  if (supabaseUrl) {
    try {
      const supaHost = new URL(supabaseUrl).hostname.toLowerCase();
      if (lower === supaHost) return true;
    } catch {
      // ignore invalid SUPABASE_URL
    }
  }

  return (
    lower.endsWith('.supabase.co') ||
    lower === 'huggingface.co' ||
    lower.endsWith('.hf.co') ||
    lower === 'api.telegram.org'
  );
}

function validateSafeHttpsUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' || !parsed.hostname) return null;
    const h = parsed.hostname.toLowerCase();
    if (
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h === '169.254.169.254' ||
      /^\d+\.\d+\.\d+\.\d+$/.test(h)
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function build7DayTrends(
  payments: Array<{amount: number; status: string; created_at: string; reviewed_at: string | null}>,
  students: Array<{created_at: string}>
) {
  const days: Array<{date: string; label: string; revenueEtb: number; signups: number}> = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  for (let i = 6; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 24 * 60 * 60 * 1000);
    const key = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString('en-US', {weekday: 'short'});
    days.push({date: key, label, revenueEtb: 0, signups: 0});
  }

  const map = new Map(days.map((d) => [d.date, d]));
  for (const p of payments) {
    if (String(p.status || '').toLowerCase() !== 'approved') continue;
    const ts = (p.reviewed_at || p.created_at || '').slice(0, 10);
    const bucket = map.get(ts);
    if (bucket) bucket.revenueEtb += Number(p.amount || 0);
  }
  for (const s of students) {
    const ts = (s.created_at || '').slice(0, 10);
    const bucket = map.get(ts);
    if (bucket) bucket.signups += 1;
  }
  return days;
}

export function createApiApp() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({limit: '1mb'}));

  // Strict same-origin / APP_URL CORS guard
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    const appUrl = (process.env.APP_URL || '').trim();
    const vercelUrl = (process.env.VERCEL_URL || '').trim();
    const allowedOrigins = new Set<string>();
    if (appUrl) {
      try {
        allowedOrigins.add(new URL(appUrl).origin);
      } catch {
        // ignore
      }
    }
    if (vercelUrl) {
      allowedOrigins.add(`https://${vercelUrl}`);
    }
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // ------------------------------------------------------------------
  // Authentication, Setup Status, Team Email Invites & RBAC
  // ------------------------------------------------------------------
  app.get('/api/auth/status', (_req: Request, res: Response) => {
    const integrations = getIntegrationsStatus();
    res.json({
      hasEnvPassword: Boolean(getAdminEnvPassword()),
      isClaimed: Boolean(claimedCredential),
      demoMode: !integrations.supabase,
      emailConfigured: integrations.email,
      integrations,
    });
  });

  app.post('/api/auth/claim', (req: Request, res: Response) => {
    if (getAdminEnvPassword()) {
      res.status(409).json({
        error: 'Admin password is already configured via environment secrets.',
      });
      return;
    }
    if (claimedCredential) {
      res.status(409).json({
        error: 'Admin password has already been claimed for this instance.',
      });
      return;
    }
    const password =
      typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({
        error: 'Password must be between 8 and 128 characters.',
      });
      return;
    }
    claimedCredential = hashPassword(password);
    const user = getSuperAdminSessionUser();
    const {token, expiresAt} = signToken(user);
    res.status(201).json({token, expiresAt, user});
  });

  app.post('/api/auth/login', async (req: Request, res: Response) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip)) {
      res.status(429).json({
        error: 'Too many failed attempts. Please wait 15 minutes and try again.',
      });
      return;
    }
    const email =
      typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password =
      typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password) {
      res.status(400).json({error: 'Password is required.'});
      return;
    }

    // 1. Invited Team Member Email + Password Login
    if (email) {
      if (!isValidEmail(email)) {
        res.status(400).json({error: 'Enter a valid email address.'});
        return;
      }

      const supabase = getSupabase();
      let found: StoredAdminUser | null = null;
      let usedSupabase = false;

      if (supabase) {
        try {
          const {data, error} = await supabase
            .from('admin_users')
            .select('*')
            .eq('email', email)
            .maybeSingle();
          if (error) {
            if (!isMissingTableError(error)) throw error;
          } else if (data) {
            found = data as StoredAdminUser;
            usedSupabase = true;
          }
        } catch (err) {
          const msg = formatServerError(err, 'Login error.');
          res.status(502).json({error: msg});
          return;
        }
      }

      if (!found) {
        found = sampleTeamUsers.find((u) => u.email.toLowerCase() === email) || null;
      }

      if (!found || !verifyPasswordHash(password, found.password_salt, found.password_hash)) {
        recordFailedAttempt(ip);
        res.status(401).json({error: 'Invalid email or password.'});
        return;
      }
      if (!found.is_active) {
        res.status(403).json({
          error: 'This admin account has been deactivated by a Super Admin.',
        });
        return;
      }

      clearFailedAttempts(ip);
      const nowIso = new Date().toISOString();
      if (usedSupabase && supabase) {
        await supabase
          .from('admin_users')
          .update({last_login_at: nowIso})
          .eq('id', found.id);
      } else {
        found.last_login_at = nowIso;
      }

      const sessionUser: AdminSessionUser = {
        id: found.id,
        email: found.email,
        fullName: found.full_name,
        role: found.role,
        assignedModules: sanitizeModules(found.assigned_modules, found.role),
        workScope: found.work_scope,
      };
      const {token, expiresAt} = signToken(sessionUser);
      res.json({token, expiresAt, user: sessionUser});
      return;
    }

    // 2. Master Super Admin Passcode Login
    const envPw = getAdminEnvPassword();
    let valid = false;

    if (envPw) {
      valid = timingSafePasswordMatch(password, envPw);
    } else if (claimedCredential) {
      valid = verifyPasswordHash(
        password,
        claimedCredential.salt,
        claimedCredential.hash
      );
    } else {
      res.status(409).json({
        error:
          'Master passcode is not configured on Vercel yet. Add ADMIN_SECRET_PASSWORD in Vercel Settings → Environment Variables (Production) and Redeploy, or click "Open with Sample Data (Demo)".',
        code: 'PASSWORD_NOT_SET',
      });
      return;
    }

    if (!valid) {
      recordFailedAttempt(ip);
      res.status(401).json({error: 'Invalid administrator password.'});
      return;
    }

    clearFailedAttempts(ip);
    const user = getSuperAdminSessionUser();
    const {token, expiresAt} = signToken(user);
    res.json({token, expiresAt, user});
  });

  // Preview-only demo sign-in (strictly disabled once production secrets are configured)
  app.post('/api/auth/demo', (_req: Request, res: Response) => {
    const integrations = getIntegrationsStatus();
    if (getAdminEnvPassword() || integrations.supabase) {
      res.status(403).json({
        error: 'Demo preview sign-in is disabled when production secrets are configured.',
      });
      return;
    }
    const user: AdminSessionUser = {
      id: 'adm-super-1',
      email: 'teleb9019@gmail.com',
      fullName: 'Primary Super Admin',
      role: 'super_admin',
      assignedModules: [...VALID_MODULES],
      workScope: 'Demo Super Admin (Sample Data Mode)',
    };
    const {token, expiresAt} = signToken(user);
    res.json({token, expiresAt, demoMode: true, user});
  });

  app.get('/api/auth/me', requireAdminAuth, (req: Request, res: Response) => {
    const token = req.headers.authorization!.slice(7).trim();
    const check = verifyToken(token);
    const integrations = getIntegrationsStatus();
    res.json({
      authenticated: true,
      expiresAt: check.expiresAt,
      demoMode: !integrations.supabase,
      user: check.user,
      integrations,
    });
  });

  // Public: Verify single-use email invite token before showing Create Password form
  app.get('/api/invites/verify', async (req: Request, res: Response) => {
    const rawToken =
      typeof req.query.token === 'string' ? req.query.token.trim() : '';
    if (!rawToken || rawToken.length < 20) {
      res.status(400).json({error: 'Invalid invitation link.'});
      return;
    }
    const tokenHash = hashInviteToken(rawToken);
    const supabase = getSupabase();
    let invite: StoredAdminInvite | null = null;

    if (supabase) {
      try {
        const {data, error} = await supabase
          .from('admin_invites')
          .select('*')
          .eq('token_hash', tokenHash)
          .maybeSingle();
        if (error) {
          if (!isMissingTableError(error)) throw error;
        } else if (data) {
          invite = data as StoredAdminInvite;
        }
      } catch (err) {
        res.status(502).json({
          error: formatServerError(err, 'Unable to verify invite.'),
        });
        return;
      }
    }

    if (!invite) {
      invite = sampleTeamInvites.find((i) => i.token_hash === tokenHash) || null;
    }
    if (!invite) {
      res.status(404).json({error: 'Invitation not found or already replaced.'});
      return;
    }
    if (invite.status !== 'pending') {
      res.status(410).json({
        error:
          invite.status === 'accepted'
            ? 'This invitation has already been accepted. Sign in with your email and password.'
            : 'This invitation link is no longer active.',
      });
      return;
    }
    if (new Date(invite.expires_at).getTime() <= Date.now()) {
      res.status(410).json({error: 'This invitation link has expired.'});
      return;
    }

    res.json({
      valid: true,
      invite: {
        email: invite.email,
        full_name: invite.full_name,
        role: invite.role,
        assigned_modules: invite.assigned_modules,
        work_scope: invite.work_scope,
        invited_by: invite.invited_by,
        expires_at: invite.expires_at,
      },
    });
  });

  // Public: Accept invite link, create new hashed password, and sign straight in
  app.post('/api/invites/accept', async (req: Request, res: Response) => {
    const rawToken =
      typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const password =
      typeof req.body?.password === 'string' ? req.body.password : '';

    if (!rawToken || rawToken.length < 20) {
      res.status(400).json({error: 'Invalid invitation token.'});
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({
        error: 'Password must be between 8 and 128 characters.',
      });
      return;
    }

    const tokenHash = hashInviteToken(rawToken);
    const supabase = getSupabase();
    let invite: StoredAdminInvite | null = null;
    let usingSupabase = false;

    if (supabase) {
      try {
        const {data, error} = await supabase
          .from('admin_invites')
          .select('*')
          .eq('token_hash', tokenHash)
          .maybeSingle();
        if (error) {
          if (!isMissingTableError(error)) throw error;
        } else if (data) {
          invite = data as StoredAdminInvite;
          usingSupabase = true;
        }
      } catch (err) {
        res.status(502).json({
          error: formatServerError(err, 'Unable to process invite.'),
        });
        return;
      }
    }

    if (!invite) {
      invite = sampleTeamInvites.find((i) => i.token_hash === tokenHash) || null;
    }
    if (!invite) {
      res.status(404).json({error: 'Invitation link not found.'});
      return;
    }
    if (invite.status !== 'pending') {
      res.status(410).json({
        error: 'This invitation link has already been used or revoked.',
      });
      return;
    }
    if (new Date(invite.expires_at).getTime() <= Date.now()) {
      res.status(410).json({error: 'This invitation link has expired.'});
      return;
    }

    const {salt, hash} = hashPassword(password);
    const nowIso = new Date().toISOString();
    const modules = sanitizeModules(invite.assigned_modules, invite.role);
    const newUser: StoredAdminUser = {
      id: `adm-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      email: invite.email.toLowerCase(),
      full_name: invite.full_name,
      password_salt: salt,
      password_hash: hash,
      role: invite.role,
      assigned_modules: modules,
      work_scope: invite.work_scope,
      is_active: true,
      invited_by: invite.invited_by,
      last_login_at: nowIso,
      created_at: nowIso,
    };

    if (usingSupabase && supabase) {
      try {
        // Atomically claim & immediately expire the one-time invite BEFORE creating the account
        // so concurrent/repeated requests can NEVER reuse the same link.
        const originalExpiresAt = invite.expires_at;
        const {data: claimed, error: claimErr} = await supabase
          .from('admin_invites')
          .update({status: 'accepted', accepted_at: nowIso, expires_at: nowIso})
          .eq('id', invite.id)
          .eq('status', 'pending')
          .gt('expires_at', nowIso)
          .select()
          .maybeSingle();
        if (claimErr) throw claimErr;
        if (!claimed) {
          res.status(410).json({
            error:
              'This one-time invitation link has already been used and is now expired.',
          });
          return;
        }

        const {error: upsertErr} = await supabase
          .from('admin_users')
          .upsert(newUser, {onConflict: 'email'});
        if (upsertErr) {
          // Roll back invite if account creation failed unexpectedly
          await supabase
            .from('admin_invites')
            .update({status: 'pending', accepted_at: null, expires_at: originalExpiresAt})
            .eq('id', invite.id);
          throw upsertErr;
        }
      } catch (err) {
        res.status(502).json({
          error: formatServerError(err, 'Failed to activate account.'),
        });
        return;
      }
    } else {
      const existingIdx = sampleTeamUsers.findIndex(
        (u) => u.email.toLowerCase() === newUser.email
      );
      if (existingIdx >= 0) {
        sampleTeamUsers[existingIdx] = {...newUser, id: sampleTeamUsers[existingIdx].id};
        newUser.id = sampleTeamUsers[existingIdx].id;
      } else {
        sampleTeamUsers.unshift(newUser);
      }
      // Permanently burn & expire the link the instant it is used
      invite.status = 'accepted';
      invite.accepted_at = nowIso;
      invite.expires_at = nowIso;
    }

    const sessionUser: AdminSessionUser = {
      id: newUser.id,
      email: newUser.email,
      fullName: newUser.full_name,
      role: newUser.role,
      assignedModules: modules,
      workScope: newUser.work_scope,
    };
    const {token, expiresAt} = signToken(sessionUser);
    res.status(201).json({token, expiresAt, user: sessionUser});
  });

  // ------------------------------------------------------------------
  // Team Management & Work Distribution (Super Admin Only)
  // ------------------------------------------------------------------
  app.get(
    '/api/team',
    requireAdminAuth,
    requireSuperAdmin,
    async (_req: Request, res: Response) => {
      const supabase = getSupabase();
      const integrations = getIntegrationsStatus();
      let dbFallback = false;

      if (supabase) {
        try {
          const [usersRes, invitesRes] = await Promise.all([
            supabase
              .from('admin_users')
              .select('*')
              .order('created_at', {ascending: false}),
            supabase
              .from('admin_invites')
              .select('*')
              .order('created_at', {ascending: false}),
          ]);
          if (usersRes.error) {
            if (isMissingTableError(usersRes.error)) {
              dbFallback = true;
            } else {
              throw usersRes.error;
            }
          } else if (invitesRes.error) {
            if (isMissingTableError(invitesRes.error)) {
              dbFallback = true;
            } else {
              throw invitesRes.error;
            }
          } else {
            res.json({
              storage: 'supabase',
              needsSqlMigration: false,
              emailConfigured: integrations.email,
              emailProvider: integrations.emailProvider,
              members: (usersRes.data || []).map((u) =>
                sanitizeAdminUser(u as StoredAdminUser)
              ),
              invites: (invitesRes.data || []).map((i) =>
                sanitizeInvite(i as StoredAdminInvite)
              ),
            });
            return;
          }
        } catch (err) {
          res.status(502).json({
            error: formatServerError(err, 'Failed to load team.'),
          });
          return;
        }
      }

      res.json({
        storage: 'memory',
        needsSqlMigration: dbFallback,
        emailConfigured: integrations.email,
        emailProvider: integrations.emailProvider,
        members: sampleTeamUsers.map(sanitizeAdminUser),
        invites: sampleTeamInvites.map(sanitizeInvite),
      });
    }
  );

  app.post(
    '/api/invites',
    requireAdminAuth,
    requireSuperAdmin,
    async (req: Request, res: Response) => {
      const actor = (req as AuthedRequest).adminUser!;
      const email =
        typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const fullName =
        typeof req.body?.fullName === 'string' ? req.body.fullName.trim() : '';
      const role = String(req.body?.role || 'code_admin') as AdminRole;
      const workScope =
        typeof req.body?.workScope === 'string' && req.body.workScope.trim()
          ? req.body.workScope.trim().slice(0, 240)
          : null;

      if (!isValidEmail(email)) {
        res.status(400).json({error: 'Enter a valid email address.'});
        return;
      }
      if (!fullName || fullName.length < 2) {
        res.status(400).json({error: 'Enter the invited person’s full name.'});
        return;
      }
      if (!VALID_ROLES.includes(role)) {
        res.status(400).json({error: 'Invalid admin role selected.'});
        return;
      }

      const assignedModules = sanitizeModules(req.body?.assignedModules, role);
      const {rawToken, tokenHash} = generateInviteToken();
      const nowIso = new Date().toISOString();
      const expiresAt = new Date(Date.now() + INVITE_TTL_MS).toISOString();

      const newInvite: StoredAdminInvite = {
        id: `inv-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
        email,
        full_name: fullName,
        role,
        assigned_modules: assignedModules,
        work_scope: workScope,
        token_hash: tokenHash,
        status: 'pending',
        invited_by: actor.email,
        expires_at: expiresAt,
        accepted_at: null,
        created_at: nowIso,
      };

      const supabase = getSupabase();
      let persisted = false;

      if (supabase) {
        try {
          // Immediately revoke & expire any older pending invite links for the same email
          await supabase
            .from('admin_invites')
            .update({status: 'revoked', expires_at: nowIso})
            .eq('email', email)
            .eq('status', 'pending');

          const {error} = await supabase.from('admin_invites').insert(newInvite);
          if (error) {
            if (!isMissingTableError(error)) throw error;
          } else {
            persisted = true;
          }
        } catch (err) {
          res.status(502).json({
            error: formatServerError(err, 'Failed to create invite.'),
          });
          return;
        }
      }

      if (!persisted) {
        for (const oldInv of sampleTeamInvites) {
          if (oldInv.email.toLowerCase() === email && oldInv.status === 'pending') {
            oldInv.status = 'revoked';
            oldInv.expires_at = nowIso;
          }
        }
        sampleTeamInvites.unshift(newInvite);
      }

      const baseOrigin = getRequestBaseOrigin(req);
      const inviteLink = `${baseOrigin}/?invite=${encodeURIComponent(rawToken)}`;

      const roleLabels: Record<AdminRole, string> = {
        super_admin: 'Super Admin',
        code_admin: 'Code Admin',
        finance_admin: 'Finance Admin',
        support_admin: 'Support Admin',
      };

      const emailResult = await sendInvitationEmail({
        toEmail: email,
        toName: fullName,
        roleLabel: roleLabels[role],
        workScope,
        inviteLink,
        invitedBy: actor.fullName || actor.email,
      });

      res.status(201).json({
        ok: true,
        invite: sanitizeInvite(newInvite),
        inviteLink,
        emailSent: emailResult.sent,
        emailProvider: emailResult.provider || null,
        emailNote: emailResult.reason || null,
        storage: persisted ? 'supabase' : 'memory',
      });
    }
  );

  // Super Admin: Test Gmail SMTP configuration without exposing any secret to the UI
  app.post(
    '/api/team/test-email',
    requireAdminAuth,
    requireSuperAdmin,
    async (req: Request, res: Response) => {
      const actor = (req as AuthedRequest).adminUser!;
      const rawTo =
        typeof req.body?.toEmail === 'string' ? req.body.toEmail.trim().toLowerCase() : '';
      const toEmail = rawTo || actor.email;
      if (!isValidEmail(toEmail)) {
        res.status(400).json({error: 'Enter a valid recipient email address.'});
        return;
      }
      const result = await sendTestEmail({
        toEmail,
        actorName: actor.fullName || actor.email,
      });
      if (!result.sent) {
        res.status(400).json({error: result.error || 'Email test failed.'});
        return;
      }
      res.json({ok: true, toEmail, provider: result.provider || 'gmail'});
    }
  );

  app.delete(
    '/api/invites/:id',
    requireAdminAuth,
    requireSuperAdmin,
    async (req: Request, res: Response) => {
      const id = String(req.params.id || '').trim();
      if (!id) {
        res.status(400).json({error: 'Invite ID is required.'});
        return;
      }

      const nowIso = new Date().toISOString();
      const supabase = getSupabase();
      if (supabase) {
        try {
          const {error} = await supabase
            .from('admin_invites')
            .update({status: 'revoked', expires_at: nowIso})
            .eq('id', id);
          if (error && !isMissingTableError(error)) throw error;
        } catch (err) {
          res.status(502).json({
            error: formatServerError(err, 'Failed to revoke invite.'),
          });
          return;
        }
      }

      const mem = sampleTeamInvites.find((i) => i.id === id);
      if (mem) {
        mem.status = 'revoked';
        mem.expires_at = nowIso;
      }
      res.json({ok: true});
    }
  );

  app.patch(
    '/api/team/:id',
    requireAdminAuth,
    requireSuperAdmin,
    async (req: Request, res: Response) => {
      const id = String(req.params.id || '').trim();
      if (!id) {
        res.status(400).json({error: 'Member ID is required.'});
        return;
      }

      const patch: Partial<StoredAdminUser> = {};
      if (req.body?.role !== undefined) {
        if (!VALID_ROLES.includes(req.body.role as AdminRole)) {
          res.status(400).json({error: 'Invalid role.'});
          return;
        }
        patch.role = req.body.role as AdminRole;
      }
      if (req.body?.assignedModules !== undefined) {
        const effectiveRole =
          patch.role ||
          sampleTeamUsers.find((u) => u.id === id)?.role ||
          'code_admin';
        patch.assigned_modules = sanitizeModules(
          req.body.assignedModules,
          effectiveRole
        );
      }
      if (req.body?.workScope !== undefined) {
        patch.work_scope =
          typeof req.body.workScope === 'string' && req.body.workScope.trim()
            ? req.body.workScope.trim().slice(0, 240)
            : null;
      }
      if (typeof req.body?.isActive === 'boolean') {
        patch.is_active = req.body.isActive;
      }

      const currentAdmin = (req as AuthedRequest).adminUser;
      if (currentAdmin && id === currentAdmin.id) {
        if (req.body?.isActive === false) {
          res.status(400).json({error: 'You cannot deactivate your own active account.'});
          return;
        }
        if (req.body?.role !== undefined && req.body.role !== 'super_admin') {
          res.status(400).json({error: 'You cannot remove your own Super Admin role.'});
          return;
        }
      }

      if (Object.keys(patch).length === 0) {
        res.status(400).json({error: 'No valid update fields supplied.'});
        return;
      }

      const supabase = getSupabase();
      if (supabase) {
        try {
          const {data, error} = await supabase
            .from('admin_users')
            .update(patch)
            .eq('id', id)
            .select()
            .single();
          if (error) {
            if (!isMissingTableError(error)) throw error;
          } else if (data) {
            res.json({ok: true, member: sanitizeAdminUser(data as StoredAdminUser)});
            return;
          }
        } catch (err) {
          res.status(502).json({
            error: formatServerError(err, 'Failed to update member.'),
          });
          return;
        }
      }

      const idx = sampleTeamUsers.findIndex((u) => u.id === id);
      if (idx === -1) {
        res.status(404).json({error: 'Team member not found.'});
        return;
      }
      sampleTeamUsers[idx] = {...sampleTeamUsers[idx], ...patch};
      res.json({ok: true, member: sanitizeAdminUser(sampleTeamUsers[idx])});
    }
  );

  // Reset sample preview data
  app.post(
    '/api/demo/reset',
    requireAdminAuth,
    requireSuperAdmin,
    (_req: Request, res: Response) => {
      if (getSupabase()) {
        res.status(403).json({error: 'Cannot reset data in live database mode.'});
        return;
      }
      sampleStore = createInitialSampleStore();
      const resetTeam = createInitialSampleTeam();
      sampleTeamUsers = resetTeam.users;
      sampleTeamInvites = resetTeam.invites;
      res.json({ok: true});
    }
  );

  // ------------------------------------------------------------------
  // Dashboard Stats & Overview
  // ------------------------------------------------------------------
  app.get('/api/stats', requireAdminAuth, async (_req: Request, res: Response) => {
    const supabase = getSupabase();
    const now = Date.now();
    const dayAgoIso = new Date(now - 24 * 60 * 60 * 1000).toISOString();
    const twelveHoursAgo = now - 12 * 60 * 60 * 1000;
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const todayIso = startOfToday.toISOString();

    const computeSummary = (
      students: Array<{created_at: string; package_expires_at: string | null}>,
      payments: Array<{
        id: string;
        amount: number;
        status: string;
        created_at: string;
        reviewed_at: string | null;
        [key: string]: unknown;
      }>,
      contents: Array<{content_type: string; is_active: boolean}>
    ) => {
      let newStudents24h = 0;
      let activeSubscriptions = 0;
      for (const s of students) {
        if (s.created_at && s.created_at >= dayAgoIso) newStudents24h += 1;
        if (s.package_expires_at && new Date(s.package_expires_at).getTime() > now) {
          activeSubscriptions += 1;
        }
      }

      let pendingPayments = 0;
      let overduePayments12h = 0;
      let approvedPaymentsTotal = 0;
      let todayRevenueEtb = 0;
      let totalRevenueEtb = 0;
      const recentPending: typeof payments = [];

      for (const p of payments) {
        const st = String(p.status || '').toLowerCase();
        if (st === 'pending') {
          pendingPayments += 1;
          if (p.created_at && new Date(p.created_at).getTime() < twelveHoursAgo) {
            overduePayments12h += 1;
          }
          if (recentPending.length < 5) recentPending.push(p);
        } else if (st === 'approved') {
          approvedPaymentsTotal += 1;
          totalRevenueEtb += Number(p.amount || 0);
          const revDate = p.reviewed_at || p.created_at;
          if (revDate && revDate >= todayIso) {
            todayRevenueEtb += Number(p.amount || 0);
          }
        }
      }

      const contentCounts = {
        short_note: 0,
        question_json: 0,
        entrance_json: 0,
        video: 0,
        total: 0,
      };
      for (const c of contents) {
        if (c.is_active === false) continue;
        contentCounts.total += 1;
        if (c.content_type === 'short_note') contentCounts.short_note += 1;
        else if (c.content_type === 'question_json') contentCounts.question_json += 1;
        else if (c.content_type === 'entrance_json') contentCounts.entrance_json += 1;
        else if (c.content_type === 'video') contentCounts.video += 1;
      }

      return {
        stats: {
          totalStudents: students.length,
          newStudents24h,
          activeSubscriptions,
          freeOrExpiredTiers: Math.max(0, students.length - activeSubscriptions),
          pendingPayments,
          overduePayments12h,
          approvedPaymentsTotal,
          todayRevenueEtb,
          totalRevenueEtb,
          contentCounts,
        },
        trends: build7DayTrends(payments, students),
        recentPending,
      };
    };

    if (!supabase) {
      const sortedPayments = [...sampleStore.payments].sort((a, b) =>
        b.created_at.localeCompare(a.created_at)
      );
      res.json({
        configured: true,
        demoMode: true,
        missing: [],
        ...computeSummary(
          sampleStore.students,
          sortedPayments as unknown as Array<{
            id: string;
            amount: number;
            status: string;
            created_at: string;
            reviewed_at: string | null;
            [key: string]: unknown;
          }>,
          sampleStore.contents
        ),
      });
      return;
    }

    try {
      const [studentsRes, paymentsRes, contentsRes] = await Promise.all([
        supabase.from('students').select('*'),
        supabase.from('payment_submissions').select('*'),
        supabase.from('learning_contents').select('*'),
      ]);

      const warnings: string[] = [];
      if (studentsRes.error) {
        warnings.push(`students: ${formatServerError(studentsRes.error, 'Query failed')}`);
      }
      if (paymentsRes.error) {
        warnings.push(`payment_submissions: ${formatServerError(paymentsRes.error, 'Query failed')}`);
      }
      if (contentsRes.error) {
        warnings.push(`learning_contents: ${formatServerError(contentsRes.error, 'Query failed')}`);
      }

      if (studentsRes.error && paymentsRes.error && contentsRes.error) {
        res.status(502).json({
          error: `Unable to read Supabase tables. ${warnings.join(' | ')}`,
          warnings,
        });
        return;
      }

      const normalizedPayments = (paymentsRes.error ? [] : paymentsRes.data || [])
        .map((r) => normalizePaymentRow(r as Record<string, unknown>))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));

      const normalizedStudents = (studentsRes.error ? [] : studentsRes.data || []).map(
        (s) => normalizeStudentRow(s as Record<string, unknown>)
      );

      const normalizedContents = (contentsRes.error ? [] : contentsRes.data || []).map(
        (c) => {
          const rec = c as Record<string, unknown>;
          return {
            content_type: String(rec.content_type || ''),
            is_active: rec.is_active !== false,
          };
        }
      );

      res.json({
        configured: true,
        demoMode: false,
        missing: [],
        warnings,
        ...computeSummary(
          normalizedStudents,
          normalizedPayments as unknown as Array<{
            id: string;
            amount: number;
            status: string;
            created_at: string;
            reviewed_at: string | null;
            [key: string]: unknown;
          }>,
          normalizedContents
        ),
      });
    } catch (err) {
      const msg = formatServerError(err, 'Failed to load stats.');
      res.status(502).json({error: msg});
    }
  });

  // ------------------------------------------------------------------
  // Deep Chart Analytics (/api/analytics)
  // ------------------------------------------------------------------
  app.get(
    '/api/analytics',
    requireAdminAuth,
    requireModuleAccess('analytics'),
    async (req: Request, res: Response) => {
    const rawDays = Number(req.query.days || 14);
    const rangeDays = [7, 14, 30].includes(rawDays) ? rawDays : 14;
    const supabase = getSupabase();

    const computeAnalytics = (
      students: Array<{
        grade: number | null;
        stream: string | null;
        package_expires_at: string | null;
        created_at: string;
      }>,
      payments: Array<{
        amount: number;
        status: string;
        payment_method: string | null;
        created_at: string;
        reviewed_at: string | null;
      }>,
      contents: Array<{content_type: string; is_active: boolean}>,
      progress: Array<{subject?: string | null; score_percentage?: number | null}>
    ) => {
      const now = Date.now();
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const timeline: Array<{
        date: string;
        label: string;
        revenueEtb: number;
        signups: number;
        approvedCount: number;
      }> = [];
      for (let i = rangeDays - 1; i >= 0; i--) {
        const d = new Date(today.getTime() - i * 24 * 60 * 60 * 1000);
        const key = d.toISOString().slice(0, 10);
        const label =
          rangeDays <= 7
            ? d.toLocaleDateString('en-US', {weekday: 'short'})
            : d.toLocaleDateString('en-US', {month: 'short', day: 'numeric'});
        timeline.push({date: key, label, revenueEtb: 0, signups: 0, approvedCount: 0});
      }
      const timeMap = new Map(timeline.map((t) => [t.date, t]));

      const methodMap = new Map<string, {count: number; amountEtb: number}>();
      let pendingCount = 0;
      let approvedCount = 0;
      let rejectedCount = 0;
      let totalRevenueEtb = 0;

      for (const p of payments) {
        const st = String(p.status || 'pending').toLowerCase();
        const amt = Number(p.amount || 0);
        const methodName = (p.payment_method || 'Other').trim() || 'Other';

        if (st === 'approved') {
          approvedCount += 1;
          totalRevenueEtb += amt;
          const bucketKey = (p.reviewed_at || p.created_at || '').slice(0, 10);
          const bucket = timeMap.get(bucketKey);
          if (bucket) {
            bucket.revenueEtb += amt;
            bucket.approvedCount += 1;
          }
          const m = methodMap.get(methodName) || {count: 0, amountEtb: 0};
          m.count += 1;
          m.amountEtb += amt;
          methodMap.set(methodName, m);
        } else if (st === 'rejected') {
          rejectedCount += 1;
        } else {
          pendingCount += 1;
          const m = methodMap.get(methodName) || {count: 0, amountEtb: 0};
          m.count += 1;
          methodMap.set(methodName, m);
        }
      }

      const gradeMap = new Map<
        number,
        {Natural: number; Social: number; Common: number; total: number}
      >([
        [9, {Natural: 0, Social: 0, Common: 0, total: 0}],
        [10, {Natural: 0, Social: 0, Common: 0, total: 0}],
        [11, {Natural: 0, Social: 0, Common: 0, total: 0}],
        [12, {Natural: 0, Social: 0, Common: 0, total: 0}],
      ]);

      let activeSubs = 0;
      for (const s of students) {
        const bucket = timeMap.get((s.created_at || '').slice(0, 10));
        if (bucket) bucket.signups += 1;
        if (s.package_expires_at && new Date(s.package_expires_at).getTime() > now) {
          activeSubs += 1;
        }
        const g = Number(s.grade || 0);
        const row = gradeMap.get(g);
        if (row) {
          const stream = String(s.stream || '').toLowerCase();
          if (stream === 'natural') row.Natural += 1;
          else if (stream === 'social') row.Social += 1;
          else row.Common += 1;
          row.total += 1;
        }
      }

      const contentLabels: Record<string, string> = {
        short_note: 'Short Notes',
        question_json: 'Question JSON',
        entrance_json: 'Entrance JSON',
        video: 'Video Lessons',
      };
      const contentMap = new Map<string, {active: number; inactive: number}>();
      for (const k of Object.keys(contentLabels)) {
        contentMap.set(k, {active: 0, inactive: 0});
      }
      for (const c of contents) {
        const rec = contentMap.get(c.content_type) || {active: 0, inactive: 0};
        if (c.is_active === false) rec.inactive += 1;
        else rec.active += 1;
        contentMap.set(c.content_type, rec);
      }

      const subjMap = new Map<string, {sum: number; count: number}>();
      let scoreSum = 0;
      let scoreCount = 0;
      for (const r of progress) {
        const score = Number(r.score_percentage ?? NaN);
        if (!Number.isFinite(score)) continue;
        scoreSum += score;
        scoreCount += 1;
        const sub = String(r.subject || 'General').trim() || 'General';
        const cur = subjMap.get(sub) || {sum: 0, count: 0};
        cur.sum += score;
        cur.count += 1;
        subjMap.set(sub, cur);
      }

      const decidedCount = approvedCount + rejectedCount;
      const approvalRate =
        decidedCount > 0 ? Math.round((approvedCount / decidedCount) * 100) : 0;
      const activeSubRate =
        students.length > 0 ? Math.round((activeSubs / students.length) * 100) : 0;
      const avgOrderEtb =
        approvedCount > 0 ? Math.round(totalRevenueEtb / approvedCount) : 0;
      const avgExamScore =
        scoreCount > 0 ? Math.round((scoreSum / scoreCount) * 10) / 10 : 0;

      return {
        rangeDays,
        kpis: {
          approvalRate,
          activeSubRate,
          avgOrderEtb,
          avgExamScore,
          totalRevenueEtb,
          totalPayments: payments.length,
          totalStudents: students.length,
        },
        timeline,
        paymentMethods: Array.from(methodMap.entries())
          .map(([name, val]) => ({name, ...val}))
          .sort((a, b) => b.amountEtb - a.amountEtb || b.count - a.count),
        paymentStatuses: [
          {name: 'Approved', count: approvedCount, color: '#10b981'},
          {name: 'Pending', count: pendingCount, color: '#f59e0b'},
          {name: 'Rejected', count: rejectedCount, color: '#ef4444'},
        ],
        studentsByGrade: [9, 10, 11, 12].map((g) => ({
          grade: `Grade ${g}`,
          ...(gradeMap.get(g) || {Natural: 0, Social: 0, Common: 0, total: 0}),
        })),
        contentBreakdown: Object.entries(contentLabels).map(([key, label]) => ({
          name: label,
          ...(contentMap.get(key) || {active: 0, inactive: 0}),
        })),
        examBySubject: Array.from(subjMap.entries())
          .map(([subject, v]) => ({
            subject,
            avgScore: Math.round((v.sum / v.count) * 10) / 10,
            attempts: v.count,
          }))
          .sort((a, b) => b.avgScore - a.avgScore),
      };
    };

    if (!supabase) {
      res.json({
        configured: true,
        demoMode: true,
        analytics: computeAnalytics(
          sampleStore.students,
          sampleStore.payments,
          sampleStore.contents,
          sampleStore.leaderboard
        ),
      });
      return;
    }

    try {
      const [studentsRes, paymentsRes, contentsRes, progressRes] = await Promise.all([
        supabase.from('students').select('*'),
        supabase.from('payment_submissions').select('*'),
        supabase.from('learning_contents').select('*'),
        supabase.from('student_progress').select('*').limit(500),
      ]);

      const warnings: string[] = [];
      if (studentsRes.error) {
        warnings.push(`students: ${formatServerError(studentsRes.error, 'Query failed')}`);
      }
      if (paymentsRes.error) {
        warnings.push(`payment_submissions: ${formatServerError(paymentsRes.error, 'Query failed')}`);
      }
      if (contentsRes.error) {
        warnings.push(`learning_contents: ${formatServerError(contentsRes.error, 'Query failed')}`);
      }
      if (progressRes.error) {
        warnings.push(`student_progress: ${formatServerError(progressRes.error, 'Query failed')}`);
      }

      if (studentsRes.error && paymentsRes.error && contentsRes.error) {
        res.status(502).json({
          error: `Unable to read Supabase tables. ${warnings.join(' | ')}`,
          warnings,
        });
        return;
      }

      const normalizedPayments = (paymentsRes.error ? [] : paymentsRes.data || []).map((r) =>
        normalizePaymentRow(r as Record<string, unknown>)
      );

      const normalizedStudents = (studentsRes.error ? [] : studentsRes.data || []).map(
        (s) => normalizeStudentRow(s as Record<string, unknown>)
      );

      const normalizedContents = (contentsRes.error ? [] : contentsRes.data || []).map(
        (c) => {
          const rec = c as Record<string, unknown>;
          return {
            content_type: String(rec.content_type || ''),
            is_active: rec.is_active !== false,
          };
        }
      );

      res.json({
        configured: true,
        demoMode: false,
        warnings,
        analytics: computeAnalytics(
          normalizedStudents,
          normalizedPayments,
          normalizedContents,
          progressRes.error ? [] : progressRes.data || []
        ),
      });
    } catch (err) {
      const msg = formatServerError(err, 'Failed to compute analytics.');
      res.status(502).json({error: msg});
    }
  });

  // ------------------------------------------------------------------
  // Payments & Dual-Source Receipt Proxy
  // ------------------------------------------------------------------
  app.get(
    '/api/payments',
    requireAdminAuth,
    requireModuleAccess('payments'),
    async (req: Request, res: Response) => {
    const supabase = getSupabase();
    const status = typeof req.query.status === 'string' ? req.query.status : 'all';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

    if (!supabase) {
      const rows = sampleStore.payments
        .filter((item) => {
          if (status !== 'all' && item.status.toLowerCase() !== status.toLowerCase()) {
            return false;
          }
          if (!q) return true;
          const hay = [
            item.student_name,
            item.student_phone,
            item.transaction_ref,
            item.package_name,
            item.payment_method,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          return hay.includes(q);
        })
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      res.json({configured: true, demoMode: true, items: rows});
      return;
    }

    try {
      let query = supabase
        .from('payment_submissions')
        .select('*')
        .limit(300);

      if (status && status !== 'all') {
        query = query.eq('status', status);
      }

      const {data, error} = await query;
      if (error) throw error;

      const rows = (data || [])
        .map((r) => normalizePaymentRow(r as Record<string, unknown>))
        .filter((item) => {
          if (!q) return true;
          const hay = [
            item.student_name,
            item.student_phone,
            item.transaction_ref,
            item.package_name,
            item.payment_method,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          return hay.includes(q);
        })
        .sort((a, b) => b.created_at.localeCompare(a.created_at));

      res.json({configured: true, demoMode: false, items: rows});
    } catch (err) {
      const msg = formatServerError(err, 'Failed to load payments.');
      res.status(502).json({error: msg});
    }
  });

  app.post(
    '/api/payments/:id/approve',
    requireAdminAuth,
    requireModuleAccess('payments'),
    async (req: Request, res: Response) => {
      const id = String(req.params.id || '').trim();
      const durationMinutes = Number(req.body?.durationMinutes);
      if (
        !id ||
        !Number.isFinite(durationMinutes) ||
        durationMinutes < 1 ||
        durationMinutes > 5256000
      ) {
        res.status(400).json({
          error: 'Valid submission id and positive durationMinutes are required.',
        });
        return;
      }

      const supabase = getSupabase();
      if (!supabase) {
        const payment = sampleStore.payments.find((p) => p.id === id);
        if (!payment) {
          res.status(404).json({error: 'Payment submission not found.'});
          return;
        }
        const curStatus = String(payment.status || '').toLowerCase();
        if (curStatus !== 'pending') {
          res.status(409).json({
            error: `This receipt has already been ${curStatus}. Refreshing list to stay in sync.`,
            status: curStatus,
          });
          return;
        }
        payment.status = 'approved';
        payment.duration_minutes = Math.round(durationMinutes);
        payment.reviewed_at = new Date().toISOString();
        payment.rejection_reason = null;

        const student = sampleStore.students.find((s) => s.id === payment.student_id);
        if (student) {
          student.pending_packages = [
            ...(Array.isArray(student.pending_packages) ? student.pending_packages : []),
            {
              package_name: payment.package_name || 'Approved Package',
              duration_minutes: Math.round(durationMinutes),
            },
          ];
        }
        res.json({ok: true, demoMode: true, telegramSynced: false, data: payment});
        return;
      }

      try {
        // 1. Verify current status so a Telegram-rejected/approved receipt cannot be overwritten
        const existingRes = await supabase
          .from('payment_submissions')
          .select('*')
          .eq('id', id)
          .maybeSingle();

        if (existingRes.error) throw existingRes.error;
        if (!existingRes.data) {
          res.status(404).json({error: 'Payment submission not found.'});
          return;
        }
        const currentStatus = String(
          (existingRes.data as Record<string, unknown>).status || ''
        ).toLowerCase();
        if (currentStatus !== 'pending') {
          res.status(409).json({
            error: `This receipt was already ${currentStatus} (likely in Telegram or by another admin).`,
            status: currentStatus,
          });
          return;
        }

        const actor = (req as AuthedRequest).adminUser;
        const adminLabel = actor?.fullName || actor?.email || 'Admin';
        const roundedMinutes = Math.round(durationMinutes);

        // 2. Match Cloudflare Worker (workers.js) 3-arg signature first, then fall back
        let rpcResult = await supabase.rpc('approve_payment_submission', {
          p_submission_id: id,
          p_duration_minutes: roundedMinutes,
          p_admin_notes: `Approved (${formatDurationHuman(roundedMinutes)}) via Admin Dashboard by ${adminLabel}`,
        });

        if (
          rpcResult.error &&
          (rpcResult.error.code === 'PGRST202' ||
            rpcResult.error.message?.includes('Could not find the function'))
        ) {
          rpcResult = await supabase.rpc('approve_payment_submission', {
            p_submission_id: id,
            p_duration_minutes: roundedMinutes,
          });
        }

        if (
          rpcResult.error &&
          (rpcResult.error.code === 'PGRST202' ||
            rpcResult.error.message?.includes('Could not find the function'))
        ) {
          rpcResult = await supabase.rpc('approve_payment_submission', {
            submission_id: id,
            duration_minutes: roundedMinutes,
          });
        }

        if (rpcResult.error) throw rpcResult.error;
        if (
          rpcResult.data &&
          typeof rpcResult.data === 'object' &&
          'success' in rpcResult.data &&
          (rpcResult.data as {success?: boolean; message?: string}).success === false
        ) {
          res.status(409).json({
            error:
              (rpcResult.data as {message?: string}).message ||
              'Failed to approve payment submission.',
          });
          return;
        }

        // 3. Remove Approve/Reject buttons in Telegram & update caption so both sides match
        const telegramSynced = await syncTelegramMessageAfterReview({
          payment: existingRes.data as Record<string, unknown>,
          action: 'approved',
          adminLabel,
          durationMinutes: roundedMinutes,
        });

        res.json({ok: true, telegramSynced, data: rpcResult.data});
      } catch (err) {
        const msg = formatServerError(err, 'Failed to approve payment.');
        res.status(502).json({error: msg});
      }
    }
  );

  app.post(
    '/api/payments/:id/reject',
    requireAdminAuth,
    requireModuleAccess('payments'),
    async (req: Request, res: Response) => {
      const id = String(req.params.id || '').trim();
      const reason =
        typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
      if (!id || !reason || reason.length > 500) {
        res.status(400).json({error: 'Valid rejection reason is required.'});
        return;
      }

      const supabase = getSupabase();
      if (!supabase) {
        const payment = sampleStore.payments.find((p) => p.id === id);
        if (!payment) {
          res.status(404).json({error: 'Payment submission not found.'});
          return;
        }
        const curStatus = String(payment.status || '').toLowerCase();
        if (curStatus !== 'pending') {
          res.status(409).json({
            error: `This receipt has already been ${curStatus}. Refreshing list to stay in sync.`,
            status: curStatus,
          });
          return;
        }
        payment.status = 'rejected';
        payment.rejection_reason = reason;
        payment.reviewed_at = new Date().toISOString();
        res.json({ok: true, demoMode: true, telegramSynced: false, data: payment});
        return;
      }

      try {
        // 1. Verify current status so a Telegram-approved/rejected receipt cannot be overwritten
        const existingRes = await supabase
          .from('payment_submissions')
          .select('*')
          .eq('id', id)
          .maybeSingle();

        if (existingRes.error) throw existingRes.error;
        if (!existingRes.data) {
          res.status(404).json({error: 'Payment submission not found.'});
          return;
        }
        const currentStatus = String(
          (existingRes.data as Record<string, unknown>).status || ''
        ).toLowerCase();
        if (currentStatus !== 'pending') {
          res.status(409).json({
            error: `This receipt was already ${currentStatus} (likely in Telegram or by another admin).`,
            status: currentStatus,
          });
          return;
        }

        const actor = (req as AuthedRequest).adminUser;
        const adminLabel = actor?.fullName || actor?.email || 'Admin';
        const fullReason = `${reason} (by ${adminLabel})`;

        let rpcResult = await supabase.rpc('reject_payment_submission', {
          p_submission_id: id,
          p_reason: fullReason,
        });

        if (
          rpcResult.error &&
          (rpcResult.error.code === 'PGRST202' ||
            rpcResult.error.message?.includes('Could not find the function'))
        ) {
          rpcResult = await supabase.rpc('reject_payment_submission', {
            submission_id: id,
            reason: fullReason,
          });
        }

        if (rpcResult.error) throw rpcResult.error;
        if (
          rpcResult.data &&
          typeof rpcResult.data === 'object' &&
          'success' in rpcResult.data &&
          (rpcResult.data as {success?: boolean; message?: string}).success === false
        ) {
          res.status(409).json({
            error:
              (rpcResult.data as {message?: string}).message ||
              'Failed to reject payment submission.',
          });
          return;
        }

        // 2. Remove Approve/Reject buttons in Telegram & update caption so both sides match
        const telegramSynced = await syncTelegramMessageAfterReview({
          payment: existingRes.data as Record<string, unknown>,
          action: 'rejected',
          adminLabel,
          reason,
        });

        res.json({ok: true, telegramSynced, data: rpcResult.data});
      } catch (err) {
        const msg = formatServerError(err, 'Failed to reject payment.');
        res.status(502).json({error: msg});
      }
    }
  );

  app.get(
    '/api/receipt-image',
    requireAdminAuth,
    requireModuleAccess('payments'),
    async (req: Request, res: Response) => {
      const telegramFileId =
        typeof req.query.telegram_file_id === 'string'
          ? req.query.telegram_file_id.trim()
          : '';
      const legacyUrl =
        typeof req.query.url === 'string' ? req.query.url.trim() : '';

      // Sample receipt preview for demo mode
      if (telegramFileId.startsWith('demo_') && !getSupabase()) {
        const payment = sampleStore.payments.find(
          (p) => p.telegram_file_id === telegramFileId
        );
        const svg = renderSampleReceiptSvg(payment, telegramFileId);
        res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
        res.setHeader('Content-Security-Policy', "default-src 'none'");
        res.setHeader('Cache-Control', 'private, max-age=120');
        res.send(svg);
        return;
      }

      try {
        if (telegramFileId) {
          const tgToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
          if (!tgToken) {
            res.status(503).json({error: 'TELEGRAM_BOT_TOKEN is not configured.'});
            return;
          }
          if (!/^[A-Za-z0-9_-]{8,256}$/.test(telegramFileId)) {
            res.status(400).json({error: 'Invalid telegram_file_id format.'});
            return;
          }

          const getFileRes = await fetch(
            `https://api.telegram.org/bot${encodeURIComponent(
              tgToken
            )}/getFile?file_id=${encodeURIComponent(telegramFileId)}`,
            {signal: AbortSignal.timeout(10000)}
          );
          if (!getFileRes.ok) {
            res.status(502).json({error: 'Telegram getFile request failed.'});
            return;
          }
          const getFileJson = (await getFileRes.json()) as {
            ok?: boolean;
            result?: {file_path?: string};
          };
          const filePath = getFileJson?.result?.file_path;
          if (
            !getFileJson.ok ||
            !filePath ||
            filePath.includes('..') ||
            filePath.startsWith('/') ||
            !/^[A-Za-z0-9_./-]+$/.test(filePath)
          ) {
            res.status(404).json({error: 'Telegram receipt file not found.'});
            return;
          }

          const imgRes = await fetch(
            `https://api.telegram.org/file/bot${encodeURIComponent(
              tgToken
            )}/${filePath}`,
            {signal: AbortSignal.timeout(15000)}
          );
          if (!imgRes.ok) {
            res.status(502).json({error: 'Failed to stream receipt from Telegram.'});
            return;
          }
          const contentType = imgRes.headers.get('content-type') || 'image/jpeg';
          if (
            !contentType.startsWith('image/') &&
            contentType !== 'application/octet-stream'
          ) {
            res.status(415).json({error: 'Unsupported receipt media type.'});
            return;
          }
          const buffer = Buffer.from(await imgRes.arrayBuffer());
          res.setHeader(
            'Content-Type',
            contentType === 'application/octet-stream' ? 'image/jpeg' : contentType
          );
          res.setHeader('Cache-Control', 'private, max-age=300');
          res.send(buffer);
          return;
        }

        if (legacyUrl) {
          const dataMatch = legacyUrl.match(
            /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/i
          );
          if (dataMatch) {
            const buf = Buffer.from(dataMatch[2], 'base64');
            res.setHeader('Content-Type', dataMatch[1].toLowerCase());
            res.setHeader('Cache-Control', 'private, max-age=300');
            res.send(buf);
            return;
          }

          let parsed: URL;
          try {
            parsed = new URL(legacyUrl);
          } catch {
            res.status(400).json({error: 'Invalid legacy receipt URL.'});
            return;
          }
          if (parsed.protocol !== 'https:' || !isAllowedReceiptHost(parsed.hostname)) {
            res.status(403).json({
              error: 'Receipt URL host is not on the permitted HTTPS storage allowlist.',
            });
            return;
          }

          const imgRes = await fetch(parsed.toString(), {
            signal: AbortSignal.timeout(15000),
          });
          if (!imgRes.ok) {
            res.status(502).json({error: 'Failed to fetch legacy receipt image.'});
            return;
          }
          const contentType = imgRes.headers.get('content-type') || '';
          if (!contentType.startsWith('image/') || contentType.includes('svg')) {
            res.status(415).json({error: 'Unsupported legacy receipt image type.'});
            return;
          }
          const buffer = Buffer.from(await imgRes.arrayBuffer());
          res.setHeader('Content-Type', contentType);
          res.setHeader('Cache-Control', 'private, max-age=300');
          res.send(buffer);
          return;
        }

        res.status(400).json({error: 'Provide telegram_file_id or url.'});
      } catch (err) {
        const msg =
          formatServerError(err, 'Error loading receipt image.');
        res.status(502).json({error: msg});
      }
    }
  );

  // ------------------------------------------------------------------
  // Students & Device Lock Management
  // ------------------------------------------------------------------
  app.get(
    '/api/students',
    requireAdminAuth,
    requireModuleAccess('students'),
    async (req: Request, res: Response) => {
    const supabase = getSupabase();
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const grade = typeof req.query.grade === 'string' ? req.query.grade : 'all';
    const stream = typeof req.query.stream === 'string' ? req.query.stream : 'all';
    const status = typeof req.query.status === 'string' ? req.query.status : 'all';

    if (!supabase) {
      const items = sampleStore.students
        .map((row) => normalizeStudentRow(row as unknown as Record<string, unknown>))
        .filter((s) => {
          if (grade !== 'all' && String(s.grade ?? '') !== grade) return false;
          if (stream !== 'all' && (s.stream || '').toLowerCase() !== stream.toLowerCase()) {
            return false;
          }
          if (status === 'active' && !s.is_active) return false;
          if (status === 'suspended' && s.is_active) return false;
          if (!q) return true;
          return `${s.full_name} ${s.phone_number}`.toLowerCase().includes(q);
        });
      res.json({configured: true, demoMode: true, items});
      return;
    }

    try {
      const {data, error} = await supabase
        .from('students')
        .select('*')
        .limit(500);

      if (error) throw error;

      const items = (data || [])
        .map((row) => normalizeStudentRow(row as Record<string, unknown>))
        .filter((s) => {
          if (grade !== 'all' && String(s.grade ?? '') !== grade) return false;
          if (
            stream !== 'all' &&
            (s.stream || '').toLowerCase() !== stream.toLowerCase()
          ) {
            return false;
          }
          if (status === 'active' && !s.is_active) return false;
          if (status === 'suspended' && s.is_active) return false;
          if (!q) return true;
          return `${s.full_name || ''} ${s.phone_number || ''}`.toLowerCase().includes(q);
        })
        .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));

      res.json({configured: true, demoMode: false, items});
    } catch (err) {
      const msg = formatServerError(err, 'Failed to load students.');
      res.status(502).json({error: msg});
    }
  });

  app.post(
    '/api/students/:id/reset-device',
    requireAdminAuth,
    requireModuleAccess('students'),
    async (req: Request, res: Response) => {
      const id = String(req.params.id || '').trim();
      if (!id) {
        res.status(400).json({error: 'Student ID is required.'});
        return;
      }

      const supabase = getSupabase();
      if (!supabase) {
        const student = sampleStore.students.find((s) => s.id === id);
        if (!student) {
          res.status(404).json({error: 'Student not found.'});
          return;
        }
        student.active_device_id = null;
        student.active_session_token = null;
        res.json({ok: true, demoMode: true, student});
        return;
      }

      try {
        const existing = await supabase
          .from('students')
          .select('*')
          .eq('id', id)
          .maybeSingle();
        if (existing.error) throw existing.error;
        if (!existing.data) {
          res.status(404).json({error: 'Student not found.'});
          return;
        }
        const patch = pickExistingColumns(
          existing.data as Record<string, unknown>,
          [
            ['active_session_token', null],
            ['session_token', null],
            ['active_device_id', null],
            ['device_id', null],
            ['bound_device_id', null],
          ],
          {active_session_token: null, active_device_id: null}
        );
        if (Object.keys(patch).length === 0) {
          res.status(400).json({
            error:
              'Your students table does not have active_device_id or active_session_token columns yet.',
          });
          return;
        }
        const {data, error} = await supabase
          .from('students')
          .update(patch)
          .eq('id', id)
          .select()
          .single();
        if (error) throw error;
        res.json({ok: true, student: normalizeStudentRow(data as Record<string, unknown>)});
      } catch (err) {
        const msg =
          formatServerError(err, 'Failed to reset device lock.');
        res.status(502).json({error: msg});
      }
    }
  );

  app.post(
    '/api/students/:id/grant-package',
    requireAdminAuth,
    requireModuleAccess('students'),
    async (req: Request, res: Response) => {
      const id = String(req.params.id || '').trim();
      const durationMinutes = Number(req.body?.durationMinutes || 0);
      const customExpiresAt =
        typeof req.body?.expiresAt === 'string' ? req.body.expiresAt.trim() : '';

      let targetExpiresAt: string;
      if (customExpiresAt) {
        const parsed = new Date(customExpiresAt);
        if (Number.isNaN(parsed.getTime())) {
          res.status(400).json({error: 'Invalid expiration date.'});
          return;
        }
        targetExpiresAt = parsed.toISOString();
      } else if (Number.isFinite(durationMinutes) && durationMinutes >= 1) {
        targetExpiresAt = new Date(
          Date.now() + durationMinutes * 60 * 1000
        ).toISOString();
      } else {
        res.status(400).json({
          error: 'Provide either durationMinutes or a valid expiresAt timestamp.',
        });
        return;
      }

      const supabase = getSupabase();
      if (!supabase) {
        const student = sampleStore.students.find((s) => s.id === id);
        if (!student) {
          res.status(404).json({error: 'Student not found.'});
          return;
        }
        student.package_expires_at = targetExpiresAt;
        res.json({ok: true, demoMode: true, student});
        return;
      }

      try {
        const existing = await supabase
          .from('students')
          .select('*')
          .eq('id', id)
          .maybeSingle();
        if (existing.error) throw existing.error;
        if (!existing.data) {
          res.status(404).json({error: 'Student not found.'});
          return;
        }
        const expiryCandidates: Array<[string, unknown]> = [
          ['package_expires_at', targetExpiresAt],
          ['subscription_expires_at', targetExpiresAt],
          ['access_expires_at', targetExpiresAt],
          ['plan_expires_at', targetExpiresAt],
          ['expires_at', targetExpiresAt],
          ['expiry_date', targetExpiresAt],
          ['paid_until', targetExpiresAt],
          ['premium_until', targetExpiresAt],
        ];
        const rowKeys = new Set(Object.keys(existing.data as Record<string, unknown>));
        const match = expiryCandidates.find(([col]) => rowKeys.has(col));
        if (!match) {
          res.status(400).json({
            error:
              'Your students table is missing package_expires_at. Run supabase_fix_permissions.sql in Supabase SQL Editor to add it.',
          });
          return;
        }
        const {data, error} = await supabase
          .from('students')
          .update({[match[0]]: match[1]})
          .eq('id', id)
          .select()
          .single();
        if (error) throw error;
        res.json({ok: true, student: normalizeStudentRow(data as Record<string, unknown>)});
      } catch (err) {
        const msg =
          formatServerError(err, 'Failed to grant package.');
        res.status(502).json({error: msg});
      }
    }
  );

  app.patch(
    '/api/students/:id/status',
    requireAdminAuth,
    requireModuleAccess('students'),
    async (req: Request, res: Response) => {
      const id = String(req.params.id || '').trim();
      const isActive = req.body?.isActive;
      if (!id || typeof isActive !== 'boolean') {
        res.status(400).json({error: 'Valid student id and isActive boolean required.'});
        return;
      }

      const supabase = getSupabase();
      if (!supabase) {
        const student = sampleStore.students.find((s) => s.id === id);
        if (!student) {
          res.status(404).json({error: 'Student not found.'});
          return;
        }
        student.is_active = isActive;
        res.json({ok: true, demoMode: true, student});
        return;
      }

      try {
        const existing = await supabase
          .from('students')
          .select('*')
          .eq('id', id)
          .maybeSingle();
        if (existing.error) throw existing.error;
        if (!existing.data) {
          res.status(404).json({error: 'Student not found.'});
          return;
        }
        const rowKeys = new Set(Object.keys(existing.data as Record<string, unknown>));
        const patch: Record<string, unknown> = {};
        if (rowKeys.has('is_active')) patch.is_active = isActive;
        else if (rowKeys.has('status')) patch.status = isActive ? 'active' : 'suspended';
        else {
          res.status(400).json({
            error:
              'Your students table does not have an is_active or status column yet.',
          });
          return;
        }
        const {data, error} = await supabase
          .from('students')
          .update(patch)
          .eq('id', id)
          .select()
          .single();
        if (error) throw error;
        res.json({ok: true, student: normalizeStudentRow(data as Record<string, unknown>)});
      } catch (err) {
        const msg =
          formatServerError(err, 'Failed to update student status.');
        res.status(502).json({error: msg});
      }
    }
  );

  // ------------------------------------------------------------------
  // Learning Content Inventory & Health Check
  // ------------------------------------------------------------------
  app.get(
    '/api/contents',
    requireAdminAuth,
    requireModuleAccess('contents'),
    async (req: Request, res: Response) => {
    const supabase = getSupabase();
    const grade = typeof req.query.grade === 'string' ? req.query.grade : 'all';
    const subject = typeof req.query.subject === 'string' ? req.query.subject : 'all';
    const contentType =
      typeof req.query.content_type === 'string' ? req.query.content_type : 'all';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

    if (!supabase) {
      const items = sampleStore.contents
        .filter((c) => {
          if (grade !== 'all' && String(c.grade) !== grade) return false;
          if (subject !== 'all' && c.subject !== subject) return false;
          if (contentType !== 'all' && c.content_type !== contentType) return false;
          if (!q) return true;
          return `${c.title} ${c.subject} ${c.description || ''}`
            .toLowerCase()
            .includes(q);
        })
        .map((c) => ({
          ...c,
          parsed_questions:
            c.content_type === 'question_json' || c.content_type === 'entrance_json'
              ? parseQuestionCounts(c.description)
              : null,
        }));
      res.json({configured: true, demoMode: true, items});
      return;
    }

    try {
      let query = supabase
        .from('learning_contents')
        .select('*')
        .order('grade', {ascending: true})
        .order('subject', {ascending: true})
        .order('unit', {ascending: true});

      if (grade !== 'all' && /^\d+$/.test(grade)) {
        query = query.eq('grade', Number(grade));
      }
      if (subject !== 'all') {
        query = query.eq('subject', subject);
      }
      if (contentType !== 'all') {
        query = query.eq('content_type', contentType);
      }

      const {data, error} = await query;
      if (error) throw error;

      const items = (data || [])
        .filter((c) => {
          if (!q) return true;
          return `${c.title || ''} ${c.subject || ''} ${c.description || ''}`
            .toLowerCase()
            .includes(q);
        })
        .map((c) => ({
          ...c,
          parsed_questions:
            c.content_type === 'question_json' || c.content_type === 'entrance_json'
              ? parseQuestionCounts(c.description)
              : null,
        }));

      res.json({configured: true, demoMode: false, items});
    } catch (err) {
      const msg = formatServerError(err, 'Failed to load contents.');
      res.status(502).json({error: msg});
    }
  });

  app.post(
    '/api/contents',
    requireAdminAuth,
    requireModuleAccess('contents'),
    async (req: Request, res: Response) => {
    const {
      title,
      grade,
      subject,
      unit,
      stream,
      content_type,
      file_url,
      description,
      is_active,
    } = req.body || {};

    const safeUrl = typeof file_url === 'string' ? validateSafeHttpsUrl(file_url) : null;
    if (
      typeof title !== 'string' ||
      !title.trim() ||
      ![9, 10, 11, 12].includes(Number(grade)) ||
      typeof subject !== 'string' ||
      !subject.trim() ||
      !Number.isFinite(Number(unit)) ||
      !['short_note', 'question_json', 'entrance_json', 'video'].includes(
        String(content_type)
      ) ||
      !safeUrl
    ) {
      res.status(400).json({
        error:
          'Invalid content fields. Ensure grade (9-12), unit, content_type, and a valid https:// file_url are provided.',
      });
      return;
    }

    const supabase = getSupabase();
    if (!supabase) {
      const newItem = {
        id: `cnt-${Date.now()}`,
        title: title.trim(),
        grade: Number(grade),
        subject: subject.trim(),
        unit: Number(unit),
        stream: typeof stream === 'string' && stream.trim() ? stream.trim() : null,
        content_type: String(content_type),
        file_url: safeUrl,
        description:
          typeof description === 'string' && description.trim()
            ? description.trim()
            : null,
        is_active: typeof is_active === 'boolean' ? is_active : true,
        created_at: new Date().toISOString(),
      };
      sampleStore.contents.unshift(newItem);
      res.status(201).json({ok: true, demoMode: true, item: newItem});
      return;
    }

    try {
      const {data, error} = await supabase
        .from('learning_contents')
        .insert({
          title: title.trim(),
          grade: Number(grade),
          subject: subject.trim(),
          unit: Number(unit),
          stream: typeof stream === 'string' && stream.trim() ? stream.trim() : null,
          content_type: String(content_type),
          file_url: safeUrl,
          description:
            typeof description === 'string' && description.trim()
              ? description.trim()
              : null,
          is_active: typeof is_active === 'boolean' ? is_active : true,
        })
        .select()
        .single();
      if (error) throw error;
      res.status(201).json({ok: true, item: data});
    } catch (err) {
      const msg = formatServerError(err, 'Failed to create content.');
      res.status(502).json({error: msg});
    }
  });

  app.patch(
    '/api/contents/:id',
    requireAdminAuth,
    requireModuleAccess('contents'),
    async (req: Request, res: Response) => {
      const id = String(req.params.id || '').trim();
      if (!id) {
        res.status(400).json({error: 'Content ID is required.'});
        return;
      }

      const patch: Record<string, unknown> = {};
      if (typeof req.body?.title === 'string' && req.body.title.trim()) {
        patch.title = req.body.title.trim();
      }
      if (req.body?.grade !== undefined && [9, 10, 11, 12].includes(Number(req.body.grade))) {
        patch.grade = Number(req.body.grade);
      }
      if (typeof req.body?.subject === 'string' && req.body.subject.trim()) {
        patch.subject = req.body.subject.trim();
      }
      if (req.body?.unit !== undefined && Number.isFinite(Number(req.body.unit))) {
        patch.unit = Number(req.body.unit);
      }
      if (req.body?.stream !== undefined) {
        patch.stream =
          typeof req.body.stream === 'string' && req.body.stream.trim()
            ? req.body.stream.trim()
            : null;
      }
      if (
        typeof req.body?.content_type === 'string' &&
        ['short_note', 'question_json', 'entrance_json', 'video'].includes(
          req.body.content_type
        )
      ) {
        patch.content_type = req.body.content_type;
      }
      if (typeof req.body?.file_url === 'string') {
        const safe = validateSafeHttpsUrl(req.body.file_url);
        if (!safe) {
          res.status(400).json({error: 'file_url must be a valid https:// URL.'});
          return;
        }
        patch.file_url = safe;
      }
      if (req.body?.description !== undefined) {
        patch.description =
          typeof req.body.description === 'string' && req.body.description.trim()
            ? req.body.description.trim()
            : null;
      }
      if (typeof req.body?.is_active === 'boolean') {
        patch.is_active = req.body.is_active;
      }

      if (Object.keys(patch).length === 0) {
        res.status(400).json({error: 'No valid fields to update.'});
        return;
      }

      const supabase = getSupabase();
      if (!supabase) {
        const idx = sampleStore.contents.findIndex((c) => c.id === id);
        if (idx === -1) {
          res.status(404).json({error: 'Content item not found.'});
          return;
        }
        sampleStore.contents[idx] = {...sampleStore.contents[idx], ...patch};
        res.json({ok: true, demoMode: true, item: sampleStore.contents[idx]});
        return;
      }

      try {
        const {data, error} = await supabase
          .from('learning_contents')
          .update(patch)
          .eq('id', id)
          .select()
          .single();
        if (error) throw error;
        res.json({ok: true, item: data});
      } catch (err) {
        const msg = formatServerError(err, 'Failed to update content.');
        res.status(502).json({error: msg});
      }
    }
  );

  app.delete(
    '/api/contents/:id',
    requireAdminAuth,
    requireModuleAccess('contents'),
    async (req: Request, res: Response) => {
      const id = String(req.params.id || '').trim();
      if (!id) {
        res.status(400).json({error: 'Content ID is required.'});
        return;
      }

      const supabase = getSupabase();
      if (!supabase) {
        sampleStore.contents = sampleStore.contents.filter((c) => c.id !== id);
        res.json({ok: true, demoMode: true});
        return;
      }

      try {
        const {error} = await supabase
          .from('learning_contents')
          .delete()
          .eq('id', id);
        if (error) throw error;
        res.json({ok: true});
      } catch (err) {
        const msg = formatServerError(err, 'Failed to delete content.');
        res.status(502).json({error: msg});
      }
    }
  );

  // ------------------------------------------------------------------
  // Question Bank CRUD, Bulk Import & Hugging Face Sync
  // ------------------------------------------------------------------
  const normalizeAnswerCode = (raw: unknown): 'A' | 'B' | 'C' | 'D' | null => {
    if (raw === null || raw === undefined) return null;
    const s = String(raw).trim().toUpperCase();
    if (s === 'A' || s === 'B' || s === 'C' || s === 'D') return s;
    if (s === '0') return 'A';
    if (s === '1') return 'B';
    if (s === '2') return 'C';
    if (s === '3') return 'D';
    const lead = s.match(/^([ABCD])[).:\s]/);
    return lead ? (lead[1] as 'A' | 'B' | 'C' | 'D') : null;
  };

  const normalizeQuestionOptions = (raw: Record<string, unknown>) => {
    let A = '';
    let B = '';
    let C = '';
    let D = '';
    const opts = raw.options ?? raw.choices;
    if (opts && typeof opts === 'object' && !Array.isArray(opts)) {
      const o = opts as Record<string, unknown>;
      A = String(o.A ?? o.a ?? '').trim();
      B = String(o.B ?? o.b ?? '').trim();
      C = String(o.C ?? o.c ?? '').trim();
      D = String(o.D ?? o.d ?? '').trim();
    } else if (Array.isArray(opts)) {
      A = String(opts[0] ?? '').trim();
      B = String(opts[1] ?? '').trim();
      C = String(opts[2] ?? '').trim();
      D = String(opts[3] ?? '').trim();
    } else {
      A = String(raw.option_a ?? raw.choice_a ?? raw.a ?? '').trim();
      B = String(raw.option_b ?? raw.choice_b ?? raw.b ?? '').trim();
      C = String(raw.option_c ?? raw.choice_c ?? raw.c ?? '').trim();
      D = String(raw.option_d ?? raw.choice_d ?? raw.d ?? '').trim();
    }
    return {A, B, C, D};
  };

  const validateQuestionPayload = (
    raw: Record<string, unknown>,
    fallbackCategory: 'practice' | 'exam' | 'quiz' = 'practice',
    fallbackSource?: string | null
  ): {item?: Omit<QuestionItem, 'id' | 'created_at' | 'updated_at'>; error?: string} => {
    const questionText = String(
      raw.question_text ?? raw.question ?? raw.stem ?? raw.prompt ?? raw.text ?? ''
    ).trim();
    if (!questionText || questionText.length < 4) {
      return {error: 'Question text must be at least 4 characters.'};
    }

    const options = normalizeQuestionOptions(raw);
    if (!options.A || !options.B) {
      return {error: 'At least Option A and Option B are required.'};
    }

    const rawAns =
      raw.correct_answer ?? raw.answer ?? raw.correct ?? raw.correct_option ?? raw.correct_index ?? raw.correctIndex;
    let correctAnswer = normalizeAnswerCode(rawAns);
    if (!correctAnswer && rawAns !== undefined && rawAns !== null) {
      const t = String(rawAns).trim().toLowerCase();
      if (t && t === options.A.toLowerCase()) correctAnswer = 'A';
      else if (t && t === options.B.toLowerCase()) correctAnswer = 'B';
      else if (t && t === options.C.toLowerCase()) correctAnswer = 'C';
      else if (t && t === options.D.toLowerCase()) correctAnswer = 'D';
    }
    if (!correctAnswer) {
      return {error: 'correct_answer must be A, B, C, or D.'};
    }

    const gradeNum = Number(raw.grade ?? 12);
    const grade = [9, 10, 11, 12].includes(gradeNum) ? gradeNum : 12;
    const subject = String(raw.subject ?? 'General').trim() || 'General';
    const unitNum = Number(raw.unit ?? raw.chapter ?? 1);
    const unit = Number.isFinite(unitNum) && unitNum >= 1 ? Math.round(unitNum) : 1;

    const streamRaw = String(raw.stream ?? '').trim().toLowerCase();
    const stream = streamRaw.startsWith('nat')
      ? 'Natural'
      : streamRaw.startsWith('soc')
        ? 'Social'
        : 'Common';

    const catRaw = String(raw.category ?? raw.type ?? raw.question_type ?? fallbackCategory)
      .trim()
      .toLowerCase();
    const category: 'practice' | 'exam' | 'quiz' =
      catRaw.includes('exam') || catRaw.includes('entrance')
        ? 'exam'
        : catRaw.includes('quiz')
          ? 'quiz'
          : 'practice';

    const rawYear = raw.exam_year ?? raw.year;
    const examYear =
      rawYear !== null && rawYear !== undefined && /^\d{4}$/.test(String(rawYear).trim())
        ? Number(String(rawYear).trim())
        : null;

    const diffRaw = String(raw.difficulty ?? 'medium').trim().toLowerCase();
    const difficulty: 'easy' | 'medium' | 'hard' =
      diffRaw === 'easy' || diffRaw === 'hard' ? diffRaw : 'medium';

    const expRaw = raw.explanation ?? raw.solution ?? raw.rationale;
    const explanation =
      typeof expRaw === 'string' && expRaw.trim() ? expRaw.trim() : null;

    const sourceFile =
      typeof raw.source_file === 'string' && raw.source_file.trim()
        ? raw.source_file.trim()
        : fallbackSource || null;

    return {
      item: {
        grade,
        subject,
        unit,
        stream,
        category,
        exam_year: examYear,
        question_text: questionText,
        options,
        correct_answer: correctAnswer,
        explanation,
        difficulty,
        source_file: sourceFile,
      },
    };
  };

  const normalizeQuestionRow = (row: Record<string, unknown>): QuestionItem => {
    const options = normalizeQuestionOptions(row);
    const ans = normalizeAnswerCode(row.correct_answer ?? row.answer) || 'A';
    return {
      id: String(row.id ?? ''),
      grade: Number(row.grade ?? 12),
      subject: String(row.subject ?? 'General'),
      unit: Number(row.unit ?? 1),
      stream: row.stream ? String(row.stream) : 'Common',
      category: String(row.category ?? 'practice'),
      exam_year:
        row.exam_year !== null && row.exam_year !== undefined && Number.isFinite(Number(row.exam_year))
          ? Number(row.exam_year)
          : null,
      question_text: String(row.question_text ?? row.question ?? ''),
      options,
      correct_answer: ans,
      explanation: typeof row.explanation === 'string' ? row.explanation : null,
      difficulty: String(row.difficulty ?? 'medium'),
      source_file: typeof row.source_file === 'string' ? row.source_file : null,
      created_at: String(row.created_at ?? ''),
      updated_at: typeof row.updated_at === 'string' ? row.updated_at : null,
    };
  };

  const filterQuestions = (
    list: QuestionItem[],
    query: {
      grade: string;
      subject: string;
      unit: string;
      category: string;
      stream: string;
      exam_year: string;
      q: string;
    }
  ) =>
    list.filter((item) => {
      if (query.grade !== 'all' && String(item.grade) !== query.grade) return false;
      if (
        query.subject !== 'all' &&
        item.subject.toLowerCase() !== query.subject.toLowerCase()
      ) {
        return false;
      }
      if (query.unit !== 'all' && String(item.unit) !== query.unit) return false;
      if (
        query.category !== 'all' &&
        item.category.toLowerCase() !== query.category.toLowerCase()
      ) {
        return false;
      }
      if (
        query.stream !== 'all' &&
        (item.stream || 'Common').toLowerCase() !== query.stream.toLowerCase()
      ) {
        return false;
      }
      if (query.exam_year !== 'all' && String(item.exam_year ?? '') !== query.exam_year) {
        return false;
      }
      if (!query.q) return true;
      return `${item.question_text} ${item.subject} ${item.explanation || ''} ${item.options.A} ${item.options.B} ${item.options.C} ${item.options.D}`
        .toLowerCase()
        .includes(query.q);
    });

  app.get(
    '/api/questions',
    requireAdminAuth,
    requireModuleAccess('questions'),
    async (req: Request, res: Response) => {
      const filters = {
        grade: typeof req.query.grade === 'string' ? req.query.grade : 'all',
        subject: typeof req.query.subject === 'string' ? req.query.subject : 'all',
        unit: typeof req.query.unit === 'string' ? req.query.unit : 'all',
        category: typeof req.query.category === 'string' ? req.query.category : 'all',
        stream: typeof req.query.stream === 'string' ? req.query.stream : 'all',
        exam_year: typeof req.query.exam_year === 'string' ? req.query.exam_year : 'all',
        q: typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '',
      };

      const supabase = getSupabase();
      if (!supabase) {
        const items = filterQuestions(sampleStore.questions, filters);
        res.json({
          configured: true,
          demoMode: true,
          needsSqlMigration: false,
          items,
        });
        return;
      }

      try {
        let query = supabase
          .from('questions')
          .select('*')
          .order('created_at', {ascending: false})
          .limit(2000);

        if (filters.grade !== 'all' && /^\d+$/.test(filters.grade)) {
          query = query.eq('grade', Number(filters.grade));
        }
        if (filters.subject !== 'all') {
          query = query.eq('subject', filters.subject);
        }
        if (filters.unit !== 'all' && /^\d+$/.test(filters.unit)) {
          query = query.eq('unit', Number(filters.unit));
        }
        if (filters.category !== 'all') {
          query = query.eq('category', filters.category);
        }
        if (filters.stream !== 'all') {
          query = query.eq('stream', filters.stream);
        }
        if (filters.exam_year !== 'all' && /^\d{4}$/.test(filters.exam_year)) {
          query = query.eq('exam_year', Number(filters.exam_year));
        }

        const {data, error} = await query;
        if (error) {
          if (isMissingTableError(error)) {
            const items = filterQuestions(sampleStore.questions, filters);
            res.json({
              configured: true,
              demoMode: false,
              needsSqlMigration: true,
              items,
            });
            return;
          }
          throw error;
        }

        const items = filterQuestions(
          (data || []).map((row) => normalizeQuestionRow(row as Record<string, unknown>)),
          filters
        );
        res.json({
          configured: true,
          demoMode: false,
          needsSqlMigration: false,
          items,
        });
      } catch (err) {
        const msg = formatServerError(err, 'Failed to load questions.');
        res.status(502).json({error: msg});
      }
    }
  );

  app.post(
    '/api/questions',
    requireAdminAuth,
    requireModuleAccess('questions'),
    async (req: Request, res: Response) => {
      const checked = validateQuestionPayload((req.body || {}) as Record<string, unknown>);
      if (!checked.item) {
        res.status(400).json({error: checked.error || 'Invalid question payload.'});
        return;
      }

      const supabase = getSupabase();
      const nowIso = new Date().toISOString();
      if (!supabase) {
        const item: QuestionItem = {
          id: `q-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          ...checked.item,
          created_at: nowIso,
          updated_at: nowIso,
        };
        sampleStore.questions.unshift(item);
        res.status(201).json({ok: true, demoMode: true, item});
        return;
      }

      try {
        const {data, error} = await supabase
          .from('questions')
          .insert({
            ...checked.item,
            updated_at: nowIso,
          })
          .select()
          .single();
        if (error) {
          if (isMissingTableError(error)) {
            const item: QuestionItem = {
              id: `q-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
              ...checked.item,
              created_at: nowIso,
              updated_at: nowIso,
            };
            sampleStore.questions.unshift(item);
            res.status(201).json({
              ok: true,
              needsSqlMigration: true,
              item,
            });
            return;
          }
          throw error;
        }
        res.status(201).json({
          ok: true,
          item: normalizeQuestionRow(data as Record<string, unknown>),
        });
      } catch (err) {
        const msg = formatServerError(err, 'Failed to create question.');
        res.status(502).json({error: msg});
      }
    }
  );

  app.post(
    '/api/questions/bulk',
    requireAdminAuth,
    requireModuleAccess('questions'),
    async (req: Request, res: Response) => {
      const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
      if (rawItems.length === 0) {
        res.status(400).json({error: 'Provide a non-empty items array.'});
        return;
      }
      if (rawItems.length > 1000) {
        res.status(400).json({error: 'Maximum 1,000 questions per bulk upload.'});
        return;
      }

      const validItems: Array<Omit<QuestionItem, 'id' | 'created_at' | 'updated_at'>> = [];
      const errors: Array<{row: number; message: string}> = [];
      const sourceLabel =
        typeof req.body?.source_file === 'string' && req.body.source_file.trim()
          ? req.body.source_file.trim()
          : null;

      rawItems.forEach((raw: unknown, idx: number) => {
        if (!raw || typeof raw !== 'object') {
          errors.push({row: idx + 1, message: 'Row must be an object.'});
          return;
        }
        const checked = validateQuestionPayload(
          raw as Record<string, unknown>,
          'practice',
          sourceLabel
        );
        if (checked.item) validItems.push(checked.item);
        else errors.push({row: idx + 1, message: checked.error || 'Invalid question.'});
      });

      if (validItems.length === 0) {
        res.status(400).json({
          error: 'No valid questions found in upload.',
          inserted: 0,
          skipped: errors.length,
          errors: errors.slice(0, 25),
        });
        return;
      }

      const nowIso = new Date().toISOString();
      const supabase = getSupabase();

      const insertIntoSample = (needsSqlMigration: boolean) => {
        const created = validItems.map((it, idx) => ({
          id: `q-bulk-${Date.now()}-${idx}`,
          ...it,
          created_at: nowIso,
          updated_at: nowIso,
        }));
        sampleStore.questions = [...created, ...sampleStore.questions];
        res.status(201).json({
          ok: true,
          storage: needsSqlMigration ? 'memory' : 'demo',
          needsSqlMigration,
          inserted: created.length,
          skipped: errors.length,
          errors: errors.slice(0, 25),
        });
      };

      if (!supabase) {
        insertIntoSample(false);
        return;
      }

      try {
        const rows = validItems.map((it) => ({
          ...it,
          updated_at: nowIso,
        }));
        const chunkSize = 200;
        let inserted = 0;
        for (let i = 0; i < rows.length; i += chunkSize) {
          const chunk = rows.slice(i, i + chunkSize);
          const {data, error} = await supabase.from('questions').insert(chunk).select('id');
          if (error) {
            if (isMissingTableError(error) && i === 0) {
              insertIntoSample(true);
              return;
            }
            throw error;
          }
          inserted += (data || chunk).length;
        }
        res.status(201).json({
          ok: true,
          storage: 'supabase',
          needsSqlMigration: false,
          inserted,
          skipped: errors.length,
          errors: errors.slice(0, 25),
        });
      } catch (err) {
        const msg = formatServerError(err, 'Failed to bulk import questions.');
        res.status(502).json({error: msg});
      }
    }
  );

  app.patch(
    '/api/questions/:id',
    requireAdminAuth,
    requireModuleAccess('questions'),
    async (req: Request, res: Response) => {
      const id = String(req.params.id || '').trim();
      if (!id) {
        res.status(400).json({error: 'Question ID is required.'});
        return;
      }

      const checked = validateQuestionPayload((req.body || {}) as Record<string, unknown>);
      if (!checked.item) {
        res.status(400).json({error: checked.error || 'Invalid question fields.'});
        return;
      }

      const nowIso = new Date().toISOString();
      const supabase = getSupabase();

      const updateSample = (needsSqlMigration: boolean) => {
        const idx = sampleStore.questions.findIndex((q) => q.id === id);
        if (idx === -1) {
          res.status(404).json({error: 'Question not found.'});
          return;
        }
        const updated: QuestionItem = {
          ...sampleStore.questions[idx],
          ...checked.item!,
          updated_at: nowIso,
        };
        sampleStore.questions[idx] = updated;
        res.json({ok: true, needsSqlMigration, item: updated});
      };

      if (!supabase) {
        updateSample(false);
        return;
      }

      try {
        const {data, error} = await supabase
          .from('questions')
          .update({...checked.item, updated_at: nowIso})
          .eq('id', id)
          .select()
          .single();
        if (error) {
          if (isMissingTableError(error)) {
            updateSample(true);
            return;
          }
          throw error;
        }
        res.json({
          ok: true,
          item: normalizeQuestionRow(data as Record<string, unknown>),
        });
      } catch (err) {
        const msg = formatServerError(err, 'Failed to update question.');
        res.status(502).json({error: msg});
      }
    }
  );

  app.delete(
    '/api/questions/:id',
    requireAdminAuth,
    requireModuleAccess('questions'),
    async (req: Request, res: Response) => {
      const id = String(req.params.id || '').trim();
      if (!id) {
        res.status(400).json({error: 'Question ID is required.'});
        return;
      }

      const supabase = getSupabase();
      if (!supabase) {
        sampleStore.questions = sampleStore.questions.filter((q) => q.id !== id);
        res.json({ok: true, demoMode: true});
        return;
      }

      try {
        const {error} = await supabase.from('questions').delete().eq('id', id);
        if (error) {
          if (isMissingTableError(error)) {
            sampleStore.questions = sampleStore.questions.filter((q) => q.id !== id);
            res.json({ok: true, needsSqlMigration: true});
            return;
          }
          throw error;
        }
        res.json({ok: true});
      } catch (err) {
        const msg = formatServerError(err, 'Failed to delete question.');
        res.status(502).json({error: msg});
      }
    }
  );

  const isAllowedHfHostname = (hostname: string): boolean => {
    const h = hostname.toLowerCase();
    return h === 'huggingface.co' || h.endsWith('.hf.co') || h.endsWith('.huggingface.co');
  };

  const resolveHfRepoName = async (supabase: SupabaseClient | null): Promise<string> => {
    const envRepo = (process.env.HF_DATASET_REPO || '').trim();
    if (envRepo && /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(envRepo)) {
      return envRepo;
    }
    const candidates: string[] = [];
    if (supabase) {
      try {
        const {data} = await supabase
          .from('learning_contents')
          .select('file_url')
          .limit(30);
        for (const r of data || []) {
          if (typeof r.file_url === 'string') candidates.push(r.file_url);
        }
      } catch {
        // ignore
      }
    } else {
      for (const c of sampleStore.contents) candidates.push(c.file_url);
    }
    for (const url of candidates) {
      const m = url.match(/huggingface\.co\/datasets\/([a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+)\//i);
      if (m) return m[1];
    }
    return 'schoolpage/ethio-concept-media';
  };

  const inferGradeSubjectFromPath = (path: string) => {
    const gMatch = path.match(/g(9|10|11|12)|grade[-_\s]*(9|10|11|12)/i);
    const grade = gMatch ? Number(gMatch[1] || gMatch[2]) : null;
    const lower = path.toLowerCase();
    const subjects: Array<[string, string]> = [
      ['math', 'Mathematics'],
      ['phys', 'Physics'],
      ['chem', 'Chemistry'],
      ['bio', 'Biology'],
      ['eng', 'English'],
      ['econ', 'Economics'],
      ['hist', 'History'],
      ['geo', 'Geography'],
      ['cit', 'Citizenship'],
      ['amh', 'Amharic'],
      ['ict', 'ICT'],
    ];
    let subject: string | null = null;
    for (const [needle, label] of subjects) {
      if (lower.includes(needle)) {
        subject = label;
        break;
      }
    }
    return {grade, subject};
  };

  const extractQuestionsPayload = (parsed: unknown, fallbackSource: string) => {
    const items: Array<Omit<QuestionItem, 'id' | 'created_at' | 'updated_at'>> = [];
    let practice = 0;
    let exam = 0;

    const pushList = (arr: unknown[], fallbackCategory: 'practice' | 'exam' | 'quiz') => {
      for (const row of arr) {
        if (!row || typeof row !== 'object') continue;
        const checked = validateQuestionPayload(
          row as Record<string, unknown>,
          fallbackCategory,
          fallbackSource
        );
        if (checked.item) {
          items.push(checked.item);
          if (checked.item.category === 'exam') exam += 1;
          else practice += 1;
        }
      }
    };

    if (Array.isArray(parsed)) {
      pushList(parsed, fallbackSource.toLowerCase().includes('exam') ? 'exam' : 'practice');
    } else if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      if (Array.isArray(obj.practice)) pushList(obj.practice, 'practice');
      if (Array.isArray(obj.exam)) pushList(obj.exam, 'exam');
      if (Array.isArray(obj.entrance)) pushList(obj.entrance, 'exam');
      if (Array.isArray(obj.quiz)) pushList(obj.quiz, 'quiz');
      if (Array.isArray(obj.questions)) {
        pushList(
          obj.questions,
          fallbackSource.toLowerCase().includes('exam') ? 'exam' : 'practice'
        );
      }
      if (Array.isArray(obj.data)) pushList(obj.data, 'practice');
    }

    return {items, total: items.length, practice, exam};
  };

  app.get(
    '/api/huggingface/overview',
    requireAdminAuth,
    requireModuleAccess('questions'),
    async (_req: Request, res: Response) => {
      const hfToken = (process.env.HF_TOKEN || '').trim();
      const supabase = getSupabase();
      const repo = await resolveHfRepoName(supabase);

      const authHeaders: Record<string, string> = {};
      if (hfToken) authHeaders.Authorization = `Bearer ${hfToken}`;

      let repoReachable = false;
      let repoError: string | null = null;
      let totalFiles = 0;
      const jsonEntries: Array<{path: string; size: number | null; url: string}> = [];

      try {
        const treeUrl = `https://huggingface.co/api/datasets/${repo}/tree/main?recursive=true`;
        const treeRes = await fetch(treeUrl, {
          headers: authHeaders,
          signal: AbortSignal.timeout(10000),
        });
        if (!treeRes.ok) {
          repoError =
            treeRes.status === 401 || treeRes.status === 403
              ? `Hugging Face returned ${treeRes.status}. Check HF_TOKEN permissions.`
              : treeRes.status === 404
                ? `Dataset "${repo}" not found on Hugging Face (or private without HF_TOKEN).`
                : `Hugging Face returned HTTP ${treeRes.status}.`;
        } else {
          repoReachable = true;
          const entries = (await treeRes.json()) as Array<{
            type?: string;
            path?: string;
            size?: number;
          }>;
          if (Array.isArray(entries)) {
            for (const entry of entries) {
              if (entry.type !== 'file' || !entry.path) continue;
              totalFiles += 1;
              if (entry.path.toLowerCase().endsWith('.json')) {
                const encodedPath = entry.path
                  .split('/')
                  .map((seg) => encodeURIComponent(seg))
                  .join('/');
                jsonEntries.push({
                  path: entry.path,
                  size: typeof entry.size === 'number' ? entry.size : null,
                  url: `https://huggingface.co/datasets/${repo}/resolve/main/${encodedPath}`,
                });
              }
            }
          }
        }
      } catch (err) {
        repoError = formatServerError(err, 'Could not connect to Hugging Face API.');
      }

      const files: HuggingFaceFileStat[] = [];
      const seenUrls = new Set<string>();

      // Inspect up to 15 JSON files directly from HF for live question counts
      const toInspect = jsonEntries.slice(0, 15);
      await Promise.all(
        toInspect.map(async (entry) => {
          seenUrls.add(entry.url);
          const meta = inferGradeSubjectFromPath(entry.path);
          // Skip huge files (> 8MB) during summary overview to stay fast
          if (entry.size && entry.size > 8 * 1024 * 1024) {
            files.push({
              path: entry.path,
              url: entry.url,
              size: entry.size,
              grade: meta.grade,
              subject: meta.subject,
              total: 0,
              practice: 0,
              exam: 0,
              status: 'linked',
              error: 'Large file (>8MB) — import individually',
            });
            return;
          }
          try {
            const fileRes = await fetch(entry.url, {
              headers: authHeaders,
              signal: AbortSignal.timeout(8000),
            });
            if (!fileRes.ok) {
              files.push({
                path: entry.path,
                url: entry.url,
                size: entry.size,
                grade: meta.grade,
                subject: meta.subject,
                total: 0,
                practice: 0,
                exam: 0,
                status: 'error',
                error: `HTTP ${fileRes.status}`,
              });
              return;
            }
            const json = await fileRes.json();
            const extracted = extractQuestionsPayload(json, entry.path);
            files.push({
              path: entry.path,
              url: entry.url,
              size: entry.size,
              grade: meta.grade,
              subject: meta.subject,
              total: extracted.total,
              practice: extracted.practice,
              exam: extracted.exam,
              status: 'ok',
            });
          } catch (err) {
            files.push({
              path: entry.path,
              url: entry.url,
              size: entry.size,
              grade: meta.grade,
              subject: meta.subject,
              total: 0,
              practice: 0,
              exam: 0,
              status: 'error',
              error: formatServerError(err, 'Failed to parse JSON'),
            });
          }
        })
      );

      // Add any extra JSON entries not fetched in the top 15
      for (const entry of jsonEntries.slice(15)) {
        seenUrls.add(entry.url);
        const meta = inferGradeSubjectFromPath(entry.path);
        files.push({
          path: entry.path,
          url: entry.url,
          size: entry.size,
          grade: meta.grade,
          subject: meta.subject,
          total: 0,
          practice: 0,
          exam: 0,
          status: 'linked',
        });
      }

      // Include learning_contents question_json / entrance_json descriptions as fallback counts
      const contentRows = supabase
        ? (
            await supabase
              .from('learning_contents')
              .select('title, grade, subject, content_type, file_url, description')
              .in('content_type', ['question_json', 'entrance_json'])
              .limit(100)
          ).data || []
        : sampleStore.contents.filter(
            (c) => c.content_type === 'question_json' || c.content_type === 'entrance_json'
          );

      for (const row of contentRows) {
        const fileUrl = typeof row.file_url === 'string' ? row.file_url : '';
        if (!fileUrl || seenUrls.has(fileUrl)) continue;
        const parsedCount = parseQuestionCounts(row.description as string | null);
        files.push({
          path: String(row.title || fileUrl.split('/').pop() || 'linked.json'),
          url: fileUrl,
          size: null,
          grade: row.grade ? Number(row.grade) : null,
          subject: row.subject ? String(row.subject) : null,
          total: parsedCount?.total || 0,
          practice: parsedCount?.practice || 0,
          exam: parsedCount?.exam || 0,
          status: 'linked',
          error: parsedCount ? null : 'Count from content link description',
        });
      }

      files.sort((a, b) => b.total - a.total || a.path.localeCompare(b.path));

      const overview: HuggingFaceOverview = {
        repo,
        hasWriteToken: Boolean(hfToken),
        repoReachable,
        repoError,
        totalFiles,
        totalJsonFiles: Math.max(jsonEntries.length, files.length),
        totalQuestions: files.reduce((acc, f) => acc + f.total, 0),
        practiceCount: files.reduce((acc, f) => acc + f.practice, 0),
        examCount: files.reduce((acc, f) => acc + f.exam, 0),
        checkedAt: new Date().toISOString(),
        files,
      };

      res.json(overview);
    }
  );

  app.post(
    '/api/huggingface/import',
    requireAdminAuth,
    requireModuleAccess('questions'),
    async (req: Request, res: Response) => {
      const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      const mode = req.body?.mode === 'import' ? 'import' : 'preview';

      const safeUrl = validateSafeHttpsUrl(rawUrl);
      if (!safeUrl) {
        res.status(400).json({error: 'Enter a valid https:// Hugging Face JSON URL.'});
        return;
      }
      let hostname = '';
      try {
        hostname = new URL(safeUrl).hostname;
      } catch {
        res.status(400).json({error: 'Invalid URL.'});
        return;
      }
      if (!isAllowedHfHostname(hostname)) {
        res.status(403).json({
          error: 'Only Hugging Face URLs (huggingface.co / *.hf.co) are allowed.',
        });
        return;
      }

      const hfToken = (process.env.HF_TOKEN || '').trim();
      const headers: Record<string, string> = {};
      if (hfToken) headers.Authorization = `Bearer ${hfToken}`;

      try {
        const upstream = await fetch(safeUrl, {
          headers,
          signal: AbortSignal.timeout(12000),
        });
        if (!upstream.ok) {
          res.status(502).json({
            error: `Hugging Face returned HTTP ${upstream.status} when reading JSON.`,
          });
          return;
        }
        const json = await upstream.json();
        const sourceFile = safeUrl.split('/').pop()?.split('?')[0] || 'huggingface.json';
        const extracted = extractQuestionsPayload(json, sourceFile);

        if (extracted.items.length === 0) {
          res.status(400).json({
            error: 'No valid multiple-choice questions were found in that JSON file.',
          });
          return;
        }

        if (mode === 'preview') {
          res.json({
            ok: true,
            sourceFile,
            total: extracted.total,
            practice: extracted.practice,
            exam: extracted.exam,
            items: extracted.items.slice(0, 500),
          });
          return;
        }

        const nowIso = new Date().toISOString();
        const supabase = getSupabase();
        const toSave = extracted.items.slice(0, 1000);

        const saveSample = (needsSqlMigration: boolean) => {
          const created = toSave.map((it, idx) => ({
            id: `q-hf-${Date.now()}-${idx}`,
            ...it,
            created_at: nowIso,
            updated_at: nowIso,
          }));
          sampleStore.questions = [...created, ...sampleStore.questions];
          res.status(201).json({
            ok: true,
            sourceFile,
            inserted: created.length,
            needsSqlMigration,
            storage: needsSqlMigration ? 'memory' : 'demo',
          });
        };

        if (!supabase) {
          saveSample(false);
          return;
        }

        const rows = toSave.map((it) => ({...it, updated_at: nowIso}));
        const chunkSize = 200;
        let inserted = 0;
        for (let i = 0; i < rows.length; i += chunkSize) {
          const chunk = rows.slice(i, i + chunkSize);
          const {data, error} = await supabase.from('questions').insert(chunk).select('id');
          if (error) {
            if (isMissingTableError(error) && i === 0) {
              saveSample(true);
              return;
            }
            throw error;
          }
          inserted += (data || chunk).length;
        }

        res.status(201).json({
          ok: true,
          sourceFile,
          inserted,
          needsSqlMigration: false,
          storage: 'supabase',
        });
      } catch (err) {
        const msg = formatServerError(err, 'Failed to import JSON from Hugging Face.');
        res.status(502).json({error: msg});
      }
    }
  );

  app.post(
    '/api/huggingface/push',
    requireAdminAuth,
    requireModuleAccess('questions'),
    async (req: Request, res: Response) => {
      const hfToken = (process.env.HF_TOKEN || '').trim();
      if (!hfToken) {
        res.status(400).json({
          error:
            'HF_TOKEN is not configured on the server. Add a Hugging Face write token (HF_TOKEN) in Vercel environment variables to push question JSONs directly.',
        });
        return;
      }

      const supabase = getSupabase();
      const repo = await resolveHfRepoName(supabase);
      const rawPath = typeof req.body?.path === 'string' ? req.body.path.trim() : '';
      const cleanPath = rawPath
        .replace(/^\/+/, '')
        .replace(/\.\./g, '')
        .replace(/[^a-zA-Z0-9._\-\/]/g, '_');

      if (!cleanPath || !cleanPath.toLowerCase().endsWith('.json')) {
        res.status(400).json({
          error: 'Provide a target dataset path ending in .json (e.g. questions/g12_physics.json).',
        });
        return;
      }

      const rawItems: unknown[] = Array.isArray(req.body?.items) ? req.body.items : [];
      if (rawItems.length === 0) {
        res.status(400).json({error: 'No questions selected to push to Hugging Face.'});
        return;
      }

      type QuestionPayload = Omit<QuestionItem, 'id' | 'created_at' | 'updated_at'>;
      const validItems: QuestionPayload[] = [];
      for (const r of rawItems.slice(0, 1000)) {
        if (!r || typeof r !== 'object') continue;
        const checked = validateQuestionPayload(
          r as Record<string, unknown>,
          'practice',
          cleanPath
        );
        if (checked.item) validItems.push(checked.item);
      }

      const practice = validItems.filter((q) => q.category !== 'exam');
      const exam = validItems.filter((q) => q.category === 'exam');
      const jsonContent = JSON.stringify(
        {
          metadata: {
            source: 'Ethio Concept Admin',
            updated_at: new Date().toISOString(),
            total: validItems.length,
            practice_count: practice.length,
            exam_count: exam.length,
          },
          practice,
          exam,
          questions: validItems,
        },
        null,
        2
      );

      const commitMsg =
        typeof req.body?.commitMessage === 'string' && req.body.commitMessage.trim()
          ? req.body.commitMessage.trim().slice(0, 140)
          : `Update ${cleanPath} (${validItems.length} questions) from Ethio Concept Admin`;

      const ndjson = [
        JSON.stringify({key: 'header', value: {summary: commitMsg}}),
        JSON.stringify({
          key: 'file',
          value: {
            content: Buffer.from(jsonContent, 'utf8').toString('base64'),
            path: cleanPath,
            encoding: 'base64',
          },
        }),
      ].join('\n');

      try {
        const hfRes = await fetch(
          `https://huggingface.co/api/datasets/${repo}/commit/main`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${hfToken}`,
              'Content-Type': 'application/x-ndjson',
            },
            body: ndjson,
            signal: AbortSignal.timeout(15000),
          }
        );

        if (!hfRes.ok) {
          const errText = await hfRes.text().catch(() => '');
          res.status(502).json({
            error: `Hugging Face commit failed (${hfRes.status}). ${errText.slice(0, 200)}`.trim(),
          });
          return;
        }

        const commitData = (await hfRes.json().catch(() => ({}))) as {
          commitUrl?: string;
        };
        const encodedPath = cleanPath
          .split('/')
          .map((seg: string) => encodeURIComponent(seg))
          .join('/');

        res.json({
          ok: true,
          repo,
          path: cleanPath,
          total: validItems.length,
          practice: practice.length,
          exam: exam.length,
          fileUrl: `https://huggingface.co/datasets/${repo}/resolve/main/${encodedPath}`,
          commitUrl: commitData.commitUrl || `https://huggingface.co/datasets/${repo}/tree/main`,
        });
      } catch (err) {
        const msg = formatServerError(err, 'Failed to push JSON to Hugging Face.');
        res.status(502).json({error: msg});
      }
    }
  );

  // ------------------------------------------------------------------
  // Grade 12 National Exam Leaderboard
  // ------------------------------------------------------------------
  app.get(
    '/api/leaderboard',
    requireAdminAuth,
    requireModuleAccess('leaderboard'),
    async (req: Request, res: Response) => {
      const stream = typeof req.query.stream === 'string' ? req.query.stream : 'all';
      const subject = typeof req.query.subject === 'string' ? req.query.subject : 'all';
      const supabase = getSupabase();

      if (!supabase) {
        const filtered = [...sampleStore.leaderboard]
          .sort(
            (a, b) =>
              b.score_percentage - a.score_percentage ||
              a.time_spent_seconds - b.time_spent_seconds
          )
          .filter((item) => {
            if (stream !== 'all' && (item.stream || '').toLowerCase() !== stream.toLowerCase()) {
              return false;
            }
            if (subject !== 'all' && item.subject.toLowerCase() !== subject.toLowerCase()) {
              return false;
            }
            return true;
          })
          .map((item, idx) => ({rank: idx + 1, ...item}));
        res.json({configured: true, demoMode: true, items: filtered});
        return;
      }

      try {
        const {data: progressData, error: progressErr} = await supabase
          .from('student_progress')
          .select('*')
          .limit(500);

        if (progressErr) throw progressErr;

        const studentIds = Array.from(
          new Set((progressData || []).map((r) => r.student_id).filter(Boolean))
        );

        const studentMap = new Map<
          string,
          {full_name: string; phone_number: string; stream: string | null; grade: number | null}
        >();

        if (studentIds.length > 0) {
          const {data: studentRows} = await supabase
            .from('students')
            .select('*')
            .in('id', studentIds);
          for (const rawS of studentRows || []) {
            const s = normalizeStudentRow(rawS as Record<string, unknown>);
            studentMap.set(s.id, {
              full_name: s.full_name,
              phone_number: s.phone_number,
              stream: s.stream,
              grade: s.grade,
            });
          }
        }

        const filtered = (progressData || [])
          .map((row) => {
            const st = row.student_id ? studentMap.get(String(row.student_id)) : undefined;
            const rowStream = row.stream || st?.stream || null;
            return {
              id: String(row.id),
              student_id: row.student_id ? String(row.student_id) : null,
              student_name: row.student_name || st?.full_name || 'Unknown Student',
              student_phone: row.student_phone || st?.phone_number || '',
              stream: rowStream,
              grade: row.grade ?? st?.grade ?? 12,
              subject: String(row.subject || 'General'),
              score_percentage: Number(row.score_percentage ?? 0),
              correct_count: Number(row.correct_count ?? 0),
              total_questions: Number(row.total_questions ?? 0),
              time_spent_seconds: Number(row.time_spent_seconds ?? 0),
              created_at: String(row.created_at || ''),
            };
          })
          .sort(
            (a, b) =>
              b.score_percentage - a.score_percentage ||
              a.time_spent_seconds - b.time_spent_seconds
          )
          .filter((item) => {
            if (stream !== 'all' && (item.stream || '').toLowerCase() !== stream.toLowerCase()) {
              return false;
            }
            if (subject !== 'all' && item.subject.toLowerCase() !== subject.toLowerCase()) {
              return false;
            }
            return true;
          })
          .map((item, idx) => ({rank: idx + 1, ...item}));

        res.json({configured: true, demoMode: false, items: filtered});
      } catch (err) {
        const msg =
          formatServerError(err, 'Failed to load leaderboard.');
        res.status(502).json({error: msg});
      }
    }
  );

  // ------------------------------------------------------------------
  // Feedback & Bug Reports
  // ------------------------------------------------------------------
  app.get(
    '/api/feedback',
    requireAdminAuth,
    requireModuleAccess('feedback'),
    async (req: Request, res: Response) => {
    const status = typeof req.query.status === 'string' ? req.query.status : 'all';
    const supabase = getSupabase();

    if (!supabase) {
      const items = sampleStore.feedback.filter(
        (f) => status === 'all' || f.status === status
      );
      res.json({configured: true, demoMode: true, items});
      return;
    }

    try {
      let query = supabase
        .from('feedback_reports')
        .select('*')
        .order('created_at', {ascending: false})
        .limit(200);

      if (status !== 'all') {
        query = query.eq('status', status);
      }

      const {data, error} = await query;
      if (error) throw error;
      res.json({configured: true, demoMode: false, items: data || []});
    } catch (err) {
      const msg = formatServerError(err, 'Failed to load feedback.');
      res.status(502).json({error: msg});
    }
  });

  app.patch(
    '/api/feedback/:id',
    requireAdminAuth,
    requireModuleAccess('feedback'),
    async (req: Request, res: Response) => {
      const id = String(req.params.id || '').trim();
      const status = String(req.body?.status || '').trim();
      if (!id || !['open', 'in_review', 'resolved'].includes(status)) {
        res.status(400).json({
          error: 'Valid id and status (open, in_review, resolved) required.',
        });
        return;
      }

      const supabase = getSupabase();
      if (!supabase) {
        const rep = sampleStore.feedback.find((f) => f.id === id);
        if (!rep) {
          res.status(404).json({error: 'Report not found.'});
          return;
        }
        rep.status = status;
        res.json({ok: true, demoMode: true, item: rep});
        return;
      }

      try {
        const {data, error} = await supabase
          .from('feedback_reports')
          .update({status})
          .eq('id', id)
          .select()
          .single();
        if (error) throw error;
        res.json({ok: true, item: data});
      } catch (err) {
        const msg =
          formatServerError(err, 'Failed to update feedback status.');
        res.status(502).json({error: msg});
      }
    }
  );

  return app;
}
