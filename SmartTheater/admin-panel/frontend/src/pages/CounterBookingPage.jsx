import React, { useEffect, useState } from 'react';
import { Ticket, CheckCircle2, AlertCircle, RefreshCw } from 'lucide-react';
import { adminApi } from '../services/api';
import { formatISTDateTime, formatINR, SEAT_TYPE_LABELS } from '../utils/formatters';

export default function CounterBookingPage() {
  const [shows, setShows] = useState([]);
  const [selectedShowId, setSelectedShowId] = useState('');
  const [seats, setSeats] = useState([]);
  const [selectedSeatIds, setSelectedSeatIds] = useState([]);
  const [customerName, setCustomerName] = useState('');
  const [contactMobile, setContactMobile] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [discountCode, setDiscountCode] = useState('');
  const [loadingSeats, setLoadingSeats] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [receipt, setReceipt] = useState(null);

  const loadShows = async () => {
    try {
      const res = await adminApi.getShows({ is_active: true, page_size: 100 });
      setShows(res.items || []);
      if (!selectedShowId && res.items?.length) setSelectedShowId(res.items[0].id);
    } catch (err) {
      setErrorMsg(err.message || 'Could not load shows.');
    }
  };

  useEffect(() => {
    loadShows();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadSeats = async (showId) => {
    if (!showId) return;
    setLoadingSeats(true);
    setSelectedSeatIds([]);
    setErrorMsg('');
    try {
      const res = await adminApi.getShowSeats(showId);
      setSeats(Array.isArray(res) ? res : []);
    } catch (err) {
      setErrorMsg(err.message || 'Could not load seat layout.');
    } finally {
      setLoadingSeats(false);
    }
  };

  useEffect(() => {
    if (selectedShowId) loadSeats(selectedShowId);
  }, [selectedShowId]);

  const toggleSeat = (seat) => {
    if (seat.status !== 'Available' && seat.status !== 'available') return;
    setSelectedSeatIds((prev) =>
      prev.includes(seat.id) ? prev.filter((id) => id !== seat.id) : [...prev, seat.id],
    );
  };

  const selectedSeats = seats.filter((s) => selectedSeatIds.includes(s.id));
  const totalAmount = selectedSeats.reduce((sum, s) => sum + Number(s.price || 0), 0);

  const rows = seats.reduce((acc, s) => {
    if (!acc[s.row_label]) acc[s.row_label] = [];
    acc[s.row_label].push(s);
    return acc;
  }, {});

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!selectedShowId || selectedSeatIds.length === 0) {
      setErrorMsg('Please select at least one available seat.');
      return;
    }
    setSubmitting(true);
    setErrorMsg('');
    setReceipt(null);
    try {
      const res = await adminApi.createCounterBooking({
        show_id: selectedShowId,
        seat_ids: selectedSeatIds,
        customer_name: customerName.trim(),
        contact_mobile: contactMobile.trim() || undefined,
        contact_email: contactEmail.trim() || undefined,
        payment_method: paymentMethod,
        discount_code: discountCode.trim() || undefined,
      });
      setReceipt(res);
      setCustomerName('');
      setContactMobile('');
      setContactEmail('');
      setDiscountCode('');
      await loadSeats(selectedShowId);
    } catch (err) {
      setErrorMsg(err.message || 'Counter booking failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 style={{ fontSize: '1.5rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '8px', margin: 0 }}>
            <Ticket size={22} color="var(--teal-primary)" />
            Counter Box-Office Booking
          </h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.86rem', margin: '4px 0 0' }}>
            Walk-in sales instantly mark seats as <strong>Booked</strong> in the live database so online customers cannot double-book.
          </p>
        </div>
        <button type="button" className="btn-outline" onClick={() => loadSeats(selectedShowId)}>
          <RefreshCw size={14} /> Refresh Seats
        </button>
      </div>

      {receipt && (
        <div style={{ padding: '14px 16px', borderRadius: '10px', background: 'rgba(16,185,129,0.12)', border: '1px solid rgba(16,185,129,0.35)', color: '#10b981', display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.88rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700 }}>
            <CheckCircle2 size={18} />
            Counter Ticket Issued — Ref: {receipt.reference}
          </div>
          <div>
            Seats: <strong>{receipt.items?.map((i) => i.seat_label).join(', ')}</strong> · Paid: <strong>{formatINR(receipt.total_amount)}</strong> ({receipt.payment_method}) · QR Token: <code>{receipt.qr_token}</code>
          </div>
        </div>
      )}

      {errorMsg && (
        <div role="alert" style={{ padding: '12px 14px', borderRadius: '8px', background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.35)', color: '#ef4444', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.86rem' }}>
          <AlertCircle size={16} />
          <span>{errorMsg}</span>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.7fr) minmax(290px, 1fr)', gap: '18px' }}>
        <div className="card" style={{ padding: '20px' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.84rem', fontWeight: 600, marginBottom: '16px' }}>
            Select Show
            <select className="input-field" value={selectedShowId} onChange={(e) => setSelectedShowId(e.target.value)}>
              {shows.map((sh) => (
                <option key={sh.id} value={sh.id}>
                  {sh.movie_title || 'Movie'} — Screen {sh.screen?.screen_number} ({sh.screen?.theater?.name}) — {formatISTDateTime(sh.show_datetime)}
                </option>
              ))}
            </select>
          </label>

          {loadingSeats ? (
            <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>Loading live seat map…</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', overflowX: 'auto' }}>
              <div style={{ textAlign: 'center', fontSize: '0.72rem', letterSpacing: '0.2em', textTransform: 'uppercase', color: 'var(--text-muted)', padding: '6px', borderBottom: '3px solid var(--teal-primary)', marginBottom: '10px' }}>
                Screen This Way
              </div>
              {Object.keys(rows).sort().map((rowLabel) => (
                <div key={rowLabel} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <span style={{ width: '24px', fontWeight: 700, fontSize: '0.8rem', color: 'var(--text-muted)' }}>{rowLabel}</span>
                  {rows[rowLabel].sort((a, b) => a.col_number - b.col_number).map((seat) => {
                    const isAvail = seat.status === 'Available' || seat.status === 'available';
                    const isSelected = selectedSeatIds.includes(seat.id);
                    const bg = isSelected
                      ? 'var(--teal-primary)'
                      : isAvail
                        ? 'var(--bg-secondary)'
                        : 'rgba(148,163,184,0.22)';
                    return (
                      <button
                        key={seat.id}
                        type="button"
                        disabled={!isAvail}
                        title={`${seat.seat_label} · ${SEAT_TYPE_LABELS[seat.seat_type] || seat.seat_type} · ${formatINR(seat.price)} · ${seat.status}`}
                        onClick={() => toggleSeat(seat)}
                        style={{
                          width: '34px',
                          height: '30px',
                          borderRadius: '6px',
                          border: `1px solid ${isSelected ? 'var(--teal-primary)' : isAvail ? 'var(--border-subtle)' : 'transparent'}`,
                          background: bg,
                          color: isSelected ? '#fff' : isAvail ? 'var(--text-main)' : 'var(--text-dim)',
                          fontSize: '0.7rem',
                          fontWeight: 700,
                          cursor: isAvail ? 'pointer' : 'not-allowed',
                          opacity: isAvail ? 1 : 0.45,
                        }}
                      >
                        {seat.col_number}
                      </button>
                    );
                  })}
                </div>
              ))}
              <div style={{ display: 'flex', gap: '14px', fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: '12px' }}>
                <span>Available (clickable)</span>
                <span style={{ color: 'var(--teal-primary)', fontWeight: 700 }}>Selected</span>
                <span style={{ opacity: 0.55 }}>Booked / Locked / Blocked</span>
              </div>
            </div>
          )}
        </div>

        <form onSubmit={handleSubmit} className="card" style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px', alignSelf: 'start' }}>
          <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800 }}>Walk-In Customer</h3>
          <div style={{ padding: '10px 12px', borderRadius: '8px', background: 'var(--bg-secondary)', fontSize: '0.84rem' }}>
            <div>Selected Seats: <strong>{selectedSeats.length ? selectedSeats.map((s) => s.seat_label).join(', ') : 'None'}</strong></div>
            <div>Counter Total (no online fee): <strong>{formatINR(totalAmount)}</strong></div>
          </div>

          <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
            Customer Name *
            <input className="input-field" required value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Walk-in customer name" />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
            Mobile Number
            <input className="input-field" value={contactMobile} onChange={(e) => setContactMobile(e.target.value)} placeholder="+919822000000" />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
            Email (optional)
            <input className="input-field" type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} placeholder="guest@example.com" />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
            Payment Method
            <select className="input-field" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
              <option value="cash">Cash</option>
              <option value="card">Card (POS)</option>
              <option value="upi">UPI</option>
            </select>
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 600 }}>
            Promo Code (optional)
            <input className="input-field" value={discountCode} onChange={(e) => setDiscountCode(e.target.value)} placeholder="e.g., FIRST50" />
          </label>

          <button type="submit" disabled={submitting || selectedSeatIds.length === 0} className="btn-primary" style={{ marginTop: '6px' }}>
            {submitting ? 'Issuing Ticket…' : `Issue Ticket (${formatINR(totalAmount)})`}
          </button>
        </form>
      </div>
    </div>
  );
}
