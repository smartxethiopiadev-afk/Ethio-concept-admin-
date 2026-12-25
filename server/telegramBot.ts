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

export interface TelegramGroupSettings {
  pending_group_id: string | null;
  approved_group_id: string | null;
  rejected_group_id: string | null;
  updated_by: string | null;
  updated_at: string | null;
}

export type TelegramPaymentGroupKind = 'pending' | 'approved' | 'rejected';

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

const OVERDUE_THRESHOLD_MS = 12 * 60 * 60 * 1000;
const PAGE_SIZE = 8;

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

// Graceful in-memory fallbacks when telegram_admins / telegram_invites / telegram_bot_settings SQL hasn't been run yet
const memoryBotAdmins = new Map<string, TelegramAdminRecord>();
const memoryBotInvites = new Map<string, TelegramInviteRecord>();
let memoryGroupSettings: TelegramGroupSettings | null = null;

// Short-lived conversational state (also backed by stateless #REQ:... tags in ForceReply text)
type PendingPrompt =
  | {type: 'birr_amount'; paymentId: string; durationMinutes: number; expiresAt: number}
  | {type: 'reject_custom'; paymentId: string; expiresAt: number}
  | {
      type: 'override_reason';
      paymentId: string;
      durationMinutes: number;
      birrAmount: number;
      expiresAt: number;
    }
  | {type: 'custom_duration'; paymentId: string; expiresAt: number}
  | {type: 'student_grant_custom'; studentId: string; expiresAt: number}
  | {type: 'find_student'; expiresAt: number}
  | {type: 'search_tx'; expiresAt: number}
  | {type: 'register_student'; expiresAt: number};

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
  await registerTelegramCommands().catch(() => {});
  return {ok: res.ok, webhookUrl, description: res.description};
}

export async function registerTelegramCommands(): Promise<{ok: boolean; description?: string}> {
  return tgCall('setMyCommands', {
    commands: [
      {command: 'menu', description: 'Open main admin command center'},
      {command: 'pending', description: 'Review pending payment receipts'},
      {command: 'overdue', description: 'Pending receipts older than 12h'},
      {command: 'duplicates', description: 'Inspect flagged duplicate receipts'},
      {command: 'recent', description: 'Recently approved or rejected receipts'},
      {command: 'approve', description: 'Approve a receipt by ID (Birr required)'},
      {command: 'tx', description: 'Search payments by TX ref, phone, or name'},
      {command: 'report', description: 'Revenue, approval rate & bank breakdown'},
      {command: 'find', description: 'Lookup student by phone or name'},
      {command: 'register', description: 'Register a new student account'},
      {command: 'invite', description: 'Create one-time admin invite link'},
      {command: 'addadmin', description: 'Add Telegram bot admin by User ID'},
      {command: 'removeadmin', description: 'Remove Telegram bot admin by User ID'},
      {command: 'team', description: 'Manage Telegram bot admins'},
      {command: 'groups', description: 'View 3 payment forwarding groups'},
      {command: 'setpending', description: 'Use this group for Pending receipts'},
      {command: 'setapproved', description: 'Use this group for Approved receipts'},
      {command: 'setrejected', description: 'Use this group for Rejected receipts'},
      {command: 'groupid', description: 'Show current group chat & your user ID'},
      {command: 'audit', description: 'View recent internal admin audit logs'},
      {command: 'status', description: 'Check bot, webhook & DB health'},
      {command: 'cancel', description: 'Cancel active reply prompt'},
    ],
  });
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

export async function addOrUpdateTelegramAdmin(
  supabase: SupabaseClient | null,
  params: {
    telegram_user_id: string;
    display_name: string;
    username?: string | null;
    role: TelegramBotRole;
    invited_by: string;
  }
): Promise<{admin: TelegramAdminRecord; storage: 'supabase' | 'memory'; needsSql: boolean}> {
  const userId = String(params.telegram_user_id || '').trim();
  if (!/^\d{4,20}$/.test(userId)) {
    throw new Error('Telegram User ID must be numeric (4 to 20 digits).');
  }
  const allowedRoles: TelegramBotRole[] = ['super_admin', 'finance_admin', 'support_admin'];
  if (!allowedRoles.includes(params.role)) {
    throw new Error('Invalid Telegram bot role.');
  }
  const cleanName = params.display_name.trim().slice(0, 80) || `Admin ${userId.slice(-4)}`;
  const cleanUsername = params.username
    ? params.username.trim().replace(/^@/, '').slice(0, 64) || null
    : null;
  const record: TelegramAdminRecord = {
    telegram_user_id: userId,
    display_name: cleanName,
    username: cleanUsername,
    role: params.role,
    is_active: true,
    invited_by: params.invited_by.slice(0, 80),
    created_at: new Date().toISOString(),
  };

  if (supabase) {
    const {error} = await supabase.from('telegram_admins').upsert(record, {
      onConflict: 'telegram_user_id',
    });
    if (!error) {
      return {admin: record, storage: 'supabase', needsSql: false};
    }
    if (!isMissingTableError(error)) {
      throw error;
    }
    memoryBotAdmins.set(userId, record);
    return {admin: record, storage: 'memory', needsSql: true};
  }

  memoryBotAdmins.set(userId, record);
  return {admin: record, storage: 'memory', needsSql: false};
}

export async function updateTelegramAdmin(
  supabase: SupabaseClient | null,
  telegramUserId: string,
  patch: {role?: TelegramBotRole; is_active?: boolean; display_name?: string}
): Promise<{ok: boolean; storage: 'supabase' | 'memory'; needsSql: boolean}> {
  const userId = String(telegramUserId || '').trim();
  if (!userId || getBootstrapAdminIds().includes(userId)) {
    return {ok: false, storage: supabase ? 'supabase' : 'memory', needsSql: false};
  }
  const updatePayload: Record<string, unknown> = {};
  if (patch.role && ['super_admin', 'finance_admin', 'support_admin'].includes(patch.role)) {
    updatePayload.role = patch.role;
  }
  if (typeof patch.is_active === 'boolean') {
    updatePayload.is_active = patch.is_active;
  }
  if (typeof patch.display_name === 'string' && patch.display_name.trim()) {
    updatePayload.display_name = patch.display_name.trim().slice(0, 80);
  }
  if (Object.keys(updatePayload).length === 0) {
    return {ok: false, storage: supabase ? 'supabase' : 'memory', needsSql: false};
  }

  if (supabase) {
    const {error} = await supabase
      .from('telegram_admins')
      .update(updatePayload)
      .eq('telegram_user_id', userId);
    if (!error) return {ok: true, storage: 'supabase', needsSql: false};
    if (!isMissingTableError(error)) throw error;
    const mem = memoryBotAdmins.get(userId);
    if (!mem) return {ok: false, storage: 'memory', needsSql: true};
    Object.assign(mem, updatePayload);
    return {ok: true, storage: 'memory', needsSql: true};
  }

  const mem = memoryBotAdmins.get(userId);
  if (!mem) return {ok: false, storage: 'memory', needsSql: false};
  Object.assign(mem, updatePayload);
  return {ok: true, storage: 'memory', needsSql: false};
}

function normalizeGroupChatId(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s) return null;
  if (!/^-?\d{5,20}$/.test(s)) {
    throw new Error('Group Chat ID must be a valid Telegram numeric ID (e.g. -1001234567890).');
  }
  return s;
}

function getEnvGroupSettings(): TelegramGroupSettings {
  const safeEnv = (key: string): string | null => {
    const v = (process.env[key] || '').trim();
    return v && /^-?\d{5,20}$/.test(v) ? v : null;
  };
  return {
    pending_group_id: safeEnv('TELEGRAM_PENDING_GROUP_ID'),
    approved_group_id: safeEnv('TELEGRAM_APPROVED_GROUP_ID'),
    rejected_group_id: safeEnv('TELEGRAM_REJECTED_GROUP_ID'),
    updated_by: null,
    updated_at: null,
  };
}

export async function getTelegramGroupSettings(
  supabase: SupabaseClient | null
): Promise<{settings: TelegramGroupSettings; storage: 'supabase' | 'memory' | 'env'; needsSql: boolean}> {
  const envDefaults = getEnvGroupSettings();

  if (supabase) {
    const {data, error} = await supabase
      .from('telegram_bot_settings')
      .select('pending_group_id, approved_group_id, rejected_group_id, updated_by, updated_at')
      .eq('id', 'default')
      .maybeSingle();

    if (!error) {
      if (data) {
        return {
          settings: {
            pending_group_id: data.pending_group_id ? String(data.pending_group_id) : envDefaults.pending_group_id,
            approved_group_id: data.approved_group_id ? String(data.approved_group_id) : envDefaults.approved_group_id,
            rejected_group_id: data.rejected_group_id ? String(data.rejected_group_id) : envDefaults.rejected_group_id,
            updated_by: data.updated_by ? String(data.updated_by) : null,
            updated_at: data.updated_at ? String(data.updated_at) : null,
          },
          storage: 'supabase',
          needsSql: false,
        };
      }
      return {
        settings: memoryGroupSettings || envDefaults,
        storage: 'supabase',
        needsSql: false,
      };
    }

    if (isMissingTableError(error)) {
      return {
        settings: memoryGroupSettings || envDefaults,
        storage: memoryGroupSettings ? 'memory' : 'env',
        needsSql: true,
      };
    }
    throw error;
  }

  return {
    settings: memoryGroupSettings || envDefaults,
    storage: memoryGroupSettings ? 'memory' : 'env',
    needsSql: false,
  };
}

export async function updateTelegramGroupSettings(
  supabase: SupabaseClient | null,
  patch: Partial<Pick<TelegramGroupSettings, 'pending_group_id' | 'approved_group_id' | 'rejected_group_id'>>,
  updatedBy: string
): Promise<{settings: TelegramGroupSettings; storage: 'supabase' | 'memory'; needsSql: boolean}> {
  const current = await getTelegramGroupSettings(supabase);
  const next: TelegramGroupSettings = {
    pending_group_id:
      'pending_group_id' in patch
        ? normalizeGroupChatId(patch.pending_group_id)
        : current.settings.pending_group_id,
    approved_group_id:
      'approved_group_id' in patch
        ? normalizeGroupChatId(patch.approved_group_id)
        : current.settings.approved_group_id,
    rejected_group_id:
      'rejected_group_id' in patch
        ? normalizeGroupChatId(patch.rejected_group_id)
        : current.settings.rejected_group_id,
    updated_by: updatedBy.slice(0, 80),
    updated_at: new Date().toISOString(),
  };

  memoryGroupSettings = next;

  if (supabase) {
    const {error} = await supabase.from('telegram_bot_settings').upsert(
      {
        id: 'default',
        pending_group_id: next.pending_group_id,
        approved_group_id: next.approved_group_id,
        rejected_group_id: next.rejected_group_id,
        updated_by: next.updated_by,
        updated_at: next.updated_at,
      },
      {onConflict: 'id'}
    );
    if (!error) {
      return {settings: next, storage: 'supabase', needsSql: false};
    }
    if (isMissingTableError(error)) {
      return {settings: next, storage: 'memory', needsSql: true};
    }
    throw error;
  }

  return {settings: next, storage: 'memory', needsSql: false};
}

