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
  HuggingFaceUnitBreakdown,
  LearningContent,
  PaymentDuplicateInfo,
  PaymentSubmission,
  QuestionItem,
} from '../src/types/admin.ts';
import {
  DUPLICATE_DHASH_THRESHOLD,
  computeReceiptHashes,
  dHashSimilarityPct,
  hammingDistanceHex,
  normalizeTxRef,
  type ReceiptHashes,
} from './receiptHash.ts';
import {
  normalizeEthPhoneKey,
  phoneMatchesQuery,
} from '../src/lib/phone.ts';
import {
  PUBLIC_SUPPORT_TEAM_LABEL,
  addOrUpdateTelegramAdmin,
  createTelegramInvite,
  forwardPaymentToStatusGroup,
  getBootstrapAdminIds,
  getBotToken,
  getTelegramGroupSettings,
  handleTelegramWebhookUpdate,
  listTelegramAdmins,
  listTelegramInvites,
  resolveBotUsername,
  revokeTelegramAdmin,
  revokeTelegramInvite,
  sendGroupTestMessage,
  setupTelegramWebhook,
  updateTelegramAdmin,
  updateTelegramGroupSettings,
  verifyTelegramWebhookSecret,
  type TelegramBotContext,
  type TelegramBotRole,
  type TelegramPaymentGroupKind,
} from './telegramBot.ts';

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
  const playPackage = getGooglePlayPackageName();
  const playServiceAccount = parseGooglePlayServiceAccount();
  return {
    supabase: Boolean(supabaseUrl && supabaseKey),
    telegram: Boolean(tgToken),
    huggingface: Boolean(hfToken),
    huggingfaceRepo: hfRepo,
    email: Boolean(emailProvider),
    emailProvider,
    playstore: Boolean(playPackage && playServiceAccount),
    playstorePackage: playPackage || null,
  };
}

interface GooglePlayServiceAccount {
  client_email: string;
  private_key: string;
  token_uri: string;
}

const PLAY_PACKAGE_RE = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;
const PLAY_BUCKET_RE = /^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/;
const PLAY_REVIEW_ID_RE = /^[a-zA-Z0-9._:-]{1,200}$/;

const googlePlayTokenCache = new Map<
  string,
  {accessToken: string; expiresAt: number}
>();

function getGooglePlayPackageName(): string {
  const raw = (process.env.GOOGLE_PLAY_PACKAGE_NAME || '').trim();
  return PLAY_PACKAGE_RE.test(raw) ? raw : '';
}

function getGooglePlayBucketName(): string {
  const raw = (process.env.GOOGLE_PLAY_GCS_BUCKET || '')
    .trim()
    .replace(/^gs:\/\//i, '')
    .replace(/\/+$/, '');
  return PLAY_BUCKET_RE.test(raw) ? raw : '';
}

function parseGooglePlayServiceAccount(): GooglePlayServiceAccount | null {
  const raw = (process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON || '').trim();
  if (!raw) return null;

  let jsonText = raw;
  if (!raw.startsWith('{')) {
    try {
      const decoded = Buffer.from(raw, 'base64').toString('utf8').trim();
      if (decoded.startsWith('{')) jsonText = decoded;
    } catch {
      return null;
    }
  }

  try {
    const parsed = JSON.parse(jsonText) as Record<string, unknown>;
    const clientEmail =
      typeof parsed.client_email === 'string' ? parsed.client_email.trim() : '';
    const privateKeyRaw =
      typeof parsed.private_key === 'string' ? parsed.private_key.trim() : '';
    const privateKey = privateKeyRaw.replace(/\\n/g, '\n');
    const tokenUri =
      typeof parsed.token_uri === 'string' &&
      parsed.token_uri.startsWith('https://')
        ? parsed.token_uri
        : 'https://oauth2.googleapis.com/token';

    if (
      !clientEmail ||
      !clientEmail.includes('@') ||
      !privateKey.startsWith('-----BEGIN ')
    ) {
      return null;
    }
    return {client_email: clientEmail, private_key: privateKey, token_uri: tokenUri};
  } catch {
    return null;
  }
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function getGooglePlayAccessToken(
  sa: GooglePlayServiceAccount,
  scope: string
): Promise<string> {
  const cacheKey = `${sa.client_email}|${scope}`;
  const cached = googlePlayTokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 60_000) {
    return cached.accessToken;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({alg: 'RS256', typ: 'JWT'}));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope,
      aud: sa.token_uri,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );
  const signingInput = `${header}.${payload}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = base64UrlEncode(signer.sign(sa.private_key));
  const assertion = `${signingInput}.${signature}`;

  const res = await fetch(sa.token_uri, {
    method: 'POST',
    headers: {'Content-Type': 'application/x-www-form-urlencoded'},
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  if (!res.ok) {
    throw new Error(`Google OAuth token exchange failed (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!data.access_token) {
    throw new Error('Google OAuth response did not include an access token.');
  }
  const expiresInMs = Math.max(60, Number(data.expires_in || 3600)) * 1000;
  googlePlayTokenCache.set(cacheKey, {
    accessToken: data.access_token,
    expiresAt: Date.now() + expiresInMs,
  });
  return data.access_token;
}

function decodePlayCsvBuffer(buf: Buffer): string {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.subarray(2).toString('utf16le');
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.allocUnsafe(buf.length - 2);
    for (let i = 2; i + 1 < buf.length; i += 2) {
      swapped[i - 2] = buf[i + 1];
      swapped[i - 1] = buf[i];
    }
    return swapped.toString('utf16le');
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString('utf8');
  }
  const sample = buf.subarray(0, Math.min(buf.length, 64));
  let zeroCount = 0;
  for (let i = 1; i < sample.length; i += 2) {
    if (sample[i] === 0) zeroCount++;
  }
  if (sample.length >= 8 && zeroCount > sample.length / 6) {
    return buf.toString('utf16le');
  }
  return buf.toString('utf8');
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parsePlayInstallCsv(buf: Buffer): Array<{
  date: string;
  dailyDeviceInstalls: number;
  dailyUserInstalls: number;
  dailyUserUninstalls: number;
  activeDeviceInstalls: number;
  totalUserInstalls: number;
}> {
  const text = decodePlayCsvBuffer(buf).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = text.split('\n').filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const idx = (name: string) => headers.findIndex((h) => h === name);
  const dateIdx = idx('date');
  const dDevIdx = idx('daily device installs');
  const dUserIdx = idx('daily user installs');
  const dUninstIdx = idx('daily user uninstalls');
  const activeDevIdx = idx('active device installs');
  const totalUserIdx = idx('total user installs');

  if (dateIdx < 0) return [];
  const toNum = (cols: string[], i: number) => {
    if (i < 0 || i >= cols.length) return 0;
    const cleaned = cols[i].replace(/,/g, '').trim();
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
  };

  const rows: Array<{
    date: string;
    dailyDeviceInstalls: number;
    dailyUserInstalls: number;
    dailyUserUninstalls: number;
    activeDeviceInstalls: number;
    totalUserInstalls: number;
  }> = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    const date = (cols[dateIdx] || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    rows.push({
      date,
      dailyDeviceInstalls: toNum(cols, dDevIdx),
      dailyUserInstalls: toNum(cols, dUserIdx),
      dailyUserUninstalls: toNum(cols, dUninstIdx),
      activeDeviceInstalls: toNum(cols, activeDevIdx),
      totalUserInstalls: toNum(cols, totalUserIdx),
    });
  }
  return rows;
}

