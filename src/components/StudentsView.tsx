import React, {useCallback, useEffect, useState} from 'react';
import {
  Ban,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  EyeOff,
  Gift,
  KeyRound,
  Receipt,
  RefreshCw,
  Search,
  Smartphone,
  Unlock,
  UserPlus,
} from 'lucide-react';
import {apiRequest} from '../lib/api';
import {downloadCsv} from '../lib/csv';
import {formatDateTime, formatEtb, isFutureIso} from '../lib/format';
import type {AdminTab, PaymentSubmission, StudentRecord} from '../types/admin';
import {BottomSheetModal} from './BottomSheetModal';
import {DatabaseSetupNotice} from './DatabaseSetupNotice';

interface StudentsViewProps {
  onNavigate: (tab: AdminTab) => void;
}

interface StudentsResponse {
  configured: boolean;
  missing?: string[];
  items: StudentRecord[];
}

const PROMO_PRESETS = [
  {label: '2 Hours', minutes: 120},
  {label: '7 Days', minutes: 7 * 24 * 60},
  {label: '30 Days', minutes: 30 * 24 * 60},
  {label: '1 Year', minutes: 365 * 24 * 60},
];

export const StudentsView: React.FC<StudentsViewProps> = ({onNavigate}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [gradeFilter, setGradeFilter] = useState('all');
  const [streamFilter, setStreamFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  const [items, setItems] = useState<StudentRecord[]>([]);
  const [configured, setConfigured] = useState(true);
  const [missing, setMissing] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selected, setSelected] = useState<StudentRecord | null>(null);
  const [grantMinutes, setGrantMinutes] = useState<number>(7 * 24 * 60);
  const [grantExactDate, setGrantExactDate] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [tempPasswordOnce, setTempPasswordOnce] = useState<string | null>(null);
  const [paymentHistory, setPaymentHistory] = useState<PaymentSubmission[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);

  // Register Student modal state
  const [registerOpen, setRegisterOpen] = useState(false);
  const [regName, setRegName] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regGrade, setRegGrade] = useState(12);
  const [regStream, setRegStream] = useState<'Natural' | 'Social' | 'General'>('Natural');
  const [regPassword, setRegPassword] = useState('');
  const [regShowPwd, setRegShowPwd] = useState(false);
  const [regPkgMinutes, setRegPkgMinutes] = useState(0);
  const [regBusy, setRegBusy] = useState(false);
  const [regError, setRegError] = useState<string | null>(null);
  const [regCreatedPwd, setRegCreatedPwd] = useState<string | null>(null);
  const [regCreatedName, setRegCreatedName] = useState<string | null>(null);
  const [regCreatedPhone, setRegCreatedPhone] = useState<string | null>(null);

  const loadStudents = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        grade: gradeFilter,
        stream: streamFilter,
        status: statusFilter,
      });
      if (searchQuery.trim()) qs.set('q', searchQuery.trim());
      const res = await apiRequest<StudentsResponse>(
        `/api/students?${qs.toString()}`
      );
      setConfigured(res.configured);
      setMissing(res.missing || []);
      setItems(res.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load students.');
    } finally {
      setLoading(false);
    }
  }, [gradeFilter, streamFilter, statusFilter, searchQuery]);

  useEffect(() => {
    const t = setTimeout(() => {
      loadStudents();
    }, 150);
    return () => clearTimeout(t);
  }, [loadStudents]);

  const openStudent = (st: StudentRecord) => {
    setSelected(st);
    setActionMsg(null);
    setActionErr(null);
    setGrantExactDate('');
    setGrantMinutes(7 * 24 * 60);
    setNewPassword('');
    setShowNewPassword(false);
    setTempPasswordOnce(null);
    setPaymentHistory([]);
    setHistoryLoading(true);
    apiRequest<{items: PaymentSubmission[]}>(
      `/api/students/${encodeURIComponent(st.id)}/payments?phone=${encodeURIComponent(st.phone_number || '')}`
    )
      .then((res) => setPaymentHistory(res.items || []))
      .catch(() => setPaymentHistory([]))
      .finally(() => setHistoryLoading(false));
  };

  const handleResetPassword = async (generate: boolean) => {
    if (!selected) return;
    if (!generate && newPassword.trim().length < 6) {
      setActionErr('Enter at least 6 characters for the new password, or click Generate.');
      return;
    }
    setBusyAction(generate ? 'gen-pwd' : 'set-pwd');
    setActionMsg(null);
    setActionErr(null);
    setTempPasswordOnce(null);
    const entered = newPassword.trim();
    setNewPassword('');
    try {
      const res = await apiRequest<{
        ok: boolean;
        temporaryPassword?: string | null;
        message?: string;
      }>(`/api/students/${encodeURIComponent(selected.id)}/reset-password`, {
        method: 'POST',
        body: JSON.stringify(generate ? {generate: true} : {newPassword: entered}),
      });
      if (res.temporaryPassword) {
        setTempPasswordOnce(res.temporaryPassword);
      }
      setActionMsg(
        res.message || 'Password reset and active session cleared.'
      );
      await loadStudents();
    } catch (err) {
      setActionErr(
        err instanceof Error ? err.message : 'Failed to reset student password.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleResetDevice = async () => {
    if (!selected) return;
    setBusyAction('reset');
    setActionMsg(null);
    setActionErr(null);
    try {
      const res = await apiRequest<{ok: boolean; student: StudentRecord}>(
        `/api/students/${encodeURIComponent(selected.id)}/reset-device`,
        {method: 'POST'}
      );
      setSelected(res.student);
      setActionMsg('Device lock cleared. Student can sign in on a new phone.');
      await loadStudents();
    } catch (err) {
      setActionErr(
        err instanceof Error ? err.message : 'Failed to reset device lock.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleGrantPackage = async () => {
    if (!selected) return;
    setBusyAction('grant');
    setActionMsg(null);
    setActionErr(null);
    try {
      const body = grantExactDate.trim()
        ? {expiresAt: new Date(grantExactDate).toISOString()}
        : {durationMinutes: grantMinutes};
      const res = await apiRequest<{ok: boolean; student: StudentRecord}>(
        `/api/students/${encodeURIComponent(selected.id)}/grant-package`,
        {
          method: 'POST',
          body: JSON.stringify(body),
        }
      );
      setSelected(res.student);
      setActionMsg('Promotional package expiration updated.');
      await loadStudents();
    } catch (err) {
      setActionErr(
        err instanceof Error ? err.message : 'Failed to grant package.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleStatus = async () => {
    if (!selected) return;
    const nextActive = !selected.is_active;
    setBusyAction('status');
    setActionMsg(null);
    setActionErr(null);
    try {
      const res = await apiRequest<{ok: boolean; student: StudentRecord}>(
        `/api/students/${encodeURIComponent(selected.id)}/status`,
        {
          method: 'PATCH',
          body: JSON.stringify({isActive: nextActive}),
        }
      );
      setSelected(res.student);
      setActionMsg(
        nextActive
          ? 'Student account reactivated.'
          : 'Student account suspended.'
      );
      await loadStudents();
    } catch (err) {
      setActionErr(
        err instanceof Error ? err.message : 'Failed to update account status.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const openRegisterModal = () => {
    setRegName('');
    setRegPhone('');
    setRegGrade(12);
    setRegStream('Natural');
    setRegPassword('');
    setRegShowPwd(false);
    setRegPkgMinutes(0);
    setRegError(null);
    setRegCreatedPwd(null);
    setRegCreatedName(null);
    setRegCreatedPhone(null);
    setRegisterOpen(true);
  };

  const closeRegisterModal = () => {
    setRegisterOpen(false);
    setRegPassword('');
    setRegCreatedPwd(null);
    setRegCreatedName(null);
    setRegCreatedPhone(null);
    setRegError(null);
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegBusy(true);
    setRegError(null);
    const pwdToSend = regPassword.trim();
    setRegPassword('');
    try {
      const res = await apiRequest<{
        ok: boolean;
        student: StudentRecord;
        temporaryPassword?: string | null;
      }>('/api/students', {
        method: 'POST',
        body: JSON.stringify({
          full_name: regName.trim(),
          phone_number: regPhone.trim(),
          grade: regGrade,
          stream: regStream,
          password: pwdToSend || undefined,
          package_minutes: regPkgMinutes,
        }),
      });
      setRegCreatedName(res.student.full_name);
      setRegCreatedPhone(res.student.phone_number);
      setRegCreatedPwd(res.temporaryPassword || null);
      await loadStudents();
      if (!res.temporaryPassword) {
        setRegisterOpen(false);
      }
    } catch (err) {
      setRegError(err instanceof Error ? err.message : 'Failed to register student.');
    } finally {
      setRegBusy(false);
    }
  };

  if (!configured) {
    return (
      <DatabaseSetupNotice
        missing={missing}
        onRetry={loadStudents}
        onNavigate={onNavigate}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
            Student Accounts & Device Locks
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Search by Ethiopian phone number, reset single-device locks, or grant packages
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={openRegisterModal}
            className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors whitespace-nowrap"
          >
            <UserPlus className="w-4 h-4" />
            <span>Register Student</span>
          </button>
          <button
            type="button"
            disabled={items.length === 0}
            onClick={() =>
              downloadCsv(
                'ethio-students.csv',
                [
                  'No.',
                  'ID',
                  'Full Name',
                  'Phone',
                  'Grade',
                  'Stream',
                  'Status',
                  'Device ID',
                  'Package Expires At',
                ],
                items.map((s, idx) => [
                  idx + 1,
                  s.id,
                  s.full_name,
                  s.phone_number,
                  s.grade ?? '',
                  s.stream || '',
                  s.is_active ? 'active' : 'suspended',
                  s.active_device_id || '',
                  s.package_expires_at || '',
                ])
              )
            }
            className="inline-flex items-center justify-center gap-2 min-h-[42px] px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-medium text-slate-700 dark:text-slate-200"
          >
            <Download className="w-4 h-4" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={loadStudents}
            disabled={loading}
            aria-label="Refresh students"
            className="inline-flex items-center justify-center min-h-[42px] min-w-[42px] px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="relative sm:col-span-2 lg:col-span-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="09... / +2519... / 07... or name"
            className="w-full min-h-[44px] pl-10 pr-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-base sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
        </div>

        <select
          aria-label="Filter by grade"
          value={gradeFilter}
          onChange={(e) => setGradeFilter(e.target.value)}
          className="min-h-[44px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-base sm:text-sm text-slate-900 dark:text-slate-100"
        >
          <option value="all">All Grades (9–12)</option>
          <option value="9">Grade 9</option>
          <option value="10">Grade 10</option>
          <option value="11">Grade 11</option>
          <option value="12">Grade 12</option>
        </select>

        <select
          aria-label="Filter by stream"
          value={streamFilter}
          onChange={(e) => setStreamFilter(e.target.value)}
          className="min-h-[44px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-base sm:text-sm text-slate-900 dark:text-slate-100"
        >
          <option value="all">All Streams</option>
          <option value="Natural">Natural Science</option>
          <option value="Social">Social Science</option>
        </select>

        <select
          aria-label="Filter by account status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="min-h-[44px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-base sm:text-sm text-slate-900 dark:text-slate-100"
        >
          <option value="all">All Statuses</option>
          <option value="active">Active Only</option>
          <option value="suspended">Suspended Only</option>
        </select>
      </div>

      {error && (
        <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 p-4 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        {loading && items.length === 0 ? (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-16 px-4 py-3 animate-pulse bg-slate-50/40 dark:bg-slate-800/20" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            No students match the selected filters.
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] text-left border-collapse">
                <thead>
                  <tr className="bg-slate-100 dark:bg-slate-800 text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    <th className="sticky left-0 z-10 w-12 bg-slate-100 dark:bg-slate-800 border-b border-r border-slate-200 dark:border-slate-700 py-2.5 px-2 text-center">
                      #
                    </th>
                    <th className="min-w-[165px] border-b border-r border-slate-200 dark:border-slate-700 py-2.5 px-3">
                      Full Name
                    </th>
                    <th className="border-b border-r border-slate-200 dark:border-slate-700 py-2.5 px-3 whitespace-nowrap">
                      Phone
                    </th>
                    <th className="border-b border-r border-slate-200 dark:border-slate-700 py-2.5 px-3 text-center whitespace-nowrap">
                      Grade
                    </th>
                    <th className="border-b border-r border-slate-200 dark:border-slate-700 py-2.5 px-3 whitespace-nowrap">
                      Stream
                    </th>
                    <th className="border-b border-r border-slate-200 dark:border-slate-700 py-2.5 px-3 whitespace-nowrap">
                      Subscription
                    </th>
                    <th className="border-b border-r border-slate-200 dark:border-slate-700 py-2.5 px-3 whitespace-nowrap">
                      Device Lock
                    </th>
                    <th className="border-b border-r border-slate-200 dark:border-slate-700 py-2.5 px-3 whitespace-nowrap">
                      Status
                    </th>
                    <th className="border-b border-slate-200 dark:border-slate-700 py-2.5 px-3 text-center whitespace-nowrap">
                      Action
                    </th>
                  </tr>
                </thead>
                <tbody className="text-xs sm:text-sm">
                  {items.map((st, idx) => {
                    const subActive = isFutureIso(st.package_expires_at);
                    const pendingCount = Array.isArray(st.pending_packages)
                      ? st.pending_packages.length
                      : 0;
                    const rowBg =
                      idx % 2 === 1
                        ? 'bg-slate-50/70 dark:bg-slate-800/35'
                        : 'bg-white dark:bg-slate-900';
                    const numBg =
                      idx % 2 === 1
                        ? 'bg-slate-100 dark:bg-slate-800'
                        : 'bg-slate-50 dark:bg-slate-800/70';
                    return (
                      <tr
                        key={st.id}
                        onClick={() => openStudent(st)}
                        className={`${rowBg} hover:bg-emerald-50/60 dark:hover:bg-emerald-950/25 transition-colors cursor-pointer`}
                      >
                        <td
                          className={`sticky left-0 z-10 ${numBg} border-b border-r border-slate-200 dark:border-slate-700/80 py-2 px-2 text-center font-mono text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums`}
                        >
                          {idx + 1}
                        </td>
                        <td className="border-b border-r border-slate-200 dark:border-slate-700/80 py-2 px-3 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {st.full_name || 'Student'}
                        </td>
                        <td className="border-b border-r border-slate-200 dark:border-slate-700/80 py-2 px-3 font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                          {st.phone_number}
                        </td>
                        <td className="border-b border-r border-slate-200 dark:border-slate-700/80 py-2 px-3 text-center text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                          {st.grade ? `G${st.grade}` : '—'}
                        </td>
                        <td className="border-b border-r border-slate-200 dark:border-slate-700/80 py-2 px-3 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {st.stream || '—'}
                        </td>
                        <td className="border-b border-r border-slate-200 dark:border-slate-700/80 py-2 px-3 whitespace-nowrap">
                          <div
                            className={`text-xs font-medium ${
                              subActive
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {subActive
                              ? `Until ${formatDateTime(st.package_expires_at)}`
                              : 'Free / Expired'}
                          </div>
                          {pendingCount > 0 && (
                            <div className="text-[11px] text-amber-700 dark:text-amber-400 tabular-nums">
                              +{pendingCount} queued
                            </div>
                          )}
                        </td>
                        <td className="border-b border-r border-slate-200 dark:border-slate-700/80 py-2 px-3 font-mono text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {st.active_device_id
                            ? `${st.active_device_id.slice(0, 12)}...`
                            : 'Unbound'}
                        </td>
                        <td className="border-b border-r border-slate-200 dark:border-slate-700/80 py-2 px-3 whitespace-nowrap">
                          {st.is_active ? (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Active</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 dark:text-red-400">
                              <Ban className="w-3.5 h-3.5" />
                              <span>Suspended</span>
                            </span>
                          )}
                        </td>
                        <td
                          className="border-b border-slate-200 dark:border-slate-700/80 py-1.5 px-2.5 text-center whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => openStudent(st)}
                            className="inline-flex items-center justify-center min-h-[32px] px-2.5 py-1 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium hover:opacity-90 cursor-pointer"
                          >
                            Manage
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between gap-2 px-3.5 py-2 bg-slate-50 dark:bg-slate-800/50 border-t border-slate-200 dark:border-slate-700/80 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="font-medium tabular-nums">
                Total: {items.length.toLocaleString()} student{items.length === 1 ? '' : 's'}
              </span>
              <span className="md:hidden">Swipe &larr;&rarr; to view all columns</span>
            </div>
          </>
        )}
      </div>

      {/* Student Management Drawer / Modal */}
      <BottomSheetModal
        open={Boolean(selected)}
        onClose={() => {
          setSelected(null);
          setNewPassword('');
          setTempPasswordOnce(null);
          setShowNewPassword(false);
        }}
        title={selected?.full_name || 'Student Details'}
        subtitle={
          selected
            ? `${selected.phone_number} · ${
                selected.grade ? `Grade ${selected.grade}` : 'Grade —'
              }${selected.stream ? ` · ${selected.stream}` : ''}`
            : undefined
        }
      >
        {selected && (
          <div className="space-y-5">
            {actionMsg && (
              <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 px-3.5 py-2.5 text-sm text-emerald-800 dark:text-emerald-300">
                {actionMsg}
              </div>
            )}
            {actionErr && (
              <div className="rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 px-3.5 py-2.5 text-sm text-red-700 dark:text-red-300">
                {actionErr}
              </div>
            )}

            {/* Single-Device Lock Section */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Smartphone className="w-4 h-4 text-slate-500 shrink-0" />
                  <div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Single-Device Session Lock
                    </div>
                    <div className="text-xs font-mono text-slate-500 dark:text-slate-400 break-all">
                      {selected.active_device_id
                        ? `Device ID: ${selected.active_device_id}`
                        : 'No device currently bound'}
                    </div>
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleResetDevice}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 disabled:opacity-60"
              >
                <Unlock className="w-4 h-4" />
                <span>
                  {busyAction === 'reset'
                    ? 'Clearing...'
                    : 'Reset Device Lock (1-Click)'}
                </span>
              </button>
            </div>

            {/* Grant Promotional Package */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Gift className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Subscription & Promotional Access
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Current expiry:{' '}
                    {isFutureIso(selected.package_expires_at)
                      ? formatDateTime(selected.package_expires_at)
                      : 'Free / Expired'}
                    {Array.isArray(selected.pending_packages) &&
                    selected.pending_packages.length > 0
                      ? ` · ${selected.pending_packages.length} queued`
                      : ''}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {PROMO_PRESETS.map((p) => {
                  const active = !grantExactDate && grantMinutes === p.minutes;
                  return (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => {
                        setGrantExactDate('');
                        setGrantMinutes(p.minutes);
                      }}
                      className={`min-h-[42px] px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                        active
                          ? 'border-emerald-600 bg-emerald-600/10 text-emerald-700 dark:text-emerald-300'
                          : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>

              <div>
                <label
                  htmlFor="grant-exact-expiry"
                  className="block text-xs text-slate-500 dark:text-slate-400 mb-1"
                >
                  Or set exact expiration date & time
                </label>
                <input
                  id="grant-exact-expiry"
                  type="datetime-local"
                  value={grantExactDate}
                  onChange={(e) => setGrantExactDate(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-base sm:text-sm"
                />
              </div>

              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleGrantPackage}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold"
              >
                <Gift className="w-4 h-4" />
                <span>
                  {busyAction === 'grant' ? 'Updating...' : 'Grant / Extend Package'}
                </span>
              </button>
            </div>

            {/* Reset Student Password */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Reset Student Password
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Saves a salted hash on the server and signs out active sessions.
                  </div>
                </div>
              </div>

              {tempPasswordOnce && (
                <div className="rounded-lg bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-900 px-3 py-2.5 flex items-center justify-between gap-2">
                  <div className="text-xs text-sky-900 dark:text-sky-200">
                    Temporary password (shown once):{' '}
                    <span className="font-mono font-bold select-all">{tempPasswordOnce}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigator.clipboard?.writeText(tempPasswordOnce).catch(() => {})}
                    className="inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded border border-sky-300 dark:border-sky-800 bg-white dark:bg-slate-900 text-[11px] font-semibold text-sky-800 dark:text-sky-200 shrink-0"
                  >
                    <Copy className="w-3 h-3" />
                    Copy
                  </button>
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <input
                    type={showNewPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="New password (min 6 chars)"
                    className="w-full min-h-[42px] pl-3 pr-10 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-base sm:text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((p) => !p)}
                    aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-400"
                  >
                    {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleResetPassword(false)}
                  className="min-h-[42px] px-4 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 disabled:opacity-60 whitespace-nowrap"
                >
                  {busyAction === 'set-pwd' ? 'Saving...' : 'Set Password'}
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleResetPassword(true)}
                  className="min-h-[42px] px-4 rounded-lg border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 text-sky-800 dark:text-sky-300 text-xs font-semibold hover:bg-sky-100 dark:hover:bg-sky-950 disabled:opacity-60 whitespace-nowrap"
                >
                  {busyAction === 'gen-pwd' ? 'Generating...' : 'Generate Temp'}
                </button>
              </div>
            </div>

            {/* Student Past Payment History */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Receipt className="w-4 h-4 text-slate-500 shrink-0" />
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Past Payment History ({paymentHistory.length})
                  </div>
                </div>
              </div>

              {historyLoading ? (
                <div className="text-xs text-slate-500">Loading payment records...</div>
              ) : paymentHistory.length === 0 ? (
                <div className="text-xs text-slate-500">
                  No payment submissions found for this student phone number.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                  {paymentHistory.slice(0, 10).map((pay) => (
                    <div
                      key={pay.id}
                      className="px-3 py-2.5 flex items-center justify-between gap-3 text-xs bg-white dark:bg-slate-950"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {pay.payment_method || 'Transfer'} ·{' '}
                          <span className="font-mono">{pay.transaction_ref || '—'}</span>
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {formatDateTime(pay.created_at)}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                          {formatEtb(pay.amount)}
                        </div>
                        <div
                          className={`text-[11px] font-semibold capitalize ${
                            pay.status === 'approved'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : pay.status === 'rejected'
                                ? 'text-red-700 dark:text-red-400'
                                : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {pay.status}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Account Ban / Unban */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Account Access Control
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {selected.is_active
                    ? 'Account is active and permitted to access mobile apps.'
                    : 'Account is currently suspended from signing in.'}
                </div>
              </div>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleToggleStatus}
                className={`min-h-[44px] px-4 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  selected.is_active
                    ? 'border border-red-300 dark:border-red-900 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40'
                    : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                }`}
              >
                {busyAction === 'status'
                  ? 'Saving...'
                  : selected.is_active
                    ? 'Suspend Student'
                    : 'Reactivate Student'}
              </button>
            </div>
          </div>
        )}
      </BottomSheetModal>

      {/* Register Student Modal */}
      <BottomSheetModal
        open={registerOpen}
        onClose={closeRegisterModal}
        title="Register New Student"
        subtitle="Create a student account with Ethiopian phone verification & salted password hash"
      >
        {regCreatedPwd ? (
          <div className="space-y-4">
            <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 p-4 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-emerald-800 dark:text-emerald-200">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Student Registered!</span>
              </div>
              <div className="text-xs text-emerald-900 dark:text-emerald-200 space-y-1">
                <div>
                  <strong>Name:</strong> {regCreatedName}
                </div>
                <div className="font-mono">
                  <strong>Phone:</strong> {regCreatedPhone}
                </div>
              </div>
              <div className="pt-2 border-t border-emerald-200 dark:border-emerald-800">
                <div className="text-[11px] font-medium text-emerald-800 dark:text-emerald-300 mb-1">
                  One-time temporary password (share privately with the student):
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-800 font-mono text-sm font-bold text-slate-900 dark:text-slate-100 select-all">
                    {regCreatedPwd}
                  </code>
                  <button
                    type="button"
                    onClick={() => navigator.clipboard?.writeText(regCreatedPwd)}
                    className="inline-flex items-center gap-1 min-h-[40px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shrink-0"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy</span>
                  </button>
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={closeRegisterModal}
              className="w-full min-h-[44px] rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-semibold"
            >
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={handleRegisterSubmit} className="space-y-4">
            {regError && (
              <div
                role="alert"
                className="rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 px-3.5 py-2.5 text-xs sm:text-sm text-red-700 dark:text-red-300"
              >
                {regError}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Full Name
              </label>
              <input
                type="text"
                required
                value={regName}
                onChange={(e) => setRegName(e.target.value)}
                placeholder="e.g. Abebe Kebede"
                className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-base sm:text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Phone Number (Ethiopia)
              </label>
              <input
                type="tel"
                required
                value={regPhone}
                onChange={(e) => setRegPhone(e.target.value)}
                placeholder="0912345678 or +251912345678"
                className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-base sm:text-sm font-mono"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Grade
                </label>
                <select
                  value={regGrade}
                  onChange={(e) => setRegGrade(Number(e.target.value))}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm"
                >
                  <option value={9}>Grade 9</option>
                  <option value={10}>Grade 10</option>
                  <option value={11}>Grade 11</option>
                  <option value={12}>Grade 12</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Stream
                </label>
                <select
                  value={regStream}
                  onChange={(e) =>
                    setRegStream(e.target.value as 'Natural' | 'Social' | 'General')
                  }
                  className="w-full min-h-[44px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm"
                >
                  <option value="Natural">Natural</option>
                  <option value="Social">Social</option>
                  <option value="General">General</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Password <span className="text-slate-400 font-normal">(leave blank to auto-generate)</span>
              </label>
              <div className="relative">
                <input
                  type={regShowPwd ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  placeholder="Min 6 characters or leave empty"
                  className="w-full min-h-[44px] pl-3.5 pr-10 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-base sm:text-sm"
                />
                <button
                  type="button"
                  onClick={() => setRegShowPwd((v) => !v)}
                  aria-label={regShowPwd ? 'Hide password' : 'Show password'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[34px] min-w-[34px] flex items-center justify-center text-slate-400 hover:text-slate-700"
                >
                  {regShowPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Starting Package (Optional)
              </label>
              <select
                value={regPkgMinutes}
                onChange={(e) => setRegPkgMinutes(Number(e.target.value))}
                className="w-full min-h-[44px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-sm"
              >
                <option value={0}>Free Tier (No active package)</option>
                {PROMO_PRESETS.map((p) => (
                  <option key={p.minutes} value={p.minutes}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={closeRegisterModal}
                className="min-h-[44px] px-4 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={regBusy}
                className="min-h-[44px] px-5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-semibold"
              >
                {regBusy ? 'Registering...' : 'Register Student'}
              </button>
            </div>
          </form>
        )}
      </BottomSheetModal>
    </div>
  );
};
