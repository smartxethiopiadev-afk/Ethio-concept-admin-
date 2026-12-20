import crypto from 'crypto';
import nodemailer from 'nodemailer';
import type {AdminRole, AdminTab} from '../src/types/admin.ts';

export interface StoredAdminUser {
  id: string;
  email: string;
  full_name: string;
  password_salt: string;
  password_hash: string;
  role: AdminRole;
  assigned_modules: AdminTab[];
  work_scope: string | null;
  is_active: boolean;
  invited_by: string | null;
  last_login_at: string | null;
  created_at: string;
}

export interface StoredAdminInvite {
  id: string;
  email: string;
  full_name: string;
  role: AdminRole;
  assigned_modules: AdminTab[];
  work_scope: string | null;
  token_hash: string;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  invited_by: string;
  expires_at: string;
  accepted_at: string | null;
  created_at: string;
}

export const VALID_ROLES: AdminRole[] = [
  'super_admin',
  'code_admin',
  'finance_admin',
  'support_admin',
];

export const VALID_MODULES: AdminTab[] = [
  'overview',
  'analytics',
  'payments',
  'students',
  'contents',
  'leaderboard',
  'feedback',
  'team',
  'settings',
];

export function hashPassword(password: string): {salt: string; hash: string} {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return {salt, hash};
}

export function verifyPasswordHash(
  password: string,
  salt: string,
  expectedHashHex: string
): boolean {
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const stored = Buffer.from(expectedHashHex, 'hex');
    return (
      derived.length === stored.length &&
      crypto.timingSafeEqual(derived, stored)
    );
  } catch {
    return false;
  }
}

export function generateInviteToken(): {rawToken: string; tokenHash: string} {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashInviteToken(rawToken);
  return {rawToken, tokenHash};
}

export function hashInviteToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

export function sanitizeModules(input: unknown, role: AdminRole): AdminTab[] {
  if (role === 'super_admin') {
    return [...VALID_MODULES];
  }
  if (!Array.isArray(input)) {
    return defaultModulesForRole(role);
  }
  const filtered = input
    .map((m) => String(m))
    .filter((m): m is AdminTab =>
      VALID_MODULES.includes(m as AdminTab) && m !== 'team'
    );
  const uniq = Array.from(new Set(filtered));
  if (!uniq.includes('settings')) uniq.push('settings');
  return uniq.length > 0 ? uniq : defaultModulesForRole(role);
}

export function defaultModulesForRole(role: AdminRole): AdminTab[] {
  switch (role) {
    case 'super_admin':
      return [...VALID_MODULES];
    case 'code_admin':
      return ['overview', 'analytics', 'contents', 'leaderboard', 'feedback', 'settings'];
    case 'finance_admin':
      return ['overview', 'analytics', 'payments', 'settings'];
    case 'support_admin':
      return ['overview', 'students', 'feedback', 'leaderboard', 'settings'];
  }
}

export function sanitizeAdminUser(u: StoredAdminUser) {
  return {
    id: u.id,
    email: u.email,
    full_name: u.full_name,
    role: u.role,
    assigned_modules: Array.isArray(u.assigned_modules) ? u.assigned_modules : [],
    work_scope: u.work_scope,
    is_active: u.is_active,
    invited_by: u.invited_by,
    last_login_at: u.last_login_at,
    created_at: u.created_at,
  };
}

export function sanitizeInvite(inv: StoredAdminInvite) {
  const isExpired =
    inv.status === 'pending' && new Date(inv.expires_at).getTime() <= Date.now();
  return {
    id: inv.id,
    email: inv.email,
    full_name: inv.full_name,
    role: inv.role,
    assigned_modules: Array.isArray(inv.assigned_modules)
      ? inv.assigned_modules
      : [],
    work_scope: inv.work_scope,
    status: isExpired ? 'expired' : inv.status,
    invited_by: inv.invited_by,
    expires_at: inv.expires_at,
    accepted_at: inv.accepted_at,
    created_at: inv.created_at,
  };
}

