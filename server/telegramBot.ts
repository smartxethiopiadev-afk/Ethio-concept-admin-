import crypto from 'crypto';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {PaymentDuplicateInfo, PaymentSubmission} from '../src/types/admin.ts';
import {normalizeEthPhoneKey, phoneMatchesQuery} from '../src/lib/phone.ts';
import {hashPassword} from './teamAuth.ts';
import type {SampleStore} from './sampleData.ts';
import {computeReceiptHashes, type ReceiptHashes} from './receiptHash.ts';

export type TelegramBotRole = 'super_admin' | 'finance_admin' | 'support_admin';

export interface TelegramAdminRecord {
  telegram_user_id: string;
  display_name: string;
  username: string | null;
  role: TelegramBotRole;
  is_active: boolean;
  invited_by: string | null;
  created_at: string;
}

export interface TelegramInviteRecord {
  id: string;
  role: TelegramBotRole;
  label: string | null;
  token_hash: string;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  created_by: string;
  accepted_by_telegram_id: string | null;
  expires_at: string;
  accepted_at: string | null;
  created_at: string;
}

export interface TelegramBotContext {
  getSupabase: () => SupabaseClient | null;
  sampleStore: SampleStore;
  normalizePaymentRow: (row: Record<string, unknown>) => PaymentSubmission;
  normalizeStudentRow: (row: Record<string, unknown>) => {
    id: string;
    full_name: string;
    phone_number: string;
    grade: number | null;
    stream: string | null;
    is_active: boolean;
    active_device_id: string | null;
    package_expires_at: string | null;
    pending_packages: unknown[];
    created_at: string;
  };
  findDuplicatePayment: (
    target: PaymentSubmission,
    pool: PaymentSubmission[],
    overrideHashes?: Partial<ReceiptHashes>
  ) => PaymentDuplicateInfo | null;
  fetchReceiptBytesForHashing: (payment: {
    telegram_file_id?: string | null;
    receipt_image_url?: string | null;
  }) => Promise<{buffer: Buffer; contentType: string} | null>;
  pickExistingColumns: (
    sampleRow: Record<string, unknown> | null,
    preferred: Array<[string, unknown]>,
    fallback: Record<string, unknown>
  ) => Record<string, unknown>;
  formatDurationHuman: (minutes: number) => string;
  escapeHtml: (str: unknown) => string;
}

export const PUBLIC_SUPPORT_TEAM_LABEL = 'Support Team';

const REJECT_PRESETS: Record<string, string> = {
  blur: 'Blurry or unreadable receipt screenshot',
  dup: 'Duplicate receipt or transaction reference',
  amt: 'Amount does not match selected package',
  tx: 'Invalid or incomplete transaction ID',
  acc: 'Wrong destination account number',
};

const DURATION_BUTTONS: Array<{label: string; minutes: number}> = [
  {label: '2 Hours', minutes: 120},
  {label: '7 Days', minutes: 10080},
  {label: '30 Days', minutes: 43200},
  {label: '1 Year', minutes: 525600},
];

// Graceful in-memory fallbacks when telegram_admins / telegram_invites SQL hasn't been run yet
const memoryBotAdmins = new Map<string, TelegramAdminRecord>();
const memoryBotInvites = new Map<string, TelegramInviteRecord>();

// Short-lived conversational state for custom reject/override/find prompts
type PendingPrompt =
  | {type: 'reject_custom'; paymentId: string; expiresAt: number}
  | {type: 'override_reason'; paymentId: string; durationMinutes: number; expiresAt: number}
  | {type: 'find_student'; expiresAt: number}
  | {type: 'student_pwd'; studentId: string; expiresAt: number};

const pendingPrompts = new Map<string, PendingPrompt>();
let cachedBotUsername: string | null = null;

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function getBotToken(): string {
  return (process.env.TELEGRAM_BOT_TOKEN || '').trim();
}

export function getBootstrapAdminIds(): string[] {
  const raw = (process.env.TELEGRAM_ADMIN_CHAT_ID || '').trim();
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^-?\d+$/.test(s));
}

export function verifyTelegramWebhookSecret(headerValue: string | undefined): boolean {
  const expected = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  if (!expected) {
    // Allow when secret is not configured yet (warned in dashboard status)
    return true;
  }
  const supplied = String(headerValue || '').trim();
  if (!supplied) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function tgCall<T = unknown>(
  method: string,
  payload: Record<string, unknown>
): Promise<{ok: boolean; result?: T; description?: string}> {
  const token = getBotToken();
  if (!token) return {ok: false, description: 'TELEGRAM_BOT_TOKEN not configured'};
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12000),
    });
    const json = (await res.json().catch(() => null)) as {
      ok?: boolean;
      result?: T;
      description?: string;
    } | null;
    if (!json) return {ok: false, description: `HTTP ${res.status}`};
    return {ok: Boolean(json.ok), result: json.result, description: json.description};
  } catch (err) {
    return {ok: false, description: err instanceof Error ? err.message : 'Telegram request failed'};
  }
}

export async function resolveBotUsername(): Promise<string | null> {
  const envName = (process.env.TELEGRAM_BOT_USERNAME || '').trim().replace(/^@/, '');
  if (envName) return envName;
  if (cachedBotUsername) return cachedBotUsername;
  const res = await tgCall<{username?: string}>('getMe', {});
  if (res.ok && res.result?.username) {
    cachedBotUsername = res.result.username;
    return cachedBotUsername;
  }
  return null;
}

export async function setupTelegramWebhook(publicBaseUrl: string): Promise<{
  ok: boolean;
  webhookUrl: string;
  description?: string;
}> {
  const cleaned = publicBaseUrl.replace(/\/+$/, '');
  const webhookUrl = `${cleaned}/api/telegram/webhook`;
  const secret = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  const payload: Record<string, unknown> = {
    url: webhookUrl,
    allowed_updates: ['message', 'callback_query'],
    drop_pending_updates: false,
  };
  if (secret) payload.secret_token = secret;
  const res = await tgCall('setWebhook', payload);
  return {ok: res.ok, webhookUrl, description: res.description};
}

function isMissingTableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const rec = err as {code?: string; message?: string};
  return (
    rec.code === '42P01' ||
    rec.code === 'PGRST205' ||
    Boolean(rec.message && /does not exist|Could not find the table/i.test(rec.message))
  );
}

export async function listTelegramAdmins(
  supabase: SupabaseClient | null
): Promise<{admins: TelegramAdminRecord[]; storage: 'supabase' | 'memory'; needsSql: boolean}> {
  const bootstrap: TelegramAdminRecord[] = getBootstrapAdminIds()
    .filter((id) => !id.startsWith('-')) // skip group chat IDs in personal admin list
    .map((id) => ({
      telegram_user_id: id,
      display_name: 'Owner (env)',
      username: null,
      role: 'super_admin',
      is_active: true,
      invited_by: 'TELEGRAM_ADMIN_CHAT_ID',
      created_at: new Date(0).toISOString(),
    }));

  if (!supabase) {
    const merged = [...bootstrap];
    for (const rec of memoryBotAdmins.values()) {
      if (!merged.some((m) => m.telegram_user_id === rec.telegram_user_id)) {
        merged.push(rec);
      }
    }
    return {admins: merged, storage: 'memory', needsSql: false};
  }

  const {data, error} = await supabase
    .from('telegram_admins')
    .select('*')
    .order('created_at', {ascending: true});

  if (error) {
    if (isMissingTableError(error)) {
      const merged = [...bootstrap, ...Array.from(memoryBotAdmins.values())];
      return {admins: merged, storage: 'memory', needsSql: true};
    }
    throw error;
  }

  const rows = (data || []) as TelegramAdminRecord[];
  const merged = [...bootstrap];
  for (const r of rows) {
    if (!merged.some((m) => m.telegram_user_id === String(r.telegram_user_id))) {
      merged.push({...r, telegram_user_id: String(r.telegram_user_id)});
    }
  }
  return {admins: merged, storage: 'supabase', needsSql: false};
}

