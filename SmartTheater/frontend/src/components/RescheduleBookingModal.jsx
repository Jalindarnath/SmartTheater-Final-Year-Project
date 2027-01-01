import React, { useEffect, useState } from 'react';
import { X, AlertCircle, CalendarClock } from 'lucide-react';
import { api } from '../services/api';
import { formatISTDateTime, formatINR } from '../utils/formatters';

export default function RescheduleBookingModal({ booking, onClose, onRescheduled }) {
  const [shows, setShows] = useState([]);
  const [selectedShowId, setSelectedShowId] = useState('');
  const [seats, setSeats] = useState([]);
  const [selectedSeatIds, setSelectedSeatIds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const requiredCount = booking?.items?.length || 1;

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setErrorMsg('');
      try {
        if (!booking?.theater_slug) {
          setShows([]);
          setErrorMsg('Theater storefront slug is unavailable for this booking.');
          return;
        }
        const sf = await api.getTheaterStorefront(booking.theater_slug);
        const currentShowId = booking.items?.[0]?.show_id;
        const matching = (sf.shows || []).filter(
          (sh) =>
            (booking.movie_id && sh.movie_id
              ? sh.movie_id === booking.movie_id
              : sh.movie_title === booking.movie_title) &&
            sh.id !== currentShowId &&
            (sh.available_seats == null || sh.available_seats >= requiredCount),
        );
        if (active) {
          setShows(matching);
          if (matching.length > 0) setSelectedShowId(matching[0].id);
        }
      } catch (err) {
        if (active) setErrorMsg(err.message || 'Could not load alternate showtimes.');
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => { active = false; };
  }, [booking, requiredCount]);

  useEffect(() => {
    if (!selectedShowId) { setSeats([]); return; }
    setSelectedSeatIds([]);
    api.getShowSeats(selectedShowId)
      .then((res) => setSeats(Array.isArray(res) ? res : []))
      .catch(() => setSeats([]));
  }, [selectedShowId]);

  const toggleSeat = (seat) => {
    if (seat.status !== 'Available') return;
    setSelectedSeatIds((prev) => {
      if (prev.includes(seat.id)) return prev.filter((id) => id !== seat.id);
      if (prev.length >= requiredCount) return prev;
      return [...prev, seat.id];
    });
  };

  const handleConfirm = async () => {
    setSubmitting(true);
    setErrorMsg('');
    try {
      const updated = await api.rescheduleBooking(booking.id, {
        new_show_id: selectedShowId,
        new_seat_ids: selectedSeatIds,
      });
      onRescheduled(updated);
    } catch (err) {
      setErrorMsg(err.message || 'Rescheduling failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const availableSeats = seats.filter((s) => s.status === 'Available');

  return (
    <div role="dialog" aria-modal="true" style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.65)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px', zIndex: 550 }}>
      <div className="card" style={{ maxWidth: '520px', width: '100%', padding: '24px', position: 'relative', maxHeight: '88vh', overflowY: 'auto' }}>
        <button type="button" aria-label="Close reschedule modal" onClick={onClose} style={{ position: 'absolute', top: '16px', right: '16px', color: 'var(--text-muted)' }}>
          <X size={20} />
        </button>

        <h2 style={{ fontSize: '1.25rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
          <CalendarClock size={20} color="var(--teal-primary)" />
          Reschedule Booking
        </h2>
        <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)', marginBottom: '16px' }}>
          {booking.movie_title} · Select a new show at {booking.theater_name} and choose exactly <strong>{requiredCount}</strong> seat(s).
        </p>

        {errorMsg && (
          <div role="alert" style={{ padding: '10px 12px', borderRadius: '8px', background: 'var(--danger-soft)', border: '1px solid var(--danger-border)', color: 'var(--danger-text)', fontSize: '0.84rem', display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '14px' }}>
            <AlertCircle size={16} /> <span>{errorMsg}</span>
          </div>
        )}

        {loading ? (
          <div style={{ padding: '24px 0', textAlign: 'center', color: 'var(--text-muted)' }}>Loading available shows…</div>
        ) : shows.length === 0 ? (
          <div style={{ padding: '20px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.88rem' }}>
            No other upcoming shows are available for this movie at {booking.theater_name}.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.84rem', fontWeight: 600 }}>
              New Showtime
              <select className="input-field" value={selectedShowId} onChange={(e) => setSelectedShowId(e.target.value)}>
                {shows.map((sh) => (
                  <option key={sh.id} value={sh.id}>
                    {formatISTDateTime(sh.show_datetime)} · Scr {sh.screen?.screen_number} · from {formatINR(sh.standard_price)}
                  </option>
                ))}
              </select>
            </label>

            <div>
              <div style={{ fontSize: '0.84rem', fontWeight: 600, marginBottom: '8px' }}>
                Select {requiredCount} Available Seat(s) ({selectedSeatIds.length}/{requiredCount})
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', maxHeight: '220px', overflowY: 'auto' }}>
                {availableSeats.map((seat) => {
                  const selected = selectedSeatIds.includes(seat.id);
                  const tierLabel = seat.seat_type === 'recliner' ? 'Platinum' : seat.seat_type === 'premium' ? 'Gold' : 'Silver';
                  return (
                    <button
                      key={seat.id}
                      type="button"
                      onClick={() => toggleSeat(seat)}
                      className={selected ? 'btn-navy' : 'btn-outline'}
                      style={{ padding: '5px 10px', fontSize: '0.75rem' }}
                      title={`${seat.seat_label} · ${tierLabel} · ${formatINR(seat.price)}`}
                    >
                      {seat.seat_label} ({tierLabel[0]} · {formatINR(seat.price)})
                    </button>
                  );
                })}
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
              <button type="button" className="btn-outline" onClick={onClose}>Cancel</button>
              <button
                type="button"
                disabled={submitting || selectedSeatIds.length !== requiredCount}
                onClick={handleConfirm}
                className="btn-navy"
              >
                {submitting ? 'Rescheduling…' : 'Confirm Reschedule'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
