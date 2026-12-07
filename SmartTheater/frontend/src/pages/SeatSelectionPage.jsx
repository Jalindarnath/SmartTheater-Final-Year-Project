import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useLocation, useNavigate, useParams, Link } from 'react-router-dom';
import { api } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { useBooking } from '../contexts/BookingContext';
import BookingStepper from '../components/BookingStepper';
import {
  SEAT_STATES,
  formatINR,
  formatISTDate,
  formatISTTime,
  formatDuration,
} from '../utils/formatters';
import {
  ShieldCheck,
  Info,
  ArrowRight,
  ArrowLeft,
  AlertCircle,
  RefreshCw,
  Accessibility,
  Film,
} from 'lucide-react';

const SEAT_VISUALS = {
  [SEAT_STATES.AVAILABLE]: {
    bg: 'var(--seat-avail-bg)',
    border: 'var(--seat-avail-border)',
    text: 'var(--seat-avail-text)',
    label: 'Available',
  },
  [SEAT_STATES.LOCKED_TEMPORARY]: {
    bg: 'var(--warning-soft)',
    border: 'var(--warning-border)',
    text: 'var(--warning-text)',
    label: 'Locked_Temporary',
  },
  [SEAT_STATES.BOOKING_PENDING]: {
    bg: 'var(--info-soft)',
    border: 'var(--info-border)',
    text: 'var(--info-text)',
    label: 'Booking_Pending',
  },
  [SEAT_STATES.BOOKED]: {
    bg: 'var(--seat-booked-bg)',
    border: 'var(--seat-booked-border)',
    text: 'var(--seat-booked-text)',
    label: 'Booked',
  },
  [SEAT_STATES.MAINTENANCE_BLOCKED]: {
    bg: 'var(--danger-soft)',
    border: 'var(--danger-border)',
    text: 'var(--danger-text)',
    label: 'Maintenance_Blocked',
  },
};