export async function listTelegramInvites(
  supabase: SupabaseClient | null
): Promise<{invites: Omit<TelegramInviteRecord, 'token_hash'>[]; storage: 'supabase' | 'memory'; needsSql: boolean}> {
  const stripHash = (r: TelegramInviteRecord) => {
    const {token_hash: _ignored, ...safe} = r;
    return safe;
  };
  if (!supabase) {
    return {
      invites: Array.from(memoryBotInvites.values())
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .map(stripHash),
      storage: 'memory',
      needsSql: false,
    };
  }

  const {data, error} = await supabase
    .from('telegram_invites')
    .select('id, role, label, status, created_by, accepted_by_telegram_id, expires_at, accepted_at, created_at')
    .order('created_at', {ascending: false})
    .limit(100);

  if (error) {
    if (isMissingTableError(error)) {
      return {
        invites: Array.from(memoryBotInvites.values())
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .map(stripHash),
        storage: 'memory',
        needsSql: true,
      };
    }
    throw error;
  }

  return {
    invites: (data || []) as Omit<TelegramInviteRecord, 'token_hash'>[],
    storage: 'supabase',
    needsSql: false,
  };
}

export async function createTelegramInvite(params: {
  supabase: SupabaseClient | null;
  role: TelegramBotRole;
  label?: string | null;
  createdBy: string;
  expiresHours?: number;
}): Promise<{
  invite: Omit<TelegramInviteRecord, 'token_hash'>;
  inviteLink: string | null;
  rawToken: string;
  storage: 'supabase' | 'memory';
}> {
  const rawToken = crypto.randomBytes(18).toString('base64url');
  const tokenHash = hashToken(rawToken);
  const now = Date.now();
  const expiresMs = now + Math.max(1, Math.min(168, params.expiresHours || 24)) * 3600 * 1000;
  const rec: TelegramInviteRecord = {
    id: `tginv-${crypto.randomBytes(6).toString('hex')}`,
    role: params.role,
    label: params.label ? params.label.trim().slice(0, 80) : null,
    token_hash: tokenHash,
    status: 'pending',
    created_by: params.createdBy,
    accepted_by_telegram_id: null,
    expires_at: new Date(expiresMs).toISOString(),
    accepted_at: null,
    created_at: new Date(now).toISOString(),
  };

  let storage: 'supabase' | 'memory' = 'memory';
  if (params.supabase) {
    const {error} = await params.supabase.from('telegram_invites').insert(rec);
    if (!error) {
      storage = 'supabase';
    } else if (isMissingTableError(error)) {
      memoryBotInvites.set(rec.id, rec);
    } else {
      throw error;
    }
  } else {
    memoryBotInvites.set(rec.id, rec);
  }

  const botUsername = await resolveBotUsername();
  const inviteLink = botUsername
    ? `https://t.me/${botUsername}?start=inv_${rawToken}`
    : null;
  const {token_hash: _ignored, ...safeInvite} = rec;
  return {invite: safeInvite, inviteLink, rawToken, storage};
}

export async function revokeTelegramInvite(
  supabase: SupabaseClient | null,
  id: string
): Promise<boolean> {
  if (supabase) {
    const {error} = await supabase
      .from('telegram_invites')
      .update({status: 'revoked'})
      .eq('id', id)
      .eq('status', 'pending');
    if (!error) return true;
    if (!isMissingTableError(error)) throw error;
  }
  const existing = memoryBotInvites.get(id);
  if (!existing || existing.status !== 'pending') return false;
  existing.status = 'revoked';
  return true;
}

export async function revokeTelegramAdmin(
  supabase: SupabaseClient | null,
  telegramUserId: string
): Promise<boolean> {
  if (getBootstrapAdminIds().includes(telegramUserId)) return false;
  if (supabase) {
    const {error} = await supabase
      .from('telegram_admins')
      .update({is_active: false})
      .eq('telegram_user_id', telegramUserId);
    if (!error) return true;
    if (!isMissingTableError(error)) throw error;
  }
  const rec = memoryBotAdmins.get(telegramUserId);
  if (!rec) return false;
  rec.is_active = false;
  return true;
}

async function resolveCallerRole(
  supabase: SupabaseClient | null,
  userId: string,
  chatId: string
): Promise<{authorized: boolean; role: TelegramBotRole; label: string}> {
  const bootstrap = getBootstrapAdminIds();
  if (bootstrap.includes(userId) || bootstrap.includes(chatId)) {
    return {authorized: true, role: 'super_admin', label: 'Owner'};
  }
  if (supabase) {
    const {data, error} = await supabase
      .from('telegram_admins')
      .select('role, display_name, is_active')
      .eq('telegram_user_id', userId)
      .maybeSingle();
    if (!error && data && data.is_active) {
      return {
        authorized: true,
        role: data.role as TelegramBotRole,
        label: String(data.display_name || 'Admin'),
      };
    }
    if (error && !isMissingTableError(error)) {
      return {authorized: false, role: 'support_admin', label: 'Unauthorized'};
    }
  }
  const mem = memoryBotAdmins.get(userId);
  if (mem && mem.is_active) {
    return {authorized: true, role: mem.role, label: mem.display_name};
  }
  return {authorized: false, role: 'support_admin', label: 'Unauthorized'};
}

function canPayments(role: TelegramBotRole): boolean {
  return role === 'super_admin' || role === 'finance_admin';
}

function canStudents(role: TelegramBotRole): boolean {
  return role === 'super_admin' || role === 'support_admin' || role === 'finance_admin';
}

function canMutateStudents(role: TelegramBotRole): boolean {
  return role === 'super_admin' || role === 'support_admin';
}

async function logInternalAudit(
  supabase: SupabaseClient | null,
  entry: {
    actorTelegramId: string;
    actorLabel: string;
    action: string;
    targetType: string;
    targetId: string;
    details?: string;
  }
): Promise<void> {
  if (!supabase) return;
  try {
    await supabase.from('admin_audit_logs').insert({
      actor_channel: 'telegram_bot',
      actor_ref: `${entry.actorLabel} (tg:${entry.actorTelegramId})`,
      action: entry.action,
      target_type: entry.targetType,
      target_id: entry.targetId,
      details: entry.details || null,
    });
  } catch {
    // Graceful no-op if audit table not yet created
  }
}

async function redeemInviteToken(params: {
  supabase: SupabaseClient | null;
  rawToken: string;
  userId: string;
  displayName: string;
  username: string | null;
}): Promise<{ok: boolean; role?: TelegramBotRole; error?: string}> {
  const tokenHash = hashToken(params.rawToken);
  const nowIso = new Date().toISOString();

  if (params.supabase) {
    const {data: inv, error} = await params.supabase
      .from('telegram_invites')
      .select('*')
      .eq('token_hash', tokenHash)
      .maybeSingle();

    if (!error && inv) {
      if (inv.status !== 'pending') {
        return {ok: false, error: 'This invite link has already been used or revoked.'};
      }
      if (new Date(inv.expires_at).getTime() < Date.now()) {
        await params.supabase
          .from('telegram_invites')
          .update({status: 'expired'})
          .eq('id', inv.id);
        return {ok: false, error: 'This invite link has expired. Request a new one.'};
      }

      const role = inv.role as TelegramBotRole;
      await params.supabase.from('telegram_admins').upsert({
        telegram_user_id: params.userId,
        display_name: params.displayName,
        username: params.username,
        role,
        is_active: true,
        invited_by: inv.created_by,
        created_at: nowIso,
      });
      await params.supabase
        .from('telegram_invites')
        .update({
          status: 'accepted',
          accepted_by_telegram_id: params.userId,
          accepted_at: nowIso,
        })
        .eq('id', inv.id);

      return {ok: true, role};
    }
    if (error && !isMissingTableError(error)) {
      return {ok: false, error: 'Unable to validate invite right now.'};
    }
  }

  // Fallback memory store
  for (const inv of memoryBotInvites.values()) {
    if (inv.token_hash !== tokenHash) continue;
    if (inv.status !== 'pending') {
      return {ok: false, error: 'This invite link has already been used or revoked.'};
    }
    if (new Date(inv.expires_at).getTime() < Date.now()) {
      inv.status = 'expired';
      return {ok: false, error: 'This invite link has expired. Request a new one.'};
    }
    memoryBotAdmins.set(params.userId, {
      telegram_user_id: params.userId,
      display_name: params.displayName,
      username: params.username,
      role: inv.role,
      is_active: true,
      invited_by: inv.created_by,
      created_at: nowIso,
    });
    inv.status = 'accepted';
    inv.accepted_by_telegram_id = params.userId;
    inv.accepted_at = nowIso;
    return {ok: true, role: inv.role};
  }

  return {ok: false, error: 'Invalid or unknown invite link.'};
}

