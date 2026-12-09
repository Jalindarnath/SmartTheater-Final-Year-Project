import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, CheckCircle2, XCircle, AlertTriangle, AlertCircle } from 'lucide-react';
import { adminApi } from '../services/api';
import { REFUND_STATUSES, formatINR, formatISTDateTime } from '../utils/formatters';
import Pagination from '../components/Pagination';

export default function RefundManagementPage() {
  const [statusFilter, setStatusFilter] = useState('Pending');
  const [page, setPage] = useState(1);
  const [refunds, setRefunds] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [notesById, setNotesById] = useState({});
  const [busyId, setBusyId] = useState(null);

  const loadRefunds = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await adminApi.getRefundRequests({
        status: statusFilter || undefined,
        page,
        page_size: 20,
      });
      setRefunds(Array.isArray(res.items) ? res.items : []);
      setTotal(res.total || 0);
    } catch (err) {
      setErrorMsg(err.message || 'Unable to load refund requests.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, page]);

  useEffect(() => {
    loadRefunds();
  }, [loadRefunds]);

  const sortedRefunds = useMemo(() => {
    return [...refunds].sort((a, b) => Number(Boolean(b.flagged_for_review)) - Number(Boolean(a.flagged_for_review)));
  }, [refunds]);

  const handleDecision = async (refundId, action) => {
    setBusyId(refundId);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const updated = await adminApi.decideRefund(refundId, action, (notesById[refundId] || '').trim());
      setStatusMsg(
        action === 'approve'
          ? `Approved refund ${updated.booking_reference || updated.id.slice(0, 8)} (${formatINR(updated.amount)}).`
          : `Rejected refund ${updated.booking_reference || updated.id.slice(0, 8)}.`,
      );
      await loadRefunds();
    } catch (err) {
      setErrorMsg(err.message || 'Refund decision failed.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px', marginBottom: '20px' }}>
        <div>
          <h1 style={{ fontSize: '1.85rem', fontWeight: 800, marginBottom: '4px' }}>Refund Management</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.88rem', margin: 0 }}>
            Review customer cancellation and late-payment flagged refund requests. Flagged items appear first.
          </p>
        </div>
        <button type="button" onClick={loadRefunds} className="btn-outline">
          <RefreshCw size={14} />
          <span>Refresh</span>
        </button>
      </div>

      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '16px' }}>
        {['', ...REFUND_STATUSES].map((st) => (
          <button
            key={st || 'ALL'}
            type="button"
            onClick={() => {
              setStatusFilter(st);
              setPage(1);
            }}
            className={statusFilter === st ? 'btn-navy' : 'btn-outline'}
            style={{ borderRadius: '999px', padding: '7px 14px', fontSize: '0.82rem' }}
          >
            {st || 'All Requests'}
          </button>
        ))}
      </div>

      {statusMsg && (
        <div role="status" style={{ padding: '11px 14px', marginBottom: '14px', borderRadius: 'var(--radius-md)', background: 'var(--success-soft)', border: '1px solid var(--success-border)', color: 'var(--success-text)', fontSize: '0.86rem' }}>
          <CheckCircle2 size={15} style={{ verticalAlign: 'middle', marginRight: '6px' }} />
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div role="alert" style={{ padding: '11px 14px', marginBottom: '14px', borderRadius: 'var(--radius-md)', background: 'var(--danger-soft)', border: '1px solid var(--danger-border)', color: 'var(--danger-text)', fontSize: '0.86rem' }}>
          <AlertCircle size={15} style={{ verticalAlign: 'middle', marginRight: '6px' }} />
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="card" style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>Loading refund queue…</div>
      ) : sortedRefunds.length === 0 ? (
        <div className="card" style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>No refund requests match this filter.</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {sortedRefunds.map((rr) => (
            <div key={rr.id} className="card" style={{ padding: '18px 22px', border: rr.flagged_for_review ? '1.5px solid var(--warning)' : '1px solid var(--border-subtle)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '16px', alignItems: 'flex-start' }}>
                <div style={{ flex: '1 1 360px' }}>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '6px' }}>
                    <span style={{ fontWeight: 800, fontSize: '1.15rem' }}>{formatINR(rr.amount, { alwaysShowPaise: true })}</span>
                    <span className={`badge-pill ${rr.status === 'Approved' ? 'badge-success' : rr.status === 'Rejected' ? 'badge-danger' : 'badge-warning'}`}>
                      {rr.status}
                    </span>
                    {rr.flagged_for_review && (
                      <span className="badge-pill badge-danger">
                        <AlertTriangle size={12} />
                        <span>Flagged for Review</span>
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: '0.84rem', marginBottom: '4px' }}>
                    <strong>Booking:</strong> {rr.booking_reference || rr.booking_id}
                    {rr.customer_name && ` · ${rr.customer_name}`}
                    {rr.customer_email && ` (${rr.customer_email})`}
                    {rr.payment_status && ` · Payment: ${rr.payment_status}`}
                  </div>
                  {rr.reason && <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginBottom: '4px' }}>{rr.reason}</div>}
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-dim)' }}>
                    Created {formatISTDateTime(rr.created_at)}
                    {rr.reviewed_at ? ` · Reviewed ${formatISTDateTime(rr.reviewed_at)}` : ''}
                    {rr.razorpay_refund_id ? ` · Refund ID: ${rr.razorpay_refund_id}` : ''}
                  </div>
                </div>

                {rr.status === 'Pending' && (
                  <div style={{ flex: '1 1 280px', maxWidth: '380px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <input
                      type="text"
                      placeholder="Review note (optional)"
                      value={notesById[rr.id] || ''}
                      onChange={(e) => setNotesById((prev) => ({ ...prev, [rr.id]: e.target.value }))}
                      className="input-field"
                    />
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <button type="button" disabled={busyId === rr.id} onClick={() => handleDecision(rr.id, 'approve')} className="btn-teal" style={{ flex: 1 }}>
                        <CheckCircle2 size={14} />
                        <span>Approve</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyId === rr.id}
                        onClick={() => handleDecision(rr.id, 'reject')}
                        className="btn-outline"
                        style={{ flex: 1, color: 'var(--danger-text)', borderColor: 'var(--danger-border)' }}
                      >
                        <XCircle size={14} />
                        <span>Reject</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))}
          <Pagination page={page} pageSize={20} total={total} onPageChange={setPage} />
        </div>
      )}
    </div>
  );
}

