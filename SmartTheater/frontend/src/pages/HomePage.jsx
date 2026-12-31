import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../services/api';
import { useCity } from '../contexts/CityContext';
import DiscoveredCinemasSection from '../components/DiscoveredCinemasSection';
import { formatDuration, getNextDaysIST } from '../utils/formatters';
import {
  Search,
  Star,
  Play,
  Sparkles,
  SlidersHorizontal,
  ArrowRight,
  ArrowUpRight,
  Headphones,
  AlertCircle,
  Film,
  X,
} from 'lucide-react';

const GENRE_FILTERS = ['All movies', 'Sci-Fi', 'Action', 'Drama', 'Adventure', 'Thriller', 'Romance'];
const LANGUAGE_FILTERS = ['', 'English', 'Hindi', 'Japanese', 'Tamil', 'Telugu', 'Kannada'];

export default function HomePage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { currentCity, activeTheaterCities, openCityModal, setCity } = useCity();
  const searchInputRef = useRef(null);
  const gridRef = useRef(null);

  const [movies, setMovies] = useState([]);
  const [heroCatalog, setHeroCatalog] = useState([]);
  const [heroIndex, setHeroIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');

  const urlQuery = searchParams.get('q') || '';
  const [searchInput, setSearchInput] = useState(urlQuery);
  const [appliedQuery, setAppliedQuery] = useState(urlQuery);

  useEffect(() => {
    const q = searchParams.get('q') || '';
    setSearchInput(q);
    setAppliedQuery(q);
  }, [searchParams]);
  const [selectedGenre, setSelectedGenre] = useState('All movies');
  const [selectedLanguage, setSelectedLanguage] = useState('');
  const [selectedDate, setSelectedDate] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [semanticMode, setSemanticMode] = useState(false);
  const [semanticBanner, setSemanticBanner] = useState('');

  const dateOptions = getNextDaysIST(7);

  // Keyboard shortcut Cmd/Ctrl+K focuses search bar
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const fetchMoviesList = useCallback(async () => {
    setLoading(true);
    setErrorMessage('');
    setSemanticBanner('');

    try {
      if (semanticMode && appliedQuery.trim()) {
        try {
          const semResults = await api.searchMoviesSemantic(appliedQuery.trim(), 12);
          setMovies(Array.isArray(semResults) ? semResults : []);
          setLoading(false);
          return;
        } catch (semErr) {
          if (semErr.status === 503) {
            setSemanticBanner(
              'Semantic AI search is temporarily unavailable on this server. Showing standard keyword matches instead.'
            );
          } else {
            throw semErr;
          }
        }
      }

      const params = {
        q: appliedQuery.trim() || undefined,
        genre: selectedGenre !== 'All movies' ? selectedGenre : undefined,
        language: selectedLanguage || undefined,
        date: selectedDate || undefined,
        city: currentCity || undefined,
        page_size: 50,
      };
      const data = await api.getMovies(params);
      const list = Array.isArray(data) ? data : [];
      setMovies(list);
      if (!appliedQuery && selectedGenre === 'All movies' && !selectedLanguage && !selectedDate && list.length > 0) {
        setHeroCatalog(list);
      }
    } catch (err) {
      setErrorMessage(err.message || 'Failed to load movies from SmartTheater.');
      setMovies([]);
    } finally {
      setLoading(false);
    }
  }, [appliedQuery, selectedGenre, selectedLanguage, selectedDate, semanticMode, currentCity]);

  useEffect(() => {
    fetchMoviesList();
  }, [fetchMoviesList]);

  // Ensure hero banner always has unfiltered movies on first mount if initial load was filtered
  useEffect(() => {
    if (heroCatalog.length === 0 && movies.length > 0) {
      setHeroCatalog(movies);
    }
  }, [movies, heroCatalog.length]);

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    setAppliedQuery(searchInput);
  };

  const resetAllFilters = () => {
    setSearchInput('');
    setAppliedQuery('');
    setSelectedGenre('All movies');
    setSelectedLanguage('');
    setSelectedDate('');
    setSemanticMode(false);
    setSemanticBanner('');
  };

  const heroList = heroCatalog.length > 0 ? heroCatalog : movies;
  const heroMovie = heroList[heroIndex % Math.max(1, heroList.length)] || null;
  const recommendedMovies = (heroCatalog.length > 0 ? heroCatalog : movies).slice(0, 2);

  return (
    <div style={{ paddingBottom: '70px' }}>
      {/* ── HERO BANNER ── */}
      <div className="container" style={{ marginTop: '24px' }}>
        {heroMovie ? (
          <div
            style={{
              position: 'relative',
              borderRadius: 'var(--radius-xl)',
              overflow: 'hidden',
              background: 'var(--bg-hero)',
              backgroundImage: heroMovie.poster_url
                ? `linear-gradient(to right, rgba(14, 23, 42, 0.96) 35%, rgba(14, 23, 42, 0.78) 65%, rgba(14, 23, 42, 0.45) 100%), url(${heroMovie.poster_url})`
                : 'var(--bg-hero-gradient)',
              backgroundPosition: 'right center',
              backgroundSize: 'cover',
              minHeight: '420px',
              display: 'flex',
              alignItems: 'center',
              padding: '48px',
              boxShadow: 'var(--shadow-md)',
            }}
          >
            <div style={{ maxWidth: '620px', position: 'relative', zIndex: 2 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '16px', flexWrap: 'wrap' }}>
                <span
                  style={{
                    background: '#134e4a',
                    color: '#5eead4',
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    letterSpacing: '0.04em',
                    padding: '4px 12px',
                    borderRadius: 'var(--radius-full)',
                  }}
                >
                  NOW SHOWING{heroMovie.format ? ` · ${heroMovie.format.toUpperCase()}` : ''}
                </span>
                {heroMovie.critics_choice && (
                  <span
                    style={{
                      background: 'rgba(255,255,255,0.14)',
                      color: '#ffffff',
                      fontSize: '0.74rem',
                      fontWeight: 600,
                      padding: '4px 10px',
                      borderRadius: 'var(--radius-full)',
                    }}
                  >
                    Critics' Choice
                  </span>
                )}
              </div>

              <h1
                style={{
                  fontSize: 'clamp(2.2rem, 4vw, 3.4rem)',
                  fontWeight: 800,
                  letterSpacing: '-0.03em',
                  color: '#ffffff',
                  marginBottom: '14px',
                  lineHeight: 1.08,
                }}
              >
                {heroMovie.title}
              </h1>

              {heroMovie.description && (
                <p
                  style={{
                    color: '#cbd5e1',
                    fontSize: '1.02rem',
                    lineHeight: 1.55,
                    marginBottom: '20px',
                  }}
                >
                  {heroMovie.description}
                </p>
              )}

              <div style={{ display: 'flex', alignItems: 'center', gap: '14px', marginBottom: '28px', flexWrap: 'wrap' }}>
                {heroMovie.rating !== null && heroMovie.rating !== undefined && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '5px', color: '#ffffff' }}>
                    <Star size={16} fill="#ffffff" color="#ffffff" />
                    <span style={{ fontWeight: 700, fontSize: '0.95rem' }}>{heroMovie.rating} / 10</span>
                  </div>
                )}
                <span style={{ color: '#64748b' }}>·</span>
                <span style={{ color: '#e2e8f0', fontSize: '0.92rem' }}>
                  {heroMovie.genre} · {formatDuration(heroMovie.duration_minutes)} · {heroMovie.language}
                </span>
                {heroMovie.certification && (
                  <span
                    style={{
                      background: '#ffffff',
                      color: '#0f172a',
                      fontSize: '0.72rem',
                      fontWeight: 700,
                      padding: '2px 8px',
                      borderRadius: 'var(--radius-xs)',
                    }}
                  >
                    {heroMovie.certification}
                  </span>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => navigate(`/movie/${heroMovie.id}`)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '8px',
                    background: 'transparent',
                    color: '#ffffff',
                    border: '1.5px solid rgba(255, 255, 255, 0.5)',
                    borderRadius: 'var(--radius-md)',
                    padding: '12px 24px',
                    fontSize: '0.94rem',
                    fontWeight: 600,
                  }}
                >
                  <ArrowRight size={16} />
                  <span>Book tickets</span>
                </button>

                {heroMovie.trailer_url && (
                  <a
                    href={heroMovie.trailer_url}
                    target="_blank"
                    rel="noreferrer"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '8px',
                      background: '#ffffff',
                      color: '#0f172a',
                      borderRadius: 'var(--radius-md)',
                      padding: '12px 22px',
                      fontSize: '0.94rem',
                      fontWeight: 600,
                      boxShadow: '0 2px 10px rgba(0, 0, 0, 0.25)',
                    }}
                  >
                    <Play size={15} fill="#0f172a" />
                    <span>Watch trailer</span>
                  </a>
                )}
              </div>
            </div>

            {heroList.length > 1 && (
              <div
                style={{
                  position: 'absolute',
                  bottom: '24px',
                  right: '32px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                {heroList.slice(0, 5).map((m, idx) => {
                  const isCur = idx === heroIndex % heroList.length;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      aria-label={`Highlight ${m.title}`}
                      onClick={() => setHeroIndex(idx)}
                      style={{
                        width: isCur ? '22px' : '8px',
                        height: '8px',
                        borderRadius: '999px',
                        background: isCur ? 'var(--teal-primary)' : 'rgba(255, 255, 255, 0.55)',
                      }}
                    />
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div
            style={{
              borderRadius: 'var(--radius-xl)',
              background: 'var(--bg-hero-gradient)',
              padding: '48px',
              color: '#ffffff',
            }}
          >
            <h1 style={{ color: '#ffffff', fontSize: '2.2rem', marginBottom: '8px' }}>SmartTheater Cinema</h1>
            <p style={{ color: '#cbd5e1' }}>
              {loading ? 'Loading featured releases and live showtimes…' : 'Explore upcoming movies and reserve seats in real time.'}
            </p>
          </div>
        )}
      </div>

      {/* ── SEARCH & FILTER BAR ── */}
      <div className="container" style={{ marginTop: '28px' }}>
        <div className="card" style={{ padding: '14px 16px' }}>
          <form
            onSubmit={handleSearchSubmit}
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                flex: '1 1 260px',
                background: 'var(--bg-secondary)',
                borderRadius: 'var(--radius-md)',
                padding: '8px 14px',
              }}
            >
              <Search size={17} color="var(--text-muted)" />
              <input
                ref={searchInputRef}
                type="text"
                aria-label="Search movies"
                placeholder={semanticMode ? 'Describe mood, plot, or theme (semantic AI)...' : 'Search movies, genres or languages'}
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                style={{
                  border: 'none',
                  background: 'transparent',
                  outline: 'none',
                  fontSize: '0.9rem',
                  width: '100%',
                  color: 'var(--text-main)',
                }}
              />
              {searchInput && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => {
                    setSearchInput('');
                    setAppliedQuery('');
                  }}
                  style={{ color: 'var(--text-dim)', display: 'flex' }}
                >
                  <X size={15} />
                </button>
              )}
              <span
                style={{
                  fontSize: '0.72rem',
                  color: 'var(--text-dim)',
                  border: '1px solid var(--border-medium)',
                  borderRadius: '4px',
                  padding: '2px 5px',
                  fontWeight: 500,
                  flexShrink: 0,
                }}
              >
                ⌘ K
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              {GENRE_FILTERS.map((genre) => {
                const active = selectedGenre === genre;
                return (
                  <button
                    key={genre}
                    type="button"
                    onClick={() => setSelectedGenre(genre)}
                    style={{
                      padding: '7px 14px',
                      borderRadius: 'var(--radius-full)',
                      fontSize: '0.84rem',
                      fontWeight: active ? 600 : 500,
                      background: active ? 'var(--btn-navy-bg)' : 'transparent',
                      color: active ? 'var(--btn-navy-text)' : 'var(--text-muted)',
                      border: active ? '1px solid transparent' : '1px solid var(--border-subtle)',
                    }}
                  >
                    {genre}
                  </button>
                );
              })}

              <button
                type="button"
                aria-label="Toggle advanced filters"
                onClick={() => setShowAdvanced((v) => !v)}
                style={{
                  height: '36px',
                  padding: '0 10px',
                  borderRadius: 'var(--radius-md)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  border: `1px solid ${showAdvanced ? 'var(--teal-primary)' : 'var(--border-subtle)'}`,
                  background: showAdvanced ? 'var(--teal-soft)' : 'transparent',
                  color: showAdvanced ? 'var(--teal-primary)' : 'var(--text-muted)',
                  fontSize: '0.82rem',
                  fontWeight: 600,
                }}
              >
                <SlidersHorizontal size={15} />
                <span>Filters</span>
              </button>

              <button type="submit" className="btn-navy" style={{ padding: '8px 18px', fontSize: '0.88rem' }}>
                Search
              </button>
            </div>
          </form>

          {showAdvanced && (
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: '16px',
                paddingTop: '14px',
                marginTop: '14px',
                borderTop: '1px solid var(--border-subtle)',
              }}
            >
              <div>
                <label htmlFor="filter-language" style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-muted)', marginRight: '8px' }}>
                  Language
                </label>
                <select
                  id="filter-language"
                  value={selectedLanguage}
                  onChange={(e) => setSelectedLanguage(e.target.value)}
                  style={{
                    padding: '6px 10px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--border-medium)',
                    background: 'var(--bg-base)',
                    fontSize: '0.85rem',
                  }}
                >
                  <option value="">All languages</option>
                  {LANGUAGE_FILTERS.filter(Boolean).map((lang) => (
                    <option key={lang} value={lang}>
                      {lang}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="filter-date" style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-muted)', marginRight: '8px' }}>
                  Show Date (IST)
                </label>
                <select
                  id="filter-date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  style={{
                    padding: '6px 10px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--border-medium)',
                    background: 'var(--bg-base)',
                    fontSize: '0.85rem',
                  }}
                >
                  <option value="">Any upcoming day</option>
                  {dateOptions.map((d) => (
                    <option key={d.dateKey} value={d.dateKey}>
                      {d.subLabel} ({d.label})
                    </option>
                  ))}
                </select>
              </div>

              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '0.84rem', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={semanticMode}
                  onChange={(e) => setSemanticMode(e.target.checked)}
                />
                <span>Use Semantic AI Search</span>
              </label>

              <button type="button" onClick={resetAllFilters} className="btn-outline" style={{ padding: '5px 12px', fontSize: '0.82rem', marginLeft: 'auto' }}>
                Reset filters
              </button>
            </div>
          )}
        </div>

        {semanticBanner && (
          <div
            role="status"
            style={{
              marginTop: '12px',
              padding: '10px 14px',
              borderRadius: 'var(--radius-md)',
              background: 'var(--warning-soft)',
              border: '1px solid var(--warning-border)',
              color: 'var(--warning-text)',
              fontSize: '0.86rem',
            }}
          >
            {semanticBanner}
          </div>
        )}
      </div>

      {/* ── NOW SHOWING GRID ── */}
      <div ref={gridRef} className="container" style={{ marginTop: '36px' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: '20px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <h2 style={{ fontSize: '1.6rem', fontWeight: 800 }}>Now showing</h2>
            <span
              style={{
                background: 'var(--bg-card)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-muted)',
                fontSize: '0.78rem',
                fontWeight: 600,
                padding: '3px 10px',
                borderRadius: 'var(--radius-full)',
              }}
            >
              {movies.length} {movies.length === 1 ? 'movie' : 'movies'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              resetAllFilters();
              gridRef.current?.scrollIntoView({ behavior: 'smooth' });
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              fontSize: '0.88rem',
              fontWeight: 600,
              color: 'var(--teal-primary)',
            }}
          >
            <span>View all movies</span>
            <ArrowUpRight size={16} />
          </button>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="card"
            style={{
              padding: '24px',
              borderColor: 'var(--danger-border)',
              background: 'var(--danger-soft)',
              color: 'var(--danger-text)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '16px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <AlertCircle size={20} />
              <span>{errorMessage}</span>
            </div>
            <button type="button" className="btn-outline" onClick={fetchMoviesList}>
              Retry
            </button>
          </div>
        )}

        {loading && !errorMessage && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '24px' }}>
            {[1, 2, 3, 4].map((idx) => (
              <div key={idx} className="card" style={{ padding: '16px', height: '320px', opacity: 0.6 }}>
                <div style={{ width: '100%', height: '220px', borderRadius: 'var(--radius-md)', background: 'var(--bg-secondary)', marginBottom: '12px' }} />
                <div style={{ width: '70%', height: '16px', background: 'var(--bg-secondary)', borderRadius: '4px', marginBottom: '8px' }} />
                <div style={{ width: '50%', height: '12px', background: 'var(--bg-secondary)', borderRadius: '4px' }} />
              </div>
            ))}
          </div>
        )}

        {!loading && !errorMessage && movies.length === 0 && (
          <div className="card" style={{ padding: '48px 24px', textAlign: 'center' }}>
            <Film size={40} color="var(--text-dim)" style={{ margin: '0 auto 12px' }} />
            {activeTheaterCities.size > 0 && !activeTheaterCities.has(currentCity) ? (
              <>
                <h3 style={{ fontSize: '1.2rem', marginBottom: '6px' }}>
                  No active theaters in {currentCity} yet
                </h3>
                <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginBottom: '18px' }}>
                  Pick another city with live showtimes or detect your nearest theater city.
                </p>
                <div style={{ display: 'flex', justifyContent: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '16px' }}>
                  {['Nashik', 'Mumbai', 'Pune', 'Delhi NCR', 'Bengaluru', 'Hyderabad']
                    .filter((c) => activeTheaterCities.has(c))
                    .map((c) => (
                      <button key={c} type="button" className="btn-outline" onClick={() => setCity(c)} style={{ padding: '6px 14px', fontSize: '0.84rem' }}>
                        {c}
                      </button>
                    ))}
                </div>
                <button type="button" className="btn-navy" onClick={openCityModal}>
                  Change city
                </button>
              </>
            ) : (
              <>
                <h3 style={{ fontSize: '1.2rem', marginBottom: '6px' }}>No movies match your filters</h3>
                <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginBottom: '18px' }}>
                  Try clearing your search keyword, genre, language, or show date filter.
                </p>
                <button type="button" className="btn-navy" onClick={resetAllFilters}>
                  Show all movies
                </button>
              </>
            )}
          </div>
        )}

        {!loading && !errorMessage && movies.length > 0 && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
              gap: '24px',
            }}
          >
            {movies.map((movie) => (
              <div
                key={movie.id}
                onClick={() => navigate(`/movie/${movie.id}`)}
                style={{ cursor: 'pointer' }}
              >
                <div
                  style={{
                    position: 'relative',
                    borderRadius: 'var(--radius-lg)',
                    overflow: 'hidden',
                    aspectRatio: '1 / 1.05',
                    background: 'var(--bg-secondary)',
                    boxShadow: 'var(--shadow-sm)',
                    marginBottom: '12px',
                  }}
                >
                  {movie.poster_url ? (
                    <img
                      src={movie.poster_url}
                      alt={movie.title}
                      style={{
                        width: '100%',
                        height: '100%',
                        objectFit: 'cover',
                        display: 'block',
                      }}
                    />
                  ) : (
                    <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <Film size={40} color="var(--text-dim)" />
                    </div>
                  )}

                  <div
                    style={{
                      position: 'absolute',
                      top: '12px',
                      left: '12px',
                      background: '#ffffff',
                      color: '#0f172a',
                      fontSize: '0.74rem',
                      fontWeight: 700,
                      padding: '3px 10px',
                      borderRadius: 'var(--radius-full)',
                      boxShadow: '0 2px 6px rgba(0, 0, 0, 0.15)',
                    }}
                  >
                    {typeof movie.score === 'number'
                      ? `${Math.round(movie.score * 100)}% Match`
                      : movie.critics_choice
                        ? "Critics' choice"
                        : movie.format || 'Now Showing'}
                  </div>

                  {movie.rating !== null && movie.rating !== undefined && (
                    <div
                      style={{
                        position: 'absolute',
                        top: '12px',
                        right: '12px',
                        background: '#ffffff',
                        color: '#0f172a',
                        fontSize: '0.78rem',
                        fontWeight: 700,
                        padding: '3px 9px',
                        borderRadius: 'var(--radius-full)',
                        boxShadow: '0 2px 6px rgba(0, 0, 0, 0.15)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      <Star size={12} fill="#eab308" color="#eab308" />
                      <span>{movie.rating}</span>
                    </div>
                  )}
                </div>

                <h3 style={{ fontSize: '1.08rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '4px' }}>
                  {movie.title}
                </h3>
                <p style={{ fontSize: '0.86rem', color: 'var(--text-muted)' }}>
                  {[movie.genre, movie.language, movie.certification].filter(Boolean).join(' · ')}
                </p>
              </div>
            ))}
          </div>
        )}

        <DiscoveredCinemasSection
          city={currentCity}
          autoLoad={activeTheaterCities.size > 0 && !activeTheaterCities.has(currentCity)}
        />
      </div>

      {/* ── FEATURED HIGHLIGHTS FROM LIVE CATALOG ── */}
      {recommendedMovies.length > 0 && (
        <div className="container" style={{ marginTop: '54px' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: '20px',
              flexWrap: 'wrap',
              gap: '8px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Sparkles size={20} color="var(--teal-primary)" />
              <h2 style={{ fontSize: '1.45rem', fontWeight: 800 }}>Picked for your next movie night</h2>
            </div>
            <span style={{ fontSize: '0.88rem', color: 'var(--text-muted)' }}>
              Live releases curated from current showtimes
            </span>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))',
              gap: '24px',
            }}
          >
            {recommendedMovies.map((rec, idx) => (
              <div
                key={rec.id}
                className="card"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '20px',
                  padding: '20px',
                }}
              >
                {rec.poster_url ? (
                  <img
                    src={rec.poster_url}
                    alt={rec.title}
                    style={{
                      width: '100px',
                      height: '100px',
                      borderRadius: 'var(--radius-md)',
                      objectFit: 'cover',
                      flexShrink: 0,
                    }}
                  />
                ) : (
                  <div
                    style={{
                      width: '100px',
                      height: '100px',
                      borderRadius: 'var(--radius-md)',
                      background: 'var(--bg-secondary)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <Film size={28} color="var(--text-dim)" />
                  </div>
                )}

                <div style={{ flex: 1 }}>
                  <div
                    style={{
                      color: 'var(--teal-primary)',
                      fontSize: '0.74rem',
                      fontWeight: 700,
                      letterSpacing: '0.04em',
                      marginBottom: '4px',
                    }}
                  >
                    {(rec.format || '2D').toUpperCase()} · {rec.language.toUpperCase()}
                  </div>
                  <h3 style={{ fontSize: '1.18rem', fontWeight: 700, marginBottom: '4px' }}>{rec.title}</h3>
                  <p style={{ fontSize: '0.86rem', color: 'var(--text-muted)', marginBottom: '14px' }}>
                    {rec.description
                      ? `${rec.description.slice(0, 88)}${rec.description.length > 88 ? '…' : ''}`
                      : `${rec.genre} · ${formatDuration(rec.duration_minutes)}`}
                  </p>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                    <button
                      type="button"
                      onClick={() => navigate(`/movie/${rec.id}`)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px',
                        fontSize: '0.84rem',
                        fontWeight: 600,
                        color: 'var(--text-main)',
                      }}
                    >
                      <span>Explore showtimes</span>
                      <ArrowRight size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate(`/movie/${rec.id}`)}
                      className={idx === 0 ? 'btn-navy' : 'btn-outline'}
                      style={{ padding: '7px 16px', fontSize: '0.84rem' }}
                    >
                      Book now
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── SUPPORT PROMO BANNER ── */}
      <div className="container" style={{ marginTop: '36px' }}>
        <div
          className="card"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '24px 32px',
            flexWrap: 'wrap',
            gap: '20px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '18px' }}>
            <div
              style={{
                width: '42px',
                height: '42px',
                borderRadius: '50%',
                background: 'var(--teal-soft)',
                color: 'var(--teal-primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Headphones size={22} />
            </div>
            <div>
              <h4 style={{ fontSize: '1.02rem', fontWeight: 700, marginBottom: '3px' }}>
                A great experience doesn't end at checkout.
              </h4>
              <p style={{ fontSize: '0.88rem', color: 'var(--text-muted)' }}>
                Our intelligent support team is here for bookings, payments and everything in between.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => navigate('/support')}
            className="btn-navy"
            style={{ padding: '10px 20px', fontSize: '0.88rem' }}
          >
            <ArrowUpRight size={16} />
            <span>Get support</span>
          </button>
        </div>
      </div>
    </div>
  );
}
