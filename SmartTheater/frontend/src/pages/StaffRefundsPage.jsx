import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import { REFUND_STATUSES, formatINR, formatISTDateTime } from '../utils/formatters';
import {
  RefreshCw,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  AlertCircle,
  Headphones,
  Info,
} from 'lucide-react';

export default function StaffRefundsPage({ embedded = false } = {}) {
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
      const res = await api.getStaffRefundRequests({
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

  // Sort flagged_for_review items first
  const sortedRefunds = useMemo(() => {
    return [...refunds].sort((a, b) => Number(Boolean(b.flagged_for_review)) - Number(Boolean(a.flagged_for_review)));
  }, [refunds]);

  const handleDecision = async (refundId, action) => {
    setBusyId(refundId);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const note = (notesById[refundId] || '').trim();
      const updated = await api.decideRefundRequest(refundId, action, note);
      setStatusMsg(
        action === 'approve'
          ? `Refund ${updated.id.slice(0, 8)} approved (${formatINR(updated.amount)}).`
          : `Refund ${updated.id.slice(0, 8)} rejected.`
      );
      await loadRefunds();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to update refund request.');
    } finally {
      setBusyId(null);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / 20));

  return (
    <div className={embedded ? '' : 'container'} style={{ padding: embedded ? '0 0 40px' : '32px 24px 72px', maxWidth: embedded ? '100%' : '1120px' }}>
      {!embedded && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px', marginBottom: '24px' }}>
          <div>
            <span className="badge-pill badge-teal" style={{ marginBottom: '8px' }}>
              STAFF REFUND QUEUE
            </span>
            <h1 style={{ fontSize: '2.1rem', fontWeight: 800, marginBottom: '4px' }}>Refund Requests</h1>
            <p style={{ color: 'var(--text-muted)', fontSize: '0.92rem' }}>
              Review customer cancellations and flagged late-payment refunds. Flagged items appear first.
            </p>
          </div>

          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <Link to="/support/dashboard" className="btn-outline" style={{ padding: '8px 14px', fontSize: '0.86rem' }}>
              <Headphones size={15} />
              <span>Support Dashboard</span>
            </Link>
            <button type="button" onClick={loadRefunds} disabled={loading} className="btn-navy" style={{ padding: '8px 14px', fontSize: '0.86rem' }}>
              <RefreshCw size={15} />
              <span>Refresh</span>
            </button>
          </div>
        </div>
      )}

      {/* Status Filter Tabs */}
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        {['', ...REFUND_STATUSES].map((st) => {
          const active = statusFilter === st;
          return (
            <button
              key={st || 'ALL'}
              type="button"
              onClick={() => {
                setStatusFilter(st);
                setPage(1);
              }}
              style={{
                padding: '7px 16px',
                borderRadius: 'var(--radius-full)',
                fontSize: '0.84rem',
                fontWeight: active ? 700 : 500,
                background: active ? 'var(--btn-navy-bg)' : 'var(--bg-card)',
                color: active ? '#ffffff' : 'var(--text-muted)',
                border: active ? '1px solid transparent' : '1px solid var(--border-subtle)',
              }}
            >
              {st || 'All Requests'}
            </button>
          );
        })}
        </div>
        {embedded && (
          <button type="button" onClick={loadRefunds} disabled={loading} className="btn-outline" style={{ padding: '7px 12px', fontSize: '0.82rem' }}>
            <RefreshCw size={14} />
            <span>Refresh</span>
          </button>
        )}
      </div>

      {statusMsg && (
        <div role="status" style={{ padding: '12px 16px', marginBottom: '16px', borderRadius: 'var(--radius-md)', background: 'var(--success-soft)', border: '1px solid var(--success-border)', color: 'var(--success-text)' }}>
          <CheckCircle2 size={16} style={{ verticalAlign: 'middle', marginRight: '8px' }} />
          {statusMsg}
        </div>
      )}

      {errorMsg && (
        <div role="alert" style={{ padding: '12px 16px', marginBottom: '16px', borderRadius: 'var(--radius-md)', background: 'var(--danger-soft)', border: '1px solid var(--danger-border)', color: 'var(--danger-text)' }}>
          <AlertCircle size={16} style={{ verticalAlign: 'middle', marginRight: '8px' }} />
          {errorMsg}
        </div>
      )}

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          padding: '10px 14px',
          marginBottom: '18px',
          borderRadius: 'var(--radius-md)',
          background: 'var(--bg-secondary)',
          fontSize: '0.8rem',
          color: 'var(--text-muted)',
        }}
      >
        <Info size={15} style={{ flexShrink: 0 }} />
        <span>
          Refund requests include booking reference, customer contact, and Razorpay payment status. Flagged requests appear first.
        </span>
      </div>

      {loading ? (
        <div className="card" style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
          Loading refund requests…
        </div>
      ) : sortedRefunds.length === 0 ? (
        <div className="card" style={{ padding: '44px', textAlign: 'center', color: 'var(--text-muted)' }}>
          No refund requests match this filter.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {sortedRefunds.map((rr) => (
            <div
              key={rr.id}
              className="card"
              style={{
                padding: '20px 24px',
                border: rr.flagged_for_review ? '1.5px solid var(--warning)' : '1px solid var(--border-subtle)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px' }}>
                <div style={{ flex: '1 1 360px' }}>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '8px' }}>
                    <span style={{ fontWeight: 800, fontSize: '1.15rem' }}>
                      {formatINR(rr.amount, { alwaysShowPaise: true })}
                    </span>
                    <span
                      className={`badge-pill ${
                        rr.status === 'Approved'
                          ? 'badge-success'
                          : rr.status === 'Rejected'
                            ? 'badge-danger'
                            : 'badge-warning'
                      }`}
                    >
                      {rr.status}
                    </span>
                    {rr.flagged_for_review && (
                      <span className="badge-pill badge-danger">
                        <AlertTriangle size={12} />
                        <span>Flagged for Review</span>
                      </span>
                    )}
                  </div>

                  <div style={{ fontSize: '0.84rem', color: 'var(--text-main)', marginBottom: '4px' }}>
                    <strong>Booking:</strong>{' '}
                    <span style={{ fontWeight: 700, color: 'var(--teal-primary)' }}>
                      {rr.booking_reference || rr.booking_id}
                    </span>
                    {rr.customer_name && ` · Customer: ${rr.customer_name}`}
                    {rr.customer_email && ` (${rr.customer_email})`}
                    {rr.payment_status && ` · Payment: ${rr.payment_status}`}
                  </div>

                  {rr.reason && (
                    <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)', marginBottom: '4px' }}>
                      <strong>Reason:</strong> {rr.reason}
                    </div>
                  )}

                  <div style={{ fontSize: '0.78rem', color: 'var(--text-dim)' }}>
                    Created {formatISTDateTime(rr.created_at)}
                    {rr.reviewed_at ? ` · Reviewed ${formatISTDateTime(rr.reviewed_at)}` : ''}
                    {rr.razorpay_refund_id ? ` · Gateway ID: ${rr.razorpay_refund_id}` : ''}
                  </div>
                </div>

                {rr.status === 'Pending' && (
                  <div style={{ flex: '1 1 280px', maxWidth: '380px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <input
                      type="text"
                      placeholder="Review note (optional)"
                      aria-label={`Review note for refund ${rr.id}`}
                      value={notesById[rr.id] || ''}
                      onChange={(e) => setNotesById((prev) => ({ ...prev, [rr.id]: e.target.value }))}
                      style={{
                        padding: '8px 12px',
                        borderRadius: 'var(--radius-sm)',
                        border: '1px solid var(--border-medium)',
                        background: 'var(--bg-base)',
                        fontSize: '0.84rem',
                      }}
                    />
                    <div style={{ display: 'flex', gap: '10px' }}>
                      <button
                        type="button"
                        disabled={busyId === rr.id}
                        onClick={() => handleDecision(rr.id, 'approve')}
                        className="btn-navy"
                        style={{ flex: 1, background: 'var(--teal-primary)', padding: '8px 12px', fontSize: '0.84rem' }}
                      >
                        <CheckCircle2 size={15} />
                        <span>{busyId === rr.id ? 'Processing…' : 'Approve'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyId === rr.id}
                        onClick={() => handleDecision(rr.id, 'reject')}
                        className="btn-outline"
                        style={{ flex: 1, borderColor: 'var(--danger-border)', color: 'var(--danger-text)', padding: '8px 12px', fontSize: '0.84rem' }}
                      >
                        <XCircle size={15} />
                        <span>Reject</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))}

          {totalPages > 1 && (
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '12px', marginTop: '10px' }}>
              <button type="button" className="btn-outline" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                Previous
              </button>
              <span style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                Page {page} of {totalPages} ({total} total)
              </span>
              <button type="button" className="btn-outline" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
                Next
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

