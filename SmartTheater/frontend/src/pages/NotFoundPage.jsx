import React from 'react';
import { Link } from 'react-router-dom';
import { Film, ArrowLeft } from 'lucide-react';

export default function NotFoundPage() {
  return (
    <div className="container" style={{ padding: '72px 24px', maxWidth: '600px' }}>
      <div className="card" style={{ padding: '40px 32px', textAlign: 'center' }}>
        <div
          style={{
            width: '60px',
            height: '60px',
            borderRadius: '50%',
            background: 'var(--teal-soft)',
            border: '1px solid var(--teal-border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 20px',
          }}
        >
          <Film size={28} color="var(--teal-primary)" />
        </div>

        <div className="badge-pill badge-neutral" style={{ marginBottom: '12px' }}>
          404 · Page Not Found
        </div>

        <h1 style={{ fontSize: '1.75rem', marginBottom: '10px' }}>
          We couldn’t find that screen
        </h1>

        <p style={{ color: 'var(--text-muted)', fontSize: '0.95rem', marginBottom: '24px' }}>
          The page or resource link may have moved or expired. Head back to browse live showtimes and movies.
        </p>

        <Link to="/" className="btn-navy">
          <ArrowLeft size={16} />
          <span>Browse Movies</span>
        </Link>
      </div>
    </div>
  );
}