function buildMainMenuKeyboard(role: TelegramBotRole) {
  const rows: Array<Array<{text: string; callback_data: string}>> = [];
  if (canPayments(role)) {
    rows.push([{text: '📋 Pending Payments', callback_data: 'm:pending'}]);
  }
  if (canStudents(role)) {
    rows.push([{text: '🔍 Find Student (Phone)', callback_data: 'm:find'}]);
  }
  rows.push([{text: '📊 Quick Stats', callback_data: 'm:stats'}]);
  if (role === 'super_admin') {
    rows.push([
      {text: '➕ Invite Admin', callback_data: 'm:invite'},
      {text: '👥 Manage Team', callback_data: 'm:team'},
    ]);
  }
  return {inline_keyboard: rows};
}

function formatRoleAmLabel(role: TelegramBotRole): string {
  if (role === 'super_admin') return 'Super Admin';
  if (role === 'finance_admin') return 'Finance Admin';
  return 'Support Admin';
}

async function sendMainMenu(chatId: string, role: TelegramBotRole, greeting?: string) {
  const text = [
    greeting || '🤖 <b>Ethio Concept Admin Bot</b>',
    `🛡 Role: <b>${formatRoleAmLabel(role)}</b>`,
    '',
    'Commands:',
    '• /pending — Review payment receipts',
    '• /find <code>0911...</code> — Student lookup, password & device reset',
    '• /stats — Today overview',
    role === 'super_admin' ? '• /invite — Create one-time admin invite link' : null,
    role === 'super_admin' ? '• /team — List or revoke bot admins' : null,
    '',
    '<i>Note: Student mobile apps always see "Support Team" — your personal Telegram ID or name is never shown to students.</i>',
  ]
    .filter(Boolean)
    .join('\n');

  await tgCall('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    reply_markup: buildMainMenuKeyboard(role),
  });
}

async function loadAllPayments(ctx: TelegramBotContext): Promise<PaymentSubmission[]> {
  const supabase = ctx.getSupabase();
  if (!supabase) return [...ctx.sampleStore.payments];
  const {data, error} = await supabase
    .from('payment_submissions')
    .select('*')
    .limit(600);
  if (error) throw error;
  return (data || []).map((r) => ctx.normalizePaymentRow(r as Record<string, unknown>));
}

async function sendPendingQueue(chatId: string, ctx: TelegramBotContext) {
  const all = await loadAllPayments(ctx);
  const pending = all
    .filter((p) => String(p.status || '').toLowerCase() === 'pending')
    .sort((a, b) => b.created_at.localeCompare(a.created_at));

  if (pending.length === 0) {
    await tgCall('sendMessage', {
      chat_id: chatId,
      text: '✅ No pending payment receipts right now.',
      reply_markup: {inline_keyboard: [[{text: '« Menu', callback_data: 'm:home'}]]},
    });
    return;
  }

  const top = pending.slice(0, 10);
  const rows = top.map((p) => {
    const dup = ctx.findDuplicatePayment(p, all);
    const flag = dup ? (dup.isApprovedMatch ? '🚨DUP ' : '⚠️CHK ') : '';
    return [
      {
        text: `${flag}${p.student_name.slice(0, 16)} · ${p.amount} ETB · ${p.payment_method || 'Pay'}`.slice(0, 60),
        callback_data: `p:v:${p.id}`,
      },
    ];
  });
  rows.push([{text: '« Menu', callback_data: 'm:home'}]);

  await tgCall('sendMessage', {
    chat_id: chatId,
    text: `📋 <b>Pending Payments (${pending.length})</b>\nTap a submission to inspect receipt image & verify amount:`,
    parse_mode: 'HTML',
    reply_markup: {inline_keyboard: rows},
  });
}

async function sendPaymentDetail(
  chatId: string,
  paymentId: string,
  role: TelegramBotRole,
  ctx: TelegramBotContext
) {
  const all = await loadAllPayments(ctx);
  const p = all.find((x) => x.id === paymentId);
  if (!p) {
    await tgCall('sendMessage', {chat_id: chatId, text: 'Payment submission not found.'});
    return;
  }

  const dup =
    String(p.status).toLowerCase() === 'rejected'
      ? null
      : ctx.findDuplicatePayment(p, all);

  const lines = [
    '🧾 <b>PAYMENT RECEIPT</b>',
    `👤 <b>Student:</b> ${ctx.escapeHtml(p.student_name)}`,
    `📱 <b>Phone:</b> <code>${ctx.escapeHtml(p.student_phone)}</code>`,
    `💳 <b>Method:</b> ${ctx.escapeHtml(p.payment_method || 'Transfer')}`,
    `💰 <b>Amount:</b> <b>${ctx.escapeHtml(p.amount)} ETB</b>`,
    `📦 <b>Package:</b> ${ctx.escapeHtml(p.package_name || 'Standard')}`,
    `🆔 <b>Ref:</b> <code>${ctx.escapeHtml(p.transaction_ref || '—')}</code>`,
    `📌 <b>Status:</b> ${ctx.escapeHtml(p.status.toUpperCase())}`,
  ];

  if (dup) {
    const typeLabel =
      dup.matchType === 'tx_ref'
        ? 'Same TX Ref (Layer 1)'
        : dup.matchType === 'sha256'
          ? 'Exact Image 100% (Layer 2)'
          : `Similar Image ${dup.similarityPct}% (Layer 2)`;
    lines.push(
      '',
      dup.isApprovedMatch
        ? `🚨 <b>DUPLICATE OF APPROVED RECEIPT!</b>`
        : `⚠️ <b>MATCHES PENDING SUBMISSION</b>`,
      `Match: ${ctx.escapeHtml(typeLabel)}`,
      `Prev: ${ctx.escapeHtml(dup.matchedPayment.student_name)} (${ctx.escapeHtml(dup.matchedPayment.student_phone)}) · ${ctx.escapeHtml(dup.matchedPayment.amount)} ETB`,
      `Prev Ref: <code>${ctx.escapeHtml(dup.matchedPayment.transaction_ref || '—')}</code>`
    );
  }

  const keyboard: Array<Array<{text: string; callback_data: string}>> = [];
  if (String(p.status).toLowerCase() === 'pending' && canPayments(role)) {
    if (dup?.isApprovedMatch && role !== 'super_admin') {
      keyboard.push([
        {text: '❌ Reject Duplicate', callback_data: `p:r:${p.id}`},
      ]);
    } else {
      keyboard.push([
        {text: dup?.isApprovedMatch ? '⚠️ Override Approve' : '✅ Approve', callback_data: `p:a:${p.id}`},
        {text: '❌ Reject', callback_data: `p:r:${p.id}`},
      ]);
    }
  }
  if (p.student_id) {
    keyboard.push([
      {text: '👤 View Student Profile', callback_data: `s:v:${p.student_id}`},
    ]);
  }
  keyboard.push([{text: '« Pending Queue', callback_data: 'm:pending'}]);

  const caption = lines.join('\n').slice(0, 1020);
  if (p.telegram_file_id && !p.telegram_file_id.startsWith('demo_')) {
    const sent = await tgCall('sendPhoto', {
      chat_id: chatId,
      photo: p.telegram_file_id,
      caption,
      parse_mode: 'HTML',
      reply_markup: {inline_keyboard: keyboard},
    });
    if (sent.ok) return;
  }

  await tgCall('sendMessage', {
    chat_id: chatId,
    text: caption,
    parse_mode: 'HTML',
    reply_markup: {inline_keyboard: keyboard},
  });
}

