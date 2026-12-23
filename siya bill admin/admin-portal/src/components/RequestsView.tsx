import { useMemo, useState } from 'react';
import {
  Inbox, CreditCard, ShieldAlert, CheckCircle2, XCircle, Search,
  RefreshCw, Copy, Clock, Trash2, RotateCcw, X, AlertTriangle
} from 'lucide-react';
import { PaymentRequest, AccountRequest, SubscriptionPlan } from './types';

interface RequestsViewProps {
  paymentRequests: PaymentRequest[];
  accountRequests: AccountRequest[];
  dbPlans: SubscriptionPlan[];
  requestsLoading: boolean;
  requestsErrorMsg: string;
  processingRequestId: string | null;
  onRefresh: () => void;
  resolvePaymentPlan: (req: PaymentRequest) => { planCode: 'M01' | 'M06' | 'Y01' | 'LIF'; durationDays: number; planLabel: string };
  handleProcessPaymentRequest: (req: PaymentRequest, action: 'approve' | 'reject', adminNotes: string) => Promise<boolean>;
  handleProcessAccountRequest: (req: AccountRequest, action: 'approve' | 'reject') => Promise<boolean>;
  copyKey: (text: string) => void;
}

const formatDateTime = (value: string | null | undefined) => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
};

const statusBadgeClasses = (status: string) => {
  if (status === 'pending') {
    return 'bg-amber-500/10 text-amber-400 border-amber-500/20';
  }
  if (status === 'approved' || status === 'executed') {
    return 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20';
  }
  if (status === 'rejected') {
    return 'bg-red-500/10 text-red-400 border-red-500/20';
  }
  return 'bg-slate-800 text-slate-400 border-slate-700';
};