function secondsToIso(seconds?: string | number | null): string | null {
  if (seconds === null || seconds === undefined) return null;
  const n = Number(seconds);
  if (!Number.isFinite(n) || n <= 0) return null;
  return new Date(n * 1000).toISOString();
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
    receipt_sha256: row.receipt_sha256 ? String(row.receipt_sha256) : null,
    receipt_dhash: row.receipt_dhash ? String(row.receipt_dhash) : null,
    approved_by: row.approved_by ? String(row.approved_by) : null,
    duplicate_override_reason: row.duplicate_override_reason
      ? String(row.duplicate_override_reason)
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
  verifiedAmount?: number;
  reason?: string;
}): Promise<boolean> {
  const botToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const p = params.payment || {};
  const chatId =
    (p.telegram_chat_id ? String(p.telegram_chat_id).trim() : '') ||
    getBootstrapAdminIds()[0] ||
    '';
  const rawMessageId = p.telegram_message_id;
  const messageId = rawMessageId !== undefined && rawMessageId !== null ? Number(rawMessageId) : NaN;

  if (!botToken || !chatId || !Number.isFinite(messageId)) {
    return false;
  }

  const tgBase = `https://api.telegram.org/bot${botToken}`;
  const nowIso = new Date().toISOString();
  const studentName = String(p.student_name || 'Student');
  const phone = String(p.user_phone || p.student_phone || '');
  const pkgLabel = p.package_name
    ? String(p.package_name)
    : formatPackageLabel(p.package_type, p.grade);
  const ref = String(p.transaction_ref || p.id || '');
  const amount =
    typeof params.verifiedAmount === 'number' && params.verifiedAmount > 0
      ? params.verifiedAmount
      : Number(p.amount_paid ?? p.amount ?? 0);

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
  // Payments & Dual-Source Receipt Proxy (with Anti-Duplicate Layers 1 & 2)
  // ------------------------------------------------------------------
  const MAX_RECEIPT_HASH_BYTES = 8 * 1024 * 1024;

  async function fetchReceiptBytesForHashing(
    payment: {telegram_file_id?: string | null; receipt_image_url?: string | null}
  ): Promise<{buffer: Buffer; contentType: string} | null> {
    try {
      const tgFileId = String(payment.telegram_file_id || '').trim();
      if (tgFileId && !tgFileId.startsWith('demo_')) {
        const tgToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
        if (!tgToken || !/^[A-Za-z0-9_-]{8,256}$/.test(tgFileId)) return null;
        const getFileRes = await fetch(
          `https://api.telegram.org/bot${encodeURIComponent(tgToken)}/getFile?file_id=${encodeURIComponent(tgFileId)}`,
          {signal: AbortSignal.timeout(8000)}
        );
        if (!getFileRes.ok) return null;
        const json = (await getFileRes.json()) as {
          ok?: boolean;
          result?: {file_path?: string};
        };
        const filePath = json?.result?.file_path;
        if (
          !json.ok ||
          !filePath ||
          filePath.includes('..') ||
          filePath.startsWith('/') ||
          !/^[A-Za-z0-9_./-]+$/.test(filePath)
        ) {
          return null;
        }
        const imgRes = await fetch(
          `https://api.telegram.org/file/bot${encodeURIComponent(tgToken)}/${filePath}`,
          {signal: AbortSignal.timeout(10000)}
        );
        if (!imgRes.ok) return null;
        const ct = imgRes.headers.get('content-type') || 'image/jpeg';
        const len = Number(imgRes.headers.get('content-length') || 0);
        if (len > MAX_RECEIPT_HASH_BYTES) return null;
        const buf = Buffer.from(await imgRes.arrayBuffer());
        if (buf.length > MAX_RECEIPT_HASH_BYTES) return null;
        return {buffer: buf, contentType: ct};
      }

      const legacyUrl = String(payment.receipt_image_url || '').trim();
      if (legacyUrl) {
        const dataMatch = legacyUrl.match(
          /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/i
        );
        if (dataMatch) {
          const buf = Buffer.from(dataMatch[2], 'base64');
          if (buf.length > MAX_RECEIPT_HASH_BYTES) return null;
          return {buffer: buf, contentType: dataMatch[1].toLowerCase()};
        }
        const parsed = new URL(legacyUrl);
        if (parsed.protocol !== 'https:' || !isAllowedReceiptHost(parsed.hostname)) {
          return null;
        }
        const imgRes = await fetch(parsed.toString(), {signal: AbortSignal.timeout(10000)});
        if (!imgRes.ok) return null;
        const ct = imgRes.headers.get('content-type') || '';
        if (!ct.startsWith('image/') || ct.includes('svg')) return null;
        const buf = Buffer.from(await imgRes.arrayBuffer());
        if (buf.length > MAX_RECEIPT_HASH_BYTES) return null;
        return {buffer: buf, contentType: ct};
      }
    } catch {
      return null;
    }
    return null;
  }

  function toDuplicateInfo(
    matchType: PaymentDuplicateInfo['matchType'],
    similarityPct: number,
    candidate: PaymentSubmission,
    distance?: number
  ): PaymentDuplicateInfo {
    return {
      matchType,
      similarityPct,
      distance,
      isApprovedMatch: String(candidate.status || '').toLowerCase() === 'approved',
      matchedPayment: {
        id: candidate.id,
        student_id: candidate.student_id,
        student_name: candidate.student_name,
        student_phone: candidate.student_phone,
        amount: candidate.amount,
        payment_method: candidate.payment_method,
        transaction_ref: candidate.transaction_ref,
        package_name: candidate.package_name,
        status: candidate.status,
        telegram_file_id: candidate.telegram_file_id,
        receipt_image_url: candidate.receipt_image_url,
        created_at: candidate.created_at,
        reviewed_at: candidate.reviewed_at,
      },
    };
  }

  function findDuplicatePayment(
    target: PaymentSubmission,
    pool: PaymentSubmission[],
    overrideHashes?: Partial<ReceiptHashes>
  ): PaymentDuplicateInfo | null {
    const targetTx = normalizeTxRef(target.transaction_ref);
    const targetSha = overrideHashes?.sha256 || target.receipt_sha256 || null;
    const targetDhash = overrideHashes?.dhash || target.receipt_dhash || null;

    // Sort candidates so approved matches always win over pending/rejected,
    // and oldest approved record is shown as the original receipt.
    const candidates = pool.filter((c) => c.id !== target.id);
    const approvedCandidates = candidates
      .filter((c) => String(c.status || '').toLowerCase() === 'approved')
      .sort((a, b) => (a.reviewed_at || a.created_at).localeCompare(b.reviewed_at || b.created_at));
    const pendingCandidates = candidates
      .filter((c) => String(c.status || '').toLowerCase() === 'pending')
      .sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''));

    const orderedPools = [approvedCandidates, pendingCandidates];

    for (const group of orderedPools) {
      // Layer 1: Normalized Transaction Reference exact match
      if (targetTx && targetTx.length >= 4) {
        const hit = group.find((c) => normalizeTxRef(c.transaction_ref) === targetTx);
        if (hit) return toDuplicateInfo('tx_ref', 100, hit);
      }

      // Layer 2a: Exact image SHA-256 hash match
      if (targetSha) {
        const hit = group.find((c) => c.receipt_sha256 && c.receipt_sha256 === targetSha);
        if (hit) return toDuplicateInfo('sha256', 100, hit);
      }

      // Layer 2b: Perceptual 64-bit dHash match (resizes, re-compression, Telegram crops)
      if (targetDhash && targetDhash.length === 16) {
        let bestHit: PaymentSubmission | null = null;
        let bestDist = DUPLICATE_DHASH_THRESHOLD + 1;
        for (const c of group) {
          if (!c.receipt_dhash || c.receipt_dhash.length !== 16) continue;
          const dist = hammingDistanceHex(targetDhash, c.receipt_dhash);
          if (dist <= DUPLICATE_DHASH_THRESHOLD && dist < bestDist) {
            bestDist = dist;
            bestHit = c;
          }
        }
        if (bestHit) {
          return toDuplicateInfo(
            'perceptual',
            dHashSimilarityPct(bestDist),
            bestHit,
            bestDist
          );
        }
      }
    }

    return null;
  }

  function paymentMatchesSearch(item: PaymentSubmission, qRaw: string): boolean {
    const q = qRaw.trim();
    if (!q) return true;
    const ql = q.toLowerCase();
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
    if (hay.includes(ql)) return true;
    if (phoneMatchesQuery(item.student_phone, q)) return true;
    const qTx = normalizeTxRef(q);
    if (qTx.length >= 4 && normalizeTxRef(item.transaction_ref).includes(qTx)) {
      return true;
    }
    return false;
  }

  app.get(
    '/api/payments',
    requireAdminAuth,
    requireModuleAccess('payments'),
    async (req: Request, res: Response) => {
      const supabase = getSupabase();
      const status = typeof req.query.status === 'string' ? req.query.status : 'all';
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';

      if (!supabase) {
        const allPool = sampleStore.payments;
        const rows = allPool
          .filter((item) => {
            if (status !== 'all' && item.status.toLowerCase() !== status.toLowerCase()) {
              return false;
            }
            return paymentMatchesSearch(item, q);
          })
          .map((item) => ({
            ...item,
            duplicate_info:
              String(item.status || '').toLowerCase() === 'rejected'
                ? null
                : findDuplicatePayment(item, allPool),
          }))
          .sort((a, b) => b.created_at.localeCompare(a.created_at));
        res.json({configured: true, demoMode: true, items: rows});
        return;
      }

      try {
        // Fetch broad comparison pool so Layer 1 & Layer 2 catch approved receipts from weeks ago
        const {data, error} = await supabase
          .from('payment_submissions')
          .select('*')
          .limit(600);

        if (error) throw error;

        const allPool = (data || []).map(
          (r) => normalizePaymentRow(r as Record<string, unknown>) as PaymentSubmission
        );

        const rows = allPool
          .filter((item) => {
            if (status && status !== 'all' && item.status.toLowerCase() !== status.toLowerCase()) {
              return false;
            }
            return paymentMatchesSearch(item, q);
          })
          .map((item) => ({
            ...item,
            duplicate_info:
              String(item.status || '').toLowerCase() === 'rejected'
                ? null
                : findDuplicatePayment(item, allPool),
          }))
          .sort((a, b) => b.created_at.localeCompare(a.created_at));

        res.json({configured: true, demoMode: false, items: rows});
      } catch (err) {
        const msg = formatServerError(err, 'Failed to load payments.');
        res.status(502).json({error: msg});
      }
    }
  );

  app.post(
    '/api/payments/:id/approve',
    requireAdminAuth,
    requireModuleAccess('payments'),
    async (req: Request, res: Response) => {
      const id = String(req.params.id || '').trim();
      const durationMinutes = Number(req.body?.durationMinutes);
      const rawBirr = req.body?.birrAmount ?? req.body?.verifiedAmount ?? req.body?.amount;
      const birrAmount =
        typeof rawBirr === 'string'
          ? Number(rawBirr.replace(/,/g, '').replace(/\b(etb|birr|br)\b/gi, '').trim())
          : Number(rawBirr);
      const allowDuplicateOverride = req.body?.allowDuplicateOverride === true;
      const overrideReason =
        typeof req.body?.overrideReason === 'string'
          ? req.body.overrideReason.trim().slice(0, 400)
          : '';
      const actor = (req as AuthedRequest).adminUser;
      const isSuperAdmin = actor?.role === 'super_admin';
      const adminLabel = actor?.fullName || actor?.email || 'Admin';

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

      if (!Number.isFinite(birrAmount) || birrAmount <= 0 || birrAmount > 500000) {
        res.status(400).json({
          error: 'Verified Birr (ETB) amount is mandatory (> 0 and <= 500,000) before approving.',
        });
        return;
      }
      const roundedBirr = Math.round(birrAmount * 100) / 100;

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

        // Layers 1 & 2 server-side enforcement
        const dupInfo = findDuplicatePayment(payment, sampleStore.payments);
        if (dupInfo && dupInfo.isApprovedMatch) {
          if (!isSuperAdmin) {
            res.status(409).json({
              error: `Duplicate blocked (${dupInfo.matchType === 'tx_ref' ? 'same transaction ref' : `${dupInfo.similarityPct}% matching receipt`}). Already approved for ${dupInfo.matchedPayment.student_name} (${dupInfo.matchedPayment.amount} ETB). Only a Super Admin can override.`,
              duplicate: dupInfo,
              requiresSuperAdmin: true,
            });
            return;
          }
          if (!allowDuplicateOverride || overrideReason.length < 5) {
            res.status(409).json({
              error: 'Duplicate receipt detected. To override as Super Admin, confirm the override checkbox and provide a reason (min 5 characters).',
              duplicate: dupInfo,
              requiresOverrideReason: true,
            });
            return;
          }
        }

        const prevAmount = Number(payment.amount || 0);
        payment.amount = roundedBirr;
        payment.status = 'approved';
        payment.duration_minutes = Math.round(durationMinutes);
        payment.reviewed_at = new Date().toISOString();
        payment.rejection_reason = null;
        payment.approved_by = PUBLIC_SUPPORT_TEAM_LABEL;
        if (dupInfo?.isApprovedMatch && overrideReason) {
          payment.duplicate_override_reason = overrideReason;
        }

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
        const fwdDemo = await forwardPaymentToStatusGroup({
          supabase: null,
          payment,
          status: 'approved',
          amount: roundedBirr,
          submittedAmount: prevAmount,
          durationLabel: formatDurationHuman(Math.round(durationMinutes)),
          actorLabel: adminLabel,
          source: 'Admin Dashboard',
          escapeHtml: escapeHtmlTg,
        }).catch(() => ({ok: false}));
        res.json({
          ok: true,
          demoMode: true,
          telegramSynced: false,
          groupForwarded: fwdDemo.ok,
          verifiedAmount: roundedBirr,
          data: payment,
        });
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
        const rawRow = existingRes.data as Record<string, unknown>;
        const targetPayment = normalizePaymentRow(rawRow) as PaymentSubmission;
        const currentStatus = String(targetPayment.status || '').toLowerCase();
        if (currentStatus !== 'pending') {
          res.status(409).json({
            error: `This receipt was already ${currentStatus} (likely in Telegram or by another admin).`,
            status: currentStatus,
          });
          return;
        }

        // 2. Compute receipt SHA-256 + 64-bit perceptual dHash on the server if missing
        let computedHashes: ReceiptHashes | null = null;
        if (!targetPayment.receipt_sha256 || !targetPayment.receipt_dhash) {
          const media = await fetchReceiptBytesForHashing(targetPayment);
          if (media) {
            computedHashes = computeReceiptHashes(media.buffer, media.contentType);
          }
        }

        // 3. Check ALL approved payments for Layer 1 (TX ref) & Layer 2 (SHA-256 / dHash)
        const poolRes = await supabase
          .from('payment_submissions')
          .select('*')
          .eq('status', 'approved')
          .limit(1000);

        if (poolRes.error) throw poolRes.error;
        const approvedPool = (poolRes.data || []).map(
          (r) => normalizePaymentRow(r as Record<string, unknown>) as PaymentSubmission
        );

        const dupInfo = findDuplicatePayment(
          targetPayment,
          approvedPool,
          computedHashes || undefined
        );

        if (dupInfo && dupInfo.isApprovedMatch) {
          if (!isSuperAdmin) {
            res.status(409).json({
              error: `Duplicate blocked (${dupInfo.matchType === 'tx_ref' ? 'same transaction ref' : `${dupInfo.similarityPct}% matching receipt`}). Already approved for ${dupInfo.matchedPayment.student_name} (${dupInfo.matchedPayment.amount} ETB). Only a Super Admin can override.`,
              duplicate: dupInfo,
              requiresSuperAdmin: true,
            });
            return;
          }
          if (!allowDuplicateOverride || overrideReason.length < 5) {
            res.status(409).json({
              error: 'Duplicate receipt detected. To override as Super Admin, confirm the override checkbox and provide a reason (min 5 characters).',
              duplicate: dupInfo,
              requiresOverrideReason: true,
            });
            return;
          }
        }

        const roundedMinutes = Math.round(durationMinutes);
        // Student-facing mobile app notes stay strictly general ("Support Team") —
        // never leak admin personal name, email, or Telegram ID to students.
        const adminNotes = `Approved (${formatDurationHuman(roundedMinutes)}) by ${PUBLIC_SUPPORT_TEAM_LABEL}`;

        // 4. Match Cloudflare Worker (workers.js) 3-arg signature first, then fall back
        let rpcResult = await supabase.rpc('approve_payment_submission', {
          p_submission_id: id,
          p_duration_minutes: roundedMinutes,
          p_admin_notes: adminNotes,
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

        // 5. Persist verified Birr amount + generic student-facing label ("Support Team") + separate internal audit column
        const auditCandidates: Array<[string, unknown]> = [
          ['amount_paid', roundedBirr],
          ['amount', roundedBirr],
          ['approved_by', PUBLIC_SUPPORT_TEAM_LABEL],
          ['reviewed_by_internal', adminLabel],
        ];
        if (computedHashes?.sha256) {
          auditCandidates.push(['receipt_sha256', computedHashes.sha256]);
        }
        if (computedHashes?.dhash) {
          auditCandidates.push(['receipt_dhash', computedHashes.dhash]);
        }
        if (dupInfo?.isApprovedMatch && overrideReason) {
          auditCandidates.push(['duplicate_override_reason', overrideReason]);
        }
        const auditPatch = pickExistingColumns(rawRow, auditCandidates, {
          amount_paid: roundedBirr,
        });
        if (Object.keys(auditPatch).length > 0) {
          await supabase.from('payment_submissions').update(auditPatch).eq('id', id);
        }

        // 6. Remove Approve/Reject buttons in Telegram & update caption so both sides match
        const telegramSynced = await syncTelegramMessageAfterReview({
          payment: rawRow,
          action: 'approved',
          adminLabel,
          durationMinutes: roundedMinutes,
          verifiedAmount: roundedBirr,
        });

        // 7. Forward receipt photo + verified amount to the configured Approved Group
        const fwdApproved = await forwardPaymentToStatusGroup({
          supabase,
          payment: rawRow,
          status: 'approved',
          amount: roundedBirr,
          submittedAmount: Number(targetPayment.amount || 0),
          durationLabel: formatDurationHuman(roundedMinutes),
          actorLabel: adminLabel,
          source: 'Admin Dashboard',
          escapeHtml: escapeHtmlTg,
        }).catch(() => ({ok: false}));

        res.json({
          ok: true,
          telegramSynced,
          groupForwarded: fwdApproved.ok,
          verifiedAmount: roundedBirr,
          data: rpcResult.data,
        });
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
        const fwdDemoRej = await forwardPaymentToStatusGroup({
          supabase: null,
          payment,
          status: 'rejected',
          reason,
          actorLabel: (req as AuthedRequest).adminUser?.fullName || 'Admin',
          source: 'Admin Dashboard',
          escapeHtml: escapeHtmlTg,
        }).catch(() => ({ok: false}));
        res.json({
          ok: true,
          demoMode: true,
          telegramSynced: false,
          groupForwarded: fwdDemoRej.ok,
          data: payment,
        });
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
        // Student-facing rejection reason NEVER exposes admin personal name, email, or Telegram ID.
        const fullReason = reason;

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

        const internalRejectPatch = pickExistingColumns(
          existingRes.data as Record<string, unknown>,
          [['reviewed_by_internal', adminLabel]],
          {}
        );
        if (!rpcResult.error && Object.keys(internalRejectPatch).length > 0) {
          await supabase
            .from('payment_submissions')
            .update(internalRejectPatch)
            .eq('id', id);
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

        // 3. Forward receipt photo + amount + reason to the configured Rejected Group
        const fwdRejected = await forwardPaymentToStatusGroup({
          supabase,
          payment: existingRes.data as Record<string, unknown>,
          status: 'rejected',
          reason,
          actorLabel: adminLabel,
          source: 'Admin Dashboard',
          escapeHtml: escapeHtmlTg,
        }).catch(() => ({ok: false}));

        res.json({
          ok: true,
          telegramSynced,
          groupForwarded: fwdRejected.ok,
          data: rpcResult.data,
        });
      } catch (err) {
        const msg = formatServerError(err, 'Failed to reject payment.');
        res.status(502).json({error: msg});
      }
    }
  );

  // ------------------------------------------------------------------
  // Telegram Admin Bot Webhook & One-Time Invite Management APIs
  // ------------------------------------------------------------------
  const telegramBotCtx: TelegramBotContext = {
    getSupabase,
    sampleStore,
    normalizePaymentRow: (r) => normalizePaymentRow(r) as PaymentSubmission,
    normalizeStudentRow: (r) => normalizeStudentRow(r),
    findDuplicatePayment,
    fetchReceiptBytesForHashing,
    pickExistingColumns,
    formatDurationHuman,
    escapeHtml: escapeHtmlTg,
  };

  app.post('/api/telegram/webhook', async (req: Request, res: Response) => {
    const secretHeader = req.headers['x-telegram-bot-api-secret-token'];
    if (
      !verifyTelegramWebhookSecret(
        typeof secretHeader === 'string' ? secretHeader : undefined
      )
    ) {
      res.status(401).json({error: 'Invalid Telegram webhook secret.'});
      return;
    }

    const update = req.body;
    if (!update || typeof update !== 'object') {
      res.status(400).json({error: 'Invalid update payload.'});
      return;
    }

    try {
      await handleTelegramWebhookUpdate(
        update as Record<string, unknown>,
        telegramBotCtx
      );
      res.json({ok: true});
    } catch (err) {
      console.error('[telegram-bot]', err instanceof Error ? err.message : err);
      // Respond 200 to prevent Telegram retry storms while logging server-side
      res.json({ok: true});
    }
  });

  app.get(
    '/api/telegram/status',
    requireAdminAuth,
    requireSuperAdmin,
    async (_req: Request, res: Response) => {
      try {
        const supabase = getSupabase();
        const botConfigured = Boolean(getBotToken());
        const webhookSecretSet = Boolean((process.env.TELEGRAM_WEBHOOK_SECRET || '').trim());
        const [adminsRes, invitesRes, groupsRes, botUsername] = await Promise.all([
          listTelegramAdmins(supabase),
          listTelegramInvites(supabase),
          getTelegramGroupSettings(supabase),
          botConfigured ? resolveBotUsername() : Promise.resolve(null),
        ]);
        res.json({
          botConfigured,
          webhookSecretSet,
          botUsername,
          storage: adminsRes.storage,
          needsSql: adminsRes.needsSql || invitesRes.needsSql || groupsRes.needsSql,
          admins: adminsRes.admins,
          invites: invitesRes.invites,
          groups: groupsRes.settings,
          groupsStorage: groupsRes.storage,
        });
      } catch (err) {
        res.status(502).json({
          error: formatServerError(err, 'Failed to load Telegram bot status.'),
        });
      }
    }
  );

  app.post(
    '/api/telegram/setup-webhook',
    requireAdminAuth,
    requireSuperAdmin,
    async (req: Request, res: Response) => {
      if (!getBotToken()) {
        res.status(400).json({error: 'TELEGRAM_BOT_TOKEN is not configured on the server.'});
        return;
      }
      const reqProto =
        (typeof req.headers['x-forwarded-proto'] === 'string' &&
          req.headers['x-forwarded-proto'].split(',')[0].trim()) ||
        req.protocol ||
        'https';
      const reqHost =
        (typeof req.headers['x-forwarded-host'] === 'string' &&
          req.headers['x-forwarded-host'].split(',')[0].trim()) ||
        req.get('host') ||
        '';
      const envUrl = (process.env.APP_URL || '').trim();
      const baseUrl =
        envUrl && envUrl.startsWith('https://')
          ? envUrl
          : reqHost
            ? `${reqProto}://${reqHost}`
            : '';

      if (!baseUrl.startsWith('https://')) {
        res.status(400).json({
          error: 'An HTTPS APP_URL is required to register the Telegram webhook.',
        });
        return;
      }

      const result = await setupTelegramWebhook(baseUrl);
      if (!result.ok) {
        res.status(502).json({
          error: result.description || 'Failed to register Telegram webhook.',
          webhookUrl: result.webhookUrl,
        });
        return;
      }
      res.json(result);
    }
  );

  app.post(
    '/api/telegram/invites',
    requireAdminAuth,
    requireSuperAdmin,
    async (req: Request, res: Response) => {
      const role = String(req.body?.role || 'support_admin') as TelegramBotRole;
      const label =
        typeof req.body?.label === 'string' ? req.body.label.trim().slice(0, 80) : null;
      if (!['super_admin', 'finance_admin', 'support_admin'].includes(role)) {
        res.status(400).json({error: 'Invalid bot admin role.'});
        return;
      }
      try {
        const actor = (req as AuthedRequest).adminUser;
        const created = await createTelegramInvite({
          supabase: getSupabase(),
          role,
          label,
          createdBy: actor?.fullName || actor?.email || 'Super Admin',
        });
        res.status(201).json(created);
      } catch (err) {
        res.status(502).json({
          error: formatServerError(err, 'Failed to create Telegram invite link.'),
        });
      }
    }
  );

  app.delete(
    '/api/telegram/invites/:id',
    requireAdminAuth,
    requireSuperAdmin,
    async (req: Request, res: Response) => {
      try {
        const ok = await revokeTelegramInvite(
          getSupabase(),
          String(req.params.id || '').trim()
        );
        res.json({ok});
      } catch (err) {
        res.status(502).json({
          error: formatServerError(err, 'Failed to revoke invite.'),
        });
      }
    }
  );

  app.delete(
    '/api/telegram/admins/:telegramUserId',
    requireAdminAuth,
    requireSuperAdmin,
    async (req: Request, res: Response) => {
      try {
        const ok = await revokeTelegramAdmin(
          getSupabase(),
          String(req.params.telegramUserId || '').trim()
        );
        if (!ok) {
          res.status(400).json({
            error: 'Cannot revoke owner defined in TELEGRAM_ADMIN_CHAT_ID.',
          });
          return;
        }
        res.json({ok: true});
      } catch (err) {
        res.status(502).json({
          error: formatServerError(err, 'Failed to revoke bot admin.'),
        });
      }
    }
  );

  // Direct add / update Telegram Bot Admin by numeric Telegram User ID
  app.post(
    '/api/telegram/admins',
    requireAdminAuth,
    requireSuperAdmin,
    async (req: Request, res: Response) => {
      const telegramUserId = String(req.body?.telegram_user_id || '').trim();
      const displayName = String(req.body?.display_name || '').trim();
      const username =
        typeof req.body?.username === 'string' ? req.body.username.trim() : null;
      const role = String(req.body?.role || 'finance_admin') as TelegramBotRole;

      if (!/^\d{4,20}$/.test(telegramUserId)) {
        res.status(400).json({
          error: 'Telegram User ID must be numeric (4 to 20 digits). Ask the user to send /myid to the bot.',
        });
        return;
      }
      if (!displayName) {
        res.status(400).json({error: 'Display name is required.'});
        return;
      }
      if (!['super_admin', 'finance_admin', 'support_admin'].includes(role)) {
        res.status(400).json({error: 'Invalid bot admin role.'});
        return;
      }
      try {
        const actor = (req as AuthedRequest).adminUser;
        const result = await addOrUpdateTelegramAdmin(getSupabase(), {
          telegram_user_id: telegramUserId,
          display_name: displayName,
          username,
          role,
          invited_by: actor?.fullName || actor?.email || 'Super Admin',
        });
        res.status(201).json(result);
      } catch (err) {
        res.status(502).json({
          error: formatServerError(err, 'Failed to add Telegram bot admin.'),
        });
      }
    }
  );

  app.patch(
    '/api/telegram/admins/:telegramUserId',
    requireAdminAuth,
    requireSuperAdmin,
    async (req: Request, res: Response) => {
      const telegramUserId = String(req.params.telegramUserId || '').trim();
      const patch: {role?: TelegramBotRole; is_active?: boolean; display_name?: string} = {};
      if (typeof req.body?.role === 'string') {
        if (!['super_admin', 'finance_admin', 'support_admin'].includes(req.body.role)) {
          res.status(400).json({error: 'Invalid bot admin role.'});
          return;
        }
        patch.role = req.body.role as TelegramBotRole;
      }
      if (typeof req.body?.is_active === 'boolean') {
        patch.is_active = req.body.is_active;
      }
      if (typeof req.body?.display_name === 'string' && req.body.display_name.trim()) {
        patch.display_name = req.body.display_name.trim().slice(0, 80);
      }
      try {
        const result = await updateTelegramAdmin(getSupabase(), telegramUserId, patch);
        if (!result.ok) {
          res.status(400).json({
            error: 'Cannot modify env owner or admin not found.',
          });
          return;
        }
        res.json(result);
      } catch (err) {
        res.status(502).json({
          error: formatServerError(err, 'Failed to update Telegram bot admin.'),
        });
      }
    }
  );

  // Configure the 3 Telegram payment forwarding groups (Pending / Approved / Rejected)
  app.put(
    '/api/telegram/groups',
    requireAdminAuth,
    requireSuperAdmin,
    async (req: Request, res: Response) => {
      try {
        const actor = (req as AuthedRequest).adminUser;
        const result = await updateTelegramGroupSettings(
          getSupabase(),
          {
            pending_group_id:
              req.body?.pending_group_id === undefined
                ? undefined
                : req.body.pending_group_id,
            approved_group_id:
              req.body?.approved_group_id === undefined
                ? undefined
                : req.body.approved_group_id,
            rejected_group_id:
              req.body?.rejected_group_id === undefined
                ? undefined
                : req.body.rejected_group_id,
          },
          actor?.fullName || actor?.email || 'Super Admin'
        );
        res.json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to save Telegram groups.';
        res.status(msg.includes('numeric ID') ? 400 : 502).json({error: msg});
      }
    }
  );

  app.post(
    '/api/telegram/groups/test',
    requireAdminAuth,
    requireSuperAdmin,
    async (req: Request, res: Response) => {
      const kind = String(req.body?.kind || '') as TelegramPaymentGroupKind;
      if (!['pending', 'approved', 'rejected'].includes(kind)) {
        res.status(400).json({error: 'Invalid group kind. Use pending, approved, or rejected.'});
        return;
      }
      if (!getBotToken()) {
        res.status(400).json({error: 'TELEGRAM_BOT_TOKEN is not configured on the server.'});
        return;
      }
      try {
        const rawOverride =
          typeof req.body?.group_id === 'string' ? req.body.group_id.trim() : '';
        let groupId = rawOverride;
        if (!groupId) {
          const {settings} = await getTelegramGroupSettings(getSupabase());
          groupId =
            kind === 'pending'
              ? settings.pending_group_id || ''
              : kind === 'approved'
                ? settings.approved_group_id || ''
                : settings.rejected_group_id || '';
        }
        if (!groupId) {
          res.status(400).json({error: `Enter a Group Chat ID for ${kind} first.`});
          return;
        }
        const actor = (req as AuthedRequest).adminUser;
        const result = await sendGroupTestMessage({
          groupId,
          groupKind: kind,
          actorLabel: actor?.fullName || actor?.email || 'Super Admin',
          escapeHtml: escapeHtmlTg,
        });
        if (!result.ok) {
          res.status(502).json({
            error: result.description || 'Telegram could not send message. Ensure the bot is added to the group.',
          });
          return;
        }
        res.json({ok: true, groupId});
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to test Telegram group.';
        res.status(msg.includes('numeric ID') ? 400 : 502).json({error: msg});
      }
    }
  );

  // Manual forward from Admin Dashboard to the payment's matching status group (photo + amount)
  app.post(
    '/api/payments/:id/forward-group',
    requireAdminAuth,
    requireModuleAccess('payments'),
    async (req: Request, res: Response) => {
      const id = String(req.params.id || '').trim();
      if (!id) {
        res.status(400).json({error: 'Payment ID is required.'});
        return;
      }
      const actor = (req as AuthedRequest).adminUser;
      const actorLabel = actor?.fullName || actor?.email || 'Admin';
      const supabase = getSupabase();

      try {
        let paymentRow: Record<string, unknown> | null = null;
        if (!supabase) {
          paymentRow =
            (sampleStore.payments.find((p) => p.id === id) as unknown as Record<string, unknown>) ||
            null;
        } else {
          const {data, error} = await supabase
            .from('payment_submissions')
            .select('*')
            .eq('id', id)
            .maybeSingle();
          if (error) throw error;
          paymentRow = (data as Record<string, unknown>) || null;
        }
        if (!paymentRow) {
          res.status(404).json({error: 'Payment submission not found.'});
          return;
        }
        const rawStatus = String(paymentRow.status || 'pending').toLowerCase();
        const kind: TelegramPaymentGroupKind =
          rawStatus === 'approved'
            ? 'approved'
            : rawStatus === 'rejected'
              ? 'rejected'
              : 'pending';
        const result = await forwardPaymentToStatusGroup({
          supabase,
          payment: paymentRow,
          status: kind,
          amount: Number(paymentRow.amount_paid ?? paymentRow.amount ?? 0),
          reason: paymentRow.rejection_reason ? String(paymentRow.rejection_reason) : null,
          actorLabel,
          source: 'Admin Dashboard',
          escapeHtml: escapeHtmlTg,
        });
        if (!result.ok) {
          res.status(result.skipped ? 400 : 502).json({
            error: result.description || `Could not forward to the ${kind} group.`,
          });
          return;
        }
        res.json({ok: true, group: kind, groupId: result.groupId});
      } catch (err) {
        res.status(502).json({
          error: formatServerError(err, 'Failed to forward payment to Telegram group.'),
        });
      }
    }
  );

  // External webhook for mobile app / worker to auto-forward NEW pending receipts (photo + amount) to the Pending Group
  const handleForwardPendingRequest = async (req: Request, res: Response) => {
    const payment = req.body?.payment || req.body;
    if (!payment || typeof payment !== 'object') {
      res.status(400).json({error: 'Payment payload is required.'});
      return;
    }
    try {
      const result = await forwardPaymentToStatusGroup({
        supabase: getSupabase(),
        payment: payment as Record<string, unknown>,
        status: 'pending',
        amount: Number(
          (payment as Record<string, unknown>).amount_paid ??
            (payment as Record<string, unknown>).amount ??
            0
        ),
        actorLabel: 'New Submission',
        source: 'App',
        escapeHtml: escapeHtmlTg,
      });
      if (!result.ok) {
        res.status(result.skipped ? 400 : 502).json({
          error: result.description || 'Could not forward pending payment.',
        });
        return;
      }
      res.json({ok: true, groupId: result.groupId});
    } catch (err) {
      res.status(502).json({
        error: formatServerError(err, 'Failed to forward pending receipt.'),
      });
    }
  };

  app.post('/api/telegram/forward-pending', (req: Request, res: Response) => {
    const webhookSecret = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
    const secretHeader = req.headers['x-telegram-bot-api-secret-token'];
    const hasValidSecret =
      Boolean(webhookSecret) &&
      verifyTelegramWebhookSecret(
        typeof secretHeader === 'string' ? secretHeader : undefined
      );

    if (hasValidSecret) {
      void handleForwardPendingRequest(req, res);
      return;
    }

    requireAdminAuth(req, res, () => {
      requireModuleAccess('payments')(req, res, () => {
        void handleForwardPendingRequest(req, res);
      });
    });
  });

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
          return (
            `${s.full_name} ${s.phone_number}`.toLowerCase().includes(q) ||
            phoneMatchesQuery(s.phone_number, q)
          );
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
          return (
            `${s.full_name || ''} ${s.phone_number || ''}`.toLowerCase().includes(q) ||
            phoneMatchesQuery(s.phone_number, q)
          );
        })
        .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));

      res.json({configured: true, demoMode: false, items});
    } catch (err) {
      const msg = formatServerError(err, 'Failed to load students.');
      res.status(502).json({error: msg});
    }
  });

  app.post(
    '/api/students',
    requireAdminAuth,
    requireModuleAccess('students'),
    async (req: Request, res: Response) => {
      const body = (req.body || {}) as Record<string, unknown>;
      const fullName =
        typeof body.full_name === 'string'
          ? body.full_name.trim()
          : typeof body.fullName === 'string'
            ? body.fullName.trim()
            : '';
      const rawPhone =
        typeof body.phone_number === 'string'
          ? body.phone_number.trim()
          : typeof body.phone === 'string'
            ? body.phone.trim()
            : '';
      const phoneKey = normalizeEthPhoneKey(rawPhone);
      const gradeRaw = Number(body.grade);
      const grade = [9, 10, 11, 12].includes(gradeRaw) ? gradeRaw : 12;
      const streamRaw =
        typeof body.stream === 'string' ? body.stream.trim() : 'General';
      const stream = /^nat/i.test(streamRaw)
        ? 'Natural'
        : /^soc/i.test(streamRaw)
          ? 'Social'
          : 'General';
      const pkgMinutes = Number(body.package_minutes || body.packageMinutes || 0);
      const suppliedPassword =
        typeof body.password === 'string' ? body.password.trim() : '';

      if (fullName.length < 2 || fullName.length > 120) {
        res.status(400).json({error: 'Full name must be at least 2 characters.'});
        return;
      }
      if (!phoneKey || phoneKey.length < 9) {
        res
          .status(400)
          .json({error: 'Enter a valid Ethiopian phone number (09... / +2519... / 07...).'});
        return;
      }

      const generated = suppliedPassword.length === 0;
      const plainPassword = generated
        ? `EC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`
        : suppliedPassword;

      if (plainPassword.length < 6 || plainPassword.length > 128) {
        res.status(400).json({
          error: 'Password must be between 6 and 128 characters.',
        });
        return;
      }

      const canonicalPhone = rawPhone.startsWith('+')
        ? rawPhone.replace(/\s+/g, '')
        : `0${phoneKey}`;
      const expiresAt =
        Number.isFinite(pkgMinutes) && pkgMinutes > 0
          ? new Date(Date.now() + pkgMinutes * 60 * 1000).toISOString()
          : null;
      const {salt, hash} = hashPassword(plainPassword);
      const formattedScrypt = `scrypt$${salt}$${hash}`;
      const nowIso = new Date().toISOString();

      const supabase = getSupabase();
      if (!supabase) {
        const dup = sampleStore.students.find(
          (s) => normalizeEthPhoneKey(s.phone_number) === phoneKey
        );
        if (dup) {
          res.status(409).json({
            error: `A student with this phone number already exists (${dup.full_name}).`,
          });
          return;
        }
        const created = {
          id: `stu-${crypto.randomBytes(6).toString('hex')}`,
          full_name: fullName,
          phone_number: canonicalPhone,
          grade,
          stream,
          is_active: true,
          active_device_id: null,
          active_session_token: null,
          package_expires_at: expiresAt,
          pending_packages: [],
          created_at: nowIso,
        };
        sampleStore.students.unshift(created);
        res.status(201).json({
          ok: true,
          demoMode: true,
          student: normalizeStudentRow(created as unknown as Record<string, unknown>),
          temporaryPassword: generated ? plainPassword : null,
        });
        return;
      }

      try {
        // Check for existing duplicate phone across formats (09... / +2519... / 07...)
        const existingRes = await supabase
          .from('students')
          .select('*')
          .limit(500);
        if (existingRes.error) throw existingRes.error;
        const rows = (existingRes.data || []) as Record<string, unknown>[];
        const dupRow = rows.find((r) => {
          const p = String(r.phone_number ?? r.phone ?? '');
          return p && normalizeEthPhoneKey(p) === phoneKey;
        });
        if (dupRow) {
          const dupName = String(dupRow.full_name ?? dupRow.name ?? 'Existing student');
          res.status(409).json({
            error: `A student with this phone number already exists (${dupName}).`,
          });
          return;
        }

        const sampleRow = rows[0] || null;
        const payload = pickExistingColumns(
          sampleRow,
          [
            ['full_name', fullName],
            ['name', fullName],
            ['phone_number', canonicalPhone],
            ['phone', canonicalPhone],
            ['grade', grade],
            ['stream', stream],
            ['is_active', true],
            ['package_expires_at', expiresAt],
            ['password_salt', sampleRow && 'password_salt' in sampleRow ? salt : undefined],
            [
              'password_hash',
              sampleRow && 'password_salt' in sampleRow ? hash : formattedScrypt,
            ],
            ['hashed_password', formattedScrypt],
            ['password', formattedScrypt],
            ['created_at', nowIso],
          ].filter(([, v]) => v !== undefined) as Array<[string, unknown]>,
          {
            full_name: fullName,
            phone_number: canonicalPhone,
            grade,
            stream,
            is_active: true,
            package_expires_at: expiresAt,
            created_at: nowIso,
          }
        );

        const inserted = await supabase
          .from('students')
          .insert(payload)
          .select('*')
          .single();
        if (inserted.error) throw inserted.error;

        res.status(201).json({
          ok: true,
          demoMode: false,
          student: normalizeStudentRow(inserted.data as Record<string, unknown>),
          temporaryPassword: generated ? plainPassword : null,
        });
      } catch (err) {
        const msg = formatServerError(err, 'Failed to register student.');
        res.status(502).json({error: msg});
      }
    }
  );

  app.get(
    '/api/students/:id/payments',
    requireAdminAuth,
    requireModuleAccess('students'),
    async (req: Request, res: Response) => {
      const id = String(req.params.id || '').trim();
      const phoneQuery =
        typeof req.query.phone === 'string' ? req.query.phone.trim() : '';
      if (!id) {
        res.status(400).json({error: 'Student ID is required.'});
        return;
      }

      const supabase = getSupabase();
      if (!supabase) {
        const student = sampleStore.students.find((s) => s.id === id);
        const key = normalizeEthPhoneKey(student?.phone_number || phoneQuery);
        const items = sampleStore.payments
          .filter(
            (p) =>
              p.student_id === id ||
              (key && normalizeEthPhoneKey(p.student_phone) === key)
          )
          .sort((a, b) => b.created_at.localeCompare(a.created_at));
        res.json({items});
        return;
      }

      try {
        let targetPhone = phoneQuery;
        if (!targetPhone) {
          const stRes = await supabase
            .from('students')
            .select('*')
            .eq('id', id)
            .maybeSingle();
          if (stRes.data) {
            targetPhone = normalizeStudentRow(
              stRes.data as Record<string, unknown>
            ).phone_number;
          }
        }
        const phoneKey = normalizeEthPhoneKey(targetPhone);

        const {data, error} = await supabase
          .from('payment_submissions')
          .select('*')
          .limit(500);
        if (error) throw error;

        const items = (data || [])
          .map((r) => normalizePaymentRow(r as Record<string, unknown>) as PaymentSubmission)
          .filter(
            (p) =>
              p.student_id === id ||
              (phoneKey && normalizeEthPhoneKey(p.student_phone) === phoneKey)
          )
          .sort((a, b) => b.created_at.localeCompare(a.created_at));

        res.json({items});
      } catch (err) {
        const msg = formatServerError(err, 'Failed to load student payments.');
        res.status(502).json({error: msg});
      }
    }
  );

  app.post(
    '/api/students/:id/reset-password',
    requireAdminAuth,
    requireModuleAccess('students'),
    async (req: Request, res: Response) => {
      const id = String(req.params.id || '').trim();
      const generate = req.body?.generate === true;
      const supplied =
        typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
      if (!id) {
        res.status(400).json({error: 'Student ID is required.'});
        return;
      }

      const plainPassword = generate
        ? `EC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`
        : supplied.trim();

      if (plainPassword.length < 6 || plainPassword.length > 128) {
        res.status(400).json({
          error: 'New password must be between 6 and 128 characters.',
        });
        return;
      }

      const {salt, hash} = hashPassword(plainPassword);
      const formattedScrypt = `scrypt$${salt}$${hash}`;

      const supabase = getSupabase();
      if (!supabase) {
        const student = sampleStore.students.find((s) => s.id === id);
        if (!student) {
          res.status(404).json({error: 'Student not found.'});
          return;
        }
        student.active_session_token = null;
        res.json({
          ok: true,
          demoMode: true,
          temporaryPassword: generate ? plainPassword : null,
          message:
            'Password reset simulated in Demo Mode and active session cleared.',
        });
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

        const row = existing.data as Record<string, unknown>;
        const keys = new Set(Object.keys(row));
        const patch: Record<string, unknown> = {};

        // Always store a salted scrypt hash — never plaintext passwords
        if (keys.has('password_hash') && keys.has('password_salt')) {
          patch.password_salt = salt;
          patch.password_hash = hash;
        } else if (keys.has('password_hash')) {
          patch.password_hash = formattedScrypt;
        } else if (keys.has('hashed_password')) {
          patch.hashed_password = formattedScrypt;
        } else if (keys.has('password')) {
          patch.password = formattedScrypt;
        } else {
          res.status(400).json({
            error:
              'Your students table has no password_hash column. Update your schema or reset credentials via Supabase Auth.',
          });
          return;
        }

        // Clear active session so the student signs in fresh with the new password
        if (keys.has('active_session_token')) patch.active_session_token = null;
        if (keys.has('session_token')) patch.session_token = null;

        const {error} = await supabase
          .from('students')
          .update(patch)
          .eq('id', id);
        if (error) throw error;

        res.json({
          ok: true,
          temporaryPassword: generate ? plainPassword : null,
          message: 'Student password updated (salted hash) and active session cleared.',
        });
      } catch (err) {
        const msg = formatServerError(err, 'Failed to reset student password.');
        res.status(502).json({error: msg});
      }
    }
  );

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
  // Learning Content Inventory & Health Check (Exact Supabase Schema)
  // ------------------------------------------------------------------
  const VALID_CONTENT_TYPES = [
    'short_note',
    'question_json',
    'entrance_json',
    'video',
    'motivation',
    'how_to_start',
  ];

  const extractContentPrimaryUrl = (row: Record<string, unknown>): string => {
    const ct = String(row.content_type || '');
    const order =
      ct === 'short_note'
        ? [row.pdf_url, row.file_url, row.download_url, row.questions_url, row.video_url, row.play_link]
        : ct === 'question_json' || ct === 'entrance_json'
          ? [row.questions_url, row.file_url, row.download_url, row.pdf_url]
          : [row.video_url, row.play_link, row.file_url, row.download_url, row.pdf_url];
    for (const cand of order) {
      if (typeof cand === 'string' && cand.trim()) return cand.trim();
    }
    return '';
  };

  const extractHfPathFromUrl = (rawUrl: string, repo: string): string | null => {
    if (!rawUrl) return null;
    const escapedRepo = repo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = rawUrl.match(
      new RegExp(`huggingface\\.co/datasets/${escapedRepo}/(?:resolve|blob)/main/([^?#]+)`, 'i')
    );
    if (!m) return null;
    try {
      return decodeURIComponent(m[1]).replace(/^\/+/, '');
    } catch {
      return m[1].replace(/^\/+/, '');
    }
  };

  const normalizeContentRow = (row: Record<string, unknown>): LearningContent => {
    const unitNum = Number(row.unit_number ?? row.unit ?? 1);
    const partNum = Number(row.part_number ?? 1);
    const primaryUrl = extractContentPrimaryUrl(row);
    const ct = String(row.content_type || 'video');
    const desc = typeof row.description === 'string' ? row.description : null;
    return {
      id: String(row.id ?? ''),
      title: String(row.title ?? 'Untitled'),
      grade: Number(row.grade ?? 9),
      subject: String(row.subject ?? ''),
      unit: Number.isFinite(unitNum) && unitNum >= 1 ? unitNum : 1,
      unit_number: Number.isFinite(unitNum) && unitNum >= 1 ? unitNum : 1,
      part_number: Number.isFinite(partNum) && partNum >= 1 ? partNum : 1,
      stream: typeof row.stream === 'string' && row.stream.trim() ? row.stream.trim() : 'General',
      video_type: typeof row.video_type === 'string' ? row.video_type : 'curriculum',
      content_type: ct,
      file_url: primaryUrl,
      pdf_url: typeof row.pdf_url === 'string' && row.pdf_url.trim() ? row.pdf_url.trim() : null,
      questions_url:
        typeof row.questions_url === 'string' && row.questions_url.trim()
          ? row.questions_url.trim()
          : null,
      video_url:
        typeof row.video_url === 'string' && row.video_url.trim() ? row.video_url.trim() : null,
      play_link:
        typeof row.play_link === 'string' && row.play_link.trim() ? row.play_link.trim() : null,
      download_url:
        typeof row.download_url === 'string' && row.download_url.trim()
          ? row.download_url.trim()
          : null,
      youtube_video_id:
        typeof row.youtube_video_id === 'string' && row.youtube_video_id.trim()
          ? row.youtube_video_id.trim()
          : null,
      thumbnail_url:
        typeof row.thumbnail_url === 'string' && row.thumbnail_url.trim()
          ? row.thumbnail_url.trim()
          : null,
      cover_image_url:
        typeof row.cover_image_url === 'string' && row.cover_image_url.trim()
          ? row.cover_image_url.trim()
          : null,
      duration_text:
        typeof row.duration_text === 'string' && row.duration_text.trim()
          ? row.duration_text.trim()
          : null,
      order_index:
        row.order_index !== undefined && row.order_index !== null && Number.isFinite(Number(row.order_index))
          ? Number(row.order_index)
          : 1,
      summary: typeof row.summary === 'string' && row.summary.trim() ? row.summary.trim() : null,
      description: desc,
      is_active: row.is_active !== false,
      created_at: String(row.created_at ?? ''),
      updated_at: typeof row.updated_at === 'string' ? row.updated_at : null,
      parsed_questions:
        ct === 'question_json' || ct === 'entrance_json'
          ? parseQuestionCounts(desc)
          : null,
    };
  };

  const deleteHfFileByPath = async (
    repo: string,
    hfPath: string,
    hfToken: string
  ): Promise<{ok: boolean; error?: string; commitUrl?: string}> => {
    const cleanPath = hfPath.replace(/^\/+/, '').trim();
    if (
      !cleanPath ||
      cleanPath.includes('..') ||
      cleanPath.includes('\\') ||
      /[\x00-\x1f\x7f]/.test(cleanPath)
    ) {
      return {ok: false, error: 'Invalid Hugging Face file path.'};
    }
    const ndjson = [
      JSON.stringify({
        key: 'header',
        value: {summary: `Delete ${cleanPath} from Ethio Concept Admin`},
      }),
      JSON.stringify({
        key: 'deletedFile',
        value: {path: cleanPath},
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
        return {
          ok: false,
          error: `Hugging Face delete failed (${hfRes.status}). ${errText.slice(0, 180)}`.trim(),
        };
      }
      const json = (await hfRes.json().catch(() => ({}))) as {commitUrl?: string};
      return {
        ok: true,
        commitUrl: json.commitUrl || `https://huggingface.co/datasets/${repo}/tree/main`,
      };
    } catch (err) {
      return {ok: false, error: formatServerError(err, 'Failed to delete file from Hugging Face.')};
    }
  };

  app.get(
    '/api/contents',
    requireAdminAuth,
    requireModuleAccess('contents'),
    async (req: Request, res: Response) => {
      const supabase = getSupabase();
      const grade = typeof req.query.grade === 'string' ? req.query.grade : 'all';
      const subject = typeof req.query.subject === 'string' ? req.query.subject : 'all';
      const unit = typeof req.query.unit === 'string' ? req.query.unit : 'all';
      const contentType =
        typeof req.query.content_type === 'string' ? req.query.content_type : 'all';
      const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

      if (!supabase) {
        const items = sampleStore.contents
          .map((c) => normalizeContentRow(c as unknown as Record<string, unknown>))
          .filter((c) => {
            if (grade !== 'all' && String(c.grade) !== grade) return false;
            if (subject !== 'all' && c.subject.toLowerCase() !== subject.toLowerCase()) return false;
            if (unit !== 'all' && String(c.unit_number) !== unit) return false;
            if (contentType !== 'all' && c.content_type !== contentType) return false;
            if (!q) return true;
            return `${c.title} ${c.subject} ${c.description || ''} ${c.summary || ''} ${c.file_url}`
              .toLowerCase()
              .includes(q);
          })
          .sort(
            (a, b) =>
              a.grade - b.grade ||
              a.subject.localeCompare(b.subject) ||
              a.unit_number - b.unit_number ||
              a.part_number - b.part_number
          );
        res.json({configured: true, demoMode: true, items});
        return;
      }

      try {
        let query = supabase
          .from('learning_contents')
          .select('*')
          .order('grade', {ascending: true})
          .order('subject', {ascending: true})
          .order('unit_number', {ascending: true})
          .order('part_number', {ascending: true});

        if (grade !== 'all' && /^\d+$/.test(grade)) {
          query = query.eq('grade', Number(grade));
        }
        if (subject !== 'all') {
          query = query.eq('subject', subject);
        }
        if (unit !== 'all' && /^\d+$/.test(unit)) {
          query = query.eq('unit_number', Number(unit));
        }
        if (contentType !== 'all') {
          query = query.eq('content_type', contentType);
        }

        const {data, error} = await query.limit(2000);
        if (error) throw error;

        const items = (data || [])
          .map((c) => normalizeContentRow(c as Record<string, unknown>))
          .filter((c) => {
            if (!q) return true;
            return `${c.title} ${c.subject} ${c.description || ''} ${c.summary || ''} ${c.file_url}`
              .toLowerCase()
              .includes(q);
          });

        res.json({configured: true, demoMode: false, items});
      } catch (err) {
        const msg = formatServerError(err, 'Failed to load contents.');
        res.status(502).json({error: msg});
      }
    }
  );

  app.post(
    '/api/contents',
    requireAdminAuth,
    requireModuleAccess('contents'),
    async (req: Request, res: Response) => {
      const body = (req.body || {}) as Record<string, unknown>;
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      const grade = Number(body.grade);
      const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
      const unitNumber = Number(body.unit_number ?? body.unit ?? 1);
      const partNumber = Number(body.part_number ?? 1);
      const orderIndex = Number(body.order_index ?? 1);
      const contentType = String(body.content_type || 'short_note');

      const optUrl = (val: unknown) =>
        typeof val === 'string' && val.trim() ? validateSafeHttpsUrl(val) : null;

      const rawPrimary = optUrl(body.file_url);
      const pdfUrl = optUrl(body.pdf_url);
      const questionsUrl = optUrl(body.questions_url);
      const videoUrl = optUrl(body.video_url);
      const playLink = optUrl(body.play_link);
      const downloadUrl = optUrl(body.download_url);
      const thumbnailUrl = optUrl(body.thumbnail_url);
      const coverImageUrl = optUrl(body.cover_image_url);
      const safePrimary =
        rawPrimary || pdfUrl || questionsUrl || videoUrl || playLink || downloadUrl;

      if (
        !title ||
        ![9, 10, 11, 12].includes(grade) ||
        !subject ||
        !Number.isFinite(unitNumber) ||
        unitNumber < 1 ||
        !VALID_CONTENT_TYPES.includes(contentType) ||
        !safePrimary
      ) {
        res.status(400).json({
          error:
            'Invalid content fields. Ensure title, grade (9–12), subject, unit_number, valid content_type, and an https:// URL are provided.',
        });
        return;
      }

      const nowIso = new Date().toISOString();
      const rowData: Record<string, unknown> = {
        content_type: contentType,
        video_type:
          typeof body.video_type === 'string' && body.video_type.trim()
            ? body.video_type.trim()
            : 'curriculum',
        grade,
        stream:
          typeof body.stream === 'string' && body.stream.trim()
            ? body.stream.trim()
            : 'General',
        subject,
        unit_number: Math.round(unitNumber),
        part_number: Number.isFinite(partNumber) && partNumber >= 1 ? Math.round(partNumber) : 1,
        title,
        description:
          typeof body.description === 'string' && body.description.trim()
            ? body.description.trim()
            : null,
        summary:
          typeof body.summary === 'string' && body.summary.trim()
            ? body.summary.trim()
            : null,
        pdf_url: pdfUrl || (contentType === 'short_note' ? safePrimary : null),
        questions_url:
          questionsUrl ||
          (contentType === 'question_json' || contentType === 'entrance_json'
            ? safePrimary
            : null),
        file_url: safePrimary,
        video_url:
          videoUrl ||
          (['video', 'motivation', 'how_to_start'].includes(contentType)
            ? safePrimary
            : null),
        play_link: playLink || (contentType === 'video' ? videoUrl || safePrimary : null),
        download_url: downloadUrl || null,
        youtube_video_id:
          typeof body.youtube_video_id === 'string' && body.youtube_video_id.trim()
            ? body.youtube_video_id.trim()
            : null,
        thumbnail_url: thumbnailUrl || null,
        cover_image_url: coverImageUrl || null,
        duration_text:
          typeof body.duration_text === 'string' && body.duration_text.trim()
            ? body.duration_text.trim()
            : contentType === 'video'
              ? '15 mins'
              : null,
        order_index: Number.isFinite(orderIndex) && orderIndex >= 1 ? Math.round(orderIndex) : 1,
        is_active: typeof body.is_active === 'boolean' ? body.is_active : true,
        updated_at: nowIso,
      };

      const supabase = getSupabase();
      if (!supabase) {
        const newItem = normalizeContentRow({
          id: `cnt-${Date.now()}`,
          ...rowData,
          created_at: nowIso,
        });
        sampleStore.contents.unshift(newItem);
        res.status(201).json({ok: true, demoMode: true, item: newItem});
        return;
      }

      try {
        const {data, error} = await supabase
          .from('learning_contents')
          .insert(rowData)
          .select()
          .single();
        if (error) throw error;
        invalidateQuestionDataCaches();
        res.status(201).json({
          ok: true,
          item: normalizeContentRow(data as Record<string, unknown>),
        });
      } catch (err) {
        const msg = formatServerError(err, 'Failed to create content.');
        res.status(502).json({error: msg});
      }
    }
  );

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

      const body = (req.body || {}) as Record<string, unknown>;
      const patch: Record<string, unknown> = {};
      if (typeof body.title === 'string' && body.title.trim()) patch.title = body.title.trim();
      if (body.grade !== undefined && [9, 10, 11, 12].includes(Number(body.grade))) {
        patch.grade = Number(body.grade);
      }
      if (typeof body.subject === 'string' && body.subject.trim()) {
        patch.subject = body.subject.trim();
      }
      if (body.unit_number !== undefined || body.unit !== undefined) {
        const u = Number(body.unit_number ?? body.unit);
        if (Number.isFinite(u) && u >= 1) patch.unit_number = Math.round(u);
      }
      if (body.part_number !== undefined) {
        const p = Number(body.part_number);
        if (Number.isFinite(p) && p >= 1) patch.part_number = Math.round(p);
      }
      if (body.order_index !== undefined) {
        const o = Number(body.order_index);
        if (Number.isFinite(o) && o >= 1) patch.order_index = Math.round(o);
      }
      if (body.stream !== undefined) {
        patch.stream =
          typeof body.stream === 'string' && body.stream.trim()
            ? body.stream.trim()
            : 'General';
      }
      if (typeof body.video_type === 'string' && body.video_type.trim()) {
        patch.video_type = body.video_type.trim();
      }
      if (
        typeof body.content_type === 'string' &&
        VALID_CONTENT_TYPES.includes(body.content_type)
      ) {
        patch.content_type = body.content_type;
      }

      const urlFields = [
        'file_url',
        'pdf_url',
        'questions_url',
        'video_url',
        'play_link',
        'download_url',
        'thumbnail_url',
        'cover_image_url',
      ] as const;
      for (const f of urlFields) {
        if (body[f] === undefined) continue;
        if (body[f] === null || body[f] === '') {
          if (f !== 'file_url') patch[f] = null;
          continue;
        }
        if (typeof body[f] === 'string') {
          const safe = validateSafeHttpsUrl(body[f] as string);
          if (!safe) {
            res.status(400).json({error: `${f} must be a valid https:// URL.`});
            return;
          }
          patch[f] = safe;
        }
      }

      for (const tf of ['description', 'summary', 'youtube_video_id', 'duration_text'] as const) {
        if (body[tf] !== undefined) {
          patch[tf] =
            typeof body[tf] === 'string' && (body[tf] as string).trim()
              ? (body[tf] as string).trim()
              : null;
        }
      }
      if (typeof body.is_active === 'boolean') patch.is_active = body.is_active;

      if (Object.keys(patch).length === 0) {
        res.status(400).json({error: 'No valid fields to update.'});
        return;
      }
      patch.updated_at = new Date().toISOString();

      const supabase = getSupabase();
      if (!supabase) {
        const idx = sampleStore.contents.findIndex((c) => c.id === id);
        if (idx === -1) {
          res.status(404).json({error: 'Content item not found.'});
          return;
        }
        const merged = normalizeContentRow({
          ...(sampleStore.contents[idx] as unknown as Record<string, unknown>),
          ...patch,
        });
        sampleStore.contents[idx] = merged;
        res.json({ok: true, demoMode: true, item: merged});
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
        invalidateQuestionDataCaches();
        res.json({
          ok: true,
          item: normalizeContentRow(data as Record<string, unknown>),
        });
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
      const shouldDeleteHf = req.query.deleteHfFile === 'true';
      if (!id) {
        res.status(400).json({error: 'Content ID is required.'});
        return;
      }

      const supabase = getSupabase();
      const repo = await resolveHfRepoName(supabase);
      const hfToken = (process.env.HF_TOKEN || '').trim();
      let hfDeleteResult: {ok: boolean; error?: string} | null = null;

      if (!supabase) {
        const target = sampleStore.contents.find((c) => c.id === id);
        if (shouldDeleteHf && target && hfToken) {
          const hfPath = extractHfPathFromUrl(
            extractContentPrimaryUrl(target as unknown as Record<string, unknown>),
            repo
          );
          if (hfPath) hfDeleteResult = await deleteHfFileByPath(repo, hfPath, hfToken);
        }
        sampleStore.contents = sampleStore.contents.filter((c) => c.id !== id);
        res.json({ok: true, demoMode: true, hfDeleted: hfDeleteResult});
        return;
      }

      try {
        if (shouldDeleteHf && hfToken) {
          const {data: existing} = await supabase
            .from('learning_contents')
            .select('*')
            .eq('id', id)
            .maybeSingle();
          if (existing) {
            const hfPath = extractHfPathFromUrl(
              extractContentPrimaryUrl(existing as Record<string, unknown>),
              repo
            );
            if (hfPath) hfDeleteResult = await deleteHfFileByPath(repo, hfPath, hfToken);
          }
        }
        const {error} = await supabase
          .from('learning_contents')
          .delete()
          .eq('id', id);
        if (error) throw error;
        invalidateQuestionDataCaches();
        res.json({ok: true, hfDeleted: hfDeleteResult});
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
    if (s === '0' || s === 'TRUE' || s === 'T') return 'A';
    if (s === '1' || s === 'FALSE' || s === 'F') return 'B';
    if (s === '2') return 'C';
    if (s === '3' || s === '4') return 'D';
    const optMatch = s.match(/^(?:OPTION|CHOICE)\s*([ABCD])$/);
    if (optMatch) return optMatch[1] as 'A' | 'B' | 'C' | 'D';
    const wrapped = s.match(/^[\[(]([ABCD])[\])]$/);
    if (wrapped) return wrapped[1] as 'A' | 'B' | 'C' | 'D';
    const lead = s.match(/^([ABCD])[).:\s]/);
    return lead ? (lead[1] as 'A' | 'B' | 'C' | 'D') : null;
  };

  const normalizeQuestionOptions = (raw: Record<string, unknown>) => {
    let A = '';
    let B = '';
    let C = '';
    let D = '';
    const opts = raw.options ?? raw.choices ?? raw.answers;
    if (opts && typeof opts === 'object' && !Array.isArray(opts)) {
      const o = opts as Record<string, unknown>;
      A = String(o.A ?? o.a ?? o['0'] ?? o['1'] ?? '').trim();
      B = String(o.B ?? o.b ?? o['1'] ?? o['2'] ?? '').trim();
      if (o['0'] !== undefined && o['1'] !== undefined) {
        A = String(o['0'] ?? '').trim();
        B = String(o['1'] ?? '').trim();
        C = String(o['2'] ?? '').trim();
        D = String(o['3'] ?? '').trim();
      } else {
        C = String(o.C ?? o.c ?? o['3'] ?? '').trim();
        D = String(o.D ?? o.d ?? o['4'] ?? '').trim();
      }
    } else if (Array.isArray(opts)) {
      A = String(opts[0] ?? '').trim();
      B = String(opts[1] ?? '').trim();
      C = String(opts[2] ?? '').trim();
      D = String(opts[3] ?? '').trim();
    } else {
      A = String(raw.option_a ?? raw.optionA ?? raw.choice_a ?? raw.a ?? '').trim();
      B = String(raw.option_b ?? raw.optionB ?? raw.choice_b ?? raw.b ?? '').trim();
      C = String(raw.option_c ?? raw.optionC ?? raw.choice_c ?? raw.c ?? '').trim();
      D = String(raw.option_d ?? raw.optionD ?? raw.choice_d ?? raw.d ?? '').trim();
    }
    const qType = String(raw.question_type ?? raw.type ?? raw.format ?? '').trim().toLowerCase();
    const isTfType =
      qType === 'true_false' ||
      qType === 'true/false' ||
      qType === 'true-false' ||
      qType === 'boolean' ||
      qType === 'tf' ||
      qType === 't_f' ||
      qType.includes('true');
    if (!A && !B && isTfType) {
      A = 'True';
      B = 'False';
    }
    return {A, B, C, D};
  };

  const normalizeBackendSubject = (raw: unknown): string => {
    const rawSubject = String(raw ?? '').trim();
    const lowerSub = rawSubject.toLowerCase();
    if (!rawSubject || lowerSub === 'general' || lowerSub === 'common') return '';
    if (lowerSub.includes('math')) return 'Mathematics';
    if (lowerSub.includes('phys')) return 'Physics';
    if (lowerSub.includes('chem')) return 'Chemistry';
    if (lowerSub.includes('bio')) return 'Biology';
    if (lowerSub.includes('civic') || lowerSub.includes('cit')) return 'Civics';
    if (lowerSub.includes('eng')) return 'English';
    if (lowerSub.includes('econ')) return 'Economics';
    if (lowerSub.includes('geo')) return 'Geography';
    if (lowerSub.includes('hist')) return 'History';
    if (lowerSub.includes('agri')) return 'Agriculture';
    if (
      lowerSub === 'it' ||
      lowerSub === 'ict' ||
      lowerSub.includes('info') ||
      lowerSub.includes('comp')
    ) {
      return 'ICT';
    }
    if (lowerSub.includes('amh')) return 'Amharic';
    if (lowerSub.includes('aptitude') || lowerSub === 'sat') return 'Aptitude / SAT';
    return rawSubject.replace(/\b\w/g, (ch) => ch.toUpperCase());
  };

  const validateQuestionPayload = (
    raw: Record<string, unknown>,
    fallbackCategory: 'practice' | 'exam' | 'quiz' = 'practice',
    fallbackSource?: string | null,
    parseOpts?: {lenient?: boolean}
  ): {item?: Omit<QuestionItem, 'id' | 'created_at' | 'updated_at'>; error?: string} => {
    const lenient = Boolean(parseOpts?.lenient);
    const questionText = String(
      raw.question_text ?? raw.question ?? raw.stem ?? raw.prompt ?? raw.text ?? ''
    ).trim();
    if (!questionText || (!lenient && questionText.length < 4)) {
      return {
        error: lenient
          ? 'Question text is required.'
          : 'Question text must be at least 4 characters.',
      };
    }

    const rawAns =
      raw.correct_answer ??
      raw.answer ??
      raw.blank_answer ??
      raw.expected_answer ??
      raw.correct ??
      raw.correct_option ??
      raw.correctOption ??
      raw.correctAnswer ??
      raw.correct_index ??
      raw.correctIndex ??
      raw.right_answer ??
      raw.ans;

    const rawQType = String(raw.question_type ?? raw.type ?? raw.format ?? '')
      .trim()
      .toLowerCase();
    const isTfHint =
      rawQType === 'true_false' ||
      rawQType === 'true/false' ||
      rawQType === 'true-false' ||
      rawQType === 'boolean' ||
      rawQType === 'tf' ||
      rawQType === 't_f' ||
      rawQType.includes('true');
    const isBlankHint =
      rawQType === 'fill_blank' ||
      rawQType === 'fill_in_blank' ||
      rawQType === 'fill_in_the_blank' ||
      rawQType === 'fill-in-blank' ||
      rawQType === 'fill-in-the-blank' ||
      rawQType === 'blank' ||
      rawQType === 'blank_space' ||
      rawQType === 'short_answer' ||
      rawQType === 'completion' ||
      rawQType === 'fib' ||
      rawQType.includes('blank') ||
      rawQType.includes('fill');

    const options = normalizeQuestionOptions(raw);
    const ansTextTrimmed =
      rawAns !== undefined && rawAns !== null ? String(rawAns).trim() : '';
    const hasBlankPlaceholder =
      /_{2,}|\[blank\]|\(blank\)|\{\{blank\}\}/i.test(questionText);
    const inferredBlank =
      isBlankHint ||
      (!isTfHint &&
        !options.B &&
        !options.C &&
        !options.D &&
        (hasBlankPlaceholder || (!options.A && Boolean(ansTextTrimmed))));

    if (inferredBlank) {
      const blankAnswer = ansTextTrimmed || options.A;
      if (!blankAnswer) {
        return {error: 'Blank space answer (correct_answer / answer) is required.'};
      }
      options.A = blankAnswer;
      options.B = '';
      options.C = '';
      options.D = '';
    } else {
      if (!options.A && lenient && ansTextTrimmed) {
        options.A = ansTextTrimmed;
        options.B = options.B || '—';
      }
      if (!options.A || (!lenient && !options.B)) {
        return {error: 'At least Option A and Option B are required.'};
      }
    }

    let correctAnswer: string;
    if (inferredBlank) {
      correctAnswer = options.A;
    } else {
      let code = normalizeAnswerCode(rawAns);
      if (!code && ansTextTrimmed) {
        const t = ansTextTrimmed.toLowerCase();
        if (t && t === options.A.toLowerCase()) code = 'A';
        else if (t && t === options.B.toLowerCase()) code = 'B';
        else if (t && t === options.C.toLowerCase()) code = 'C';
        else if (t && t === options.D.toLowerCase()) code = 'D';
      }
      if (!code) {
        if (lenient) {
          code = 'A';
        } else {
          return {error: 'correct_answer must be A, B, C, or D.'};
        }
      }
      correctAnswer = code;
    }

    const gradeNum = Number(raw.grade ?? 12);
    const grade = [9, 10, 11, 12].includes(gradeNum) ? gradeNum : 12;
    const subject = normalizeBackendSubject(raw.subject);
    const unitNum = Number(raw.unit ?? raw.unit_number ?? raw.chapter ?? 1);
    const unit = Number.isFinite(unitNum) && unitNum >= 1 ? Math.round(unitNum) : 1;

    const streamRaw = String(raw.stream ?? '').trim().toLowerCase();
    const stream = streamRaw.startsWith('nat')
      ? 'Natural'
      : streamRaw.startsWith('soc')
        ? 'Social'
        : 'General';

    const catRaw = String(
      raw.question_category ??
        raw.category ??
        raw.type ??
        raw.question_type ??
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

    const isTrueFalse =
      !inferredBlank &&
      (isTfHint ||
        (!options.C &&
          !options.D &&
          ((options.A.toLowerCase() === 'true' && options.B.toLowerCase() === 'false') ||
            (options.A.toLowerCase() === 'false' && options.B.toLowerCase() === 'true'))));
    const questionType: 'multiple_choice' | 'true_false' | 'fill_blank' = inferredBlank
      ? 'fill_blank'
      : isTrueFalse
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
        question_text: questionText,
        options,
        correct_answer: correctAnswer,
        explanation,
        difficulty,
        source_file: sourceFile,
      },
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
      if (query.stream !== 'all') {
        const fs = query.stream.trim().toLowerCase();
        const is = (item.stream || '').trim().toLowerCase();
        const isShared =
          !is || is === 'general' || is === 'common' || is === 'both' || is === 'all';
        if (fs === 'general' || fs === 'common' || fs === 'both') {
          if (!isShared) return false;
        } else if (fs.startsWith('nat')) {
          if (!isShared && !is.startsWith('nat')) return false;
        } else if (fs.startsWith('soc')) {
          if (!isShared && !is.startsWith('soc')) return false;
        } else if (is !== fs) {
          return false;
        }
      }
      if (query.exam_year !== 'all' && String(item.exam_year ?? '') !== query.exam_year) {
        return false;
      }
      if (!query.q) return true;
      return `${item.question_text} ${item.subject} ${item.explanation || ''} ${item.options.A} ${item.options.B} ${item.options.C} ${item.options.D}`
        .toLowerCase()
        .includes(query.q);
    });

  type QuestionPayload = Omit<QuestionItem, 'id' | 'created_at' | 'updated_at'>;

  const hfJsonCache = new Map<string, {fetchedAt: number; items: QuestionPayload[]}>();
  const inFlightHfFetches = new Map<
    string,
    Promise<{items: QuestionPayload[]; loadError: string | null}>
  >();
  const HF_JSON_CACHE_TTL_MS = 15 * 60_000;

  const QUESTION_ROWS_CACHE_TTL_MS = 60_000;
  let questionPackRowsCache: {fetchedAt: number; rows: LearningContent[]} | null = null;
  let supabaseQuestionsCache: {fetchedAt: number; items: QuestionItem[]} | null = null;

  const HF_OVERVIEW_CACHE_TTL_MS = 5 * 60_000;
  let hfOverviewCache: {fetchedAt: number; data: HuggingFaceOverview} | null = null;
  let inFlightHfOverview: Promise<HuggingFaceOverview> | null = null;

  const invalidateQuestionDataCaches = () => {
    questionPackRowsCache = null;
    supabaseQuestionsCache = null;
    hfOverviewCache = null;
  };

  const mapInBatches = async <T, R>(
    list: T[],
    batchSize: number,
    fn: (item: T, index: number) => Promise<R>
  ): Promise<R[]> => {
    const out: R[] = [];
    for (let i = 0; i < list.length; i += batchSize) {
      const slice = list.slice(i, i + batchSize);
      const batchRes = await Promise.all(
        slice.map((item, offset) => fn(item, i + offset))
      );
      out.push(...batchRes);
    }
    return out;
  };

  const normalizeDirectJsonUrl = (rawUrl: string): string => {
    const trimmed = rawUrl.trim();
    if (!trimmed) return '';
    // Convert Hugging Face /blob/<branch>/ links into raw /resolve/<branch>/ URLs
    const hfBlobFixed = trimmed.replace(
      /^(https:\/\/(?:huggingface\.co|[^/]+\.hf\.co)\/datasets\/[^/]+\/[^/]+)\/blob\//i,
      '$1/resolve/'
    );
    const driveMatch = hfBlobFixed.match(
      /^https?:\/\/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i
    );
    if (driveMatch) {
      return `https://drive.google.com/uc?export=download&id=${driveMatch[1]}`;
    }
    return hfBlobFixed;
  };

  const invalidateHfJsonCache = (url?: string | null) => {
    invalidateQuestionDataCaches();
    if (!url) {
      hfJsonCache.clear();
      return;
    }
    const clean = url.trim();
    hfJsonCache.delete(clean);
    hfJsonCache.delete(normalizeDirectJsonUrl(clean));
  };

  const setHfJsonCacheEntry = (url: string, items: QuestionPayload[]) => {
    const clean = url.trim();
    if (!clean) return;
    const entry = {fetchedAt: Date.now(), items};
    hfJsonCache.set(clean, entry);
    const normalized = normalizeDirectJsonUrl(clean);
    if (normalized && normalized !== clean) {
      hfJsonCache.set(normalized, entry);
    }
    // Clear only index/overview caches so unrelated HF packs stay warm in memory
    questionPackRowsCache = null;
    hfOverviewCache = null;
  };

  const sanitizeHfJsonPath = (rawPath: string): string =>
    rawPath
      .replace(/^\/+/, '')
      .replace(/\.\./g, '')
      .replace(/\\/g, '/')
      .replace(/[^a-zA-Z0-9._\-\/]/g, '_')
      .trim();

  const buildDefaultPackPath = (
    grade: number,
    subject: string,
    unitNumber: number,
    contentType: 'question_json' | 'entrance_json'
  ): string => {
    const cleanSubject = subject
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'general';
    const suffix = contentType === 'entrance_json' ? 'entrance' : 'questions';
    return `questions/g${grade}_${cleanSubject}_u${unitNumber}_${suffix}.json`;
  };

  const buildHfResolveUrl = (repo: string, cleanPath: string): string => {
    const encodedPath = cleanPath
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    return `https://huggingface.co/datasets/${repo}/resolve/main/${encodedPath}`;
  };

  const formatPackDescription = (total: number, practice: number, exam: number): string =>
    `${total} questions: ${practice} practice, ${exam} exam`;

  const encodePackQuestionId = (contentId: string, index: number): string =>
    `${contentId}::${index}`;

  const decodePackQuestionId = (
    rawId: string
  ): {contentId: string; itemIndex: number} | null => {
    const sep = rawId.lastIndexOf('::');
    if (sep <= 0) return null;
    const contentId = rawId.slice(0, sep).trim();
    const indexStr = rawId.slice(sep + 2).trim();
    if (!contentId || !/^\d+$/.test(indexStr)) return null;
    return {contentId, itemIndex: Number(indexStr)};
  };

  const loadQuestionPackRows = async (
    supabase: SupabaseClient | null,
    forceRefresh = false
  ): Promise<LearningContent[]> => {
    if (!supabase) {
      return sampleStore.contents
        .map((c) => normalizeContentRow(c as unknown as Record<string, unknown>))
        .filter(
          (c) => c.content_type === 'question_json' || c.content_type === 'entrance_json'
        )
        .sort(
          (a, b) =>
            a.grade - b.grade ||
            a.subject.localeCompare(b.subject) ||
            a.unit_number - b.unit_number ||
            a.part_number - b.part_number
        );
    }
    if (
      !forceRefresh &&
      questionPackRowsCache &&
      Date.now() - questionPackRowsCache.fetchedAt < QUESTION_ROWS_CACHE_TTL_MS
    ) {
      return questionPackRowsCache.rows;
    }
    const {data, error} = await supabase
      .from('learning_contents')
      .select('*')
      .in('content_type', ['question_json', 'entrance_json'])
      .order('grade', {ascending: true})
      .order('subject', {ascending: true})
      .order('unit_number', {ascending: true})
      .order('part_number', {ascending: true})
      .limit(2000);
    if (error) throw error;
    const rows = (data || []).map((row) =>
      normalizeContentRow(row as Record<string, unknown>)
    );
    questionPackRowsCache = {fetchedAt: Date.now(), rows};
    return rows;
  };

  const fetchJsonPackWithRetry = async (opts: {
    rawUrl: string;
    repo: string;
    hfToken: string;
    defaultCat: 'practice' | 'exam';
    fallbackGrade?: number | null;
    fallbackSubject?: string | null;
    fallbackUnit?: number | null;
    sourceLabel?: string | null;
    forceRefresh?: boolean;
  }): Promise<{items: QuestionPayload[]; loadError: string | null}> => {
    const cleanUrl = normalizeDirectJsonUrl(opts.rawUrl);
    if (!cleanUrl) return {items: [], loadError: 'No JSON URL linked'};

    const safeUrl = validateSafeHttpsUrl(cleanUrl);
    if (!safeUrl) {
      return {items: [], loadError: 'Invalid or unsafe JSON URL'};
    }

    if (!opts.forceRefresh) {
      const cached = hfJsonCache.get(safeUrl) || hfJsonCache.get(opts.rawUrl.trim());
      if (cached && Date.now() - cached.fetchedAt < HF_JSON_CACHE_TTL_MS) {
        return {items: cached.items, loadError: null};
      }
    }

    const inFlightKey = `${safeUrl}|${opts.forceRefresh ? 'r' : 'c'}`;
    const existingPromise = inFlightHfFetches.get(inFlightKey);
    if (existingPromise) {
      return existingPromise;
    }

    const runFetch = (async (): Promise<{
      items: QuestionPayload[];
      loadError: string | null;
    }> => {
      let hostname = '';
      try {
        hostname = new URL(safeUrl).hostname;
      } catch {
        return {items: [], loadError: 'Invalid JSON URL'};
      }

      const headers: Record<string, string> = {};
      if (opts.hfToken && isAllowedHfHostname(hostname)) {
        headers.Authorization = `Bearer ${opts.hfToken}`;
      }
      const hfPath =
        extractHfPathFromUrl(safeUrl, opts.repo) || opts.sourceLabel || safeUrl;
      const normSubj = normalizeBackendSubject(opts.fallbackSubject) || opts.fallbackSubject || '';

      let lastError = 'Could not read JSON file';
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const upstream = await fetch(safeUrl, {
            headers,
            signal: AbortSignal.timeout(15000),
          });
          if (
            upstream.status === 429 ||
            upstream.status === 502 ||
            upstream.status === 503 ||
            upstream.status === 504
          ) {
            lastError = `HTTP ${upstream.status}`;
            if (attempt < 2) {
              const retryAfter = Number(upstream.headers.get('retry-after') || '0');
              const waitMs =
                retryAfter > 0 && retryAfter <= 4
                  ? retryAfter * 1000
                  : 350 * (attempt + 1) + Math.floor(Math.random() * 200);
              await new Promise((resolve) => setTimeout(resolve, waitMs));
              continue;
            }
            return {items: [], loadError: lastError};
          }
          if (!upstream.ok) {
            return {items: [], loadError: `HTTP ${upstream.status}`};
          }

          const rawText = await upstream.text();
          const trimmedText = rawText.trim();
          if (!trimmedText) {
            return {items: [], loadError: 'Empty JSON response'};
          }
          if (trimmedText.startsWith('<')) {
            return {items: [], loadError: 'Received HTML instead of JSON'};
          }
          const json = JSON.parse(trimmedText) as unknown;
          const extracted = extractQuestionsPayload(json, hfPath, opts.defaultCat, {
            grade: opts.fallbackGrade ?? null,
            subject: normSubj || null,
            unit: opts.fallbackUnit ?? null,
          });
          const normalized = extracted.items.map((it) => ({
            ...it,
            grade: it.grade || opts.fallbackGrade || 12,
            subject:
              it.subject && it.subject !== 'General'
                ? it.subject
                : normSubj || 'General',
            unit: it.unit || opts.fallbackUnit || 1,
            source_file: hfPath,
          }));
          hfJsonCache.set(safeUrl, {fetchedAt: Date.now(), items: normalized});
          if (opts.rawUrl.trim() && opts.rawUrl.trim() !== safeUrl) {
            hfJsonCache.set(opts.rawUrl.trim(), {fetchedAt: Date.now(), items: normalized});
          }
          return {items: normalized, loadError: null};
        } catch (err) {
          lastError = formatServerError(err, 'Could not read JSON file');
          if (attempt < 2) {
            await new Promise((resolve) =>
              setTimeout(resolve, 350 * (attempt + 1) + Math.floor(Math.random() * 200))
            );
            continue;
          }
        }
      }
      return {items: [], loadError: lastError};
    })();

    inFlightHfFetches.set(inFlightKey, runFetch);
    try {
      return await runFetch;
    } finally {
      inFlightHfFetches.delete(inFlightKey);
    }
  };

  const fetchPackQuestionsFromHf = async (
    pack: LearningContent,
    repo: string,
    hfToken: string,
    forceRefresh = false
  ): Promise<{items: QuestionPayload[]; loadError: string | null}> => {
    const rawUrl = (pack.questions_url || pack.file_url || '').trim();
    const defaultCat: 'practice' | 'exam' =
      pack.content_type === 'entrance_json' ? 'exam' : 'practice';
    return fetchJsonPackWithRetry({
      rawUrl,
      repo,
      hfToken,
      defaultCat,
      fallbackGrade: pack.grade,
      fallbackSubject: pack.subject,
      fallbackUnit: pack.unit_number,
      sourceLabel: pack.title,
      forceRefresh,
    });
  };

  const serializeQuestionPackPayload = (items: QuestionPayload[]) => {
    const practice = items.filter((q) => q.category !== 'exam');
    const exam = items.filter((q) => q.category === 'exam');
    // Omit duplicate top-level `questions` array and minify JSON (~60-65% smaller upload)
    const payload = {
      metadata: {
        source: 'Ethio Concept Admin',
        updated_at: new Date().toISOString(),
        total: items.length,
        practice_count: practice.length,
        exam_count: exam.length,
      },
      practice,
      exam,
    };
    return {
      jsonContent: JSON.stringify(payload),
      total: items.length,
      practice: practice.length,
      exam: exam.length,
    };
  };

  const commitMultipleQuestionPacksToHf = async (
    repo: string,
    entries: Array<{cleanPath: string; items: QuestionPayload[]}>,
    hfToken: string,
    commitSummary?: string
  ): Promise<{
    ok: boolean;
    commitUrl?: string;
    results: Map<
      string,
      {fileUrl: string; total: number; practice: number; exam: number}
    >;
    error?: string;
  }> => {
    const results = new Map<
      string,
      {fileUrl: string; total: number; practice: number; exam: number}
    >();
    if (entries.length === 0) {
      return {ok: true, results};
    }

    const prepared = entries.map((entry) => {
      const serialized = serializeQuestionPackPayload(entry.items);
      const base64 = Buffer.from(serialized.jsonContent, 'utf8').toString('base64');
      return {
        cleanPath: entry.cleanPath,
        items: entry.items,
        base64,
        total: serialized.total,
        practice: serialized.practice,
        exam: serialized.exam,
      };
    });

    // Chunk only when NDJSON payload would exceed ~12 MB so most batches are 1 atomic commit
    const MAX_CHUNK_BYTES = 12 * 1024 * 1024;
    const chunks: Array<typeof prepared> = [];
    let currentChunk: typeof prepared = [];
    let currentBytes = 0;

    for (const item of prepared) {
      if (currentChunk.length > 0 && currentBytes + item.base64.length > MAX_CHUNK_BYTES) {
        chunks.push(currentChunk);
        currentChunk = [];
        currentBytes = 0;
      }
      currentChunk.push(item);
      currentBytes += item.base64.length;
    }
    if (currentChunk.length > 0) chunks.push(currentChunk);

    let lastCommitUrl = `https://huggingface.co/datasets/${repo}/tree/main`;
    const totalQuestions = prepared.reduce((acc, p) => acc + p.total, 0);

    for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
      const chunk = chunks[cIdx];
      const baseSummary =
        commitSummary?.trim().slice(0, 120) ||
        (chunk.length === 1
          ? `Update ${chunk[0].cleanPath} (${chunk[0].total} questions)`
          : `Update ${chunk.length} question packs (${totalQuestions} questions)`);
      const summary =
        chunks.length > 1
          ? `${baseSummary} [${cIdx + 1}/${chunks.length}]`
          : baseSummary;

      const lines = [JSON.stringify({key: 'header', value: {summary}})];
      for (const file of chunk) {
        lines.push(
          JSON.stringify({
            key: 'file',
            value: {
              content: file.base64,
              path: file.cleanPath,
              encoding: 'base64',
            },
          })
        );
      }
      const ndjson = lines.join('\n');

      let lastErr = '';
      let committed = false;
      for (let attempt = 0; attempt < 2; attempt++) {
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
              signal: AbortSignal.timeout(60000),
            }
          );
          if (!hfRes.ok) {
            const errText = await hfRes.text().catch(() => '');
            lastErr = `Hugging Face commit failed (${hfRes.status}). ${errText.slice(0, 200)}`.trim();
            if ((hfRes.status === 429 || hfRes.status >= 500) && attempt === 0) {
              await new Promise((resolve) => setTimeout(resolve, 600));
              continue;
            }
            return {ok: false, results, error: lastErr};
          }
          const commitData = (await hfRes.json().catch(() => ({}))) as {
            commitUrl?: string;
          };
          if (commitData.commitUrl) lastCommitUrl = commitData.commitUrl;
          committed = true;
          break;
        } catch (err) {
          lastErr = formatServerError(err, 'Failed to commit JSON to Hugging Face.');
          if (attempt === 0) {
            await new Promise((resolve) => setTimeout(resolve, 600));
            continue;
          }
        }
      }

      if (!committed) {
        return {ok: false, results, error: lastErr || 'Failed to commit JSON to Hugging Face.'};
      }

      for (const file of chunk) {
        const fileUrl = buildHfResolveUrl(repo, file.cleanPath);
        setHfJsonCacheEntry(fileUrl, file.items);
        results.set(file.cleanPath, {
          fileUrl,
          total: file.total,
          practice: file.practice,
          exam: file.exam,
        });
      }
    }

    return {ok: true, commitUrl: lastCommitUrl, results};
  };

  const commitQuestionPackToHf = async (
    repo: string,
    cleanPath: string,
    items: QuestionPayload[],
    hfToken: string,
    commitSummary?: string
  ): Promise<{
    ok: boolean;
    fileUrl?: string;
    commitUrl?: string;
    total: number;
    practice: number;
    exam: number;
    error?: string;
  }> => {
    const practiceCount = items.reduce(
      (acc, q) => acc + (q.category !== 'exam' ? 1 : 0),
      0
    );
    const examCount = items.length - practiceCount;
    const batchRes = await commitMultipleQuestionPacksToHf(
      repo,
      [{cleanPath, items}],
      hfToken,
      commitSummary
    );
    const entry = batchRes.results.get(cleanPath);
    if (!batchRes.ok || !entry) {
      return {
        ok: false,
        total: items.length,
        practice: practiceCount,
        exam: examCount,
        error: batchRes.error || 'Failed to commit JSON to Hugging Face.',
      };
    }
    return {
      ok: true,
      fileUrl: entry.fileUrl,
      commitUrl: batchRes.commitUrl,
      total: entry.total,
      practice: entry.practice,
      exam: entry.exam,
    };
  };

  const upsertQuestionPackRecord = async (
    supabase: SupabaseClient | null,
    params: {
      contentId?: string | null;
      title: string;
      grade: number;
      subject: string;
      unit_number: number;
      part_number?: number;
      stream?: string;
      content_type: 'question_json' | 'entrance_json';
      fileUrl: string;
      total: number;
      practice: number;
      exam: number;
    }
  ): Promise<LearningContent> => {
    const nowIso = new Date().toISOString();
    const description = formatPackDescription(params.total, params.practice, params.exam);

    if (!supabase) {
      let existing = params.contentId
        ? sampleStore.contents.find((c) => c.id === params.contentId)
        : undefined;
      if (!existing) {
        existing = sampleStore.contents.find(
          (c) =>
            (c.questions_url && c.questions_url === params.fileUrl) ||
            c.file_url === params.fileUrl
        );
      }
      if (existing) {
        existing.questions_url = params.fileUrl;
        existing.file_url = params.fileUrl;
        existing.description = description;
        existing.updated_at = nowIso;
        return normalizeContentRow(existing as unknown as Record<string, unknown>);
      }
      const createdRow: LearningContent = {
        id: `lc-q-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        content_type: params.content_type,
        video_type: 'curriculum',
        grade: params.grade,
        stream: params.stream || 'General',
        subject: params.subject,
        unit: params.unit_number,
        unit_number: params.unit_number,
        part_number: params.part_number || 1,
        title: params.title,
        description,
        summary: null,
        pdf_url: null,
        questions_url: params.fileUrl,
        file_url: params.fileUrl,
        video_url: null,
        play_link: null,
        download_url: params.fileUrl,
        youtube_video_id: null,
        thumbnail_url: null,
        cover_image_url: null,
        duration_text: null,
        order_index: 1,
        is_active: true,
        created_at: nowIso,
        updated_at: nowIso,
      };
      sampleStore.contents.push(createdRow);
      return normalizeContentRow(createdRow as unknown as Record<string, unknown>);
    }

    let existingId = params.contentId || null;
    if (!existingId) {
      const {data: matches} = await supabase
        .from('learning_contents')
        .select('id,questions_url,file_url')
        .in('content_type', ['question_json', 'entrance_json'])
        .limit(2000);
      const found = (matches || []).find(
        (m: {id: string; questions_url?: string | null; file_url?: string | null}) =>
          m.questions_url === params.fileUrl || m.file_url === params.fileUrl
      );
      if (found) existingId = found.id;
    }

    if (existingId) {
      const {data, error} = await supabase
        .from('learning_contents')
        .update({
          questions_url: params.fileUrl,
          file_url: params.fileUrl,
          description,
          updated_at: nowIso,
        })
        .eq('id', existingId)
        .select('*')
        .single();
      if (error) throw error;
      return normalizeContentRow(data as Record<string, unknown>);
    }

    const {data, error} = await supabase
      .from('learning_contents')
      .insert({
        content_type: params.content_type,
        video_type: 'curriculum',
        grade: params.grade,
        stream: params.stream || 'General',
        subject: params.subject,
        unit_number: params.unit_number,
        part_number: params.part_number || 1,
        title: params.title,
        description,
        questions_url: params.fileUrl,
        file_url: params.fileUrl,
        is_active: true,
        order_index: 1,
        updated_at: nowIso,
      })
      .select('*')
      .single();
    if (error) throw error;
    return normalizeContentRow(data as Record<string, unknown>);
  };

  type PackUpsertInput = {
    contentId?: string | null;
    title: string;
    grade: number;
    subject: string;
    unit_number: number;
    part_number?: number;
    stream?: string;
    content_type: 'question_json' | 'entrance_json';
    fileUrl: string;
    total: number;
    practice: number;
    exam: number;
  };

  const upsertQuestionPackRecordsBulk = async (
    supabase: SupabaseClient,
    inputs: PackUpsertInput[],
    existingPacks: LearningContent[]
  ): Promise<void> => {
    if (inputs.length === 0) return;
    const nowIso = new Date().toISOString();
    const byId = new Map<string, LearningContent>();
    const byUrl = new Map<string, LearningContent>();
    for (const p of existingPacks) {
      byId.set(p.id, p);
      if (p.questions_url) byUrl.set(p.questions_url, p);
      if (p.file_url) byUrl.set(p.file_url, p);
    }

    const toUpdate: Array<{id: string; fileUrl: string; description: string}> = [];
    const toInsert: Array<Record<string, unknown>> = [];

    for (const params of inputs) {
      const description = formatPackDescription(params.total, params.practice, params.exam);
      const matched =
        (params.contentId ? byId.get(params.contentId) : undefined) ||
        byUrl.get(params.fileUrl);
      if (matched) {
        toUpdate.push({
          id: matched.id,
          fileUrl: params.fileUrl,
          description,
        });
      } else {
        toInsert.push({
          content_type: params.content_type,
          video_type: 'curriculum',
          grade: params.grade,
          stream: params.stream || 'General',
          subject: params.subject,
          unit_number: params.unit_number,
          part_number: params.part_number || 1,
          title: params.title,
          description,
          questions_url: params.fileUrl,
          file_url: params.fileUrl,
          is_active: true,
          order_index: 1,
          updated_at: nowIso,
        });
      }
    }

    const tasks: Promise<unknown>[] = [];
    if (toUpdate.length > 0) {
      tasks.push(
        mapInBatches(toUpdate, 10, async (row) => {
          const {error} = await supabase
            .from('learning_contents')
            .update({
              questions_url: row.fileUrl,
              file_url: row.fileUrl,
              description: row.description,
              updated_at: nowIso,
            })
            .eq('id', row.id);
          if (error) throw error;
        })
      );
    }
    if (toInsert.length > 0) {
      tasks.push(
        (async () => {
          const {error} = await supabase.from('learning_contents').insert(toInsert);
          if (error) throw error;
        })()
      );
    }
    await Promise.all(tasks);
    questionPackRowsCache = null;
    hfOverviewCache = null;
  };

  const buildGradeBreakdown = (
    items: QuestionItem[],
    packs: Array<{
      grade: number;
      subject: string;
      total: number;
      practice: number;
      exam: number;
    }>
  ) => {
    const gradeMap = new Map<
      number,
      {
        grade: number;
        total: number;
        practice: number;
        exam: number;
        packsCount: number;
        subjects: Set<string>;
        units: Set<string>;
      }
    >();
    for (const g of [9, 10, 11, 12]) {
      gradeMap.set(g, {
        grade: g,
        total: 0,
        practice: 0,
        exam: 0,
        packsCount: 0,
        subjects: new Set(),
        units: new Set(),
      });
    }
    for (const p of packs) {
      const g = [9, 10, 11, 12].includes(p.grade) ? p.grade : 12;
      const bucket = gradeMap.get(g)!;
      bucket.packsCount += 1;
      if (p.subject) bucket.subjects.add(normalizeBackendSubject(p.subject) || p.subject);
    }
    for (const it of items) {
      const g = [9, 10, 11, 12].includes(it.grade) ? it.grade : 12;
      const bucket = gradeMap.get(g)!;
      bucket.total += 1;
      if (it.category === 'exam') bucket.exam += 1;
      else bucket.practice += 1;
      const sub = normalizeBackendSubject(it.subject) || it.subject || 'General';
      if (sub) bucket.subjects.add(sub);
      bucket.units.add(`${sub.toLowerCase()}|${it.unit || 1}`);
    }
    return Array.from(gradeMap.values()).map((b) => ({
      grade: b.grade,
      total: b.total,
      practice: b.practice,
      exam: b.exam,
      packsCount: b.packsCount,
      subjectsCount: b.subjects.size,
      coveredUnits: b.units.size,
    }));
  };

  const buildUnitBreakdownFromQuestions = (
    items: QuestionItem[],
    packs: Array<{
      grade: number;
      subject: string;
      unit_number: number;
    }>
  ) => {
    const unitMap = new Map<
      string,
      {
        grade: number;
        subject: string;
        unit: number;
        total: number;
        practice: number;
        exam: number;
        quiz: number;
        packsCount: number;
      }
    >();

    const packCounts = new Map<string, number>();
    for (const p of packs) {
      const sub = normalizeBackendSubject(p.subject) || p.subject || 'General';
      const u = Math.max(1, Number(p.unit_number) || 1);
      const key = `${p.grade}|${sub.toLowerCase()}|${u}`;
      packCounts.set(key, (packCounts.get(key) || 0) + 1);
    }

    for (const it of items) {
      const g = [9, 10, 11, 12].includes(it.grade) ? it.grade : 12;
      const sub = normalizeBackendSubject(it.subject) || it.subject || 'General';
      const u = Math.max(1, Number(it.unit) || 1);
      const key = `${g}|${sub.toLowerCase()}|${u}`;
      let row = unitMap.get(key);
      if (!row) {
        row = {
          grade: g,
          subject: sub,
          unit: u,
          total: 0,
          practice: 0,
          exam: 0,
          quiz: 0,
          packsCount: packCounts.get(key) || 0,
        };
        unitMap.set(key, row);
      }
      row.total += 1;
      if (it.category === 'exam') row.exam += 1;
      else if (it.category === 'quiz') row.quiz += 1;
      else row.practice += 1;
    }

    return Array.from(unitMap.values()).sort(
      (a, b) =>
        a.grade - b.grade ||
        a.subject.localeCompare(b.subject) ||
        a.unit - b.unit
    );
  };

  const loadSupabaseQuestionsTable = async (
    supabase: SupabaseClient,
    forceRefresh = false
  ): Promise<QuestionItem[]> => {
    if (
      !forceRefresh &&
      supabaseQuestionsCache &&
      Date.now() - supabaseQuestionsCache.fetchedAt < QUESTION_ROWS_CACHE_TTL_MS
    ) {
      return supabaseQuestionsCache.items;
    }
    try {
      const {data, error} = await supabase
        .from('questions')
        .select('*')
        .order('grade', {ascending: true})
        .order('unit_number', {ascending: true})
        .limit(5000);
      if (error || !Array.isArray(data)) return [];
      const out: QuestionItem[] = [];
      for (const row of data) {
        const rec = row as Record<string, unknown>;
        const checked = validateQuestionPayload(rec, 'practice', 'supabase:questions', {
          lenient: true,
        });
        if (!checked.item) continue;
        out.push({
          id: `dbq::${String(rec.id || out.length)}`,
          ...checked.item,
          source_file: 'supabase:questions',
          content_id: null,
          content_title: 'Supabase questions table',
          item_index: null,
          created_at:
            typeof rec.created_at === 'string'
              ? rec.created_at
              : new Date().toISOString(),
          updated_at: typeof rec.updated_at === 'string' ? rec.updated_at : null,
        });
      }
      supabaseQuestionsCache = {fetchedAt: Date.now(), items: out};
      return out;
    } catch {
      return [];
    }
  };

  const deduplicateQuestionItems = (list: QuestionItem[]): QuestionItem[] => {
    const seen = new Set<string>();
    const out: QuestionItem[] = [];
    for (const item of list) {
      const sub = (normalizeBackendSubject(item.subject) || item.subject).toLowerCase();
      const textKey = item.question_text.trim().toLowerCase().replace(/\s+/g, ' ');
      const key = `${item.grade}|${sub}|${item.unit}|${item.category}|${textKey}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    return out;
  };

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
      const contentIdFilter =
        typeof req.query.content_id === 'string' ? req.query.content_id.trim() : 'all';
      const forceRefresh = req.query.refresh === 'true';
      const rawLimit = typeof req.query.limit === 'string' ? Number(req.query.limit) : NaN;
      const rawOffset = typeof req.query.offset === 'string' ? Number(req.query.offset) : 0;
      const hasPagination = Number.isFinite(rawLimit) && rawLimit > 0;
      const limit = hasPagination ? Math.min(2500, Math.max(1, Math.round(rawLimit))) : 0;
      const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.round(rawOffset) : 0;

      const rawPackLimit =
        typeof req.query.packLimit === 'string' ? Number(req.query.packLimit) : NaN;
      const rawPackOffset =
        typeof req.query.packOffset === 'string' ? Number(req.query.packOffset) : 0;
      const hasPackSlice = Number.isFinite(rawPackLimit) && rawPackLimit > 0;
      const packLimit = hasPackSlice ? Math.min(100, Math.max(1, Math.round(rawPackLimit))) : 0;
      const packOffset =
        Number.isFinite(rawPackOffset) && rawPackOffset >= 0 ? Math.round(rawPackOffset) : 0;

      const hfToken = (process.env.HF_TOKEN || '').trim();
      const supabase = getSupabase();
      const repo = await resolveHfRepoName(supabase);

      try {
        const shouldRefreshRows = forceRefresh && packOffset === 0;
        const packRows = await loadQuestionPackRows(supabase, shouldRefreshRows);

        // Demo mode without Supabase: serve sampleStore.questions grouped onto learning_contents packs
        if (!supabase) {
          const packs = packRows.map((p) => {
            const normSub = normalizeBackendSubject(p.subject) || p.subject;
            const matched = sampleStore.questions.filter(
              (q) =>
                q.content_id === p.id ||
                (!q.content_id &&
                  q.grade === p.grade &&
                  (normalizeBackendSubject(q.subject) || q.subject).toLowerCase() ===
                    normSub.toLowerCase() &&
                  (p.content_type === 'entrance_json'
                    ? q.category === 'exam'
                    : q.unit === p.unit_number))
            );
            const practice = matched.filter((q) => q.category !== 'exam').length;
            const exam = matched.filter((q) => q.category === 'exam').length;
            return {
              id: p.id,
              title: p.title,
              grade: p.grade,
              subject: normSub,
              unit_number: p.unit_number,
              part_number: p.part_number,
              stream: p.stream || 'General',
              content_type: p.content_type,
              questions_url: p.questions_url || p.file_url,
              hf_path: extractHfPathFromUrl(p.questions_url || p.file_url, repo),
              total: matched.length || p.parsed_questions?.total || 0,
              practice: matched.length ? practice : p.parsed_questions?.practice || 0,
              exam: matched.length ? exam : p.parsed_questions?.exam || 0,
              is_active: p.is_active,
              onHuggingFace: Boolean(extractHfPathFromUrl(p.questions_url || p.file_url, repo)),
              loadError: null,
            };
          });

          const dedupedAllDemo = deduplicateQuestionItems(sampleStore.questions);
          const rawScopedDemo =
            contentIdFilter !== 'all'
              ? dedupedAllDemo.filter((q) => q.content_id === contentIdFilter)
              : dedupedAllDemo;
          const filteredDemo = filterQuestions(rawScopedDemo, filters);
          const pageItems = hasPagination
            ? filteredDemo.slice(offset, offset + limit)
            : filteredDemo;

          const gradeBreakdown = buildGradeBreakdown(dedupedAllDemo, packs);
          const unitBreakdown = buildUnitBreakdownFromQuestions(dedupedAllDemo, packs);
          const subjectSet = new Set(
            dedupedAllDemo
              .map((q) => normalizeBackendSubject(q.subject) || q.subject)
              .filter(Boolean)
          );
          const overallCounts = {
            total: dedupedAllDemo.length,
            practice: dedupedAllDemo.filter((q) => q.category !== 'exam').length,
            exam: dedupedAllDemo.filter((q) => q.category === 'exam').length,
            packsCount: packs.length,
            subjectsCount: subjectSet.size,
            failedPacksCount: 0,
          };

          res.json({
            configured: true,
            demoMode: true,
            hasWriteToken: Boolean(hfToken),
            repo,
            packs,
            totalPacks: packs.length,
            packOffset: 0,
            processedPacks: packs.length,
            hasMorePacks: false,
            gradeBreakdown,
            unitBreakdown,
            overallCounts,
            filteredTotal: filteredDemo.length,
            items: pageItems,
          });
          return;
        }

        const targetPackRows = hasPackSlice
          ? packRows.slice(packOffset, packOffset + packLimit)
          : packRows;

        // Production mode: fetch requested slice of packs reliably with retry + in-flight deduplication,
        // plus fallback check on Supabase `questions` table on initial batch.
        const [packResults, dbTableQuestions] = await Promise.all([
          mapInBatches(targetPackRows, 10, async (p) => {
            const url = (p.questions_url || p.file_url || '').trim();
            const hfPath = extractHfPathFromUrl(url, repo);
            const normSub = normalizeBackendSubject(p.subject) || p.subject;

            const fetched = await fetchPackQuestionsFromHf(p, repo, hfToken, forceRefresh);

            const practice = fetched.items.filter((q) => q.category !== 'exam').length;
            const exam = fetched.items.filter((q) => q.category === 'exam').length;
            const total = fetched.loadError ? 0 : fetched.items.length;
            const safePractice = fetched.loadError ? 0 : practice;
            const safeExam = fetched.loadError ? 0 : exam;

            const mappedItems: QuestionItem[] = fetched.items.map((it, idx) => ({
              id: encodePackQuestionId(p.id, idx),
              ...it,
              subject: normalizeBackendSubject(it.subject) || normSub,
              content_id: p.id,
              content_title: p.title,
              item_index: idx,
              source_file: hfPath || p.title,
              created_at: p.created_at,
              updated_at: p.updated_at || p.created_at,
            }));

            return {
              pack: {
                id: p.id,
                title: p.title,
                grade: p.grade,
                subject: normSub,
                unit_number: p.unit_number,
                part_number: p.part_number,
                stream: p.stream || 'General',
                content_type: p.content_type,
                questions_url: url,
                hf_path: hfPath,
                total,
                practice: safePractice,
                exam: safeExam,
                is_active: p.is_active,
                onHuggingFace: Boolean(hfPath),
                loadError: fetched.loadError,
                expectedTotal: p.parsed_questions?.total ?? 0,
              },
              items: mappedItems,
            };
          }),
          packOffset === 0 ? loadSupabaseQuestionsTable(supabase) : Promise.resolve([]),
        ]);

        const packs = packResults.map((r) => r.pack);
        const failedPacks = packs.filter((p) => Boolean(p.loadError));
        const allLoadedRaw = [
          ...packResults.flatMap((r) => r.items),
          ...dbTableQuestions,
        ];
        const dedupedAllItems = deduplicateQuestionItems(allLoadedRaw);

        const gradeBreakdown = buildGradeBreakdown(dedupedAllItems, packs);
        const unitBreakdown = buildUnitBreakdownFromQuestions(dedupedAllItems, packs);
        const subjectSet = new Set(
          dedupedAllItems
            .map((q) => normalizeBackendSubject(q.subject) || q.subject)
            .filter(Boolean)
        );
        const overallCounts = {
          total: dedupedAllItems.length,
          practice: dedupedAllItems.filter((q) => q.category !== 'exam').length,
          exam: dedupedAllItems.filter((q) => q.category === 'exam').length,
          packsCount: packRows.length,
          subjectsCount: subjectSet.size,
          failedPacksCount: failedPacks.length,
          expectedTotal: packRows.reduce(
            (acc, p) => acc + (p.parsed_questions?.total || 0),
            0
          ),
        };

        const scopedItems =
          contentIdFilter !== 'all'
            ? dedupedAllItems.filter((q) => q.content_id === contentIdFilter)
            : dedupedAllItems;
        const filtered = filterQuestions(scopedItems, filters);
        const pageItems = hasPagination
          ? filtered.slice(offset, offset + limit)
          : hasPackSlice
            ? filtered
            : filtered.slice(0, 2500);

        res.json({
          configured: true,
          demoMode: false,
          hasWriteToken: Boolean(hfToken),
          repo,
          packs,
          totalPacks: packRows.length,
          packOffset,
          processedPacks: hasPackSlice
            ? Math.min(packRows.length, packOffset + targetPackRows.length)
            : packRows.length,
          hasMorePacks: hasPackSlice
            ? packOffset + targetPackRows.length < packRows.length
            : false,
          gradeBreakdown,
          unitBreakdown,
          overallCounts,
          diagnostics: {
            failedPacksCount: failedPacks.length,
            failedPacks: failedPacks.slice(0, 20).map((p) => ({
              id: p.id,
              title: p.title,
              grade: p.grade,
              subject: p.subject,
              unit_number: p.unit_number,
              error: p.loadError,
            })),
            dbTableCount: dbTableQuestions.length,
          },
          filteredTotal: filtered.length,
          items: pageItems,
        });
      } catch (err) {
        const msg = formatServerError(
          err,
          'Failed to load questions from learning_contents.'
        );
        res.status(502).json({error: msg});
      }
    }
  );

  app.post(
    '/api/questions',
    requireAdminAuth,
    requireModuleAccess('questions'),
    async (req: Request, res: Response) => {
      const rawBody = (req.body || {}) as Record<string, unknown>;
      const checked = validateQuestionPayload(rawBody);
      if (!checked.item) {
        res.status(400).json({error: checked.error || 'Invalid question payload.'});
        return;
      }

      const requestedContentId =
        typeof rawBody.content_id === 'string' && rawBody.content_id.trim()
          ? rawBody.content_id.trim()
          : null;

      const supabase = getSupabase();
      const hfToken = (process.env.HF_TOKEN || '').trim();
      const repo = await resolveHfRepoName(supabase);
      const nowIso = new Date().toISOString();
      const contentType: 'question_json' | 'entrance_json' =
        checked.item.category === 'exam' ? 'entrance_json' : 'question_json';

      if (!supabase) {
        const item: QuestionItem = {
          id: `q-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          ...checked.item,
          content_id: requestedContentId,
          created_at: nowIso,
          updated_at: nowIso,
        };
        sampleStore.questions.unshift(item);
        res.status(201).json({ok: true, demoMode: true, item});
        return;
      }

      if (!hfToken) {
        res.status(400).json({
          error:
            'Write-enabled HF_TOKEN is required to save questions into learning_contents Hugging Face JSON packs. Add HF_TOKEN in Vercel environment variables.',
        });
        return;
      }

      try {
        const packs = await loadQuestionPackRows(supabase);
        let pack = requestedContentId
          ? packs.find((p) => p.id === requestedContentId)
          : packs.find(
              (p) =>
                p.grade === checked.item!.grade &&
                p.subject.toLowerCase() === checked.item!.subject.toLowerCase() &&
                p.unit_number === checked.item!.unit &&
                p.content_type === contentType
            );

        const hfPath =
          (pack && extractHfPathFromUrl(pack.questions_url || pack.file_url, repo)) ||
          buildDefaultPackPath(
            checked.item.grade,
            checked.item.subject,
            checked.item.unit,
            contentType
          );

        const existingItems = pack
          ? (await fetchPackQuestionsFromHf(pack, repo, hfToken, true)).items
          : [];
        const updatedItems = [...existingItems, checked.item];

        const commitRes = await commitQuestionPackToHf(
          repo,
          hfPath,
          updatedItems,
          hfToken,
          `Add question to ${hfPath} (${updatedItems.length} total)`
        );
        if (!commitRes.ok || !commitRes.fileUrl) {
          res.status(502).json({error: commitRes.error || 'Failed to update Hugging Face JSON.'});
          return;
        }

        const savedPack = await upsertQuestionPackRecord(supabase, {
          contentId: pack?.id || null,
          title:
            pack?.title ||
            `Grade ${checked.item.grade} ${checked.item.subject} Unit ${checked.item.unit} ${
              contentType === 'entrance_json' ? 'Entrance Exam' : 'Questions'
            }`,
          grade: checked.item.grade,
          subject: checked.item.subject,
          unit_number: checked.item.unit,
          stream: checked.item.stream || 'General',
          content_type: pack
            ? (pack.content_type as 'question_json' | 'entrance_json')
            : contentType,
          fileUrl: commitRes.fileUrl,
          total: commitRes.total,
          practice: commitRes.practice,
          exam: commitRes.exam,
        });

        const newIdx = updatedItems.length - 1;
        res.status(201).json({
          ok: true,
          pack: savedPack,
          item: {
            id: encodePackQuestionId(savedPack.id, newIdx),
            ...checked.item,
            content_id: savedPack.id,
            content_title: savedPack.title,
            item_index: newIdx,
            source_file: hfPath,
            created_at: savedPack.created_at,
            updated_at: nowIso,
          },
        });
      } catch (err) {
        res.status(502).json({
          error: formatServerError(err, 'Failed to save question to learning_contents pack.'),
        });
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
      if (rawItems.length > 2500) {
        res.status(400).json({error: 'Maximum 2,500 questions per bulk upload batch.'});
        return;
      }

      const targetContentId =
        typeof req.body?.content_id === 'string' && req.body.content_id.trim()
          ? req.body.content_id.trim()
          : null;

      const validItems: QuestionPayload[] = [];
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
        const rec = raw as Record<string, unknown>;
        const itemSource =
          typeof rec.source_file === 'string' && rec.source_file.trim()
            ? rec.source_file.trim()
            : sourceLabel;
        const checked = validateQuestionPayload(
          rec,
          'practice',
          itemSource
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
      const hfToken = (process.env.HF_TOKEN || '').trim();
      const repo = await resolveHfRepoName(supabase);

      if (!supabase) {
        const created = validItems.map((it, idx) => ({
          id: `q-bulk-${Date.now()}-${idx}`,
          ...it,
          content_id: targetContentId,
          created_at: nowIso,
          updated_at: nowIso,
        }));
        sampleStore.questions = [...created, ...sampleStore.questions];
        res.status(201).json({
          ok: true,
          storage: 'demo',
          inserted: created.length,
          skipped: errors.length,
          packsUpdated: 1,
          errors: errors.slice(0, 25),
        });
        return;
      }

      if (!hfToken) {
        res.status(400).json({
          error:
            'Write-enabled HF_TOKEN is required to import bulk questions into learning_contents Hugging Face JSON packs.',
        });
        return;
      }

      try {
        const existingPacks = await loadQuestionPackRows(supabase);
        const packById = new Map<string, LearningContent>();
        const packByKey = new Map<string, LearningContent>();
        for (const p of existingPacks) {
          packById.set(p.id, p);
          const key = `${p.grade}|${p.subject.toLowerCase()}|${p.unit_number}|${p.content_type}`;
          if (!packByKey.has(key)) packByKey.set(key, p);
        }

        // Group incoming questions by explicit target content_id or (grade, subject, unit, type)
        const groups = new Map<
          string,
          {
            pack?: LearningContent;
            grade: number;
            subject: string;
            unit: number;
            stream: string;
            contentType: 'question_json' | 'entrance_json';
            items: QuestionPayload[];
          }
        >();

        for (const it of validItems) {
          const contentType: 'question_json' | 'entrance_json' =
            it.category === 'exam' ? 'entrance_json' : 'question_json';

          if (targetContentId) {
            const pack = packById.get(targetContentId);
            const gKey = `pack:${targetContentId}`;
            const cur = groups.get(gKey) || {
              pack,
              grade: pack?.grade ?? it.grade,
              subject: pack?.subject ?? it.subject,
              unit: pack?.unit_number ?? it.unit,
              stream: pack?.stream || it.stream || 'General',
              contentType: pack
                ? (pack.content_type as 'question_json' | 'entrance_json')
                : contentType,
              items: [],
            };
            cur.items.push(it);
            groups.set(gKey, cur);
          } else {
            const gKey = `${it.grade}|${it.subject.toLowerCase()}|${it.unit}|${contentType}`;
            const matchedPack = packByKey.get(gKey);
            const cur = groups.get(gKey) || {
              pack: matchedPack,
              grade: it.grade,
              subject: it.subject,
              unit: it.unit,
              stream: it.stream || 'General',
              contentType,
              items: [],
            };
            cur.items.push(it);
            groups.set(gKey, cur);
          }
        }

        const groupList = Array.from(groups.values());

        // Step 1: Fetch all existing target packs in parallel (reusing warm HF cache)
        const preparedPacks = await mapInBatches(groupList, 10, async (group) => {
          const hfPath =
            (group.pack &&
              extractHfPathFromUrl(group.pack.questions_url || group.pack.file_url, repo)) ||
            buildDefaultPackPath(group.grade, group.subject, group.unit, group.contentType);
          const existingItems = group.pack
            ? (await fetchPackQuestionsFromHf(group.pack, repo, hfToken, false)).items
            : [];
          const merged = [...existingItems, ...group.items];
          return {group, hfPath, merged};
        });

        // Deduplicate if two groups somehow mapped to the exact same hfPath
        const byPath = new Map<
          string,
          {group: (typeof groupList)[number]; hfPath: string; merged: QuestionPayload[]}
        >();
        for (const p of preparedPacks) {
          const prev = byPath.get(p.hfPath);
          if (prev) {
            prev.merged = [...prev.merged, ...p.group.items];
          } else {
            byPath.set(p.hfPath, p);
          }
        }
        const uniquePacks = Array.from(byPath.values());

        // Step 2: Commit ALL packs to Hugging Face in ONE atomic multi-file commit
        const commitRes = await commitMultipleQuestionPacksToHf(
          repo,
          uniquePacks.map((p) => ({cleanPath: p.hfPath, items: p.merged})),
          hfToken,
          `Bulk import ${validItems.length} questions across ${uniquePacks.length} pack(s)`
        );
        if (!commitRes.ok) {
          throw new Error(commitRes.error || 'Failed to commit question packs to Hugging Face.');
        }

        // Step 3: Sync ALL pack metadata rows in Supabase in parallel + single bulk insert
        const upsertInputs: PackUpsertInput[] = [];
        for (const p of uniquePacks) {
          const fileResult = commitRes.results.get(p.hfPath);
          if (!fileResult) continue;
          upsertInputs.push({
            contentId: p.group.pack?.id || null,
            title:
              p.group.pack?.title ||
              `Grade ${p.group.grade} ${p.group.subject} Unit ${p.group.unit} ${
                p.group.contentType === 'entrance_json' ? 'Entrance Exam' : 'Questions'
              }`,
            grade: p.group.grade,
            subject: p.group.subject,
            unit_number: p.group.unit,
            stream: p.group.stream,
            content_type: p.group.contentType,
            fileUrl: fileResult.fileUrl,
            total: fileResult.total,
            practice: fileResult.practice,
            exam: fileResult.exam,
          });
        }
        await upsertQuestionPackRecordsBulk(supabase, upsertInputs, existingPacks);

        res.status(201).json({
          ok: true,
          storage: 'learning_contents',
          inserted: validItems.length,
          skipped: errors.length,
          packsUpdated: uniquePacks.length,
          errors: errors.slice(0, 25),
        });
      } catch (err) {
        res.status(502).json({
          error: formatServerError(err, 'Failed to bulk import questions to learning_contents.'),
        });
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

      const rawBody = (req.body || {}) as Record<string, unknown>;
      const checked = validateQuestionPayload(rawBody);
      if (!checked.item) {
        res.status(400).json({error: checked.error || 'Invalid question fields.'});
        return;
      }

      const nowIso = new Date().toISOString();
      const supabase = getSupabase();
      const hfToken = (process.env.HF_TOKEN || '').trim();
      const repo = await resolveHfRepoName(supabase);

      if (!supabase) {
        const idx = sampleStore.questions.findIndex((q) => q.id === id);
        if (idx === -1) {
          res.status(404).json({error: 'Question not found.'});
          return;
        }
        const updated: QuestionItem = {
          ...sampleStore.questions[idx],
          ...checked.item,
          updated_at: nowIso,
        };
        sampleStore.questions[idx] = updated;
        res.json({ok: true, demoMode: true, item: updated});
        return;
      }

      if (id.startsWith('dbq::')) {
        const rowId = id.slice(5);
        try {
          const {data, error} = await supabase
            .from('questions')
            .update({
              grade: checked.item.grade,
              subject: checked.item.subject,
              unit_number: checked.item.unit,
              stream: checked.item.stream,
              question_category: checked.item.category,
              exam_year: checked.item.exam_year,
              difficulty: checked.item.difficulty,
              question_text: checked.item.question_text,
              options: checked.item.options,
              correct_answer: checked.item.correct_answer,
              explanation: checked.item.explanation,
              updated_at: nowIso,
            })
            .eq('id', rowId)
            .select()
            .maybeSingle();
          if (error) throw new Error(error.message);
          invalidateQuestionDataCaches();
          res.json({
            ok: true,
            item: {
              id,
              ...checked.item,
              source_file: 'supabase:questions',
              content_id: null,
              content_title: 'Supabase questions table',
              item_index: null,
              created_at:
                typeof (data as Record<string, unknown> | null)?.created_at === 'string'
                  ? String((data as Record<string, unknown>).created_at)
                  : nowIso,
              updated_at: nowIso,
            },
          });
        } catch (err) {
          res.status(502).json({
            error: formatServerError(err, 'Failed to update Supabase question row.'),
          });
        }
        return;
      }

      const decoded = decodePackQuestionId(id);
      if (!decoded) {
        res.status(400).json({
          error: 'Question ID must reference a learning_contents JSON pack.',
        });
        return;
      }
      if (!hfToken) {
        res.status(400).json({
          error:
            'Write-enabled HF_TOKEN is required to edit questions inside Hugging Face JSON packs.',
        });
        return;
      }

      try {
        const packs = await loadQuestionPackRows(supabase);
        const pack = packs.find((p) => p.id === decoded.contentId);
        if (!pack) {
          res.status(404).json({error: 'Linked learning_contents pack not found.'});
          return;
        }
        const hfPath = extractHfPathFromUrl(pack.questions_url || pack.file_url, repo);
        if (!hfPath) {
          res.status(400).json({error: 'This pack URL is not hosted on Hugging Face.'});
          return;
        }
        const fetched = await fetchPackQuestionsFromHf(pack, repo, hfToken, true);
        if (decoded.itemIndex < 0 || decoded.itemIndex >= fetched.items.length) {
          res.status(404).json({error: 'Question index no longer exists in this JSON pack.'});
          return;
        }
        const updatedList = [...fetched.items];
        updatedList[decoded.itemIndex] = {...checked.item, source_file: hfPath};

        const commitRes = await commitQuestionPackToHf(
          repo,
          hfPath,
          updatedList,
          hfToken,
          `Edit question #${decoded.itemIndex + 1} in ${hfPath}`
        );
        if (!commitRes.ok || !commitRes.fileUrl) {
          res.status(502).json({error: commitRes.error || 'Failed to update Hugging Face JSON.'});
          return;
        }

        const savedPack = await upsertQuestionPackRecord(supabase, {
          contentId: pack.id,
          title: pack.title,
          grade: pack.grade,
          subject: pack.subject,
          unit_number: pack.unit_number,
          stream: pack.stream || 'General',
          content_type: pack.content_type as 'question_json' | 'entrance_json',
          fileUrl: commitRes.fileUrl,
          total: commitRes.total,
          practice: commitRes.practice,
          exam: commitRes.exam,
        });

        res.json({
          ok: true,
          pack: savedPack,
          item: {
            id,
            ...updatedList[decoded.itemIndex],
            content_id: savedPack.id,
            content_title: savedPack.title,
            item_index: decoded.itemIndex,
            created_at: savedPack.created_at,
            updated_at: nowIso,
          },
        });
      } catch (err) {
        res.status(502).json({
          error: formatServerError(err, 'Failed to edit question in learning_contents pack.'),
        });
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
      const hfToken = (process.env.HF_TOKEN || '').trim();
      const repo = await resolveHfRepoName(supabase);

      if (!supabase) {
        sampleStore.questions = sampleStore.questions.filter((q) => q.id !== id);
        res.json({ok: true, demoMode: true});
        return;
      }

      if (id.startsWith('dbq::')) {
        const rowId = id.slice(5);
        try {
          const {error} = await supabase.from('questions').delete().eq('id', rowId);
          if (error) throw new Error(error.message);
          invalidateQuestionDataCaches();
          res.json({ok: true});
        } catch (err) {
          res.status(502).json({
            error: formatServerError(err, 'Failed to delete Supabase question row.'),
          });
        }
        return;
      }

      const decoded = decodePackQuestionId(id);
      if (!decoded) {
        res.status(400).json({
          error: 'Question ID must reference a learning_contents JSON pack.',
        });
        return;
      }
      if (!hfToken) {
        res.status(400).json({
          error:
            'Write-enabled HF_TOKEN is required to delete questions inside Hugging Face JSON packs.',
        });
        return;
      }

      try {
        const packs = await loadQuestionPackRows(supabase);
        const pack = packs.find((p) => p.id === decoded.contentId);
        if (!pack) {
          res.status(404).json({error: 'Linked learning_contents pack not found.'});
          return;
        }
        const hfPath = extractHfPathFromUrl(pack.questions_url || pack.file_url, repo);
        if (!hfPath) {
          res.status(400).json({error: 'This pack URL is not hosted on Hugging Face.'});
          return;
        }
        const fetched = await fetchPackQuestionsFromHf(pack, repo, hfToken, true);
        if (decoded.itemIndex < 0 || decoded.itemIndex >= fetched.items.length) {
          res.status(404).json({error: 'Question index no longer exists in this JSON pack.'});
          return;
        }
        const updatedList = fetched.items.filter((_, idx) => idx !== decoded.itemIndex);

        const commitRes = await commitQuestionPackToHf(
          repo,
          hfPath,
          updatedList,
          hfToken,
          `Delete question #${decoded.itemIndex + 1} from ${hfPath}`
        );
        if (!commitRes.ok || !commitRes.fileUrl) {
          res.status(502).json({error: commitRes.error || 'Failed to update Hugging Face JSON.'});
          return;
        }

        await upsertQuestionPackRecord(supabase, {
          contentId: pack.id,
          title: pack.title,
          grade: pack.grade,
          subject: pack.subject,
          unit_number: pack.unit_number,
          stream: pack.stream || 'General',
          content_type: pack.content_type as 'question_json' | 'entrance_json',
          fileUrl: commitRes.fileUrl,
          total: commitRes.total,
          practice: commitRes.practice,
          exam: commitRes.exam,
        });

        res.json({ok: true, remaining: updatedList.length});
      } catch (err) {
        res.status(502).json({
          error: formatServerError(err, 'Failed to delete question from learning_contents pack.'),
        });
      }
    }
  );

  app.post(
    '/api/questions/bulk-delete',
    requireAdminAuth,
    requireModuleAccess('questions'),
    async (req: Request, res: Response) => {
      const rawIds = Array.isArray(req.body?.ids)
        ? req.body.ids.map((x: unknown) => String(x || '').trim()).filter(Boolean)
        : [];
      if (rawIds.length === 0) {
        res.status(400).json({error: 'Select at least one question ID to delete.'});
        return;
      }
      if (rawIds.length > 5000) {
        res.status(400).json({error: 'Maximum 5,000 questions per bulk delete request.'});
        return;
      }

      const supabase = getSupabase();
      const hfToken = (process.env.HF_TOKEN || '').trim();
      const repo = await resolveHfRepoName(supabase);

      if (!supabase) {
        const idSet = new Set(rawIds);
        const before = sampleStore.questions.length;
        sampleStore.questions = sampleStore.questions.filter((q) => !idSet.has(q.id));
        res.json({
          ok: true,
          demoMode: true,
          deleted: before - sampleStore.questions.length,
          packsUpdated: 1,
        });
        return;
      }

      const dbIds: string[] = [];
      const packIndicesMap = new Map<string, Set<number>>();
      for (const id of rawIds) {
        if (id.startsWith('dbq::')) {
          dbIds.push(id.slice(5));
          continue;
        }
        const decoded = decodePackQuestionId(id);
        if (decoded) {
          const set = packIndicesMap.get(decoded.contentId) || new Set<number>();
          set.add(decoded.itemIndex);
          packIndicesMap.set(decoded.contentId, set);
        }
      }

      if (packIndicesMap.size > 0 && !hfToken) {
        res.status(400).json({
          error:
            'Write-enabled HF_TOKEN is required to delete questions inside Hugging Face JSON packs.',
        });
        return;
      }

      try {
        let deleted = 0;
        let packsUpdated = 0;

        if (dbIds.length > 0) {
          const {error} = await supabase.from('questions').delete().in('id', dbIds);
          if (!error) {
            deleted += dbIds.length;
            invalidateQuestionDataCaches();
          }
        }

        if (packIndicesMap.size > 0) {
          const packs = await loadQuestionPackRows(supabase);
          const packById = new Map<string, LearningContent>();
          for (const p of packs) packById.set(p.id, p);

          const targets = Array.from(packIndicesMap.entries())
            .map(([contentId, idxSet]) => {
              const pack = packById.get(contentId);
              if (!pack) return null;
              const hfPath = extractHfPathFromUrl(pack.questions_url || pack.file_url, repo);
              if (!hfPath) return null;
              return {pack, hfPath, idxSet};
            })
            .filter((x): x is {pack: LearningContent; hfPath: string; idxSet: Set<number>} => Boolean(x));

          const fetchedResults = await mapInBatches(targets, 10, async (t) => {
            const fetched = await fetchPackQuestionsFromHf(t.pack, repo, hfToken, false);
            const updatedList = fetched.items.filter((_, idx) => !t.idxSet.has(idx));
            const removedCount = fetched.items.length - updatedList.length;
            return {...t, updatedList, removedCount};
          });

          const changed = fetchedResults.filter((r) => r.removedCount > 0);
          if (changed.length > 0) {
            const totalRemoved = changed.reduce((acc, r) => acc + r.removedCount, 0);
            const commitRes = await commitMultipleQuestionPacksToHf(
              repo,
              changed.map((r) => ({cleanPath: r.hfPath, items: r.updatedList})),
              hfToken,
              `Bulk delete ${totalRemoved} questions across ${changed.length} pack(s)`
            );
            if (!commitRes.ok) {
              throw new Error(commitRes.error || 'Failed to update Hugging Face packs.');
            }

            const upsertInputs: PackUpsertInput[] = [];
            for (const r of changed) {
              const fileResult = commitRes.results.get(r.hfPath);
              if (!fileResult) continue;
              upsertInputs.push({
                contentId: r.pack.id,
                title: r.pack.title,
                grade: r.pack.grade,
                subject: r.pack.subject,
                unit_number: r.pack.unit_number,
                stream: r.pack.stream || 'General',
                content_type: r.pack.content_type as 'question_json' | 'entrance_json',
                fileUrl: fileResult.fileUrl,
                total: fileResult.total,
                practice: fileResult.practice,
                exam: fileResult.exam,
              });
            }
            await upsertQuestionPackRecordsBulk(supabase, upsertInputs, packs);
            deleted += totalRemoved;
            packsUpdated += changed.length;
          }
        }

        res.json({ok: true, deleted, packsUpdated});
      } catch (err) {
        res.status(502).json({
          error: formatServerError(err, 'Failed to bulk delete questions.'),
        });
      }
    }
  );

  app.post(
    '/api/questions/bulk-edit',
    requireAdminAuth,
    requireModuleAccess('questions'),
    async (req: Request, res: Response) => {
      const rawIds = Array.isArray(req.body?.ids)
        ? req.body.ids.map((x: unknown) => String(x || '').trim()).filter(Boolean)
        : [];
      const rawUpdates = (req.body?.updates || {}) as Record<string, unknown>;
      if (rawIds.length === 0) {
        res.status(400).json({error: 'Select at least one question ID to update.'});
        return;
      }
      if (rawIds.length > 5000) {
        res.status(400).json({error: 'Maximum 5,000 questions per bulk edit request.'});
        return;
      }

      const patchFields: Partial<QuestionPayload> = {};
      if (rawUpdates.grade !== undefined && [9, 10, 11, 12].includes(Number(rawUpdates.grade))) {
        patchFields.grade = Number(rawUpdates.grade);
      }
      if (typeof rawUpdates.subject === 'string' && rawUpdates.subject.trim()) {
        patchFields.subject = normalizeBackendSubject(rawUpdates.subject);
      }
      if (
        rawUpdates.unit !== undefined &&
        Number.isFinite(Number(rawUpdates.unit)) &&
        Number(rawUpdates.unit) >= 1
      ) {
        patchFields.unit = Math.round(Number(rawUpdates.unit));
      }
      if (
        rawUpdates.category === 'practice' ||
        rawUpdates.category === 'exam' ||
        rawUpdates.category === 'quiz'
      ) {
        patchFields.category = rawUpdates.category;
      }
      if (typeof rawUpdates.stream === 'string' && rawUpdates.stream.trim()) {
        const s = rawUpdates.stream.trim().toLowerCase();
        patchFields.stream = s.startsWith('nat')
          ? 'Natural'
          : s.startsWith('soc')
            ? 'Social'
            : 'General';
      }
      if (
        rawUpdates.difficulty === 'easy' ||
        rawUpdates.difficulty === 'medium' ||
        rawUpdates.difficulty === 'hard'
      ) {
        patchFields.difficulty = rawUpdates.difficulty;
      }

      if (Object.keys(patchFields).length === 0) {
        res.status(400).json({error: 'Choose at least one field to update.'});
        return;
      }

      const nowIso = new Date().toISOString();
      const supabase = getSupabase();
      const hfToken = (process.env.HF_TOKEN || '').trim();
      const repo = await resolveHfRepoName(supabase);

      if (!supabase) {
        const idSet = new Set(rawIds);
        let updated = 0;
        sampleStore.questions = sampleStore.questions.map((q) => {
          if (!idSet.has(q.id)) return q;
          updated += 1;
          return {...q, ...patchFields, updated_at: nowIso};
        });
        res.json({ok: true, demoMode: true, updated, packsUpdated: 1});
        return;
      }

      const dbIds: string[] = [];
      const packIndicesMap = new Map<string, Set<number>>();
      for (const id of rawIds) {
        if (id.startsWith('dbq::')) {
          dbIds.push(id.slice(5));
          continue;
        }
        const decoded = decodePackQuestionId(id);
        if (decoded) {
          const set = packIndicesMap.get(decoded.contentId) || new Set<number>();
          set.add(decoded.itemIndex);
          packIndicesMap.set(decoded.contentId, set);
        }
      }

      if (packIndicesMap.size > 0 && !hfToken) {
        res.status(400).json({
          error:
            'Write-enabled HF_TOKEN is required to edit questions inside Hugging Face JSON packs.',
        });
        return;
      }

      try {
        let updated = 0;
        let packsUpdated = 0;

        if (dbIds.length > 0) {
          const dbPatch: Record<string, unknown> = {updated_at: nowIso};
          if (patchFields.grade !== undefined) dbPatch.grade = patchFields.grade;
          if (patchFields.subject !== undefined) dbPatch.subject = patchFields.subject;
          if (patchFields.unit !== undefined) dbPatch.unit_number = patchFields.unit;
          if (patchFields.category !== undefined)
            dbPatch.question_category = patchFields.category;
          if (patchFields.stream !== undefined) dbPatch.stream = patchFields.stream;
          if (patchFields.difficulty !== undefined) dbPatch.difficulty = patchFields.difficulty;
          const {error} = await supabase.from('questions').update(dbPatch).in('id', dbIds);
          if (!error) {
            updated += dbIds.length;
            invalidateQuestionDataCaches();
          }
        }

        if (packIndicesMap.size > 0) {
          const packs = await loadQuestionPackRows(supabase);
          const packById = new Map<string, LearningContent>();
          for (const p of packs) packById.set(p.id, p);

          const targets = Array.from(packIndicesMap.entries())
            .map(([contentId, idxSet]) => {
              const pack = packById.get(contentId);
              if (!pack) return null;
              const hfPath = extractHfPathFromUrl(pack.questions_url || pack.file_url, repo);
              if (!hfPath) return null;
              return {pack, hfPath, idxSet};
            })
            .filter((x): x is {pack: LearningContent; hfPath: string; idxSet: Set<number>} => Boolean(x));

          const fetchedResults = await mapInBatches(targets, 10, async (t) => {
            const fetched = await fetchPackQuestionsFromHf(t.pack, repo, hfToken, false);
            let packChanged = 0;
            const updatedList = fetched.items.map((item, idx) => {
              if (!t.idxSet.has(idx)) return item;
              packChanged += 1;
              return {...item, ...patchFields, source_file: t.hfPath};
            });
            return {...t, updatedList, packChanged};
          });

          const changed = fetchedResults.filter((r) => r.packChanged > 0);
          if (changed.length > 0) {
            const totalChanged = changed.reduce((acc, r) => acc + r.packChanged, 0);
            const commitRes = await commitMultipleQuestionPacksToHf(
              repo,
              changed.map((r) => ({cleanPath: r.hfPath, items: r.updatedList})),
              hfToken,
              `Bulk edit ${totalChanged} questions across ${changed.length} pack(s)`
            );
            if (!commitRes.ok) {
              throw new Error(commitRes.error || 'Failed to update Hugging Face packs.');
            }

            const upsertInputs: PackUpsertInput[] = [];
            for (const r of changed) {
              const fileResult = commitRes.results.get(r.hfPath);
              if (!fileResult) continue;
              upsertInputs.push({
                contentId: r.pack.id,
                title: r.pack.title,
                grade: r.pack.grade,
                subject: r.pack.subject,
                unit_number: r.pack.unit_number,
                stream: r.pack.stream || 'General',
                content_type: r.pack.content_type as 'question_json' | 'entrance_json',
                fileUrl: fileResult.fileUrl,
                total: fileResult.total,
                practice: fileResult.practice,
                exam: fileResult.exam,
              });
            }
            await upsertQuestionPackRecordsBulk(supabase, upsertInputs, packs);
            updated += totalChanged;
            packsUpdated += changed.length;
          }
        }

        res.json({ok: true, updated, packsUpdated});
      } catch (err) {
        res.status(502).json({
          error: formatServerError(err, 'Failed to bulk edit questions.'),
        });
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

  const inferMetaFromPath = (path: string) => {
    const gMatch = path.match(/g(9|10|11|12)|grade[-_\s]*(9|10|11|12)/i);
    const grade = gMatch ? Number(gMatch[1] || gMatch[2]) : null;
    const uMatch = path.match(/(?:^|[/_\-\s])u(?:nit)?[-_\s]*(\d{1,2})(?:$|[/_\-\s.])/i);
    const unit_number = uMatch ? Number(uMatch[1]) : null;
    const pMatch = path.match(/(?:^|[/_\-\s])p(?:art)?[-_\s]*(\d{1,2})(?:$|[/_\-\s.])/i);
    const part_number = pMatch ? Number(pMatch[1]) : null;

    const lower = path.toLowerCase();
    const subjects: Array<[string | RegExp, string]> = [
      ['math', 'Mathematics'],
      ['phys', 'Physics'],
      ['chem', 'Chemistry'],
      ['bio', 'Biology'],
      ['eng', 'English'],
      ['econ', 'Economics'],
      ['hist', 'History'],
      ['geo', 'Geography'],
      ['civic', 'Civics'],
      ['cit', 'Civics'],
      ['amh', 'Amharic'],
      ['information technology', 'ICT'],
      ['information_tech', 'ICT'],
      ['information-tech', 'ICT'],
      ['info_tech', 'ICT'],
      ['info-tech', 'ICT'],
      ['ict', 'ICT'],
      [/(?:^|[/_\-\s])it(?:$|[/_\-\s.])/i, 'ICT'],
      ['agri', 'Agriculture'],
      ['aptitude', 'Aptitude / SAT'],
      [/(?:^|[/_\-\s])sat(?:$|[/_\-\s.])/i, 'Aptitude / SAT'],
    ];
    let subject: string | null = null;
    for (const [needle, label] of subjects) {
      if (typeof needle === 'string' ? lower.includes(needle) : needle.test(lower)) {
        subject = label;
        break;
      }
    }
    let fileKind: HuggingFaceFileStat['fileKind'] = 'other';
    if (lower.endsWith('.json')) {
      fileKind = lower.includes('entrance') || lower.includes('exam')
        ? 'entrance_json'
        : 'question_json';
    } else if (lower.endsWith('.pdf')) {
      fileKind = 'short_note';
    } else if (/\.(mp4|webm|mov|m4v|mkv)$/i.test(lower)) {
      fileKind = 'video';
    }
    return {grade, subject, unit_number, part_number, fileKind};
  };

  const extractQuestionsPayload = (
    raw: unknown,
    sourceFile: string,
    defaultCategoryOverride?: 'practice' | 'exam' | 'quiz',
    fallbackMeta?: {
      grade?: number | null;
      subject?: string | null;
      unit?: number | null;
    }
  ): {
    items: Array<Omit<QuestionItem, 'id' | 'created_at' | 'updated_at'>>;
    total: number;
    practice: number;
    exam: number;
  } => {
    const meta = inferMetaFromPath(sourceFile);
    const items: Array<Omit<QuestionItem, 'id' | 'created_at' | 'updated_at'>> = [];
    const seenIds = new Set<string>();
    const seenTexts = new Set<string>();
    const effectiveDefaultCategory =
      defaultCategoryOverride ||
      (meta.fileKind === 'entrance_json' ? 'exam' : 'practice');

    const pushList = (
      arr: unknown,
      fallbackCategory: 'practice' | 'exam' | 'quiz',
      unitOverride?: number | null
    ) => {
      if (!Array.isArray(arr)) return;
      for (const entry of arr) {
        if (!entry || typeof entry !== 'object') continue;
        const rec = entry as Record<string, unknown>;
        const hydrated: Record<string, unknown> = {
          ...rec,
          grade: rec.grade ?? meta.grade ?? fallbackMeta?.grade ?? 12,
          subject: rec.subject ?? meta.subject ?? fallbackMeta?.subject ?? '',
          unit:
            rec.unit ??
            rec.unit_number ??
            rec.chapter ??
            unitOverride ??
            meta.unit_number ??
            fallbackMeta?.unit ??
            1,
        };
        const result = validateQuestionPayload(hydrated, fallbackCategory, sourceFile, {
          lenient: true,
        });
        if (!result.item) continue;

        const rawId =
          typeof rec.id === 'string' || typeof rec.id === 'number'
            ? String(rec.id).trim()
            : '';
        if (rawId) {
          const scopedId = `${result.item.category}|${result.item.unit}|${rawId}`;
          if (seenIds.has(scopedId)) continue;
          seenIds.add(scopedId);
        }
        const textKey = result.item.question_text
          .trim()
          .toLowerCase()
          .replace(/\s+/g, ' ');
        const scopedText = `${result.item.grade}|${result.item.unit}|${result.item.category}|${textKey}`;
        if (seenTexts.has(scopedText)) continue;
        seenTexts.add(scopedText);

        items.push(result.item);
      }
    };

    if (Array.isArray(raw)) {
      pushList(raw, effectiveDefaultCategory);
    } else if (raw && typeof raw === 'object') {
      const obj = raw as Record<string, unknown>;
      let matched = false;
      for (const key of ['questions', 'items', 'mcqs', 'results', 'records'] as const) {
        if (Array.isArray(obj[key])) {
          pushList(obj[key], effectiveDefaultCategory);
          matched = true;
        }
      }
      if (Array.isArray(obj.data)) {
        pushList(obj.data, effectiveDefaultCategory);
        matched = true;
      } else if (obj.data && typeof obj.data === 'object') {
        const nested = obj.data as Record<string, unknown>;
        if (Array.isArray(nested.questions)) {
          pushList(nested.questions, effectiveDefaultCategory);
          matched = true;
        }
        if (Array.isArray(nested.items)) {
          pushList(nested.items, effectiveDefaultCategory);
          matched = true;
        }
      }
      if (Array.isArray(obj.units)) {
        for (const uEntry of obj.units) {
          if (!uEntry || typeof uEntry !== 'object') continue;
          const uObj = uEntry as Record<string, unknown>;
          const uNum = Number(uObj.unit ?? uObj.unit_number ?? 1);
          const safeU = Number.isFinite(uNum) && uNum >= 1 ? Math.round(uNum) : null;
          if (Array.isArray(uObj.questions)) {
            pushList(uObj.questions, effectiveDefaultCategory, safeU);
            matched = true;
          }
          if (Array.isArray(uObj.practice)) {
            pushList(uObj.practice, 'practice', safeU);
            matched = true;
          }
          if (Array.isArray(uObj.exam)) {
            pushList(uObj.exam, 'exam', safeU);
            matched = true;
          }
        }
      }
      if (Array.isArray(obj.practice)) {
        pushList(
          obj.practice,
          defaultCategoryOverride === 'exam' ? 'exam' : 'practice'
        );
        matched = true;
      }
      if (Array.isArray(obj.quiz)) {
        pushList(obj.quiz, 'quiz');
        matched = true;
      }
      if (Array.isArray(obj.exam)) {
        pushList(obj.exam, 'exam');
        matched = true;
      }
      if (Array.isArray(obj.entrance)) {
        pushList(obj.entrance, 'exam');
        matched = true;
      }
      if (!matched) {
        const single = validateQuestionPayload(
          obj,
          effectiveDefaultCategory,
          sourceFile,
          {lenient: true}
        );
        if (single.item) items.push(single.item);
      }
    }

    let practice = 0;
    let exam = 0;
    for (const it of items) {
      if (it.category === 'exam') exam += 1;
      else practice += 1;
    }
    return {items, total: items.length, practice, exam};
  };

  app.get(
    '/api/huggingface/overview',
    requireAdminAuth,
    requireModuleAccess('questions'),
    async (req: Request, res: Response) => {
      const hfToken = (process.env.HF_TOKEN || '').trim();
      const forceRefresh = req.query.refresh === 'true';

      if (
        !forceRefresh &&
        hfOverviewCache &&
        Date.now() - hfOverviewCache.fetchedAt < HF_OVERVIEW_CACHE_TTL_MS
      ) {
        res.json(hfOverviewCache.data);
        return;
      }

      if (!forceRefresh && inFlightHfOverview) {
        try {
          const shared = await inFlightHfOverview;
          res.json(shared);
          return;
        } catch {
          // Fall through to rebuild
        }
      }

      const supabase = getSupabase();
      const buildOverview = async (): Promise<HuggingFaceOverview> => {
      const repo = await resolveHfRepoName(supabase);

      const authHeaders: Record<string, string> = {};
      if (hfToken) authHeaders.Authorization = `Bearer ${hfToken}`;

      // 1. Load all learning_contents rows from DB so we can cross-match linked vs unlinked HF files
      const rawDbContents = supabase
        ? (await supabase.from('learning_contents').select('*').limit(2000)).data || []
        : sampleStore.contents;
      const dbContents = rawDbContents.map((r) =>
        normalizeContentRow(r as unknown as Record<string, unknown>)
      );

      const dbByHfPath = new Map<string, LearningContent>();
      const dbByUrl = new Map<string, LearningContent>();
      for (const item of dbContents) {
        const urls = [
          item.pdf_url,
          item.questions_url,
          item.file_url,
          item.video_url,
          item.play_link,
          item.download_url,
        ].filter((u): u is string => Boolean(u && u.trim()));
        for (const u of urls) {
          dbByUrl.set(u.trim(), item);
          const hfP = extractHfPathFromUrl(u, repo);
          if (hfP) dbByHfPath.set(hfP.toLowerCase(), item);
        }
      }

      // 2. Fetch full file tree from Hugging Face dataset repo
      let repoReachable = false;
      let repoError: string | null = null;
      const hfEntries: Array<{path: string; size: number | null; url: string}> = [];

      try {
        const treeUrl = `https://huggingface.co/api/datasets/${repo}/tree/main?recursive=true`;
        const treeRes = await fetch(treeUrl, {
          headers: authHeaders,
          signal: AbortSignal.timeout(12000),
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
              const lower = entry.path.toLowerCase();
              if (lower === '.gitattributes' || lower === 'readme.md') continue;
              const encodedPath = entry.path
                .split('/')
                .map((seg) => encodeURIComponent(seg))
                .join('/');
              hfEntries.push({
                path: entry.path,
                size: typeof entry.size === 'number' ? entry.size : null,
                url: `https://huggingface.co/datasets/${repo}/resolve/main/${encodedPath}`,
              });
            }
          }
        }
      } catch (err) {
        repoError = formatServerError(err, 'Could not connect to Hugging Face API.');
      }

      const files: HuggingFaceFileStat[] = [];
      const seenDbIds = new Set<string>();
      const seenUrls = new Set<string>();

      await mapInBatches(hfEntries, 10, async (entry) => {
        seenUrls.add(entry.url);
        const dbMatch =
          dbByHfPath.get(entry.path.toLowerCase()) || dbByUrl.get(entry.url) || null;
        if (dbMatch) seenDbIds.add(dbMatch.id);
        const inferred = inferMetaFromPath(entry.path);
        const fileKind: HuggingFaceFileStat['fileKind'] = dbMatch
          ? dbMatch.content_type === 'short_note' ||
            dbMatch.content_type === 'question_json' ||
            dbMatch.content_type === 'entrance_json' ||
            dbMatch.content_type === 'video'
            ? dbMatch.content_type
            : inferred.fileKind
          : inferred.fileKind;

        const baseStat: HuggingFaceFileStat = {
          path: entry.path,
          hfPath: entry.path,
          url: entry.url,
          size: entry.size,
          fileKind,
          grade: dbMatch?.grade ?? inferred.grade,
          subject:
            normalizeBackendSubject(dbMatch?.subject) ||
            inferred.subject,
          unit_number: dbMatch?.unit_number ?? inferred.unit_number,
          part_number: dbMatch?.part_number ?? inferred.part_number,
          total: dbMatch?.parsed_questions?.total ?? 0,
          practice: dbMatch?.parsed_questions?.practice ?? 0,
          exam: dbMatch?.parsed_questions?.exam ?? 0,
          inDatabase: Boolean(dbMatch),
          dbContentId: dbMatch?.id ?? null,
          dbTitle: dbMatch?.title ?? null,
          onHuggingFace: true,
          status: dbMatch ? 'linked' : 'ok',
          error: null,
        };

        if (entry.path.toLowerCase().endsWith('.json')) {
          if (entry.size && entry.size > 12 * 1024 * 1024) {
            baseStat.error = 'Large JSON (>12MB)';
            files.push(baseStat);
            return;
          }
          const defaultCat: 'practice' | 'exam' =
            fileKind === 'entrance_json' ? 'exam' : 'practice';
          const fetched = await fetchJsonPackWithRetry({
            rawUrl: entry.url,
            repo,
            hfToken,
            defaultCat,
            fallbackGrade: baseStat.grade ?? 12,
            fallbackSubject: baseStat.subject || 'General',
            fallbackUnit: baseStat.unit_number ?? 1,
            sourceLabel: entry.path,
            forceRefresh,
          });
          if (fetched.loadError) {
            baseStat.status = 'error';
            baseStat.error = fetched.loadError;
          } else {
            baseStat.total = fetched.items.length;
            baseStat.practice = fetched.items.filter((q) => q.category !== 'exam').length;
            baseStat.exam = fetched.items.filter((q) => q.category === 'exam').length;
            baseStat.status = dbMatch ? 'linked' : 'ok';
          }
        }

        files.push(baseStat);
      });

      // 3. Also include DB records whose URLs were NOT seen in the HF repo listing (e.g. external links or repo unreachable)
      const remainingDbItems = dbContents.filter(
        (c) => !seenDbIds.has(c.id) && c.file_url && !seenUrls.has(c.file_url)
      );
      await mapInBatches(remainingDbItems, 10, async (item) => {
        const isJson =
          item.content_type === 'question_json' ||
          item.content_type === 'entrance_json' ||
          item.file_url.toLowerCase().includes('.json');
        const hfPath = extractHfPathFromUrl(item.file_url, repo);
        const stat: HuggingFaceFileStat = {
          path: hfPath || item.title,
          hfPath,
          url: item.file_url,
          size: null,
          fileKind:
            item.content_type === 'short_note' ||
            item.content_type === 'question_json' ||
            item.content_type === 'entrance_json' ||
            item.content_type === 'video'
              ? item.content_type
              : 'other',
          grade: item.grade,
          subject: normalizeBackendSubject(item.subject) || item.subject,
          unit_number: item.unit_number,
          part_number: item.part_number,
          total: item.parsed_questions?.total ?? 0,
          practice: item.parsed_questions?.practice ?? 0,
          exam: item.parsed_questions?.exam ?? 0,
          inDatabase: true,
          dbContentId: item.id,
          dbTitle: item.title,
          onHuggingFace: Boolean(hfPath),
          status: 'linked',
          error: null,
        };

        // Fetch live count using shared retry/cache helper
        if (isJson && item.file_url.trim()) {
          const defaultCat: 'practice' | 'exam' =
            item.content_type === 'entrance_json' ? 'exam' : 'practice';
          const fetched = await fetchJsonPackWithRetry({
            rawUrl: item.file_url,
            repo,
            hfToken,
            defaultCat,
            fallbackGrade: item.grade,
            fallbackSubject: stat.subject,
            fallbackUnit: item.unit_number,
            sourceLabel: item.title,
            forceRefresh,
          });
          if (!fetched.loadError) {
            stat.total = fetched.items.length;
            stat.practice = fetched.items.filter((q) => q.category !== 'exam').length;
            stat.exam = fetched.items.filter((q) => q.category === 'exam').length;
            stat.status = 'linked';
          }
        }

        files.push(stat);
      });

      // 4. Build Grade / Subject / Unit breakdown
      const unitMap = new Map<string, HuggingFaceUnitBreakdown>();
      for (const f of files) {
        const g = f.grade ?? 0;
        const sub = f.subject || 'General';
        const u = f.unit_number ?? 1;
        const key = `${g}|${sub}|${u}`;
        let bucket = unitMap.get(key);
        if (!bucket) {
          bucket = {
            key,
            grade: g,
            subject: sub,
            unit_number: u,
            totalQuestions: 0,
            practiceCount: 0,
            examCount: 0,
            shortNotesCount: 0,
            videosCount: 0,
            dbLinkedCount: 0,
            hfUnlinkedCount: 0,
          };
          unitMap.set(key, bucket);
        }
        bucket.totalQuestions += f.total;
        bucket.practiceCount += f.practice;
        bucket.examCount += f.exam;
        if (f.fileKind === 'short_note') bucket.shortNotesCount += 1;
        if (f.fileKind === 'video') bucket.videosCount += 1;
        if (f.inDatabase) bucket.dbLinkedCount += 1;
        else bucket.hfUnlinkedCount += 1;
      }

      const unitBreakdown = Array.from(unitMap.values()).sort(
        (a, b) =>
          (b.grade || 0) - (a.grade || 0) ||
          a.subject.localeCompare(b.subject) ||
          a.unit_number - b.unit_number
      );

      files.sort(
        (a, b) =>
          Number(a.inDatabase) - Number(b.inDatabase) ||
          b.total - a.total ||
          (b.grade || 0) - (a.grade || 0) ||
          a.path.localeCompare(b.path)
      );

      const linkedCount = files.filter((f) => f.inDatabase).length;
      const unlinkedCount = files.filter((f) => !f.inDatabase).length;
      const dbLinkedQuestions = files
        .filter((f) => f.inDatabase)
        .reduce((acc, f) => acc + f.total, 0);
      const unlinkedQuestions = files
        .filter((f) => !f.inDatabase)
        .reduce((acc, f) => acc + f.total, 0);

      const overview: HuggingFaceOverview = {
        repo,
        hasWriteToken: Boolean(hfToken),
        repoReachable,
        repoError,
        totalFiles: files.length,
        totalJsonFiles: files.filter(
          (f) => f.fileKind === 'question_json' || f.fileKind === 'entrance_json'
        ).length,
        linkedCount,
        unlinkedCount,
        totalQuestions: dbLinkedQuestions + unlinkedQuestions,
        practiceCount: files.reduce((acc, f) => acc + f.practice, 0),
        examCount: files.reduce((acc, f) => acc + f.exam, 0),
        dbLinkedQuestions,
        unlinkedQuestions,
        checkedAt: new Date().toISOString(),
        files,
        unitBreakdown,
      };

      hfOverviewCache = {fetchedAt: Date.now(), data: overview};
      return overview;
      };

      const task = buildOverview();
      if (!forceRefresh) inFlightHfOverview = task;
      try {
        const overview = await task;
        res.json(overview);
      } catch (err) {
        res.status(502).json({
          error: formatServerError(err, 'Could not build Hugging Face overview.'),
        });
      } finally {
        if (inFlightHfOverview === task) inFlightHfOverview = null;
      }
    }
  );

  app.delete(
    '/api/huggingface/file',
    requireAdminAuth,
    requireModuleAccess('questions'),
    async (req: Request, res: Response) => {
      const hfToken = (process.env.HF_TOKEN || '').trim();
      if (!hfToken) {
        res.status(400).json({
          error:
            'HF_TOKEN is required to delete files from Hugging Face. Add a write-enabled HF_TOKEN in Vercel environment variables.',
        });
        return;
      }

      const rawPath =
        (typeof req.body?.path === 'string' && req.body.path) ||
        (typeof req.query.path === 'string' && req.query.path) ||
        '';
      const removeDbLink =
        req.body?.removeDbLink === true || req.query.removeDbLink === 'true';
      const dbContentId =
        (typeof req.body?.dbContentId === 'string' && req.body.dbContentId.trim()) ||
        (typeof req.query.dbContentId === 'string' && req.query.dbContentId.trim()) ||
        '';

      const supabase = getSupabase();
      const repo = await resolveHfRepoName(supabase);
      const delRes = await deleteHfFileByPath(repo, rawPath, hfToken);
      if (!delRes.ok) {
        res.status(502).json({error: delRes.error || 'Failed to delete from Hugging Face.'});
        return;
      }

      let removedDb = false;
      if (removeDbLink && dbContentId) {
        if (!supabase) {
          sampleStore.contents = sampleStore.contents.filter((c) => c.id !== dbContentId);
          removedDb = true;
        } else {
          const {error} = await supabase
            .from('learning_contents')
            .delete()
            .eq('id', dbContentId);
          if (!error) removedDb = true;
        }
      }

      invalidateQuestionDataCaches();

      res.json({
        ok: true,
        repo,
        path: rawPath,
        removedDb,
        commitUrl: delRes.commitUrl,
      });
    }
  );

  // ------------------------------------------------------------------
  // Direct Supabase Question & Entrance Links API (Fast, zero auto-HF)
  // ------------------------------------------------------------------
  const isSafeExternalJsonUrl = (rawUrl: string): string | null => {
    const normalized = normalizeDirectJsonUrl(rawUrl);
    const safe = validateSafeHttpsUrl(normalized);
    if (!safe) return null;
    try {
      const h = new URL(safe).hostname.toLowerCase();
      if (
        h === '::1' ||
        h === '[::1]' ||
        h.endsWith('.local') ||
        h.endsWith('.internal') ||
        /^10\./.test(h) ||
        /^127\./.test(h) ||
        /^169\.254\./.test(h) ||
        /^192\.168\./.test(h) ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
        /^0\./.test(h)
      ) {
        return null;
      }
      return safe;
    } catch {
      return null;
    }
  };

  app.get(
    '/api/question-links',
    requireAdminAuth,
    requireModuleAccess('questions'),
    async (req: Request, res: Response) => {
      const supabase = getSupabase();
      const grade = typeof req.query.grade === 'string' ? req.query.grade : 'all';
      const subject = typeof req.query.subject === 'string' ? req.query.subject : 'all';
      const unit = typeof req.query.unit === 'string' ? req.query.unit : 'all';
      const contentType =
        typeof req.query.content_type === 'string' ? req.query.content_type : 'all';
      const status = typeof req.query.status === 'string' ? req.query.status : 'all';
      const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

      const applyFilters = (list: LearningContent[]) =>
        list
          .filter((c) => {
            if (c.content_type !== 'question_json' && c.content_type !== 'entrance_json') {
              return false;
            }
            if (contentType !== 'all' && c.content_type !== contentType) return false;
            if (grade !== 'all' && String(c.grade) !== grade) return false;
            if (subject !== 'all' && c.subject.toLowerCase() !== subject.toLowerCase()) {
              return false;
            }
            if (unit !== 'all' && String(c.unit_number) !== unit) return false;
            if (status === 'active' && !c.is_active) return false;
            if (status === 'inactive' && c.is_active) return false;
            if (!q) return true;
            const hay = `${c.title} ${c.subject} ${c.stream || ''} ${c.description || ''} ${
              c.questions_url || ''
            } ${c.file_url || ''} grade ${c.grade} g${c.grade} unit ${c.unit_number} u${
              c.unit_number
            }`.toLowerCase();
            return hay.includes(q);
          })
          .sort(
            (a, b) =>
              a.grade - b.grade ||
              a.subject.localeCompare(b.subject) ||
              a.unit_number - b.unit_number ||
              a.part_number - b.part_number ||
              (a.order_index ?? 1) - (b.order_index ?? 1)
          );

      if (!supabase) {
        const items = applyFilters(
          sampleStore.contents.map((c) =>
            normalizeContentRow(c as unknown as Record<string, unknown>)
          )
        );
        res.json({configured: true, demoMode: true, items});
        return;
      }

      try {
        let query = supabase
          .from('learning_contents')
          .select('*')
          .in('content_type', ['question_json', 'entrance_json'])
          .order('grade', {ascending: true})
          .order('subject', {ascending: true})
          .order('unit_number', {ascending: true})
          .order('part_number', {ascending: true});

        if (contentType === 'question_json' || contentType === 'entrance_json') {
          query = query.eq('content_type', contentType);
        }
        if (grade !== 'all' && /^\d+$/.test(grade)) {
          query = query.eq('grade', Number(grade));
        }
        if (subject !== 'all') {
          query = query.eq('subject', subject);
        }
        if (unit !== 'all' && /^\d+$/.test(unit)) {
          query = query.eq('unit_number', Number(unit));
        }

        const {data, error} = await query.limit(2000);
        if (error) throw error;

        const items = applyFilters(
          (data || []).map((c) => normalizeContentRow(c as Record<string, unknown>))
        );
        res.json({configured: true, demoMode: false, items});
      } catch (err) {
        res.status(502).json({
          error: formatServerError(err, 'Failed to load question links from Supabase.'),
        });
      }
    }
  );

  app.post(
    '/api/question-links',
    requireAdminAuth,
    requireModuleAccess('questions'),
    async (req: Request, res: Response) => {
      const body = (req.body || {}) as Record<string, unknown>;
      const contentType =
        body.content_type === 'entrance_json' ? 'entrance_json' : 'question_json';
      const grade = Number(body.grade);
      const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
      const partNumber = Number(body.part_number ?? 1);
      const safePart =
        Number.isFinite(partNumber) && partNumber >= 1 ? Math.round(partNumber) : 1;
      const orderIndex = Number(body.order_index ?? 1);
      const safeOrder =
        Number.isFinite(orderIndex) && orderIndex >= 1 ? Math.round(orderIndex) : 1;
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      const rawUrl = String(body.questions_url ?? body.file_url ?? '').trim();
      const safeUrl = isSafeExternalJsonUrl(rawUrl);

      // Parse single unit_number OR multiple unit_numbers (array or comma/range string)
      const parsedUnits = new Set<number>();
      const pushUnit = (val: unknown) => {
        const n = Number(val);
        if (Number.isFinite(n) && n >= 1 && n <= 99) parsedUnits.add(Math.round(n));
      };
      if (Array.isArray(body.unit_numbers)) {
        for (const u of body.unit_numbers) pushUnit(u);
      } else if (typeof body.unit_numbers === 'string' && body.unit_numbers.trim()) {
        for (const token of body.unit_numbers.split(/[,\s;]+/)) {
          const rangeMatch = token.match(/^(\d{1,2})\s*[-–]\s*(\d{1,2})$/);
          if (rangeMatch) {
            const start = Number(rangeMatch[1]);
            const end = Number(rangeMatch[2]);
            const lo = Math.max(1, Math.min(start, end));
            const hi = Math.min(99, Math.max(start, end));
            for (let x = lo; x <= hi; x++) parsedUnits.add(x);
          } else if (/^\d{1,2}$/.test(token)) {
            pushUnit(token);
          }
        }
      }
      if (parsedUnits.size === 0) {
        pushUnit(body.unit_number ?? body.unit ?? 1);
      }
      const unitList = Array.from(parsedUnits).sort((a, b) => a - b);

      if (![9, 10, 11, 12].includes(grade)) {
        res.status(400).json({error: 'Select a valid grade (9, 10, 11, or 12).'});
        return;
      }
      if (!subject) {
        res.status(400).json({error: 'Select a subject.'});
        return;
      }
      if (unitList.length === 0) {
        res.status(400).json({error: 'Select at least one valid unit number (1 or higher).'});
        return;
      }
      if (unitList.length > 30) {
        res.status(400).json({error: 'Maximum 30 units can be added at once.'});
        return;
      }
      if (!safeUrl) {
        res.status(400).json({error: 'Enter a valid https:// JSON URL.'});
        return;
      }

      const nowIso = new Date().toISOString();
      const stream =
        typeof body.stream === 'string' && body.stream.trim()
          ? body.stream.trim()
          : 'General';
      const description =
        typeof body.description === 'string' && body.description.trim()
          ? body.description.trim()
          : null;
      const isActive = typeof body.is_active === 'boolean' ? body.is_active : true;

      const buildTitleForUnit = (uNum: number): string => {
        if (!title) {
          return contentType === 'entrance_json'
            ? `Grade ${grade} ${subject} Entrance Exam${
                unitList.length > 1 ? ` Unit ${uNum}` : ''
              }${safePart > 1 ? ` Part ${safePart}` : ''}`
            : `Grade ${grade} ${subject} Unit ${uNum}${
                safePart > 1 ? ` Part ${safePart}` : ''
              } Questions`;
        }
        if (unitList.length === 1) return title;
        if (/\bunit\s*\d+\b/i.test(title)) {
          return title.replace(/\bunit\s*\d+\b/i, `Unit ${uNum}`);
        }
        return `${title} (Unit ${uNum})`;
      };

      const rowsToInsert: Array<Record<string, unknown>> = unitList.map((uNum) => ({
        content_type: contentType,
        // `learning_contents.video_type` has a NOT NULL constraint in Supabase
        video_type: 'curriculum',
        grade,
        stream,
        subject,
        unit_number: uNum,
        part_number: safePart,
        title: buildTitleForUnit(uNum),
        description,
        summary: null,
        pdf_url: null,
        questions_url: safeUrl,
        file_url: safeUrl,
        video_url: null,
        play_link: null,
        download_url: safeUrl,
        youtube_video_id: null,
        thumbnail_url: null,
        cover_image_url: null,
        duration_text: null,
        order_index: safeOrder,
        is_active: isActive,
        updated_at: nowIso,
      }));

      const supabase = getSupabase();
      if (!supabase) {
        const created = rowsToInsert.map((row, idx) =>
          normalizeContentRow({
            id: `ql-${Date.now()}-${idx}-${Math.floor(Math.random() * 1000)}`,
            ...row,
            created_at: nowIso,
          })
        );
        sampleStore.contents.unshift(...created);
        res.status(201).json({
          ok: true,
          demoMode: true,
          count: created.length,
          item: created[0],
          items: created,
        });
        return;
      }

      try {
        const {data, error} = await supabase
          .from('learning_contents')
          .insert(rowsToInsert)
          .select();
        if (error) throw error;
        invalidateQuestionDataCaches();
        const saved = (data || []).map((r) =>
          normalizeContentRow(r as Record<string, unknown>)
        );
        res.status(201).json({
          ok: true,
          count: saved.length,
          item: saved[0],
          items: saved,
        });
      } catch (err) {
        res.status(502).json({
          error: formatServerError(err, 'Failed to save question link to Supabase.'),
        });
      }
    }
  );

  app.patch(
    '/api/question-links/:id',
    requireAdminAuth,
    requireModuleAccess('questions'),
    async (req: Request, res: Response) => {
      const id = String(req.params.id || '').trim();
      if (!id) {
        res.status(400).json({error: 'Link ID is required.'});
        return;
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const patch: Record<string, unknown> = {};

      if (body.content_type === 'question_json' || body.content_type === 'entrance_json') {
        patch.content_type = body.content_type;
      }
      if (body.grade !== undefined && [9, 10, 11, 12].includes(Number(body.grade))) {
        patch.grade = Number(body.grade);
      }
      if (typeof body.subject === 'string' && body.subject.trim()) {
        patch.subject = body.subject.trim();
      }
      if (body.unit_number !== undefined || body.unit !== undefined) {
        const u = Number(body.unit_number ?? body.unit);
        if (Number.isFinite(u) && u >= 1) patch.unit_number = Math.round(u);
      }
      if (body.part_number !== undefined) {
        const p = Number(body.part_number);
        if (Number.isFinite(p) && p >= 1) patch.part_number = Math.round(p);
      }
      if (body.order_index !== undefined) {
        const o = Number(body.order_index);
        if (Number.isFinite(o) && o >= 1) patch.order_index = Math.round(o);
      }
      if (body.stream !== undefined) {
        patch.stream =
          typeof body.stream === 'string' && body.stream.trim()
            ? body.stream.trim()
            : 'General';
      }
      if (typeof body.title === 'string' && body.title.trim()) {
        patch.title = body.title.trim();
      }
      if (body.description !== undefined) {
        patch.description =
          typeof body.description === 'string' && body.description.trim()
            ? body.description.trim()
            : null;
      }
      if (body.questions_url !== undefined || body.file_url !== undefined) {
        const rawUrl = String(body.questions_url ?? body.file_url ?? '').trim();
        const safeUrl = isSafeExternalJsonUrl(rawUrl);
        if (!safeUrl) {
          res.status(400).json({error: 'Link must be a valid https:// JSON URL.'});
          return;
        }
        patch.questions_url = safeUrl;
        patch.file_url = safeUrl;
        patch.download_url = safeUrl;
      }
      if (typeof body.is_active === 'boolean') {
        patch.is_active = body.is_active;
      }

      if (Object.keys(patch).length === 0) {
        res.status(400).json({error: 'No valid fields to update.'});
        return;
      }
      patch.updated_at = new Date().toISOString();

      const supabase = getSupabase();
      if (!supabase) {
        const idx = sampleStore.contents.findIndex((c) => c.id === id);
        if (idx === -1) {
          res.status(404).json({error: 'Question link not found.'});
          return;
        }
        const merged = normalizeContentRow({
          ...(sampleStore.contents[idx] as unknown as Record<string, unknown>),
          ...patch,
        });
        sampleStore.contents[idx] = merged;
        res.json({ok: true, demoMode: true, item: merged});
        return;
      }

      try {
        const {data, error} = await supabase
          .from('learning_contents')
          .update(patch)
          .eq('id', id)
          .in('content_type', ['question_json', 'entrance_json'])
          .select()
          .single();
        if (error) throw error;
        invalidateQuestionDataCaches();
        res.json({
          ok: true,
          item: normalizeContentRow(data as Record<string, unknown>),
        });
      } catch (err) {
        res.status(502).json({
          error: formatServerError(err, 'Failed to update question link in Supabase.'),
        });
      }
    }
  );

  app.delete(
    '/api/question-links/:id',
    requireAdminAuth,
    requireModuleAccess('questions'),
    async (req: Request, res: Response) => {
      const id = String(req.params.id || '').trim();
      if (!id) {
        res.status(400).json({error: 'Link ID is required.'});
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
          .eq('id', id)
          .in('content_type', ['question_json', 'entrance_json']);
        if (error) throw error;
        invalidateQuestionDataCaches();
        res.json({ok: true});
      } catch (err) {
        res.status(502).json({
          error: formatServerError(err, 'Failed to delete question link from Supabase.'),
        });
      }
    }
  );

  app.post(
    '/api/question-links/batch-delete',
    requireAdminAuth,
    requireModuleAccess('questions'),
    async (req: Request, res: Response) => {
      const rawIds: unknown[] = Array.isArray(req.body?.ids) ? req.body.ids : [];
      const ids = Array.from(
        new Set(
          rawIds
            .map((v) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''))
            .filter((v) => v.length > 0 && v.length <= 128)
        )
      ).slice(0, 500);

      if (ids.length === 0) {
        res.status(400).json({error: 'Select at least one link to delete.'});
        return;
      }

      const supabase = getSupabase();
      if (!supabase) {
        const idSet = new Set(ids);
        const before = sampleStore.contents.length;
        sampleStore.contents = sampleStore.contents.filter((c) => !idSet.has(c.id));
        const deletedCount = before - sampleStore.contents.length;
        res.json({ok: true, demoMode: true, deletedCount, deletedIds: ids});
        return;
      }

      try {
        // Chunk .in('id', ...) calls so large bulk deletes stay well within PostgREST URL limits.
        const chunkSize = 100;
        const deletedIds: string[] = [];
        for (let i = 0; i < ids.length; i += chunkSize) {
          const chunk = ids.slice(i, i + chunkSize);
          const {data, error} = await supabase
            .from('learning_contents')
            .delete()
            .in('id', chunk)
            .in('content_type', ['question_json', 'entrance_json'])
            .select('id');
          if (error) throw error;
          if (Array.isArray(data)) {
            for (const row of data) {
              if (row && typeof (row as {id?: unknown}).id === 'string') {
                deletedIds.push((row as {id: string}).id);
              }
            }
          }
        }
        invalidateQuestionDataCaches();
        const finalIds = deletedIds.length > 0 ? deletedIds : ids;
        res.json({
          ok: true,
          deletedCount: finalIds.length,
          deletedIds: finalIds,
        });
      } catch (err) {
        res.status(502).json({
          error: formatServerError(
            err,
            'Failed to bulk delete question links from Supabase.'
          ),
        });
      }
    }
  );

  const inspectQuestionJsonLink = async (
    rawUrl: string,
    hintContentType?: 'question_json' | 'entrance_json'
  ) => {
    const defaultCat: 'practice' | 'exam' =
      hintContentType === 'entrance_json' ? 'exam' : 'practice';
    const safeUrl = isSafeExternalJsonUrl(rawUrl);
    if (!safeUrl) {
      return {
        ok: false as const,
        url: rawUrl,
        error: 'Enter a valid public https:// JSON URL.',
      };
    }

    const headers: Record<string, string> = {
      Accept: 'application/json,text/plain,*/*',
    };
    let decodedPath = safeUrl;
    try {
      const parsedUrl = new URL(safeUrl);
      const hostname = parsedUrl.hostname;
      decodedPath = decodeURIComponent(parsedUrl.pathname || safeUrl);
      const hfToken = (process.env.HF_TOKEN || '').trim();
      // Send HF token ONLY to official Hugging Face hosts
      if (hfToken && isAllowedHfHostname(hostname)) {
        headers.Authorization = `Bearer ${hfToken}`;
      }
    } catch {
      return {
        ok: false as const,
        url: rawUrl,
        error: 'Invalid URL.',
      };
    }

    try {
      const upstream = await fetch(safeUrl, {
        headers,
        signal: AbortSignal.timeout(12000),
      });
      if (!upstream.ok) {
        return {
          ok: false as const,
          url: safeUrl,
          error: `Link returned HTTP ${upstream.status}. Make sure the file is publicly readable.`,
        };
      }
      const contentLength = Number(upstream.headers.get('content-length') || '0');
      if (contentLength > 20 * 1024 * 1024) {
        return {
          ok: false as const,
          url: safeUrl,
          error: 'JSON file is larger than 20 MB limit.',
        };
      }
      const text = (await upstream.text()).trim();
      if (!text) {
        return {
          ok: false as const,
          url: safeUrl,
          error: 'The link returned an empty response.',
        };
      }
      if (text.startsWith('<')) {
        return {
          ok: false as const,
          url: safeUrl,
          error:
            'The link returned an HTML webpage instead of raw JSON. Use a direct/raw file link.',
        };
      }
      const json = JSON.parse(text) as unknown;
      const sourceFile = decodedPath.split('/').pop()?.split('?')[0] || 'questions.json';
      const pathMeta = inferMetaFromPath(decodedPath);
      const jsonObj =
        json && typeof json === 'object' && !Array.isArray(json)
          ? (json as Record<string, unknown>)
          : null;
      const metaObj =
        jsonObj?.metadata && typeof jsonObj.metadata === 'object' && !Array.isArray(jsonObj.metadata)
          ? (jsonObj.metadata as Record<string, unknown>)
          : null;

      // Detect Grade hint from JSON metadata or URL path before extracting
      const metaGradeRaw = Number(metaObj?.grade ?? jsonObj?.grade);
      const metaGrade = [9, 10, 11, 12].includes(metaGradeRaw)
        ? metaGradeRaw
        : pathMeta.grade;
      const metaSubjectRaw =
        typeof metaObj?.subject === 'string' && metaObj.subject.trim()
          ? metaObj.subject
          : typeof jsonObj?.subject === 'string' && jsonObj.subject.trim()
            ? jsonObj.subject
            : '';
      const metaSubject =
        normalizeBackendSubject(metaSubjectRaw) ||
        (pathMeta.subject ? normalizeBackendSubject(pathMeta.subject) || pathMeta.subject : '');
      const metaUnitRaw = Number(
        metaObj?.unit ?? metaObj?.unit_number ?? jsonObj?.unit ?? jsonObj?.unit_number
      );
      const metaUnit =
        Number.isFinite(metaUnitRaw) && metaUnitRaw >= 1 && metaUnitRaw <= 99
          ? Math.round(metaUnitRaw)
          : pathMeta.unit_number;

      const extracted = extractQuestionsPayload(json, decodedPath, defaultCat, {
        grade: metaGrade ?? null,
        subject: metaSubject || null,
        unit: metaUnit ?? null,
      });
      if (extracted.items.length === 0) {
        return {
          ok: false as const,
          url: safeUrl,
          error: 'Valid JSON loaded, but no recognizable questions were found inside.',
        };
      }

      let mcq = 0;
      let trueFalse = 0;
      let fillBlank = 0;
      const unitSet = new Set<number>();
      const gradeCounts = new Map<number, number>();
      const subjectCounts = new Map<string, number>();
      const yearCounts = new Map<string, number>();

      for (const it of extracted.items) {
        if (it.question_type === 'true_false') trueFalse += 1;
        else if (it.question_type === 'fill_blank') fillBlank += 1;
        else mcq += 1;

        if (Number.isFinite(it.unit) && it.unit >= 1 && it.unit <= 99) {
          unitSet.add(Math.round(it.unit));
        }
        if ([9, 10, 11, 12].includes(it.grade)) {
          gradeCounts.set(it.grade, (gradeCounts.get(it.grade) || 0) + 1);
        }
        const subj = normalizeBackendSubject(it.subject);
        if (subj && subj.toLowerCase() !== 'general' && subj.toLowerCase() !== 'common') {
          subjectCounts.set(subj, (subjectCounts.get(subj) || 0) + 1);
        }
        if (it.exam_year && Number.isFinite(Number(it.exam_year))) {
          const yStr = String(it.exam_year).trim();
          if (/^20\d{2}$/.test(yStr)) {
            yearCounts.set(yStr, (yearCounts.get(yStr) || 0) + 1);
          }
        }
      }

      // Also check raw JSON array objects for explicit unit ranges in metadata or filename
      if (Array.isArray(metaObj?.units)) {
        for (const u of metaObj.units) {
          const n = Number(u);
          if (Number.isFinite(n) && n >= 1 && n <= 99) unitSet.add(Math.round(n));
        }
      }
      const rangeInName = sourceFile.match(/(?:unit|u)[_\-\s]*(\d{1,2})\s*(?:-|to|_to_)\s*(\d{1,2})/i);
      if (rangeInName) {
        const a = Number(rangeInName[1]);
        const b = Number(rangeInName[2]);
        const lo = Math.max(1, Math.min(a, b));
        const hi = Math.min(99, Math.max(a, b));
        for (let x = lo; x <= hi; x++) unitSet.add(x);
      }
      if (unitSet.size === 0 && metaUnit) unitSet.add(metaUnit);
      const detectedUnits = Array.from(unitSet).sort((a, b) => a - b);

      // Pick dominant Grade
      let detectedGrade: number | null = metaGrade ?? null;
      let bestGradeCount = 0;
      for (const [g, cnt] of gradeCounts.entries()) {
        if (cnt > bestGradeCount) {
          bestGradeCount = cnt;
          detectedGrade = g;
        }
      }
      if (!detectedGrade) {
        detectedGrade = 12;
      }

      // Pick dominant Subject
      let detectedSubject: string | null = metaSubject || null;
      let bestSubjCount = 0;
      for (const [s, cnt] of subjectCounts.entries()) {
        if (cnt > bestSubjCount) {
          bestSubjCount = cnt;
          detectedSubject = s;
        }
      }

      // Detect Entrance Exam vs Practice Questions (strictly mobile-app compatible!)
      // `entrance_exam_service.dart` queries `content_type = 'entrance_json'` AND `grade = 12`.
      // `quiz_service.dart` queries `content_type = 'question_json'` for all unit practice quizzes.
      const pathLower = decodedPath.toLowerCase();
      const metaTypeStr = String(
        metaObj?.content_type ??
          metaObj?.type ??
          metaObj?.category ??
          jsonObj?.content_type ??
          jsonObj?.type ??
          jsonObj?.category ??
          ''
      ).toLowerCase();
      const hasExplicitUnitInName = /(?:^|[_\-\s/])(?:unit|u)[_\-\s]*\d{1,2}(?:$|[_\-\s./])/i.test(
        sourceFile
      );
      const hasExplicitEntranceMarker =
        /\b(entrance|euee|matric|national[_\s-]*exam|past[_\s-]*paper|mock[_\s-]*exam)\b/i.test(
          pathLower
        ) ||
        /\b(entrance|entrance_json|entrance_12|euee)\b/.test(metaTypeStr);

      const looksLikeEntrance =
        detectedGrade === 12 &&
        (hintContentType === 'entrance_json' ||
          pathMeta.fileKind === 'entrance_json' ||
          hasExplicitEntranceMarker ||
          (!hasExplicitUnitInName &&
            extracted.exam > 0 &&
            extracted.exam > extracted.practice));
      const detectedContentType: 'question_json' | 'entrance_json' = looksLikeEntrance
        ? 'entrance_json'
        : 'question_json';

      if (detectedContentType === 'entrance_json') {
        detectedGrade = 12;
      }

      // Detect Exam Year
      let detectedExamYear: string | null = null;
      let bestYearCount = 0;
      for (const [yr, cnt] of yearCounts.entries()) {
        if (cnt > bestYearCount) {
          bestYearCount = cnt;
          detectedExamYear = yr;
        }
      }
      if (!detectedExamYear) {
        const metaYear = String(metaObj?.exam_year ?? metaObj?.year ?? jsonObj?.exam_year ?? jsonObj?.year ?? '').trim();
        if (/^20\d{2}$/.test(metaYear)) {
          detectedExamYear = metaYear;
        } else {
          const fnYear = sourceFile.match(/\b(20\d{2})\b/);
          if (fnYear) detectedExamYear = fnYear[1];
        }
      }

      // Detect Stream
      const rawMetaStream = String(metaObj?.stream ?? jsonObj?.stream ?? '').trim().toLowerCase();
      let detectedStream = 'General';
      if (rawMetaStream.startsWith('nat')) {
        detectedStream = 'Natural';
      } else if (rawMetaStream.startsWith('soc')) {
        detectedStream = 'Social';
      } else if (detectedGrade === 11 || detectedGrade === 12) {
        const sl = (detectedSubject || '').toLowerCase();
        if (['physics', 'chemistry', 'biology', 'agriculture'].includes(sl)) {
          detectedStream = 'Natural';
        } else if (['history', 'geography', 'economics'].includes(sl)) {
          detectedStream = 'Social';
        }
      }

      // Build smart auto-title
      const titleSubj = detectedSubject || 'Questions';
      const firstUnit = detectedUnits[0] || 1;
      const detectedTitle =
        detectedContentType === 'entrance_json'
          ? `Grade ${detectedGrade} ${titleSubj}${
              detectedExamYear ? ` ${detectedExamYear}` : ''
            } Entrance Exam`
          : `Grade ${detectedGrade} ${titleSubj} Unit ${firstUnit} Questions`;

      return {
        ok: true as const,
        resolvedUrl: safeUrl,
        total: extracted.total,
        practice: extracted.practice,
        exam: extracted.exam,
        description: formatPackDescription(
          extracted.total,
          extracted.practice,
          extracted.exam
        ),
        detectedUnits,
        detectedGrade,
        detectedSubject,
        detectedStream,
        detectedContentType,
        detectedExamYear,
        detectedTitle,
        types: {
          mcq,
          trueFalse,
          fillBlank,
        },
        sample: extracted.items.slice(0, 4).map((q) => ({
          question_text: q.question_text,
          question_type: q.question_type || 'multiple_choice',
          category: q.category,
          correct_answer: q.correct_answer,
          options: q.options,
        })),
      };
    } catch (err) {
      return {
        ok: false as const,
        url: safeUrl,
        error: formatServerError(err, 'Could not fetch or parse JSON from that link.'),
      };
    }
  };

  app.post(
    '/api/question-links/check',
    requireAdminAuth,
    requireModuleAccess('questions'),
    async (req: Request, res: Response) => {
      const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      const hintType =
        req.body?.content_type === 'entrance_json'
          ? 'entrance_json'
          : req.body?.content_type === 'question_json'
            ? 'question_json'
            : undefined;
      const result = await inspectQuestionJsonLink(rawUrl, hintType);
      if (!result.ok) {
        res.status(400).json({error: result.error});
        return;
      }
      res.json(result);
    }
  );

  app.post(
    '/api/question-links/check-batch',
    requireAdminAuth,
    requireModuleAccess('questions'),
    async (req: Request, res: Response) => {
      const rawUrls: string[] = Array.isArray(req.body?.urls)
        ? req.body.urls
            .map((u: unknown) => String(u || '').trim())
            .filter(Boolean)
        : [];
      const uniqueUrls = Array.from(new Set(rawUrls)).slice(0, 40);
      if (uniqueUrls.length === 0) {
        res.status(400).json({error: 'Paste at least one https:// JSON link.'});
        return;
      }
      const hintType =
        req.body?.content_type === 'entrance_json'
          ? 'entrance_json'
          : req.body?.content_type === 'question_json'
            ? 'question_json'
            : undefined;

      const results = await mapInBatches(uniqueUrls, 6, async (url) => {
        const checked = await inspectQuestionJsonLink(url, hintType);
        return {url, ...checked};
      });

      res.json({
        ok: true,
        total: results.length,
        validCount: results.filter((r) => r.ok).length,
        results,
      });
    }
  );

  app.post(
    '/api/question-links/batch',
    requireAdminAuth,
    requireModuleAccess('questions'),
    async (req: Request, res: Response) => {
      const rawEntries = Array.isArray(req.body?.items) ? req.body.items : [];
      if (rawEntries.length === 0) {
        res.status(400).json({error: 'Provide at least one link to save.'});
        return;
      }
      if (rawEntries.length > 100) {
        res.status(400).json({error: 'Maximum 100 links per batch save.'});
        return;
      }

      const nowIso = new Date().toISOString();
      const rowsToInsert: Array<Record<string, unknown>> = [];

      for (const entry of rawEntries) {
        if (!entry || typeof entry !== 'object') continue;
        const body = entry as Record<string, unknown>;
        const contentType =
          body.content_type === 'entrance_json' ? 'entrance_json' : 'question_json';
        const grade = Number(body.grade);
        const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
        const safeUrl = isSafeExternalJsonUrl(
          String(body.questions_url ?? body.file_url ?? '').trim()
        );
        if (![9, 10, 11, 12].includes(grade) || !subject || !safeUrl) continue;

        const partRaw = Number(body.part_number ?? 1);
        const safePart = Number.isFinite(partRaw) && partRaw >= 1 ? Math.round(partRaw) : 1;
        const orderRaw = Number(body.order_index ?? 1);
        const safeOrder = Number.isFinite(orderRaw) && orderRaw >= 1 ? Math.round(orderRaw) : 1;
        const stream =
          typeof body.stream === 'string' && body.stream.trim()
            ? body.stream.trim()
            : 'General';
        const description =
          typeof body.description === 'string' && body.description.trim()
            ? body.description.trim()
            : null;
        const isActive = typeof body.is_active === 'boolean' ? body.is_active : true;
        const rawTitle = typeof body.title === 'string' ? body.title.trim() : '';

        const unitSet = new Set<number>();
        if (Array.isArray(body.unit_numbers)) {
          for (const u of body.unit_numbers) {
            const n = Number(u);
            if (Number.isFinite(n) && n >= 1 && n <= 99) unitSet.add(Math.round(n));
          }
        }
        if (unitSet.size === 0) {
          const single = Number(body.unit_number ?? body.unit ?? 1);
          unitSet.add(
            Number.isFinite(single) && single >= 1 && single <= 99
              ? Math.round(single)
              : 1
          );
        }
        const unitList = Array.from(unitSet).sort((a, b) => a - b);

        for (const uNum of unitList) {
          const rowTitle = !rawTitle
            ? contentType === 'entrance_json'
              ? `Grade ${grade} ${subject} Entrance Exam${
                  unitList.length > 1 ? ` Unit ${uNum}` : ''
                }`
              : `Grade ${grade} ${subject} Unit ${uNum} Questions`
            : unitList.length === 1
              ? rawTitle
              : /\bunit\s*\d+\b/i.test(rawTitle)
                ? rawTitle.replace(/\bunit\s*\d+\b/i, `Unit ${uNum}`)
                : `${rawTitle} (Unit ${uNum})`;

          rowsToInsert.push({
            content_type: contentType,
            video_type: 'curriculum',
            grade,
            stream,
            subject,
            unit_number: uNum,
            part_number: safePart,
            title: rowTitle,
            description,
            summary: null,
            pdf_url: null,
            questions_url: safeUrl,
            file_url: safeUrl,
            video_url: null,
            play_link: null,
            download_url: safeUrl,
            youtube_video_id: null,
            thumbnail_url: null,
            cover_image_url: null,
            duration_text: null,
            order_index: safeOrder,
            is_active: isActive,
            updated_at: nowIso,
          });
        }
      }

      if (rowsToInsert.length === 0) {
        res.status(400).json({error: 'No valid question links found to save.'});
        return;
      }

      const supabase = getSupabase();
      if (!supabase) {
        const created = rowsToInsert.map((row, idx) =>
          normalizeContentRow({
            id: `qlb-${Date.now()}-${idx}-${Math.floor(Math.random() * 1000)}`,
            ...row,
            created_at: nowIso,
          })
        );
        sampleStore.contents.unshift(...created);
        res.status(201).json({ok: true, demoMode: true, count: created.length, items: created});
        return;
      }

      try {
        const {data, error} = await supabase
          .from('learning_contents')
          .insert(rowsToInsert)
          .select();
        if (error) throw error;
        invalidateQuestionDataCaches();
        const saved = (data || []).map((r) =>
          normalizeContentRow(r as Record<string, unknown>)
        );
        res.status(201).json({ok: true, count: saved.length, items: saved});
      } catch (err) {
        res.status(502).json({
          error: formatServerError(err, 'Failed to batch save question links to Supabase.'),
        });
      }
    }
  );

  // Unified Duplicate Link & Mobile App Compatibility Auditor (Short Notes + Questions + Entrance + Videos)
  const normalizeAuditSubjectKey = (raw: string): string => {
    const s = raw.toLowerCase().trim();
    if (s.includes('math')) return 'mathematics';
    if (s.includes('phys')) return 'physics';
    if (s.includes('chem')) return 'chemistry';
    if (s.includes('bio')) return 'biology';
    if (s.includes('civ') || s.includes('citizen')) return 'civics';
    if (s.includes('eng')) return 'english';
    if (s.includes('econ')) return 'economics';
    if (s.includes('geo')) return 'geography';
    if (s.includes('hist')) return 'history';
    if (s.includes('agr')) return 'agriculture';
    if (s.includes('ict') || s.includes('info') || s.includes('comp') || s === 'it') {
      return 'ict';
    }
    if (s.includes('amh')) return 'amharic';
    if (s.includes('apt') || s.includes('sat')) return 'aptitude';
    return s.replace(/\s+/g, ' ');
  };

  app.get(
    '/api/content-audit/duplicates',
    requireAdminAuth,
    requireModuleAccess('questions'),
    async (_req: Request, res: Response) => {
      const supabase = getSupabase();
      let rawRows: Array<Record<string, unknown>> = [];

      if (!supabase) {
        rawRows = sampleStore.contents as unknown as Array<Record<string, unknown>>;
      } else {
        try {
          const {data, error} = await supabase
            .from('learning_contents')
            .select('*')
            .order('updated_at', {ascending: false})
            .limit(4000);
          if (error) throw error;
          rawRows = (data || []) as Array<Record<string, unknown>>;
        } catch (err) {
          res.status(502).json({
            error: formatServerError(
              err,
              'Failed to scan learning_contents for duplicates.'
            ),
          });
          return;
        }
      }

      type AuditItem = {
        id: string;
        content_type: string;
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
      };

      const groupMap = new Map<
        string,
        {
          key: string;
          content_type: string;
          grade: number;
          subject: string;
          unit_number: number;
          stream: string;
          items: AuditItem[];
        }
      >();

      const issues: Array<{
        id: string;
        issueType: string;
        severity: 'high' | 'medium';
        title: string;
        reason: string;
        fixLabel: string;
        item: AuditItem;
        patch: Record<string, unknown>;
      }> = [];

      for (const raw of rawRows) {
        const ct = String(raw.content_type || '').trim();
        if (!['short_note', 'question_json', 'entrance_json', 'video'].includes(ct)) {
          continue;
        }
        const grade = Number(raw.grade) || 0;
        const subject = String(raw.subject || '').trim();
        const stream = String(raw.stream || 'General').trim() || 'General';
        const unitNumber = Math.max(0, Number(raw.unit_number ?? raw.unit ?? 0) || 0);
        const partNumber = Math.max(1, Number(raw.part_number ?? 1) || 1);
        const qUrl = typeof raw.questions_url === 'string' ? raw.questions_url.trim() : '';
        const fUrl = typeof raw.file_url === 'string' ? raw.file_url.trim() : '';
        const pUrl = typeof raw.pdf_url === 'string' ? raw.pdf_url.trim() : '';
        const dUrl = typeof raw.download_url === 'string' ? raw.download_url.trim() : '';
        const vUrl = typeof raw.video_url === 'string' ? raw.video_url.trim() : '';
        const primaryUrl =
          ct === 'short_note'
            ? pUrl || fUrl || dUrl
            : ct === 'video'
              ? vUrl || fUrl
              : qUrl || fUrl || dUrl || pUrl;

        const auditItem: AuditItem = {
          id: String(raw.id || ''),
          content_type: ct,
          grade,
          stream,
          subject,
          unit_number: unitNumber,
          part_number: partNumber,
          title: String(raw.title || ''),
          url: primaryUrl,
          description:
            typeof raw.description === 'string' && raw.description.trim()
              ? raw.description.trim()
              : null,
          is_active: raw.is_active !== false,
          created_at: String(raw.created_at || ''),
          updated_at: String(raw.updated_at || ''),
        };
        if (!auditItem.id) continue;

        const normSubj = normalizeAuditSubjectKey(subject);
        // Group entrance exams by grade+subject+stream (no unit), others by grade+subject+unit
        const groupKey =
          ct === 'entrance_json'
            ? `${ct}|${grade}|${normSubj}|${stream.toLowerCase()}`
            : `${ct}|${grade}|${normSubj}|u${unitNumber}`;

        const existingGroup = groupMap.get(groupKey);
        if (existingGroup) {
          existingGroup.items.push(auditItem);
        } else {
          groupMap.set(groupKey, {
            key: groupKey,
            content_type: ct,
            grade,
            subject,
            unit_number: unitNumber,
            stream,
            items: [auditItem],
          });
        }

        // --- Mobile App Compatibility Checks (quiz_service.dart & entrance_exam_service.dart) ---
        if (ct === 'entrance_json' && grade !== 12 && [9, 10, 11].includes(grade)) {
          issues.push({
            id: `${auditItem.id}:grade_9_11_entrance`,
            issueType: 'grade_9_11_entrance',
            severity: 'high',
            title: `Grade ${grade} saved as Entrance Exam`,
            reason:
              'Mobile app only loads Entrance Exams for Grade 12. Grades 9–11 must use content_type "question_json".',
            fixLabel: 'Change to Practice (question_json)',
            item: auditItem,
            patch: {
              content_type: 'question_json',
              ...(primaryUrl
                ? {questions_url: primaryUrl, file_url: primaryUrl, download_url: primaryUrl}
                : {}),
            },
          });
        }

        if ((ct === 'question_json' || ct === 'entrance_json') && !qUrl && primaryUrl) {
          issues.push({
            id: `${auditItem.id}:missing_questions_url`,
            issueType: 'missing_questions_url',
            severity: 'high',
            title: 'Missing questions_url field',
            reason:
              'The link is stored in another column, not questions_url. Mobile app expects questions_url.',
            fixLabel: 'Sync URL to questions_url',
            item: auditItem,
            patch: {
              questions_url: primaryUrl,
              file_url: primaryUrl,
              download_url: primaryUrl,
            },
          });
        }

        if (ct === 'short_note' && !pUrl && primaryUrl) {
          issues.push({
            id: `${auditItem.id}:missing_pdf_url`,
            issueType: 'missing_pdf_url',
            severity: 'high',
            title: 'Missing pdf_url field',
            reason:
              'Short note link is missing from pdf_url. Syncing ensures the mobile PDF viewer finds it.',
            fixLabel: 'Sync URL to pdf_url',
            item: auditItem,
            patch: {
              pdf_url: primaryUrl,
              file_url: primaryUrl,
            },
          });
        }

        const subjectLower = subject.toLowerCase().trim();
        if (subjectLower.includes('citizen')) {
          issues.push({
            id: `${auditItem.id}:civics_subject_name`,
            issueType: 'civics_subject_name',
            severity: 'high',
            title: `Wrong subject "${subject}" → should be "Civics"`,
            reason:
              'There is no "Citizenship" subject in this app. Rename to "Civics" so it matches the curriculum and mobile app.',
            fixLabel: 'Rename to Civics',
            item: auditItem,
            patch: {
              subject: 'Civics',
            },
          });
        }

        if (
          subjectLower !== 'ict' &&
          (subjectLower.includes('information tech') ||
            subjectLower.includes('info tech') ||
            subjectLower.includes('info_tech') ||
            subjectLower.includes('info-tech') ||
            subjectLower === 'it' ||
            subjectLower.includes('computer'))
        ) {
          issues.push({
            id: `${auditItem.id}:ict_subject_name`,
            issueType: 'ict_subject_name',
            severity: 'high',
            title: `Wrong subject "${subject}" → should be "ICT"`,
            reason:
              'There is no "Information Technology" subject in this app. Rename to "ICT" so it matches the curriculum and mobile app.',
            fixLabel: 'Rename to ICT',
            item: auditItem,
            patch: {
              subject: 'ICT',
            },
          });
        }

        if (ct === 'entrance_json' && grade === 12 && stream.toLowerCase() === 'general') {
          const sl = normSubj;
          const expectedStream = ['physics', 'chemistry', 'biology', 'agriculture'].includes(sl)
            ? 'Natural'
            : ['history', 'geography', 'economics'].includes(sl)
              ? 'Social'
              : null;
          if (expectedStream) {
            issues.push({
              id: `${auditItem.id}:entrance_stream_mismatch`,
              issueType: 'entrance_stream_mismatch',
              severity: 'medium',
              title: `Stream set to "General" instead of "${expectedStream}"`,
              reason: `entrance_exam_service.dart filters Grade 12 ${subject} by stream "${expectedStream}".`,
              fixLabel: `Set stream to ${expectedStream}`,
              item: auditItem,
              patch: {
                stream: expectedStream,
              },
            });
          }
        }

        if (
          (ct === 'question_json' || ct === 'entrance_json' || ct === 'short_note') &&
          !auditItem.is_active
        ) {
          issues.push({
            id: `${auditItem.id}:inactive_item`,
            issueType: 'inactive_item',
            severity: 'medium',
            title: 'Hidden from mobile app (is_active = false)',
            reason: 'Students cannot see this link until it is set to Active.',
            fixLabel: 'Set Active',
            item: auditItem,
            patch: {
              is_active: true,
            },
          });
        }
      }

      const duplicateGroups = Array.from(groupMap.values())
        .filter((g) => g.items.length >= 2)
        .map((g) => {
          // Pick best record to keep: active first, then has description/count, then newest updated_at
          const sorted = [...g.items].sort((a, b) => {
            if (a.is_active !== b.is_active) return a.is_active ? -1 : 1;
            const aHasDesc = a.description ? 1 : 0;
            const bHasDesc = b.description ? 1 : 0;
            if (aHasDesc !== bHasDesc) return bHasDesc - aHasDesc;
            const aTime = Date.parse(a.updated_at || a.created_at || '') || 0;
            const bTime = Date.parse(b.updated_at || b.created_at || '') || 0;
            return bTime - aTime;
          });
          const recommendedKeepId = sorted[0].id;
          const extraIds = sorted.slice(1).map((x) => x.id);
          return {
            ...g,
            count: sorted.length,
            recommendedKeepId,
            extraIds,
            items: sorted,
          };
        })
        .sort((a, b) => {
          const order: Record<string, number> = {
            short_note: 0,
            question_json: 1,
            entrance_json: 2,
            video: 3,
          };
          const oa = order[a.content_type] ?? 9;
          const ob = order[b.content_type] ?? 9;
          return (
            oa - ob ||
            a.grade - b.grade ||
            a.subject.localeCompare(b.subject) ||
            a.unit_number - b.unit_number
          );
        });

      const summary = {
        totalRows: rawRows.length,
        duplicateGroupCount: duplicateGroups.length,
        totalExtraDuplicates: duplicateGroups.reduce((sum, g) => sum + g.extraIds.length, 0),
        shortNoteDuplicateGroups: duplicateGroups.filter(
          (g) => g.content_type === 'short_note'
        ).length,
        questionDuplicateGroups: duplicateGroups.filter(
          (g) => g.content_type === 'question_json'
        ).length,
        entranceDuplicateGroups: duplicateGroups.filter(
          (g) => g.content_type === 'entrance_json'
        ).length,
        videoDuplicateGroups: duplicateGroups.filter((g) => g.content_type === 'video')
          .length,
        issueCount: issues.length,
      };

      res.json({
        configured: true,
        demoMode: !supabase,
        summary,
        duplicateGroups,
        issues: issues.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'high' ? -1 : 1)),
      });
    }
  );

  app.post(
    '/api/content-audit/fix',
    requireAdminAuth,
    requireModuleAccess('questions'),
    async (req: Request, res: Response) => {
      const action = String(req.body?.action || '').trim();
      const supabase = getSupabase();

      if (action === 'delete_ids') {
        const rawIds: unknown[] = Array.isArray(req.body?.ids) ? req.body.ids : [];
        const ids = Array.from(
          new Set(
            rawIds
              .map((v) =>
                typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''
              )
              .filter((v) => v.length > 0 && v.length <= 128)
          )
        ).slice(0, 500);

        if (ids.length === 0) {
          res.status(400).json({error: 'No duplicate IDs provided.'});
          return;
        }

        if (!supabase) {
          const idSet = new Set(ids);
          sampleStore.contents = sampleStore.contents.filter((c) => !idSet.has(c.id));
          res.json({ok: true, demoMode: true, deletedCount: ids.length, deletedIds: ids});
          return;
        }

        try {
          const chunkSize = 100;
          let deletedCount = 0;
          for (let i = 0; i < ids.length; i += chunkSize) {
            const chunk = ids.slice(i, i + chunkSize);
            const {data, error} = await supabase
              .from('learning_contents')
              .delete()
              .in('id', chunk)
              .in('content_type', ['short_note', 'question_json', 'entrance_json', 'video'])
              .select('id');
            if (error) throw error;
            deletedCount += Array.isArray(data) ? data.length : 0;
          }
          invalidateQuestionDataCaches();
          res.json({ok: true, deletedCount: deletedCount || ids.length, deletedIds: ids});
        } catch (err) {
          res.status(502).json({
            error: formatServerError(err, 'Failed to delete duplicate links from Supabase.'),
          });
        }
        return;
      }

      if (action === 'fix_issues') {
        const rawFixes: unknown[] = Array.isArray(req.body?.fixes) ? req.body.fixes : [];
        const allowedPatchKeys = new Set([
          'content_type',
          'questions_url',
          'pdf_url',
          'file_url',
          'download_url',
          'stream',
          'subject',
          'is_active',
        ]);
        const cleanFixes = rawFixes
          .filter((f): f is {id: string; patch: Record<string, unknown>} => {
            return Boolean(
              f &&
                typeof f === 'object' &&
                typeof (f as {id?: unknown}).id === 'string' &&
                (f as {patch?: unknown}).patch &&
                typeof (f as {patch?: unknown}).patch === 'object'
            );
          })
          .slice(0, 200)
          .map((f) => {
            const safePatch: Record<string, unknown> = {
              updated_at: new Date().toISOString(),
            };
            for (const [k, v] of Object.entries(f.patch)) {
              if (!allowedPatchKeys.has(k)) continue;
              if (
                k === 'content_type' &&
                !['short_note', 'question_json', 'entrance_json', 'video'].includes(String(v))
              ) {
                continue;
              }
              if (
                (k === 'questions_url' || k === 'pdf_url' || k === 'file_url' || k === 'download_url') &&
                typeof v === 'string'
              ) {
                const safe = isSafeExternalJsonUrl(v) || validateSafeHttpsUrl(v);
                if (!safe) continue;
                safePatch[k] = safe;
                continue;
              }
              safePatch[k] = v;
            }
            return {id: f.id.trim(), patch: safePatch};
          })
          .filter((f) => f.id && Object.keys(f.patch).length > 1);

        if (cleanFixes.length === 0) {
          res.status(400).json({error: 'No valid fixes provided.'});
          return;
        }

        if (!supabase) {
          for (const fix of cleanFixes) {
            const idx = sampleStore.contents.findIndex((c) => c.id === fix.id);
            if (idx !== -1) {
              sampleStore.contents[idx] = normalizeContentRow({
                ...(sampleStore.contents[idx] as unknown as Record<string, unknown>),
                ...fix.patch,
              });
            }
          }
          res.json({ok: true, demoMode: true, fixedCount: cleanFixes.length});
          return;
        }

        try {
          let fixedCount = 0;
          await mapInBatches(cleanFixes, 6, async (fix) => {
            const {error} = await supabase
              .from('learning_contents')
              .update(fix.patch)
              .eq('id', fix.id);
            if (!error) fixedCount += 1;
          });
          invalidateQuestionDataCaches();
          res.json({ok: true, fixedCount});
        } catch (err) {
          res.status(502).json({
            error: formatServerError(err, 'Failed to apply mobile compatibility fixes.'),
          });
        }
        return;
      }

      res.status(400).json({error: 'Unsupported audit action.'});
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

        const supabase = getSupabase();
        const meta = inferMetaFromPath(sourceFile);
        const contentType: 'question_json' | 'entrance_json' =
          meta.fileKind === 'entrance_json' || extracted.exam > extracted.practice
            ? 'entrance_json'
            : 'question_json';
        const grade = meta.grade || extracted.items[0]?.grade || 12;
        const subject = meta.subject || extracted.items[0]?.subject || 'General';
        const unitNumber = meta.unit_number || extracted.items[0]?.unit || 1;
        const partNumber = meta.part_number || 1;
        const title = `Grade ${grade} ${subject} Unit ${unitNumber}${
          partNumber > 1 ? ` Part ${partNumber}` : ''
        } ${contentType === 'entrance_json' ? 'Entrance Exam' : 'Questions'}`;

        const savedPack = await upsertQuestionPackRecord(supabase, {
          title,
          grade,
          subject,
          unit_number: unitNumber,
          part_number: partNumber,
          stream: extracted.items[0]?.stream || 'General',
          content_type: contentType,
          fileUrl: safeUrl,
          total: extracted.total,
          practice: extracted.practice,
          exam: extracted.exam,
        });

        invalidateHfJsonCache(safeUrl);

        res.status(201).json({
          ok: true,
          sourceFile,
          inserted: extracted.total,
          total: extracted.total,
          practice: extracted.practice,
          exam: extracted.exam,
          pack: savedPack,
          storage: supabase ? 'learning_contents' : 'demo',
        });
      } catch (err) {
        const msg = formatServerError(
          err,
          'Failed to link Hugging Face JSON into learning_contents.'
        );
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
      const cleanPath = sanitizeHfJsonPath(rawPath);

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
      for (const r of rawItems.slice(0, 2500)) {
        if (!r || typeof r !== 'object') continue;
        const checked = validateQuestionPayload(
          r as Record<string, unknown>,
          'practice',
          cleanPath
        );
        if (checked.item) validItems.push(checked.item);
      }

      const commitMsg =
        typeof req.body?.commitMessage === 'string' && req.body.commitMessage.trim()
          ? req.body.commitMessage.trim().slice(0, 140)
          : `Update ${cleanPath} (${validItems.length} questions) from Ethio Concept Admin`;

      try {
        const commitRes = await commitQuestionPackToHf(
          repo,
          cleanPath,
          validItems,
          hfToken,
          commitMsg
        );
        if (!commitRes.ok || !commitRes.fileUrl) {
          res.status(502).json({
            error: commitRes.error || 'Hugging Face commit failed.',
          });
          return;
        }

        const commitData = {commitUrl: commitRes.commitUrl};
        const fileUrl = commitRes.fileUrl;
        const practice = {length: commitRes.practice};
        const exam = {length: commitRes.exam};

        // Automatically link/update the pushed JSON inside public.learning_contents
        const meta = inferMetaFromPath(cleanPath);
        const contentType: 'question_json' | 'entrance_json' =
          meta.fileKind === 'entrance_json' || exam.length > practice.length
            ? 'entrance_json'
            : 'question_json';
        const grade = meta.grade || validItems[0]?.grade || 12;
        const subject = meta.subject || validItems[0]?.subject || 'General';
        const unitNumber = meta.unit_number || validItems[0]?.unit || 1;
        const savedPack = await upsertQuestionPackRecord(supabase, {
          contentId:
            typeof req.body?.content_id === 'string' && req.body.content_id.trim()
              ? req.body.content_id.trim()
              : null,
          title:
            typeof req.body?.title === 'string' && req.body.title.trim()
              ? req.body.title.trim()
              : `Grade ${grade} ${subject} Unit ${unitNumber} ${
                  contentType === 'entrance_json' ? 'Entrance Exam' : 'Questions'
                }`,
          grade,
          subject,
          unit_number: unitNumber,
          stream: validItems[0]?.stream || 'General',
          content_type: contentType,
          fileUrl,
          total: validItems.length,
          practice: practice.length,
          exam: exam.length,
        });

        res.json({
          ok: true,
          repo,
          path: cleanPath,
          total: validItems.length,
          practice: practice.length,
          exam: exam.length,
          fileUrl,
          pack: savedPack,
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
            const rowStream = row.exam_12_stream || row.stream || st?.stream || null;
            const score = Number(row.exam_12_score ?? row.score_percentage ?? row.exam_average_score ?? 0);
            const correct = Number(row.exam_12_correct_count ?? row.correct_count ?? 0);
            const total = Number(row.exam_12_total_questions ?? row.total_questions ?? 0);
            const timeSec = Number(row.exam_12_time_seconds ?? row.time_spent_seconds ?? 0);
            return {
              id: String(row.id),
              student_id: row.student_id ? String(row.student_id) : null,
              student_name: row.student_name || st?.full_name || 'Unknown Student',
              student_phone: row.student_phone || st?.phone_number || '',
              stream: rowStream,
              grade: row.grade ?? st?.grade ?? 12,
              subject: String(row.subject || 'General'),
              score_percentage: score,
              correct_count: correct,
              total_questions: total,
              time_spent_seconds: timeSec,
              created_at: String(
                row.exam_12_updated_at || row.last_activity_at || row.updated_at || row.created_at || ''
              ),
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
      const items = (data || []).map((row) => {
        const rec = row as Record<string, unknown>;
        return {
          id: String(rec.id ?? ''),
          student_id: rec.student_id ? String(rec.student_id) : null,
          student_name: String(rec.student_name || rec.author_name || 'Student'),
          student_phone: String(rec.student_phone || rec.author_phone || ''),
          grade: rec.grade !== undefined && rec.grade !== null && rec.grade !== '' ? Number(rec.grade) : null,
          subject: rec.subject ? String(rec.subject) : null,
          unit_number: rec.unit_number ? Number(rec.unit_number) : null,
          question_id: rec.question_id ? String(rec.question_id) : null,
          reason: String(rec.report_reason || rec.reason || rec.title || rec.type || 'Report'),
          details:
            typeof rec.description === 'string' && rec.description.trim()
              ? rec.description.trim()
              : typeof rec.message === 'string' && rec.message.trim()
                ? rec.message.trim()
                : typeof rec.details === 'string' && rec.details.trim()
                  ? rec.details.trim()
                  : null,
          status: String(rec.status || 'pending'),
          created_at: String(rec.created_at || ''),
        };
      });
      res.json({configured: true, demoMode: false, items});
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
      if (!id || !['pending', 'open', 'in_review', 'resolved'].includes(status)) {
        res.status(400).json({
          error: 'Valid id and status (pending, open, in_review, resolved) required.',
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

  app.get(
    '/api/playstore/overview',
    requireAdminAuth,
    requireModuleAccess('playstore'),
    async (_req: Request, res: Response) => {
      const checkedAt = new Date().toISOString();
      const packageName = getGooglePlayPackageName();
      const serviceAccount = parseGooglePlayServiceAccount();
      const gcsBucket = getGooglePlayBucketName();
      const storeUrl = packageName
        ? `https://play.google.com/store/apps/details?id=${encodeURIComponent(packageName)}`
        : null;

      if (!packageName || !serviceAccount) {
        res.json({
          configured: false,
          packageName: packageName || null,
          hasServiceAccount: Boolean(serviceAccount),
          hasGcsBucket: Boolean(gcsBucket),
          storeUrl,
          checkedAt,
        });
        return;
      }

      const warnings: string[] = [];
      let reviews: Array<{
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
        developerReply?: {text: string; lastModified: string | null} | null;
      }> = [];
      let tracks: Array<{
        track: string;
        releases: Array<{
          name: string;
          status: string;
          versionCodes: string[];
          userFraction?: number | null;
          releaseNotes: Array<{language: string; text: string}>;
        }>;
      }> = [];
      let listing: {
        language: string;
        title: string;
        shortDescription: string;
        fullDescription: string;
      } | null = null;
      let installs: Array<{
        date: string;
        dailyDeviceInstalls: number;
        dailyUserInstalls: number;
        dailyUserUninstalls: number;
        activeDeviceInstalls: number;
        totalUserInstalls: number;
      }> = [];
      let reportMonth: string | null = null;

      const baseUrl = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(
        packageName
      )}`;

      try {
        const playToken = await getGooglePlayAccessToken(
          serviceAccount,
          'https://www.googleapis.com/auth/androidpublisher'
        );
        const authHeaders = {Authorization: `Bearer ${playToken}`};

        // 1. Reviews (best effort)
        try {
          const revRes = await fetch(`${baseUrl}/reviews?maxResults=100`, {
            headers: authHeaders,
          });
          if (!revRes.ok) {
            warnings.push(
              `Could not load reviews (HTTP ${revRes.status}). Ensure "Reply to reviews" permission is enabled.`
            );
          } else {
            const revJson = (await revRes.json()) as {
              reviews?: Array<{
                reviewId?: string;
                authorName?: string;
                comments?: Array<{
                  userComment?: {
                    text?: string;
                    lastModified?: {seconds?: string};
                    starRating?: number;
                    reviewerLanguage?: string;
                    device?: string;
                    androidOsVersion?: number;
                    appVersionCode?: number;
                    appVersionName?: string;
                    thumbsUpCount?: number;
                    thumbsDownCount?: number;
                  };
                  developerComment?: {
                    text?: string;
                    lastModified?: {seconds?: string};
                  };
                }>;
              }>;
            };
            const rawList = Array.isArray(revJson.reviews) ? revJson.reviews : [];
            reviews = rawList
              .map((r) => {
                const comments = Array.isArray(r.comments) ? r.comments : [];
                const user = comments.find((c) => c.userComment)?.userComment;
                const dev = comments.find((c) => c.developerComment)
                  ?.developerComment;
                const rawText = String(user?.text || '').trim();
                const parts = rawText.includes('\t')
                  ? rawText.split('\t')
                  : [rawText];
                const title =
                  parts.length > 1 ? parts[0].trim() || null : null;
                const bodyText =
                  parts.length > 1 ? parts.slice(1).join(' ').trim() : rawText;

                return {
                  reviewId: String(r.reviewId || '').trim(),
                  authorName: String(r.authorName || 'Google Play User').trim(),
                  starRating: Math.min(
                    5,
                    Math.max(1, Number(user?.starRating || 0) || 1)
                  ),
                  title,
                  text: bodyText,
                  language: user?.reviewerLanguage || null,
                  appVersionName: user?.appVersionName || null,
                  appVersionCode:
                    typeof user?.appVersionCode === 'number'
                      ? user.appVersionCode
                      : null,
                  device: user?.device || null,
                  androidOsVersion:
                    typeof user?.androidOsVersion === 'number'
                      ? user.androidOsVersion
                      : null,
                  thumbsUpCount: Number(user?.thumbsUpCount || 0),
                  thumbsDownCount: Number(user?.thumbsDownCount || 0),
                  lastModified: secondsToIso(user?.lastModified?.seconds),
                  developerReply: dev?.text
                    ? {
                        text: String(dev.text).trim(),
                        lastModified: secondsToIso(dev.lastModified?.seconds),
                      }
                    : null,
                };
              })
              .filter((r) => r.reviewId.length > 0);
          }
        } catch (err) {
          warnings.push(
            formatServerError(err, 'Failed to retrieve Play Store reviews.')
          );
        }

        // 2. Temporary Edit to read Release Tracks & Store Listing
        let editId: string | null = null;
        try {
          const editRes = await fetch(`${baseUrl}/edits`, {
            method: 'POST',
            headers: {...authHeaders, 'Content-Type': 'application/json'},
            body: JSON.stringify({}),
          });
          if (!editRes.ok) {
            warnings.push(
              `Could not read release tracks or listing (HTTP ${editRes.status}). Check app access permissions in Play Console.`
            );
          } else {
            const editJson = (await editRes.json()) as {id?: string};
            editId = typeof editJson.id === 'string' ? editJson.id : null;
          }

          if (editId) {
            const [tracksRes, listingsRes] = await Promise.all([
              fetch(`${baseUrl}/edits/${encodeURIComponent(editId)}/tracks`, {
                headers: authHeaders,
              }),
              fetch(`${baseUrl}/edits/${encodeURIComponent(editId)}/listings`, {
                headers: authHeaders,
              }),
            ]);

            if (tracksRes.ok) {
              const tracksJson = (await tracksRes.json()) as {
                tracks?: Array<{
                  track?: string;
                  releases?: Array<{
                    name?: string;
                    status?: string;
                    versionCodes?: string[];
                    userFraction?: number;
                    releaseNotes?: Array<{language?: string; text?: string}>;
                  }>;
                }>;
              };
              const order = ['production', 'beta', 'alpha', 'internal'];
              tracks = (tracksJson.tracks || [])
                .map((t) => ({
                  track: String(t.track || 'unknown'),
                  releases: (t.releases || []).map((rel) => ({
                    name: String(
                      rel.name ||
                        (rel.versionCodes && rel.versionCodes[0]) ||
                        'Release'
                    ),
                    status: String(rel.status || 'unknown'),
                    versionCodes: Array.isArray(rel.versionCodes)
                      ? rel.versionCodes.map(String)
                      : [],
                    userFraction:
                      typeof rel.userFraction === 'number'
                        ? rel.userFraction
                        : null,
                    releaseNotes: Array.isArray(rel.releaseNotes)
                      ? rel.releaseNotes.map((n) => ({
                          language: String(n.language || 'en-US'),
                          text: String(n.text || ''),
                        }))
                      : [],
                  })),
                }))
                .sort((a, b) => {
                  const ai = order.indexOf(a.track);
                  const bi = order.indexOf(b.track);
                  return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
                });
            }

            if (listingsRes.ok) {
              const listingsJson = (await listingsRes.json()) as {
                listings?: Array<{
                  language?: string;
                  title?: string;
                  shortDescription?: string;
                  fullDescription?: string;
                }>;
              };
              const list = listingsJson.listings || [];
              const preferred =
                list.find((l) => l.language === 'en-US') ||
                list.find((l) => l.language?.startsWith('en')) ||
                list[0];
              if (preferred) {
                listing = {
                  language: String(preferred.language || 'en-US'),
                  title: String(preferred.title || ''),
                  shortDescription: String(preferred.shortDescription || ''),
                  fullDescription: String(preferred.fullDescription || ''),
                };
              }
            }
          }
        } catch (err) {
          warnings.push(
            formatServerError(err, 'Failed to load release tracks & listing.')
          );
        } finally {
          if (editId) {
            fetch(`${baseUrl}/edits/${encodeURIComponent(editId)}`, {
              method: 'DELETE',
              headers: authHeaders,
            }).catch(() => {});
          }
        }

        // 3. Optional GCS Install Reports (official Play Console monthly CSV exports)
        if (gcsBucket) {
          try {
            const storageToken = await getGooglePlayAccessToken(
              serviceAccount,
              'https://www.googleapis.com/auth/devstorage.read_only'
            );
            const prefix = `stats/installs/installs_${packageName}_`;
            const listUrl = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(
              gcsBucket
            )}/o?prefix=${encodeURIComponent(prefix)}`;
            const listRes = await fetch(listUrl, {
              headers: {Authorization: `Bearer ${storageToken}`},
            });
            if (!listRes.ok) {
              warnings.push(
                `Could not read install CSV bucket "${gcsBucket}" (HTTP ${listRes.status}). Grant Storage Object Viewer to the service account.`
              );
            } else {
              const listJson = (await listRes.json()) as {
                items?: Array<{name?: string}>;
              };
              const overviewFiles = (listJson.items || [])
                .map((it) => String(it.name || ''))
                .filter((name) => /_\d{6}_overview\.csv$/i.test(name))
                .sort();
              const latestFiles = overviewFiles.slice(-2);
              if (latestFiles.length > 0) {
                const lastFile = latestFiles[latestFiles.length - 1];
                const ymMatch = lastFile.match(/_(\d{4})(\d{2})_overview\.csv$/i);
                reportMonth = ymMatch ? `${ymMatch[1]}-${ymMatch[2]}` : null;

                const byDate = new Map<
                  string,
                  {
                    date: string;
                    dailyDeviceInstalls: number;
                    dailyUserInstalls: number;
                    dailyUserUninstalls: number;
                    activeDeviceInstalls: number;
                    totalUserInstalls: number;
                  }
                >();
                for (const fileName of latestFiles) {
                  const objUrl = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(
                    gcsBucket
                  )}/o/${encodeURIComponent(fileName)}?alt=media`;
                  const objRes = await fetch(objUrl, {
                    headers: {Authorization: `Bearer ${storageToken}`},
                  });
                  if (!objRes.ok) continue;
                  const buf = Buffer.from(await objRes.arrayBuffer());
                  for (const row of parsePlayInstallCsv(buf)) {
                    byDate.set(row.date, row);
                  }
                }
                installs = Array.from(byDate.values())
                  .sort((a, b) => a.date.localeCompare(b.date))
                  .slice(-60);
              }
            }
          } catch (err) {
            warnings.push(
              formatServerError(
                err,
                'Failed to read Google Play install statistics CSV.'
              )
            );
          }
        }

        const starDistribution: Record<string, number> = {
          '5': 0,
          '4': 0,
          '3': 0,
          '2': 0,
          '1': 0,
        };
        let ratingSum = 0;
        let repliedCount = 0;
        for (const r of reviews) {
          starDistribution[String(r.starRating)] =
            (starDistribution[String(r.starRating)] || 0) + 1;
          ratingSum += r.starRating;
          if (r.developerReply) repliedCount++;
        }

        const prodTrack = tracks.find((t) => t.track === 'production');
        const latestProd = prodTrack?.releases?.[0] || null;
        const lastInstallPoint =
          installs.length > 0 ? installs[installs.length - 1] : null;
        const last30 = installs.slice(-30);

        res.json({
          configured: true,
          packageName,
          hasServiceAccount: true,
          hasGcsBucket: Boolean(gcsBucket),
          storeUrl,
          checkedAt,
          warnings,
          summary: {
            averageRating:
              reviews.length > 0
                ? Number((ratingSum / reviews.length).toFixed(2))
                : null,
            totalReviews: reviews.length,
            repliedCount,
            unrepliedCount: reviews.length - repliedCount,
            starDistribution,
            latestProductionVersion: latestProd?.name || null,
            latestProductionStatus: latestProd?.status || null,
            latestProductionRollout:
              typeof latestProd?.userFraction === 'number'
                ? latestProd.userFraction
                : null,
            totalUserInstalls: lastInstallPoint
              ? lastInstallPoint.totalUserInstalls
              : null,
            activeDeviceInstalls: lastInstallPoint
              ? lastInstallPoint.activeDeviceInstalls
              : null,
            last30dUserInstalls:
              last30.length > 0
                ? last30.reduce((sum, p) => sum + p.dailyUserInstalls, 0)
                : null,
            last30dUninstalls:
              last30.length > 0
                ? last30.reduce((sum, p) => sum + p.dailyUserUninstalls, 0)
                : null,
            reportMonth,
          },
          listing,
          tracks,
          reviews,
          installs,
        });
      } catch (err) {
        const msg = formatServerError(
          err,
          'Failed to connect to Google Play Developer API.'
        );
        res.status(502).json({
          configured: true,
          packageName,
          hasServiceAccount: true,
          hasGcsBucket: Boolean(gcsBucket),
          storeUrl,
          checkedAt,
          error: msg,
        });
      }
    }
  );

  app.post(
    '/api/playstore/reviews/:reviewId/reply',
    requireAdminAuth,
    requireModuleAccess('playstore'),
    async (req: Request, res: Response) => {
      const reviewId = String(req.params.reviewId || '').trim();
      const replyText = String(req.body?.replyText || '').trim();

      if (!PLAY_REVIEW_ID_RE.test(reviewId)) {
        res.status(400).json({error: 'Invalid review ID.'});
        return;
      }
      if (!replyText || replyText.length > 350) {
        res.status(400).json({
          error: 'Reply text must be between 1 and 350 characters.',
        });
        return;
      }

      const packageName = getGooglePlayPackageName();
      const serviceAccount = parseGooglePlayServiceAccount();
      if (!packageName || !serviceAccount) {
        res.status(400).json({
          error: 'Google Play Store integration is not configured on the server.',
        });
        return;
      }

      try {
        const playToken = await getGooglePlayAccessToken(
          serviceAccount,
          'https://www.googleapis.com/auth/androidpublisher'
        );
        const replyUrl = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(
          packageName
        )}/reviews/${encodeURIComponent(reviewId)}:reply`;
        const replyRes = await fetch(replyUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${playToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({replyText}),
        });

        if (!replyRes.ok) {
          let detail = `HTTP ${replyRes.status}`;
          try {
            const errJson = (await replyRes.json()) as {
              error?: {message?: string};
            };
            if (errJson?.error?.message) detail = errJson.error.message;
          } catch {
            // ignore
          }
          res.status(502).json({error: `Failed to post reply: ${detail}`});
          return;
        }

        const data = (await replyRes.json()) as {
          result?: {
            replyText?: string;
            lastEdited?: {seconds?: string};
          };
        };

        res.json({
          ok: true,
          reviewId,
          replyText: String(data.result?.replyText || replyText),
          lastModified: secondsToIso(data.result?.lastEdited?.seconds) || new Date().toISOString(),
        });
      } catch (err) {
        const msg = formatServerError(
          err,
          'Failed to send reply to Google Play review.'
        );
        res.status(502).json({error: msg});
      }
    }
  );

  return app;
}
