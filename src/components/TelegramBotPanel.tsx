import React, {useCallback, useEffect, useState} from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Link2,
  RefreshCw,
  Save,
  Send,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import {apiRequest} from '../lib/api';
import {formatDateTime} from '../lib/format';

type BotRole = 'super_admin' | 'finance_admin' | 'support_admin';
type GroupKind = 'pending' | 'approved' | 'rejected';

interface TgAdmin {
  telegram_user_id: string;
  display_name: string;
  username: string | null;
  role: BotRole;
  is_active: boolean;
  invited_by: string | null;
  created_at: string;
}

interface TgInvite {
  id: string;
  role: BotRole;
  label: string | null;
  status: string;
  created_by: string;
  expires_at: string;
  created_at: string;
}

interface TgGroups {
  pending_group_id: string | null;
  approved_group_id: string | null;
  rejected_group_id: string | null;
  updated_by: string | null;
  updated_at: string | null;
}

interface TgStatusResponse {
  botConfigured: boolean;
  webhookSecretSet: boolean;
  botUsername: string | null;
  storage: 'supabase' | 'memory';
  needsSql: boolean;
  admins: TgAdmin[];
  invites: TgInvite[];
  groups?: TgGroups;
}

const ROLE_LABELS: Record<BotRole, string> = {
  super_admin: 'Super Admin (Full)',
  finance_admin: 'Finance Admin (Payments)',
  support_admin: 'Support Admin (Students)',
};