async function performTelegramApprove(params: {
  chatId: string;
  paymentId: string;
  durationMinutes: number;
  actorId: string;
  actorLabel: string;
  role: TelegramBotRole;
  overrideReason?: string;
  ctx: TelegramBotContext;
}) {
  const {ctx, paymentId, durationMinutes, role} = params;
  const supabase = ctx.getSupabase();

  if (!supabase) {
    const payment = ctx.sampleStore.payments.find((p) => p.id === paymentId);
    if (!payment || String(payment.status).toLowerCase() !== 'pending') {
      await tgCall('sendMessage', {
        chat_id: params.chatId,
        text: '⚠️ This payment is no longer pending.',
      });
      return;
    }
    const dup = ctx.findDuplicatePayment(payment, ctx.sampleStore.payments);
    if (dup?.isApprovedMatch) {
      if (role !== 'super_admin') {
        await tgCall('sendMessage', {
          chat_id: params.chatId,
          text: '🚫 Duplicate blocked. Only Super Admin can override an already-approved receipt.',
        });
        return;
      }
      if (!params.overrideReason || params.overrideReason.trim().length < 5) {
        pendingPrompts.set(params.actorId, {
          type: 'override_reason',
          paymentId,
          durationMinutes,
          expiresAt: Date.now() + 5 * 60 * 1000,
        });
        await tgCall('sendMessage', {
          chat_id: params.chatId,
          text: '⚠️ Duplicate detected. Reply with an audit reason (min 5 characters) to override & approve:',
          reply_markup: {force_reply: true},
        });
        return;
      }
    }
    payment.status = 'approved';
    payment.duration_minutes = durationMinutes;
    payment.reviewed_at = new Date().toISOString();
    payment.approved_by = PUBLIC_SUPPORT_TEAM_LABEL;
    if (dup?.isApprovedMatch && params.overrideReason) {
      payment.duplicate_override_reason = params.overrideReason.trim();
    }
    await tgCall('sendMessage', {
      chat_id: params.chatId,
      text: `✅ <b>Approved (${ctx.escapeHtml(ctx.formatDurationHuman(durationMinutes))})</b>\n💰 Amount confirmed: <b>${payment.amount} ETB</b>\n📱 Mobile app label: <b>${PUBLIC_SUPPORT_TEAM_LABEL}</b>`,
      parse_mode: 'HTML',
      reply_markup: {inline_keyboard: [[{text: '« Pending Queue', callback_data: 'm:pending'}]]},
    });
    return;
  }

  const existingRes = await supabase
    .from('payment_submissions')
    .select('*')
    .eq('id', paymentId)
    .maybeSingle();
  if (existingRes.error || !existingRes.data) {
    await tgCall('sendMessage', {chat_id: params.chatId, text: 'Payment not found.'});
    return;
  }
  const rawRow = existingRes.data as Record<string, unknown>;
  const target = ctx.normalizePaymentRow(rawRow);
  if (String(target.status).toLowerCase() !== 'pending') {
    await tgCall('sendMessage', {
      chat_id: params.chatId,
      text: `⚠️ Already ${target.status}.`,
    });
    return;
  }

  // Server-side Layer 1 & 2 re-check
  let hashes: ReceiptHashes | null = null;
  if (!target.receipt_sha256 || !target.receipt_dhash) {
    const media = await ctx.fetchReceiptBytesForHashing(target);
    if (media) hashes = computeReceiptHashes(media.buffer, media.contentType);
  }
  const approvedRes = await supabase
    .from('payment_submissions')
    .select('*')
    .eq('status', 'approved')
    .limit(1000);
  const approvedPool = (approvedRes.data || []).map((r) =>
    ctx.normalizePaymentRow(r as Record<string, unknown>)
  );
  const dup = ctx.findDuplicatePayment(target, approvedPool, hashes || undefined);

  if (dup?.isApprovedMatch) {
    if (role !== 'super_admin') {
      await tgCall('sendMessage', {
        chat_id: params.chatId,
        text: `🚫 <b>Duplicate blocked</b>\nAlready approved for ${ctx.escapeHtml(dup.matchedPayment.student_name)} (${dup.matchedPayment.amount} ETB).\nOnly Super Admin can override.`,
        parse_mode: 'HTML',
      });
      return;
    }
    if (!params.overrideReason || params.overrideReason.trim().length < 5) {
      pendingPrompts.set(params.actorId, {
        type: 'override_reason',
        paymentId,
        durationMinutes,
        expiresAt: Date.now() + 5 * 60 * 1000,
      });
      await tgCall('sendMessage', {
        chat_id: params.chatId,
        text: '⚠️ Duplicate receipt detected. Reply with an audit reason (min 5 chars) to override & approve:',
        reply_markup: {force_reply: true},
      });
      return;
    }
  }

  // Student-facing label stays strictly generic ("Support Team") — NO Telegram ID or personal name!
  const publicNotes = `Approved (${ctx.formatDurationHuman(durationMinutes)}) by ${PUBLIC_SUPPORT_TEAM_LABEL}`;
  let rpc = await supabase.rpc('approve_payment_submission', {
    p_submission_id: paymentId,
    p_duration_minutes: durationMinutes,
    p_admin_notes: publicNotes,
  });
  if (rpc.error && (rpc.error.code === 'PGRST202' || rpc.error.message?.includes('Could not find the function'))) {
    rpc = await supabase.rpc('approve_payment_submission', {
      p_submission_id: paymentId,
      p_duration_minutes: durationMinutes,
    });
  }
  if (rpc.error) {
    await tgCall('sendMessage', {chat_id: params.chatId, text: `❌ Approval failed: ${rpc.error.message}`});
    return;
  }

  const auditPatch = ctx.pickExistingColumns(
    rawRow,
    [
      ['approved_by', PUBLIC_SUPPORT_TEAM_LABEL],
      ['reviewed_by_internal', `${params.actorLabel} (tg:${params.actorId})`],
      ...(hashes?.sha256 ? ([['receipt_sha256', hashes.sha256]] as Array<[string, unknown]>) : []),
      ...(hashes?.dhash ? ([['receipt_dhash', hashes.dhash]] as Array<[string, unknown]>) : []),
      ...(dup?.isApprovedMatch && params.overrideReason
        ? ([['duplicate_override_reason', params.overrideReason.trim()]] as Array<[string, unknown]>)
        : []),
    ],
    {}
  );
  if (Object.keys(auditPatch).length > 0) {
    await supabase.from('payment_submissions').update(auditPatch).eq('id', paymentId);
  }

  await logInternalAudit(supabase, {
    actorTelegramId: params.actorId,
    actorLabel: params.actorLabel,
    action: dup?.isApprovedMatch ? 'payment.approve_override' : 'payment.approve',
    targetType: 'payment_submission',
    targetId: paymentId,
    details: `${target.amount} ETB · ${ctx.formatDurationHuman(durationMinutes)}${params.overrideReason ? ` · Override: ${params.overrideReason}` : ''}`,
  });

  await tgCall('sendMessage', {
    chat_id: params.chatId,
    text: [
      `✅ <b>Approved (${ctx.escapeHtml(ctx.formatDurationHuman(durationMinutes))})</b>`,
      `👤 ${ctx.escapeHtml(target.student_name)} · <code>${ctx.escapeHtml(target.student_phone)}</code>`,
      `💰 Confirmed: <b>${target.amount} ETB</b>`,
      `📱 Shown on student app: <b>${PUBLIC_SUPPORT_TEAM_LABEL}</b>`,
    ].join('\n'),
    parse_mode: 'HTML',
    reply_markup: {inline_keyboard: [[{text: '« Pending Queue', callback_data: 'm:pending'}]]},
  });
}

