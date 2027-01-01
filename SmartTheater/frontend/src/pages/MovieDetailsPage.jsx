import React, { useState, useEffect, useMemo } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { api } from '../services/api';
import MovieReviewsSection from '../components/MovieReviewsSection';
import { useBooking } from '../contexts/BookingContext';
import { useCity } from '../contexts/CityContext';
import {
  formatINR,
  formatISTDate,
  formatISTTime,
  formatDuration,
  getNextDaysIST,
  toISTDateKey,
} from '../utils/formatters';
import {
  Star,
  Play,
  MapPin,
  SlidersHorizontal,
  Ticket,
  Calendar,
  ArrowRight,
  AlertCircle,
  Film,
} from 'lucide-react';

export default function MovieDetailsPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { setSelectedMovie, setSelectedShow } = useBooking();
  const { currentCity } = useCity();

  const dateTabs = useMemo(() => getNextDaysIST(7), []);

  const [movie, setMovie] = useState(null);
  const [shows, setShows] = useState([]);
  const [selectedDateKey, setSelectedDateKey] = useState(dateTabs[0].dateKey);
  const [selectedShowId, setSelectedShowId] = useState(null);
  const [loadingMovie, setLoadingMovie] = useState(true);
  const [loadingShows, setLoadingShows] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');

  // Load movie details + discover first date with upcoming shows if today is empty
  useEffect(() => {
    let active = true;
    async function init() {
      setLoadingMovie(true);
      setErrorMessage('');
      try {
        const [movieRes, allUpcoming] = await Promise.all([
          api.getMovieDetail(id),
          api.getMovieShows(id, { city: currentCity || undefined }),
        ]);
        if (!active) return;
        setMovie(movieRes);

        const upcomingList = Array.isArray(allUpcoming) ? allUpcoming : [];
        const todayShows = upcomingList.filter((s) => toISTDateKey(s.show_datetime) === dateTabs[0].dateKey);
        if (todayShows.length === 0 && upcomingList.length > 0) {
          const firstKey = toISTDateKey(upcomingList[0].show_datetime);
          if (dateTabs.some((d) => d.dateKey === firstKey)) {
            setSelectedDateKey(firstKey);
          }
        }
      } catch (err) {
        if (active) setErrorMessage(err.message || 'Unable to load movie details.');
      } finally {
        if (active) setLoadingMovie(false);
      }
    }
    if (id) init();
    return () => {
      active = false;
    };
  }, [id, dateTabs, currentCity]);

  // Fetch shows for selected date via ?date=YYYY-MM-DD
  useEffect(() => {
    let active = true;
    async function loadShowsForDate() {
      if (!id || !selectedDateKey) return;
      setLoadingShows(true);
      try {
        const list = await api.getMovieShows(id, { date: selectedDateKey, city: currentCity || undefined });
        if (!active) return;
        const rows = Array.isArray(list) ? list : [];
        setShows(rows);
        setSelectedShowId((prev) => (rows.some((s) => s.id === prev) ? prev : rows[0]?.id || null));
      } catch (err) {
        if (active) {
          setShows([]);
          setErrorMessage(err.message || 'Could not load showtimes.');
        }
      } finally {
        if (active) setLoadingShows(false);
      }
    }
    loadShowsForDate();
    return () => {
      active = false;
    };
  }, [id, selectedDateKey, currentCity]);

  const theaterGroups = useMemo(() => {
    const groups = new Map();
    for (const show of shows) {
      const theater = show.screen?.theater || { id: show.screen_id, name: 'SmartTheater Cinema', location: '' };
      if (!groups.has(theater.id)) {
        groups.set(theater.id, { theater, items: [] });
      }
      groups.get(theater.id).items.push(show);
    }
    return Array.from(groups.values());
  }, [shows]);

  const selectedShowObj = shows.find((s) => s.id === selectedShowId) || null;

  const handleSelectSeats = () => {
    if (!movie || !selectedShowObj) return;
    setSelectedMovie(movie);
    setSelectedShow(selectedShowObj);
    navigate(`/booking/seats/${selectedShowObj.id}`);
  };

  if (loadingMovie) {
    return (
      <div className="container" style={{ padding: '48px 24px' }}>
        <div className="card" style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
          Loading movie details and showtimes…
        </div>
      </div>
    );
  }

  if (errorMessage || !movie) {
    return (
      <div className="container" style={{ padding: '48px 24px', maxWidth: '640px' }}>
        <div className="card" style={{ padding: '32px', textAlign: 'center' }}>
          <AlertCircle size={36} color="var(--danger)" style={{ margin: '0 auto 12px' }} />
          <h1 style={{ fontSize: '1.5rem', marginBottom: '8px' }}>Movie not available</h1>
          <p style={{ color: 'var(--text-muted)', marginBottom: '20px' }}>{errorMessage || 'Movie record was not found.'}</p>
          <Link to="/movies" className="btn-navy">
            Back to movies
          </Link>
        </div>
      </div>
    );
  }

  const creditsLine = [
    movie.director ? `Directed by ${movie.director}` : null,
    movie.cast ? `Starring ${movie.cast}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div style={{ paddingBottom: '70px' }}>
      {/* Breadcrumbs */}
      <div className="container" style={{ paddingTop: '20px', paddingBottom: '16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.86rem', color: 'var(--text-muted)' }}>
          <Link to="/movies">Movies</Link>
          <span>›</span>
          <span style={{ color: 'var(--text-main)', fontWeight: 600 }}>{movie.title}</span>
        </div>
      </div>

      {/* Hero Banner */}
      <div className="container">
        <div
          style={{
            borderRadius: 'var(--radius-xl)',
            overflow: 'hidden',
            background: 'var(--bg-hero)',
            backgroundImage: movie.poster_url
              ? `linear-gradient(to right, rgba(17, 28, 52, 0.98) 40%, rgba(17, 28, 52, 0.85) 65%, rgba(17, 28, 52, 0.5) 100%), url(${movie.poster_url})`
              : 'var(--bg-hero-gradient)',
            backgroundPosition: 'right center',
            backgroundSize: 'cover',
            padding: '40px',
            display: 'flex',
            alignItems: 'center',
            gap: '36px',
            flexWrap: 'wrap',
            boxShadow: 'var(--shadow-md)',
          }}
        >
          <div
            style={{
              width: '200px',
              borderRadius: 'var(--radius-lg)',
              overflow: 'hidden',
              flexShrink: 0,
              boxShadow: '0 8px 24px rgba(0, 0, 0, 0.4)',
              background: 'var(--bg-hero-subtle)',
            }}
          >
            {movie.poster_url ? (
              <img src={movie.poster_url} alt={movie.title} style={{ width: '100%', height: 'auto', display: 'block', objectFit: 'cover' }} />
            ) : (
              <div style={{ height: '270px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Film size={40} color="#64748b" />
              </div>
            )}
          </div>

          <div style={{ flex: '1 1 320px', color: '#ffffff' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px', flexWrap: 'wrap' }}>
              <span
                style={{
                  background: '#1b2a47',
                  color: '#ffffff',
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  padding: '3px 10px',
                  borderRadius: 'var(--radius-full)',
                }}
              >
                {movie.is_active ? 'NOW SHOWING' : 'UPCOMING'}
              </span>
              {movie.format && (
                <span
                  style={{
                    background: '#134e4a',
                    color: '#5eead4',
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    padding: '3px 10px',
                    borderRadius: 'var(--radius-full)',
                  }}
                >
                  {movie.format.toUpperCase()}
                </span>
              )}
            </div>

            <h1 style={{ fontSize: 'clamp(2rem, 3.8vw, 3.1rem)', fontWeight: 800, marginBottom: '10px', lineHeight: 1.1, color: '#ffffff' }}>
              {movie.title}
            </h1>

            <div style={{ fontSize: '0.94rem', color: '#cbd5e1', marginBottom: '16px' }}>
              {[movie.genre, movie.language, formatDuration(movie.duration_minutes), movie.certification]
                .filter(Boolean)
                .join(' · ')}
            </div>

            {movie.rating !== null && movie.rating !== undefined && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '18px' }}>
                <Star size={18} fill="#eab308" color="#eab308" />
                <span style={{ fontSize: '1.1rem', fontWeight: 700, color: '#ffffff' }}>{movie.rating} / 10</span>
                {movie.rating_count ? (
                  <span style={{ fontSize: '0.86rem', color: '#94a3b8' }}>({movie.rating_count} ratings)</span>
                ) : null}
              </div>
            )}

            {movie.description && (
              <p style={{ fontSize: '0.94rem', color: '#cbd5e1', lineHeight: 1.6, maxWidth: '680px', marginBottom: '14px' }}>
                {movie.description}
              </p>
            )}

            {creditsLine && <p style={{ fontSize: '0.84rem', color: '#94a3b8', marginBottom: '22px' }}>{creditsLine}</p>}

            {movie.trailer_url && (
              <a
                href={movie.trailer_url}
                target="_blank"
                rel="noreferrer"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  background: '#ffffff',
                  color: '#0f172a',
                  fontWeight: 600,
                  fontSize: '0.9rem',
                  padding: '10px 20px',
                  borderRadius: 'var(--radius-md)',
                }}
              >
                <Play size={15} fill="#0f172a" />
                <span>Watch trailer</span>
              </a>
            )}
          </div>
        </div>
      </div>

      {/* Showtimes & Selection Summary */}
      <div className="container" style={{ marginTop: '36px' }}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1fr) 360px',
            gap: '32px',
            alignItems: 'start',
          }}
        >
          {/* Left: Date Tabs + Theater Show Cards */}
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '20px' }}>
              <h2 style={{ fontSize: '1.6rem', fontWeight: 800 }}>Find your show</h2>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.86rem', color: 'var(--text-muted)' }}>
                <MapPin size={15} color="var(--teal-primary)" />
                <span>{currentCity} · All times in IST</span>
              </div>
            </div>

            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '24px' }}>
              {dateTabs.map((d) => {
                const active = selectedDateKey === d.dateKey;
                return (
                  <button
                    key={d.dateKey}
                    type="button"
                    onClick={() => setSelectedDateKey(d.dateKey)}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      width: '72px',
                      height: '76px',
                      borderRadius: 'var(--radius-md)',
                      background: active ? 'var(--teal-primary)' : 'var(--bg-card)',
                      color: active ? '#ffffff' : 'var(--text-main)',
                      border: active ? 'none' : '1px solid var(--border-subtle)',
                      boxShadow: active ? '0 4px 12px rgba(15, 118, 110, 0.25)' : 'none',
                    }}
                  >
                    <span style={{ fontSize: '0.7rem', fontWeight: 600, opacity: active ? 0.92 : 0.65, textTransform: 'uppercase' }}>
                      {d.weekday}
                    </span>
                    <span style={{ fontSize: '1.3rem', fontWeight: 800, lineHeight: 1.15 }}>{d.dayNum}</span>
                    <span style={{ fontSize: '0.68rem', fontWeight: 600, opacity: active ? 0.92 : 0.65, textTransform: 'uppercase' }}>
                      {d.monthShort}
                    </span>
                  </button>
                );
              })}
            </div>

            {loadingShows ? (
              <div className="card" style={{ padding: '32px', textAlign: 'center', color: 'var(--text-muted)' }}>
                Loading showtimes…
              </div>
            ) : theaterGroups.length === 0 ? (
              <div className="card" style={{ padding: '36px 24px', textAlign: 'center' }}>
                <Calendar size={32} color="var(--text-dim)" style={{ margin: '0 auto 10px' }} />
                <h3 style={{ fontSize: '1.15rem', marginBottom: '6px' }}>No showtimes available</h3>
                <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>
                  There are no upcoming screenings scheduled for this date. Select another date above.
                </p>
              </div>
            ) : (
              theaterGroups.map(({ theater, items }) => (
                <div key={theater.id} className="card" style={{ padding: '24px', marginBottom: '20px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px', gap: '12px' }}>
                    <div>
                      <h3 style={{ fontSize: '1.12rem', fontWeight: 700, marginBottom: '2px' }}>{theater.name}</h3>
                      <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
                        {theater.location}
                        {theater.distance_km != null ? ` · ${theater.distance_km} km away` : ''}
                      </p>
                    </div>
                    <span className="badge-pill badge-teal">
                      <Ticket size={13} />
                      <span>M-ticket</span>
                    </span>
                  </div>

                  <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', marginBottom: '14px' }}>
                    {items.map((show) => {
                      const active = selectedShowId === show.id;
                      const avail = Number(show.available_seats ?? 0);
                      const soldOut = avail <= 0;
                      const statusLabel = soldOut
                        ? 'Sold out'
                        : avail <= 15
                          ? `${avail} left`
                          : 'Available';
                      const statusColor = active
                        ? '#ffffff'
                        : soldOut
                          ? 'var(--danger-text)'
                          : avail <= 15
                            ? 'var(--warning-text)'
                            : 'var(--teal-primary)';

                      return (
                        <button
                          key={show.id}
                          type="button"
                          disabled={soldOut}
                          onClick={() => setSelectedShowId(show.id)}
                          style={{
                            padding: '9px 16px',
                            borderRadius: 'var(--radius-md)',
                            border: `1px solid ${active ? 'var(--teal-primary)' : 'var(--border-medium)'}`,
                            background: active ? 'var(--teal-primary)' : 'var(--bg-card)',
                            color: active ? '#ffffff' : 'var(--text-main)',
                            opacity: soldOut ? 0.55 : 1,
                            cursor: soldOut ? 'not-allowed' : 'pointer',
                            textAlign: 'center',
                            minWidth: '112px',
                          }}
                        >
                          <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>{formatISTTime(show.show_datetime)}</div>
                          <div style={{ fontSize: '0.7rem', fontWeight: 600, color: statusColor }}>{statusLabel}</div>
                          <div style={{ fontSize: '0.68rem', opacity: active ? 0.9 : 0.7 }}>
                            Screen {show.screen?.screen_number} · {show.screen?.screen_format || '2D'}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                    Free cancellation up to {items[0]?.cancellation_cutoff_hours ?? 2} hours before showtime
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Right: Selected Show Summary */}
          <div style={{ position: 'sticky', top: '96px' }}>
            <div className="card" style={{ padding: '24px' }}>
              <div
                style={{
                  display: 'inline-block',
                  background: 'var(--btn-navy-bg)',
                  color: 'var(--btn-navy-text)',
                  fontSize: '0.74rem',
                  fontWeight: 700,
                  padding: '4px 10px',
                  borderRadius: 'var(--radius-sm)',
                  marginBottom: '16px',
                }}
              >
                YOUR SELECTED SHOW
              </div>

              {selectedShowObj ? (
                <>
                  <h3 style={{ fontSize: '1.3rem', fontWeight: 800, marginBottom: '6px' }}>{movie.title}</h3>
                  <p style={{ fontSize: '0.86rem', color: 'var(--text-muted)', marginBottom: '18px' }}>
                    {selectedShowObj.screen?.theater?.name}
                  </p>

                  <div style={{ background: 'var(--bg-secondary)', borderRadius: 'var(--radius-md)', padding: '16px', marginBottom: '18px' }}>
                    <div style={{ fontWeight: 700, fontSize: '0.9rem', marginBottom: '4px' }}>
                      Screen {selectedShowObj.screen?.screen_number} · {selectedShowObj.screen?.screen_format || movie.format || '2D'}
                    </div>
                    <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '12px' }}>
                      {selectedShowObj.screen?.theater?.location}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
                      <Calendar size={14} color="var(--text-muted)" />
                      <span>
                        {formatISTDate(selectedShowObj.show_datetime)} · {formatISTTime(selectedShowObj.show_datetime)}
                      </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                      <SlidersHorizontal size={14} />
                      <span>
                        {selectedShowObj.language || movie.language} · {selectedShowObj.available_seats} seats open
                      </span>
                    </div>
                  </div>

                  <div style={{ border: '1px solid var(--border-subtle)', borderRadius: 'var(--radius-md)', padding: '12px 16px', marginBottom: '20px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                      <span style={{ fontSize: '0.86rem', color: 'var(--text-muted)' }}>Silver</span>
                      <span style={{ fontSize: '0.95rem', fontWeight: 700 }}>{formatINR(selectedShowObj.standard_price)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: selectedShowObj.platinum_price ? '6px' : 0 }}>
                      <span style={{ fontSize: '0.86rem', color: 'var(--text-muted)' }}>Gold</span>
                      <span style={{ fontSize: '0.95rem', fontWeight: 700 }}>{formatINR(selectedShowObj.premium_price)}</span>
                    </div>
                    {selectedShowObj.platinum_price > 0 && (
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ fontSize: '0.86rem', color: 'var(--text-muted)' }}>Platinum</span>
                        <span style={{ fontSize: '0.95rem', fontWeight: 700 }}>{formatINR(selectedShowObj.platinum_price)}</span>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleSelectSeats}
                    className="btn-navy"
                    style={{ width: '100%', padding: '12px', fontSize: '0.94rem' }}
                  >
                    <ArrowRight size={16} />
                    <span>Select seats</span>
                  </button>
                </>
              ) : (
                <div style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>
                  Pick an available showtime on the left to continue to seat selection.
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      <MovieReviewsSection movieId={movie.id} />
    </div>
  );
}