export const TelegramBotPanel: React.FC = () => {
  const [status, setStatus] = useState<TgStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  // One-time invite state
  const [role, setRole] = useState<BotRole>('finance_admin');
  const [label, setLabel] = useState('');
  const [creating, setCreating] = useState(false);
  const [webhookBusy, setWebhookBusy] = useState(false);
  const [newInvite, setNewInvite] = useState<{
    link: string | null;
    rawToken: string;
    role: BotRole;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  // Direct Add Admin state
  const [directTgId, setDirectTgId] = useState('');
  const [directName, setDirectName] = useState('');
  const [directUsername, setDirectUsername] = useState('');
  const [directRole, setDirectRole] = useState<BotRole>('finance_admin');
  const [addingDirect, setAddingDirect] = useState(false);
  const [updatingAdminId, setUpdatingAdminId] = useState<string | null>(null);

  // 3 Payment Groups state
  const [pendingGroupId, setPendingGroupId] = useState('');
  const [approvedGroupId, setApprovedGroupId] = useState('');
  const [rejectedGroupId, setRejectedGroupId] = useState('');
  const [savingGroups, setSavingGroups] = useState(false);
  const [testingGroup, setTestingGroup] = useState<GroupKind | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<TgStatusResponse>('/api/telegram/status');
      setStatus(res);
      setPendingGroupId(res.groups?.pending_group_id || '');
      setApprovedGroupId(res.groups?.approved_group_id || '');
      setRejectedGroupId(res.groups?.rejected_group_id || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Telegram bot status.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const handleSetupWebhook = async () => {
    setWebhookBusy(true);
    setError(null);
    setMsg(null);
    try {
      const res = await apiRequest<{ok: boolean; webhookUrl: string}>(
        '/api/telegram/setup-webhook',
        {method: 'POST', body: JSON.stringify({})}
      );
      setMsg(`Webhook connected to ${res.webhookUrl}`);
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to connect webhook.');
    } finally {
      setWebhookBusy(false);
    }
  };

  const handleSaveGroups = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingGroups(true);
    setError(null);
    setMsg(null);
    try {
      await apiRequest('/api/telegram/groups', {
        method: 'PUT',
        body: JSON.stringify({
          pending_group_id: pendingGroupId.trim() || null,
          approved_group_id: approvedGroupId.trim() || null,
          rejected_group_id: rejectedGroupId.trim() || null,
        }),
      });
      setMsg('Saved the 3 Telegram payment forwarding groups.');
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save Telegram groups.');
    } finally {
      setSavingGroups(false);
    }
  };

  const handleTestGroup = async (kind: GroupKind, groupId: string) => {
    setTestingGroup(kind);
    setError(null);
    setMsg(null);
    try {
      await apiRequest('/api/telegram/groups/test', {
        method: 'POST',
        body: JSON.stringify({
          kind,
          group_id: groupId.trim() || undefined,
        }),
      });
      setMsg(`Test message sent to the ${kind.toUpperCase()} Telegram group!`);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to test ${kind} group.`);
    } finally {
      setTestingGroup(null);
    }
  };

  const handleAddDirectAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddingDirect(true);
    setError(null);
    setMsg(null);
    try {
      await apiRequest('/api/telegram/admins', {
        method: 'POST',
        body: JSON.stringify({
          telegram_user_id: directTgId.trim(),
          display_name: directName.trim(),
          username: directUsername.trim() || null,
          role: directRole,
        }),
      });
      setMsg(`Added ${directName.trim()} (${directTgId.trim()}) as ${ROLE_LABELS[directRole]}.`);
      setDirectTgId('');
      setDirectName('');
      setDirectUsername('');
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add Telegram bot admin.');
    } finally {
      setAddingDirect(false);
    }
  };

  const handleChangeAdminRole = async (tgId: string, nextRole: BotRole) => {
    setUpdatingAdminId(tgId);
    setError(null);
    try {
      await apiRequest(`/api/telegram/admins/${encodeURIComponent(tgId)}`, {
        method: 'PATCH',
        body: JSON.stringify({role: nextRole}),
      });
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update admin role.');
    } finally {
      setUpdatingAdminId(null);
    }
  };

  const handleToggleAdminActive = async (tgId: string, isActive: boolean) => {
    setUpdatingAdminId(tgId);
    setError(null);
    try {
      await apiRequest(`/api/telegram/admins/${encodeURIComponent(tgId)}`, {
        method: 'PATCH',
        body: JSON.stringify({is_active: isActive}),
      });
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update admin status.');
    } finally {
      setUpdatingAdminId(null);
    }
  };

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError(null);
    setMsg(null);
    setNewInvite(null);
    setCopied(false);
    try {
      const res = await apiRequest<{
        inviteLink: string | null;
        rawToken: string;
        invite: TgInvite;
      }>('/api/telegram/invites', {
        method: 'POST',
        body: JSON.stringify({role, label: label.trim() || null}),
      });
      setNewInvite({
        link: res.inviteLink,
        rawToken: res.rawToken,
        role: res.invite.role,
      });
      setLabel('');
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create invite link.');
    } finally {
      setCreating(false);
    }
  };

  const handleRevokeInvite = async (id: string) => {
    setError(null);
    try {
      await apiRequest(`/api/telegram/invites/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke invite.');
    }
  };

  const handleRevokeAdmin = async (tgId: string) => {
    setError(null);
    try {
      await apiRequest(`/api/telegram/admins/${encodeURIComponent(tgId)}`, {
        method: 'DELETE',
      });
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove bot admin.');
    }
  };

  const copyValue = async (val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const adminsList = status?.admins || [];
  const activeAdminsCount = adminsList.filter((a) => a.is_active).length;
  const pendingInvites = (status?.invites || []).filter((i) => i.status === 'pending');

  return (
    <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-sky-600/10 text-sky-700 dark:text-sky-400 flex items-center justify-center shrink-0">
            <Send className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
              Telegram Admin Bot, Multiple Users &amp; 3 Payment Groups
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Mandatory Birr amount confirmation on approve, multiple Telegram admins (direct add or invite link), and automatic receipt photo + amount forwarding to Pending, Approved, and Rejected groups.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {status?.botConfigured && (
            <button
              type="button"
              onClick={handleSetupWebhook}
              disabled={webhookBusy}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap"
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>{webhookBusy ? 'Connecting...' : 'Connect Webhook'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={loadStatus}
            disabled={loading}
            aria-label="Refresh Telegram bot status"
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Status strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2 bg-slate-50/70 dark:bg-slate-950/60">
          <div className="text-slate-500">Bot Token</div>
          <div
            className={`font-semibold mt-0.5 ${status?.botConfigured ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}
          >
            {status?.botConfigured
              ? status.botUsername
                ? `Connected (@${status.botUsername})`
                : 'Configured'
              : 'Not Set (TELEGRAM_BOT_TOKEN)'}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2 bg-slate-50/70 dark:bg-slate-950/60">
          <div className="text-slate-500">Webhook Secret</div>
          <div
            className={`font-semibold mt-0.5 ${status?.webhookSecretSet ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}
          >
            {status?.webhookSecretSet ? 'Protected' : 'Optional (TELEGRAM_WEBHOOK_SECRET)'}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2 bg-slate-50/70 dark:bg-slate-950/60">
          <div className="text-slate-500">Mobile App Privacy</div>
          <div className="font-semibold mt-0.5 text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Shows &ldquo;Support Team&rdquo; only</span>
          </div>
        </div>
      </div>

      {status?.needsSql && (
        <div className="rounded-lg bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-900 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
          Using temporary memory storage for Telegram bot settings/admins. Run{' '}
          <span className="font-mono font-semibold">supabase_telegram_bot.sql</span> in Supabase SQL Editor for permanent storage.
        </div>
      )}

      {msg && (
        <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-900 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-200">
          {msg}
        </div>
      )}
      {error && (
        <div className="rounded-lg bg-red-50 dark:bg-red-950/35 border border-red-200 dark:border-red-900 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* 3 Telegram Payment Forwarding Groups */}
      <form
        onSubmit={handleSaveGroups}
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-4 space-y-3.5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              3 Payment Forwarding Groups (Photo + Amount)
            </h4>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Add the bot as admin in each group, then paste Group Chat IDs (e.g.{' '}
              <code className="font-mono">-1001234567890</code>) OR send{' '}
              <code className="font-mono">/setpending</code>,{' '}
              <code className="font-mono">/setapproved</code>,{' '}
              <code className="font-mono">/setrejected</code> inside each group.
            </p>
          </div>
          <button
            type="submit"
            disabled={savingGroups}
            className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold shrink-0"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{savingGroups ? 'Saving...' : 'Save Groups'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {/* Pending Group */}
          <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-white dark:bg-slate-900 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-800 dark:text-amber-300">
                <Clock className="w-3.5 h-3.5" />
                Pending Group
              </span>
              <code className="text-[10px] font-mono text-slate-400">/setpending</code>
            </div>
            <input
              type="text"
              value={pendingGroupId}
              onChange={(e) => setPendingGroupId(e.target.value)}
              placeholder="-1001234567890"
              className="w-full min-h-[38px] px-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              disabled={testingGroup !== null || !pendingGroupId.trim()}
              onClick={() => handleTestGroup('pending', pendingGroupId)}
              className="w-full min-h-[32px] rounded-md border border-amber-300 dark:border-amber-800 text-[11px] font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 disabled:opacity-50"
            >
              {testingGroup === 'pending' ? 'Sending Test...' : 'Send Test'}
            </button>
          </div>

          {/* Approved Group */}
          <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-white dark:bg-slate-900 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Approved Group
              </span>
              <code className="text-[10px] font-mono text-slate-400">/setapproved</code>
            </div>
            <input
              type="text"
              value={approvedGroupId}
              onChange={(e) => setApprovedGroupId(e.target.value)}
              placeholder="-1001234567890"
              className="w-full min-h-[38px] px-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              disabled={testingGroup !== null || !approvedGroupId.trim()}
              onClick={() => handleTestGroup('approved', approvedGroupId)}
              className="w-full min-h-[32px] rounded-md border border-emerald-300 dark:border-emerald-800 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 disabled:opacity-50"
            >
              {testingGroup === 'approved' ? 'Sending Test...' : 'Send Test'}
            </button>
          </div>

          {/* Rejected Group */}
          <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-red-800 dark:text-red-300">
                <XCircle className="w-3.5 h-3.5" />
                Rejected Group
              </span>
              <code className="text-[10px] font-mono text-slate-400">/setrejected</code>
            </div>
            <input
              type="text"
              value={rejectedGroupId}
              onChange={(e) => setRejectedGroupId(e.target.value)}
              placeholder="-1001234567890"
              className="w-full min-h-[38px] px-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              disabled={testingGroup !== null || !rejectedGroupId.trim()}
              onClick={() => handleTestGroup('rejected', rejectedGroupId)}
              className="w-full min-h-[32px] rounded-md border border-red-300 dark:border-red-800 text-[11px] font-semibold text-red-800 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50"
            >
              {testingGroup === 'rejected' ? 'Sending Test...' : 'Send Test'}
            </button>
          </div>
        </div>
      </form>

      {/* Add Telegram Bot User Directly */}
      <form
        onSubmit={handleAddDirectAdmin}
        className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3"
      >
        <div className="flex items-center gap-2">
          <Users className="w-4 h-4 text-sky-600 dark:text-sky-400" />
          <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Add Bot Admin Directly (by Telegram User ID)
          </h4>
        </div>
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          Ask any staff member to send <code className="font-mono">/myid</code> to the bot, then paste their numeric User ID below.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
          <div className="sm:col-span-3">
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
              Telegram User ID *
            </label>
            <input
              type="text"
              required
              inputMode="numeric"
              value={directTgId}
              onChange={(e) => setDirectTgId(e.target.value)}
              placeholder="e.g. 123456789"
              className="w-full min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 font-mono text-xs"
            />
          </div>
          <div className="sm:col-span-3">
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
              Display Name *
            </label>
            <input
              type="text"
              required
              value={directName}
              onChange={(e) => setDirectName(e.target.value)}
              placeholder="e.g. Abebe Kebede"
              maxLength={80}
              className="w-full min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
              @username
            </label>
            <input
              type="text"
              value={directUsername}
              onChange={(e) => setDirectUsername(e.target.value)}
              placeholder="optional"
              maxLength={64}
              className="w-full min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
              Role
            </label>
            <select
              value={directRole}
              onChange={(e) => setDirectRole(e.target.value as BotRole)}
              className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-xs"
            >
              <option value="finance_admin">Finance Admin</option>
              <option value="support_admin">Support Admin</option>
              <option value="super_admin">Super Admin</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={addingDirect}
              className="w-full min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-xs font-semibold"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>{addingDirect ? 'Adding...' : 'Add Admin'}</span>
            </button>
          </div>
        </div>
      </form>

      {/* Generate one-time invite link */}
      <form onSubmit={handleCreateInvite} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
        <div className="sm:col-span-5">
          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
            Or Create One-Time Invite Link (Staff Label)
          </label>
          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="e.g. Evening Support Agent"
            maxLength={80}
            className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm"
          />
        </div>
        <div className="sm:col-span-4">
          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
            Telegram Bot Role
          </label>
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as BotRole)}
            className="w-full min-h-[42px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm"
          >
            <option value="finance_admin">Finance Admin (Payments)</option>
            <option value="support_admin">Support Admin (Students)</option>
            <option value="super_admin">Super Admin (Full)</option>
          </select>
        </div>
        <div className="sm:col-span-3">
          <button
            type="submit"
            disabled={creating}
            className="w-full min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 disabled:opacity-60"
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>{creating ? 'Creating...' : 'Create Invite Link'}</span>
          </button>
        </div>
      </form>

      {newInvite && (
        <div className="rounded-xl bg-sky-50 dark:bg-sky-950/35 border border-sky-200 dark:border-sky-900 p-3.5 space-y-2">
          <div className="text-xs font-semibold text-sky-900 dark:text-sky-200">
            One-Time Telegram Invite Link Created ({ROLE_LABELS[newInvite.role]})
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              readOnly
              value={newInvite.link || `/start inv_${newInvite.rawToken}`}
              className="flex-1 min-h-[38px] px-3 rounded-lg border border-sky-300 dark:border-sky-800 bg-white dark:bg-slate-950 font-mono text-xs text-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              onClick={() => copyValue(newInvite.link || `/start inv_${newInvite.rawToken}`)}
              className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3.5 rounded-lg bg-sky-600 text-white text-xs font-semibold whitespace-nowrap"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy Link'}</span>
            </button>
          </div>
          <p className="text-[11px] text-sky-800 dark:text-sky-300">
            Single-use link expires in 24 hours. Stored as a SHA-256 hash on the server — shown only once.
          </p>
        </div>
      )}

      {/* Bot Admins & Pending Invites */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 space-y-2">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Telegram Bot Admins ({activeAdminsCount} active / {adminsList.length} total)
          </div>
          {adminsList.length === 0 ? (
            <div className="text-xs text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg p-3">
              No bot admins added yet. Add a Telegram User ID above or create an invite link.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              {adminsList.map((a) => {
                const isEnvOwner = a.invited_by === 'TELEGRAM_ADMIN_CHAT_ID';
                const busy = updatingAdminId === a.telegram_user_id;
                return (
                  <div
                    key={a.telegram_user_id}
                    className={`px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
                      a.is_active
                        ? 'bg-white dark:bg-slate-950'
                        : 'bg-slate-50 dark:bg-slate-900/60 opacity-75'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-slate-100 truncate flex items-center gap-1.5">
                        <span>{a.display_name}</span>
                        {a.username && (
                          <span className="font-normal text-slate-500">@{a.username}</span>
                        )}
                        {!a.is_active && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-[10px] text-slate-600 dark:text-slate-400">
                            Paused
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                        ID: {a.telegram_user_id}
                        {isEnvOwner ? ' · Env Owner' : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                      {isEnvOwner ? (
                        <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                          Super Admin
                        </span>
                      ) : (
                        <>
                          <select
                            aria-label={`Role for ${a.display_name}`}
                            disabled={busy}
                            value={a.role}
                            onChange={(e) =>
                              handleChangeAdminRole(a.telegram_user_id, e.target.value as BotRole)
                            }
                            className="min-h-[30px] px-2 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-[11px]"
                          >
                            <option value="finance_admin">Finance</option>
                            <option value="support_admin">Support</option>
                            <option value="super_admin">Super</option>
                          </select>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              handleToggleAdminActive(a.telegram_user_id, !a.is_active)
                            }
                            className="min-h-[30px] px-2 rounded border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium"
                          >
                            {a.is_active ? 'Pause' : 'Activate'}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleRevokeAdmin(a.telegram_user_id)}
                            className="min-h-[30px] px-2 rounded border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-[11px] font-medium"
                          >
                            Remove
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 space-y-2">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Pending Invite Links ({pendingInvites.length})
          </div>
          {pendingInvites.length === 0 ? (
            <div className="text-xs text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg p-3">
              No pending invite links.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              {pendingInvites.map((inv) => (
                <div
                  key={inv.id}
                  className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs bg-white dark:bg-slate-950"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {inv.label || ROLE_LABELS[inv.role]}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {inv.role.replace('_', ' ')} · Expires {formatDateTime(inv.expires_at)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRevokeInvite(inv.id)}
                    aria-label="Revoke invite"
                    className="min-h-[30px] min-w-[30px] flex items-center justify-center rounded border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-red-600 hover:border-red-200 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