export default function SeatSelectionPage() {
  const { showId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const {
    selectedMovie,
    setSelectedMovie,
    selectedShow,
    setSelectedShow,
    selectedSeats,
    setSelectedSeats,
    toggleSeat,
    activeLock,
    hasPaymentOrder,
    acquireSeatLocks,
    releaseActiveLock,
    clearHoldExpired,
    ticketSubtotal,
    convenienceFee,
    gstOnFee,
    totalAmount,
  } = useBooking();

  const [seats, setSeats] = useState([]);
  const [loadingSeats, setLoadingSeats] = useState(true);
  const [locking, setLocking] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [conflictSeats, setConflictSeats] = useState([]);
  const [serviceUnavailable, setServiceUnavailable] = useState(false);
  const [limitWarning, setLimitWarning] = useState('');

  const loadSeatMap = useCallback(async () => {
    if (!showId) return;
    setLoadingSeats(true);
    setErrorMessage('');
    try {
      const list = await api.getShowSeats(showId);
      const seatRows = Array.isArray(list) ? list : [];
      setSeats(seatRows);
      setServiceUnavailable(false);

      // Reconcile any client-selected seats that are no longer Available
      const byId = new Map(seatRows.map((s) => [s.id, s]));
      setSelectedSeats((prev) =>
        prev.filter((sel) => {
          const fresh = byId.get(sel.id);
          return fresh && fresh.status === SEAT_STATES.AVAILABLE;
        })
      );
    } catch (err) {
      if (err.status === 503) {
        setServiceUnavailable(true);
      }
      setErrorMessage(err.message || 'Unable to load seat map for this show.');
    } finally {
      setLoadingSeats(false);
    }
  }, [showId, setSelectedSeats]);

  // If arriving cleanly back on seat selection with an old unpromoted lock, release it
  useEffect(() => {
    clearHoldExpired();
    if (activeLock && !hasPaymentOrder) {
      releaseActiveLock().then(() => {
        loadSeatMap();
      });
    } else {
      loadSeatMap();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showId]);

  // Hydrate movie/show context if user directly loaded or refreshed /booking/seats/:showId
  useEffect(() => {
    let active = true;
    async function hydrateShowContext() {
      if (selectedShow?.id === showId && selectedMovie) return;
      try {
        const moviesList = await api.getMovies({ page_size: 50 });
        for (const m of Array.isArray(moviesList) ? moviesList : []) {
          const showsForMovie = await api.getMovieShows(m.id);
          const match = (Array.isArray(showsForMovie) ? showsForMovie : []).find((s) => s.id === showId);
          if (match && active) {
            setSelectedMovie(m);
            setSelectedShow(match);
            break;
          }
        }
      } catch {
        // Non-fatal metadata hydration failure
      }
    }
    if (showId) hydrateShowContext();
    return () => {
      active = false;
    };
  }, [showId, selectedShow?.id, selectedMovie, setSelectedMovie, setSelectedShow]);

  // Group seats by tier (standard vs premium) and row_label
  const { standardRows, premiumRows, standardPrice, premiumPrice } = useMemo(() => {
    const rowMap = new Map();
    let stdPrice = null;
    let premPrice = null;

    for (const s of seats) {
      if (!rowMap.has(s.row_label)) {
        rowMap.set(s.row_label, {
          row: s.row_label,
          seatType: s.seat_type,
          seats: [],
        });
      }
      rowMap.get(s.row_label).seats.push(s);
      if (s.seat_type === 'premium' && premPrice === null) premPrice = s.price;
      if (s.seat_type !== 'premium' && stdPrice === null) stdPrice = s.price;
    }

    const sortedRows = Array.from(rowMap.values())
      .sort((a, b) => a.row.localeCompare(b.row))
      .map((entry) => ({
        ...entry,
        seats: [...entry.seats].sort((a, b) => Number(a.col_number) - Number(b.col_number)),
      }));

    return {
      standardRows: sortedRows.filter((r) => r.seatType !== 'premium'),
      premiumRows: sortedRows.filter((r) => r.seatType === 'premium'),
      standardPrice: stdPrice ?? selectedShow?.standard_price ?? 0,
      premiumPrice: premPrice ?? selectedShow?.premium_price ?? 0,
    };
  }, [seats, selectedShow]);

  const selectedIds = useMemo(() => new Set(selectedSeats.map((s) => s.id)), [selectedSeats]);

  const handleSeatClick = (seat) => {
    if (seat.status !== SEAT_STATES.AVAILABLE) return;
    setLimitWarning('');
    setConflictSeats([]);
    if (!selectedIds.has(seat.id) && selectedSeats.length >= 10) {
      setLimitWarning('You can select at most 10 seats per booking.');
      return;
    }
    toggleSeat(seat);
  };

  const handleContinue = async () => {
    if (selectedSeats.length === 0) {
      setErrorMessage('Please select at least one available seat to continue.');
      return;
    }
    if (!user) {
      navigate('/login', { state: { from: location } });
      return;
    }

    setLocking(true);
    setErrorMessage('');
    setConflictSeats([]);
    setServiceUnavailable(false);

    try {
      await acquireSeatLocks(showId, selectedSeats);
      navigate('/booking/checkout');
    } catch (err) {
      if (err.status === 409) {
        const taken = Array.isArray(err.details?.unavailable_seats) ? err.details.unavailable_seats : [];
        setConflictSeats(taken);
        const takenIds = new Set(taken.map((t) => t.seat_id));
        if (takenIds.size > 0) {
          setSelectedSeats((prev) => prev.filter((s) => !takenIds.has(s.id)));
        }
        setErrorMessage(
          taken.length > 0
            ? `Some seats were just claimed: ${taken.map((t) => `${t.seat_label} (${t.status})`).join(', ')}. Live map updated.`
            : err.message || 'One or more selected seats are no longer available.'
        );
        await loadSeatMap();
      } else if (err.status === 503) {
        setServiceUnavailable(true);
        setErrorMessage(err.message || 'Seat locking service (Redis) is temporarily unavailable. Please try again.');
      } else {
        setErrorMessage(err.message || 'Could not acquire seat hold.');
      }
    } finally {
      setLocking(false);
    }
  };

  const handleBack = async () => {
    await releaseActiveLock();
    if (selectedMovie?.id) {
      navigate(`/movie/${selectedMovie.id}`);
    } else {
      navigate('/movies');
    }
  };

  const renderRowGroup = (rowList, tierHeading) => {
    if (!rowList.length) return null;
    return (
      <div style={{ marginBottom: '26px' }}>
        <div
          style={{
            textAlign: 'center',
            fontSize: '0.72rem',
            fontWeight: 700,
            letterSpacing: '0.06em',
            color: 'var(--text-dim)',
            marginBottom: '12px',
          }}
        >
          {tierHeading}
        </div>

        {rowList.map(({ row, seats: rowSeats }) => (
          <div
            key={row}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              marginBottom: '8px',
              flexWrap: 'wrap',
            }}
          >
            <span style={{ width: '20px', fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-muted)', textAlign: 'right' }}>
              {row}
            </span>

            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'center' }}>
              {rowSeats.map((seat, idx) => {
                const isSelected = selectedIds.has(seat.id);
                const isAvail = seat.status === SEAT_STATES.AVAILABLE;
                const vis = SEAT_VISUALS[seat.status] || SEAT_VISUALS[SEAT_STATES.BOOKED];
                const addAisleGap = rowSeats.length >= 8 && (idx === 2 || idx === rowSeats.length - 3);

                return (
                  <React.Fragment key={seat.id}>
                    <button
                      type="button"
                      data-seat-id={seat.id}
                      data-seat-label={seat.seat_label}
                      data-seat-status={seat.status}
                      aria-label={`Seat ${seat.seat_label} - ${isSelected ? 'Selected' : seat.status}${seat.is_accessible ? ' (Wheelchair accessible)' : ''}`}
                      title={`${seat.seat_label} · ${isSelected ? 'Selected' : seat.status} · ${formatINR(seat.price)}${seat.is_accessible ? ' · Accessible' : ''}`}
                      disabled={!isAvail}
                      onClick={() => handleSeatClick(seat)}
                      style={{
                        width: '30px',
                        height: '30px',
                        borderRadius: '5px',
                        fontSize: '0.72rem',
                        fontWeight: 600,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        position: 'relative',
                        background: isSelected ? 'var(--seat-selected-bg)' : vis.bg,
                        color: isSelected ? 'var(--seat-selected-text)' : vis.text,
                        border: isSelected ? '1px solid var(--seat-selected-border)' : `1px solid ${vis.border}`,
                        cursor: isAvail ? 'pointer' : 'not-allowed',
                      }}
                    >
                      {seat.status === SEAT_STATES.MAINTENANCE_BLOCKED ? '×' : seat.col_number}
                      {seat.is_accessible && (
                        <Accessibility
                          size={9}
                          style={{ position: 'absolute', bottom: '1px', right: '1px', opacity: 0.75 }}
                        />
                      )}
                    </button>
                    {addAisleGap && <div style={{ width: '16px' }} />}
                  </React.Fragment>
                );
              })}
            </div>

            <span style={{ width: '20px', fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-muted)' }}>
              {row}
            </span>
          </div>
        ))}
      </div>
    );
  };

  const seatsSummary = selectedSeats.length > 0 ? selectedSeats.map((s) => s.seat_label).join(', ') : 'None selected';

  return (
    <div style={{ paddingBottom: '70px' }}>
      <BookingStepper currentStep={2} />

      {/* Header */}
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
            onClick={handleBack}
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
            <span>Back to showtimes</span>
          </button>
          <h1 style={{ fontSize: '2rem', fontWeight: 800, marginBottom: '6px' }}>Choose your favorite spot.</h1>
          <p style={{ fontSize: '0.92rem', color: 'var(--text-muted)' }}>
            {selectedMovie?.title || 'Showtimes'}
            {selectedShow?.screen?.theater?.name ? ` · ${selectedShow.screen.theater.name}` : ''}
            {selectedShow?.show_datetime ? ` · ${formatISTDate(selectedShow.show_datetime)} · ${formatISTTime(selectedShow.show_datetime)}` : ''}
          </p>
        </div>

        <button type="button" onClick={loadSeatMap} disabled={loadingSeats} className="btn-outline" style={{ fontSize: '0.84rem', padding: '8px 14px' }}>
          <RefreshCw size={15} />
          <span>{loadingSeats ? 'Refreshing…' : 'Refresh availability'}</span>
        </button>
      </div>

      {/* Banners (409 conflict / 503 Redis unavailable / limit warning) */}
      {(errorMessage || limitWarning) && (
        <div className="container" style={{ marginBottom: '20px' }}>
          <div
            role="alert"
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              justifyContent: 'space-between',
              gap: '12px',
              padding: '14px 18px',
              borderRadius: 'var(--radius-md)',
              background: serviceUnavailable ? 'var(--warning-soft)' : 'var(--danger-soft)',
              border: `1px solid ${serviceUnavailable ? 'var(--warning-border)' : 'var(--danger-border)'}`,
              color: serviceUnavailable ? 'var(--warning-text)' : 'var(--danger-text)',
              fontSize: '0.9rem',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
              <AlertCircle size={18} style={{ flexShrink: 0, marginTop: '2px' }} />
              <div>
                <div>{errorMessage || limitWarning}</div>
                {conflictSeats.length > 0 && (
                  <div style={{ fontSize: '0.82rem', marginTop: '4px' }}>
                    Taken seats: {conflictSeats.map((c) => `${c.seat_label} (${c.status})`).join(', ')}
                  </div>
                )}
              </div>
            </div>
            <button type="button" className="btn-outline" onClick={loadSeatMap} style={{ padding: '6px 12px', fontSize: '0.8rem' }}>
              Reload map
            </button>
          </div>
        </div>
      )}

      {/* Main 2-column grid */}
      <div className="container">
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 380px', gap: '32px', alignItems: 'start' }}>
          {/* Left: Seat Map */}
          <div className="card" style={{ padding: '28px 24px', overflowX: 'auto' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '16px',
                marginBottom: '28px',
                paddingBottom: '16px',
                borderBottom: '1px solid var(--border-subtle)',
              }}
            >
              <div style={{ fontWeight: 700, fontSize: '0.95rem' }}>
                {selectedShow?.screen
                  ? `Screen ${String(selectedShow.screen.screen_number).padStart(2, '0')} · ${selectedShow.screen.screen_format || '2D'}`
                  : 'Auditorium Seat Map'}
              </div>

              {/* Legend covering Selected + all 5 canonical backend seat states */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap', fontSize: '0.78rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <div style={{ width: '14px', height: '14px', borderRadius: '3px', border: '1px solid var(--seat-avail-border)', background: 'var(--seat-avail-bg)' }} />
                  <span style={{ color: 'var(--text-muted)' }}>Available</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <div style={{ width: '14px', height: '14px', borderRadius: '3px', background: 'var(--seat-selected-bg)' }} />
                  <span style={{ color: 'var(--text-main)', fontWeight: 600 }}>Selected</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <div style={{ width: '14px', height: '14px', borderRadius: '3px', border: '1px solid var(--warning-border)', background: 'var(--warning-soft)' }} />
                  <span style={{ color: 'var(--warning-text)' }}>Locked_Temporary</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <div style={{ width: '14px', height: '14px', borderRadius: '3px', border: '1px solid var(--info-border)', background: 'var(--info-soft)' }} />
                  <span style={{ color: 'var(--info-text)' }}>Booking_Pending</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <div style={{ width: '14px', height: '14px', borderRadius: '3px', background: 'var(--seat-booked-bg)' }} />
                  <span style={{ color: 'var(--text-muted)' }}>Booked</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <div style={{ width: '14px', height: '14px', borderRadius: '3px', border: '1px solid var(--danger-border)', background: 'var(--danger-soft)' }} />
                  <span style={{ color: 'var(--danger-text)' }}>Maintenance_Blocked</span>
                </div>
              </div>
            </div>

            {/* Curved Screen Arc */}
            <div style={{ textAlign: 'center', marginBottom: '34px' }}>
              <svg width="100%" height="36" viewBox="0 0 600 40" fill="none" style={{ maxWidth: '500px', margin: '0 auto' }}>
                <path d="M 20 30 Q 300 0 580 30" stroke="var(--teal-primary)" strokeWidth="3" fill="none" strokeLinecap="round" />
              </svg>
              <div style={{ fontSize: '0.68rem', fontWeight: 700, letterSpacing: '0.08em', color: 'var(--teal-primary)', marginTop: '-4px' }}>
                ALL EYES THIS WAY
              </div>
            </div>

            {loadingSeats ? (
              <div style={{ padding: '48px 16px', textAlign: 'center', color: 'var(--text-muted)' }}>
                Loading live auditorium seat availability…
              </div>
            ) : seats.length === 0 ? (
              <div style={{ padding: '48px 16px', textAlign: 'center', color: 'var(--text-muted)' }}>
                <p style={{ marginBottom: '14px' }}>No seats configured or show was not found.</p>
                <Link to="/movies" className="btn-navy">
                  Browse movies
                </Link>
              </div>
            ) : (
              <>
                {renderRowGroup(standardRows, `STANDARD · ${formatINR(standardPrice)}`)}
                {renderRowGroup(premiumRows, `PREMIUM · ${formatINR(premiumPrice)}`)}
              </>
            )}

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                fontSize: '0.8rem',
                color: 'var(--text-muted)',
                marginTop: '24px',
                paddingTop: '16px',
                borderTop: '1px solid var(--border-subtle)',
              }}
            >
              <Info size={14} />
              <span>Selecting Continue locks your seats atomically for 10 minutes while you complete checkout.</span>
            </div>
          </div>

          {/* Right: Summary Sidebar */}
          <div style={{ position: 'sticky', top: '96px' }}>
            <div className="card" style={{ padding: '24px' }}>
              <h3 style={{ fontSize: '1.25rem', fontWeight: 800, marginBottom: '16px' }}>Your evening, reserved.</h3>

              <div
                style={{
                  display: 'flex',
                  gap: '14px',
                  paddingBottom: '16px',
                  borderBottom: '1px solid var(--border-subtle)',
                  marginBottom: '16px',
                }}
              >
                {selectedMovie?.poster_url ? (
                  <img
                    src={selectedMovie.poster_url}
                    alt={selectedMovie.title}
                    style={{ width: '64px', height: '84px', borderRadius: 'var(--radius-sm)', objectFit: 'cover' }}
                  />
                ) : (
                  <div
                    style={{
                      width: '64px',
                      height: '84px',
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--bg-secondary)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Film size={22} color="var(--text-dim)" />
                  </div>
                )}
                <div>
                  <h4 style={{ fontSize: '1.05rem', fontWeight: 700, marginBottom: '4px' }}>
                    {selectedMovie?.title || 'Selected Screening'}
                  </h4>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: '8px' }}>
                    {[
                      selectedMovie?.certification,
                      selectedShow?.language || selectedMovie?.language,
                      selectedMovie?.duration_minutes ? formatDuration(selectedMovie.duration_minutes) : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                  {selectedShow?.screen?.screen_format && (
                    <span className="badge-pill badge-teal">{selectedShow.screen.screen_format}</span>
                  )}
                </div>
              </div>

              <div
                style={{
                  fontSize: '0.86rem',
                  lineHeight: 1.5,
                  paddingBottom: '16px',
                  borderBottom: '1px solid var(--border-subtle)',
                  marginBottom: '16px',
                }}
              >
                <div style={{ fontWeight: 700 }}>{selectedShow?.screen?.theater?.name || 'SmartTheater Cinema'}</div>
                {selectedShow?.screen && (
                  <div style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>
                    {selectedShow.screen.theater?.location} · Screen {String(selectedShow.screen.screen_number).padStart(2, '0')}
                  </div>
                )}
                {selectedShow?.show_datetime && (
                  <div style={{ marginTop: '6px', fontWeight: 600 }}>
                    {formatISTDate(selectedShow.show_datetime)} · {formatISTTime(selectedShow.show_datetime)}
                  </div>
                )}
                <div style={{ color: 'var(--teal-primary)', fontWeight: 600, marginTop: '6px' }}>
                  Seats ({selectedSeats.length}): {seatsSummary}
                </div>
              </div>

              <div
                style={{
                  fontSize: '0.86rem',
                  lineHeight: 1.8,
                  paddingBottom: '16px',
                  borderBottom: '1px solid var(--border-subtle)',
                  marginBottom: '16px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Tickets ({selectedSeats.length})</span>
                  <span style={{ fontWeight: 600 }}>{formatINR(ticketSubtotal, { alwaysShowPaise: true })}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Convenience fee</span>
                  <span style={{ fontWeight: 600 }}>{formatINR(convenienceFee, { alwaysShowPaise: true })}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-muted)' }}>GST on fee (18%)</span>
                  <span style={{ fontWeight: 600 }}>{formatINR(gstOnFee, { alwaysShowPaise: true })}</span>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: '20px' }}>
                <span style={{ fontSize: '1.05rem', fontWeight: 700 }}>Estimated total</span>
                <span style={{ fontSize: '1.45rem', fontWeight: 800 }}>{formatINR(totalAmount, { alwaysShowPaise: true })}</span>
              </div>

              <button
                type="button"
                onClick={handleContinue}
                disabled={locking || selectedSeats.length === 0 || loadingSeats}
                className="btn-navy"
                style={{
                  width: '100%',
                  padding: '12px',
                  fontSize: '0.94rem',
                  marginBottom: '14px',
                  opacity: locking || selectedSeats.length === 0 ? 0.65 : 1,
                }}
              >
                <ArrowRight size={16} />
                <span>
                  {locking
                    ? 'Locking seats…'
                    : !user
                      ? 'Sign in to lock seats'
                      : `Continue to payment · ${formatINR(totalAmount, { alwaysShowPaise: true })}`}
                </span>
              </button>

              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.78rem', color: 'var(--teal-primary)', fontWeight: 600, marginBottom: '6px' }}>
                <ShieldCheck size={15} />
                <span>All-or-nothing Redis lock keeps your group seated together.</span>
              </div>
              <div style={{ fontSize: '0.74rem', color: 'var(--text-dim)', lineHeight: 1.4 }}>
                Tickets are non-transferable. Cancellation is available up to {selectedShow?.cancellation_cutoff_hours ?? 2} hours before the show.
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
