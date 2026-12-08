import React from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Clock, RotateCcw, ArrowLeft } from 'lucide-react';
import { useBooking } from '../contexts/BookingContext';

export default function HoldExpiredPage({ showId: propShowId = null }) {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const { selectedShow, clearHoldExpired, setSelectedSeats } = useBooking();

  const targetShowId =
    propShowId ||
    searchParams.get('showId') ||
    location.state?.showId ||
    selectedShow?.id ||
    null;

  const handleBackToSeats = () => {
    clearHoldExpired();
    setSelectedSeats([]);
  };

  return (
    <div className="container" style={{ padding: '72px 24px', maxWidth: '600px' }}>
      <div className="card" style={{ padding: '40px 32px', textAlign: 'center' }}>
        <div
          style={{
            width: '60px',
            height: '60px',
            borderRadius: '50%',
            background: 'var(--warning-soft)',
            border: '1px solid var(--warning-border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 20px',
          }}
        >
          <Clock size={30} color="var(--warning)" />
        </div>

        <div className="badge-pill badge-warning" style={{ marginBottom: '12px' }}>
          Seat Hold Expired
        </div>

        <h1 style={{ fontSize: '1.75rem', marginBottom: '10px' }}>
          Your 10-minute seat reservation timed out
        </h1>

        <p style={{ color: 'var(--text-muted)', fontSize: '0.95rem', marginBottom: '26px' }}>
          Unconfirmed seat holds are automatically released so other moviegoers can book them. Return to the seat map to check live availability and pick seats again.
        </p>

        <div style={{ display: 'flex', justifyContent: 'center', gap: '12px', flexWrap: 'wrap' }}>
          {targetShowId ? (
            <Link to={`/booking/seats/${targetShowId}`} onClick={handleBackToSeats} className="btn-navy">
              <RotateCcw size={16} />
              <span>Return to seat map</span>
            </Link>
          ) : (
            <Link to="/movies" onClick={handleBackToSeats} className="btn-navy">
              <ArrowLeft size={16} />
              <span>Browse movies</span>
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

