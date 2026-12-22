import React, {useCallback, useEffect, useState} from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Mail,
  Pencil,
  RefreshCw,
  Trash2,
  UserPlus,
} from 'lucide-react';
import {apiRequest} from '../lib/api';
import {formatDateTime} from '../lib/format';
import {ALL_ADMIN_MODULES, ROLE_TEMPLATES, getRoleLabel} from '../lib/roles';
import type {
  AdminInvite,
  AdminMember,
  AdminRole,
  AdminSessionUser,
  AdminTab,
} from '../types/admin';
import {BottomSheetModal} from './BottomSheetModal';
import {TelegramBotPanel} from './TelegramBotPanel';

interface TeamResponse {
  storage: 'supabase' | 'memory';
  needsSqlMigration: boolean;
  emailConfigured: boolean;
  emailProvider?: 'gmail' | 'resend' | null;
  members: AdminMember[];
  invites: AdminInvite[];
}

interface TeamViewProps {
  currentUser: AdminSessionUser | null;
}

const ROLE_OPTIONS: AdminRole[] = [
  'code_admin',
  'finance_admin',
  'support_admin',
  'super_admin',
];

function formatModuleList(role: AdminRole, modules: AdminTab[]): string {
  if (role === 'super_admin') return 'All modules';
  if (!modules || modules.length === 0) return 'Overview only';
  return modules
    .map((id) => ALL_ADMIN_MODULES.find((m) => m.id === id)?.label || id)
    .join(' · ');
}

function getInviteStatusColor(status: string): string {
  switch (status) {
    case 'pending':
      return 'text-amber-700 dark:text-amber-400';
    case 'accepted':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'revoked':
    case 'expired':
      return 'text-slate-500 dark:text-slate-400';
    default:
      return 'text-slate-600 dark:text-slate-400';
  }
}

