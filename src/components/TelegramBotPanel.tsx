import React, {useCallback, useEffect, useState} from 'react';
import {
  Check,
  Copy,
  Link2,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  UserPlus,
} from 'lucide-react';
import {apiRequest} from '../lib/api';
import {formatDateTime} from '../lib/format';

type BotRole = 'super_admin' | 'finance_admin' | 'support_admin';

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

interface TgStatusResponse {
  botConfigured: boolean;
  webhookSecretSet: boolean;
  botUsername: string | null;
  storage: 'supabase' | 'memory';
  needsSql: boolean;
  admins: TgAdmin[];
  invites: TgInvite[];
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

  const [role, setRole] = useState<BotRole>('support_admin');
  const [label, setLabel] = useState('');
  const [creating, setCreating] = useState(false);
  const [webhookBusy, setWebhookBusy] = useState(false);
  const [newInvite, setNewInvite] = useState<{
    link: string | null;
    rawToken: string;
    role: BotRole;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<TgStatusResponse>('/api/telegram/status');
      setStatus(res);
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

  const activeAdmins = (status?.admins || []).filter((a) => a.is_active);
  const pendingInvites = (status?.invites || []).filter((i) => i.status === 'pending');

  return (
    <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-sky-600/10 text-sky-700 dark:text-sky-400 flex items-center justify-center shrink-0">
            <Send className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
              Telegram Admin Bot & Invite Links
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Manage payments (with mandatory Birr amount verification on approve), duplicates, student passwords, device locks, and staff invites via Telegram. Students only ever see &ldquo;Support Team&rdquo; in the mobile app.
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
          <div className={`font-semibold mt-0.5 ${status?.botConfigured ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
            {status?.botConfigured
              ? status.botUsername
                ? `Connected (@${status.botUsername})`
                : 'Configured'
              : 'Not Set (TELEGRAM_BOT_TOKEN)'}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2 bg-slate-50/70 dark:bg-slate-950/60">
          <div className="text-slate-500">Webhook Secret</div>
          <div className={`font-semibold mt-0.5 ${status?.webhookSecretSet ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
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
          Using temporary memory storage for Telegram bot admins. Run{' '}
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

      {/* Generate one-time invite link */}
      <form onSubmit={handleCreateInvite} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
        <div className="sm:col-span-5">
          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
            Staff Label (optional)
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
            <option value="support_admin">Support Admin (Students)</option>
            <option value="finance_admin">Finance Admin (Payments)</option>
            <option value="super_admin">Super Admin (Full)</option>
          </select>
        </div>
        <div className="sm:col-span-3">
          <button
            type="submit"
            disabled={creating}
            className="w-full min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 disabled:opacity-60"
          >
            <UserPlus className="w-3.5 h-3.5" />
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

      {/* Active Bot Admins & Pending Invites */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-2">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Active Bot Admins ({activeAdmins.length})
          </div>
          {activeAdmins.length === 0 ? (
            <div className="text-xs text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg p-3">
              No bot admins added yet. Set TELEGRAM_ADMIN_CHAT_ID or create an invite link above.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              {activeAdmins.map((a) => (
                <div
                  key={a.telegram_user_id}
                  className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs bg-white dark:bg-slate-950"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {a.display_name}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {ROLE_LABELS[a.role] || a.role}
                    </div>
                  </div>
                  {a.invited_by !== 'TELEGRAM_ADMIN_CHAT_ID' && (
                    <button
                      type="button"
                      onClick={() => handleRevokeAdmin(a.telegram_user_id)}
                      className="min-h-[30px] px-2 rounded border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-[11px] font-medium shrink-0"
                    >
                      Remove
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-2">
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