export function createInitialSampleTeam(): {
  users: StoredAdminUser[];
  invites: StoredAdminInvite[];
} {
  const now = Date.now();
  const daysAgo = (d: number) => new Date(now - d * 86400000).toISOString();
  const demoCred = hashPassword(crypto.randomBytes(24).toString('hex'));

  return {
    users: [
      {
        id: 'adm-super-1',
        email: 'teleb9019@gmail.com',
        full_name: 'Primary Super Admin',
        password_salt: demoCred.salt,
        password_hash: demoCred.hash,
        role: 'super_admin',
        assigned_modules: defaultModulesForRole('super_admin'),
        work_scope: 'Platform ownership, team invites & final approvals',
        is_active: true,
        invited_by: 'System',
        last_login_at: new Date(now - 3600000).toISOString(),
        created_at: daysAgo(30),
      },
      {
        id: 'adm-code-2',
        email: 'code.admin@ethioconcept.org',
        full_name: 'Berekhet Tesema',
        password_salt: demoCred.salt,
        password_hash: demoCred.hash,
        role: 'code_admin',
        assigned_modules: defaultModulesForRole('code_admin'),
        work_scope: 'Grade 12 Natural Science JSONs & PDF notes',
        is_active: true,
        invited_by: 'teleb9019@gmail.com',
        last_login_at: new Date(now - 7200000).toISOString(),
        created_at: daysAgo(14),
      },
      {
        id: 'adm-fin-3',
        email: 'finance@ethioconcept.org',
        full_name: 'Mekdes Hailu',
        password_salt: demoCred.salt,
        password_hash: demoCred.hash,
        role: 'finance_admin',
        assigned_modules: defaultModulesForRole('finance_admin'),
        work_scope: 'Telebirr & CBE Birr daily receipt verification',
        is_active: true,
        invited_by: 'teleb9019@gmail.com',
        last_login_at: new Date(now - 14400000).toISOString(),
        created_at: daysAgo(10),
      },
      {
        id: 'adm-sup-4',
        email: 'support@ethioconcept.org',
        full_name: 'Natnael Fikru',
        password_salt: demoCred.salt,
        password_hash: demoCred.hash,
        role: 'support_admin',
        assigned_modules: defaultModulesForRole('support_admin'),
        work_scope: 'Device lock resets & student feedback triage',
        is_active: true,
        invited_by: 'teleb9019@gmail.com',
        last_login_at: daysAgo(1),
        created_at: daysAgo(7),
      },
    ],
    invites: [],
  };
}

export function getEmailProvider(): 'gmail' | 'resend' | null {
  const gmailUser = (process.env.GMAIL_USER || process.env.SMTP_USER || '').trim();
  const gmailPass = (process.env.GMAIL_APP_PASSWORD || process.env.SMTP_PASS || '').replace(/\s+/g, '');
  if (gmailUser && gmailPass) return 'gmail';

  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  const fromEmail = (process.env.INVITE_FROM_EMAIL || '').trim();
  if (resendKey && fromEmail) return 'resend';

  return null;
}

function getGmailCredentials(): {user: string; pass: string; host: string; port: number} | null {
  const user = (process.env.GMAIL_USER || process.env.SMTP_USER || '').trim();
  const pass = (process.env.GMAIL_APP_PASSWORD || process.env.SMTP_PASS || '').replace(/\s+/g, '');
  if (!user || !pass) return null;
  const host = (process.env.SMTP_HOST || 'smtp.gmail.com').trim();
  const port = Number(process.env.SMTP_PORT || 465) || 465;
  return {user, pass, host, port};
}

