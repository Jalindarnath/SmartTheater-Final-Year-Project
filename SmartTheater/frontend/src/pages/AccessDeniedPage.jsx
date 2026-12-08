import React from 'react';
import { Link } from 'react-router-dom';
import { ShieldAlert, ArrowLeft, Home } from 'lucide-react';

export default function AccessDeniedPage({ requiredRoles = [], currentRole = null }) {
  return (
    <div className="container" style={{ padding: '72px 24px', maxWidth: '620px' }}>
      <div className="card" style={{ padding: '40px 32px', textAlign: 'center' }}>
        <div
          style={{
            width: '60px',
            height: '60px',
            borderRadius: '50%',
            background: 'var(--danger-soft)',
            border: '1px solid var(--danger-border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 20px',
          }}
        >
          <ShieldAlert size={30} color="var(--danger)" />
        </div>

        <div className="badge-pill badge-danger" style={{ marginBottom: '12px' }}>
          403 · Access Denied
        </div>

        <h1 style={{ fontSize: '1.75rem', marginBottom: '10px' }}>
          You don’t have permission to view this page
        </h1>

        <p style={{ color: 'var(--text-muted)', fontSize: '0.95rem', marginBottom: '20px' }}>
          This workspace requires elevated access{requiredRoles.length ? ` (${requiredRoles.join(' or ')})` : ''}.
          {currentRole ? ` Your current role is "${currentRole}".` : ''}
        </p>

        <div style={{ display: 'flex', justifyContent: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <Link to="/" className="btn-navy">
            <Home size={16} />
            <span>Back to Movies</span>
          </Link>
          <Link to="/support" className="btn-outline">
            <ArrowLeft size={16} />
            <span>Customer Support</span>
          </Link>
        </div>
      </div>
    </div>
  );
}