export function RequestsView({
  paymentRequests,
  accountRequests,
  dbPlans: _dbPlans,
  requestsLoading,
  requestsErrorMsg,
  processingRequestId,
  onRefresh,
  resolvePaymentPlan,
  handleProcessPaymentRequest,
  handleProcessAccountRequest,
  copyKey
}: RequestsViewProps) {
  const [subTab, setSubTab] = useState<'payments' | 'accounts'>('payments');
  const [statusFilter, setStatusFilter] = useState<'pending' | 'all'>('pending');
  const [searchQuery, setSearchQuery] = useState('');

  // Payment confirmation modal state
  const [paymentModal, setPaymentModal] = useState<{ req: PaymentRequest; action: 'approve' | 'reject' } | null>(null);
  const [adminNotes, setAdminNotes] = useState('');

  // Account request confirmation modal state
  const [accountModal, setAccountModal] = useState<{ req: AccountRequest; action: 'approve' | 'reject' } | null>(null);
  const [confirmAcknowledged, setConfirmAcknowledged] = useState(false);

  const pendingPaymentsCount = useMemo(
    () => paymentRequests.filter(r => r.status === 'pending').length,
    [paymentRequests]
  );

  const pendingAccountsCount = useMemo(
    () => accountRequests.filter(r => r.status === 'pending').length,
    [accountRequests]
  );

  const filteredPayments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return paymentRequests.filter(req => {
      if (statusFilter === 'pending' && req.status !== 'pending') return false;
      if (!q) return true;
      return (
        (req.restaurant_name || '').toLowerCase().includes(q) ||
        req.restaurant_code.toLowerCase().includes(q) ||
        req.utr.toLowerCase().includes(q) ||
        req.plan_name.toLowerCase().includes(q)
      );
    });
  }, [paymentRequests, statusFilter, searchQuery]);

  const filteredAccounts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return accountRequests.filter(req => {
      if (statusFilter === 'pending' && req.status !== 'pending') return false;
      if (!q) return true;
      return (
        (req.restaurant_name || '').toLowerCase().includes(q) ||
        (req.email || '').toLowerCase().includes(q) ||
        req.request_type.toLowerCase().includes(q) ||
        (req.reason || '').toLowerCase().includes(q)
      );
    });
  }, [accountRequests, statusFilter, searchQuery]);

  const openPaymentModal = (req: PaymentRequest, action: 'approve' | 'reject') => {
    setAdminNotes(req.admin_notes || '');
    setPaymentModal({ req, action });
  };

  const openAccountModal = (req: AccountRequest, action: 'approve' | 'reject') => {
    setConfirmAcknowledged(false);
    setAccountModal({ req, action });
  };

  const submitPaymentAction = async () => {
    if (!paymentModal) return;
    const ok = await handleProcessPaymentRequest(paymentModal.req, paymentModal.action, adminNotes);
    if (ok) {
      setPaymentModal(null);
      setAdminNotes('');
    }
  };

  const submitAccountAction = async () => {
    if (!accountModal) return;
    if (accountModal.action === 'approve' && !confirmAcknowledged) return;
    const ok = await handleProcessAccountRequest(accountModal.req, accountModal.action);
    if (ok) {
      setAccountModal(null);
      setConfirmAcknowledged(false);
    }
  };

  const paymentModalPlan = paymentModal ? resolvePaymentPlan(paymentModal.req) : null;

  return (
    <div className="flex flex-col gap-6 animate-in fade-in duration-200 slide-in-from-bottom-3">

      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-slate-900/40 border border-slate-800/80 rounded-3xl p-5 flex items-center justify-between">
          <div>
            <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest">Pending UPI Approvals</span>
            <h3 className="text-3xl font-black mt-1 text-amber-400">{pendingPaymentsCount}</h3>
          </div>
          <div className="p-3.5 bg-amber-500/10 text-amber-400 rounded-2xl border border-amber-500/20">
            <CreditCard size={22} />
          </div>
        </div>

        <div className="bg-slate-900/40 border border-slate-800/80 rounded-3xl p-5 flex items-center justify-between">
          <div>
            <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest">Pending Reset / Delete</span>
            <h3 className="text-3xl font-black mt-1 text-red-400">{pendingAccountsCount}</h3>
          </div>
          <div className="p-3.5 bg-red-500/10 text-red-400 rounded-2xl border border-red-500/20">
            <ShieldAlert size={22} />
          </div>
        </div>

        <div className="bg-slate-900/40 border border-slate-800/80 rounded-3xl p-5 flex items-center justify-between">
          <div>
            <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest">Total Requests Logged</span>
            <h3 className="text-3xl font-black mt-1 text-indigo-400">{paymentRequests.length + accountRequests.length}</h3>
          </div>
          <div className="p-3.5 bg-indigo-500/10 text-indigo-400 rounded-2xl border border-indigo-500/20">
            <Inbox size={22} />
          </div>
        </div>
      </div>

      {/* Controls Bar */}
      <div className="bg-slate-900/30 border border-slate-800/70 rounded-3xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setSubTab('payments')}
            className={`px-4 py-2 rounded-xl text-[11px] font-black uppercase tracking-wider flex items-center gap-2 border transition-all ${
              subTab === 'payments'
                ? 'bg-indigo-500/15 border-indigo-500/40 text-indigo-300'
                : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            <CreditCard size={14} />
            Payment Requests (UPI)
            {pendingPaymentsCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 text-[9px] font-black">
                {pendingPaymentsCount}
              </span>
            )}
          </button>

          <button
            onClick={() => setSubTab('accounts')}
            className={`px-4 py-2 rounded-xl text-[11px] font-black uppercase tracking-wider flex items-center gap-2 border transition-all ${
              subTab === 'accounts'
                ? 'bg-red-500/15 border-red-500/40 text-red-300'
                : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            <ShieldAlert size={14} />
            Account Reset / Delete
            {pendingAccountsCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-red-500/20 text-red-300 text-[9px] font-black">
                {pendingAccountsCount}
              </span>
            )}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:w-64 sm:flex-none">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={subTab === 'payments' ? 'Search UTR, code, outlet...' : 'Search email, outlet, reason...'}
              className="w-full pl-9 pr-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs font-semibold text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="flex rounded-xl overflow-hidden border border-slate-800 bg-slate-950">
            <button
              onClick={() => setStatusFilter('pending')}
              className={`px-3 py-2 text-[10px] font-black uppercase tracking-wider transition-all ${
                statusFilter === 'pending' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Pending
            </button>
            <button
              onClick={() => setStatusFilter('all')}
              className={`px-3 py-2 text-[10px] font-black uppercase tracking-wider transition-all ${
                statusFilter === 'all' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              All
            </button>
          </div>

          <button
            onClick={onRefresh}
            disabled={requestsLoading}
            className="px-3 py-2 bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-xl text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all disabled:opacity-50"
          >
            <RefreshCw size={12} className={requestsLoading ? 'animate-spin' : ''} />
            Refresh
          </button>
        </div>
      </div>

      {/* Error State */}
      {requestsErrorMsg && (
        <div className="p-4 rounded-2xl bg-red-950/40 border border-red-900/50 text-red-300 text-xs font-bold flex items-center gap-2">
          <AlertTriangle size={16} className="shrink-0" />
          <span>{requestsErrorMsg}</span>
        </div>
      )}

      {/* PAYMENT REQUESTS TABLE */}
      {subTab === 'payments' && (
        <div className="bg-slate-900/30 border border-slate-800/70 rounded-3xl overflow-hidden">
          {filteredPayments.length === 0 ? (
            <div className="p-12 flex flex-col items-center justify-center text-center gap-2 text-slate-500">
              <CreditCard size={28} className="text-slate-700" />
              <p className="text-xs font-black uppercase tracking-wider text-slate-400">
                {requestsLoading ? 'Loading payment requests...' : statusFilter === 'pending' ? 'No pending UPI payment requests' : 'No payment requests found'}
              </p>
              <p className="text-[11px] font-semibold">
                {statusFilter === 'pending' ? 'All submitted UTR payments have been reviewed.' : 'Try changing the search filter.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800/80 text-[10px] font-black uppercase tracking-widest text-slate-500 bg-slate-950/40">
                    <th className="px-5 py-3.5">Outlet / Code</th>
                    <th className="px-5 py-3.5">Plan & Amount</th>
                    <th className="px-5 py-3.5">UPI UTR</th>
                    <th className="px-5 py-3.5">Status</th>
                    <th className="px-5 py-3.5">Requested</th>
                    <th className="px-5 py-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 text-xs">
                  {filteredPayments.map((req) => {
                    const resolved = resolvePaymentPlan(req);
                    const isProcessing = processingRequestId === req.id;
                    return (
                      <tr key={req.id} className="hover:bg-slate-900/40 transition-colors">
                        <td className="px-5 py-4 align-top">
                          <div className="font-black text-white">{req.restaurant_name || 'Unknown Outlet'}</div>
                          <div className="text-[11px] font-mono text-indigo-400 font-bold mt-0.5">{req.restaurant_code}</div>
                        </td>
                        <td className="px-5 py-4 align-top">
                          <div className="font-bold text-slate-200">{req.plan_name}</div>
                          <div className="text-[11px] font-black text-emerald-400 mt-0.5">
                            ₹{Number(req.amount).toLocaleString('en-IN')}
                            <span className="text-slate-500 font-semibold ml-1.5">
                              ({resolved.planCode} · {resolved.durationDays === 36500 ? 'Lifetime' : `${resolved.durationDays}d`})
                            </span>
                          </div>
                        </td>
                        <td className="px-5 py-4 align-top">
                          <div className="inline-flex items-center gap-1.5 bg-slate-950 border border-slate-800 px-2.5 py-1 rounded-lg font-mono text-[11px] font-bold text-slate-200">
                            <span>{req.utr}</span>
                            <button
                              onClick={() => copyKey(req.utr)}
                              title="Copy UTR"
                              className="text-slate-500 hover:text-indigo-400 transition-colors"
                            >
                              <Copy size={12} />
                            </button>
                          </div>
                          {req.license_key && (
                            <div className="text-[10px] font-mono text-slate-500 mt-1 max-w-[200px] truncate" title={req.license_key}>
                              {req.license_key}
                            </div>
                          )}
                          {req.admin_notes && (
                            <div className="text-[10px] text-slate-400 mt-1 max-w-[220px] truncate" title={req.admin_notes}>
                              Note: {req.admin_notes}
                            </div>
                          )}
                        </td>
                        <td className="px-5 py-4 align-top">
                          <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-[9px] font-black uppercase tracking-wider ${statusBadgeClasses(req.status)}`}>
                            {req.status}
                          </span>
                          {req.processed_at && (
                            <div className="text-[10px] text-slate-500 mt-1">{formatDateTime(req.processed_at)}</div>
                          )}
                        </td>
                        <td className="px-5 py-4 align-top text-[11px] text-slate-400 font-semibold whitespace-nowrap">
                          {formatDateTime(req.created_at)}
                        </td>
                        <td className="px-5 py-4 align-top text-right whitespace-nowrap">
                          {req.status === 'pending' ? (
                            <div className="inline-flex items-center gap-2">
                              <button
                                onClick={() => openPaymentModal(req, 'approve')}
                                disabled={isProcessing}
                                className="px-3 py-1.5 bg-emerald-600/90 hover:bg-emerald-500 text-white rounded-xl text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1 transition-all disabled:opacity-50"
                              >
                                <CheckCircle2 size={12} />
                                Approve
                              </button>
                              <button
                                onClick={() => openPaymentModal(req, 'reject')}
                                disabled={isProcessing}
                                className="px-3 py-1.5 bg-slate-800 hover:bg-red-950/60 hover:text-red-300 border border-slate-700 hover:border-red-800 text-slate-300 rounded-xl text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1 transition-all disabled:opacity-50"
                              >
                                <XCircle size={12} />
                                Reject
                              </button>
                            </div>
                          ) : (
                            <span className="text-[10px] font-black uppercase tracking-wider text-slate-600">Processed</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ACCOUNT RESET / DELETE REQUESTS TABLE */}
      {subTab === 'accounts' && (
        <div className="bg-slate-900/30 border border-slate-800/70 rounded-3xl overflow-hidden">
          {filteredAccounts.length === 0 ? (
            <div className="p-12 flex flex-col items-center justify-center text-center gap-2 text-slate-500">
              <ShieldAlert size={28} className="text-slate-700" />
              <p className="text-xs font-black uppercase tracking-wider text-slate-400">
                {requestsLoading ? 'Loading account requests...' : statusFilter === 'pending' ? 'No pending reset or delete requests' : 'No account requests found'}
              </p>
              <p className="text-[11px] font-semibold">
                Destructive account actions always require explicit Super Admin approval.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800/80 text-[10px] font-black uppercase tracking-widest text-slate-500 bg-slate-950/40">
                    <th className="px-5 py-3.5">Outlet / Email</th>
                    <th className="px-5 py-3.5">Type</th>
                    <th className="px-5 py-3.5">Reason</th>
                    <th className="px-5 py-3.5">Status</th>
                    <th className="px-5 py-3.5">Requested / Expires</th>
                    <th className="px-5 py-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 text-xs">
                  {filteredAccounts.map((req) => {
                    const isDelete = req.request_type === 'delete';
                    const isProcessing = processingRequestId === req.id;
                    return (
                      <tr key={req.id} className="hover:bg-slate-900/40 transition-colors">
                        <td className="px-5 py-4 align-top">
                          <div className="font-black text-white">{req.restaurant_name || 'Unknown Outlet'}</div>
                          <div className="text-[11px] text-slate-400 font-mono mt-0.5">{req.email || req.app_user_id}</div>
                        </td>
                        <td className="px-5 py-4 align-top">
                          <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[9px] font-black uppercase tracking-wider ${
                            isDelete
                              ? 'bg-red-500/15 text-red-300 border-red-500/30'
                              : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                          }`}>
                            {isDelete ? <Trash2 size={10} /> : <RotateCcw size={10} />}
                            {isDelete ? 'Permanent Delete' : 'Data Reset'}
                          </span>
                        </td>
                        <td className="px-5 py-4 align-top text-slate-300 max-w-xs">
                          <p className="text-[11px] font-medium leading-relaxed">{req.reason || 'No reason provided'}</p>
                        </td>
                        <td className="px-5 py-4 align-top">
                          <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-[9px] font-black uppercase tracking-wider ${statusBadgeClasses(req.status)}`}>
                            {req.status}
                          </span>
                          {req.processed_at && (
                            <div className="text-[10px] text-slate-500 mt-1">{formatDateTime(req.processed_at)}</div>
                          )}
                        </td>
                        <td className="px-5 py-4 align-top text-[11px] text-slate-400 font-semibold whitespace-nowrap">
                          <div>{formatDateTime(req.requested_at)}</div>
                          <div className="text-[10px] text-slate-500 flex items-center gap-1 mt-0.5">
                            <Clock size={10} />
                            Exp: {formatDateTime(req.expires_at)}
                          </div>
                        </td>
                        <td className="px-5 py-4 align-top text-right whitespace-nowrap">
                          {req.status === 'pending' ? (
                            <div className="inline-flex items-center gap-2">
                              <button
                                onClick={() => openAccountModal(req, 'approve')}
                                disabled={isProcessing}
                                className="px-3 py-1.5 bg-red-600/90 hover:bg-red-500 text-white rounded-xl text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1 transition-all disabled:opacity-50"
                              >
                                <AlertTriangle size={12} />
                                Execute
                              </button>
                              <button
                                onClick={() => openAccountModal(req, 'reject')}
                                disabled={isProcessing}
                                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 rounded-xl text-[10px] font-black uppercase tracking-wider inline-flex items-center gap-1 transition-all disabled:opacity-50"
                              >
                                <XCircle size={12} />
                                Reject
                              </button>
                            </div>
                          ) : (
                            <span className="text-[10px] font-black uppercase tracking-wider text-slate-600">Processed</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* PAYMENT APPROVE / REJECT MODAL */}
      {paymentModal && paymentModalPlan && (
        <div
          className="fixed inset-0 z-[1000] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-150"
          onClick={() => !processingRequestId && setPaymentModal(null)}
        >
          <div
            className="bg-slate-900 border border-slate-800 rounded-3xl p-6 max-w-md w-full shadow-2xl flex flex-col gap-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-sm font-black uppercase tracking-wider text-white flex items-center gap-2">
                {paymentModal.action === 'approve' ? (
                  <CheckCircle2 size={16} className="text-emerald-400" />
                ) : (
                  <XCircle size={16} className="text-red-400" />
                )}
                {paymentModal.action === 'approve' ? 'Approve UPI Payment & Issue Key' : 'Reject UPI Payment Request'}
              </h3>
              <button
                onClick={() => setPaymentModal(null)}
                disabled={!!processingRequestId}
                className="p-1 text-slate-500 hover:text-white"
              >
                <X size={16} />
              </button>
            </div>

            <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 flex flex-col gap-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500 font-bold">Outlet</span>
                <span className="text-white font-black">{paymentModal.req.restaurant_name || 'Unknown Outlet'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-bold">Restaurant Code</span>
                <span className="text-indigo-400 font-mono font-bold">{paymentModal.req.restaurant_code}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-bold">Plan</span>
                <span className="text-slate-200 font-bold">{paymentModal.req.plan_name} (₹{Number(paymentModal.req.amount).toLocaleString('en-IN')})</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-bold">UTR Number</span>
                <span className="text-amber-300 font-mono font-black">{paymentModal.req.utr}</span>
              </div>
              {paymentModal.action === 'approve' && (
                <div className="flex justify-between border-t border-slate-800 pt-2 mt-1">
                  <span className="text-slate-500 font-bold">Key to Sign & Activate</span>
                  <span className="text-emerald-400 font-black">
                    {paymentModalPlan.planCode} · {paymentModalPlan.durationDays === 36500 ? 'Lifetime' : `${paymentModalPlan.durationDays} days`}
                  </span>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest">
                Admin Notes {paymentModal.action === 'reject' ? '(shown to restaurant)' : '(optional)'}
              </label>
              <textarea
                rows={3}
                value={adminNotes}
                onChange={(e) => setAdminNotes(e.target.value)}
                placeholder={paymentModal.action === 'approve' ? 'e.g. Verified in bank statement.' : 'e.g. UTR not found in bank statement.'}
                className="w-full p-3 bg-slate-950 border border-slate-800 rounded-xl text-xs font-semibold text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500 resize-none"
              />
            </div>

            <div className="flex gap-3 pt-1">
              <button
                onClick={() => setPaymentModal(null)}
                disabled={!!processingRequestId}
                className="flex-1 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl font-black text-xs uppercase tracking-wider transition-all disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={submitPaymentAction}
                disabled={!!processingRequestId}
                className={`flex-1 py-2.5 rounded-xl font-black text-xs uppercase tracking-wider text-white transition-all disabled:opacity-50 inline-flex items-center justify-center gap-1.5 ${
                  paymentModal.action === 'approve'
                    ? 'bg-emerald-600 hover:bg-emerald-500'
                    : 'bg-red-600 hover:bg-red-500'
                }`}
              >
                {processingRequestId === paymentModal.req.id && <RefreshCw size={12} className="animate-spin" />}
                {paymentModal.action === 'approve' ? 'Sign & Approve' : 'Confirm Reject'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ACCOUNT RESET / DELETE MODAL */}
      {accountModal && (
        <div
          className="fixed inset-0 z-[1000] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-150"
          onClick={() => !processingRequestId && setAccountModal(null)}
        >
          <div
            className="bg-slate-900 border border-red-900/50 rounded-3xl p-6 max-w-md w-full shadow-2xl flex flex-col gap-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-sm font-black uppercase tracking-wider text-white flex items-center gap-2">
                <AlertTriangle size={16} className={accountModal.action === 'approve' ? 'text-red-400' : 'text-slate-400'} />
                {accountModal.action === 'approve'
                  ? accountModal.req.request_type === 'delete'
                    ? 'Execute Permanent Account Delete'
                    : 'Execute Full Account Data Reset'
                  : 'Reject Account Request'}
              </h3>
              <button
                onClick={() => setAccountModal(null)}
                disabled={!!processingRequestId}
                className="p-1 text-slate-500 hover:text-white"
              >
                <X size={16} />
              </button>
            </div>

            <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 flex flex-col gap-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500 font-bold">Outlet</span>
                <span className="text-white font-black">{accountModal.req.restaurant_name || 'Unknown Outlet'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-bold">Email</span>
                <span className="text-slate-200 font-mono font-bold">{accountModal.req.email || '—'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-bold">Action</span>
                <span className={accountModal.req.request_type === 'delete' ? 'text-red-400 font-black uppercase' : 'text-amber-400 font-black uppercase'}>
                  {accountModal.req.request_type}
                </span>
              </div>
            </div>

            {accountModal.action === 'approve' && (
              <>
                <div className="p-3.5 rounded-2xl bg-red-950/40 border border-red-900/60 text-red-200 text-[11px] font-semibold leading-relaxed">
                  {accountModal.req.request_type === 'delete'
                    ? 'WARNING: This permanently deletes the restaurant login account (auth.users) and tenant data. This action cannot be undone.'
                    : 'WARNING: This wipes all operational records (bills, menu, staff, stock, etc.) for this outlet. This action cannot be undone.'}
                </div>
                <label className="flex items-start gap-2.5 text-xs font-bold text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={confirmAcknowledged}
                    onChange={(e) => setConfirmAcknowledged(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded border-slate-700 bg-slate-950 text-red-600 focus:ring-red-500"
                  />
                  <span>
                    I verified this request with the restaurant owner and understand this is irreversible.
                  </span>
                </label>
              </>
            )}

            <div className="flex gap-3 pt-1">
              <button
                onClick={() => setAccountModal(null)}
                disabled={!!processingRequestId}
                className="flex-1 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl font-black text-xs uppercase tracking-wider transition-all disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={submitAccountAction}
                disabled={!!processingRequestId || (accountModal.action === 'approve' && !confirmAcknowledged)}
                className={`flex-1 py-2.5 rounded-xl font-black text-xs uppercase tracking-wider text-white transition-all disabled:opacity-40 inline-flex items-center justify-center gap-1.5 ${
                  accountModal.action === 'approve' ? 'bg-red-600 hover:bg-red-500' : 'bg-indigo-600 hover:bg-indigo-500'
                }`}
              >
                {processingRequestId === accountModal.req.id && <RefreshCw size={12} className="animate-spin" />}
                {accountModal.action === 'approve' ? 'Confirm Execute' : 'Confirm Reject'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
