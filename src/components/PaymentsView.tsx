import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CopyCheck,
  Download,
  ImageOff,
  RefreshCw,
  RotateCw,
  Search,
  Send,
  ShieldAlert,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {apiRequest, fetchProtectedReceiptBlobUrl} from '../lib/api';
import {downloadCsv} from '../lib/csv';
import {
  formatDateTime,
  formatEtb,
  formatRelativeTime,
  isOverdue12h,
} from '../lib/format';
import type {
  AdminSessionUser,
  AdminTab,
  PaymentDuplicateInfo,
  PaymentSubmission,
} from '../types/admin';
import {BottomSheetModal} from './BottomSheetModal';
import {DatabaseSetupNotice} from './DatabaseSetupNotice';

interface PaymentsViewProps {
  initialStatus?: string;
  currentUser?: AdminSessionUser | null;
  onNavigate: (tab: AdminTab) => void;
}

interface PaymentsResponse {
  configured: boolean;
  missing?: string[];
  items: PaymentSubmission[];
}

const DURATION_PRESETS = [
  {label: '2 Hours', minutes: 120},
  {label: '7 Days', minutes: 7 * 24 * 60},
  {label: '30 Days', minutes: 30 * 24 * 60},
  {label: '1 Year', minutes: 365 * 24 * 60},
];

const REJECTION_REASONS = [
  'Blurry or unreadable receipt screenshot',
  'Duplicate receipt or transaction reference',
  'Amount does not match selected package',
  'Invalid or incomplete transaction ID',
  'Wrong destination account number',
];

