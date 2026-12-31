import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { ADMIN_PORTAL_ROLES } from '../utils/formatters';

export default function ProtectedRoute({ children, allowedRoles = null }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', color: 'var(--text-muted)' }}>
        Verifying session…
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/theater-login" state={{ from: location }} replace />;
  }

  const permitted = allowedRoles || ADMIN_PORTAL_ROLES;
  if (!permitted.includes(user.role)) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: '24px' }}>
        <div className="card" style={{ padding: '32px', maxWidth: '440px', textAlign: 'center' }}>
          <h1 style={{ fontSize: '1.4rem', fontWeight: 800, marginBottom: '8px' }}>403 · Access Denied</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>
            Your role ({user.role}) does not have permission to open this module.
          </p>
        </div>
      </div>
    );
  }

  return children;
}

