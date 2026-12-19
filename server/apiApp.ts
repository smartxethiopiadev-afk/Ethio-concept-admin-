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

// Ephemeral HMAC key fallback so secrets are never hardcoded
const SESSION_SECRET =
  process.env.JWT_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

// In-memory first-run claimed password hash (used only when ADMIN_SECRET_PASSWORD is unset)
let claimedCredential: {salt: string; hash: string} | null = null;

// In-memory sample data store (used only when Supabase secrets are not configured)
let sampleStore: SampleStore = createInitialSampleStore();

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
  return (process.env.ADMIN_SECRET_PASSWORD || '').trim();
}

function getIntegrationsStatus() {
  const supabaseUrl = (process.env.SUPABASE_URL || '').trim();
  const supabaseKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const tgToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const hfToken = (process.env.HF_TOKEN || '').trim();
  return {
    supabase: Boolean(supabaseUrl && supabaseKey),
    telegram: Boolean(tgToken),
    huggingface: Boolean(hfToken),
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

function signToken(): {token: string; expiresAt: number} {
  const expiresAt = Date.now() + TOKEN_TTL_MS;
  const payloadObj = {
    sub: 'ethio-concept-admin',
    iat: Date.now(),
    exp: expiresAt,
    jti: crypto.randomBytes(12).toString('hex'),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');
  return {token: `${payloadB64}.${sig}`, expiresAt};
}

function verifyToken(token: string): {valid: boolean; expiresAt?: number} {
  const parts = token.split('.');
  if (parts.length !== 2) return {valid: false};
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return {valid: false};

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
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
    ) as {exp?: number};
    if (typeof parsed.exp !== 'number' || parsed.exp <= Date.now()) {
      return {valid: false};
    }
    return {valid: true, expiresAt: parsed.exp};
  } catch {
    return {valid: false};
  }
}

function requireAdminAuth(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({error: 'Authentication required.'});
    return;
  }
  const token = authHeader.slice(7).trim();
  const check = verifyToken(token);
  if (!check.valid) {
    res.status(401).json({error: 'Session expired or invalid.'});
    return;
  }
  next();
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
  // Authentication & Setup Status
  // ------------------------------------------------------------------
  app.get('/api/auth/status', (_req: Request, res: Response) => {
    const integrations = getIntegrationsStatus();
    res.json({
      hasEnvPassword: Boolean(getAdminEnvPassword()),
      isClaimed: Boolean(claimedCredential),
      demoMode: !integrations.supabase,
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
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(password, salt, 64).toString('hex');
    claimedCredential = {salt, hash};
    const {token, expiresAt} = signToken();
    res.status(201).json({token, expiresAt});
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(ip)) {
      res.status(429).json({
        error: 'Too many failed attempts. Please wait 15 minutes and try again.',
      });
      return;
    }
    const password =
      typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password) {
      res.status(400).json({error: 'Password is required.'});
      return;
    }

    const envPw = getAdminEnvPassword();
    let valid = false;

    if (envPw) {
      valid = timingSafePasswordMatch(password, envPw);
    } else if (claimedCredential) {
      const derived = crypto.scryptSync(password, claimedCredential.salt, 64);
      const stored = Buffer.from(claimedCredential.hash, 'hex');
      valid =
        derived.length === stored.length &&
        crypto.timingSafeEqual(derived, stored);
    } else {
      res.status(409).json({
        error: 'Initial admin password setup has not been completed yet.',
      });
      return;
    }

    if (!valid) {
      recordFailedAttempt(ip);
      res.status(401).json({error: 'Invalid administrator password.'});
      return;
    }

    clearFailedAttempts(ip);
    const {token, expiresAt} = signToken();
    res.json({token, expiresAt});
  });

  // Preview-only demo sign-in (strictly disabled once ADMIN_SECRET_PASSWORD or SUPABASE credentials are configured)
  app.post('/api/auth/demo', (_req: Request, res: Response) => {
    const integrations = getIntegrationsStatus();
    if (getAdminEnvPassword() || integrations.supabase) {
      res.status(403).json({
        error: 'Demo preview sign-in is disabled when production secrets are configured.',
      });
      return;
    }
    const {token, expiresAt} = signToken();
    res.json({token, expiresAt, demoMode: true});
  });

  app.get('/api/auth/me', requireAdminAuth, (req: Request, res: Response) => {
    const token = req.headers.authorization!.slice(7).trim();
    const check = verifyToken(token);
    const integrations = getIntegrationsStatus();
    res.json({
      authenticated: true,
      expiresAt: check.expiresAt,
      demoMode: !integrations.supabase,
      integrations,
    });
  });

  // Reset sample preview data
  app.post('/api/demo/reset', requireAdminAuth, (_req: Request, res: Response) => {
    if (getSupabase()) {
      res.status(403).json({error: 'Cannot reset data in live database mode.'});
      return;
    }
    sampleStore = createInitialSampleStore();
    res.json({ok: true});
  });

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
        supabase
          .from('students')
          .select('id, created_at, package_expires_at, is_active'),
        supabase
          .from('payment_submissions')
          .select(
            'id, student_id, student_name, student_phone, amount, status, created_at, reviewed_at, telegram_file_id, receipt_image_url, package_name, duration_minutes, payment_method, transaction_ref, grade, stream'
          )
          .order('created_at', {ascending: false}),
        supabase
          .from('learning_contents')
          .select('id, content_type, is_active'),
      ]);

      if (studentsRes.error) throw studentsRes.error;
      if (paymentsRes.error) throw paymentsRes.error;
      if (contentsRes.error) throw contentsRes.error;

      res.json({
        configured: true,
        demoMode: false,
        missing: [],
        ...computeSummary(
          studentsRes.data || [],
          (paymentsRes.data || []) as unknown as Array<{
            id: string;
            amount: number;
            status: string;
            created_at: string;
            reviewed_at: string | null;
            [key: string]: unknown;
          }>,
          contentsRes.data || []
        ),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load stats.';
      res.status(502).json({error: msg});
    }
  });

  // ------------------------------------------------------------------
  // Deep Chart Analytics (/api/analytics)
  // ------------------------------------------------------------------
  app.get('/api/analytics', requireAdminAuth, async (req: Request, res: Response) => {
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
        supabase
          .from('students')
          .select('grade, stream, package_expires_at, created_at'),
        supabase
          .from('payment_submissions')
          .select('amount, status, payment_method, created_at, reviewed_at'),
        supabase.from('learning_contents').select('content_type, is_active'),
        supabase.from('student_progress').select('subject, score_percentage').limit(500),
      ]);

      if (studentsRes.error) throw studentsRes.error;
      if (paymentsRes.error) throw paymentsRes.error;
      if (contentsRes.error) throw contentsRes.error;

      res.json({
        configured: true,
        demoMode: false,
        analytics: computeAnalytics(
          studentsRes.data || [],
          paymentsRes.data || [],
          contentsRes.data || [],
          progressRes.data || []
        ),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to compute analytics.';
      res.status(502).json({error: msg});
    }
  });

  // ------------------------------------------------------------------
  // Payments & Dual-Source Receipt Proxy
  // ------------------------------------------------------------------
  app.get('/api/payments', requireAdminAuth, async (req: Request, res: Response) => {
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
        .order('created_at', {ascending: false})
        .limit(250);

      if (status && status !== 'all') {
        query = query.eq('status', status);
      }

      const {data, error} = await query;
      if (error) throw error;

      const rows = (data || []).filter((item) => {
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
      });

      res.json({configured: true, demoMode: false, items: rows});
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load payments.';
      res.status(502).json({error: msg});
    }
  });

  app.post(
    '/api/payments/:id/approve',
    requireAdminAuth,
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
        res.json({ok: true, demoMode: true, data: payment});
        return;
      }

      try {
        let rpcResult = await supabase.rpc('approve_payment_submission', {
          p_submission_id: id,
          p_duration_minutes: Math.round(durationMinutes),
        });

        if (
          rpcResult.error &&
          (rpcResult.error.code === 'PGRST202' ||
            rpcResult.error.message?.includes('Could not find the function'))
        ) {
          rpcResult = await supabase.rpc('approve_payment_submission', {
            submission_id: id,
            duration_minutes: Math.round(durationMinutes),
          });
        }

        if (rpcResult.error) throw rpcResult.error;
        res.json({ok: true, data: rpcResult.data});
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Failed to approve payment.';
        res.status(502).json({error: msg});
      }
    }
  );

  app.post(
    '/api/payments/:id/reject',
    requireAdminAuth,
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
        payment.status = 'rejected';
        payment.rejection_reason = reason;
        payment.reviewed_at = new Date().toISOString();
        res.json({ok: true, demoMode: true, data: payment});
        return;
      }

      try {
        let rpcResult = await supabase.rpc('reject_payment_submission', {
          p_submission_id: id,
          p_reason: reason,
        });

        if (
          rpcResult.error &&
          (rpcResult.error.code === 'PGRST202' ||
            rpcResult.error.message?.includes('Could not find the function'))
        ) {
          rpcResult = await supabase.rpc('reject_payment_submission', {
            submission_id: id,
            reason,
          });
        }

        if (rpcResult.error) throw rpcResult.error;
        res.json({ok: true, data: rpcResult.data});
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Failed to reject payment.';
        res.status(502).json({error: msg});
      }
    }
  );

  app.get(
    '/api/receipt-image',
    requireAdminAuth,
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
          err instanceof Error ? err.message : 'Error loading receipt image.';
        res.status(502).json({error: msg});
      }
    }
  );

  // ------------------------------------------------------------------
  // Students & Device Lock Management
  // ------------------------------------------------------------------
  app.get('/api/students', requireAdminAuth, async (req: Request, res: Response) => {
    const supabase = getSupabase();
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const grade = typeof req.query.grade === 'string' ? req.query.grade : 'all';
    const stream = typeof req.query.stream === 'string' ? req.query.stream : 'all';
    const status = typeof req.query.status === 'string' ? req.query.status : 'all';

    if (!supabase) {
      const items = sampleStore.students.filter((s) => {
        if (grade !== 'all' && String(s.grade) !== grade) return false;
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
      let query = supabase
        .from('students')
        .select(
          'id, full_name, phone_number, grade, stream, is_active, active_device_id, active_session_token, package_expires_at, pending_packages, created_at'
        )
        .order('created_at', {ascending: false})
        .limit(300);

      if (grade !== 'all' && /^\d+$/.test(grade)) {
        query = query.eq('grade', Number(grade));
      }
      if (stream !== 'all') {
        query = query.ilike('stream', stream);
      }
      if (status === 'active') {
        query = query.eq('is_active', true);
      } else if (status === 'suspended') {
        query = query.eq('is_active', false);
      }

      const {data, error} = await query;
      if (error) throw error;

      const items = (data || []).filter((s) => {
        if (!q) return true;
        return `${s.full_name || ''} ${s.phone_number || ''}`.toLowerCase().includes(q);
      });

      res.json({configured: true, demoMode: false, items});
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load students.';
      res.status(502).json({error: msg});
    }
  });

  app.post(
    '/api/students/:id/reset-device',
    requireAdminAuth,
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
        const {data, error} = await supabase
          .from('students')
          .update({active_session_token: null, active_device_id: null})
          .eq('id', id)
          .select()
          .single();
        if (error) throw error;
        res.json({ok: true, student: data});
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Failed to reset device lock.';
        res.status(502).json({error: msg});
      }
    }
  );

  app.post(
    '/api/students/:id/grant-package',
    requireAdminAuth,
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
        const {data, error} = await supabase
          .from('students')
          .update({package_expires_at: targetExpiresAt})
          .eq('id', id)
          .select()
          .single();
        if (error) throw error;
        res.json({ok: true, student: data});
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Failed to grant package.';
        res.status(502).json({error: msg});
      }
    }
  );

  app.patch(
    '/api/students/:id/status',
    requireAdminAuth,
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
        const {data, error} = await supabase
          .from('students')
          .update({is_active: isActive})
          .eq('id', id)
          .select()
          .single();
        if (error) throw error;
        res.json({ok: true, student: data});
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Failed to update student status.';
        res.status(502).json({error: msg});
      }
    }
  );

  // ------------------------------------------------------------------
  // Learning Content Inventory & Health Check
  // ------------------------------------------------------------------
  app.get('/api/contents', requireAdminAuth, async (req: Request, res: Response) => {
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
      const msg = err instanceof Error ? err.message : 'Failed to load contents.';
      res.status(502).json({error: msg});
    }
  });

  app.post('/api/contents', requireAdminAuth, async (req: Request, res: Response) => {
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
      const msg = err instanceof Error ? err.message : 'Failed to create content.';
      res.status(502).json({error: msg});
    }
  });

  app.patch(
    '/api/contents/:id',
    requireAdminAuth,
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
        const msg = err instanceof Error ? err.message : 'Failed to update content.';
        res.status(502).json({error: msg});
      }
    }
  );

  app.delete(
    '/api/contents/:id',
    requireAdminAuth,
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
        const msg = err instanceof Error ? err.message : 'Failed to delete content.';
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
          .order('score_percentage', {ascending: false})
          .order('time_spent_seconds', {ascending: true})
          .limit(300);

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
            .select('id, full_name, phone_number, stream, grade')
            .in('id', studentIds);
          for (const s of studentRows || []) {
            studentMap.set(String(s.id), {
              full_name: s.full_name || 'Student',
              phone_number: s.phone_number || '',
              stream: s.stream || null,
              grade: s.grade ?? null,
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
          err instanceof Error ? err.message : 'Failed to load leaderboard.';
        res.status(502).json({error: msg});
      }
    }
  );

  // ------------------------------------------------------------------
  // Feedback & Bug Reports
  // ------------------------------------------------------------------
  app.get('/api/feedback', requireAdminAuth, async (req: Request, res: Response) => {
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
      const msg = err instanceof Error ? err.message : 'Failed to load feedback.';
      res.status(502).json({error: msg});
    }
  });

  app.patch(
    '/api/feedback/:id',
    requireAdminAuth,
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
          err instanceof Error ? err.message : 'Failed to update feedback status.';
        res.status(502).json({error: msg});
      }
    }
  );

  return app;
}
