import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  MapPin,
  Clock,
  Phone,
  Mail,
  Globe,
  Film,
  Calendar,
  ArrowLeft,
  Sparkles,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import { api } from '../services/api';
import { formatISTTime, formatISTDate, formatINR } from '../utils/formatters';

export default function TheaterStorefrontPage() {
  const { slug } = useParams();
  const [data, setData] = useState(null);
  const [announcements, setAnnouncements] = useState([]);
  const [policy, setPolicy] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setErrorMsg('');
      try {
        const res = await api.getTheaterStorefront(slug);
        if (active) setData(res);
        api.getTheaterAnnouncements(slug).then((rows) => { if (active) setAnnouncements(rows || []); }).catch(() => {});
        if (res?.theater?.id) {
          api.getTheaterPolicy(res.theater.id).then((pol) => { if (active) setPolicy(pol); }).catch(() => {});
        }
      } catch (err) {
        if (active) setErrorMsg(err.message || 'Theater storefront could not be loaded.');
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => { active = false; };
  }, [slug]);

  if (loading) {
    return (
      <div className="container" style={{ padding: '80px 0', textAlign: 'center', color: 'var(--text-muted)' }}>
        <Loader2 size={28} className="spin" color="var(--teal-primary)" style={{ marginBottom: '12px' }} />
        <div>Loading theater storefront…</div>
      </div>
    );
  }

  if (errorMsg || !data?.theater) {
    return (
      <div className="container" style={{ padding: '80px 0', maxWidth: '580px', textAlign: 'center' }}>
        <AlertCircle size={36} color="var(--danger-text)" style={{ marginBottom: '12px' }} />
        <h2 style={{ fontWeight: 800, marginBottom: '8px' }}>Theater not found</h2>
        <p style={{ color: 'var(--text-muted)', marginBottom: '20px' }}>{errorMsg || 'This theater storefront is inactive or unavailable.'}</p>
        <Link to="/" className="btn-navy">
          <ArrowLeft size={15} />
          <span>Back to SmartTheater</span>
        </Link>
      </div>
    );
  }

  const { theater, movies = [], shows = [], screens_count = 0 } = data;
  const accent = theater.brand_color || 'var(--teal-primary)';

  const showsByMovie = shows.reduce((acc, sh) => {
    if (!acc[sh.movie_id]) acc[sh.movie_id] = [];
    acc[sh.movie_id].push(sh);
    return acc;
  }, {});

  return (
    <div style={{ paddingBottom: '60px' }}>
      {/* Branded Hero Banner */}
      <div
        style={{
          position: 'relative',
          background: theater.banner_url
            ? `linear-gradient(180deg, rgba(10,16,28,0.55) 0%, rgba(10,16,28,0.92) 100%), url(${theater.banner_url}) center/cover`
            : `linear-gradient(135deg, #0b1220 0%, #111c33 55%, ${accent}33 100%)`,
          borderBottom: `3px solid ${accent}`,
          padding: '48px 0 36px',
          color: '#f8fafc',
        }}
      >
        <div className="container">
          <Link
            to="/"
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: '#cbd5e1', fontSize: '0.84rem', marginBottom: '18px' }}
          >
            <ArrowLeft size={14} />
            <span>All Movies &amp; Cinemas</span>
          </Link>

          <div style={{ display: 'flex', alignItems: 'center', gap: '20px', flexWrap: 'wrap' }}>
            {theater.logo_url ? (
              <img
                src={theater.logo_url}
                alt={`${theater.name} logo`}
                style={{ width: '76px', height: '76px', borderRadius: '16px', objectFit: 'cover', border: `2px solid ${accent}`, background: '#0f172a' }}
              />
            ) : (
              <div
                style={{
                  width: '76px',
                  height: '76px',
                  borderRadius: '16px',
                  background: `${accent}26`,
                  border: `2px solid ${accent}`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '1.8rem',
                  fontWeight: 900,
                  color: accent,
                }}
              >
                {(theater.name || 'T').charAt(0).toUpperCase()}
              </div>
            )}

            <div style={{ flex: 1, minWidth: '240px' }}>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: accent, marginBottom: '6px' }}>
                <Sparkles size={13} />
                <span>Official Direct Booking Storefront</span>
              </div>
              <h1 style={{ fontSize: 'clamp(1.7rem, 3vw, 2.3rem)', fontWeight: 800, margin: 0, lineHeight: 1.15 }}>
                {theater.name}
              </h1>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px', marginTop: '10px', fontSize: '0.88rem', color: '#cbd5e1' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <MapPin size={14} color={accent} />
                  {theater.location}, {theater.city}
                </span>
                {theater.operating_hours && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    <Clock size={14} color={accent} />
                    {theater.operating_hours}
                  </span>
                )}
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <Film size={14} color={accent} />
                  {screens_count} screen{screens_count === 1 ? '' : 's'}
                </span>
              </div>
            </div>
          </div>

          {theater.description && (
            <p style={{ marginTop: '16px', maxWidth: '780px', color: '#e2e8f0', fontSize: '0.94rem', lineHeight: 1.55 }}>
              {theater.description}
            </p>
          )}

          {/* Facilities & Contact */}
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '16px', marginTop: '18px' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              {(theater.facilities || []).map((fac) => (
                <span
                  key={fac}
                  style={{
                    fontSize: '0.76rem',
                    fontWeight: 600,
                    padding: '4px 10px',
                    borderRadius: '999px',
                    background: 'rgba(255,255,255,0.1)',
                    border: '1px solid rgba(255,255,255,0.16)',
                    color: '#f1f5f9',
                  }}
                >
                  {fac}
                </span>
              ))}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px', fontSize: '0.82rem', color: '#cbd5e1' }}>
              {theater.contact_phone && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <Phone size={13} color={accent} /> {theater.contact_phone}
                </span>
              )}
              {theater.contact_email && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <Mail size={13} color={accent} /> {theater.contact_email}
                </span>
              )}
              {theater.website_url && (
                <a href={theater.website_url} target="_blank" rel="noreferrer" style={{ color: accent, display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <Globe size={13} /> Website
                </a>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Now Showing at this Theater */}
      <div className="container" style={{ marginTop: '34px' }}>
        {announcements.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '22px' }}>
            {announcements.map((ann) => (
              <div
                key={ann.id}
                className="card"
                style={{
                  padding: '12px 16px',
                  borderLeft: `4px solid ${accent}`,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  flexWrap: 'wrap',
                }}
              >
                {ann.badge && (
                  <span className="badge-pill badge-teal" style={{ fontSize: '0.72rem' }}>{ann.badge}</span>
                )}
                <strong style={{ fontSize: '0.9rem' }}>{ann.title}</strong>
                <span style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>{ann.message}</span>
              </div>
            ))}
          </div>
        )}

        {policy && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '18px', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
            <span className="badge-pill" style={{ background: 'var(--bg-secondary)', border: '1px solid var(--border-subtle)' }}>
              {policy.cancellation_enabled
                ? `Cancel up to ${policy.cancellation_cutoff_hours}h before (${policy.refund_percent_before_cutoff}% refund)`
                : 'No cancellations'}
            </span>
            <span className="badge-pill" style={{ background: 'var(--bg-secondary)', border: '1px solid var(--border-subtle)' }}>
              {policy.reschedule_enabled
                ? `Reschedule up to ${policy.reschedule_cutoff_hours}h before`
                : 'No rescheduling'}
            </span>
            <span className="badge-pill" style={{ background: 'var(--bg-secondary)', border: '1px solid var(--border-subtle)' }}>
              Max {policy.max_seats_per_booking} seats/booking
            </span>
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '20px', flexWrap: 'wrap', gap: '10px' }}>
          <div>
            <h2 style={{ fontSize: '1.45rem', fontWeight: 800, margin: 0 }}>Now Showing at {theater.name}</h2>
            <p style={{ color: 'var(--text-muted)', fontSize: '0.86rem', margin: '4px 0 0' }}>
              Only movies with live scheduled shows at this cinema are bookable.
            </p>
          </div>
          <span className="badge-pill badge-teal">{movies.length} active movie{movies.length === 1 ? '' : 's'}</span>
        </div>

        {movies.length === 0 ? (
          <div className="card" style={{ padding: '44px 24px', textAlign: 'center', color: 'var(--text-muted)' }}>
            <Calendar size={30} color="var(--text-dim)" style={{ marginBottom: '10px' }} />
            <div style={{ fontWeight: 700, fontSize: '1rem', color: 'var(--text-main)' }}>No upcoming shows scheduled yet</div>
            <p style={{ fontSize: '0.86rem', margin: '6px 0 0' }}>
              Once {theater.name} schedules shows on its screens, they will appear here automatically.
            </p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
            {movies.map((movie) => {
              const movieShows = showsByMovie[movie.id] || [];
              return (
                <div
                  key={movie.id}
                  className="card"
                  style={{ padding: '20px', display: 'flex', gap: '20px', flexWrap: 'wrap' }}
                >
                  <img
                    src={movie.poster_url || '/images/avengers_endgame.jpg'}
                    alt={movie.title}
                    style={{ width: '110px', height: '160px', objectFit: 'cover', borderRadius: 'var(--radius-md)', flexShrink: 0 }}
                  />
                  <div style={{ flex: 1, minWidth: '240px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap' }}>
                      <div>
                        <Link to={`/movie/${movie.id}`} style={{ fontSize: '1.22rem', fontWeight: 800, color: 'var(--text-main)' }}>
                          {movie.title}
                        </Link>
                        <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                          {movie.language} · {movie.duration_minutes} min · {movie.genre || 'Cinema'} {movie.certification ? `· ${movie.certification}` : ''}
                        </div>
                      </div>
                      {movie.format && (
                        <span className="badge-pill badge-teal">{movie.format}</span>
                      )}
                    </div>

                    <div style={{ marginTop: '14px', display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
                      {movieShows.slice(0, 12).map((sh) => (
                        <Link
                          key={sh.id}
                          to={`/booking/seats/${sh.id}`}
                          style={{
                            padding: '8px 14px',
                            borderRadius: 'var(--radius-md)',
                            border: `1px solid ${accent}`,
                            background: 'var(--bg-secondary)',
                            display: 'flex',
                            flexDirection: 'column',
                            minWidth: '122px',
                            textDecoration: 'none',
                            transition: 'transform 0.15s ease',
                          }}
                        >
                          <span style={{ fontWeight: 800, fontSize: '0.92rem', color: 'var(--text-main)' }}>
                            {formatISTTime(sh.show_datetime)}
                          </span>
                          <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                            {formatISTDate(sh.show_datetime, { includeWeekday: false, includeYear: false })} · Scr {sh.screen?.screen_number}
                          </span>
                          <span style={{ fontSize: '0.72rem', color: accent, fontWeight: 600, marginTop: '2px' }}>
                            from {formatINR(sh.standard_price)} · {sh.available_seats ?? '—'} left
                          </span>
                        </Link>
                      ))}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
