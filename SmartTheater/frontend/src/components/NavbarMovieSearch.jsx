import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, X, Star, Film, Loader2 } from 'lucide-react';
import { api } from '../services/api';

export default function NavbarMovieSearch() {
  const navigate = useNavigate();
  const wrapperRef = useRef(null);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);

  // Close dropdown on outside click
  useEffect(() => {
    const onPointerDown = (e) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, []);

  // Debounced live movie search
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setLoading(false);
      return undefined;
    }

    let active = true;
    setLoading(true);
    const timer = setTimeout(() => {
      api
        .getMovies({ q: trimmed, page_size: 6 })
        .then((list) => {
          if (!active) return;
          setResults(Array.isArray(list) ? list : []);
        })
        .catch(() => {
          if (active) setResults([]);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 200);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query]);

  const handleSubmit = (e) => {
    e.preventDefault();
    const trimmed = query.trim();
    setOpen(false);
    navigate(trimmed ? `/movies?q=${encodeURIComponent(trimmed)}` : '/movies');
  };

  const handleSelectMovie = (movieId) => {
    setOpen(false);
    setQuery('');
    setResults([]);
    navigate(`/movie/${movieId}`);
  };

  return (
    <div
      ref={wrapperRef}
      style={{
        position: 'relative',
        flex: '1 1 200px',
        minWidth: '160px',
        maxWidth: '300px',
      }}
    >
      <form
        onSubmit={handleSubmit}
        role="search"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          background: 'var(--bg-secondary)',
          border: open ? '1px solid var(--teal-primary)' : '1px solid var(--border-subtle)',
          borderRadius: 'var(--radius-full)',
          padding: '7px 12px',
          transition: 'border-color 0.15s ease',
        }}
      >
        <Search size={15} color="var(--text-dim)" style={{ flexShrink: 0 }} />
        <input
          type="text"
          aria-label="Search movies"
          placeholder="Search for movies…"
          value={query}
          onFocus={() => {
            if (query.trim()) setOpen(true);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setOpen(false);
            }
          }}
          style={{
            border: 'none',
            outline: 'none',
            background: 'transparent',
            color: 'var(--text-main)',
            fontSize: '0.86rem',
            width: '100%',
            minWidth: 0,
          }}
        />
        {loading && <Loader2 size={14} className="spin" color="var(--teal-primary)" style={{ flexShrink: 0 }} />}
        {query && !loading && (
          <button
            type="button"
            aria-label="Clear movie search"
            onClick={() => {
              setQuery('');
              setResults([]);
              setOpen(false);
            }}
            style={{ color: 'var(--text-dim)', display: 'flex', flexShrink: 0 }}
          >
            <X size={14} />
          </button>
        )}
      </form>

      {open && query.trim() && (
        <div
          style={{
            position: 'absolute',
            top: 'calc(100% + 8px)',
            left: 0,
            right: 0,
            minWidth: '280px',
            background: 'var(--bg-card)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 'var(--radius-md)',
            boxShadow: 'var(--shadow-lg)',
            padding: '6px',
            zIndex: 250,
            maxHeight: '360px',
            overflowY: 'auto',
          }}
        >
          {loading && results.length === 0 ? (
            <div style={{ padding: '14px', textAlign: 'center', fontSize: '0.84rem', color: 'var(--text-muted)' }}>
              Searching movies…
            </div>
          ) : results.length === 0 ? (
            <div style={{ padding: '14px', textAlign: 'center', fontSize: '0.84rem', color: 'var(--text-muted)' }}>
              No movies found for “{query.trim()}”.
            </div>
          ) : (
            <>
              {results.map((movie) => (
                <button
                  key={movie.id}
                  type="button"
                  onClick={() => handleSelectMovie(movie.id)}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    padding: '8px',
                    borderRadius: 'var(--radius-sm)',
                    textAlign: 'left',
                    color: 'var(--text-main)',
                  }}
                >
                  {movie.poster_url ? (
                    <img
                      src={movie.poster_url}
                      alt={movie.title}
                      style={{
                        width: '36px',
                        height: '50px',
                        borderRadius: '4px',
                        objectFit: 'cover',
                        flexShrink: 0,
                      }}
                    />
                  ) : (
                    <div
                      style={{
                        width: '36px',
                        height: '50px',
                        borderRadius: '4px',
                        background: 'var(--bg-secondary)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <Film size={16} color="var(--text-dim)" />
                    </div>
                  )}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontWeight: 700,
                        fontSize: '0.86rem',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {movie.title}
                    </div>
                    <div
                      style={{
                        fontSize: '0.74rem',
                        color: 'var(--text-muted)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {movie.language} · {movie.genre}
                    </div>
                  </div>
                  {movie.rating != null && (
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '3px',
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        color: 'var(--teal-primary)',
                        flexShrink: 0,
                      }}
                    >
                      <Star size={12} fill="var(--teal-primary)" color="var(--teal-primary)" />
                      {movie.rating}
                    </span>
                  )}
                </button>
              ))}
              <button
                type="button"
                onClick={handleSubmit}
                style={{
                  width: '100%',
                  padding: '8px',
                  marginTop: '4px',
                  borderTop: '1px solid var(--border-subtle)',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  color: 'var(--teal-primary)',
                  textAlign: 'center',
                }}
              >
                View all results for “{query.trim()}”
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