export const PaymentsView: React.FC<PaymentsViewProps> = ({
  initialStatus = 'pending',
  currentUser,
  onNavigate,
}) => {
  const isSuperAdmin = currentUser?.role === 'super_admin';
  const [statusFilter, setStatusFilter] = useState(initialStatus);
  const [searchQuery, setSearchQuery] = useState('');
  const [items, setItems] = useState<PaymentSubmission[]>([]);
  const [configured, setConfigured] = useState(true);
  const [missing, setMissing] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Selected submission modal state
  const [selected, setSelected] = useState<PaymentSubmission | null>(null);
  const [receiptUrl, setReceiptUrl] = useState<string | null>(null);
  const [receiptLoading, setReceiptLoading] = useState(false);
  const [receiptError, setReceiptError] = useState<string | null>(null);

  // Matched duplicate receipt image for side-by-side comparison
  const [dupReceiptUrl, setDupReceiptUrl] = useState<string | null>(null);
  const [dupReceiptLoading, setDupReceiptLoading] = useState(false);

  // Zoom / Pan / Rotate state
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [pan, setPan] = useState({x: 0, y: 0});
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({active: false, startX: 0, startY: 0, origX: 0, origY: 0});

  // Approval / Rejection form state
  const [durationMinutes, setDurationMinutes] = useState<number>(30 * 24 * 60);
  const [customMinutes, setCustomMinutes] = useState('');
  const [verifiedAmountInput, setVerifiedAmountInput] = useState('');
  const [amountConfirmed, setAmountConfirmed] = useState(false);
  const [overrideChecked, setOverrideChecked] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [rejectMode, setRejectMode] = useState(false);
  const [rejectReason, setRejectReason] = useState(REJECTION_REASONS[0]);
  const [customRejectReason, setCustomRejectReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [forwardingGroup, setForwardingGroup] = useState(false);
  const [forwardNotice, setForwardNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadPayments = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({status: statusFilter});
      if (searchQuery.trim()) qs.set('q', searchQuery.trim());
      const res = await apiRequest<PaymentsResponse>(
        `/api/payments?${qs.toString()}`
      );
      setConfigured(res.configured);
      setMissing(res.missing || []);
      setItems(res.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load payments.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, searchQuery]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadPayments();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadPayments]);

  // Load receipt image securely whenever a submission is opened
  useEffect(() => {
    if (!selected) return;
    let revoked = false;
    let activeObjectUrl: string | null = null;
    const controller = new AbortController();

    setZoom(1);
    setRotation(0);
    setPan({x: 0, y: 0});
    setRejectMode(false);
    setVerifiedAmountInput('');
    setAmountConfirmed(false);
    setOverrideChecked(false);
    setOverrideReason('');
    setForwardNotice(null);
    setActionError(null);
    setDurationMinutes(selected.duration_minutes || 30 * 24 * 60);
    setCustomMinutes('');

    if (!selected.telegram_file_id && !selected.receipt_image_url) {
      setReceiptUrl(null);
      setReceiptLoading(false);
      setReceiptError('No receipt screenshot attached to this submission.');
    } else {
      setReceiptLoading(true);
      setReceiptError(null);
      setReceiptUrl(null);

      fetchProtectedReceiptBlobUrl(
        {
          telegramFileId: selected.telegram_file_id,
          legacyUrl: selected.receipt_image_url,
        },
        controller.signal
      )
        .then((objUrl) => {
          if (revoked) {
            URL.revokeObjectURL(objUrl);
            return;
          }
          activeObjectUrl = objUrl;
          setReceiptUrl(objUrl);
          setReceiptLoading(false);
        })
        .catch((err) => {
          if (controller.signal.aborted) return;
          setReceiptError(
            err instanceof Error ? err.message : 'Unable to load receipt image.'
          );
          setReceiptLoading(false);
        });
    }

    // Also stream matched duplicate receipt image for side-by-side comparison
    let dupObjectUrl: string | null = null;
    const dupMatch = selected.duplicate_info?.matchedPayment;
    if (dupMatch && (dupMatch.telegram_file_id || dupMatch.receipt_image_url)) {
      setDupReceiptLoading(true);
      setDupReceiptUrl(null);
      fetchProtectedReceiptBlobUrl(
        {
          telegramFileId: dupMatch.telegram_file_id,
          legacyUrl: dupMatch.receipt_image_url,
        },
        controller.signal
      )
        .then((objUrl) => {
          if (revoked) {
            URL.revokeObjectURL(objUrl);
            return;
          }
          dupObjectUrl = objUrl;
          setDupReceiptUrl(objUrl);
          setDupReceiptLoading(false);
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setDupReceiptLoading(false);
          }
        });
    } else {
      setDupReceiptUrl(null);
      setDupReceiptLoading(false);
    }

    return () => {
      revoked = true;
      controller.abort();
      if (activeObjectUrl) URL.revokeObjectURL(activeObjectUrl);
      if (dupObjectUrl) URL.revokeObjectURL(dupObjectUrl);
    };
  }, [selected]);

  const handlePointerDown = (e: React.PointerEvent) => {
    if (zoom <= 1) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragRef.current.active) return;
    setPan({
      x: dragRef.current.origX + (e.clientX - dragRef.current.startX),
      y: dragRef.current.origY + (e.clientY - dragRef.current.startY),
    });
  };

  const handlePointerUp = () => {
    dragRef.current.active = false;
  };

  const parsedVerifiedAmount = (() => {
    const cleaned = verifiedAmountInput
      .replace(/,/g, '')
      .replace(/\b(etb|birr|br)\b/gi, '')
      .trim();
    if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
    const val = Number(cleaned);
    if (!Number.isFinite(val) || val <= 0 || val > 500000) return null;
    return Math.round(val * 100) / 100;
  })();

  const handleForwardToGroup = async () => {
    if (!selected) return;
    setForwardingGroup(true);
    setForwardNotice(null);
    setActionError(null);
    try {
      const res = await apiRequest<{ok: boolean; group: string}>(
        `/api/payments/${encodeURIComponent(selected.id)}/forward-group`,
        {method: 'POST', body: JSON.stringify({})}
      );
      setForwardNotice(`Forwarded photo + amount to the ${res.group.toUpperCase()} Telegram group.`);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Failed to forward payment to Telegram group.'
      );
    } finally {
      setForwardingGroup(false);
    }
  };

  const handleApprove = async () => {
    if (!selected) return;
    if (!parsedVerifiedAmount) {
      setActionError(
        'Please enter the exact received Birr (ETB) amount (> 0) before approving.'
      );
      return;
    }
    if (!amountConfirmed) {
      setActionError(
        `Please confirm the received amount (${formatEtb(parsedVerifiedAmount)}) before approving.`
      );
      return;
    }
    const isApprovedDup = Boolean(selected.duplicate_info?.isApprovedMatch);
    if (isApprovedDup && !isSuperAdmin) {
      setActionError(
        'This receipt matches a previously approved payment. Only a Super Admin can override.'
      );
      return;
    }
    if (isApprovedDup && isSuperAdmin && (!overrideChecked || overrideReason.trim().length < 5)) {
      setActionError(
        'Check the Super Admin override box and enter a reason (min 5 characters).'
      );
      return;
    }
    const finalMinutes = customMinutes.trim()
      ? Number(customMinutes.trim())
      : durationMinutes;
    if (!Number.isFinite(finalMinutes) || finalMinutes < 1) {
      setActionError('Enter a valid package duration in minutes.');
      return;
    }

    setSubmitting(true);
    setActionError(null);
    try {
      await apiRequest(`/api/payments/${encodeURIComponent(selected.id)}/approve`, {
        method: 'POST',
        body: JSON.stringify({
          durationMinutes: Math.round(finalMinutes),
          birrAmount: parsedVerifiedAmount,
          allowDuplicateOverride: isApprovedDup && isSuperAdmin && overrideChecked,
          overrideReason: isApprovedDup && isSuperAdmin ? overrideReason.trim() : undefined,
        }),
      });
      setSelected(null);
      await loadPayments();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to approve payment.';
      setActionError(msg);
      if (msg.toLowerCase().includes('already')) {
        loadPayments().catch(() => {});
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleReject = async () => {
    if (!selected) return;
    const finalReason =
      rejectReason === 'CUSTOM' ? customRejectReason.trim() : rejectReason;
    if (!finalReason) {
      setActionError('Specify a rejection reason.');
      return;
    }

    setSubmitting(true);
    setActionError(null);
    try {
      await apiRequest(`/api/payments/${encodeURIComponent(selected.id)}/reject`, {
        method: 'POST',
        body: JSON.stringify({reason: finalReason}),
      });
      setSelected(null);
      await loadPayments();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to reject payment.';
      setActionError(msg);
      if (msg.toLowerCase().includes('already')) {
        loadPayments().catch(() => {});
      }
    } finally {
      setSubmitting(false);
    }
  };

  const formatDupLabel = (dup: PaymentDuplicateInfo) => {
    if (dup.matchType === 'tx_ref') return 'Same TX Ref';
    if (dup.matchType === 'sha256') return 'Exact Image (100%)';
    return `Similar Image (${dup.similarityPct}%)`;
  };

  const renderDuplicateBadge = (dup: PaymentDuplicateInfo | null | undefined) => {
    if (!dup) return null;
    const approvedHit = dup.isApprovedMatch;
    return (
      <span
        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold whitespace-nowrap ${
          approvedHit
            ? 'bg-red-100 text-red-800 dark:bg-red-950/70 dark:text-red-300 border border-red-200 dark:border-red-900'
            : 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-200 dark:border-amber-900'
        }`}
      >
        <ShieldAlert className="w-3 h-3 shrink-0" />
        <span>{approvedHit ? 'DUP' : 'CHECK'}: {formatDupLabel(dup)}</span>
      </span>
    );
  };

  const renderStatusLabel = (item: PaymentSubmission) => {
    const st = String(item.status || '').toLowerCase();
    if (st === 'approved') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>Approved</span>
        </span>
      );
    }
    if (st === 'rejected') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 dark:text-red-400">
          <XCircle className="w-3.5 h-3.5 shrink-0" />
          <span>Rejected</span>
        </span>
      );
    }
    const overdue = isOverdue12h(item.created_at);
    return (
      <span
        className={`inline-flex items-center gap-1.5 text-xs font-medium ${
          overdue
            ? 'text-red-700 dark:text-red-400'
            : 'text-amber-700 dark:text-amber-400'
        }`}
      >
        {overdue ? (
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <Clock className="w-3.5 h-3.5 shrink-0" />
        )}
        <span>{overdue ? 'Pending (>12h)' : 'Pending'}</span>
      </span>
    );
  };

  if (!configured) {
    return (
      <DatabaseSetupNotice
        missing={missing}
        onRetry={loadPayments}
        onNavigate={onNavigate}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
            Payment & Receipt Verification
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Inspect Telegram & legacy receipts, grant package durations, or reject duplicates
          </p>
        </div>
        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            disabled={items.length === 0}
            onClick={() =>
              downloadCsv(
                `ethio-payments-${statusFilter}.csv`,
                [
                  'ID',
                  'Student',
                  'Phone',
                  'Method',
                  'Reference',
                  'Package',
                  'Amount ETB',
                  'Status',
                  'Submitted At',
                ],
                items.map((p) => [
                  p.id,
                  p.student_name,
                  p.student_phone,
                  p.payment_method || '',
                  p.transaction_ref || '',
                  p.package_name || '',
                  p.amount,
                  p.status,
                  p.created_at,
                ])
              )
            }
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
          >
            <Download className="w-4 h-4" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={loadPayments}
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 overflow-x-auto no-scrollbar">
          {(['pending', 'approved', 'rejected', 'all'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`min-h-[38px] px-3.5 py-1.5 rounded-md text-xs font-semibold capitalize transition-colors whitespace-nowrap shrink-0 ${
                statusFilter === tab
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search phone, name, or ref..."
            className="w-full min-h-[44px] pl-10 pr-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-base sm:text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 p-4 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* List / Table */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        {loading && items.length === 0 ? (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-16 px-4 py-3 animate-pulse bg-slate-50/40 dark:bg-slate-800/20" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            No {statusFilter === 'all' ? '' : statusFilter} payment submissions match your filter.
          </div>
        ) : (
          <>
            {/* Mobile Touch Rows */}
            <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800">
              {items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelected(item)}
                  className="w-full text-left px-4 py-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/40 active:bg-slate-100 dark:active:bg-slate-800 transition-colors flex items-center justify-between gap-3 min-h-[68px]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {item.student_name || 'Student'}
                      </span>
                      <span className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums shrink-0">
                        {formatEtb(item.amount)}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono tabular-nums">
                        {item.student_phone}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{item.payment_method || 'Transfer'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatRelativeTime(item.created_at)}</span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {renderStatusLabel(item)}
                        {renderDuplicateBadge(item.duplicate_info)}
                      </div>
                      <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                        Inspect &rarr;
                      </span>
                    </div>
                  </div>
                </button>
              ))}
            </div>

            {/* Desktop High-Density Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/80 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-4">Student</th>
                    <th className="py-2.5 px-4">Method & Ref</th>
                    <th className="py-2.5 px-4">Package</th>
                    <th className="py-2.5 px-4 text-right">Amount</th>
                    <th className="py-2.5 px-4">Submitted</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {items.map((item) => (
                    <tr
                      key={item.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {item.student_name || 'Student'}
                        </div>
                        <div className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          {item.student_phone}
                          {item.grade ? ` · Grade ${item.grade}` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="text-slate-800 dark:text-slate-200">
                          {item.payment_method || 'Bank Transfer'}
                        </div>
                        <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                          {item.transaction_ref ||
                            (item.telegram_file_id ? 'Telegram Receipt' : '—')}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">
                        {item.package_name || 'Standard Access'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                        {formatEtb(item.amount)}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                        {formatRelativeTime(item.created_at)}
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="flex flex-col items-start gap-1">
                          {renderStatusLabel(item)}
                          {renderDuplicateBadge(item.duplicate_info)}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => setSelected(item)}
                          className="inline-flex items-center justify-center min-h-[36px] px-3 py-1 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium hover:opacity-90 transition-opacity whitespace-nowrap"
                        >
                          Review
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Receipt Review Modal / Bottom Sheet */}
      <BottomSheetModal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected ? `${selected.student_name} · ${formatEtb(selected.amount)}` : 'Review Payment'}
        subtitle={
          selected
            ? `${selected.student_phone} · ${selected.payment_method || 'Transfer'} · ${formatDateTime(selected.created_at)}`
            : undefined
        }
        maxWidthClass="md:max-w-3xl"
        footer={
          selected &&
          String(selected.status).toLowerCase() === 'pending' && (
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
              {!rejectMode ? (
                <>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => setRejectMode(true)}
                    className="min-h-[44px] px-4 py-2 rounded-lg border border-red-300 dark:border-red-900 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 text-sm font-medium transition-colors"
                  >
                    Reject Submission
                  </button>
                  <button
                    type="button"
                    disabled={
                      submitting ||
                      !parsedVerifiedAmount ||
                      !amountConfirmed ||
                      (Boolean(selected.duplicate_info?.isApprovedMatch) &&
                        (!isSuperAdmin ||
                          !overrideChecked ||
                          overrideReason.trim().length < 5))
                    }
                    onClick={handleApprove}
                    className="min-h-[46px] px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-semibold transition-colors"
                  >
                    {submitting
                      ? 'Approving...'
                      : selected.duplicate_info?.isApprovedMatch
                        ? isSuperAdmin
                          ? `Override & Approve${parsedVerifiedAmount ? ` (${formatEtb(parsedVerifiedAmount)})` : ''}`
                          : 'Blocked (Duplicate)'
                        : parsedVerifiedAmount
                          ? `Confirm & Approve (${formatEtb(parsedVerifiedAmount)})`
                          : 'Enter Amount to Approve'}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => setRejectMode(false)}
                    className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm font-medium"
                  >
                    Back to Approve
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleReject}
                    className="min-h-[46px] px-5 py-2 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors"
                  >
                    {submitting ? 'Rejecting...' : 'Confirm Rejection'}
                  </button>
                </>
              )}
            </div>
          )
        }
      >
        {selected && (
          <div className="space-y-4">
            {/* Metadata Summary */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <div className="text-slate-500 dark:text-slate-400">Reference</div>
                <div className="mt-0.5 font-mono font-medium text-slate-900 dark:text-slate-100 break-all">
                  {selected.transaction_ref || '—'}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Package</div>
                <div className="mt-0.5 font-medium text-slate-900 dark:text-slate-100">
                  {selected.package_name || 'Standard Plan'}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Grade / Stream</div>
                <div className="mt-0.5 font-medium text-slate-900 dark:text-slate-100">
                  {selected.grade ? `Grade ${selected.grade}` : '—'}
                  {selected.stream ? ` · ${selected.stream}` : ''}
                </div>
              </div>
              <div>
                <div className="text-slate-500 dark:text-slate-400">Source</div>
                <div className="mt-0.5 font-medium text-slate-900 dark:text-slate-100">
                  {selected.telegram_file_id ? 'Telegram Bot' : 'Legacy Storage'}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Forward this receipt photo &amp; amount directly to its matching Telegram group:
              </div>
              <button
                type="button"
                disabled={forwardingGroup}
                onClick={handleForwardToGroup}
                className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg border border-sky-200 dark:border-sky-900 bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100 dark:hover:bg-sky-900/50 text-xs font-semibold text-sky-800 dark:text-sky-300 disabled:opacity-60"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {forwardingGroup
                    ? 'Forwarding...'
                    : `Forward to ${String(selected.status || 'pending').toLowerCase() === 'approved' ? 'Approved' : String(selected.status || 'pending').toLowerCase() === 'rejected' ? 'Rejected' : 'Pending'} Group`}
                </span>
              </button>
            </div>
            {forwardNotice && (
              <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200">
                {forwardNotice}
              </div>
            )}

            {/* Duplicate Risk Alert + Side-by-Side Comparison (Layers 1 & 2) */}
            {selected.duplicate_info && (
              <div
                className={`rounded-xl border p-3.5 space-y-3 ${
                  selected.duplicate_info.isApprovedMatch
                    ? 'bg-red-50 dark:bg-red-950/35 border-red-200 dark:border-red-900'
                    : 'bg-amber-50 dark:bg-amber-950/35 border-amber-200 dark:border-amber-900'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <ShieldAlert
                    className={`w-5 h-5 shrink-0 mt-0.5 ${
                      selected.duplicate_info.isApprovedMatch
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}
                  />
                  <div className="text-xs leading-relaxed">
                    <div
                      className={`font-bold text-sm ${
                        selected.duplicate_info.isApprovedMatch
                          ? 'text-red-900 dark:text-red-200'
                          : 'text-amber-900 dark:text-amber-200'
                      }`}
                    >
                      {selected.duplicate_info.isApprovedMatch
                        ? 'Duplicate Receipt Detected — Already Approved!'
                        : 'Potential Duplicate — Matches Another Pending Submission'}
                    </div>
                    <div
                      className={
                        selected.duplicate_info.isApprovedMatch
                          ? 'text-red-800 dark:text-red-300 mt-0.5'
                          : 'text-amber-800 dark:text-amber-300 mt-0.5'
                      }
                    >
                      {selected.duplicate_info.matchType === 'tx_ref'
                        ? 'Layer 1 Match: Exact same normalized Transaction Reference.'
                        : selected.duplicate_info.matchType === 'sha256'
                          ? 'Layer 2 Match: Byte-for-byte identical receipt image (SHA-256).'
                          : `Layer 2 Visual Match: ${selected.duplicate_info.similarityPct}% visually similar receipt (perceptual dHash).`}
                    </div>
                  </div>
                </div>

                {/* Side-by-side comparison */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-2.5 space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Current Submission
                    </div>
                    <div className="h-32 rounded bg-slate-100 dark:bg-slate-950 flex items-center justify-center overflow-hidden">
                      {receiptUrl ? (
                        <img
                          src={receiptUrl}
                          alt="Current receipt"
                          className="max-h-full max-w-full object-contain"
                        />
                      ) : (
                        <span className="text-[11px] text-slate-400">Preview below</span>
                      )}
                    </div>
                    <div className="text-xs space-y-0.5">
                      <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {selected.student_name}
                      </div>
                      <div className="font-mono text-slate-500 tabular-nums">
                        {selected.student_phone} · {formatEtb(selected.amount)}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 truncate">
                        Ref: {selected.transaction_ref || '—'}
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900/70 p-2.5 space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-red-700 dark:text-red-400">
                      <span>Previous Match</span>
                      <span className="capitalize">
                        {selected.duplicate_info.matchedPayment.status}
                      </span>
                    </div>
                    <div className="h-32 rounded bg-slate-100 dark:bg-slate-950 flex items-center justify-center overflow-hidden">
                      {dupReceiptLoading ? (
                        <RefreshCw className="w-4 h-4 animate-spin text-slate-400" />
                      ) : dupReceiptUrl ? (
                        <img
                          src={dupReceiptUrl}
                          alt="Matched previous receipt"
                          className="max-h-full max-w-full object-contain"
                        />
                      ) : (
                        <span className="text-[11px] text-slate-400">No preview cached</span>
                      )}
                    </div>
                    <div className="text-xs space-y-0.5">
                      <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {selected.duplicate_info.matchedPayment.student_name}
                      </div>
                      <div className="font-mono text-slate-500 tabular-nums">
                        {selected.duplicate_info.matchedPayment.student_phone} ·{' '}
                        {formatEtb(selected.duplicate_info.matchedPayment.amount)}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 truncate">
                        Ref: {selected.duplicate_info.matchedPayment.transaction_ref || '—'}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {formatDateTime(
                          selected.duplicate_info.matchedPayment.reviewed_at ||
                            selected.duplicate_info.matchedPayment.created_at
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Interactive Zoom/Pan Receipt Viewer */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 overflow-hidden">
              <div className="flex items-center justify-between px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-400 tabular-nums">
                  Zoom: {Math.round(zoom * 100)}%
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(2))))}
                    aria-label="Zoom out"
                    className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                  >
                    <ZoomOut className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(2))))}
                    aria-label="Zoom in"
                    className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                  >
                    <ZoomIn className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setRotation((r) => (r + 90) % 360)}
                    aria-label="Rotate 90 degrees"
                    className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
                  >
                    <RotateCw className="w-4 h-4" />
                  </button>
                  {(zoom > 1 || rotation !== 0) && (
                    <button
                      type="button"
                      onClick={() => {
                        setZoom(1);
                        setRotation(0);
                        setPan({x: 0, y: 0});
                      }}
                      className="min-h-[38px] px-2.5 rounded-md text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>

              <div
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                className={`relative h-64 sm:h-80 flex items-center justify-center overflow-hidden select-none ${
                  zoom > 1 ? 'cursor-grab active:cursor-grabbing touch-none' : ''
                }`}
              >
                {receiptLoading ? (
                  <div className="flex flex-col items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <RefreshCw className="w-5 h-5 animate-spin" />
                    <span>Streaming receipt image...</span>
                  </div>
                ) : receiptError || !receiptUrl ? (
                  <div className="flex flex-col items-center gap-2 px-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    <ImageOff className="w-7 h-7 text-slate-400" />
                    <span>{receiptError || 'Receipt image unavailable.'}</span>
                  </div>
                ) : (
                  <img
                    src={receiptUrl}
                    alt={`Payment receipt from ${selected.student_name}`}
                    referrerPolicy="no-referrer"
                    draggable={false}
                    style={{
                      transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom}) rotate(${rotation}deg)`,
                      transition: dragRef.current.active
                        ? 'none'
                        : 'transform 150ms cubic-bezier(0.16, 1, 0.3, 1)',
                    }}
                    className="max-h-full max-w-full object-contain"
                  />
                )}
              </div>
            </div>

            {/* Duration Presets OR Rejection Reason */}
            {String(selected.status).toLowerCase() === 'pending' ? (
              !rejectMode ? (
                <div className="space-y-2.5">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Grant Subscription Duration
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {DURATION_PRESETS.map((preset) => {
                      const active =
                        !customMinutes.trim() && durationMinutes === preset.minutes;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => {
                            setCustomMinutes('');
                            setDurationMinutes(preset.minutes);
                          }}
                          className={`min-h-[44px] px-3 py-2 rounded-lg border text-xs font-semibold transition-colors ${
                            active
                              ? 'border-emerald-600 bg-emerald-600/10 text-emerald-700 dark:text-emerald-300'
                              : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                  <div>
                    <label
                      htmlFor="custom-duration-min"
                      className="block text-xs text-slate-500 dark:text-slate-400 mb-1"
                    >
                      Or custom duration (minutes)
                    </label>
                    <input
                      id="custom-duration-min"
                      type="number"
                      min={1}
                      inputMode="numeric"
                      value={customMinutes}
                      onChange={(e) => setCustomMinutes(e.target.value)}
                      placeholder="e.g. 1440 for 24 hours"
                      className="w-full min-h-[44px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-base sm:text-sm font-mono tabular-nums"
                    />
                  </div>

                  {/* Mandatory Verified Birr (ETB) Amount Entry + Confirmation */}
                  <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/25 p-3.5 space-y-3">
                    <div>
                      <label
                        htmlFor="verified-birr-amount"
                        className="block text-xs font-semibold text-emerald-950 dark:text-emerald-200 mb-1"
                      >
                        Verified Birr (ETB) Amount Required *
                      </label>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          id="verified-birr-amount"
                          type="number"
                          min={0.01}
                          step="any"
                          inputMode="decimal"
                          value={verifiedAmountInput}
                          onChange={(e) => {
                            setVerifiedAmountInput(e.target.value);
                            setAmountConfirmed(false);
                          }}
                          placeholder={
                            selected.amount > 0
                              ? `Enter exact amount (submitted: ${selected.amount})`
                              : 'Enter exact ETB amount received'
                          }
                          className="flex-1 min-h-[44px] px-3.5 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-950 text-base sm:text-sm font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                        />
                        {selected.amount > 0 && (
                          <button
                            type="button"
                            onClick={() => setVerifiedAmountInput(String(selected.amount))}
                            className="min-h-[44px] px-3 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 hover:bg-emerald-100/60 dark:hover:bg-emerald-900/40 text-xs font-semibold text-emerald-800 dark:text-emerald-200 whitespace-nowrap"
                          >
                            Use {formatEtb(selected.amount)}
                          </button>
                        )}
                      </div>
                      {parsedVerifiedAmount !== null &&
                        selected.amount > 0 &&
                        Math.abs(parsedVerifiedAmount - selected.amount) >= 0.01 && (
                          <p className="mt-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                            Amount will be updated from {formatEtb(selected.amount)} to{' '}
                            <strong>{formatEtb(parsedVerifiedAmount)}</strong> on approval.
                          </p>
                        )}
                    </div>

                    <label className="flex items-start gap-3 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={amountConfirmed}
                        disabled={!parsedVerifiedAmount}
                        onChange={(e) => setAmountConfirmed(e.target.checked)}
                        className="mt-0.5 accent-emerald-600 w-4 h-4 shrink-0 disabled:opacity-50"
                      />
                      <span className="text-xs leading-relaxed text-emerald-900 dark:text-emerald-200">
                        <span className="font-semibold inline-flex items-center gap-1">
                          <CopyCheck className="w-3.5 h-3.5" />
                          Confirm Amount:
                        </span>{' '}
                        {parsedVerifiedAmount ? (
                          <>
                            I verified that <strong>{formatEtb(parsedVerifiedAmount)}</strong> was
                            actually received in our bank/Telebirr account for{' '}
                            <strong>{selected.student_name}</strong>.
                          </>
                        ) : (
                          <>
                            Enter the exact Birr (ETB) amount from the receipt first to unlock
                            confirmation.
                          </>
                        )}
                      </span>
                    </label>
                  </div>

                  {/* Super Admin Override Section when colliding with an already approved receipt */}
                  {selected.duplicate_info?.isApprovedMatch && (
                    <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50/70 dark:bg-red-950/30 p-3 space-y-2.5">
                      {isSuperAdmin ? (
                        <>
                          <label className="flex items-start gap-2.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={overrideChecked}
                              onChange={(e) => setOverrideChecked(e.target.checked)}
                              className="mt-0.5 accent-red-600 w-4 h-4 shrink-0"
                            />
                            <span className="text-xs font-semibold text-red-900 dark:text-red-200">
                              Super Admin Override: Approve despite matching an already approved receipt
                            </span>
                          </label>
                          {overrideChecked && (
                            <input
                              type="text"
                              value={overrideReason}
                              onChange={(e) => setOverrideReason(e.target.value)}
                              placeholder="Required audit reason (e.g. bank verified separate transfer)..."
                              className="w-full min-h-[40px] px-3 rounded-lg border border-red-300 dark:border-red-800 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                            />
                          )}
                        </>
                      ) : (
                        <div className="text-xs text-red-800 dark:text-red-300">
                          Approval is blocked because this receipt matches a previously approved payment. Reject this submission or ask a <strong>Super Admin</strong> to review.
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Select Rejection Reason
                  </div>
                  <div className="space-y-1.5">
                    {REJECTION_REASONS.map((r) => (
                      <label
                        key={r}
                        className="flex items-center gap-3 min-h-[42px] px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40"
                      >
                        <input
                          type="radio"
                          name="reject-reason"
                          checked={rejectReason === r}
                          onChange={() => setRejectReason(r)}
                          className="accent-red-600 w-4 h-4"
                        />
                        <span className="text-sm text-slate-800 dark:text-slate-200">
                          {r}
                        </span>
                      </label>
                    ))}
                    <label className="flex items-center gap-3 min-h-[42px] px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <input
                        type="radio"
                        name="reject-reason"
                        checked={rejectReason === 'CUSTOM'}
                        onChange={() => setRejectReason('CUSTOM')}
                        className="accent-red-600 w-4 h-4"
                      />
                      <span className="text-sm text-slate-800 dark:text-slate-200">
                        Custom reason
                      </span>
                    </label>
                  </div>
                  {rejectReason === 'CUSTOM' && (
                    <textarea
                      rows={2}
                      value={customRejectReason}
                      onChange={(e) => setCustomRejectReason(e.target.value)}
                      placeholder="Explain why this receipt was rejected..."
                      className="w-full p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-base sm:text-sm"
                    />
                  )}
                </div>
              )
            ) : (
              <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 p-3.5 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Status</span>
                  {renderStatusLabel(selected)}
                </div>
                {selected.rejection_reason && (
                  <p className="mt-2 text-xs text-red-700 dark:text-red-400">
                    Reason: {selected.rejection_reason}
                  </p>
                )}
              </div>
            )}

            {actionError && (
              <div
                role="alert"
                className="rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 px-3.5 py-2.5 text-sm text-red-700 dark:text-red-300"
              >
                {actionError}
              </div>
            )}
          </div>
        )}
      </BottomSheetModal>
    </div>
  );
};
