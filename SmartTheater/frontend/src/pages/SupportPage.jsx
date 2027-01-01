import React, { useState, useEffect, useCallback } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { api } from '../services/api';
import { formatISTDateTime, TICKET_STATES } from '../utils/formatters';
import {
  Send,
  CheckCircle2,
  Clock,
  Headphones,
  AlertCircle,
  AlertTriangle,
  RefreshCw,
  ChevronRight,
  X,
  MessageSquare,
} from 'lucide-react';

const CUSTOMER_STATUS_FILTERS = ['ALL', ...TICKET_STATES.filter((s) => !['Submitted', 'PII_Sanitized', 'Classified'].includes(s))];

function statusBadgeClass(status) {
  if (status === 'Escalated') return 'badge-danger';
  if (status === 'Manual_Triage') return 'badge-warning';
  if (status === 'Resolved' || status === 'Closed') return 'badge-success';
  if (status === 'In_Progress' || status === 'Auto_Routed') return 'badge-teal';
  return 'badge-neutral';
}

function priorityBadgeClass(priority) {
  if (priority === 'P1-CRITICAL' || priority === 'P2-HIGH') return 'badge-danger';
  if (priority === 'P3-MEDIUM') return 'badge-warning';
  return 'badge-neutral';
}

function customerFriendlyStatusText(status) {
  if (status === 'Manual_Triage') return 'Awaiting review by our team';
  if (status === 'Escalated') return 'Escalated to duty staff';
  if (status === 'Auto_Routed') return 'Routed to support queue';
  if (status === 'In_Progress') return 'Being handled by support staff';
  if (status === 'Resolved') return 'Resolved';
  if (status === 'Closed') return 'Closed';
  if (status === 'Submitted') return 'Submitted';
  if (status === 'PII_Sanitized') return 'Privacy screening completed';
  if (status === 'Classified') return 'Categorized';
  return status;
}