async function performTelegramReject(params: {
  chatId: string;
  paymentId: string;
  reason: string;
  actorId: string;
  actorLabel: string;
  ctx: TelegramBotContext;
}) {
  const {ctx, paymentId, reason} = params;
  const supabase = ctx.getSupabase();

  if (!supabase) {
    const payment = ctx.sampleStore.payments.find((p) => p.id === paymentId);
    if (!payment || String(payment.status).toLowerCase() !== 'pending') {
      await tgCall('sendMessage', {chat_id: params.chatId, text: '⚠️ Already reviewed.'});
      return;
    }
    payment.status = 'rejected';
    payment.rejection_reason = reason;
    payment.reviewed_at = new Date().toISOString();
    await tgCall('sendMessage', {
      chat_id: params.chatId,
      text: `❌ <b>Rejected</b>\nReason shown to student: ${ctx.escapeHtml(reason)}\n(No admin ID or name exposed)`,
      parse_mode: 'HTML',
      reply_markup: {inline_keyboard: [[{text: '« Pending Queue', callback_data: 'm:pending'}]]},
    });
    return;
  }

  const existingRes = await supabase
    .from('payment_submissions')
    .select('*')
    .eq('id', paymentId)
    .maybeSingle();
  if (existingRes.error || !existingRes.data) {
    await tgCall('sendMessage', {chat_id: params.chatId, text: 'Payment not found.'});
    return;
  }
  const rawRow = existingRes.data as Record<string, unknown>;
  if (String(rawRow.status || '').toLowerCase() !== 'pending') {
    await tgCall('sendMessage', {chat_id: params.chatId, text: `⚠️ Already ${rawRow.status}.`});
    return;
  }

  // Strictly generic student-facing reason — NO Telegram ID, username, or admin name!
  let rpc = await supabase.rpc('reject_payment_submission', {
    p_submission_id: paymentId,
    p_reason: reason,
  });
  if (rpc.error && (rpc.error.code === 'PGRST202' || rpc.error.message?.includes('Could not find the function'))) {
    rpc = await supabase.rpc('reject_payment_submission', {
      submission_id: paymentId,
      reason,
    });
  }
  if (rpc.error) {
    await tgCall('sendMessage', {chat_id: params.chatId, text: `❌ Reject failed: ${rpc.error.message}`});
    return;
  }

  const internalPatch = ctx.pickExistingColumns(
    rawRow,
    [['reviewed_by_internal', `${params.actorLabel} (tg:${params.actorId})`]],
    {}
  );
  if (Object.keys(internalPatch).length > 0) {
    await supabase.from('payment_submissions').update(internalPatch).eq('id', paymentId);
  }

  await logInternalAudit(supabase, {
    actorTelegramId: params.actorId,
    actorLabel: params.actorLabel,
    action: 'payment.reject',
    targetType: 'payment_submission',
    targetId: paymentId,
    details: reason,
  });

  await tgCall('sendMessage', {
    chat_id: params.chatId,
    text: `❌ <b>Rejected</b>\nReason sent to student app: ${ctx.escapeHtml(reason)}\n<i>Signed as ${PUBLIC_SUPPORT_TEAM_LABEL} (no Telegram ID exposed).</i>`,
    parse_mode: 'HTML',
    reply_markup: {inline_keyboard: [[{text: '« Pending Queue', callback_data: 'm:pending'}]]},
  });
}

async function sendStudentSearch(
  chatId: string,
  query: string,
  role: TelegramBotRole,
  ctx: TelegramBotContext
) {
  const supabase = ctx.getSupabase();
  let rows;
  if (!supabase) {
    rows = ctx.sampleStore.students.map((s) =>
      ctx.normalizeStudentRow(s as unknown as Record<string, unknown>)
    );
  } else {
    const {data, error} = await supabase.from('students').select('*').limit(500);
    if (error) {
      await tgCall('sendMessage', {chat_id: chatId, text: `Error: ${error.message}`});
      return;
    }
    rows = (data || []).map((r) => ctx.normalizeStudentRow(r as Record<string, unknown>));
  }

  const matches = rows.filter(
    (s) =>
      `${s.full_name} ${s.phone_number}`.toLowerCase().includes(query.toLowerCase()) ||
      phoneMatchesQuery(s.phone_number, query)
  );

  if (matches.length === 0) {
    await tgCall('sendMessage', {
      chat_id: chatId,
      text: `No student found for <code>${ctx.escapeHtml(query)}</code>.`,
      parse_mode: 'HTML',
    });
    return;
  }

  if (matches.length === 1) {
    await sendStudentCard(chatId, matches[0].id, role, ctx);
    return;
  }

  const buttons = matches.slice(0, 10).map((s) => [
    {
      text: `${s.is_active ? '🟢' : '⛔'} ${s.full_name.slice(0, 18)} · ${s.phone_number}`.slice(0, 60),
      callback_data: `s:v:${s.id}`,
    },
  ]);
  await tgCall('sendMessage', {
    chat_id: chatId,
    text: `Found <b>${matches.length}</b> matching student(s):`,
    parse_mode: 'HTML',
    reply_markup: {inline_keyboard: buttons},
  });
}

async function sendStudentCard(
  chatId: string,
  studentId: string,
  role: TelegramBotRole,
  ctx: TelegramBotContext
) {
  const supabase = ctx.getSupabase();
  let st;
  if (!supabase) {
    const raw = ctx.sampleStore.students.find((s) => s.id === studentId);
    st = raw ? ctx.normalizeStudentRow(raw as unknown as Record<string, unknown>) : null;
  } else {
    const {data} = await supabase.from('students').select('*').eq('id', studentId).maybeSingle();
    st = data ? ctx.normalizeStudentRow(data as Record<string, unknown>) : null;
  }
  if (!st) {
    await tgCall('sendMessage', {chat_id: chatId, text: 'Student not found.'});
    return;
  }

  const activeSub =
    st.package_expires_at && new Date(st.package_expires_at).getTime() > Date.now();
  const text = [
    `👤 <b>${ctx.escapeHtml(st.full_name)}</b>`,
    `📱 <b>Phone:</b> <code>${ctx.escapeHtml(st.phone_number)}</code>`,
    `🎓 <b>Grade:</b> ${st.grade ?? '—'}${st.stream ? ` · ${ctx.escapeHtml(st.stream)}` : ''}`,
    `📌 <b>Account:</b> ${st.is_active ? '🟢 Active' : '⛔ Suspended'}`,
    `📦 <b>Plan:</b> ${activeSub ? `Active until ${ctx.escapeHtml(st.package_expires_at?.slice(0, 10))}` : 'Free / Expired'}`,
    `📲 <b>Device Lock:</b> ${st.active_device_id ? `Locked (<code>${ctx.escapeHtml(st.active_device_id.slice(0, 14))}</code>)` : 'Unbound'}`,
  ].join('\n');

  const keyboard: Array<Array<{text: string; callback_data: string}>> = [
    [{text: '🧾 Past Payments & Receipts', callback_data: `s:h:${st.id}`}],
  ];
  if (canMutateStudents(role)) {
    keyboard.push([
      {text: '🔓 Reset Device', callback_data: `s:dev:${st.id}`},
      {text: '🔑 Reset Password', callback_data: `s:pwd:${st.id}`},
    ]);
    keyboard.push([
      {text: '🎁 Grant Package', callback_data: `s:gm:${st.id}`},
      {
        text: st.is_active ? '⛔ Suspend' : '✅ Reactivate',
        callback_data: `s:t:${st.id}`,
      },
    ]);
  }
  keyboard.push([{text: '« Menu', callback_data: 'm:home'}]);

  await tgCall('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    reply_markup: {inline_keyboard: keyboard},
  });
}

