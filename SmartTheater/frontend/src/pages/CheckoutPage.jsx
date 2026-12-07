import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useBooking } from '../contexts/BookingContext';
import { api } from '../services/api';
import { loadRazorpayCheckout } from '../utils/razorpay';
import BookingStepper from '../components/BookingStepper';
import HoldExpiredPage from './HoldExpiredPage';
import {
  formatINR,
  formatISTDate,
  formatISTTime,
  formatDuration,
} from '../utils/formatters';
import {
  Clock,
  ShieldCheck,
  Lock,
  CreditCard,
  Building2,
  Mail,
  Phone,
  Headphones,
  Check,
  AlertCircle,
  ArrowLeft,
  RotateCcw,
  CheckCircle2,
  XCircle,
  Film,
} from 'lucide-react';

export default function CheckoutPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const {
    selectedMovie,
    selectedShow,
    selectedSeats,
    activeLock,
    formattedTimer,
    holdSecondsRemaining,
    holdExpired,
    markHoldPromotedToOrder,
    releaseActiveLock,
    clearBooking,
    ticketSubtotal,
    convenienceFee,
    gstOnFee,
    totalAmount,
  } = useBooking();

  const [contactEmail, setContactEmail] = useState(user?.email || '');
  const [contactMobile, setContactMobile] = useState(user?.mobile || '');
  const [paymentMethod, setPaymentMethod] = useState('upi');
  const [upiId, setUpiId] = useState('');
  const [agreeTerms, setAgreeTerms] = useState(true);
  const [promoCode, setPromoCode] = useState('');

  const [createdBooking, setCreatedBooking] = useState(null);
  const [paymentOrder, setPaymentOrder] = useState(null);
  const [mockDialogOpen, setMockDialogOpen] = useState(false);
  const [paymentFailedMsg, setPaymentFailedMsg] = useState('');
  const [flaggedRefundMsg, setFlaggedRefundMsg] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  // Missing selection/lock (e.g. page refreshed on /booking/checkout)
  if (!selectedShow || selectedSeats.length === 0 || (!activeLock && !createdBooking && !paymentFailedMsg && !flaggedRefundMsg)) {
    return (
      <div className="container" style={{ padding: '72px 24px', maxWidth: '600px' }}>
        <div className="card" style={{ padding: '36px 28px', textAlign: 'center' }}>
          <h1 style={{ fontSize: '1.6rem', marginBottom: '10px' }}>No active seat hold</h1>
          <p style={{ color: 'var(--text-muted)', marginBottom: '22px' }}>
            Please select a showtime and seats first to reserve them before checkout.
          </p>
          <Link to="/movies" className="btn-navy">
            Browse movies
          </Link>
        </div>
      </div>
    );
  }

  // Expired 10-minute Redis hold before payment completed
  if ((holdExpired || holdSecondsRemaining <= 0) && !paymentOrder && !flaggedRefundMsg && !paymentFailedMsg) {
    return <HoldExpiredPage showId={selectedShow.id} />;
  }

  const seatsSummary = selectedSeats.map((s) => s.seat_label).join(', ');
  const activeBookingTotals = createdBooking
    ? {
        tickets: createdBooking.ticket_amount,
        fee: createdBooking.convenience_fee,
        gst: createdBooking.gst_amount,
        discount: createdBooking.discount_amount || 0,
        total: createdBooking.total_amount,
      }
    : {
        tickets: ticketSubtotal,
        fee: convenienceFee,
        gst: gstOnFee,
        discount: 0,
        total: totalAmount,
      };

  const handleBackToSeats = async () => {
    await releaseActiveLock();
    navigate(`/booking/seats/${selectedShow.id}`);
  };

  const handleCompleteBookingFlow = (bookingId, verifyRes) => {
    if (verifyRes?.flagged_for_refund_review) {
      setMockDialogOpen(false);
      setFlaggedRefundMsg(
        `Your hold had expired and the seats were claimed before verification completed. A RefundRequest has been created for staff review on booking ${verifyRes.reference}.`
      );
      return;
    }
    setMockDialogOpen(false);
    clearBooking();
    navigate(`/booking/confirmation/${bookingId}`, { replace: true });
  };

  const handlePayAndConfirm = async () => {
    setErrorMessage('');
    setPaymentFailedMsg('');

    if (!agreeTerms) {
      setErrorMessage('Please accept the booking terms and cancellation policy to proceed.');
      return;
    }
    if (!contactEmail.trim()) {
      setErrorMessage('Please enter a valid contact email.');
      return;
    }
    const cleanMobile = contactMobile.replace(/\s+/g, '').trim();
    if (cleanMobile && !/^\+?\d{7,15}$/.test(cleanMobile)) {
      setErrorMessage('Contact mobile must be 7-15 digits, optionally starting with + (e.g. +919876543210).');
      return;
    }
    if (paymentMethod === 'upi' && upiId.trim() && !upiId.includes('@')) {
      setErrorMessage('Please enter a valid UPI ID (e.g. username@bank) or leave it blank.');
      return;
    }

    setIsProcessing(true);
    try {
      let booking = createdBooking;
      if (!booking) {
        booking = await api.createBooking({
          show_id: selectedShow.id,
          seat_ids: selectedSeats.map((s) => s.id),
          contact_email: contactEmail.trim(),
          contact_mobile: cleanMobile || undefined,
          payment_method: paymentMethod,
          upi_id: paymentMethod === 'upi' && upiId.trim() ? upiId.trim() : undefined,
          discount_code: promoCode.trim() ? promoCode.trim().toUpperCase() : undefined,
        });
        setCreatedBooking(booking);
      }

      let order = paymentOrder;
      if (!order) {
        order = await api.createPaymentOrder(booking.id);
        setPaymentOrder(order);
        markHoldPromotedToOrder();
      }

      if (order.payment_mode === 'mock') {
        setMockDialogOpen(true);
        setIsProcessing(false);
        return;
      }

      // Razorpay live checkout mode
      const Razorpay = await loadRazorpayCheckout();
      const options = {
        key: order.key_id,
        amount: order.amount_paise,
        currency: order.currency || 'INR',
        name: 'SmartTheater',
        description: `${selectedMovie?.title || 'Movie Tickets'} (${seatsSummary})`,
        order_id: order.razorpay_order_id,
        prefill: {
          name: user?.full_name || '',
          email: contactEmail.trim(),
          contact: cleanMobile || '',
        },
        handler: async (rzpResponse) => {
          setIsProcessing(true);
          try {
            const verifyRes = await api.verifyPayment({
              razorpay_order_id: rzpResponse.razorpay_order_id,
              razorpay_payment_id: rzpResponse.razorpay_payment_id,
              razorpay_signature: rzpResponse.razorpay_signature,
            });
            handleCompleteBookingFlow(booking.id, verifyRes);
          } catch (verErr) {
            setPaymentFailedMsg(verErr.message || 'Payment signature verification failed.');
          } finally {
            setIsProcessing(false);
          }
        },
        modal: {
          ondismiss: () => {
            setPaymentFailedMsg('Payment checkout was dismissed before completion. You can retry payment while your booking is pending.');
            setIsProcessing(false);
          },
        },
      };
      const rzp = new Razorpay(options);
      rzp.on('payment.failed', (resp) => {
        setPaymentFailedMsg(resp?.error?.description || 'Razorpay payment failed. Please try again.');
        setIsProcessing(false);
      });
      rzp.open();
    } catch (err) {
      setErrorMessage(err.message || 'Could not initiate booking payment.');
      setIsProcessing(false);
    }
  };

  const handleMockOutcome = async (outcome) => {
    if (!createdBooking) return;
    setIsProcessing(true);
    setErrorMessage('');
    try {
      const res = await api.mockPayBooking(createdBooking.id, outcome);
      if (outcome === 'failure' || res.status === 'Cancelled') {
        setMockDialogOpen(false);
        setPaymentOrder(null);
        setCreatedBooking(null);
        setPaymentFailedMsg(
          'Demo payment failed as simulated. Your pending booking was cancelled and the seats were released back to the map.'
        );
        return;
      }
      handleCompleteBookingFlow(createdBooking.id, res);
    } catch (err) {
      setMockDialogOpen(false);
      setPaymentFailedMsg(err.message || 'Demo payment processing failed.');
    } finally {
      setIsProcessing(false);
    }
  };

  // Show Flagged Late Payment Refund Notice screen
  if (flaggedRefundMsg) {
    return (
      <div className="container" style={{ padding: '64px 24px', maxWidth: '640px' }}>
        <div className="card" style={{ padding: '36px 28px', textAlign: 'center' }}>
          <div className="badge-pill badge-warning" style={{ marginBottom: '12px' }}>
            Payment Flagged for Refund Review
          </div>
          <h1 style={{ fontSize: '1.65rem', marginBottom: '10px' }}>Hold expired before payment completed</h1>
          <p style={{ color: 'var(--text-muted)', marginBottom: '22px' }}>{flaggedRefundMsg}</p>
          <div style={{ display: 'flex', justifyContent: 'center', gap: '12px', flexWrap: 'wrap' }}>
            <Link to="/my-bookings" onClick={clearBooking} className="btn-navy">
              View My Bookings & Refunds
            </Link>
            <Link to="/movies" onClick={clearBooking} className="btn-outline">
              Browse Movies
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{ paddingBottom: '80px' }}>
      <BookingStepper currentStep={3} />

      {/* Header & Countdown */}
      <div
        className="container"
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '16px',
          marginBottom: '24px',
        }}
      >
        <div>
          <button
            type="button"
            onClick={handleBackToSeats}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '0.84rem',
              fontWeight: 600,
              color: 'var(--teal-primary)',
              marginBottom: '8px',
            }}
          >
            <ArrowLeft size={15} />
            <span>Change seats (releases current hold)</span>
          </button>
          <h1 style={{ fontSize: '2rem', fontWeight: 800, marginBottom: '6px' }}>One last step to movie night.</h1>
          <p style={{ fontSize: '0.92rem', color: 'var(--text-muted)' }}>
            Review your details and pay securely. Your seats ({seatsSummary}) are reserved.
          </p>
        </div>

        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            background: holdSecondsRemaining <= 60 ? 'var(--danger-soft)' : 'var(--warning-soft)',
            border: `1px solid ${holdSecondsRemaining <= 60 ? 'var(--danger-border)' : 'var(--warning-border)'}`,
            color: holdSecondsRemaining <= 60 ? 'var(--danger-text)' : 'var(--warning-text)',
            padding: '8px 16px',
            borderRadius: 'var(--radius-md)',
            fontSize: '0.86rem',
            fontWeight: 600,
          }}
        >
          <Clock size={16} />
          <span>Seats held for {formattedTimer()}</span>
        </div>
      </div>

      {/* Payment Failed / Error Alerts */}
      {paymentFailedMsg && (
        <div className="container" style={{ marginBottom: '20px' }}>
          <div
            role="alert"
            className="card"
            style={{
              padding: '20px 24px',
              background: 'var(--danger-soft)',
              border: '1px solid var(--danger-border)',
              color: 'var(--danger-text)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '14px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', flex: 1 }}>
              <XCircle size={20} style={{ flexShrink: 0, marginTop: '2px' }} />
              <div>
                <div style={{ fontWeight: 700, marginBottom: '2px' }}>Payment Failed</div>
                <div style={{ fontSize: '0.88rem' }}>{paymentFailedMsg}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => navigate(`/booking/seats/${selectedShow.id}`)}
              className="btn-navy"
              style={{ fontSize: '0.86rem' }}
            >
              <RotateCcw size={15} />
              <span>Return to seat map & retry</span>
            </button>
          </div>
        </div>
      )}

      {errorMessage && (
        <div className="container" style={{ marginBottom: '20px' }}>
          <div
            role="alert"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              padding: '12px 16px',
              borderRadius: 'var(--radius-md)',
              background: 'var(--danger-soft)',
              border: '1px solid var(--danger-border)',
              color: 'var(--danger-text)',
              fontSize: '0.9rem',
            }}
          >
            <AlertCircle size={18} />
            <span>{errorMessage}</span>
          </div>
        </div>
      )}

      {/* Main Workspace */}
      <div className="container">
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 390px', gap: '32px', alignItems: 'start' }}>
          {/* Left Column */}
          <div>
            {/* Contact Details */}
            <div className="card" style={{ padding: '24px', marginBottom: '20px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px', flexWrap: 'wrap', gap: '8px' }}>
                <h3 style={{ fontSize: '1.12rem', fontWeight: 700 }}>Contact details</h3>
                <span className="badge-pill badge-teal">Signed in as {user?.full_name}</span>
              </div>
              <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)', marginBottom: '18px' }}>
                Your digital e-ticket and booking reference will be linked to these details.
              </p>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
                <div>
                  <label htmlFor="checkout-email" style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '6px' }}>
                    Email address
                  </label>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      border: '1px solid var(--border-medium)',
                      borderRadius: 'var(--radius-md)',
                      padding: '10px 14px',
                      background: 'var(--bg-card)',
                    }}
                  >
                    <input
                      id="checkout-email"
                      type="email"
                      required
                      disabled={Boolean(createdBooking)}
                      value={contactEmail}
                      onChange={(e) => setContactEmail(e.target.value)}
                      style={{ border: 'none', outline: 'none', background: 'transparent', fontSize: '0.88rem', width: '100%' }}
                    />
                    <Mail size={16} color="var(--text-muted)" />
                  </div>
                </div>

                <div>
                  <label htmlFor="checkout-mobile" style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '6px' }}>
                    Mobile number
                  </label>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      border: '1px solid var(--border-medium)',
                      borderRadius: 'var(--radius-md)',
                      padding: '10px 14px',
                      background: 'var(--bg-card)',
                    }}
                  >
                    <input
                      id="checkout-mobile"
                      type="tel"
                      disabled={Boolean(createdBooking)}
                      value={contactMobile}
                      onChange={(e) => setContactMobile(e.target.value)}
                      placeholder="+919876543210"
                      style={{ border: 'none', outline: 'none', background: 'transparent', fontSize: '0.88rem', width: '100%' }}
                    />
                    <Phone size={16} color="var(--text-muted)" />
                  </div>
                </div>
              </div>
            </div>

            {/* Payment Method */}
            <div className="card" style={{ padding: '24px', marginBottom: '20px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '18px' }}>
                <h3 style={{ fontSize: '1.12rem', fontWeight: 700 }}>Payment method</h3>
                <span style={{ display: 'flex', alignItems: 'center', gap: '5px', color: 'var(--teal-primary)', fontSize: '0.78rem', fontWeight: 600 }}>
                  <ShieldCheck size={15} />
                  <span>Server-verified checkout</span>
                </span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '12px', marginBottom: '20px' }}>
                <button
                  type="button"
                  disabled={Boolean(createdBooking)}
                  onClick={() => setPaymentMethod('upi')}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '12px 16px',
                    borderRadius: 'var(--radius-md)',
                    border: paymentMethod === 'upi' ? '1.5px solid var(--teal-primary)' : '1px solid var(--border-subtle)',
                    background: paymentMethod === 'upi' ? 'var(--teal-soft)' : 'var(--bg-card)',
                    color: paymentMethod === 'upi' ? 'var(--teal-primary)' : 'var(--text-main)',
                    fontWeight: 600,
                    fontSize: '0.88rem',
                  }}
                >
                  <span>UPI</span>
                  {paymentMethod === 'upi' && <Check size={16} color="var(--teal-primary)" />}
                </button>

                <button
                  type="button"
                  disabled={Boolean(createdBooking)}
                  onClick={() => setPaymentMethod('card')}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '12px 16px',
                    borderRadius: 'var(--radius-md)',
                    border: paymentMethod === 'card' ? '1.5px solid var(--teal-primary)' : '1px solid var(--border-subtle)',
                    background: paymentMethod === 'card' ? 'var(--teal-soft)' : 'var(--bg-card)',
                    color: paymentMethod === 'card' ? 'var(--teal-primary)' : 'var(--text-main)',
                    fontWeight: 500,
                    fontSize: '0.86rem',
                  }}
                >
                  <CreditCard size={16} />
                  <span>Card</span>
                </button>

                <button
                  type="button"
                  disabled={Boolean(createdBooking)}
                  onClick={() => setPaymentMethod('netbanking')}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '12px 16px',
                    borderRadius: 'var(--radius-md)',
                    border: paymentMethod === 'netbanking' ? '1.5px solid var(--teal-primary)' : '1px solid var(--border-subtle)',
                    background: paymentMethod === 'netbanking' ? 'var(--teal-soft)' : 'var(--bg-card)',
                    color: paymentMethod === 'netbanking' ? 'var(--teal-primary)' : 'var(--text-main)',
                    fontWeight: 500,
                    fontSize: '0.86rem',
                  }}
                >
                  <Building2 size={16} />
                  <span>Net banking</span>
                </button>
              </div>

              {paymentMethod === 'upi' && (
                <div style={{ marginBottom: '20px' }}>
                  <label htmlFor="checkout-upi" style={{ display: 'block', fontSize: '0.82rem', fontWeight: 600, marginBottom: '6px' }}>
                    UPI ID (optional)
                  </label>
                  <input
                    id="checkout-upi"
                    type="text"
                    disabled={Boolean(createdBooking)}
                    value={upiId}
                    onChange={(e) => setUpiId(e.target.value)}
                    placeholder="username@okhdfcbank"
                    style={{
                      width: '100%',
                      border: '1px solid var(--border-medium)',
                      borderRadius: 'var(--radius-md)',
                      padding: '10px 14px',
                      fontSize: '0.9rem',
                      background: 'var(--bg-card)',
                    }}
                  />
                </div>
              )}

              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', paddingTop: '16px', borderTop: '1px solid var(--border-subtle)', marginBottom: '20px' }}>
                <input
                  type="checkbox"
                  id="agree-terms"
                  checked={agreeTerms}
                  onChange={(e) => setAgreeTerms(e.target.checked)}
                  style={{ marginTop: '3px', accentColor: 'var(--teal-primary)' }}
                />
                <label htmlFor="agree-terms" style={{ fontSize: '0.82rem', color: 'var(--text-muted)', lineHeight: 1.45, cursor: 'pointer' }}>
                  I agree to the booking terms and cancellation policy. Convenience fees and GST are non-refundable.
                </label>
              </div>

              <button
                type="button"
                onClick={handlePayAndConfirm}
                disabled={isProcessing || Boolean(paymentFailedMsg)}
                className="btn-navy"
                style={{ width: '100%', padding: '13px', fontSize: '0.96rem', marginBottom: '12px' }}
              >
                <Lock size={16} />
                <span>
                  {isProcessing
                    ? 'Preparing payment…'
                    : `Pay ${formatINR(activeBookingTotals.total, { alwaysShowPaise: true })} & confirm booking`}
                </span>
              </button>

              <div style={{ textAlign: 'center', fontSize: '0.76rem', color: 'var(--text-dim)' }}>
                Server-computed pricing · Supports Razorpay Checkout & Demo Mode
              </div>
            </div>
          </div>

          {/* Right Column: Authoritative Summary & Promo Code */}
          <div style={{ position: 'sticky', top: '96px' }}>
            <div className="card" style={{ padding: '24px', marginBottom: '20px' }}>
              <h3 style={{ fontSize: '1.25rem', fontWeight: 800, marginBottom: '16px' }}>Booking summary</h3>

              <div style={{ display: 'flex', gap: '14px', paddingBottom: '16px', borderBottom: '1px solid var(--border-subtle)', marginBottom: '16px' }}>
                {selectedMovie?.poster_url ? (
                  <img
                    src={selectedMovie.poster_url}
                    alt={selectedMovie.title}
                    style={{ width: '64px', height: '84px', borderRadius: 'var(--radius-sm)', objectFit: 'cover' }}
                  />
                ) : (
                  <div style={{ width: '64px', height: '84px', borderRadius: 'var(--radius-sm)', background: 'var(--bg-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Film size={22} color="var(--text-dim)" />
                  </div>
                )}
                <div>
                  <h4 style={{ fontSize: '1.05rem', fontWeight: 700, marginBottom: '4px' }}>{selectedMovie?.title || 'Show'}</h4>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: '8px' }}>
                    {[selectedMovie?.certification, selectedShow.language || selectedMovie?.language, selectedMovie?.duration_minutes ? formatDuration(selectedMovie.duration_minutes) : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                  {selectedShow.screen?.screen_format && (
                    <span className="badge-pill badge-teal">{selectedShow.screen.screen_format}</span>
                  )}
                </div>
              </div>

              <div style={{ fontSize: '0.86rem', lineHeight: 1.5, paddingBottom: '16px', borderBottom: '1px solid var(--border-subtle)', marginBottom: '16px' }}>
                <div style={{ fontWeight: 700 }}>{selectedShow.screen?.theater?.name || 'SmartTheater Cinema'}</div>
                {selectedShow.screen && (
                  <div style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>
                    {selectedShow.screen.theater?.location} · Screen {String(selectedShow.screen.screen_number).padStart(2, '0')}
                  </div>
                )}
                <div style={{ marginTop: '6px', fontWeight: 600 }}>
                  {formatISTDate(selectedShow.show_datetime)} · {formatISTTime(selectedShow.show_datetime)}
                </div>
                <div style={{ color: 'var(--teal-primary)', fontWeight: 600, marginTop: '4px' }}>
                  Seats ({selectedSeats.length}): {seatsSummary}
                </div>
              </div>

              <div style={{ fontSize: '0.86rem', lineHeight: 1.8, paddingBottom: '16px', borderBottom: '1px solid var(--border-subtle)', marginBottom: '16px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Tickets ({selectedSeats.length})</span>
                  <span style={{ fontWeight: 600 }}>{formatINR(activeBookingTotals.tickets, { alwaysShowPaise: true })}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Convenience fee</span>
                  <span style={{ fontWeight: 600 }}>{formatINR(activeBookingTotals.fee, { alwaysShowPaise: true })}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-muted)' }}>GST on fee</span>
                  <span style={{ fontWeight: 600 }}>{formatINR(activeBookingTotals.gst, { alwaysShowPaise: true })}</span>
                </div>
                {activeBookingTotals.discount > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--success-text)' }}>
                    <span>Promo discount</span>
                    <span style={{ fontWeight: 700 }}>−{formatINR(activeBookingTotals.discount, { alwaysShowPaise: true })}</span>
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '1.05rem', fontWeight: 700 }}>Total payable</span>
                <span style={{ fontSize: '1.45rem', fontWeight: 800 }}>
                  {formatINR(activeBookingTotals.total, { alwaysShowPaise: true })}
                </span>
              </div>
            </div>

            {/* Server-Validated Promo Code Input */}
            <div className="card" style={{ padding: '20px', marginBottom: '16px' }}>
              <label htmlFor="promo-code-input" style={{ display: 'block', fontSize: '0.9rem', fontWeight: 700, marginBottom: '8px' }}>
                Promo code (validated by server)
              </label>
              <input
                id="promo-code-input"
                type="text"
                disabled={Boolean(createdBooking)}
                placeholder="e.g. SMART50 or WELCOME20"
                value={promoCode}
                onChange={(e) => setPromoCode(e.target.value)}
                style={{
                  width: '100%',
                  border: '1px solid var(--border-medium)',
                  borderRadius: 'var(--radius-md)',
                  padding: '9px 12px',
                  fontSize: '0.86rem',
                  background: 'var(--bg-card)',
                }}
              />
              <div style={{ fontSize: '0.76rem', color: 'var(--text-dim)', marginTop: '6px' }}>
                Discounts are validated and applied by the backend when creating your booking.
              </div>
            </div>

            <Link
              to="/support"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                fontSize: '0.84rem',
                color: 'var(--teal-primary)',
                fontWeight: 600,
                padding: '8px',
              }}
            >
              <Headphones size={15} />
              <span>Payment trouble? Contact support</span>
            </Link>
          </div>
        </div>
      </div>

      {/* Explicit Demo Payment Modal (payment_mode === "mock") */}
      {mockDialogOpen && paymentOrder && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="demo-pay-title"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.7)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px',
            zIndex: 500,
          }}
        >
          <div className="card" style={{ maxWidth: '440px', width: '100%', padding: '28px' }}>
            <span className="badge-pill badge-warning" style={{ marginBottom: '12px' }}>
              Demo payment
            </span>
            <h2 id="demo-pay-title" style={{ fontSize: '1.35rem', marginBottom: '8px' }}>
              Demo payment gateway
            </h2>
            <p style={{ fontSize: '0.88rem', color: 'var(--text-muted)', marginBottom: '18px' }}>
              Mock payments are active on this server. Choose an outcome for booking{' '}
              <strong>{createdBooking?.reference}</strong> ({formatINR(paymentOrder.amount, { alwaysShowPaise: true })}).
            </p>

            <div style={{ background: 'var(--bg-secondary)', padding: '12px 14px', borderRadius: 'var(--radius-md)', fontSize: '0.82rem', marginBottom: '20px' }}>
              <div>Order ID: <code>{paymentOrder.razorpay_order_id}</code></div>
              <div>Mode: <strong>{paymentOrder.payment_mode}</strong></div>
            </div>

            <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
              <button
                type="button"
                disabled={isProcessing}
                onClick={() => handleMockOutcome('success')}
                className="btn-navy"
                style={{ flex: 1, background: 'var(--teal-primary)' }}
              >
                <CheckCircle2 size={16} />
                <span>{isProcessing ? 'Processing…' : 'Simulate Success'}</span>
              </button>

              <button
                type="button"
                disabled={isProcessing}
                onClick={() => handleMockOutcome('failure')}
                className="btn-outline"
                style={{ flex: 1, borderColor: 'var(--danger-border)', color: 'var(--danger-text)' }}
              >
                <XCircle size={16} />
                <span>Simulate Failure</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