export default function SupportPage() {
  const { user, loading: authLoading } = useAuth();
  const location = useLocation();

  const initialRef = location.state?.relatedBookingRef || '';
  const initialBookingId = location.state?.bookingId || '';

  const [bookings, setBookings] = useState([]);
  const [selectedBookingId, setSelectedBookingId] = useState(initialBookingId);
  const [bookingRef, setBookingRef] = useState(initialRef);
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submittedTicket, setSubmittedTicket] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  // Customer Ticket History
  const [historyTickets, setHistoryTickets] = useState([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyStatusFilter, setHistoryStatusFilter] = useState('ALL');
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState('');

  // Detail Drawer
  const [detailTicket, setDetailTicket] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const loadCustomerContext = useCallback(async () => {
    if (!user) return;
    setLoadingHistory(true);
    setHistoryError('');
    try {
      const [bkRes, tktRes] = await Promise.all([
        api.getMyBookings({ page: 1, page_size: 20 }),
        api.getMyTickets({
          page: historyPage,
          page_size: 10,
          status: historyStatusFilter !== 'ALL' ? historyStatusFilter : undefined,
        }),
      ]);
      setBookings(Array.isArray(bkRes.items) ? bkRes.items : []);
      setHistoryTickets(Array.isArray(tktRes.items) ? tktRes.items : []);
      setHistoryTotal(tktRes.total || 0);
    } catch (err) {
      setHistoryError(err.message || 'Unable to load support ticket history.');
    } finally {
      setLoadingHistory(false);
    }
  }, [user, historyPage, historyStatusFilter]);

  useEffect(() => {
    loadCustomerContext();
  }, [loadCustomerContext]);

  const handleBookingSelect = (value) => {
    setSelectedBookingId(value);
    if (!value) {
      setBookingRef('');
      return;
    }
    const found = bookings.find((b) => b.id === value);
    setBookingRef(found?.reference || '');
  };

  const handleOpenDetail = async (ticketId) => {
    setLoadingDetail(true);
    setDetailTicket({ id: ticketId, _loading: true });
    try {
      const full = await api.getTicketDetail(ticketId);
      setDetailTicket(full);
    } catch (err) {
      setHistoryError(err.message || 'Failed to open ticket details.');
      setDetailTicket(null);
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');

    if (!subject.trim() || subject.trim().length < 5) {
      setErrorMsg('Please enter a subject of at least 5 characters.');
      return;
    }
    if (!description.trim() || description.trim().length < 10) {
      setErrorMsg('Please describe your issue in at least 10 characters.');
      return;
    }

    setIsSubmitting(true);
    try {
      const payload = {
        subject: subject.trim(),
        description: description.trim(),
        booking_id: selectedBookingId || undefined,
        related_booking_ref: bookingRef.trim() || undefined,
      };
      const res = await api.submitTicket(payload);
      setSubmittedTicket(res);
      setSubject('');
      setDescription('');
      setHistoryPage(1);
      await loadCustomerContext();
    } catch (err) {
      setErrorMsg(err.message || 'Could not submit support ticket.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const filteredHistory = historyTickets;

  const totalPages = Math.max(1, Math.ceil(historyTotal / 10));
  const isUrgentResult =
    submittedTicket &&
    (submittedTicket.safety_critical ||
      submittedTicket.status === 'Escalated' ||
      submittedTicket.priority === 'P1-CRITICAL');

  return (
    <div style={{ paddingBottom: '80px' }}>
      {/* Header */}
      <div className="container" style={{ marginTop: '36px', marginBottom: '28px' }}>
        <div
          style={{
            color: 'var(--teal-primary)',
            fontSize: '0.78rem',
            fontWeight: 700,
            letterSpacing: '0.06em',
            textTransform: 'uppercase',
            marginBottom: '6px',
          }}
        >
          CUSTOMER EXPERIENCE & SUPPORT
        </div>
        <h1 style={{ fontSize: '2.35rem', fontWeight: 800, marginBottom: '6px' }}>Every ticket, understood.</h1>
        <p style={{ fontSize: '0.94rem', color: 'var(--text-muted)', maxWidth: '640px' }}>
          Submit an issue linked to any booking and track real-time status updates and responses from SmartTheater support staff.
        </p>
      </div>

      {/* Sign-in prompt if unauthenticated */}
      {!authLoading && !user && (
        <div className="container">
          <div className="card" style={{ padding: '36px 28px', textAlign: 'center', maxWidth: '620px' }}>
            <Headphones size={36} color="var(--teal-primary)" style={{ margin: '0 auto 12px' }} />
            <h2 style={{ fontSize: '1.35rem', marginBottom: '8px' }}>Sign in to open or track support tickets</h2>
            <p style={{ color: 'var(--text-muted)', fontSize: '0.92rem', marginBottom: '20px' }}>
              Signing in connects your support ticket to your bookings so our team can assist faster.
            </p>
            <Link to="/login" state={{ from: location }} className="btn-navy">
              Sign in to continue
            </Link>
          </div>
        </div>
      )}

      {user && (
        <>
          {/* Submission Result Banner */}
          {submittedTicket && (
            <div className="container" style={{ marginBottom: '24px' }}>
              {isUrgentResult ? (
                <div
                  role="alert"
                  className="card"
                  style={{
                    background: 'var(--danger-soft)',
                    border: '2px solid var(--danger)',
                    padding: '22px 24px',
                    color: 'var(--danger-text)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '14px' }}>
                    <AlertTriangle size={24} style={{ flexShrink: 0, marginTop: '2px' }} />
                    <div style={{ flex: 1 }}>
                      <h2 style={{ fontSize: '1.18rem', fontWeight: 800, color: 'var(--danger-text)', marginBottom: '6px' }}>
                        Reported as urgent - duty staff have been alerted
                      </h2>
                      <p style={{ fontSize: '0.9rem', fontWeight: 600, marginBottom: '12px' }}>
                        If anyone is in immediate danger, please alert theater staff or an usher in person right away.
                      </p>
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '10px' }}>
                        <span className="badge-pill badge-danger">Ref: {submittedTicket.reference}</span>
                        <span className="badge-pill badge-danger">{submittedTicket.priority}</span>
                        <span className="badge-pill badge-danger">{submittedTicket.status}</span>
                        <span className="badge-pill badge-neutral">{submittedTicket.confirmed_category || submittedTicket.category}</span>
                      </div>
                      <div style={{ fontSize: '0.84rem' }}>
                        <strong>SLA Due (IST):</strong> {formatISTDateTime(submittedTicket.sla_due_at, { showZone: true })}
                      </div>
                      {submittedTicket.summary && (
                        <div style={{ fontSize: '0.84rem', marginTop: '6px' }}>
                          <strong>Summary:</strong> {submittedTicket.summary}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div
                  role="status"
                  className="card"
                  style={{
                    background: 'var(--success-soft)',
                    border: '1px solid var(--success-border)',
                    padding: '20px 24px',
                    color: 'var(--success-text)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '14px' }}>
                    <CheckCircle2 size={22} style={{ flexShrink: 0, marginTop: '2px' }} />
                    <div style={{ flex: 1 }}>
                      <h2 style={{ fontSize: '1.12rem', fontWeight: 700, color: 'var(--success-text)', marginBottom: '6px' }}>
                        Ticket {submittedTicket.reference} submitted
                      </h2>
                      {submittedTicket.status === 'Manual_Triage' && (
                        <div style={{ fontSize: '0.88rem', fontWeight: 600, color: 'var(--warning-text)', marginBottom: '8px' }}>
                          Awaiting review by our team
                        </div>
                      )}
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '10px' }}>
                        <span className="badge-pill badge-teal">
                          {submittedTicket.confirmed_category || submittedTicket.category}
                        </span>
                        <span className={`badge-pill ${priorityBadgeClass(submittedTicket.priority)}`}>
                          {submittedTicket.priority}
                        </span>
                        <span className={`badge-pill ${statusBadgeClass(submittedTicket.status)}`}>
                          {submittedTicket.status}
                        </span>
                      </div>
                      <div style={{ fontSize: '0.84rem', color: 'var(--text-main)' }}>
                        <strong>Target Response (IST):</strong> {formatISTDateTime(submittedTicket.sla_due_at, { showZone: true })}
                      </div>
                      {submittedTicket.summary && (
                        <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)', marginTop: '6px' }}>
                          <strong>Summary:</strong> {submittedTicket.summary}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 2-column Support Submission + Ticket History */}
          <div className="container">
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.15fr)', gap: '28px', alignItems: 'start' }}>
              {/* Left: Submission Form */}
              <div className="card" style={{ padding: '28px' }}>
                <h2 style={{ fontSize: '1.25rem', fontWeight: 800, marginBottom: '18px' }}>Submit a support ticket</h2>

                <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                  <div>
                    <label htmlFor="support-booking-select" style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '6px' }}>
                      Related Booking (optional)
                    </label>
                    <select
                      id="support-booking-select"
                      value={selectedBookingId}
                      onChange={(e) => handleBookingSelect(e.target.value)}
                      style={{
                        width: '100%',
                        border: '1px solid var(--border-medium)',
                        borderRadius: 'var(--radius-md)',
                        padding: '10px 12px',
                        fontSize: '0.88rem',
                        background: 'var(--bg-card)',
                      }}
                    >
                      <option value="">No booking linked</option>
                      {bookings.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.reference} · {b.movie_title || 'Booking'} ({b.status})
                        </option>
                      ))}
                    </select>
                  </div>

                  {!selectedBookingId && (
                    <div>
                      <label htmlFor="support-booking-ref" style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '6px' }}>
                        Or enter booking reference manually (optional)
                      </label>
                      <input
                        id="support-booking-ref"
                        type="text"
                        value={bookingRef}
                        onChange={(e) => setBookingRef(e.target.value)}
                        placeholder="e.g. ST-071226-1234"
                        style={{
                          width: '100%',
                          border: '1px solid var(--border-medium)',
                          borderRadius: 'var(--radius-md)',
                          padding: '10px 12px',
                          fontSize: '0.88rem',
                          background: 'var(--bg-card)',
                        }}
                      />
                    </div>
                  )}

                  <div>
                    <label htmlFor="support-subject" style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '6px' }}>
                      Subject *
                    </label>
                    <input
                      id="support-subject"
                      type="text"
                      required
                      minLength={5}
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                      placeholder="Brief summary of your issue"
                      style={{
                        width: '100%',
                        border: '1px solid var(--border-medium)',
                        borderRadius: 'var(--radius-md)',
                        padding: '10px 12px',
                        fontSize: '0.9rem',
                        background: 'var(--bg-card)',
                      }}
                    />
                  </div>

                  <div>
                    <label htmlFor="support-description" style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '6px' }}>
                      Description *
                    </label>
                    <textarea
                      id="support-description"
                      rows={5}
                      required
                      minLength={10}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Explain what happened and include screen number or seat details if applicable..."
                      style={{
                        width: '100%',
                        border: '1px solid var(--border-medium)',
                        borderRadius: 'var(--radius-md)',
                        padding: '10px 12px',
                        fontSize: '0.9rem',
                        background: 'var(--bg-card)',
                        lineHeight: 1.5,
                      }}
                    />
                  </div>

                  {errorMsg && (
                    <div
                      role="alert"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        padding: '10px 12px',
                        borderRadius: 'var(--radius-md)',
                        background: 'var(--danger-soft)',
                        border: '1px solid var(--danger-border)',
                        color: 'var(--danger-text)',
                        fontSize: '0.86rem',
                      }}
                    >
                      <AlertCircle size={16} />
                      <span>{errorMsg}</span>
                    </div>
                  )}

                  <button type="submit" disabled={isSubmitting} className="btn-navy" style={{ padding: '12px', fontSize: '0.92rem' }}>
                    <Send size={15} />
                    <span>{isSubmitting ? 'Submitting ticket…' : 'Submit support ticket'}</span>
                  </button>
                </form>
              </div>

              {/* Right: Customer Ticket History */}
              <div className="card" style={{ padding: '28px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px', gap: '10px', flexWrap: 'wrap' }}>
                  <div>
                    <h2 style={{ fontSize: '1.25rem', fontWeight: 800 }}>Your support tickets</h2>
                    <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                      {historyTotal} total {historyTotal === 1 ? 'ticket' : 'tickets'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={loadCustomerContext}
                    disabled={loadingHistory}
                    className="btn-outline"
                    style={{ padding: '7px 12px', fontSize: '0.82rem' }}
                  >
                    <RefreshCw size={14} />
                    <span>Refresh</span>
                  </button>
                </div>

                {/* Status Filter Pills */}
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '16px' }}>
                  {CUSTOMER_STATUS_FILTERS.map((st) => {
                    const active = historyStatusFilter === st;
                    return (
                      <button
                        key={st}
                        type="button"
                        onClick={() => {
                          setHistoryStatusFilter(st);
                          setHistoryPage(1);
                        }}
                        style={{
                          padding: '5px 11px',
                          borderRadius: 'var(--radius-full)',
                          fontSize: '0.76rem',
                          fontWeight: active ? 700 : 500,
                          background: active ? 'var(--btn-navy-bg)' : 'var(--bg-secondary)',
                          color: active ? '#ffffff' : 'var(--text-muted)',
                        }}
                      >
                        {st === 'ALL' ? 'All' : st}
                      </button>
                    );
                  })}
                </div>

                {historyError && (
                  <div role="alert" style={{ color: 'var(--danger-text)', fontSize: '0.86rem', marginBottom: '12px' }}>
                    {historyError}
                  </div>
                )}

                {loadingHistory ? (
                  <div style={{ padding: '32px', textAlign: 'center', color: 'var(--text-muted)' }}>
                    Loading your tickets…
                  </div>
                ) : filteredHistory.length === 0 ? (
                  <div style={{ padding: '32px 16px', textAlign: 'center', background: 'var(--bg-secondary)', borderRadius: 'var(--radius-md)' }}>
                    <MessageSquare size={28} color="var(--text-dim)" style={{ margin: '0 auto 8px' }} />
                    <div style={{ fontWeight: 600, fontSize: '0.92rem', marginBottom: '4px' }}>No tickets found</div>
                    <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                      {historyStatusFilter === 'ALL'
                        ? 'Submitted support requests will appear here.'
                        : `No tickets with status ${historyStatusFilter}.`}
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    {filteredHistory.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => handleOpenDetail(t.id)}
                        style={{
                          width: '100%',
                          textAlign: 'left',
                          padding: '14px 16px',
                          borderRadius: 'var(--radius-md)',
                          border: '1px solid var(--border-subtle)',
                          background: 'var(--bg-base)',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: '12px',
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '6px' }}>
                            <span style={{ fontWeight: 700, fontSize: '0.86rem' }}>{t.reference}</span>
                            <span className={`badge-pill ${statusBadgeClass(t.status)}`}>{t.status}</span>
                            <span className={`badge-pill ${priorityBadgeClass(t.priority)}`}>{t.priority}</span>
                            <span className="badge-pill badge-neutral">{t.confirmed_category || t.category}</span>
                          </div>
                          <div style={{ fontWeight: 600, fontSize: '0.92rem', marginBottom: '4px', color: 'var(--text-main)' }}>
                            {t.subject}
                          </div>
                          <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                              <Clock size={12} />
                              SLA due {formatISTDateTime(t.sla_due_at)}
                            </span>
                            {t.status === 'Manual_Triage' && <span>· Awaiting review by our team</span>}
                          </div>
                        </div>
                        <ChevronRight size={18} color="var(--text-dim)" />
                      </button>
                    ))}
                  </div>
                )}

                {totalPages > 1 && (
                  <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '12px', marginTop: '16px' }}>
                    <button type="button" className="btn-outline" disabled={historyPage <= 1} onClick={() => setHistoryPage((p) => Math.max(1, p - 1))}>
                      Previous
                    </button>
                    <span style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                      Page {historyPage} of {totalPages}
                    </span>
                    <button type="button" className="btn-outline" disabled={historyPage >= totalPages} onClick={() => setHistoryPage((p) => p + 1)}>
                      Next
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Customer Ticket Detail Drawer */}
          {detailTicket && (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Ticket details"
              style={{
                position: 'fixed',
                inset: 0,
                background: 'rgba(15, 23, 42, 0.55)',
                display: 'flex',
                justifyContent: 'flex-end',
                zIndex: 500,
              }}
              onClick={() => setDetailTicket(null)}
            >
              <div
                style={{
                  width: '100%',
                  maxWidth: '520px',
                  height: '100%',
                  overflowY: 'auto',
                  background: 'var(--bg-card)',
                  padding: '28px 24px',
                  boxShadow: 'var(--shadow-cinema)',
                }}
                onClick={(e) => e.stopPropagation()}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                  <div style={{ fontWeight: 800, fontSize: '1.15rem' }}>
                    {detailTicket._loading ? 'Loading ticket…' : `${detailTicket.reference} · Details`}
                  </div>
                  <button type="button" aria-label="Close ticket details" onClick={() => setDetailTicket(null)} style={{ color: 'var(--text-muted)' }}>
                    <X size={20} />
                  </button>
                </div>

                {loadingDetail || detailTicket._loading ? (
                  <div style={{ padding: '40px 0', textAlign: 'center', color: 'var(--text-muted)' }}>Loading ticket timeline…</div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
                    {(detailTicket.safety_critical || detailTicket.status === 'Escalated' || detailTicket.priority === 'P1-CRITICAL') && (
                      <div
                        role="alert"
                        style={{
                          padding: '12px 14px',
                          borderRadius: 'var(--radius-md)',
                          background: 'var(--danger-soft)',
                          border: '1px solid var(--danger-border)',
                          color: 'var(--danger-text)',
                          fontSize: '0.84rem',
                        }}
                      >
                        <strong>Reported as urgent - duty staff have been alerted.</strong> If anyone is in immediate danger, please alert theater staff in person.
                      </div>
                    )}

                    <div>
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '8px' }}>
                        <span className={`badge-pill ${statusBadgeClass(detailTicket.status)}`}>{detailTicket.status}</span>
                        <span className={`badge-pill ${priorityBadgeClass(detailTicket.priority)}`}>{detailTicket.priority}</span>
                        <span className="badge-pill badge-teal">
                          {detailTicket.confirmed_category || detailTicket.category}
                        </span>
                      </div>
                      <h3 style={{ fontSize: '1.2rem', fontWeight: 700, marginBottom: '6px' }}>{detailTicket.subject}</h3>
                      <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                        {customerFriendlyStatusText(detailTicket.status)} · SLA due {formatISTDateTime(detailTicket.sla_due_at, { showZone: true })}
                      </div>
                    </div>

                    {detailTicket.summary && (
                      <div style={{ padding: '12px 14px', borderRadius: 'var(--radius-md)', background: 'var(--bg-secondary)', fontSize: '0.86rem' }}>
                        <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-dim)', marginBottom: '4px' }}>SUMMARY</div>
                        <div>{detailTicket.summary}</div>
                      </div>
                    )}

                    <div>
                      <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-dim)', marginBottom: '4px' }}>YOUR MESSAGE</div>
                      <p style={{ fontSize: '0.88rem', lineHeight: 1.55 }}>{detailTicket.description}</p>
                    </div>

                    {detailTicket.staff_response && (
                      <div
                        style={{
                          padding: '14px 16px',
                          borderRadius: 'var(--radius-md)',
                          background: 'var(--success-soft)',
                          border: '1px solid var(--success-border)',
                          color: 'var(--success-text)',
                        }}
                      >
                        <div style={{ fontSize: '0.74rem', fontWeight: 700, marginBottom: '4px' }}>
                          STAFF RESPONSE {detailTicket.assigned_staff_name ? `(${detailTicket.assigned_staff_name})` : ''}
                        </div>
                        <div style={{ fontSize: '0.9rem' }}>{detailTicket.staff_response}</div>
                      </div>
                    )}

                    {/* Sanitized Customer State Timeline */}
                    <div>
                      <div style={{ fontSize: '0.74rem', fontWeight: 700, color: 'var(--text-dim)', marginBottom: '10px' }}>
                        STATUS TIMELINE
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', borderLeft: '2px solid var(--border-subtle)', paddingLeft: '14px' }}>
                        {(detailTicket.transitions || []).map((tr) => (
                          <div key={tr.id} style={{ fontSize: '0.82rem' }}>
                            <div style={{ fontWeight: 700, color: 'var(--text-main)' }}>
                              {tr.to_status} — {customerFriendlyStatusText(tr.to_status)}
                            </div>
                            <div style={{ color: 'var(--text-dim)', fontSize: '0.75rem' }}>
                              {formatISTDateTime(tr.at)}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