export const TeamView: React.FC<TeamViewProps> = ({currentUser}) => {
  const [data, setData] = useState<TeamResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Invite modal state
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteFullName, setInviteFullName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<AdminRole>('code_admin');
  const [inviteModules, setInviteModules] = useState<AdminTab[]>(
    ROLE_TEMPLATES.code_admin.defaultModules
  );
  const [inviteScope, setInviteScope] = useState('');
  const [inviteSubmitting, setInviteSubmitting] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [createdInvite, setCreatedInvite] = useState<{
    inviteLink: string;
    emailSent: boolean;
    emailNote: string | null;
    email: string;
    fullName: string;
  } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  // Edit member modal state
  const [editingMember, setEditingMember] = useState<AdminMember | null>(null);
  const [editRole, setEditRole] = useState<AdminRole>('code_admin');
  const [editModules, setEditModules] = useState<AdminTab[]>([]);
  const [editScope, setEditScope] = useState('');
  const [editActive, setEditActive] = useState(true);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [testingEmail, setTestingEmail] = useState(false);
  const [testEmailResult, setTestEmailResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const handleTestEmail = async () => {
    setTestingEmail(true);
    setTestEmailResult(null);
    try {
      const res = await apiRequest<{ok: boolean; toEmail: string; provider: string}>(
        '/api/team/test-email',
        {method: 'POST', body: JSON.stringify({})}
      );
      setTestEmailResult({
        ok: true,
        message: `Test email sent to ${res.toEmail} via ${
          res.provider === 'gmail' ? 'Gmail SMTP' : res.provider
        }.`,
      });
    } catch (err) {
      setTestEmailResult({
        ok: false,
        message:
          err instanceof Error ? err.message : 'Unable to send test email.',
      });
    } finally {
      setTestingEmail(false);
    }
  };

  const loadTeam = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<TeamResponse>('/api/team');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load team list.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadTeam();
  }, [loadTeam]);

  const openInviteModal = () => {
    setInviteFullName('');
    setInviteEmail('');
    setInviteRole('code_admin');
    setInviteModules([...ROLE_TEMPLATES.code_admin.defaultModules]);
    setInviteScope('');
    setInviteError(null);
    setCreatedInvite(null);
    setCopiedLink(false);
    setInviteOpen(true);
  };

  const handleInviteRoleChange = (role: AdminRole) => {
    setInviteRole(role);
    setInviteModules([...ROLE_TEMPLATES[role].defaultModules]);
  };

  const toggleInviteModule = (id: AdminTab) => {
    setInviteModules((prev) =>
      prev.includes(id) ? prev.filter((m) => m !== id) : [...prev, id]
    );
  };

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setInviteError(null);
    setInviteSubmitting(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        inviteLink: string;
        emailSent: boolean;
        emailNote: string | null;
      }>('/api/invites', {
        method: 'POST',
        body: JSON.stringify({
          fullName: inviteFullName.trim(),
          email: inviteEmail.trim(),
          role: inviteRole,
          assignedModules:
            inviteRole === 'super_admin'
              ? ROLE_TEMPLATES.super_admin.defaultModules
              : inviteModules,
          workScope: inviteScope.trim() || undefined,
        }),
      });

      setCreatedInvite({
        inviteLink: res.inviteLink,
        emailSent: res.emailSent,
        emailNote: res.emailNote,
        email: inviteEmail.trim(),
        fullName: inviteFullName.trim(),
      });
      setCopiedLink(false);
      await loadTeam();
    } catch (err) {
      setInviteError(
        err instanceof Error ? err.message : 'Unable to send invitation.'
      );
    } finally {
      setInviteSubmitting(false);
    }
  };

  const handleCopyInviteLink = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // Fallback selection handled via readOnly input click
    }
  };

  const handleRevokeInvite = async (id: string) => {
    setRevokingId(id);
    try {
      await apiRequest(`/api/invites/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      await loadTeam();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to revoke invite.');
    } finally {
      setRevokingId(null);
    }
  };

  const openEditMember = (member: AdminMember) => {
    setEditingMember(member);
    setEditRole(member.role);
    setEditModules(
      member.role === 'super_admin'
        ? [...ROLE_TEMPLATES.super_admin.defaultModules]
        : [...member.assigned_modules]
    );
    setEditScope(member.work_scope || '');
    setEditActive(member.is_active);
    setEditError(null);
  };

  const handleEditRoleChange = (role: AdminRole) => {
    setEditRole(role);
    setEditModules([...ROLE_TEMPLATES[role].defaultModules]);
  };

  const toggleEditModule = (id: AdminTab) => {
    setEditModules((prev) =>
      prev.includes(id) ? prev.filter((m) => m !== id) : [...prev, id]
    );
  };

  const handleSaveMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMember) return;
    setEditError(null);
    setEditSaving(true);
    try {
      await apiRequest(`/api/team/${encodeURIComponent(editingMember.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          role: editRole,
          assignedModules:
            editRole === 'super_admin'
              ? ROLE_TEMPLATES.super_admin.defaultModules
              : editModules,
          workScope: editScope.trim(),
          isActive: editActive,
        }),
      });
      setEditingMember(null);
      await loadTeam();
    } catch (err) {
      setEditError(
        err instanceof Error ? err.message : 'Failed to save changes.'
      );
    } finally {
      setEditSaving(false);
    }
  };

  const activeCount = (data?.members || []).filter((m) => m.is_active).length;
  const pendingInvitesCount = (data?.invites || []).filter(
    (i) => i.status === 'pending'
  ).length;
  const isEditingSelf = editingMember?.id === currentUser?.id;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
            Team & Work Distribution
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            <span className="tabular-nums">{activeCount}</span> active members ·{' '}
            <span className="tabular-nums">{pendingInvitesCount}</span> pending invites
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadTeam}
            aria-label="Refresh team list"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={openInviteModal}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold transition-colors whitespace-nowrap"
          >
            <UserPlus className="w-4 h-4 shrink-0" />
            <span>Invite Admin</span>
          </button>
        </div>
      </div>

      {/* Role Definitions Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {ROLE_OPTIONS.map((roleKey) => {
          const tpl = ROLE_TEMPLATES[roleKey];
          const count = (data?.members || []).filter(
            (m) => m.role === roleKey && m.is_active
          ).length;
          return (
            <div
              key={roleKey}
              className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4"
            >
              <div className="flex items-baseline justify-between gap-2">
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {tpl.label}
                </div>
                <span className="font-mono text-xs font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                  {count}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {tpl.description}
              </p>
            </div>
          );
        })}
      </div>

      {/* SQL Migration Notice (only if Supabase is live but team tables aren't migrated yet) */}
      {data?.needsSqlMigration && (
        <div className="flex items-start gap-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/70 p-3.5 text-xs text-amber-900 dark:text-amber-200">
          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="leading-relaxed">
            <strong>Permanent database setup needed:</strong> Run{' '}
            <span className="font-mono">supabase_fix_permissions.sql</span> (or{' '}
            <span className="font-mono">supabase_admin_team.sql</span>) once in your
            Supabase SQL Editor so invited accounts, roles, and table permissions stay
            permanently enabled. Changes currently stay in session memory.
          </div>
        </div>
      )}

      {/* Email Provider Notice / Gmail SMTP Ready */}
      {data && !data.emailConfigured ? (
        <div className="flex items-start gap-2.5 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900/70 p-3.5 text-xs text-sky-900 dark:text-sky-200">
          <Mail className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
          <div className="leading-relaxed">
            <strong>Gmail SMTP setup (send invites directly):</strong> Add{' '}
            <span className="font-mono">GMAIL_USER</span> (your Gmail) and{' '}
            <span className="font-mono">GMAIL_APP_PASSWORD</span> (16-char Google App
            Password from Google Account → Security → 2-Step Verification → App
            passwords) in Vercel Environment Variables and Redeploy. Until then,
            one-time invite links are still generated for manual sharing.
          </div>
        </div>
      ) : (
        data && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/70 p-3.5 text-xs text-emerald-900 dark:text-emerald-200">
            <div className="flex items-start sm:items-center gap-2.5">
              <Mail className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5 sm:mt-0" />
              <div className="leading-relaxed">
                <strong>
                  {data.emailProvider === 'gmail'
                    ? 'Gmail SMTP Active:'
                    : 'Email Sending Active:'}
                </strong>{' '}
                Invitations are sent straight from the dashboard. Every link works{' '}
                <strong>once only</strong> and expires immediately after password
                creation.
              </div>
            </div>
            <button
              type="button"
              disabled={testingEmail}
              onClick={handleTestEmail}
              className="min-h-[36px] px-3 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 text-xs font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100/70 dark:hover:bg-emerald-950 disabled:opacity-60 whitespace-nowrap shrink-0 self-start sm:self-auto"
            >
              {testingEmail ? 'Sending...' : 'Send Test Email'}
            </button>
          </div>
        )
      )}

      {testEmailResult && (
        <div
          role={testEmailResult.ok ? 'status' : 'alert'}
          className={`rounded-xl border p-3.5 text-xs ${
            testEmailResult.ok
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-700 dark:text-red-300'
          }`}
        >
          {testEmailResult.message}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 p-4 text-sm text-red-700 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {/* Team Members Table / Cards */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Admin Team Members
          </h3>
          {data && (
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {data.members.length} total
            </span>
          )}
        </div>

        {loading && !data ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            Loading team accounts...
          </div>
        ) : !data || data.members.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No team accounts yet. Invite a Code Admin or collaborator to get started.
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-950/40">
                    <th className="px-5 py-3">Member</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Work Distribution &amp; Scope</th>
                    <th className="px-4 py-3">Last Login</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {data.members.map((member) => (
                    <tr
                      key={member.id}
                      className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <td className="px-5 py-3.5 align-top">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {member.full_name}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {member.email}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                          {getRoleLabel(member.role)}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 align-top max-w-sm">
                        <div className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                          {formatModuleList(member.role, member.assigned_modules)}
                        </div>
                        {member.work_scope && (
                          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                            {member.work_scope}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 align-top text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                        {member.last_login_at
                          ? formatDateTime(member.last_login_at)
                          : 'Never'}
                      </td>
                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        <span
                          className={`text-xs font-medium ${
                            member.is_active
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-700 dark:text-red-400'
                          }`}
                        >
                          {member.is_active ? 'Active' : 'Disabled'}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 align-top text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEditMember(member)}
                          className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800">
              {data.members.map((member) => (
                <div key={member.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {member.full_name}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {member.email}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openEditMember(member)}
                      className="inline-flex items-center gap-1 min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 shrink-0"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                    <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                      {getRoleLabel(member.role)}
                    </span>
                    <span className="text-slate-400" aria-hidden="true">
                      ·
                    </span>
                    <span
                      className={
                        member.is_active
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-700 dark:text-red-400'
                      }
                    >
                      {member.is_active ? 'Active' : 'Disabled'}
                    </span>
                  </div>

                  <div className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {formatModuleList(member.role, member.assigned_modules)}
                  </div>
                  {member.work_scope && (
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {member.work_scope}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Pending & Past Invitations */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Email Invitations
          </h3>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {(data?.invites || []).length} total
          </span>
        </div>

        {!data || data.invites.length === 0 ? (
          <div className="p-6 text-center text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            No invitations sent yet. Click &ldquo;Invite Admin&rdquo; to generate a
            one-time sign-up link.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {data.invites.map((inv) => {
              const isExpired =
                inv.status === 'pending' &&
                new Date(inv.expires_at).getTime() <= Date.now();
              const displayStatus = isExpired ? 'expired' : inv.status;
              return (
                <div
                  key={inv.id}
                  className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                      <span className="font-medium text-slate-900 dark:text-slate-100">
                        {inv.full_name}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {inv.email}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        {getRoleLabel(inv.role)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`font-semibold capitalize ${getInviteStatusColor(
                          displayStatus
                        )}`}
                      >
                        {displayStatus === 'accepted'
                          ? 'Used & Expired'
                          : displayStatus}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {displayStatus === 'accepted' && inv.accepted_at
                          ? `Joined ${formatDateTime(inv.accepted_at)}`
                          : displayStatus === 'revoked'
                            ? 'Revoked'
                            : `Expires ${formatDateTime(inv.expires_at)}`}
                      </span>
                    </div>
                    {inv.work_scope && (
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {inv.work_scope}
                      </div>
                    )}
                  </div>

                  {displayStatus === 'pending' && (
                    <button
                      type="button"
                      disabled={revokingId === inv.id}
                      onClick={() => handleRevokeInvite(inv.id)}
                      className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 rounded-lg border border-red-200 dark:border-red-900/70 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-60 self-start sm:self-auto shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{revokingId === inv.id ? 'Revoking...' : 'Revoke'}</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Invite Admin Modal */}
      <BottomSheetModal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title={createdInvite ? 'Invitation Link Ready' : 'Invite Team Member'}
        subtitle={
          createdInvite
            ? `One-time link for ${createdInvite.email} — expires right after use (max 24h)`
            : 'Assign a role and choose which modules this person can access'
        }
        maxWidthClass="md:max-w-xl"
      >
        {createdInvite ? (
          <div className="space-y-4">
            <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 p-4 text-xs sm:text-sm text-emerald-900 dark:text-emerald-200 leading-relaxed">
              {createdInvite.emailSent ? (
                <span>
                  Invitation email sent to{' '}
                  <strong>{createdInvite.email}</strong>. When they click the
                  link, they will create their own password and enter the
                  dashboard.
                </span>
              ) : (
                <span>
                  Invite created for <strong>{createdInvite.fullName}</strong>.{' '}
                  {createdInvite.emailNote
                    ? `${createdInvite.emailNote} `
                    : ''}
                  Copy the one-time link below and send it to{' '}
                  <strong>{createdInvite.email}</strong>.
                </span>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                One-Time Invite Link
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  readOnly
                  value={createdInvite.inviteLink}
                  onFocus={(e) => e.currentTarget.select()}
                  className="flex-1 min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs text-slate-800 dark:text-slate-200"
                />
                <button
                  type="button"
                  onClick={() => handleCopyInviteLink(createdInvite.inviteLink)}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  {copiedLink ? (
                    <>
                      <Check className="w-4 h-4" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" />
                      <span>Copy Link</span>
                    </>
                  )}
                </button>
              </div>
              <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                This link works strictly once — the instant they create their
                password it expires permanently (or after 24 hours if unused). Only
                its secure hash is stored on the server.
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={openInviteModal}
                className="min-h-[44px] px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Invite Another
              </button>
              <button
                type="button"
                onClick={() => setInviteOpen(false)}
                className="min-h-[44px] px-4 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleCreateInvite} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label
                  htmlFor="inv-name"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Full Name
                </label>
                <input
                  id="inv-name"
                  type="text"
                  required
                  value={inviteFullName}
                  onChange={(e) => setInviteFullName(e.target.value)}
                  placeholder="e.g. Dawit Kebede"
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div>
                <label
                  htmlFor="inv-email"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Email Address
                </label>
                <input
                  id="inv-email"
                  type="email"
                  required
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="member@example.com"
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="inv-role"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Role
              </label>
              <select
                id="inv-role"
                value={inviteRole}
                onChange={(e) => handleInviteRoleChange(e.target.value as AdminRole)}
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              >
                {ROLE_OPTIONS.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_TEMPLATES[r].label} — {ROLE_TEMPLATES[r].description}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                Assigned Work Modules
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {ALL_ADMIN_MODULES.filter((m) => m.id !== 'team').map((mod) => {
                  const isSuper = inviteRole === 'super_admin';
                  const checked = isSuper || inviteModules.includes(mod.id);
                  return (
                    <label
                      key={mod.id}
                      className={`flex items-start gap-2.5 p-2.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                        checked
                          ? 'border-emerald-500/60 bg-emerald-50/60 dark:bg-emerald-950/20'
                          : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      } ${isSuper ? 'opacity-70 cursor-not-allowed' : ''}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={isSuper}
                        onChange={() => toggleInviteModule(mod.id)}
                        className="mt-0.5 accent-emerald-600"
                      />
                      <span>
                        <span className="block font-semibold text-slate-900 dark:text-slate-100">
                          {mod.label}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400">
                          {mod.desc}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div>
              <label
                htmlFor="inv-scope"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Work Scope / Responsibility Note (optional)
              </label>
              <input
                id="inv-scope"
                type="text"
                maxLength={240}
                value={inviteScope}
                onChange={(e) => setInviteScope(e.target.value)}
                placeholder="e.g. Grade 11–12 Physics & Math question JSON uploads"
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            {inviteError && (
              <div
                role="alert"
                className="rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300"
              >
                {inviteError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setInviteOpen(false)}
                className="min-h-[44px] px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={inviteSubmitting}
                className="min-h-[44px] px-5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold"
              >
                {inviteSubmitting ? 'Creating Invite...' : 'Send Invite & Generate Link'}
              </button>
            </div>
          </form>
        )}
      </BottomSheetModal>

      {/* Edit Team Member Modal */}
      <BottomSheetModal
        open={Boolean(editingMember)}
        onClose={() => setEditingMember(null)}
        title={editingMember ? `Edit ${editingMember.full_name}` : 'Edit Member'}
        subtitle={editingMember?.email}
        maxWidthClass="md:max-w-xl"
      >
        {editingMember && (
          <form onSubmit={handleSaveMember} className="space-y-4">
            <div>
              <label
                htmlFor="edit-role"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Assigned Role
              </label>
              <select
                id="edit-role"
                value={editRole}
                disabled={isEditingSelf}
                onChange={(e) => handleEditRoleChange(e.target.value as AdminRole)}
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 disabled:opacity-60"
              >
                {ROLE_OPTIONS.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_TEMPLATES[r].label}
                  </option>
                ))}
              </select>
              {isEditingSelf && (
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  You cannot change your own Super Admin role or deactivate yourself.
                </p>
              )}
            </div>

            <div>
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                Assigned Work Modules
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {ALL_ADMIN_MODULES.filter((m) => m.id !== 'team').map((mod) => {
                  const isSuper = editRole === 'super_admin';
                  const checked = isSuper || editModules.includes(mod.id);
                  return (
                    <label
                      key={mod.id}
                      className={`flex items-start gap-2.5 p-2.5 rounded-lg border text-xs cursor-pointer ${
                        checked
                          ? 'border-emerald-500/60 bg-emerald-50/60 dark:bg-emerald-950/20'
                          : 'border-slate-200 dark:border-slate-800'
                      } ${isSuper ? 'opacity-70 cursor-not-allowed' : ''}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={isSuper}
                        onChange={() => toggleEditModule(mod.id)}
                        className="mt-0.5 accent-emerald-600"
                      />
                      <span>
                        <span className="block font-semibold text-slate-900 dark:text-slate-100">
                          {mod.label}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400">
                          {mod.desc}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div>
              <label
                htmlFor="edit-scope"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Work Scope / Responsibility
              </label>
              <input
                id="edit-scope"
                type="text"
                maxLength={240}
                value={editScope}
                onChange={(e) => setEditScope(e.target.value)}
                placeholder="Describe assigned area..."
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <label className="flex items-center gap-2.5 text-sm text-slate-800 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={editActive}
                disabled={isEditingSelf}
                onChange={(e) => setEditActive(e.target.checked)}
                className="accent-emerald-600"
              />
              <span>Account active (can sign in to dashboard)</span>
            </label>

            {editError && (
              <div
                role="alert"
                className="rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300"
              >
                {editError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingMember(null)}
                className="min-h-[44px] px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={editSaving}
                className="min-h-[44px] px-5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold"
              >
                {editSaving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        )}
      </BottomSheetModal>

      <TelegramBotPanel />
    </div>
  );
};
