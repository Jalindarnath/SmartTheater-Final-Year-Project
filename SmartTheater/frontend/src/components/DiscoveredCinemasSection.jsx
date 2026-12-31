import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  MapPin,
  ExternalLink,
  Phone,
  Globe,
  Accessibility,
  Film,
  Loader2,
  RefreshCw,
  AlertCircle,
} from 'lucide-react';
import { api } from '../services/api';

export default function DiscoveredCinemasSection({ city, autoLoad = false }) {
  const [expanded, setExpanded] = useState(autoLoad);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    setData(null);
    setErrorMsg('');
    setExpanded(autoLoad);
  }, [city, autoLoad]);

  const fetchCinemas = async (refresh = false) => {
    if (!city) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await api.discoverTheaters(city, refresh);
      setData(res);
    } catch (err) {
      setErrorMsg(err.message || 'Could not fetch cinemas from OpenStreetMap right now.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (expanded && !data && !loading && !errorMsg) {
      fetchCinemas(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded, city]);

  return (
    <div className="card" style={{ padding: '22px 24px', marginTop: '28px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h3 style={{ fontSize: '1.18rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '8px', margin: 0 }}>
            <MapPin size={18} color="var(--teal-primary)" />
            <span>All Cinemas in {city}</span>
          </h3>
          <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', margin: '4px 0 0' }}>
            SmartTheater bookable theaters plus real cinemas from OpenStreetMap &amp; local directory.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {data && (
            <button
              type="button"
              disabled={loading}
              onClick={() => fetchCinemas(true)}
              className="btn-outline"
              style={{ padding: '6px 12px', fontSize: '0.82rem' }}
            >
              <RefreshCw size={14} className={loading ? 'spin' : ''} />
              <span>Refresh</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className={expanded ? 'btn-outline' : 'btn-navy'}
            style={{ padding: '7px 14px', fontSize: '0.84rem' }}
          >
            {expanded ? 'Hide cinemas' : `Find all cinemas in ${city}`}
          </button>
        </div>
      </div>

      {expanded && (
        <div style={{ marginTop: '18px' }}>
          {loading && (
            <div style={{ padding: '28px 16px', textAlign: 'center', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', fontSize: '0.9rem' }}>
              <Loader2 size={18} className="spin" color="var(--teal-primary)" />
              <span>Searching all mapped cinemas in {city}…</span>
            </div>
          )}

          {!loading && errorMsg && (
            <div role="alert" style={{ padding: '12px 14px', borderRadius: 'var(--radius-md)', background: 'var(--danger-soft)', border: '1px solid var(--danger-border)', color: 'var(--danger-text)', fontSize: '0.86rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                <AlertCircle size={16} />
                {errorMsg}
              </span>
              <button type="button" className="btn-outline" onClick={() => fetchCinemas(true)} style={{ padding: '4px 10px', fontSize: '0.8rem' }}>
                Retry
              </button>
            </div>
          )}

          {!loading && !errorMsg && data && (
            <>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-dim)', marginBottom: '12px' }}>
                Showing <strong>{data.count}</strong> cinema{data.count === 1 ? '' : 's'} in {city}
                {data.bookable_count > 0 ? ` (${data.bookable_count} bookable on SmartTheater)` : ''}
                {data.cached ? ' · cached' : ''}
              </div>

              {data.theaters.length === 0 ? (
                <div style={{ padding: '20px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.88rem' }}>
                  No cinemas are currently mapped on OpenStreetMap within {data.radius_km} km of {city}.
                </div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '12px' }}>
                  {data.theaters.map((th) => {
                    const mapsUrl =
                      th.latitude != null && th.longitude != null
                        ? `https://www.google.com/maps/search/?api=1&query=${th.latitude},${th.longitude}`
                        : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${th.name} ${th.location}`)}`;
                    return (
                      <div
                        key={th.osm_id || th.name}
                        style={{
                          padding: '14px',
                          borderRadius: 'var(--radius-md)',
                          border: '1px solid var(--border-subtle)',
                          background: 'var(--bg-secondary)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '6px',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '8px' }}>
                          <div style={{ fontWeight: 700, fontSize: '0.92rem', color: 'var(--text-main)' }}>
                            {th.name}
                          </div>
                          {th.distance_km != null && (
                            <span className="badge-pill badge-teal" style={{ fontSize: '0.7rem', flexShrink: 0 }}>
                              {th.distance_km} km
                            </span>
                          )}
                        </div>
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                          {th.bookable ? (
                            <span className="badge-pill badge-success" style={{ fontSize: '0.68rem', padding: '2px 8px' }}>
                              Bookable on SmartTheater
                            </span>
                          ) : (
                            <span className="badge-pill" style={{ fontSize: '0.68rem', padding: '2px 8px', background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', color: 'var(--text-dim)' }}>
                              {th.source || 'OpenStreetMap'}
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                          {th.location}
                        </div>
                        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', fontSize: '0.76rem', color: 'var(--text-dim)', marginTop: '2px' }}>
                          {th.screens && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                              <Film size={12} />
                              {th.screens} screens
                            </span>
                          )}
                          {th.wheelchair === 'yes' && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: 'var(--teal-primary)' }}>
                              <Accessibility size={12} />
                              Accessible
                            </span>
                          )}
                          {th.phone && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                              <Phone size={12} />
                              {th.phone}
                            </span>
                          )}
                        </div>
                        <div style={{ display: 'flex', gap: '12px', marginTop: 'auto', paddingTop: '6px', fontSize: '0.78rem', fontWeight: 600, flexWrap: 'wrap' }}>
                          {th.bookable && th.slug && (
                            <Link to={`/theater/${th.slug}`} style={{ color: 'var(--teal-primary)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                              <span>Book direct →</span>
                            </Link>
                          )}
                          <a href={mapsUrl} target="_blank" rel="noreferrer" style={{ color: th.bookable && th.slug ? 'var(--text-muted)' : 'var(--teal-primary)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                            <span>Google Maps</span>
                            <ExternalLink size={12} />
                          </a>
                          {th.website && (
                            <a href={th.website} target="_blank" rel="noreferrer" style={{ color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                              <Globe size={12} />
                              <span>Website</span>
                            </a>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