function createSmtpTransporter(creds: {user: string; pass: string; host: string; port: number}) {
  return nodemailer.createTransport({
    host: creds.host,
    port: creds.port,
    secure: creds.port === 465,
    auth: {
      user: creds.user,
      pass: creds.pass,
    },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
}

function escapeHtmlEmail(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function sendInvitationEmail(params: {
  toEmail: string;
  toName: string;
  roleLabel: string;
  workScope: string | null;
  inviteLink: string;
  invitedBy: string;
}): Promise<{sent: boolean; provider?: 'gmail' | 'resend'; reason?: string}> {
  const gmailCreds = getGmailCredentials();
  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  const resendFrom = (process.env.INVITE_FROM_EMAIL || '').trim();

  const html = `
    <div style="font-family:system-ui,-apple-system,sans-serif;max-width:520px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;background:#ffffff;">
      <h2 style="margin:0 0 12px;color:#0f172a;">You're invited to Ethio Concept Admin</h2>
      <p style="color:#334155;font-size:14px;line-height:1.6;">
        Hello ${escapeHtmlEmail(params.toName)},<br/><br/>
        <strong>${escapeHtmlEmail(params.invitedBy)}</strong> has invited you as <strong>${escapeHtmlEmail(params.roleLabel)}</strong>.
        ${params.workScope ? `<br/>Assigned scope: <em>${escapeHtmlEmail(params.workScope)}</em>` : ''}
      </p>
      <div style="margin:24px 0;">
        <a href="${escapeHtmlEmail(params.inviteLink)}" style="display:inline-block;background:#059669;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600;font-size:14px;">
          Create Password &amp; Open Dashboard
        </a>
      </div>
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;margin-bottom:14px;">
        <p style="margin:0;color:#334155;font-size:12px;line-height:1.5;">
          <strong>One-time link:</strong> This link works <strong>once only</strong>. The instant you create your password, it expires permanently and cannot be reused (it also expires automatically in 24 hours if unused).
        </p>
      </div>
      <p style="color:#64748b;font-size:12px;line-height:1.5;">
        If the button doesn't work, copy this URL:<br/>
        <span style="word-break:break-all;font-family:monospace;">${escapeHtmlEmail(params.inviteLink)}</span>
      </p>
    </div>
  `;

  const text = [
    `Hello ${params.toName},`,
    '',
    `${params.invitedBy} invited you to Ethio Concept Admin as ${params.roleLabel}.`,
    params.workScope ? `Assigned scope: ${params.workScope}` : '',
    '',
    `Create your password using this ONE-TIME link (expires immediately after use, or in 24 hours):`,
    params.inviteLink,
  ]
    .filter(Boolean)
    .join('\n');

  // 1. Primary: Gmail SMTP (App Password)
  if (gmailCreds) {
    try {
      const transporter = createSmtpTransporter(gmailCreds);
      await transporter.sendMail({
        from: `"Ethio Concept Admin" <${gmailCreds.user}>`,
        to: params.toEmail,
        subject: `Invitation: Ethio Concept Admin (${params.roleLabel})`,
        text,
        html,
      });
      return {sent: true, provider: 'gmail'};
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'SMTP error';
      return {
        sent: false,
        provider: 'gmail',
        reason: `Gmail SMTP error: ${msg}. Double-check GMAIL_USER and your 16-character GMAIL_APP_PASSWORD.`,
      };
    }
  }

  // 2. Optional Fallback: Resend API
  if (resendKey && resendFrom) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: resendFrom,
          to: [params.toEmail],
          subject: `Invitation: Ethio Concept Admin (${params.roleLabel})`,
          html,
          text,
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) {
        return {
          sent: false,
          provider: 'resend',
          reason: `Email delivery failed (${res.status}). Share the invite link manually.`,
        };
      }
      return {sent: true, provider: 'resend'};
    } catch {
      return {
        sent: false,
        provider: 'resend',
        reason: 'Email service unreachable. Share the invite link manually.',
      };
    }
  }

  return {
    sent: false,
    reason:
      'Gmail SMTP not configured yet (add GMAIL_USER and GMAIL_APP_PASSWORD in Vercel). Copy and send the one-time link manually.',
  };
}

export async function sendTestEmail(params: {
  toEmail: string;
  actorName: string;
}): Promise<{sent: boolean; provider?: 'gmail' | 'resend'; error?: string}> {
  const gmailCreds = getGmailCredentials();
  if (gmailCreds) {
    try {
      const transporter = createSmtpTransporter(gmailCreds);
      await transporter.sendMail({
        from: `"Ethio Concept Admin" <${gmailCreds.user}>`,
        to: params.toEmail,
        subject: 'Gmail SMTP Test — Ethio Concept Admin',
        text: `Success! Your Gmail SMTP configuration works. Triggered by ${params.actorName} at ${new Date().toISOString()}.`,
        html: `<div style="font-family:system-ui,sans-serif;max-width:480px;padding:20px;border:1px solid #e2e8f0;border-radius:12px;"><h3 style="margin:0 0 8px;color:#059669;">Gmail SMTP Connected</h3><p style="font-size:14px;color:#334155;line-height:1.6;">Your Ethio Concept Admin Dashboard can now send one-time team invitations directly from <strong>${escapeHtmlEmail(gmailCreds.user)}</strong>.</p></div>`,
      });
      return {sent: true, provider: 'gmail'};
    } catch (err) {
      return {
        sent: false,
        provider: 'gmail',
        error:
          err instanceof Error
            ? `Gmail SMTP error: ${err.message}`
            : 'Failed to send test email via Gmail SMTP.',
      };
    }
  }

  return {
    sent: false,
    error:
      'Add GMAIL_USER and GMAIL_APP_PASSWORD (16-character Google App Password) in Vercel Environment Variables and Redeploy.',
  };
}
