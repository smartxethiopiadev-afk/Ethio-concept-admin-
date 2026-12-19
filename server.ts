import 'dotenv/config';
import express from 'express';
import type {Request, Response, NextFunction} from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {createClient} from '@supabase/supabase-js';
import type {SupabaseClient} from '@supabase/supabase-js';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

// Ephemeral HMAC key fallback so secrets are never hardcoded
const SESSION_SECRET =
  process.env.JWT_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

// In-memory first-run claimed password hash (used only when ADMIN_SECRET_PASSWORD is unset)
let claimedCredential: {salt: string; hash: string} | null = null;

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
  if (!rec || now > rec.resetAt) {
    return true;
  }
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

function getMissingEnvVars(): string[] {
  const missing: string[] = [];
  if (!(process.env.SUPABASE_URL || '').trim()) missing.push('SUPABASE_URL');
  if (!(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim()) {
    missing.push('SUPABASE_SERVICE_ROLE_KEY');
  }
  return missing;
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
    if (parsed.protocol !== 'https:') return null;
    if (!parsed.hostname) return null;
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

async function createApp() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({limit: '1mb'}));

  // Strict same-origin / APP_URL CORS guard (no wildcard * on auth endpoints)
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    const appUrl = (process.env.APP_URL || '').trim();
    if (origin && appUrl) {
      try {
        const allowedOrigin = new URL(appUrl).origin;
        if (origin === allowedOrigin) {
          res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
          res.setHeader('Vary', 'Origin');
        }
      } catch {
        // ignore malformed APP_URL
      }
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
    res.json({
      hasEnvPassword: Boolean(getAdminEnvPassword()),
      isClaimed: Boolean(claimedCredential),
      integrations: getIntegrationsStatus(),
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

  app.get('/api/auth/me', requireAdminAuth, (req: Request, res: Response) => {
    const token = req.headers.authorization!.slice(7).trim();
    const check = verifyToken(token);
    res.json({
      authenticated: true,
      expiresAt: check.expiresAt,
      integrations: getIntegrationsStatus(),
    });
  });

  // ------------------------------------------------------------------
  // Dashboard Stats & Overview
  // ------------------------------------------------------------------
  app.get('/api/stats', requireAdminAuth, async (_req: Request, res: Response) => {
    const supabase = getSupabase();
    if (!supabase) {
      res.json({
        configured: false,
        missing: getMissingEnvVars(),
        stats: null,
        recentPending: [],
      });
      return;
    }

    try {
      const now = Date.now();
      const dayAgoIso = new Date(now - 24 * 60 * 60 * 1000).toISOString();
      const twelveHoursAgo = now - 12 * 60 * 60 * 1000;
      const startOfToday = new Date();
      startOfToday.setHours(0, 0, 0, 0);
      const todayIso = startOfToday.toISOString();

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

      const students = studentsRes.data || [];
      const payments = paymentsRes.data || [];
      const contents = contentsRes.data || [];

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

      res.json({
        configured: true,
        missing: [],
        stats: {
          totalStudents: students.length,
          newStudents24h,
          activeSubscriptions,
          freeOrExpiredTiers: Math.max(0, students.length - activeSubscriptions),
          pendingPayments,
          overduePayments12h,
          approvedPaymentsTotal,
          todayRevenueEtb,
          contentCounts,
        },
        recentPending,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load stats.';
      res.status(502).json({error: msg});
    }
  });

  // ------------------------------------------------------------------
  // Payments & Dual-Source Receipt Proxy
  // ------------------------------------------------------------------
  app.get('/api/payments', requireAdminAuth, async (req: Request, res: Response) => {
    const supabase = getSupabase();
    if (!supabase) {
      res.json({configured: false, missing: getMissingEnvVars(), items: []});
      return;
    }

    try {
      const status = typeof req.query.status === 'string' ? req.query.status : 'all';
      const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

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

      res.json({configured: true, items: rows});
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load payments.';
      res.status(502).json({error: msg});
    }
  });

  app.post(
    '/api/payments/:id/approve',
    requireAdminAuth,
    async (req: Request, res: Response) => {
      const supabase = getSupabase();
      if (!supabase) {
        res.status(503).json({error: 'Supabase credentials not configured.'});
        return;
      }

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

      try {
        let rpcResult = await supabase.rpc('approve_payment_submission', {
          p_submission_id: id,
          p_duration_minutes: Math.round(durationMinutes),
        });

        // Fallback if RPC parameters do not use p_ prefix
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
      const supabase = getSupabase();
      if (!supabase) {
        res.status(503).json({error: 'Supabase credentials not configured.'});
        return;
      }

      const id = String(req.params.id || '').trim();
      const reason =
        typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
      if (!id || !reason || reason.length > 500) {
        res.status(400).json({error: 'Valid rejection reason is required.'});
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
          if (!contentType.startsWith('image/') && contentType !== 'application/octet-stream') {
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
          // Support legacy raster base64 data URIs safely (block SVG/HTML)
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
    if (!supabase) {
      res.json({configured: false, missing: getMissingEnvVars(), items: []});
      return;
    }

    try {
      const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
      const grade = typeof req.query.grade === 'string' ? req.query.grade : 'all';
      const stream = typeof req.query.stream === 'string' ? req.query.stream : 'all';
      const status = typeof req.query.status === 'string' ? req.query.status : 'all';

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
        const hay = `${s.full_name || ''} ${s.phone_number || ''}`.toLowerCase();
        return hay.includes(q);
      });

      res.json({configured: true, items});
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load students.';
      res.status(502).json({error: msg});
    }
  });

  app.post(
    '/api/students/:id/reset-device',
    requireAdminAuth,
    async (req: Request, res: Response) => {
      const supabase = getSupabase();
      if (!supabase) {
        res.status(503).json({error: 'Supabase credentials not configured.'});
        return;
      }
      const id = String(req.params.id || '').trim();
      if (!id) {
        res.status(400).json({error: 'Student ID is required.'});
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
      const supabase = getSupabase();
      if (!supabase) {
        res.status(503).json({error: 'Supabase credentials not configured.'});
        return;
      }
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
      const supabase = getSupabase();
      if (!supabase) {
        res.status(503).json({error: 'Supabase credentials not configured.'});
        return;
      }
      const id = String(req.params.id || '').trim();
      const isActive = req.body?.isActive;
      if (!id || typeof isActive !== 'boolean') {
        res.status(400).json({error: 'Valid student id and isActive boolean required.'});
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
    if (!supabase) {
      res.json({configured: false, missing: getMissingEnvVars(), items: []});
      return;
    }

    try {
      const grade = typeof req.query.grade === 'string' ? req.query.grade : 'all';
      const subject = typeof req.query.subject === 'string' ? req.query.subject : 'all';
      const contentType =
        typeof req.query.content_type === 'string' ? req.query.content_type : 'all';
      const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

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
          const hay = `${c.title || ''} ${c.subject || ''} ${c.description || ''}`.toLowerCase();
          return hay.includes(q);
        })
        .map((c) => ({
          ...c,
          parsed_questions:
            c.content_type === 'question_json' || c.content_type === 'entrance_json'
              ? parseQuestionCounts(c.description)
              : null,
        }));

      res.json({configured: true, items});
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load contents.';
      res.status(502).json({error: msg});
    }
  });

  app.post('/api/contents', requireAdminAuth, async (req: Request, res: Response) => {
    const supabase = getSupabase();
    if (!supabase) {
      res.status(503).json({error: 'Supabase credentials not configured.'});
      return;
    }

    const {title, grade, subject, unit, stream, content_type, file_url, description, is_active} =
      req.body || {};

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
      const supabase = getSupabase();
      if (!supabase) {
        res.status(503).json({error: 'Supabase credentials not configured.'});
        return;
      }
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
      const supabase = getSupabase();
      if (!supabase) {
        res.status(503).json({error: 'Supabase credentials not configured.'});
        return;
      }
      const id = String(req.params.id || '').trim();
      if (!id) {
        res.status(400).json({error: 'Content ID is required.'});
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
      const supabase = getSupabase();
      if (!supabase) {
        res.json({configured: false, missing: getMissingEnvVars(), items: []});
        return;
      }

      try {
        const stream = typeof req.query.stream === 'string' ? req.query.stream : 'all';
        const subject = typeof req.query.subject === 'string' ? req.query.subject : 'all';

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
            if (stream !== 'all') {
              if ((item.stream || '').toLowerCase() !== stream.toLowerCase()) {
                return false;
              }
            }
            if (subject !== 'all') {
              if (item.subject.toLowerCase() !== subject.toLowerCase()) {
                return false;
              }
            }
            return true;
          })
          .map((item, idx) => ({
            rank: idx + 1,
            ...item,
          }));

        res.json({configured: true, items: filtered});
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
    const supabase = getSupabase();
    if (!supabase) {
      res.json({configured: false, missing: getMissingEnvVars(), items: []});
      return;
    }

    try {
      const status = typeof req.query.status === 'string' ? req.query.status : 'all';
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
      res.json({configured: true, items: data || []});
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load feedback.';
      res.status(502).json({error: msg});
    }
  });

  app.patch(
    '/api/feedback/:id',
    requireAdminAuth,
    async (req: Request, res: Response) => {
      const supabase = getSupabase();
      if (!supabase) {
        res.status(503).json({error: 'Supabase credentials not configured.'});
        return;
      }
      const id = String(req.params.id || '').trim();
      const status = String(req.body?.status || '').trim();
      if (!id || !['open', 'in_review', 'resolved'].includes(status)) {
        res.status(400).json({
          error: 'Valid id and status (open, in_review, resolved) required.',
        });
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

  // ------------------------------------------------------------------
  // Frontend Mounting (Vite Dev Middleware vs Production Dist)
  // ------------------------------------------------------------------
  if (!IS_PROD) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Ethio Concept Admin server listening on port ${PORT}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