export async function handleTelegramWebhookUpdate(
  update: Record<string, unknown>,
  ctx: TelegramBotContext
): Promise<void> {
  const supabase = ctx.getSupabase();

  // 1. Handle Callback Queries (Inline Buttons)
  if (update.callback_query && typeof update.callback_query === 'object') {
    const cq = update.callback_query as {
      id: string;
      data?: string;
      from?: {id: number; first_name?: string; last_name?: string; username?: string};
      message?: {chat?: {id: number}};
    };
    const userId = String(cq.from?.id || '');
    const chatId = String(cq.message?.chat?.id || userId);
    const data = String(cq.data || '');
    const displayName = [cq.from?.first_name, cq.from?.last_name].filter(Boolean).join(' ') || 'Admin';

    await tgCall('answerCallbackQuery', {callback_query_id: cq.id});

    const caller = await resolveCallerRole(supabase, userId, chatId);
    if (!caller.authorized) {
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: '🔒 Unauthorized. Ask a Super Admin for a Telegram invite link.',
      });
      return;
    }

    // Main menu navigation
    if (data === 'm:home') {
      await sendMainMenu(chatId, caller.role);
      return;
    }
    if (data === 'm:pending') {
      if (!canPayments(caller.role)) return;
      await sendPendingQueue(chatId, ctx);
      return;
    }
    if (data === 'm:find') {
      pendingPrompts.set(userId, {type: 'find_student', expiresAt: Date.now() + 5 * 60 * 1000});
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: '🔍 Send the student phone number (e.g. <code>0911245890</code> or <code>+2519...</code>) or name:',
        parse_mode: 'HTML',
        reply_markup: {force_reply: true},
      });
      return;
    }
    if (data === 'm:stats') {
      const allPay = await loadAllPayments(ctx);
      const pending = allPay.filter((p) => p.status.toLowerCase() === 'pending').length;
      const approved = allPay.filter((p) => p.status.toLowerCase() === 'approved');
      const rev = approved.reduce((s, p) => s + (Number(p.amount) || 0), 0);
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: [
          '📊 <b>Quick Summary</b>',
          `⏳ Pending receipts: <b>${pending}</b>`,
          `✅ Approved payments: <b>${approved.length}</b>`,
          `💰 Total revenue: <b>${rev.toLocaleString()} ETB</b>`,
        ].join('\n'),
        parse_mode: 'HTML',
        reply_markup: {inline_keyboard: [[{text: '« Menu', callback_data: 'm:home'}]]},
      });
      return;
    }
    if (data === 'm:invite' && caller.role === 'super_admin') {
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: '➕ <b>Create One-Time Bot Invite Link</b>\nChoose the role for the new team member (valid 24 hours, single-use):',
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{text: '💰 Finance Admin (Payments)', callback_data: 't:inv:finance_admin'}],
            [{text: '🛠 Support Admin (Students)', callback_data: 't:inv:support_admin'}],
            [{text: '🛡 Super Admin (Full)', callback_data: 't:inv:super_admin'}],
            [{text: '« Menu', callback_data: 'm:home'}],
          ],
        },
      });
      return;
    }
    if (data.startsWith('t:inv:') && caller.role === 'super_admin') {
      const role = data.slice(6) as TelegramBotRole;
      if (!['finance_admin', 'support_admin', 'super_admin'].includes(role)) return;
      const created = await createTelegramInvite({
        supabase,
        role,
        createdBy: `${displayName} (tg:${userId})`,
      });
      const linkText = created.inviteLink
        ? created.inviteLink
        : `<code>/start inv_${created.rawToken}</code> (set TELEGRAM_BOT_USERNAME for clickable link)`;
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: [
          `🔗 <b>Invite Link Created (${formatRoleAmLabel(role)})</b>`,
          '',
          linkText,
          '',
          '• Single-use · Expires in 24 hours',
          '• Share privately with your staff member.',
        ].join('\n'),
        parse_mode: 'HTML',
        reply_markup: {inline_keyboard: [[{text: '👥 Manage Team', callback_data: 'm:team'}]]},
      });
      return;
    }
    if (data === 'm:team' && caller.role === 'super_admin') {
      const {admins} = await listTelegramAdmins(supabase);
      const {invites} = await listTelegramInvites(supabase);
      const pendingInv = invites.filter((i) => i.status === 'pending');
      const lines = [
        `👥 <b>Telegram Bot Admins (${admins.filter((a) => a.is_active).length})</b>`,
        ...admins
          .filter((a) => a.is_active)
          .map((a) => `• ${ctx.escapeHtml(a.display_name)} — ${formatRoleAmLabel(a.role)}`),
        '',
        `🔗 Pending invites: <b>${pendingInv.length}</b>`,
      ];
      const kb: Array<Array<{text: string; callback_data: string}>> = [];
      for (const a of admins) {
        if (a.is_active && !getBootstrapAdminIds().includes(a.telegram_user_id)) {
          kb.push([
            {
              text: `🚫 Remove ${a.display_name.slice(0, 20)}`,
              callback_data: `t:rm:${a.telegram_user_id}`,
            },
          ]);
        }
      }
      for (const inv of pendingInv.slice(0, 5)) {
        kb.push([
          {
            text: `🗑 Revoke ${formatRoleAmLabel(inv.role)} invite`,
            callback_data: `t:ri:${inv.id}`,
          },
        ]);
      }
      kb.push([{text: '➕ New Invite', callback_data: 'm:invite'}]);
      kb.push([{text: '« Menu', callback_data: 'm:home'}]);
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: lines.join('\n'),
        parse_mode: 'HTML',
        reply_markup: {inline_keyboard: kb},
      });
      return;
    }
    if (data.startsWith('t:rm:') && caller.role === 'super_admin') {
      await revokeTelegramAdmin(supabase, data.slice(5));
      await tgCall('sendMessage', {chat_id: chatId, text: '✅ Bot admin access revoked.'});
      return;
    }
    if (data.startsWith('t:ri:') && caller.role === 'super_admin') {
      await revokeTelegramInvite(supabase, data.slice(5));
      await tgCall('sendMessage', {chat_id: chatId, text: '🗑 Invite link revoked.'});
      return;
    }

    // Payment callbacks
    if (data.startsWith('p:v:') && canPayments(caller.role)) {
      await sendPaymentDetail(chatId, data.slice(4), caller.role, ctx);
      return;
    }
    if (data.startsWith('p:a:') && canPayments(caller.role)) {
      const paymentId = data.slice(4);
      const rows = DURATION_BUTTONS.map((d) => ({
        text: d.label,
        callback_data: `p:d:${paymentId}:${d.minutes}`,
      }));
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: '⏱ Choose package duration to approve:',
        reply_markup: {
          inline_keyboard: [
            rows.slice(0, 2),
            rows.slice(2, 4),
            [{text: 'Cancel', callback_data: `p:v:${paymentId}`}],
          ],
        },
      });
      return;
    }
    if (data.startsWith('p:d:') && canPayments(caller.role)) {
      const rest = data.slice(4);
      const splitIdx = rest.lastIndexOf(':');
      const paymentId = rest.slice(0, splitIdx);
      const minutes = Number(rest.slice(splitIdx + 1));
      const all = await loadAllPayments(ctx);
      const p = all.find((x) => x.id === paymentId);
      if (!p) return;
      // Mandatory Birr amount confirmation step!
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: `💰 <b>Confirm Received Birr Amount</b>\n\nDid you verify <b>${p.amount} ETB</b> from <b>${ctx.escapeHtml(p.student_name)}</b> (${ctx.escapeHtml(p.payment_method || 'Transfer')})?\n\nDuration: <b>${ctx.formatDurationHuman(minutes)}</b>`,
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [
            [{text: `✅ Confirm ${p.amount} ETB & Approve`, callback_data: `p:c:${paymentId}:${minutes}`}],
            [{text: 'Cancel', callback_data: `p:v:${paymentId}`}],
          ],
        },
      });
      return;
    }
    if (data.startsWith('p:c:') && canPayments(caller.role)) {
      const rest = data.slice(4);
      const splitIdx = rest.lastIndexOf(':');
      const paymentId = rest.slice(0, splitIdx);
      const minutes = Number(rest.slice(splitIdx + 1));
      await performTelegramApprove({
        chatId,
        paymentId,
        durationMinutes: minutes,
        actorId: userId,
        actorLabel: displayName,
        role: caller.role,
        ctx,
      });
      return;
    }
    if (data.startsWith('p:r:') && canPayments(caller.role)) {
      const paymentId = data.slice(4);
      const kb = Object.entries(REJECT_PRESETS).map(([code, label]) => [
        {text: label, callback_data: `p:rc:${paymentId}:${code}`},
      ]);
      kb.push([{text: '✏️ Custom reason', callback_data: `p:rx:${paymentId}`}]);
      kb.push([{text: 'Cancel', callback_data: `p:v:${paymentId}`}]);
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: 'Select rejection reason (student sees generic Support Team label):',
        reply_markup: {inline_keyboard: kb},
      });
      return;
    }
    if (data.startsWith('p:rc:') && canPayments(caller.role)) {
      const rest = data.slice(5);
      const splitIdx = rest.lastIndexOf(':');
      const paymentId = rest.slice(0, splitIdx);
      const code = rest.slice(splitIdx + 1);
      const reason = REJECT_PRESETS[code] || 'Receipt rejected';
      await performTelegramReject({
        chatId,
        paymentId,
        reason,
        actorId: userId,
        actorLabel: displayName,
        ctx,
      });
      return;
    }
    if (data.startsWith('p:rx:') && canPayments(caller.role)) {
      const paymentId = data.slice(5);
      pendingPrompts.set(userId, {
        type: 'reject_custom',
        paymentId,
        expiresAt: Date.now() + 5 * 60 * 1000,
      });
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: '✏️ Reply with the rejection reason to send to the student:',
        reply_markup: {force_reply: true},
      });
      return;
    }

    // Student callbacks
    if (data.startsWith('s:v:') && canStudents(caller.role)) {
      await sendStudentCard(chatId, data.slice(4), caller.role, ctx);
      return;
    }
    if (data.startsWith('s:h:') && canStudents(caller.role)) {
      const studentId = data.slice(4);
      const all = await loadAllPayments(ctx);
      let phoneKey = '';
      if (!supabase) {
        const s = ctx.sampleStore.students.find((x) => x.id === studentId);
        phoneKey = normalizeEthPhoneKey(s?.phone_number);
      } else {
        const {data: stRow} = await supabase.from('students').select('*').eq('id', studentId).maybeSingle();
        if (stRow) {
          phoneKey = normalizeEthPhoneKey(
            ctx.normalizeStudentRow(stRow as Record<string, unknown>).phone_number
          );
        }
      }
      const history = all
        .filter((p) => p.student_id === studentId || (phoneKey && normalizeEthPhoneKey(p.student_phone) === phoneKey))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      if (history.length === 0) {
        await tgCall('sendMessage', {chat_id: chatId, text: 'No past payment submissions found.'});
        return;
      }
      const kb = history.slice(0, 8).map((p) => [
        {
          text: `${p.status === 'approved' ? '✅' : p.status === 'rejected' ? '❌' : '⏳'} ${p.amount} ETB · ${p.payment_method || 'Pay'} · ${(p.created_at || '').slice(0, 10)}`.slice(0, 60),
          callback_data: `p:v:${p.id}`,
        },
      ]);
      kb.push([{text: '« Student Profile', callback_data: `s:v:${studentId}`}]);
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: `🧾 <b>Past Payment History (${history.length})</b>\nTap any item to view its receipt image:`,
        parse_mode: 'HTML',
        reply_markup: {inline_keyboard: kb},
      });
      return;
    }
    if (data.startsWith('s:dev:') && canMutateStudents(caller.role)) {
      const studentId = data.slice(6);
      if (!supabase) {
        const s = ctx.sampleStore.students.find((x) => x.id === studentId);
        if (s) {
          s.active_device_id = null;
          s.active_session_token = null;
        }
      } else {
        const {data: stRow} = await supabase.from('students').select('*').eq('id', studentId).maybeSingle();
        if (stRow) {
          const patch = ctx.pickExistingColumns(
            stRow as Record<string, unknown>,
            [
              ['active_session_token', null],
              ['session_token', null],
              ['active_device_id', null],
              ['device_id', null],
              ['bound_device_id', null],
            ],
            {}
          );
          if (Object.keys(patch).length > 0) {
            await supabase.from('students').update(patch).eq('id', studentId);
          }
        }
      }
      await logInternalAudit(supabase, {
        actorTelegramId: userId,
        actorLabel: displayName,
        action: 'student.reset_device',
        targetType: 'student',
        targetId: studentId,
      });
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: '🔓 Device lock cleared. Student can sign in on a new phone.',
      });
      return;
    }
    if (data.startsWith('s:pwd:') && canMutateStudents(caller.role)) {
      const studentId = data.slice(6);
      const tempPassword = `EC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      const {salt, hash} = hashPassword(tempPassword);
      const formatted = `scrypt$${salt}$${hash}`;
      if (!supabase) {
        const s = ctx.sampleStore.students.find((x) => x.id === studentId);
        if (s) s.active_session_token = null;
      } else {
        const {data: stRow} = await supabase.from('students').select('*').eq('id', studentId).maybeSingle();
        if (!stRow) {
          await tgCall('sendMessage', {chat_id: chatId, text: 'Student not found.'});
          return;
        }
        const keys = new Set(Object.keys(stRow as Record<string, unknown>));
        const patch: Record<string, unknown> = {};
        if (keys.has('password_hash') && keys.has('password_salt')) {
          patch.password_salt = salt;
          patch.password_hash = hash;
        } else if (keys.has('password_hash')) {
          patch.password_hash = formatted;
        } else if (keys.has('hashed_password')) {
          patch.hashed_password = formatted;
        } else if (keys.has('password')) {
          patch.password = formatted;
        } else {
          await tgCall('sendMessage', {
            chat_id: chatId,
            text: '⚠️ Your students table has no password_hash column.',
          });
          return;
        }
        if (keys.has('active_session_token')) patch.active_session_token = null;
        if (keys.has('session_token')) patch.session_token = null;
        await supabase.from('students').update(patch).eq('id', studentId);
      }
      await logInternalAudit(supabase, {
        actorTelegramId: userId,
        actorLabel: displayName,
        action: 'student.reset_password',
        targetType: 'student',
        targetId: studentId,
      });
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: `🔑 <b>Temporary Password Created</b>\n\nPassword: <code>${tempPassword}</code>\n\n• Active sessions cleared.\n• Stored securely as a salted hash.\n• Share privately with the student.`,
        parse_mode: 'HTML',
      });
      return;
    }
    if (data.startsWith('s:gm:') && canMutateStudents(caller.role)) {
      const studentId = data.slice(5);
      const btns = DURATION_BUTTONS.map((d) => ({
        text: d.label,
        callback_data: `s:g:${studentId}:${d.minutes}`,
      }));
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: '🎁 Select package duration to grant:',
        reply_markup: {inline_keyboard: [btns.slice(0, 2), btns.slice(2, 4)]},
      });
      return;
    }
    if (data.startsWith('s:g:') && canMutateStudents(caller.role)) {
      const rest = data.slice(4);
      const splitIdx = rest.lastIndexOf(':');
      const studentId = rest.slice(0, splitIdx);
      const minutes = Number(rest.slice(splitIdx + 1));
      const expiresAt = new Date(Date.now() + minutes * 60 * 1000).toISOString();
      if (!supabase) {
        const s = ctx.sampleStore.students.find((x) => x.id === studentId);
        if (s) s.package_expires_at = expiresAt;
      } else {
        const {data: stRow} = await supabase.from('students').select('*').eq('id', studentId).maybeSingle();
        if (stRow) {
          const patch = ctx.pickExistingColumns(
            stRow as Record<string, unknown>,
            [
              ['package_expires_at', expiresAt],
              ['subscription_expires_at', expiresAt],
              ['expires_at', expiresAt],
              ['paid_until', expiresAt],
            ],
            {}
          );
          if (Object.keys(patch).length > 0) {
            await supabase.from('students').update(patch).eq('id', studentId);
          }
        }
      }
      await logInternalAudit(supabase, {
        actorTelegramId: userId,
        actorLabel: displayName,
        action: 'student.grant_package',
        targetType: 'student',
        targetId: studentId,
        details: ctx.formatDurationHuman(minutes),
      });
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: `🎁 Granted <b>${ctx.formatDurationHuman(minutes)}</b> access (expires ${expiresAt.slice(0, 10)}).`,
        parse_mode: 'HTML',
      });
      return;
    }
    if (data.startsWith('s:t:') && canMutateStudents(caller.role)) {
      const studentId = data.slice(4);
      let nextActive = false;
      if (!supabase) {
        const s = ctx.sampleStore.students.find((x) => x.id === studentId);
        if (s) {
          nextActive = !s.is_active;
          s.is_active = nextActive;
        }
      } else {
        const {data: stRow} = await supabase.from('students').select('*').eq('id', studentId).maybeSingle();
        if (stRow) {
          const cur = ctx.normalizeStudentRow(stRow as Record<string, unknown>);
          nextActive = !cur.is_active;
          const keys = new Set(Object.keys(stRow as Record<string, unknown>));
          const patch: Record<string, unknown> = {};
          if (keys.has('is_active')) patch.is_active = nextActive;
          else if (keys.has('status')) patch.status = nextActive ? 'active' : 'suspended';
          if (Object.keys(patch).length > 0) {
            await supabase.from('students').update(patch).eq('id', studentId);
          }
        }
      }
      await logInternalAudit(supabase, {
        actorTelegramId: userId,
        actorLabel: displayName,
        action: nextActive ? 'student.reactivate' : 'student.suspend',
        targetType: 'student',
        targetId: studentId,
      });
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: nextActive
          ? '✅ Student account reactivated.'
          : '⛔ Student account suspended (generic Support Team status shown in app).',
      });
      return;
    }
    return;
  }

  // 2. Handle Messages & Commands
  if (update.message && typeof update.message === 'object') {
    const msg = update.message as {
      text?: string;
      chat?: {id: number};
      from?: {id: number; first_name?: string; last_name?: string; username?: string};
    };
    const userId = String(msg.from?.id || '');
    const chatId = String(msg.chat?.id || userId);
    const text = String(msg.text || '').trim();
    const displayName = [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(' ') || 'Admin';
    const username = msg.from?.username || null;
    if (!text) return;

    // Handle one-time invite redemption via /start inv_<TOKEN>
    if (text.startsWith('/start inv_')) {
      const rawToken = text.slice('/start inv_'.length).trim();
      const result = await redeemInviteToken({
        supabase,
        rawToken,
        userId,
        displayName,
        username,
      });
      if (!result.ok || !result.role) {
        await tgCall('sendMessage', {
          chat_id: chatId,
          text: `❌ ${result.error || 'Invite failed.'}`,
        });
        return;
      }
      await sendMainMenu(
        chatId,
        result.role,
        `🎉 <b>Welcome, ${ctx.escapeHtml(displayName)}!</b>\nYour Telegram account is now connected as <b>${formatRoleAmLabel(result.role)}</b>.`
      );
      return;
    }

    const caller = await resolveCallerRole(supabase, userId, chatId);
    if (!caller.authorized) {
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: '🔒 This bot is restricted to authorized Ethio Concept team members. Ask a Super Admin for a one-time invite link.',
      });
      return;
    }

    // Check conversational reply prompts first
    const prompt = pendingPrompts.get(userId);
    if (prompt && prompt.expiresAt > Date.now() && !text.startsWith('/')) {
      pendingPrompts.delete(userId);
      if (prompt.type === 'find_student') {
        await sendStudentSearch(chatId, text, caller.role, ctx);
        return;
      }
      if (prompt.type === 'reject_custom' && canPayments(caller.role)) {
        await performTelegramReject({
          chatId,
          paymentId: prompt.paymentId,
          reason: text.slice(0, 300),
          actorId: userId,
          actorLabel: displayName,
          ctx,
        });
        return;
      }
      if (prompt.type === 'override_reason' && caller.role === 'super_admin') {
        await performTelegramApprove({
          chatId,
          paymentId: prompt.paymentId,
          durationMinutes: prompt.durationMinutes,
          actorId: userId,
          actorLabel: displayName,
          role: caller.role,
          overrideReason: text.slice(0, 300),
          ctx,
        });
        return;
      }
    }

    const cmd = text.split(/\s+/)[0].toLowerCase().split('@')[0];
    const arg = text.slice(text.indexOf(' ') > 0 ? text.indexOf(' ') + 1 : text.length).trim();

    if (cmd === '/start' || cmd === '/menu' || cmd === '/help') {
      await sendMainMenu(chatId, caller.role);
      return;
    }
    if (cmd === '/pending' && canPayments(caller.role)) {
      await sendPendingQueue(chatId, ctx);
      return;
    }
    if (cmd === '/find' && canStudents(caller.role)) {
      if (!arg) {
        pendingPrompts.set(userId, {type: 'find_student', expiresAt: Date.now() + 5 * 60 * 1000});
        await tgCall('sendMessage', {
          chat_id: chatId,
          text: 'Send phone number (e.g. 0911245890) or student name:',
          reply_markup: {force_reply: true},
        });
        return;
      }
      await sendStudentSearch(chatId, arg, caller.role, ctx);
      return;
    }
    if (cmd === '/invite' && caller.role === 'super_admin') {
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: 'Choose role for the one-time invite link:',
        reply_markup: {
          inline_keyboard: [
            [{text: '💰 Finance Admin', callback_data: 't:inv:finance_admin'}],
            [{text: '🛠 Support Admin', callback_data: 't:inv:support_admin'}],
            [{text: '🛡 Super Admin', callback_data: 't:inv:super_admin'}],
          ],
        },
      });
      return;
    }
    if (cmd === '/team' && caller.role === 'super_admin') {
      const {admins} = await listTelegramAdmins(supabase);
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: [
          `👥 <b>Active Bot Admins (${admins.filter((a) => a.is_active).length})</b>`,
          ...admins
            .filter((a) => a.is_active)
            .map((a) => `• ${ctx.escapeHtml(a.display_name)} (${formatRoleAmLabel(a.role)})`),
        ].join('\n'),
        parse_mode: 'HTML',
        reply_markup: {inline_keyboard: [[{text: '➕ Create Invite', callback_data: 'm:invite'}]]},
      });
      return;
    }
    if (cmd === '/stats') {
      const allPay = await loadAllPayments(ctx);
      const pending = allPay.filter((p) => p.status.toLowerCase() === 'pending').length;
      const approved = allPay.filter((p) => p.status.toLowerCase() === 'approved');
      const rev = approved.reduce((s, p) => s + (Number(p.amount) || 0), 0);
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: `📊 Pending: <b>${pending}</b> · Approved: <b>${approved.length}</b> · Revenue: <b>${rev.toLocaleString()} ETB</b>`,
        parse_mode: 'HTML',
      });
      return;
    }

    await sendMainMenu(chatId, caller.role);
  }
}
