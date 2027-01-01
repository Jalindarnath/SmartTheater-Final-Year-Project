import React, { useEffect, useState, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../services/api';
import RescheduleBookingModal from '../components/RescheduleBookingModal';
import {
  formatINR,
  formatISTDate,
  formatISTDateTime,
  formatISTTime,
  isWithinCancellationCutoff,
} from '../utils/formatters';
import {
  CheckCircle2,
  Ticket,
  Clock,
  Headphones,
  ArrowUpRight,
  AlertCircle,
  X,
  QrCode,
  RefreshCw,
} from 'lucide-react';

function renderRefundBadgeText(refundReq) {
  if (!refundReq) return null;
  if (refundReq.status === 'Approved') {
    return `Refund approved · ${formatINR(refundReq.amount, { alwaysShowPaise: true })}`;
  }
  if (refundReq.status === 'Rejected') {
    return `Refund request rejected · ${formatINR(refundReq.amount, { alwaysShowPaise: true })}`;
  }
  return `Refund request pending staff approval · ${formatINR(refundReq.amount, { alwaysShowPaise: true })}`;
}

export default function MyBookingsPage() {
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState('upcoming');
  const [page, setPage] = useState(1);
  const [bookings, setBookings] = useState([]);
  const [totalBookings, setTotalBookings] = useState(0);
  const [tabCounts, setTabCounts] = useState({ upcoming: 0, past: 0, cancelled: 0 });

  const [refunds, setRefunds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');

  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelling, setCancelling] = useState(false);
  const [cancelBanner, setCancelBanner] = useState('');

  const [qrModalBooking, setQrModalBooking] = useState(null);
  const [qrTicket, setQrTicket] = useState(null);
  const [qrLoading, setQrLoading] = useState(false);
  const [rescheduleTarget, setRescheduleTarget] = useState(null);

  const loadBookingsAndRefunds = useCallback(async () => {
    setLoading(true);
    setErrorMessage('');
    try {
      const [activeRes, upMeta, pastMeta, cancelMeta, refundsRes] = await Promise.all([
        api.getMyBookings({ filter: activeTab, page, page_size: 10 }),
        api.getMyBookings({ filter: 'upcoming', page: 1, page_size: 1 }),
        api.getMyBookings({ filter: 'past', page: 1, page_size: 1 }),
        api.getMyBookings({ filter: 'cancelled', page: 1, page_size: 1 }),
        api.getMyRefundRequests({ page: 1, page_size: 20 }),
      ]);

      setBookings(Array.isArray(activeRes.items) ? activeRes.items : []);
      setTotalBookings(activeRes.total || 0);
      setTabCounts({
        upcoming: upMeta.total || 0,
        past: pastMeta.total || 0,
        cancelled: cancelMeta.total || 0,
      });
      setRefunds(Array.isArray(refundsRes.items) ? refundsRes.items : []);
    } catch (err) {
      setErrorMessage(err.message || 'Failed to load bookings.');
      setBookings([]);
    } finally {
      setLoading(false);
    }
  }, [activeTab, page]);

  useEffect(() => {
    loadBookingsAndRefunds();
  }, [loadBookingsAndRefunds]);

  const handleOpenQrModal = async (booking) => {
    setQrModalBooking(booking);
    setQrTicket(null);
    setQrLoading(true);
    try {
      const tkt = await api.getBookingTicket(booking.id);
      setQrTicket(tkt);
    } catch (err) {
      setErrorMessage(err.message || 'Unable to load e-ticket QR.');
      setQrModalBooking(null);
    } finally {
      setQrLoading(false);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget) return;
    setCancelling(true);
    setErrorMessage('');
    setCancelBanner('');
    try {
      const res = await api.cancelBooking(cancelTarget.id);
      setCancelTarget(null);
      setCancelBanner(
        res.cancellation_message ||
          (res.refund_request
            ? 'Booking cancelled. Refund request is pending staff approval.'
            : 'Booking cancelled.')
      );
      setActiveTab('cancelled');
      setPage(1);
      await loadBookingsAndRefunds();
    } catch (err) {
      setCancelTarget(null);
      setErrorMessage(err.message || 'Cancellation failed.');
    } finally {
      setCancelling(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(totalBookings / 10));

  return (
    <div style={{ paddingBottom: '80px' }}>
      {/* Header */}
      <div className="container" style={{ marginTop: '32px', marginBottom: '24px' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '16px',
            marginBottom: '20px',
          }}
        >
          <div>
            <div
              style={{
                color: 'var(--teal-primary)',
                fontSize: '0.78rem',
                fontWeight: 700,
                letterSpacing: '0.06em',
                textTransform: 'uppercase',
                marginBottom: '4px',
              }}
            >
              YOUR CINEMA JOURNEY
            </div>
            <h1 style={{ fontSize: '2.35rem', fontWeight: 800, marginBottom: '6px' }}>My bookings</h1>
            <p style={{ fontSize: '0.94rem', color: 'var(--text-muted)' }}>
              View your digital tickets, cancellation window, and live refund approval statuses.
            </p>
          </div>

          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <button type="button" onClick={loadBookingsAndRefunds} className="btn-outline" style={{ padding: '9px 14px', fontSize: '0.86rem' }}>
              <RefreshCw size={15} />
              <span>Refresh</span>
            </button>
            <button type="button" onClick={() => navigate('/movies')} className="btn-navy" style={{ padding: '10px 20px', fontSize: '0.88rem' }}>
              <ArrowUpRight size={16} />
              <span>Explore movies</span>
            </button>
          </div>
        </div>

        {cancelBanner && (
          <div
            role="status"
            style={{
              background: 'var(--warning-soft)',
              border: '1px solid var(--warning-border)',
              borderRadius: 'var(--radius-md)',
              padding: '14px 20px',
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              color: 'var(--warning-text)',
              fontSize: '0.9rem',
              marginBottom: '20px',
            }}
          >
            <Clock size={18} />
            <span>{cancelBanner}</span>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            style={{
              background: 'var(--danger-soft)',
              border: '1px solid var(--danger-border)',
              borderRadius: 'var(--radius-md)',
              padding: '14px 20px',
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              color: 'var(--danger-text)',
              fontSize: '0.9rem',
              marginBottom: '20px',
            }}
          >
            <AlertCircle size={18} />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Filter Tabs */}
        <div style={{ display: 'flex', gap: '10px', borderBottom: '1px solid var(--border-subtle)', paddingBottom: '14px', flexWrap: 'wrap' }}>
          {[
            { key: 'upcoming', label: `Upcoming (${tabCounts.upcoming})` },
            { key: 'past', label: `Past bookings (${tabCounts.past})` },
            { key: 'cancelled', label: `Cancelled (${tabCounts.cancelled})` },
          ].map((tab) => {
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => {
                  setActiveTab(tab.key);
                  setPage(1);
                }}
                style={{
                  padding: '7px 16px',
                  borderRadius: 'var(--radius-full)',
                  fontSize: '0.86rem',
                  fontWeight: active ? 700 : 500,
                  background: active ? 'var(--btn-navy-bg)' : 'transparent',
                  color: active ? '#ffffff' : 'var(--text-muted)',
                  border: active ? '1px solid transparent' : '1px solid var(--border-subtle)',
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Content */}
      <div className="container">
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 360px', gap: '32px', alignItems: 'start' }}>
          {/* Left: Bookings List */}
          <div>
            {loading ? (
              <div className="card" style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
                Loading bookings…
              </div>
            ) : bookings.length === 0 ? (
              <div className="card" style={{ padding: '48px 24px', textAlign: 'center' }}>
                <Ticket size={44} color="var(--text-dim)" style={{ margin: '0 auto 14px' }} />
                <h3 style={{ fontSize: '1.2rem', fontWeight: 700, marginBottom: '6px' }}>
                  No {activeTab} bookings
                </h3>
                <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginBottom: '18px' }}>
                  {activeTab === 'upcoming'
                    ? 'Ready for your next cinema visit? Pick a movie and reserve your seats.'
                    : `No bookings found under "${activeTab}".`}
                </p>
                <Link to="/movies" className="btn-navy">
                  Browse movies
                </Link>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
                {bookings.map((bk) => {
                  const seatList = (bk.items || []).map((i) => i.seat_label).join(', ');
                  const cutoffHours = bk.cancellation_cutoff_hours ?? 2;
                  const canCancel =
                    (bk.status === 'Confirmed' || bk.status === 'Pending') &&
                    !isWithinCancellationCutoff(bk.show_datetime, cutoffHours);
                  const refundText = renderRefundBadgeText(bk.refund_request);

                  return (
                    <div key={bk.id} className="card" style={{ borderRadius: 'var(--radius-xl)', overflow: 'hidden' }}>
                      <div
                        style={{
                          background: 'var(--bg-hero-gradient)',
                          padding: '18px 24px',
                          color: '#ffffff',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: '12px',
                        }}
                      >
                        <div>
                          <span
                            className="badge-pill"
                            style={{
                              marginBottom: '6px',
                              background:
                                bk.status === 'Confirmed'
                                  ? 'var(--success)'
                                  : bk.status === 'Cancelled'
                                    ? 'var(--danger)'
                                    : 'var(--warning)',
                              color: '#ffffff',
                            }}
                          >
                            {bk.status}
                          </span>
                          <h3 style={{ fontSize: '1.25rem', fontWeight: 800, color: '#ffffff' }}>
                            {bk.movie_title || 'SmartTheater Screening'}
                          </h3>
                          <div style={{ fontSize: '0.82rem', color: '#cbd5e1' }}>
                            {bk.theater_name || 'SmartTheater Cinema'} · Screen {String(bk.screen_number ?? 1).padStart(2, '0')}
                          </div>
                        </div>

                        <div style={{ textAlign: 'right' }}>
                          <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>REFERENCE</div>
                          <div style={{ fontSize: '0.96rem', fontWeight: 700, color: '#ffffff' }}>{bk.reference}</div>
                          <div style={{ fontSize: '1.15rem', fontWeight: 800, color: '#5eead4' }}>
                            {formatINR(bk.total_amount, { alwaysShowPaise: true })}
                          </div>
                        </div>
                      </div>

                      <div style={{ padding: '20px 24px' }}>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '14px', marginBottom: '16px' }}>
                          <div>
                            <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-dim)' }}>SHOWTIME (IST)</div>
                            <div style={{ fontSize: '0.9rem', fontWeight: 600 }}>
                              {formatISTDate(bk.show_datetime)} · {formatISTTime(bk.show_datetime)}
                            </div>
                          </div>
                          <div>
                            <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-dim)' }}>SEATS</div>
                            <div style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--teal-primary)' }}>
                              {seatList || '—'} ({bk.items?.length || 0})
                            </div>
                          </div>
                          <div>
                            <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-dim)' }}>BOOKED ON</div>
                            <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                              {formatISTDateTime(bk.created_at)}
                            </div>
                          </div>
                        </div>

                        {refundText && (
                          <div
                            style={{
                              padding: '10px 14px',
                              borderRadius: 'var(--radius-md)',
                              marginBottom: '14px',
                              fontSize: '0.84rem',
                              fontWeight: 600,
                              background:
                                bk.refund_request.status === 'Approved'
                                  ? 'var(--success-soft)'
                                  : bk.refund_request.status === 'Rejected'
                                    ? 'var(--danger-soft)'
                                    : 'var(--warning-soft)',
                              border: `1px solid ${
                                bk.refund_request.status === 'Approved'
                                  ? 'var(--success-border)'
                                  : bk.refund_request.status === 'Rejected'
                                    ? 'var(--danger-border)'
                                    : 'var(--warning-border)'
                              }`,
                              color:
                                bk.refund_request.status === 'Approved'
                                  ? 'var(--success-text)'
                                  : bk.refund_request.status === 'Rejected'
                                    ? 'var(--danger-text)'
                                    : 'var(--warning-text)',
                            }}
                          >
                            {refundText}
                            {bk.refund_request.decided_at ? ` · Updated ${formatISTDateTime(bk.refund_request.decided_at)}` : ''}
                          </div>
                        )}

                        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
                          {bk.status === 'Confirmed' && (
                            <>
                              <button type="button" onClick={() => handleOpenQrModal(bk)} className="btn-navy" style={{ padding: '8px 14px', fontSize: '0.84rem' }}>
                                <QrCode size={15} />
                                <span>View e-ticket QR</span>
                              </button>
                              <Link to={`/booking/confirmation/${bk.id}`} className="btn-outline" style={{ padding: '8px 14px', fontSize: '0.84rem' }}>
                                Full receipt
                              </Link>
                              <button
                                type="button"
                                className="btn-outline"
                                style={{ padding: '8px 14px', fontSize: '0.84rem' }}
                                onClick={() => setRescheduleTarget(bk)}
                              >
                                Reschedule
                              </button>
                              <button
                                type="button"
                                className="btn-outline"
                                style={{ padding: '8px 14px', fontSize: '0.84rem' }}
                                onClick={async () => {
                                  try {
                                    const html = await api.getBookingReceiptHtml(bk.id);
                                    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
                                    const url = URL.createObjectURL(blob);
                                    window.open(url, '_blank', 'noopener,noreferrer');
                                    setTimeout(() => URL.revokeObjectURL(url), 60000);
                                  } catch (err) {
                                    setErrorMessage(err.message || 'Could not download receipt.');
                                  }
                                }}
                              >
                                Download tax invoice
                              </button>
                            </>
                          )}

                          {bk.status === 'Pending' && activeTab === 'upcoming' && (
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  const order = await api.createPaymentOrder(bk.id);
                                  if (order.payment_mode !== 'razorpay' || !order.key_id) {
                                    await api.mockPayBooking(bk.id, 'success');
                                    navigate(`/booking/confirmation/${bk.id}`);
                                  } else {
                                    setErrorMessage('Please retry Razorpay checkout from the booking flow or cancel and rebook.');
                                  }
                                } catch (err) {
                                  setErrorMessage(err.message || 'Unable to complete pending payment.');
                                }
                              }}
                              className="btn-navy"
                              style={{ padding: '8px 14px', fontSize: '0.84rem' }}
                            >
                              Complete payment
                            </button>
                          )}

                          {(bk.status === 'Confirmed' || bk.status === 'Pending') && activeTab === 'upcoming' && (
                            <button
                              type="button"
                              disabled={!canCancel}
                              onClick={() => setCancelTarget(bk)}
                              className="btn-outline"
                              title={canCancel ? 'Cancel booking' : `Cancellation closes ${cutoffHours} hours before showtime`}
                              style={{
                                padding: '8px 14px',
                                fontSize: '0.84rem',
                                borderColor: canCancel ? 'var(--danger-border)' : 'var(--border-subtle)',
                                color: canCancel ? 'var(--danger-text)' : 'var(--text-dim)',
                                opacity: canCancel ? 1 : 0.65,
                              }}
                            >
                              {canCancel ? 'Cancel booking' : `Cutoff passed (<${cutoffHours}h)`}
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => navigate('/support', { state: { relatedBookingRef: bk.reference, bookingId: bk.id } })}
                            className="btn-outline"
                            style={{ padding: '8px 14px', fontSize: '0.84rem', marginLeft: 'auto' }}
                          >
                            <Headphones size={15} />
                            <span>Support</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}

                {totalPages > 1 && (
                  <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '12px', marginTop: '8px' }}>
                    <button type="button" className="btn-outline" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                      Previous
                    </button>
                    <span style={{ fontSize: '0.86rem', color: 'var(--text-muted)' }}>
                      Page {page} of {totalPages}
                    </span>
                    <button type="button" className="btn-outline" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
                      Next
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right: Customer Refund Requests Tracker */}
          <aside className="card" style={{ padding: '24px', position: 'sticky', top: '96px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
              <h3 style={{ fontSize: '1.15rem', fontWeight: 800 }}>Refund requests</h3>
              <span className="badge-pill badge-neutral">{refunds.length}</span>
            </div>
            <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginBottom: '16px' }}>
              Paid cancellations create a pending refund request reviewed by Support Staff.
            </p>

            {refunds.length === 0 ? (
              <div style={{ padding: '20px', borderRadius: 'var(--radius-md)', background: 'var(--bg-secondary)', fontSize: '0.84rem', color: 'var(--text-muted)', textAlign: 'center' }}>
                No refund requests on your account.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {refunds.map((rr) => (
                  <div
                    key={rr.id}
                    style={{
                      padding: '12px 14px',
                      borderRadius: 'var(--radius-md)',
                      background: 'var(--bg-secondary)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                      <span style={{ fontWeight: 700, fontSize: '0.94rem' }}>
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
                    </div>
                    <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                      {rr.status === 'Pending'
                        ? 'Refund request pending staff approval'
                        : rr.status === 'Approved'
                          ? `Approved${rr.razorpay_refund_id ? ` · ${rr.razorpay_refund_id}` : ''}`
                          : 'Rejected'}
                    </div>
                    {rr.reason && (
                      <div style={{ fontSize: '0.76rem', color: 'var(--text-dim)', marginTop: '4px' }}>
                        Reason: {rr.reason}
                      </div>
                    )}
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-dim)', marginTop: '4px' }}>
                      Submitted {formatISTDateTime(rr.created_at)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </aside>
        </div>
      </div>

      {/* Cancel Booking Modal */}
      {cancelTarget && (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px',
            zIndex: 500,
          }}
        >
          <div className="card" style={{ maxWidth: '460px', width: '100%', padding: '28px' }}>
            <h2 style={{ fontSize: '1.35rem', marginBottom: '8px' }}>Cancel booking {cancelTarget.reference}?</h2>
            <p style={{ fontSize: '0.88rem', color: 'var(--text-muted)', marginBottom: '16px', lineHeight: 1.5 }}>
              Seats will be released immediately. For paid bookings, a refund request (up to{' '}
              <strong>
                {formatINR(Math.max(0, (cancelTarget.ticket_amount || 0) - (cancelTarget.discount_amount || 0)), {
                  alwaysShowPaise: true,
                })}
              </strong>
              , calculated per the theater&apos;s cancellation policy &amp; refund percentage) will be queued as{' '}
              <strong>Pending staff approval</strong> (convenience fee and GST are non-refundable).
            </p>
            <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end' }}>
              <button type="button" className="btn-outline" disabled={cancelling} onClick={() => setCancelTarget(null)}>
                Keep booking
              </button>
              <button
                type="button"
                disabled={cancelling}
                onClick={handleConfirmCancel}
                style={{
                  padding: '10px 18px',
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--danger)',
                  color: '#ffffff',
                  fontWeight: 600,
                  fontSize: '0.9rem',
                }}
              >
                {cancelling ? 'Cancelling…' : 'Confirm cancellation'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* QR E-Ticket Modal */}
      {qrModalBooking && (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px',
            zIndex: 500,
          }}
        >
          <div className="card" style={{ maxWidth: '420px', width: '100%', padding: '26px', textAlign: 'center', position: 'relative' }}>
            <button
              type="button"
              aria-label="Close e-ticket modal"
              onClick={() => setQrModalBooking(null)}
              style={{ position: 'absolute', top: '16px', right: '16px', color: 'var(--text-muted)' }}
            >
              <X size={20} />
            </button>

            <div className="badge-pill badge-success" style={{ marginBottom: '10px' }}>
              <CheckCircle2 size={13} />
              <span>Confirmed M-Ticket</span>
            </div>
            <h2 style={{ fontSize: '1.3rem', marginBottom: '4px' }}>{qrModalBooking.movie_title}</h2>
            <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)', marginBottom: '16px' }}>
              {qrModalBooking.reference} · {formatISTDateTime(qrModalBooking.show_datetime)}
            </p>

            {qrLoading ? (
              <div style={{ padding: '40px 0', color: 'var(--text-muted)' }}>Loading QR ticket…</div>
            ) : qrTicket?.qr_svg ? (
              <>
                <div style={{ width: '180px', height: '180px', margin: '0 auto 12px', background: '#ffffff', padding: '10px', borderRadius: '10px' }}>
                  <img
                    src={`data:image/svg+xml;utf8,${encodeURIComponent(qrTicket.qr_svg)}`}
                    alt={`QR code for ${qrTicket.reference}`}
                    style={{ width: '100%', height: '100%' }}
                  />
                </div>
                <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)', wordBreak: 'break-all', marginBottom: '14px' }}>
                  {qrTicket.qr_payload}
                </div>
                <div style={{ fontWeight: 700, color: 'var(--teal-primary)', fontSize: '0.92rem' }}>
                  Seats: {(qrTicket.seats || []).join(', ')}
                </div>
              </>
            ) : null}
          </div>
        </div>
      )}
      {rescheduleTarget && (
        <RescheduleBookingModal
          booking={rescheduleTarget}
          onClose={() => setRescheduleTarget(null)}
          onRescheduled={() => {
            setRescheduleTarget(null);
            setCancelBanner('Booking rescheduled successfully!');
            loadBookingsAndRefunds();
          }}
        />
      )}
    </div>
  );
}