export async function sendGroupTestMessage(params: {
  groupId: string;
  groupKind: TelegramPaymentGroupKind;
  actorLabel: string;
  escapeHtml: (s: unknown) => string;
}): Promise<{ok: boolean; description?: string}> {
  const cleanId = normalizeGroupChatId(params.groupId);
  if (!cleanId) return {ok: false, description: 'Group Chat ID is empty.'};
  const label =
    params.groupKind === 'pending'
      ? '⏳ PENDING PAYMENTS GROUP'
      : params.groupKind === 'approved'
        ? '✅ APPROVED PAYMENTS GROUP'
        : '❌ REJECTED PAYMENTS GROUP';
  const res = await tgCall('sendMessage', {
    chat_id: cleanId,
    text: [
      `<b>${label}</b>`,
      'Test connection successful! Payment receipts (photo + amount) for this status will be forwarded here.',
      `Triggered by: ${params.escapeHtml(params.actorLabel)}`,
    ].join('\n'),
    parse_mode: 'HTML',
  });
  return {ok: res.ok, description: res.description};
}

export async function forwardPaymentToStatusGroup(params: {
  supabase: SupabaseClient | null;
  payment: Record<string, unknown> | PaymentSubmission;
  status: TelegramPaymentGroupKind;
  amount?: number | null;
  submittedAmount?: number | null;
  durationLabel?: string | null;
  reason?: string | null;
  actorLabel?: string | null;
  source?: string | null;
  escapeHtml: (s: unknown) => string;
}): Promise<{ok: boolean; skipped?: boolean; groupId?: string; description?: string}> {
  if (!getBotToken()) {
    return {ok: false, skipped: true, description: 'TELEGRAM_BOT_TOKEN not configured'};
  }

  const {settings} = await getTelegramGroupSettings(params.supabase);
  const groupId =
    params.status === 'pending'
      ? settings.pending_group_id
      : params.status === 'approved'
        ? settings.approved_group_id
        : settings.rejected_group_id;

  if (!groupId) {
    return {ok: false, skipped: true, description: `No ${params.status} group configured.`};
  }

  const row = params.payment as Record<string, unknown>;
  const paymentId = String(row.id || '').trim();
  const studentName = String(row.student_name || 'Student');
  const phone = String(row.student_phone || row.user_phone || '—');
  const method = String(row.payment_method || row.method || 'Transfer');
  const pkg = String(row.package_name || row.package_type || 'Standard');
  const ref = String(row.transaction_ref || row.reference || '—');
  const rawRowAmount = Number(row.amount_paid ?? row.amount ?? 0);
  const submitted =
    typeof params.submittedAmount === 'number' && params.submittedAmount > 0
      ? params.submittedAmount
      : rawRowAmount > 0
        ? rawRowAmount
        : 0;
  const effectiveAmount =
    typeof params.amount === 'number' && params.amount > 0
      ? params.amount
      : rawRowAmount > 0
        ? rawRowAmount
        : 0;

  const esc = params.escapeHtml;
  const header =
    params.status === 'pending'
      ? '⏳ <b>PENDING PAYMENT RECEIPT</b>'
      : params.status === 'approved'
        ? '✅ <b>PAYMENT APPROVED</b>'
        : '❌ <b>PAYMENT REJECTED</b>';

  const amountLine =
    params.status === 'approved'
      ? submitted > 0 && Math.abs(submitted - effectiveAmount) >= 0.01
        ? `💰 <b>Verified Amount:</b> <b>${esc(effectiveAmount)} ETB</b> <i>(submitted: ${esc(submitted)} ETB)</i>`
        : `💰 <b>Verified Amount:</b> <b>${esc(effectiveAmount)} ETB</b>`
      : `💰 <b>Amount:</b> <b>${effectiveAmount > 0 ? `${esc(effectiveAmount)} ETB` : 'Not specified'}</b>`;

  const lines = [
    header,
    '',
    `👤 <b>Student:</b> ${esc(studentName)}`,
    `📱 <b>Phone:</b> <code>${esc(phone)}</code>`,
    amountLine,
    `💳 <b>Method:</b> ${esc(method)}`,
    `📦 <b>Package:</b> ${esc(pkg)}${params.durationLabel ? ` · <b>${esc(params.durationLabel)}</b>` : ''}`,
    `🆔 <b>Ref:</b> <code>${esc(ref)}</code>`,
    paymentId ? `🔖 <b>ID:</b> <code>${esc(paymentId)}</code>` : null,
    params.status === 'rejected' && params.reason
      ? `📝 <b>Reason:</b> ${esc(params.reason)}`
      : null,
    params.actorLabel
      ? `🛡 <b>By:</b> ${esc(params.actorLabel)}${params.source ? ` (${esc(params.source)})` : ''}`
      : null,
    `🕒 ${esc(new Date().toISOString().slice(0, 16).replace('T', ' '))}`,
  ].filter(Boolean);

  const caption = lines.join('\n').slice(0, 1020);
  const replyMarkup =
    params.status === 'pending' && paymentId
      ? {
          inline_keyboard: [
            [
              {text: '✅ Approve (Enter Birr)', callback_data: `p:a:${paymentId}`},
              {text: '❌ Reject', callback_data: `p:r:${paymentId}`},
            ],
            [{text: '🔍 Inspect Details', callback_data: `p:v:${paymentId}`}],
          ],
        }
      : paymentId
        ? {
            inline_keyboard: [[{text: '🔍 Inspect Receipt', callback_data: `p:v:${paymentId}`}]],
          }
        : undefined;

  const fileId = row.telegram_file_id ? String(row.telegram_file_id).trim() : '';
  if (fileId && !fileId.startsWith('demo_')) {
    const sent = await tgCall('sendPhoto', {
      chat_id: groupId,
      photo: fileId,
      caption,
      parse_mode: 'HTML',
      ...(replyMarkup ? {reply_markup: replyMarkup} : {}),
    });
    if (sent.ok) return {ok: true, groupId};
  }

  // Fallback: copy original Telegram message if both chat_id and message_id are present
  const origChatId = row.telegram_chat_id ? String(row.telegram_chat_id).trim() : '';
  const origMsgId = row.telegram_message_id ? Number(row.telegram_message_id) : NaN;
  if (origChatId && Number.isFinite(origMsgId)) {
    const copied = await tgCall('copyMessage', {
      chat_id: groupId,
      from_chat_id: origChatId,
      message_id: origMsgId,
      caption,
      parse_mode: 'HTML',
      ...(replyMarkup ? {reply_markup: replyMarkup} : {}),
    });
    if (copied.ok) return {ok: true, groupId};
  }

  // Fallback: HTTPS receipt_image_url
  const imageUrl = row.receipt_image_url ? String(row.receipt_image_url).trim() : '';
  if (imageUrl && imageUrl.startsWith('https://')) {
    const sentUrl = await tgCall('sendPhoto', {
      chat_id: groupId,
      photo: imageUrl,
      caption,
      parse_mode: 'HTML',
      ...(replyMarkup ? {reply_markup: replyMarkup} : {}),
    });
    if (sentUrl.ok) return {ok: true, groupId};
  }

  // Final fallback: text message with full details & amount
  const textRes = await tgCall('sendMessage', {
    chat_id: groupId,
    text: caption,
    parse_mode: 'HTML',
    ...(replyMarkup ? {reply_markup: replyMarkup} : {}),
  });
  return {ok: textRes.ok, groupId, description: textRes.description};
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

function isOverdue(iso: string | null | undefined): boolean {
  if (!iso) return false;
  const ts = new Date(iso).getTime();
  return Number.isFinite(ts) && Date.now() - ts > OVERDUE_THRESHOLD_MS;
}

function formatAgeCompact(iso: string | null | undefined): string {
  if (!iso) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.floor(diffMin / 60);
  if (hrs < 48) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function parseCustomDurationInput(raw: string): number | null {
  const s = raw.trim().toLowerCase();
  const match = s.match(/^(\d+(?:\.\d+)?)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|mo|month|months|y|yr|yrs|year|years)?$/);
  if (!match) return null;
  const val = Number(match[1]);
  if (!Number.isFinite(val) || val <= 0) return null;
  const unit = match[2] || 'm';
  let minutes = val;
  if (unit.startsWith('h')) minutes = val * 60;
  else if (unit.startsWith('d')) minutes = val * 1440;
  else if (unit === 'mo' || unit.startsWith('month')) minutes = val * 43200;
  else if (unit.startsWith('y')) minutes = val * 525600;
  const rounded = Math.round(minutes);
  if (rounded < 1 || rounded > 5256000) return null;
  return rounded;
}

function parseBirrAmountInput(raw: string): number | null {
  const cleaned = String(raw || '')
    .replace(/,/g, '')
    .replace(/\b(etb|birr|br)\b/gi, '')
    .trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
  const val = Number(cleaned);
  // Reject 0, negative, or accidental phone numbers (> 500,000 ETB)
  if (!Number.isFinite(val) || val <= 0 || val > 500000) return null;
  return Math.round(val * 100) / 100;
}

function parseStatelessReplyPrompt(replyText: string | undefined): PendingPrompt | null {
  if (!replyText) return null;
  const m = replyText.match(/#REQ:([A-Z_]+)(?::([^\s\]]+))?/);
  if (!m) return null;
  const kind = m[1];
  const arg = m[2] || '';
  const expiresAt = Date.now() + 10 * 60 * 1000;
  if (kind === 'FIND') return {type: 'find_student', expiresAt};
  if (kind === 'TX') return {type: 'search_tx', expiresAt};
  if (kind === 'REG') return {type: 'register_student', expiresAt};
  if (kind === 'RX' && arg) return {type: 'reject_custom', paymentId: arg, expiresAt};
  if (kind === 'DM' && arg) return {type: 'custom_duration', paymentId: arg, expiresAt};
  if (kind === 'SGM' && arg) return {type: 'student_grant_custom', studentId: arg, expiresAt};
  if (kind === 'BIRR' && arg) {
    const parts = arg.includes('|') ? arg.split('|') : [];
    const paymentId = parts.length === 2 ? parts[0] : arg.slice(0, arg.lastIndexOf('_'));
    const minsStr = parts.length === 2 ? parts[1] : arg.slice(arg.lastIndexOf('_') + 1);
    const durationMinutes = Number(minsStr) || 525600;
    if (paymentId) return {type: 'birr_amount', paymentId, durationMinutes, expiresAt};
  }
  if (kind === 'OV' && arg) {
    if (arg.includes('|')) {
      const [paymentId, minsStr, birrStr] = arg.split('|');
      const durationMinutes = Number(minsStr) || 525600;
      const birrAmount = Number(birrStr) || 0;
      if (paymentId && birrAmount > 0) {
        return {type: 'override_reason', paymentId, durationMinutes, birrAmount, expiresAt};
      }
    } else {
      const idx = arg.lastIndexOf('_');
      if (idx > 0) {
        const paymentId = arg.slice(0, idx);
        const durationMinutes = Number(arg.slice(idx + 1)) || 525600;
        return {type: 'override_reason', paymentId, durationMinutes, birrAmount: 0, expiresAt};
      }
    }
  }
  return null;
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

async function syncOriginalTelegramCard(params: {
  rawRow: Record<string, unknown>;
  action: 'approved' | 'rejected';
  durationLabel?: string;
  verifiedAmount?: number;
  reason?: string;
  actorLabel: string;
  escapeHtml: (s: unknown) => string;
}): Promise<void> {
  const rawMsgId = params.rawRow.telegram_message_id;
  if (!rawMsgId) return;
  const messageId = Number(rawMsgId);
  if (!Number.isFinite(messageId)) return;

  const chatIds = getBootstrapAdminIds();
  const targetChat =
    (params.rawRow.telegram_chat_id ? String(params.rawRow.telegram_chat_id) : '') ||
    chatIds[0] ||
    '';
  if (!targetChat) return;

  const studentName = String(params.rawRow.student_name || 'Student');
  const phone = String(params.rawRow.user_phone || params.rawRow.student_phone || '');
  const amount =
    typeof params.verifiedAmount === 'number' && params.verifiedAmount > 0
      ? params.verifiedAmount
      : Number(params.rawRow.amount_paid ?? params.rawRow.amount ?? 0);
  const ref = String(params.rawRow.transaction_ref || '—');

  const statusBlock =
    params.action === 'approved'
      ? `✅ <b>APPROVED (${params.escapeHtml(params.durationLabel || 'Active')})</b>`
      : `❌ <b>REJECTED</b>`;
  const caption = [
    statusBlock,
    `👤 ${params.escapeHtml(studentName)} · <code>${params.escapeHtml(phone)}</code>`,
    `💰 ${params.escapeHtml(amount)} ETB · Ref: <code>${params.escapeHtml(ref)}</code>`,
    params.action === 'rejected' && params.reason
      ? `📝 ${params.escapeHtml(params.reason)}`
      : null,
    `🛡 Internal: ${params.escapeHtml(params.actorLabel)} · ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
    `📱 Student App: <b>${PUBLIC_SUPPORT_TEAM_LABEL}</b>`,
  ]
    .filter(Boolean)
    .join('\n');

  const edited = await tgCall('editMessageCaption', {
    chat_id: targetChat,
    message_id: messageId,
    caption,
    parse_mode: 'HTML',
    reply_markup: {inline_keyboard: []},
  });
  if (!edited.ok) {
    await tgCall('editMessageReplyMarkup', {
      chat_id: targetChat,
      message_id: messageId,
      reply_markup: {inline_keyboard: []},
    }).catch(() => {});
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

function formatRoleLabel(role: TelegramBotRole): string {
  if (role === 'super_admin') return 'Super Admin';
  if (role === 'finance_admin') return 'Finance Admin';
  return 'Support Admin';
}

function buildMainMenuKeyboard(role: TelegramBotRole) {
  const rows: Array<Array<{text: string; callback_data: string}>> = [];
  if (canPayments(role)) {
    rows.push([
      {text: '📋 Pending Queue', callback_data: 'm:pending:0'},
      {text: '⏰ Overdue (>12h)', callback_data: 'm:overdue'},
    ]);
    rows.push([
      {text: '🚨 Duplicate Alerts', callback_data: 'm:dups'},
      {text: '✅ Recent Decisions', callback_data: 'm:recent'},
    ]);
    rows.push([
      {text: '💳 Search TX / Payment', callback_data: 'm:tx'},
      {text: '📊 Financial Report', callback_data: 'm:report'},
    ]);
  } else {
    rows.push([{text: '📊 Quick Stats', callback_data: 'm:report'}]);
  }
  if (canStudents(role)) {
    const stuRow: Array<{text: string; callback_data: string}> = [
      {text: '🔍 Find Student', callback_data: 'm:find'},
    ];
    if (canMutateStudents(role)) {
      stuRow.push({text: '➕ Register Student', callback_data: 'm:reg'});
    }
    rows.push(stuRow);
  }
  if (role === 'super_admin') {
    rows.push([
      {text: '🔗 Invite Admin', callback_data: 'm:invite'},
      {text: '👥 Manage Team', callback_data: 'm:team'},
    ]);
    rows.push([
      {text: '📣 3 Payment Groups', callback_data: 'm:groups'},
      {text: '📜 Audit Logs', callback_data: 'm:audit'},
    ]);
    rows.push([{text: '🩺 Bot Health', callback_data: 'm:status'}]);
  } else {
    rows.push([{text: '🩺 Bot Health', callback_data: 'm:status'}]);
  }
  return {inline_keyboard: rows};
}

async function sendMainMenu(
  chatId: string,
  role: TelegramBotRole,
  ctx: TelegramBotContext,
  greeting?: string
) {
  let summaryLine = '';
  try {
    const all = await loadAllPayments(ctx);
    const pending = all.filter((p) => p.status.toLowerCase() === 'pending');
    const overdue = pending.filter((p) => isOverdue(p.created_at)).length;
    const dupCount = pending.filter((p) => ctx.findDuplicatePayment(p, all)).length;
    const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
    const todayRev = all
      .filter((p) => {
        if (p.status.toLowerCase() !== 'approved') return false;
        const ts = new Date(p.reviewed_at || p.created_at).getTime();
        return Number.isFinite(ts) && ts >= dayAgo;
      })
      .reduce((s, p) => s + (Number(p.amount) || 0), 0);
    summaryLine = `\n⏳ Pending: <b>${pending.length}</b> · ⏰ Overdue: <b>${overdue}</b> · 🚨 Dups: <b>${dupCount}</b>\n💰 Last 24h Verified: <b>${todayRev.toLocaleString()} ETB</b>`;
  } catch {
    // non-fatal
  }

  const text = [
    greeting || '🤖 <b>Ethio Concept Command Center</b>',
    `🛡 Role: <b>${formatRoleLabel(role)}</b>${summaryLine}`,
    '',
    '<b>Quick Commands:</b>',
    canPayments(role) ? '• /pending · /overdue · /duplicates · /recent' : null,
    canPayments(role) ? '• /approve <code>ID</code> · /tx <code>FT25...</code> · /report' : '• /report',
    canStudents(role) ? '• /find <code>0911...</code> · /register' : null,
    role === 'super_admin'
      ? '• /invite · /addadmin · /removeadmin · /team\n• /groups · /setpending · /setapproved · /setrejected · /audit'
      : null,
    '• /groupid · /status · /cancel',
    '',
    '<i>Privacy Shield: Student mobile apps only ever see "Support Team". Personal Telegram IDs & names are logged strictly internally.</i>',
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
    .limit(1000);
  if (error) throw error;
  return (data || []).map((r) => ctx.normalizePaymentRow(r as Record<string, unknown>));
}

async function sendPendingQueue(chatId: string, ctx: TelegramBotContext, page = 0) {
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

  const totalPages = Math.max(1, Math.ceil(pending.length / PAGE_SIZE));
  const safePage = Math.max(0, Math.min(totalPages - 1, page));
  const slice = pending.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const rows: Array<Array<{text: string; callback_data: string}>> = slice.map((p) => {
    const dup = ctx.findDuplicatePayment(p, all);
    const over = isOverdue(p.created_at);
    const flag = dup ? (dup.isApprovedMatch ? '🚨DUP ' : '⚠️CHK ') : over ? '⏰ ' : '';
    return [
      {
        text: `${flag}${p.student_name.slice(0, 15)} · ${p.amount} ETB · ${formatAgeCompact(p.created_at)}`.slice(0, 60),
        callback_data: `p:v:${p.id}`,
      },
    ];
  });

  if (totalPages > 1) {
    const nav: Array<{text: string; callback_data: string}> = [];
    if (safePage > 0) nav.push({text: '◀️ Prev', callback_data: `m:pending:${safePage - 1}`});
    nav.push({text: `Page ${safePage + 1}/${totalPages}`, callback_data: `m:pending:${safePage}`});
    if (safePage < totalPages - 1) nav.push({text: 'Next ▶️', callback_data: `m:pending:${safePage + 1}`});
    rows.push(nav);
  }
  rows.push([
    {text: '⏰ Overdue', callback_data: 'm:overdue'},
    {text: '🚨 Duplicates', callback_data: 'm:dups'},
    {text: '« Menu', callback_data: 'm:home'},
  ]);

  await tgCall('sendMessage', {
    chat_id: chatId,
    text: `📋 <b>Pending Payments (${pending.length})</b> — Page ${safePage + 1}/${totalPages}\nTap any submission to inspect receipt photo, check duplicates & verify Birr amount:`,
    parse_mode: 'HTML',
    reply_markup: {inline_keyboard: rows},
  });
}

async function sendOverdueQueue(chatId: string, ctx: TelegramBotContext) {
  const all = await loadAllPayments(ctx);
  const overdue = all
    .filter((p) => String(p.status || '').toLowerCase() === 'pending' && isOverdue(p.created_at))
    .sort((a, b) => a.created_at.localeCompare(b.created_at)); // oldest first

  if (overdue.length === 0) {
    await tgCall('sendMessage', {
      chat_id: chatId,
      text: '🎉 Zero overdue receipts (>12 hours). All receipts are under SLA!',
      reply_markup: {inline_keyboard: [[{text: '📋 All Pending', callback_data: 'm:pending:0'}, {text: '« Menu', callback_data: 'm:home'}]]},
    });
    return;
  }

  const rows = overdue.slice(0, 10).map((p) => [
    {
      text: `⏰ ${p.student_name.slice(0, 15)} · ${p.amount} ETB · ${formatAgeCompact(p.created_at)}`.slice(0, 60),
      callback_data: `p:v:${p.id}`,
    },
  ]);
  rows.push([{text: '📋 All Pending', callback_data: 'm:pending:0'}, {text: '« Menu', callback_data: 'm:home'}]);

  await tgCall('sendMessage', {
    chat_id: chatId,
    text: `⏰ <b>Overdue Receipts (&gt;12h): ${overdue.length}</b>\nOldest waiting students listed first:`,
    parse_mode: 'HTML',
    reply_markup: {inline_keyboard: rows},
  });
}

async function sendDuplicatesQueue(chatId: string, ctx: TelegramBotContext) {
  const all = await loadAllPayments(ctx);
  const flagged = all
    .filter((p) => String(p.status || '').toLowerCase() === 'pending')
    .map((p) => ({p, dup: ctx.findDuplicatePayment(p, all)}))
    .filter((x): x is {p: PaymentSubmission; dup: PaymentDuplicateInfo} => Boolean(x.dup))
    .sort((a, b) => Number(b.dup.isApprovedMatch) - Number(a.dup.isApprovedMatch));

  if (flagged.length === 0) {
    await tgCall('sendMessage', {
      chat_id: chatId,
      text: '🛡 No duplicate TX references or receipt images flagged in the pending queue.',
      reply_markup: {inline_keyboard: [[{text: '📋 Pending', callback_data: 'm:pending:0'}, {text: '« Menu', callback_data: 'm:home'}]]},
    });
    return;
  }

  const rows = flagged.slice(0, 10).map(({p, dup}) => [
    {
      text: `${dup.isApprovedMatch ? '🚨APPROVED DUP' : '⚠️PENDING CHK'} ${p.student_name.slice(0, 14)} · ${p.amount} ETB`.slice(0, 60),
      callback_data: `p:v:${p.id}`,
    },
  ]);
  rows.push([{text: '« Menu', callback_data: 'm:home'}]);

  await tgCall('sendMessage', {
    chat_id: chatId,
    text: `🚨 <b>Flagged Duplicate Receipts (${flagged.length})</b>\n🚨 = Matches already-approved receipt (blocked for non-Super Admin)\n⚠️ = Matches another pending receipt`,
    parse_mode: 'HTML',
    reply_markup: {inline_keyboard: rows},
  });
}

async function sendRecentDecisions(chatId: string, ctx: TelegramBotContext) {
  const all = await loadAllPayments(ctx);
  const decided = all
    .filter((p) => {
      const st = String(p.status || '').toLowerCase();
      return st === 'approved' || st === 'rejected';
    })
    .sort((a, b) => (b.reviewed_at || b.created_at).localeCompare(a.reviewed_at || a.created_at))
    .slice(0, 10);

  if (decided.length === 0) {
    await tgCall('sendMessage', {
      chat_id: chatId,
      text: 'No reviewed payments yet.',
      reply_markup: {inline_keyboard: [[{text: '« Menu', callback_data: 'm:home'}]]},
    });
    return;
  }

  const rows = decided.map((p) => [
    {
      text: `${p.status === 'approved' ? '✅' : '❌'} ${p.student_name.slice(0, 15)} · ${p.amount} ETB · ${(p.reviewed_at || p.created_at).slice(0, 10)}`.slice(0, 60),
      callback_data: `p:v:${p.id}`,
    },
  ]);
  rows.push([{text: '« Menu', callback_data: 'm:home'}]);

  await tgCall('sendMessage', {
    chat_id: chatId,
    text: '✅ <b>Last 10 Reviewed Receipts</b>\nTap any item to inspect its receipt image & details:',
    parse_mode: 'HTML',
    reply_markup: {inline_keyboard: rows},
  });
}

async function sendTxSearch(
  chatId: string,
  query: string,
  role: TelegramBotRole,
  ctx: TelegramBotContext
) {
  const all = await loadAllPayments(ctx);
  const q = query.trim().toLowerCase();
  const qNorm = q.replace(/[^a-z0-9]/g, '');
  const hits = all
    .filter((p) => {
      const refNorm = String(p.transaction_ref || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      return (
        p.id.toLowerCase() === q ||
        p.student_name.toLowerCase().includes(q) ||
        String(p.transaction_ref || '').toLowerCase().includes(q) ||
        (qNorm.length >= 4 && refNorm.includes(qNorm)) ||
        phoneMatchesQuery(p.student_phone, query)
      );
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at));

  if (hits.length === 0) {
    await tgCall('sendMessage', {
      chat_id: chatId,
      text: `No payments found matching <code>${ctx.escapeHtml(query)}</code>.`,
      parse_mode: 'HTML',
      reply_markup: {inline_keyboard: [[{text: '« Menu', callback_data: 'm:home'}]]},
    });
    return;
  }

  if (hits.length === 1) {
    await sendPaymentDetail(chatId, hits[0].id, role, ctx);
    return;
  }

  const rows = hits.slice(0, 10).map((p) => [
    {
      text: `${p.status === 'approved' ? '✅' : p.status === 'rejected' ? '❌' : '⏳'} ${p.student_name.slice(0, 14)} · ${p.amount} ETB · ${(p.transaction_ref || 'NoRef').slice(0, 12)}`.slice(0, 60),
      callback_data: `p:v:${p.id}`,
    },
  ]);
  rows.push([{text: '« Menu', callback_data: 'm:home'}]);

  await tgCall('sendMessage', {
    chat_id: chatId,
    text: `💳 Found <b>${hits.length}</b> payment(s) for <code>${ctx.escapeHtml(query)}</code>:`,
    parse_mode: 'HTML',
    reply_markup: {inline_keyboard: rows},
  });
}

async function sendFinancialReport(chatId: string, ctx: TelegramBotContext) {
  const all = await loadAllPayments(ctx);
  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  const pending = all.filter((p) => p.status.toLowerCase() === 'pending');
  const overdue = pending.filter((p) => isOverdue(p.created_at));
  const approved = all.filter((p) => p.status.toLowerCase() === 'approved');
  const rejected = all.filter((p) => p.status.toLowerCase() === 'rejected');

  const sumRev = (arr: PaymentSubmission[]) =>
    arr.reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const within = (p: PaymentSubmission, ms: number) => {
    const ts = new Date(p.reviewed_at || p.created_at).getTime();
    return Number.isFinite(ts) && now - ts <= ms;
  };

  const todayRev = sumRev(approved.filter((p) => within(p, dayMs)));
  const weekRev = sumRev(approved.filter((p) => within(p, 7 * dayMs)));
  const monthRev = sumRev(approved.filter((p) => within(p, 30 * dayMs)));
  const totalRev = sumRev(approved);
  const decided = approved.length + rejected.length;
  const approvalRate = decided > 0 ? Math.round((approved.length / decided) * 100) : 0;
  const avgTicket = approved.length > 0 ? Math.round(totalRev / approved.length) : 0;
  const dupCount = pending.filter((p) => ctx.findDuplicatePayment(p, all)).length;

  const byMethod = new Map<string, {count: number; total: number}>();
  for (const p of approved) {
    const m = p.payment_method || 'Other';
    const cur = byMethod.get(m) || {count: 0, total: 0};
    cur.count += 1;
    cur.total += Number(p.amount) || 0;
    byMethod.set(m, cur);
  }
  const methodLines = Array.from(byMethod.entries())
    .sort((a, b) => b[1].total - a[1].total)
    .slice(0, 6)
    .map(([m, v]) => `• ${ctx.escapeHtml(m)}: <b>${v.total.toLocaleString()} ETB</b> (${v.count})`);

  const text = [
    '📊 <b>Revenue & Payment Operations Report</b>',
    '',
    '<b>Revenue (Approved):</b>',
    `• Last 24h: <b>${todayRev.toLocaleString()} ETB</b>`,
    `• Last 7 Days: <b>${weekRev.toLocaleString()} ETB</b>`,
    `• Last 30 Days: <b>${monthRev.toLocaleString()} ETB</b>`,
    `• All-Time: <b>${totalRev.toLocaleString()} ETB</b> (Avg ${avgTicket.toLocaleString()} ETB)`,
    '',
    '<b>Queue Health:</b>',
    `• ⏳ Pending: <b>${pending.length}</b> (⏰ Overdue &gt;12h: <b>${overdue.length}</b>)`,
    `• 🚨 Duplicate Flags in Pending: <b>${dupCount}</b>`,
    `• ✅ Approved: <b>${approved.length}</b> · ❌ Rejected: <b>${rejected.length}</b> (${approvalRate}% rate)`,
    methodLines.length > 0 ? '' : null,
    methodLines.length > 0 ? '<b>By Payment Method:</b>' : null,
    ...methodLines,
  ]
    .filter((x) => x !== null)
    .join('\n');

  await tgCall('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [
        [{text: '📋 Pending Queue', callback_data: 'm:pending:0'}, {text: '⏰ Overdue', callback_data: 'm:overdue'}],
        [{text: '« Menu', callback_data: 'm:home'}],
      ],
    },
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
  const over = String(p.status).toLowerCase() === 'pending' && isOverdue(p.created_at);

  const lines = [
    '🧾 <b>PAYMENT RECEIPT</b>',
    `👤 <b>Student:</b> ${ctx.escapeHtml(p.student_name)}`,
    `📱 <b>Phone:</b> <code>${ctx.escapeHtml(p.student_phone)}</code>`,
    `💳 <b>Method:</b> ${ctx.escapeHtml(p.payment_method || 'Transfer')}`,
    `💰 <b>Amount:</b> <b>${ctx.escapeHtml(p.amount)} ETB</b>`,
    `📦 <b>Package:</b> ${ctx.escapeHtml(p.package_name || 'Standard')}`,
    `🆔 <b>Ref:</b> <code>${ctx.escapeHtml(p.transaction_ref || '—')}</code>`,
    `📌 <b>Status:</b> ${ctx.escapeHtml(p.status.toUpperCase())}${over ? ' (⏰ OVERDUE &gt;12h)' : ''}`,
    `🕒 <b>Submitted:</b> ${ctx.escapeHtml(p.created_at?.slice(0, 16).replace('T', ' '))}`,
  ];

  if (p.status === 'rejected' && p.rejection_reason) {
    lines.push(`📝 <b>Reason:</b> ${ctx.escapeHtml(p.rejection_reason)}`);
  }
  if (p.duplicate_override_reason) {
    lines.push(`🛡 <b>Override Audit:</b> ${ctx.escapeHtml(p.duplicate_override_reason)}`);
  }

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
        {text: '❌ Reject Duplicate (Blocked)', callback_data: `p:r:${p.id}`},
      ]);
    } else {
      keyboard.push([
        {text: dup?.isApprovedMatch ? '⚠️ Override Approve' : '✅ Approve', callback_data: `p:a:${p.id}`},
        {text: '❌ Reject', callback_data: `p:r:${p.id}`},
      ]);
    }
  }
  if (dup?.matchedPayment?.id) {
    keyboard.push([
      {text: '🔍 Inspect Matched Receipt', callback_data: `p:v:${dup.matchedPayment.id}`},
    ]);
  }
  if (p.student_id) {
    keyboard.push([
      {text: '👤 View Student Profile', callback_data: `s:v:${p.student_id}`},
    ]);
  }
  if (canPayments(role)) {
    const fwdLabel =
      String(p.status).toLowerCase() === 'approved'
        ? '📤 Forward to Approved Group'
        : String(p.status).toLowerCase() === 'rejected'
          ? '📤 Forward to Rejected Group'
          : '📤 Forward to Pending Group';
    keyboard.push([{text: fwdLabel, callback_data: `p:fp:${p.id}`}]);
  }
  keyboard.push([{text: '« Pending Queue', callback_data: 'm:pending:0'}]);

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

async function promptRequiredBirrAmount(params: {
  chatId: string;
  paymentId: string;
  durationMinutes: number;
  actorId: string;
  role: TelegramBotRole;
  errorNotice?: string;
  ctx: TelegramBotContext;
}): Promise<void> {
  const {ctx, paymentId, durationMinutes, chatId, actorId, role} = params;
  const all = await loadAllPayments(ctx);
  const p = all.find((x) => x.id === paymentId);
  if (!p) {
    await tgCall('sendMessage', {chat_id: chatId, text: 'Payment submission not found.'});
    return;
  }
  if (String(p.status).toLowerCase() !== 'pending') {
    await tgCall('sendMessage', {
      chat_id: chatId,
      text: `⚠️ This payment is already <b>${ctx.escapeHtml(p.status.toUpperCase())}</b>.`,
      parse_mode: 'HTML',
    });
    return;
  }

  const dup = ctx.findDuplicatePayment(p, all);
  if (dup?.isApprovedMatch && role !== 'super_admin') {
    await tgCall('sendMessage', {
      chat_id: chatId,
      text: `🚫 <b>Duplicate Blocked</b>\nAlready approved for ${ctx.escapeHtml(dup.matchedPayment.student_name)} (${dup.matchedPayment.amount} ETB).\nOnly a Super Admin can override.`,
      parse_mode: 'HTML',
    });
    return;
  }

  pendingPrompts.set(actorId, {
    type: 'birr_amount',
    paymentId,
    durationMinutes,
    expiresAt: Date.now() + 10 * 60 * 1000,
  });

  const submittedNote =
    p.amount > 0
      ? `<b>${ctx.escapeHtml(p.amount)} ETB</b>`
      : '<i>0 ETB (Not specified by student)</i>';

  const lines = [
    params.errorNotice ? `⚠️ ${ctx.escapeHtml(params.errorNotice)}\n` : null,
    '💰 <b>Birr (ETB) Amount Required to Approve</b>',
    '',
    `👤 <b>Student:</b> ${ctx.escapeHtml(p.student_name)} (<code>${ctx.escapeHtml(p.student_phone)}</code>)`,
    `📦 <b>Package:</b> ${ctx.escapeHtml(p.package_name || 'Standard')}`,
    `💳 <b>Method:</b> ${ctx.escapeHtml(p.payment_method || 'Transfer')}`,
    `🆔 <b>Ref:</b> <code>${ctx.escapeHtml(p.transaction_ref || '—')}</code>`,
    `⏱ <b>Duration:</b> <b>${ctx.escapeHtml(ctx.formatDurationHuman(durationMinutes))}</b>`,
    `📄 <b>Submitted Amount:</b> ${submittedNote}`,
    dup?.isApprovedMatch
      ? '🚨 <b>Warning:</b> Duplicate match — Super Admin override reason will be requested next.'
      : null,
    '',
    '✍️ <b>Reply to this message with the exact Birr (ETB) amount</b> verified on the receipt (e.g. <code>250</code> or <code>500</code>):',
    '',
    `[#REQ:BIRR:${paymentId}|${durationMinutes}]`,
  ]
    .filter((x) => x !== null)
    .join('\n');

  await tgCall('sendMessage', {
    chat_id: chatId,
    text: lines,
    parse_mode: 'HTML',
    reply_markup: {force_reply: true},
  });
}

async function performTelegramApprove(params: {
  chatId: string;
  paymentId: string;
  durationMinutes: number;
  birrAmount: number;
  actorId: string;
  actorLabel: string;
  role: TelegramBotRole;
  overrideReason?: string;
  ctx: TelegramBotContext;
}) {
  const {ctx, paymentId, durationMinutes, birrAmount, role} = params;

  // Hard guard: never allow Telegram approval without a positive verified Birr amount!
  if (!Number.isFinite(birrAmount) || birrAmount <= 0 || birrAmount > 500000) {
    await promptRequiredBirrAmount({
      chatId: params.chatId,
      paymentId,
      durationMinutes,
      actorId: params.actorId,
      role,
      errorNotice: 'Birr amount is mandatory (> 0 ETB) before approving.',
      ctx,
    });
    return;
  }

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
          birrAmount,
          expiresAt: Date.now() + 10 * 60 * 1000,
        });
        await tgCall('sendMessage', {
          chat_id: params.chatId,
          text: `⚠️ Duplicate detected (${birrAmount} ETB). Reply with an audit reason (min 5 characters) to override & approve:\n\n[#REQ:OV:${paymentId}|${durationMinutes}|${birrAmount}]`,
          reply_markup: {force_reply: true},
        });
        return;
      }
    }
    const prevAmount = Number(payment.amount || 0);
    payment.amount = birrAmount;
    payment.status = 'approved';
    payment.duration_minutes = durationMinutes;
    payment.reviewed_at = new Date().toISOString();
    payment.approved_by = PUBLIC_SUPPORT_TEAM_LABEL;
    if (dup?.isApprovedMatch && params.overrideReason) {
      payment.duplicate_override_reason = params.overrideReason.trim();
    }
    await forwardPaymentToStatusGroup({
      supabase: null,
      payment,
      status: 'approved',
      amount: birrAmount,
      submittedAmount: prevAmount,
      durationLabel: ctx.formatDurationHuman(durationMinutes),
      actorLabel: params.actorLabel,
      source: 'Telegram Bot',
      escapeHtml: ctx.escapeHtml,
    }).catch(() => {});
    const diffLine =
      prevAmount > 0 && Math.abs(prevAmount - birrAmount) >= 0.01
        ? `\n📝 Amount updated: ${prevAmount} ETB → <b>${birrAmount} ETB</b>`
        : '';
    await tgCall('sendMessage', {
      chat_id: params.chatId,
      text: `✅ <b>Approved (${ctx.escapeHtml(ctx.formatDurationHuman(durationMinutes))})</b>\n💰 Verified Birr: <b>${birrAmount} ETB</b>${diffLine}\n📱 Mobile app label: <b>${PUBLIC_SUPPORT_TEAM_LABEL}</b>`,
      parse_mode: 'HTML',
      reply_markup: {inline_keyboard: [[{text: '« Pending Queue', callback_data: 'm:pending:0'}, {text: '📊 Report', callback_data: 'm:report'}]]},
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
    await syncOriginalTelegramCard({
      rawRow,
      action: target.status === 'approved' ? 'approved' : 'rejected',
      actorLabel: 'Dashboard/Other Admin',
      escapeHtml: ctx.escapeHtml,
    }).catch(() => {});
    await tgCall('sendMessage', {
      chat_id: params.chatId,
      text: `⚠️ Already ${target.status} (no duplicate approval allowed).`,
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
        birrAmount,
        expiresAt: Date.now() + 10 * 60 * 1000,
      });
      await tgCall('sendMessage', {
        chat_id: params.chatId,
        text: `⚠️ Duplicate receipt detected (${birrAmount} ETB). Reply with an audit reason (min 5 chars) to override & approve:\n\n[#REQ:OV:${paymentId}|${durationMinutes}|${birrAmount}]`,
        reply_markup: {force_reply: true},
      });
      return;
    }
  }

  // Student-facing label stays strictly generic ("Support Team") — NO Telegram ID or personal name!
  const durationHuman = ctx.formatDurationHuman(durationMinutes);
  const publicNotes = `Approved (${durationHuman}) by ${PUBLIC_SUPPORT_TEAM_LABEL}`;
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
  if (rpc.error && (rpc.error.code === 'PGRST202' || rpc.error.message?.includes('Could not find the function'))) {
    rpc = await supabase.rpc('approve_payment_submission', {
      submission_id: paymentId,
      duration_minutes: durationMinutes,
    });
  }
  if (rpc.error) {
    await tgCall('sendMessage', {chat_id: params.chatId, text: `❌ Approval failed: ${rpc.error.message}`});
    return;
  }

  // Persist verified Birr amount + internal audit columns
  const auditPatch = ctx.pickExistingColumns(
    rawRow,
    [
      ['amount_paid', birrAmount],
      ['amount', birrAmount],
      ['approved_by', PUBLIC_SUPPORT_TEAM_LABEL],
      ['reviewed_by_internal', `${params.actorLabel} (tg:${params.actorId})`],
      ...(hashes?.sha256 ? ([['receipt_sha256', hashes.sha256]] as Array<[string, unknown]>) : []),
      ...(hashes?.dhash ? ([['receipt_dhash', hashes.dhash]] as Array<[string, unknown]>) : []),
      ...(dup?.isApprovedMatch && params.overrideReason
        ? ([['duplicate_override_reason', params.overrideReason.trim()]] as Array<[string, unknown]>)
        : []),
    ],
    {amount_paid: birrAmount}
  );
  if (Object.keys(auditPatch).length > 0) {
    await supabase.from('payment_submissions').update(auditPatch).eq('id', paymentId);
  }

  const submittedAmount = Number(target.amount || 0);
  const amountChangeNote =
    submittedAmount > 0 && Math.abs(submittedAmount - birrAmount) >= 0.01
      ? ` (submitted ${submittedAmount} ETB)`
      : '';

  await logInternalAudit(supabase, {
    actorTelegramId: params.actorId,
    actorLabel: params.actorLabel,
    action: dup?.isApprovedMatch ? 'payment.approve_override' : 'payment.approve',
    targetType: 'payment_submission',
    targetId: paymentId,
    details: `${birrAmount} ETB${amountChangeNote} · ${durationHuman}${params.overrideReason ? ` · Override: ${params.overrideReason}` : ''}`,
  });

  // Sync original receipt message caption & clear buttons so no second admin double-clicks
  await syncOriginalTelegramCard({
    rawRow,
    action: 'approved',
    durationLabel: durationHuman,
    verifiedAmount: birrAmount,
    actorLabel: params.actorLabel,
    escapeHtml: ctx.escapeHtml,
  }).catch(() => {});

  // Forward receipt photo + verified amount to the configured Approved Group
  const fwdApproved = await forwardPaymentToStatusGroup({
    supabase,
    payment: rawRow,
    status: 'approved',
    amount: birrAmount,
    submittedAmount,
    durationLabel: durationHuman,
    actorLabel: params.actorLabel,
    source: 'Telegram Bot',
    escapeHtml: ctx.escapeHtml,
  }).catch(() => ({ok: false, skipped: true}));

  await tgCall('sendMessage', {
    chat_id: params.chatId,
    text: [
      `✅ <b>Approved (${ctx.escapeHtml(durationHuman)})</b>`,
      `👤 ${ctx.escapeHtml(target.student_name)} · <code>${ctx.escapeHtml(target.student_phone)}</code>`,
      `💰 Verified Birr: <b>${birrAmount} ETB</b>${amountChangeNote ? ctx.escapeHtml(amountChangeNote) : ''}`,
      fwdApproved.ok
        ? '📤 Forwarded photo + amount to <b>Approved Group</b>.'
        : null,
      `📱 Shown on student app: <b>${PUBLIC_SUPPORT_TEAM_LABEL}</b>`,
    ]
      .filter(Boolean)
      .join('\n'),
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [
        [
          {text: '« Pending Queue', callback_data: 'm:pending:0'},
          {text: '📊 Report', callback_data: 'm:report'},
        ],
      ],
    },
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
      reply_markup: {inline_keyboard: [[{text: '« Pending Queue', callback_data: 'm:pending:0'}]]},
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
    await syncOriginalTelegramCard({
      rawRow,
      action: String(rawRow.status).toLowerCase() === 'approved' ? 'approved' : 'rejected',
      actorLabel: 'Dashboard/Other Admin',
      escapeHtml: ctx.escapeHtml,
    }).catch(() => {});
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

  await syncOriginalTelegramCard({
    rawRow,
    action: 'rejected',
    reason,
    actorLabel: params.actorLabel,
    escapeHtml: ctx.escapeHtml,
  }).catch(() => {});

  // Forward receipt photo + amount + reason to the configured Rejected Group
  const fwdRejected = await forwardPaymentToStatusGroup({
    supabase,
    payment: rawRow,
    status: 'rejected',
    reason,
    actorLabel: params.actorLabel,
    source: 'Telegram Bot',
    escapeHtml: ctx.escapeHtml,
  }).catch(() => ({ok: false, skipped: true}));

  await tgCall('sendMessage', {
    chat_id: params.chatId,
    text: [
      '❌ <b>Rejected</b>',
      `Reason sent to student app: ${ctx.escapeHtml(reason)}`,
      fwdRejected.ok
        ? '📤 Forwarded photo + amount to <b>Rejected Group</b>.'
        : null,
      `<i>Signed as ${PUBLIC_SUPPORT_TEAM_LABEL} (no Telegram ID exposed).</i>`,
    ]
      .filter(Boolean)
      .join('\n'),
    parse_mode: 'HTML',
    reply_markup: {inline_keyboard: [[{text: '« Pending Queue', callback_data: 'm:pending:0'}]]},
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
    const {data, error} = await supabase.from('students').select('*').limit(600);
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
      reply_markup: {inline_keyboard: [[{text: '🔍 Try Again', callback_data: 'm:find'}, {text: '« Menu', callback_data: 'm:home'}]]},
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
  buttons.push([{text: '« Menu', callback_data: 'm:home'}]);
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

async function handleStudentGrantDuration(params: {
  chatId: string;
  studentId: string;
  minutes: number;
  actorId: string;
  actorLabel: string;
  ctx: TelegramBotContext;
}) {
  const {ctx, studentId, minutes} = params;
  const supabase = ctx.getSupabase();
  const expiresAt = new Date(Date.now() + minutes * 60 * 1000).toISOString();
  if (!supabase) {
    const s = ctx.sampleStore.students.find((x) => x.id === studentId);
    if (s) s.package_expires_at = expiresAt;
  } else {
    const {data: stRow} = await supabase.from('students').select('*').eq('id', studentId).maybeSingle();
    if (!stRow) {
      await tgCall('sendMessage', {chat_id: params.chatId, text: 'Student not found.'});
      return;
    }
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
  await logInternalAudit(supabase, {
    actorTelegramId: params.actorId,
    actorLabel: params.actorLabel,
    action: 'student.grant_package',
    targetType: 'student',
    targetId: studentId,
    details: ctx.formatDurationHuman(minutes),
  });
  await tgCall('sendMessage', {
    chat_id: params.chatId,
    text: `🎁 Granted <b>${ctx.escapeHtml(ctx.formatDurationHuman(minutes))}</b> access (expires ${expiresAt.slice(0, 10)}).`,
    parse_mode: 'HTML',
    reply_markup: {inline_keyboard: [[{text: '👤 Back to Student', callback_data: `s:v:${studentId}`}]]},
  });
}

async function handleRegisterStudentInput(params: {
  chatId: string;
  rawInput: string;
  actorId: string;
  actorLabel: string;
  ctx: TelegramBotContext;
}) {
  const {ctx, rawInput} = params;
  const parts = rawInput.split('|').map((s) => s.trim());
  const fullName = parts[0] || '';
  const rawPhone = parts[1] || '';
  const gradeNum = Number(parts[2] || 12);
  const grade = [9, 10, 11, 12].includes(gradeNum) ? gradeNum : 12;
  const stream = /^nat/i.test(parts[3] || '')
    ? 'Natural'
    : /^soc/i.test(parts[3] || '')
      ? 'Social'
      : 'General';

  const phoneKey = normalizeEthPhoneKey(rawPhone);
  if (fullName.length < 2 || !phoneKey || phoneKey.length < 9) {
    await tgCall('sendMessage', {
      chat_id: params.chatId,
      text: '❌ Format invalid. Send:\n<code>Abebe Kebede | 0911245890 | 12</code>\n(Optional 4th field: Natural or Social)',
      parse_mode: 'HTML',
    });
    return;
  }

  const canonicalPhone = rawPhone.startsWith('+') ? rawPhone.replace(/\s+/g, '') : `0${phoneKey}`;
  const tempPassword = `EC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const {salt, hash} = hashPassword(tempPassword);
  const formattedScrypt = `scrypt$${salt}$${hash}`;
  const nowIso = new Date().toISOString();
  const supabase = ctx.getSupabase();

  if (!supabase) {
    const dup = ctx.sampleStore.students.find((s) => normalizeEthPhoneKey(s.phone_number) === phoneKey);
    if (dup) {
      await tgCall('sendMessage', {
        chat_id: params.chatId,
        text: `⚠️ Student already exists: <b>${ctx.escapeHtml(dup.full_name)}</b> (<code>${ctx.escapeHtml(dup.phone_number)}</code>)`,
        parse_mode: 'HTML',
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
      package_expires_at: null,
      pending_packages: [],
      created_at: nowIso,
    };
    ctx.sampleStore.students.unshift(created);
    await tgCall('sendMessage', {
      chat_id: params.chatId,
      text: `✅ <b>Student Registered</b>\n\n👤 ${ctx.escapeHtml(fullName)}\n📱 <code>${ctx.escapeHtml(canonicalPhone)}</code>\n🎓 Grade ${grade} (${stream})\n🔑 Temp Password: <code>${tempPassword}</code>`,
      parse_mode: 'HTML',
      reply_markup: {inline_keyboard: [[{text: '👤 Open Profile', callback_data: `s:v:${created.id}`}]]},
    });
    return;
  }

  const {data: existingRows, error: listErr} = await supabase.from('students').select('*').limit(600);
  if (listErr) {
    await tgCall('sendMessage', {chat_id: params.chatId, text: `❌ DB Error: ${listErr.message}`});
    return;
  }
  const rows = (existingRows || []) as Record<string, unknown>[];
  const dupRow = rows.find((r) => {
    const p = String(r.phone_number ?? r.phone ?? '');
    return p && normalizeEthPhoneKey(p) === phoneKey;
  });
  if (dupRow) {
    await tgCall('sendMessage', {
      chat_id: params.chatId,
      text: `⚠️ Phone already registered to <b>${ctx.escapeHtml(String(dupRow.full_name || 'Student'))}</b>.`,
      parse_mode: 'HTML',
    });
    return;
  }

  const sampleRow = rows[0] || null;
  const payload = ctx.pickExistingColumns(
    sampleRow,
    [
      ['full_name', fullName],
      ['name', fullName],
      ['phone_number', canonicalPhone],
      ['phone', canonicalPhone],
      ['grade', grade],
      ['stream', stream],
      ['is_active', true],
      ['password_salt', sampleRow && 'password_salt' in sampleRow ? salt : undefined],
      ['password_hash', sampleRow && 'password_salt' in sampleRow ? hash : formattedScrypt],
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
      created_at: nowIso,
    }
  );

  const inserted = await supabase.from('students').insert(payload).select('*').single();
  if (inserted.error) {
    await tgCall('sendMessage', {chat_id: params.chatId, text: `❌ Insert failed: ${inserted.error.message}`});
    return;
  }
  const norm = ctx.normalizeStudentRow(inserted.data as Record<string, unknown>);
  await logInternalAudit(supabase, {
    actorTelegramId: params.actorId,
    actorLabel: params.actorLabel,
    action: 'student.register',
    targetType: 'student',
    targetId: norm.id,
    details: `${fullName} · ${canonicalPhone} · Grade ${grade}`,
  });

  await tgCall('sendMessage', {
    chat_id: params.chatId,
    text: `✅ <b>Student Registered</b>\n\n👤 ${ctx.escapeHtml(norm.full_name)}\n📱 <code>${ctx.escapeHtml(norm.phone_number)}</code>\n🎓 Grade ${grade} (${stream})\n🔑 Temp Password: <code>${tempPassword}</code>`,
    parse_mode: 'HTML',
    reply_markup: {inline_keyboard: [[{text: '👤 Open Profile', callback_data: `s:v:${norm.id}`}]]},
  });
}

async function sendAuditLogs(chatId: string, ctx: TelegramBotContext) {
  const supabase = ctx.getSupabase();
  if (!supabase) {
    await tgCall('sendMessage', {
      chat_id: chatId,
      text: '📜 Audit logs require live Supabase (`admin_audit_logs` table).',
    });
    return;
  }
  const {data, error} = await supabase
    .from('admin_audit_logs')
    .select('*')
    .order('created_at', {ascending: false})
    .limit(15);

  if (error) {
    await tgCall('sendMessage', {
      chat_id: chatId,
      text: isMissingTableError(error)
        ? '⚠️ Run `supabase_telegram_bot.sql` to enable `admin_audit_logs`.'
        : `❌ Error: ${error.message}`,
    });
    return;
  }
  const rows = (data || []) as Array<Record<string, unknown>>;
  if (rows.length === 0) {
    await tgCall('sendMessage', {chat_id: chatId, text: '📜 Audit log is empty.'});
    return;
  }
  const lines = rows.map(
    (r) =>
      `• <b>${ctx.escapeHtml(r.action)}</b> · ${ctx.escapeHtml(r.actor_ref)}\n  Target: <code>${ctx.escapeHtml(r.target_id)}</code>${r.details ? ` · ${ctx.escapeHtml(r.details)}` : ''}`
  );
  await tgCall('sendMessage', {
    chat_id: chatId,
    text: `📜 <b>Internal Audit Logs (Latest ${rows.length})</b>\n\n${lines.join('\n')}`,
    parse_mode: 'HTML',
    reply_markup: {inline_keyboard: [[{text: '« Menu', callback_data: 'm:home'}]]},
  });
}

async function sendBotStatus(chatId: string, role: TelegramBotRole, ctx: TelegramBotContext) {
  const supabase = ctx.getSupabase();
  let dbStatus = 'Demo Mode (In-Memory)';
  if (supabase) {
    const {error} = await supabase.from('payment_submissions').select('id').limit(1);
    dbStatus = error ? `❌ ${error.message}` : '✅ Connected (Supabase OK)';
  }
  const [{admins}, {settings: groups}] = await Promise.all([
    listTelegramAdmins(supabase),
    getTelegramGroupSettings(supabase),
  ]);
  await tgCall('sendMessage', {
    chat_id: chatId,
    text: [
      '🩺 <b>Ethio Concept Telegram Bot Status</b>',
      `💬 <b>Chat ID:</b> <code>${ctx.escapeHtml(chatId)}</code>`,
      `🛡 <b>Your Role:</b> ${formatRoleLabel(role)}`,
      `🔐 <b>Webhook Secret:</b> ${process.env.TELEGRAM_WEBHOOK_SECRET ? '✅ Active' : '⚠️ Optional (not set)'}`,
      `👥 <b>Active Bot Admins:</b> ${admins.filter((a) => a.is_active).length}`,
      `⏳ <b>Pending Group:</b> ${groups.pending_group_id ? `<code>${ctx.escapeHtml(groups.pending_group_id)}</code>` : 'Not set'}`,
      `✅ <b>Approved Group:</b> ${groups.approved_group_id ? `<code>${ctx.escapeHtml(groups.approved_group_id)}</code>` : 'Not set'}`,
      `❌ <b>Rejected Group:</b> ${groups.rejected_group_id ? `<code>${ctx.escapeHtml(groups.rejected_group_id)}</code>` : 'Not set'}`,
      `🗄 <b>Database:</b> ${ctx.escapeHtml(dbStatus)}`,
      `🔒 <b>Student App Privacy:</b> Shows "${PUBLIC_SUPPORT_TEAM_LABEL}" only`,
    ].join('\n'),
    parse_mode: 'HTML',
    reply_markup: {inline_keyboard: [[{text: '« Menu', callback_data: 'm:home'}]]},
  });
}

async function sendGroupsSummary(chatId: string, ctx: TelegramBotContext) {
  const {settings} = await getTelegramGroupSettings(ctx.getSupabase());
  const text = [
    '📣 <b>3 Payment Forwarding Groups</b>',
    '',
    `⏳ <b>Pending Group:</b> ${settings.pending_group_id ? `<code>${ctx.escapeHtml(settings.pending_group_id)}</code>` : '<i>Not configured</i>'}`,
    `✅ <b>Approved Group:</b> ${settings.approved_group_id ? `<code>${ctx.escapeHtml(settings.approved_group_id)}</code>` : '<i>Not configured</i>'}`,
    `❌ <b>Rejected Group:</b> ${settings.rejected_group_id ? `<code>${ctx.escapeHtml(settings.rejected_group_id)}</code>` : '<i>Not configured</i>'}`,
    '',
    '<b>Quick setup inside each Telegram group:</b>',
    '1. Add this bot as an admin inside each of the 3 groups.',
    '2. Inside the Pending group send <code>/setpending</code>',
    '3. Inside the Approved group send <code>/setapproved</code>',
    '4. Inside the Rejected group send <code>/setrejected</code>',
    '',
    'Every payment photo + exact ETB amount will be forwarded automatically!',
  ].join('\n');
  await tgCall('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    reply_markup: {inline_keyboard: [[{text: '« Menu', callback_data: 'm:home'}]]},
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

    // Navigation & reports
    if (data === 'm:home') {
      await sendMainMenu(chatId, caller.role, ctx);
      return;
    }
    if (data === 'm:pending' || data.startsWith('m:pending:')) {
      if (!canPayments(caller.role)) return;
      const page = data.startsWith('m:pending:') ? parseInt(data.slice(10), 10) || 0 : 0;
      await sendPendingQueue(chatId, ctx, page);
      return;
    }
    if (data === 'm:overdue' && canPayments(caller.role)) {
      await sendOverdueQueue(chatId, ctx);
      return;
    }
    if (data === 'm:dups' && canPayments(caller.role)) {
      await sendDuplicatesQueue(chatId, ctx);
      return;
    }
    if (data === 'm:recent' && canPayments(caller.role)) {
      await sendRecentDecisions(chatId, ctx);
      return;
    }
    if (data === 'm:tx' && canPayments(caller.role)) {
      pendingPrompts.set(userId, {type: 'search_tx', expiresAt: Date.now() + 5 * 60 * 1000});
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: '💳 Send TX Ref (e.g. <code>FT2509...</code>), Phone, or Student Name:\n\n[#REQ:TX]',
        parse_mode: 'HTML',
        reply_markup: {force_reply: true},
      });
      return;
    }
    if (data === 'm:report' || data === 'm:stats') {
      await sendFinancialReport(chatId, ctx);
      return;
    }
    if (data === 'm:find' && canStudents(caller.role)) {
      pendingPrompts.set(userId, {type: 'find_student', expiresAt: Date.now() + 5 * 60 * 1000});
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: '🔍 Send the student phone number (e.g. <code>0911245890</code> or <code>+2519...</code>) or name:\n\n[#REQ:FIND]',
        parse_mode: 'HTML',
        reply_markup: {force_reply: true},
      });
      return;
    }
    if (data === 'm:reg' && canMutateStudents(caller.role)) {
      pendingPrompts.set(userId, {type: 'register_student', expiresAt: Date.now() + 5 * 60 * 1000});
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: '➕ Send new student details separated by <code>|</code>:\n<code>Full Name | 0911245890 | Grade</code>\nExample: <code>Abebe Kebede | 0911245890 | 12 | Natural</code>\n\n[#REQ:REG]',
        parse_mode: 'HTML',
        reply_markup: {force_reply: true},
      });
      return;
    }
    if (data === 'm:audit' && caller.role === 'super_admin') {
      await sendAuditLogs(chatId, ctx);
      return;
    }
    if (data === 'm:groups' && caller.role === 'super_admin') {
      await sendGroupsSummary(chatId, ctx);
      return;
    }
    if (data === 'm:status') {
      await sendBotStatus(chatId, caller.role, ctx);
      return;
    }

    // Team & invites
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
          `🔗 <b>Invite Link Created (${formatRoleLabel(role)})</b>`,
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
          .map(
            (a) =>
              `• ${ctx.escapeHtml(a.display_name)} (<code>${ctx.escapeHtml(a.telegram_user_id)}</code>) — ${formatRoleLabel(a.role)}`
          ),
        '',
        'Add directly: <code>/addadmin 123456789 finance_admin Abebe</code>',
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
            text: `🗑 Revoke ${formatRoleLabel(inv.role)} invite`,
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
    if (data.startsWith('p:fp:') && canPayments(caller.role)) {
      const paymentId = data.slice(5);
      const all = await loadAllPayments(ctx);
      const p = all.find((x) => x.id === paymentId);
      if (!p) {
        await tgCall('sendMessage', {chat_id: chatId, text: 'Payment not found.'});
        return;
      }
      const stRaw = String(p.status || 'pending').toLowerCase();
      const targetKind: TelegramPaymentGroupKind =
        stRaw === 'approved' ? 'approved' : stRaw === 'rejected' ? 'rejected' : 'pending';
      const fwd = await forwardPaymentToStatusGroup({
        supabase,
        payment: p,
        status: targetKind,
        amount: p.amount,
        reason: p.rejection_reason,
        actorLabel: displayName,
        source: 'Telegram Forward',
        escapeHtml: ctx.escapeHtml,
      });
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: fwd.ok
          ? `📤 Forwarded photo + <b>${p.amount} ETB</b> to the <b>${targetKind.toUpperCase()}</b> group.`
          : `⚠️ Could not forward: ${ctx.escapeHtml(fwd.description || 'Configure the group first with /groups')}`,
        parse_mode: 'HTML',
      });
      return;
    }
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
            [{text: '✏️ Custom Duration (min / days / mo)', callback_data: `p:dm:${paymentId}`}],
            [{text: 'Cancel', callback_data: `p:v:${paymentId}`}],
          ],
        },
      });
      return;
    }
    if (data.startsWith('p:dm:') && canPayments(caller.role)) {
      const paymentId = data.slice(5);
      pendingPrompts.set(userId, {
        type: 'custom_duration',
        paymentId,
        expiresAt: Date.now() + 5 * 60 * 1000,
      });
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: `⏱ Reply with duration (e.g. <code>14d</code>, <code>6m</code>, <code>1y</code>, or <code>1440</code> minutes):\n\n[#REQ:DM:${paymentId}]`,
        parse_mode: 'HTML',
        reply_markup: {force_reply: true},
      });
      return;
    }
    if (data.startsWith('p:d:') && canPayments(caller.role)) {
      const rest = data.slice(4);
      const splitIdx = rest.lastIndexOf(':');
      const paymentId = rest.slice(0, splitIdx);
      const minutes = Number(rest.slice(splitIdx + 1)) || 525600;
      await promptRequiredBirrAmount({
        chatId,
        paymentId,
        durationMinutes: minutes,
        actorId: userId,
        role: caller.role,
        ctx,
      });
      return;
    }
    if (data.startsWith('p:c:') && canPayments(caller.role)) {
      const rest = data.slice(4);
      const splitIdx = rest.lastIndexOf(':');
      const paymentId = rest.slice(0, splitIdx);
      const minutes = Number(rest.slice(splitIdx + 1)) || 525600;
      await promptRequiredBirrAmount({
        chatId,
        paymentId,
        durationMinutes: minutes,
        actorId: userId,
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
        text: `✏️ Reply with the rejection reason to send to the student:\n\n[#REQ:RX:${paymentId}]`,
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
        text: `🔑 <b>Temporary Password Created</b>\n\nPassword: <code>${tempPassword}</code>\n\n• Active sessions cleared.\n• Stored securely as a salted scrypt hash.\n• Share privately with the student.`,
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
        reply_markup: {
          inline_keyboard: [
            btns.slice(0, 2),
            btns.slice(2, 4),
            [{text: '✏️ Custom Duration', callback_data: `s:gcm:${studentId}`}],
          ],
        },
      });
      return;
    }
    if (data.startsWith('s:gcm:') && canMutateStudents(caller.role)) {
      const studentId = data.slice(6);
      pendingPrompts.set(userId, {
        type: 'student_grant_custom',
        studentId,
        expiresAt: Date.now() + 5 * 60 * 1000,
      });
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: `🎁 Reply with custom grant duration (e.g. <code>14d</code>, <code>3m</code>, or minutes):\n\n[#REQ:SGM:${studentId}]`,
        parse_mode: 'HTML',
        reply_markup: {force_reply: true},
      });
      return;
    }
    if (data.startsWith('s:g:') && canMutateStudents(caller.role)) {
      const rest = data.slice(4);
      const splitIdx = rest.lastIndexOf(':');
      const studentId = rest.slice(0, splitIdx);
      const minutes = Number(rest.slice(splitIdx + 1));
      await handleStudentGrantDuration({
        chatId,
        studentId,
        minutes,
        actorId: userId,
        actorLabel: displayName,
        ctx,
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
      reply_to_message?: {text?: string; caption?: string};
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
        ctx,
        `🎉 <b>Welcome, ${ctx.escapeHtml(displayName)}!</b>\nYour Telegram account is now connected as <b>${formatRoleLabel(result.role)}</b>.`
      );
      return;
    }

    const caller = await resolveCallerRole(supabase, userId, chatId);
    const cmdPeek = text.split(/\s+/)[0].toLowerCase().split('@')[0];
    if (cmdPeek === '/groupid' || cmdPeek === '/myid') {
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: [
          `💬 <b>Chat / Group ID:</b> <code>${ctx.escapeHtml(chatId)}</code>`,
          `👤 <b>Your Telegram User ID:</b> <code>${ctx.escapeHtml(userId)}</code>`,
        ].join('\n'),
        parse_mode: 'HTML',
      });
      return;
    }
    if (!caller.authorized) {
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: `🔒 This bot is restricted to authorized Ethio Concept team members.\nYour Telegram User ID: <code>${ctx.escapeHtml(userId)}</code>\nAsk a Super Admin to add you in the Admin Dashboard or send an invite link.`,
        parse_mode: 'HTML',
      });
      return;
    }

    if (text.split(/\s+/)[0].toLowerCase().split('@')[0] === '/cancel') {
      pendingPrompts.delete(userId);
      await tgCall('sendMessage', {chat_id: chatId, text: '✅ Active prompt cleared.'});
      await sendMainMenu(chatId, caller.role, ctx);
      return;
    }

    // Check conversational reply prompts (memory OR stateless ForceReply tag!)
    const memPrompt = pendingPrompts.get(userId);
    const activePrompt =
      memPrompt && memPrompt.expiresAt > Date.now()
        ? memPrompt
        : parseStatelessReplyPrompt(msg.reply_to_message?.text || msg.reply_to_message?.caption);

    if (activePrompt && !text.startsWith('/')) {
      pendingPrompts.delete(userId);
      if (activePrompt.type === 'find_student' && canStudents(caller.role)) {
        await sendStudentSearch(chatId, text, caller.role, ctx);
        return;
      }
      if (activePrompt.type === 'search_tx' && canPayments(caller.role)) {
        await sendTxSearch(chatId, text, caller.role, ctx);
        return;
      }
      if (activePrompt.type === 'register_student' && canMutateStudents(caller.role)) {
        await handleRegisterStudentInput({
          chatId,
          rawInput: text,
          actorId: userId,
          actorLabel: displayName,
          ctx,
        });
        return;
      }
      if (activePrompt.type === 'reject_custom' && canPayments(caller.role)) {
        await performTelegramReject({
          chatId,
          paymentId: activePrompt.paymentId,
          reason: text.slice(0, 300),
          actorId: userId,
          actorLabel: displayName,
          ctx,
        });
        return;
      }
      if (activePrompt.type === 'custom_duration' && canPayments(caller.role)) {
        const mins = parseCustomDurationInput(text);
        if (!mins) {
          await tgCall('sendMessage', {
            chat_id: chatId,
            text: '❌ Invalid duration. Try <code>14d</code>, <code>6m</code>, <code>1y</code>, or <code>1440</code>.',
            parse_mode: 'HTML',
          });
          return;
        }
        await promptRequiredBirrAmount({
          chatId,
          paymentId: activePrompt.paymentId,
          durationMinutes: mins,
          actorId: userId,
          role: caller.role,
          ctx,
        });
        return;
      }
      if (activePrompt.type === 'birr_amount' && canPayments(caller.role)) {
        const birr = parseBirrAmountInput(text);
        if (!birr) {
          await promptRequiredBirrAmount({
            chatId,
            paymentId: activePrompt.paymentId,
            durationMinutes: activePrompt.durationMinutes,
            actorId: userId,
            role: caller.role,
            errorNotice: 'Invalid Birr amount. Enter a positive number up to 500,000 ETB (e.g. 250). Do not enter a phone number.',
            ctx,
          });
          return;
        }
        await performTelegramApprove({
          chatId,
          paymentId: activePrompt.paymentId,
          durationMinutes: activePrompt.durationMinutes,
          birrAmount: birr,
          actorId: userId,
          actorLabel: displayName,
          role: caller.role,
          ctx,
        });
        return;
      }
      if (activePrompt.type === 'student_grant_custom' && canMutateStudents(caller.role)) {
        const mins = parseCustomDurationInput(text);
        if (!mins) {
          await tgCall('sendMessage', {
            chat_id: chatId,
            text: '❌ Invalid duration. Try <code>14d</code>, <code>3m</code>, or <code>1440</code>.',
            parse_mode: 'HTML',
          });
          return;
        }
        await handleStudentGrantDuration({
          chatId,
          studentId: activePrompt.studentId,
          minutes: mins,
          actorId: userId,
          actorLabel: displayName,
          ctx,
        });
        return;
      }
      if (activePrompt.type === 'override_reason' && caller.role === 'super_admin') {
        if (!activePrompt.birrAmount || activePrompt.birrAmount <= 0) {
          await promptRequiredBirrAmount({
            chatId,
            paymentId: activePrompt.paymentId,
            durationMinutes: activePrompt.durationMinutes,
            actorId: userId,
            role: caller.role,
            errorNotice: 'Verified Birr amount is required before override approval.',
            ctx,
          });
          return;
        }
        await performTelegramApprove({
          chatId,
          paymentId: activePrompt.paymentId,
          durationMinutes: activePrompt.durationMinutes,
          birrAmount: activePrompt.birrAmount,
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
      await sendMainMenu(chatId, caller.role, ctx);
      return;
    }
    if (cmd === '/pending' && canPayments(caller.role)) {
      await sendPendingQueue(chatId, ctx, 0);
      return;
    }
    if (cmd === '/overdue' && canPayments(caller.role)) {
      await sendOverdueQueue(chatId, ctx);
      return;
    }
    if ((cmd === '/duplicates' || cmd === '/dups') && canPayments(caller.role)) {
      await sendDuplicatesQueue(chatId, ctx);
      return;
    }
    if (cmd === '/recent' && canPayments(caller.role)) {
      await sendRecentDecisions(chatId, ctx);
      return;
    }
    if (cmd === '/approve' && canPayments(caller.role)) {
      if (!arg) {
        await sendPendingQueue(chatId, ctx, 0);
        return;
      }
      await sendTxSearch(chatId, arg, caller.role, ctx);
      return;
    }
    if (cmd === '/tx' && canPayments(caller.role)) {
      if (!arg) {
        pendingPrompts.set(userId, {type: 'search_tx', expiresAt: Date.now() + 5 * 60 * 1000});
        await tgCall('sendMessage', {
          chat_id: chatId,
          text: '💳 Send TX Ref, phone, or student name to search:\n\n[#REQ:TX]',
          reply_markup: {force_reply: true},
        });
        return;
      }
      await sendTxSearch(chatId, arg, caller.role, ctx);
      return;
    }
    if (cmd === '/find' && canStudents(caller.role)) {
      if (!arg) {
        pendingPrompts.set(userId, {type: 'find_student', expiresAt: Date.now() + 5 * 60 * 1000});
        await tgCall('sendMessage', {
          chat_id: chatId,
          text: '🔍 Send phone number (e.g. 0911245890) or student name:\n\n[#REQ:FIND]',
          reply_markup: {force_reply: true},
        });
        return;
      }
      await sendStudentSearch(chatId, arg, caller.role, ctx);
      return;
    }
    if (cmd === '/register' && canMutateStudents(caller.role)) {
      if (!arg) {
        pendingPrompts.set(userId, {type: 'register_student', expiresAt: Date.now() + 5 * 60 * 1000});
        await tgCall('sendMessage', {
          chat_id: chatId,
          text: '➕ Send: <code>Full Name | 0911245890 | Grade</code>\n\n[#REQ:REG]',
          parse_mode: 'HTML',
          reply_markup: {force_reply: true},
        });
        return;
      }
      await handleRegisterStudentInput({
        chatId,
        rawInput: arg,
        actorId: userId,
        actorLabel: displayName,
        ctx,
      });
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
            .map(
              (a) =>
                `• ${ctx.escapeHtml(a.display_name)} (<code>${ctx.escapeHtml(a.telegram_user_id)}</code>) — ${formatRoleLabel(a.role)}`
            ),
          '',
          'Add directly: <code>/addadmin 123456789 finance_admin Name</code>',
          'Remove: <code>/removeadmin 123456789</code>',
        ].join('\n'),
        parse_mode: 'HTML',
        reply_markup: {inline_keyboard: [[{text: '➕ Create Invite', callback_data: 'm:invite'}, {text: '👥 Full Manager', callback_data: 'm:team'}]]},
      });
      return;
    }
    if (cmd === '/addadmin' && caller.role === 'super_admin') {
      const parts = arg.split(/\s+/).filter(Boolean);
      const targetId = parts[0] || '';
      const rawRole = (parts[1] || 'finance_admin').toLowerCase();
      const targetRole: TelegramBotRole =
        rawRole === 'super' || rawRole === 'super_admin'
          ? 'super_admin'
          : rawRole === 'support' || rawRole === 'support_admin'
            ? 'support_admin'
            : 'finance_admin';
      const targetName = parts.slice(2).join(' ').trim() || `Admin ${targetId.slice(-4)}`;
      if (!/^\d{4,20}$/.test(targetId)) {
        await tgCall('sendMessage', {
          chat_id: chatId,
          text: '❌ Usage:\n<code>/addadmin &lt;telegram_user_id&gt; [finance_admin|support_admin|super_admin] [Name]</code>\n\nTip: Ask the user to send <code>/myid</code> to the bot to get their ID.',
          parse_mode: 'HTML',
        });
        return;
      }
      try {
        const res = await addOrUpdateTelegramAdmin(supabase, {
          telegram_user_id: targetId,
          display_name: targetName,
          role: targetRole,
          invited_by: `${displayName} (tg:${userId})`,
        });
        await logInternalAudit(supabase, {
          actorTelegramId: userId,
          actorLabel: displayName,
          action: 'telegram_admin.add',
          targetType: 'telegram_admin',
          targetId,
          details: `${targetName} (${targetRole})`,
        });
        await tgCall('sendMessage', {
          chat_id: chatId,
          text: `✅ Added <b>${ctx.escapeHtml(res.admin.display_name)}</b> (<code>${ctx.escapeHtml(targetId)}</code>) as <b>${formatRoleLabel(targetRole)}</b>.`,
          parse_mode: 'HTML',
        });
      } catch (err) {
        await tgCall('sendMessage', {
          chat_id: chatId,
          text: `❌ ${ctx.escapeHtml(err instanceof Error ? err.message : 'Failed to add admin.')}`,
          parse_mode: 'HTML',
        });
      }
      return;
    }
    if (cmd === '/removeadmin' && caller.role === 'super_admin') {
      const targetId = arg.split(/\s+/)[0] || '';
      if (!/^\d{4,20}$/.test(targetId)) {
        await tgCall('sendMessage', {
          chat_id: chatId,
          text: '❌ Usage: <code>/removeadmin &lt;telegram_user_id&gt;</code>',
          parse_mode: 'HTML',
        });
        return;
      }
      const ok = await revokeTelegramAdmin(supabase, targetId);
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: ok
          ? `✅ Removed bot admin <code>${ctx.escapeHtml(targetId)}</code>.`
          : '⚠️ Could not remove (owner in env or admin not found).',
        parse_mode: 'HTML',
      });
      return;
    }
    if (cmd === '/groups' && caller.role === 'super_admin') {
      await sendGroupsSummary(chatId, ctx);
      return;
    }
    if (
      (cmd === '/setpending' || cmd === '/setapproved' || cmd === '/setrejected') &&
      caller.role === 'super_admin'
    ) {
      const kind: TelegramPaymentGroupKind =
        cmd === '/setpending'
          ? 'pending'
          : cmd === '/setapproved'
            ? 'approved'
            : 'rejected';
      if (!chatId.startsWith('-')) {
        await tgCall('sendMessage', {
          chat_id: chatId,
          text: `⚠️ Run <code>${cmd}</code> inside your Telegram <b>${kind.toUpperCase()}</b> group (not in a private DM), after adding this bot to the group.`,
          parse_mode: 'HTML',
        });
        return;
      }
      const field =
        kind === 'pending'
          ? 'pending_group_id'
          : kind === 'approved'
            ? 'approved_group_id'
            : 'rejected_group_id';
      const updated = await updateTelegramGroupSettings(
        supabase,
        {[field]: chatId},
        `${displayName} (tg:${userId})`
      );
      await logInternalAudit(supabase, {
        actorTelegramId: userId,
        actorLabel: displayName,
        action: `telegram_group.set_${kind}`,
        targetType: 'telegram_group',
        targetId: chatId,
      });
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: [
          `✅ This group (<code>${ctx.escapeHtml(chatId)}</code>) is now set as the <b>${kind.toUpperCase()} PAYMENTS GROUP</b>!`,
          updated.needsSql
            ? '⚠️ Saved in temporary memory. Run <code>supabase_telegram_bot.sql</code> to persist permanently.'
            : '💾 Saved permanently to Supabase.',
          'All matching payment photos + amounts will be forwarded here automatically.',
        ].join('\n'),
        parse_mode: 'HTML',
      });
      return;
    }
    if (cmd === '/audit' && caller.role === 'super_admin') {
      await sendAuditLogs(chatId, ctx);
      return;
    }
    if (cmd === '/status' || cmd === '/ping') {
      await sendBotStatus(chatId, caller.role, ctx);
      return;
    }
    if (cmd === '/setcommands' && caller.role === 'super_admin') {
      const res = await registerTelegramCommands();
      await tgCall('sendMessage', {
        chat_id: chatId,
        text: res.ok
          ? '✅ Native Telegram "/" command menu updated for all users!'
          : `❌ Failed: ${res.description || 'Unknown error'}`,
      });
      return;
    }
    if (cmd === '/stats' || cmd === '/report') {
      await sendFinancialReport(chatId, ctx);
      return;
    }

    await sendMainMenu(chatId, caller.role, ctx);
  }
}
