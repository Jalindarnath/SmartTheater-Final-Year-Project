import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../services/api';
import BookingStepper from '../components/BookingStepper';
import { formatINR, formatISTDate, formatISTDateTime, formatISTTime } from '../utils/formatters';
import {
  CheckCircle2,
  Download,
  Ticket,
  Smartphone,
  Headphones,
  AlertCircle,
  Clock,
} from 'lucide-react';

export default function ConfirmationPage() {
  const { bookingId } = useParams();
  const navigate = useNavigate();

  const [booking, setBooking] = useState(null);
  const [ticket, setTicket] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    let active = true;
    async function loadBookingAndTicket() {
      setLoading(true);
      setErrorMessage('');
      try {
        const bk = await api.getBookingDetail(bookingId);
        if (!active) return;
        setBooking(bk);

        if (bk.status === 'Confirmed') {
          const tkt = await api.getBookingTicket(bookingId);
          if (active) setTicket(tkt);
        } else {
          setTicket(null);
        }
      } catch (err) {
        if (active) setErrorMessage(err.message || 'Unable to load booking details.');
      } finally {
        if (active) setLoading(false);
      }
    }
    if (bookingId) loadBookingAndTicket();
    return () => {
      active = false;
    };
  }, [bookingId]);

  if (loading) {
    return (
      <div className="container" style={{ padding: '64px 24px', maxWidth: '680px', textAlign: 'center' }}>
        <div className="card" style={{ padding: '40px', color: 'var(--text-muted)' }}>
          Loading your e-ticket…
        </div>
      </div>
    );
  }

  if (errorMessage || !booking) {
    return (
      <div className="container" style={{ padding: '64px 24px', maxWidth: '620px' }}>
        <div className="card" style={{ padding: '36px 28px', textAlign: 'center' }}>
          <AlertCircle size={36} color="var(--danger)" style={{ margin: '0 auto 12px' }} />
          <h1 style={{ fontSize: '1.5rem', marginBottom: '8px' }}>Booking not found</h1>
          <p style={{ color: 'var(--text-muted)', marginBottom: '22px' }}>
            {errorMessage || 'We could not retrieve this booking.'}
          </p>
          <Link to="/my-bookings" className="btn-navy">
            Go to My Bookings
          </Link>
        </div>
      </div>
    );
  }

  const seatLabels = (booking.items || []).map((i) => i.seat_label).join(', ');
  const isConfirmed = booking.status === 'Confirmed';
  const qrDataUri = ticket?.qr_svg ? `data:image/svg+xml;utf8,${encodeURIComponent(ticket.qr_svg)}` : null;

  return (
    <div style={{ paddingBottom: '80px' }}>
      <BookingStepper currentStep={4} />

      <div className="container" style={{ marginBottom: '28px' }}>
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
          {isConfirmed ? 'YOUR TICKET IS READY' : `BOOKING STATUS: ${booking.status.toUpperCase()}`}
        </div>
        <h1 style={{ fontSize: '2.35rem', fontWeight: 800, marginBottom: '6px' }}>
          {isConfirmed ? "You're going to the movies!" : `Booking ${booking.reference}`}
        </h1>
        <p style={{ fontSize: '0.94rem', color: 'var(--text-muted)', marginBottom: '20px' }}>
          {isConfirmed
            ? `Seats ${seatLabels} are confirmed. Present this QR e-ticket at the entrance.`
            : booking.cancellation_message || `Current status: ${booking.status}.`}
        </p>

        {isConfirmed ? (
          <div
            role="status"
            style={{
              background: 'var(--success-soft)',
              border: '1px solid var(--success-border)',
              borderRadius: 'var(--radius-md)',
              padding: '14px 20px',
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              color: 'var(--success-text)',
              fontSize: '0.88rem',
            }}
          >
            <CheckCircle2 size={18} />
            <div>
              <strong>Booking confirmed · {booking.reference}.</strong>{' '}
              <span>
                Contact: {booking.contact_email}
                {booking.contact_mobile ? ` · ${booking.contact_mobile}` : ''}
              </span>
            </div>
          </div>
        ) : (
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
              fontSize: '0.88rem',
            }}
          >
            <Clock size={18} />
            <div>
              <strong>{booking.status}</strong> ·{' '}
              <span>
                {booking.refund_request
                  ? booking.refund_request.status === 'Approved'
                    ? `Refund approved (${formatINR(booking.refund_request.amount)}).`
                    : booking.refund_request.status === 'Rejected'
                      ? `Refund rejected (${booking.refund_request.reason || 'see support'}).`
                      : `Refund request pending staff approval (${formatINR(booking.refund_request.amount)}).`
                  : booking.cancellation_message || 'This booking does not currently have an active e-ticket.'}
              </span>
            </div>
          </div>
        )}
      </div>

      <div className="container">
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 390px', gap: '32px', alignItems: 'start' }}>
          {/* Left: Digital Ticket */}
          <div>
            <div className="card" style={{ borderRadius: 'var(--radius-xl)', overflow: 'hidden', marginBottom: '20px' }}>
              <div
                style={{
                  background: 'var(--bg-hero-gradient)',
                  padding: '24px 28px',
                  color: '#ffffff',
                }}
              >
                <div style={{ marginBottom: '8px' }}>
                  <span
                    style={{
                      background: isConfirmed ? 'var(--success)' : 'var(--warning)',
                      color: isConfirmed ? '#ffffff' : '#0f172a',
                      fontSize: '0.72rem',
                      fontWeight: 700,
                      padding: '2px 8px',
                      borderRadius: 'var(--radius-xs)',
                      textTransform: 'uppercase',
                    }}
                  >
                    {booking.status}
                  </span>
                </div>
                <h2 style={{ fontSize: '1.45rem', fontWeight: 800, color: '#ffffff', marginBottom: '4px' }}>
                  {booking.movie_title || ticket?.movie_title || 'SmartTheater Show'}
                </h2>
                <div style={{ fontSize: '0.84rem', color: '#cbd5e1' }}>
                  {booking.theater_name || ticket?.theater_name || 'SmartTheater Cinema'} · Screen{' '}
                  {String(booking.screen_number ?? ticket?.screen_number ?? 1).padStart(2, '0')}
                </div>
              </div>

              <div
                style={{
                  padding: '28px',
                  display: 'grid',
                  gridTemplateColumns: qrDataUri ? 'minmax(0, 1fr) 210px' : '1fr',
                  gap: '24px',
                  alignItems: 'center',
                }}
              >
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '18px 24px' }}>
                  <div>
                    <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-dim)' }}>DATE (IST)</div>
                    <div style={{ fontSize: '0.96rem', fontWeight: 700, marginTop: '2px' }}>
                      {formatISTDate(booking.show_datetime || ticket?.show_datetime)}
                    </div>
                  </div>

                  <div>
                    <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-dim)' }}>SHOWTIME (IST)</div>
                    <div style={{ fontSize: '0.96rem', fontWeight: 700, marginTop: '2px' }}>
                      {formatISTTime(booking.show_datetime || ticket?.show_datetime)}
                    </div>
                  </div>

                  <div>
                    <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-dim)' }}>SCREEN</div>
                    <div style={{ fontSize: '0.96rem', fontWeight: 700, marginTop: '2px' }}>
                      Screen {String(booking.screen_number ?? 1).padStart(2, '0')}
                    </div>
                  </div>

                  <div>
                    <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-dim)' }}>SEATS</div>
                    <div style={{ fontSize: '0.96rem', fontWeight: 700, color: 'var(--teal-primary)', marginTop: '2px' }}>
                      {seatLabels || (ticket?.seats || []).join(', ') || '—'}
                    </div>
                  </div>

                  <div
                    style={{
                      gridColumn: 'span 2',
                      paddingTop: '12px',
                      borderTop: '1px solid var(--border-subtle)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <div>
                      <div style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-dim)' }}>BOOKING REFERENCE</div>
                      <div style={{ fontSize: '0.92rem', fontWeight: 700 }}>{booking.reference}</div>
                      <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                        Booked {formatISTDateTime(booking.created_at)}
                      </div>
                    </div>
                    <div style={{ fontSize: '1.25rem', fontWeight: 800 }}>
                      {formatINR(booking.total_amount, { alwaysShowPaise: true })}
                    </div>
                  </div>
                </div>

                {qrDataUri && (
                  <div
                    style={{
                      textAlign: 'center',
                      paddingLeft: '20px',
                      borderLeft: '1px solid var(--border-subtle)',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                    }}
                  >
                    <div
                      style={{
                        width: '140px',
                        height: '140px',
                        background: '#ffffff',
                        padding: '8px',
                        borderRadius: '8px',
                        boxShadow: '0 2px 8px rgba(0, 0, 0, 0.08)',
                        marginBottom: '10px',
                      }}
                    >
                      <img
                        src={qrDataUri}
                        alt={`E-ticket QR code for ${booking.reference}`}
                        style={{ width: '100%', height: '100%', display: 'block' }}
                      />
                    </div>
                    <div style={{ fontSize: '0.78rem', fontWeight: 700 }}>Scan at entrance</div>
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-dim)', wordBreak: 'break-all', marginTop: '4px' }}>
                      {ticket.qr_payload}
                    </div>
                    <span className="badge-pill badge-neutral" style={{ marginTop: '8px' }}>
                      <Smartphone size={12} />
                      <span>Digital M-Ticket</span>
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap' }}>
              {isConfirmed && (
                <button type="button" onClick={() => window.print()} className="btn-navy" style={{ padding: '10px 20px', fontSize: '0.88rem' }}>
                  <Download size={16} />
                  <span>Print / Save ticket</span>
                </button>
              )}
              <button type="button" onClick={() => navigate('/my-bookings')} className="btn-outline" style={{ padding: '10px 18px', fontSize: '0.88rem' }}>
                <Ticket size={16} />
                <span>My Bookings</span>
              </button>
            </div>
          </div>

          {/* Right: Receipt & Support */}
          <div>
            <div className="card" style={{ padding: '24px', marginBottom: '20px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
                <h3 style={{ fontSize: '1.18rem', fontWeight: 800 }}>Payment receipt</h3>
                <span className={isConfirmed ? 'badge-pill badge-success' : 'badge-pill badge-neutral'}>
                  {(booking.payment_method || 'UPI').toUpperCase()}
                </span>
              </div>

              <div style={{ fontSize: '0.86rem', lineHeight: 1.8, paddingBottom: '16px', borderBottom: '1px solid var(--border-subtle)', marginBottom: '16px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Tickets ({booking.items?.length || 0})</span>
                  <span style={{ fontWeight: 600 }}>{formatINR(booking.ticket_amount, { alwaysShowPaise: true })}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Convenience fee</span>
                  <span style={{ fontWeight: 600 }}>{formatINR(booking.convenience_fee, { alwaysShowPaise: true })}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-muted)' }}>GST on fee</span>
                  <span style={{ fontWeight: 600 }}>{formatINR(booking.gst_amount, { alwaysShowPaise: true })}</span>
                </div>
                {Number(booking.discount_amount) > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--success-text)' }}>
                    <span>Promo discount</span>
                    <span style={{ fontWeight: 700 }}>−{formatINR(booking.discount_amount, { alwaysShowPaise: true })}</span>
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '1.02rem', fontWeight: 700 }}>Total paid</span>
                <span style={{ fontSize: '1.45rem', fontWeight: 800 }}>
                  {formatINR(booking.total_amount, { alwaysShowPaise: true })}
                </span>
              </div>
            </div>

            <div className="card" style={{ padding: '24px' }}>
              <h4 style={{ fontSize: '1.05rem', fontWeight: 800, marginBottom: '6px' }}>Need a hand?</h4>
              <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)', marginBottom: '16px', lineHeight: 1.45 }}>
                Keep booking reference <strong>{booking.reference}</strong> handy when contacting support.
              </p>
              <button
                type="button"
                onClick={() => navigate('/support', { state: { relatedBookingRef: booking.reference, bookingId: booking.id } })}
                className="btn-outline"
                style={{ width: '100%', padding: '10px', fontSize: '0.88rem' }}
              >
                <Headphones size={15} />
                <span>Contact support</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
