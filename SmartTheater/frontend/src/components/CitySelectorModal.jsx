import React, { useEffect, useMemo, useState } from 'react';
import {
  MapPin,
  Search,
  X,
  Crosshair,
  Building2,
  Loader2,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { useCity } from '../contexts/CityContext';
import { POPULAR_CITIES } from '../data/indianCities';

export default function CitySelectorModal() {
  const {
    currentCity,
    cities,
    activeTheaterCities,
    setCity,
    cityModalOpen,
    closeCityModal,
    detectCity,
  } = useCity();

  const [query, setQuery] = useState('');
  const [detecting, setDetecting] = useState(false);
  const [detectMessage, setDetectMessage] = useState('');
  const [detectError, setDetectError] = useState('');

  useEffect(() => {
    if (!cityModalOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') closeCityModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cityModalOpen, closeCityModal]);

  const filteredCities = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return cities;
    return cities.filter((c) => c.toLowerCase().includes(q));
  }, [cities, query]);

  if (!cityModalOpen) return null;

  const handleSelect = (cityName) => {
    setQuery('');
    setDetectError('');
    setDetectMessage('');
    setCity(cityName);
  };

  const handleDetectLocation = async () => {
    setDetecting(true);
    setDetectError('');
    setDetectMessage('');
    try {
      const res = await detectCity();
      setDetectMessage(
        res.source === 'nearest' && res.distanceKm > 25
          ? `Nearest city detected: ${res.city} (~${res.distanceKm} km away)`
          : `Detected city: ${res.city}`,
      );
      setTimeout(() => {
        setCity(res.city);
        setQuery('');
        setDetectMessage('');
      }, 650);
    } catch (err) {
      setDetectError(err.message || 'Unable to detect your city. Please search manually.');
    } finally {
      setDetecting(false);
    }
  };

  const showPopular = !query.trim();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="city-modal-title"
      onClick={closeCityModal}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        background: 'rgba(15, 23, 42, 0.6)',
        backdropFilter: 'blur(3px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="card"
        style={{
          width: '100%',
          maxWidth: '820px',
          maxHeight: '88vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: 'var(--shadow-lg)',
          borderRadius: 'var(--radius-xl)',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '20px 24px 16px',
            borderBottom: '1px solid var(--border-subtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
          }}
        >
          <div>
            <h2 id="city-modal-title" style={{ fontSize: '1.25rem', fontWeight: 800, margin: 0 }}>
              Select your city
            </h2>
            <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', margin: '2px 0 0' }}>
              Search across {cities.length} Indian cities · Current: <strong>{currentCity}</strong>
            </p>
          </div>
          <button
            type="button"
            aria-label="Close city selector"
            onClick={closeCityModal}
            style={{
              padding: '6px',
              borderRadius: 'var(--radius-full)',
              color: 'var(--text-muted)',
              display: 'flex',
            }}
          >
            <X size={20} />
          </button>
        </div>

        {/* Search + Detect My City */}
        <div style={{ padding: '16px 24px', borderBottom: '1px solid var(--border-subtle)' }}>
          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
            <div
              style={{
                flex: '1 1 280px',
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                background: 'var(--bg-secondary)',
                border: '1px solid var(--border-medium)',
                borderRadius: 'var(--radius-md)',
                padding: '10px 14px',
              }}
            >
              <Search size={17} color="var(--text-dim)" />
              <input
                type="text"
                autoFocus
                aria-label="Search for your city"
                placeholder={`Search for your city (${cities.length} Indian cities)…`}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                style={{
                  border: 'none',
                  outline: 'none',
                  background: 'transparent',
                  fontSize: '0.94rem',
                  color: 'var(--text-main)',
                  width: '100%',
                }}
              />
              {query && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setQuery('')}
                  style={{ color: 'var(--text-dim)', display: 'flex' }}
                >
                  <X size={15} />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={handleDetectLocation}
              disabled={detecting}
              className="btn-outline"
              style={{
                padding: '10px 16px',
                fontSize: '0.88rem',
                fontWeight: 600,
                color: 'var(--teal-primary)',
                borderColor: 'var(--teal-primary)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                whiteSpace: 'nowrap',
              }}
            >
              {detecting ? <Loader2 size={16} className="spin" /> : <Crosshair size={16} />}
              <span>{detecting ? 'Detecting…' : 'Detect my city'}</span>
            </button>
          </div>

          {detectMessage && (
            <div
              role="status"
              style={{
                marginTop: '10px',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                fontSize: '0.84rem',
                color: 'var(--teal-primary)',
                fontWeight: 600,
              }}
            >
              <CheckCircle2 size={15} />
              <span>{detectMessage}</span>
            </div>
          )}
          {detectError && (
            <div
              role="alert"
              style={{
                marginTop: '10px',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                fontSize: '0.84rem',
                color: 'var(--danger-text)',
              }}
            >
              <AlertCircle size={15} />
              <span>{detectError}</span>
            </div>
          )}
        </div>

        {/* Scrollable Body */}
        <div style={{ padding: '18px 24px 24px', overflowY: 'auto', flex: 1 }}>
          {showPopular && (
            <div style={{ marginBottom: '24px' }}>
              <div
                style={{
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em',
                  color: 'var(--text-dim)',
                  marginBottom: '12px',
                  textAlign: 'center',
                }}
              >
                Popular Cities
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(112px, 1fr))',
                  gap: '10px',
                }}
              >
                {POPULAR_CITIES.map((city) => {
                  const active = currentCity === city.name;
                  const hasTheaters = activeTheaterCities.has(city.name);
                  return (
                    <button
                      key={city.name}
                      type="button"
                      onClick={() => handleSelect(city.name)}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                        padding: '12px 8px',
                        borderRadius: 'var(--radius-md)',
                        border: active
                          ? '1.5px solid var(--teal-primary)'
                          : '1px solid var(--border-subtle)',
                        background: active ? 'var(--teal-soft)' : 'var(--bg-secondary)',
                        color: active ? 'var(--teal-primary)' : 'var(--text-main)',
                        fontSize: '0.82rem',
                        fontWeight: active ? 700 : 500,
                        position: 'relative',
                        transition: 'border-color 0.15s ease, background-color 0.15s ease',
                      }}
                    >
                      <Building2 size={20} color={active ? 'var(--teal-primary)' : 'var(--text-muted)'} />
                      <span style={{ textAlign: 'center', lineHeight: 1.2 }}>{city.name}</span>
                      {hasTheaters && (
                        <span
                          title="Active theaters & showtimes available"
                          style={{
                            position: 'absolute',
                            top: '7px',
                            right: '7px',
                            width: '7px',
                            height: '7px',
                            borderRadius: '50%',
                            background: 'var(--teal-primary)',
                          }}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* All / Search Results */}
          <div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: '12px',
              }}
            >
              <span
                style={{
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em',
                  color: 'var(--text-dim)',
                }}
              >
                {showPopular ? 'All Cities' : `Search Results (${filteredCities.length})`}
              </span>
              <span style={{ fontSize: '0.74rem', color: 'var(--text-dim)', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                <span
                  style={{
                    width: '7px',
                    height: '7px',
                    borderRadius: '50%',
                    background: 'var(--teal-primary)',
                    display: 'inline-block',
                  }}
                />
                Live theaters available ({activeTheaterCities.size})
              </span>
            </div>

            {filteredCities.length === 0 ? (
              <div
                style={{
                  padding: '32px 16px',
                  textAlign: 'center',
                  color: 'var(--text-muted)',
                  fontSize: '0.9rem',
                }}
              >
                <MapPin size={22} style={{ marginBottom: '6px', opacity: 0.5 }} />
                <div>No cities found matching “{query}”.</div>
              </div>
            ) : (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(175px, 1fr))',
                  gap: '6px 12px',
                }}
              >
                {filteredCities.map((city) => {
                  const active = city === currentCity;
                  const hasTheaters = activeTheaterCities.has(city);
                  return (
                    <button
                      key={city}
                      type="button"
                      onClick={() => handleSelect(city)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '6px',
                        textAlign: 'left',
                        padding: '7px 10px',
                        borderRadius: 'var(--radius-sm)',
                        fontSize: '0.84rem',
                        color: active ? 'var(--teal-primary)' : 'var(--text-main)',
                        fontWeight: active ? 700 : 400,
                        background: active ? 'var(--teal-soft)' : 'transparent',
                      }}
                    >
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {city}
                      </span>
                      {hasTheaters && (
                        <span
                          title="Live theaters available"
                          style={{
                            width: '6px',
                            height: '6px',
                            borderRadius: '50%',
                            background: 'var(--teal-primary)',
                            flexShrink: 0,
                          }}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
