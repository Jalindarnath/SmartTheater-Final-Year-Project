import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import AccessDeniedPage from '../pages/AccessDeniedPage';

export default function ProtectedRoute({ children, roles = [] }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="container" style={{ padding: '72px 24px', maxWidth: '480px', textAlign: 'center' }}>
        <div className="card" style={{ padding: '32px' }}>
          <div style={{ fontWeight: 600, color: 'var(--text-muted)' }}>Verifying session…</div>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  if (roles.length > 0 && !roles.includes(user.role)) {
    return <AccessDeniedPage requiredRoles={roles} currentRole={user.role} />;
  }

  return children;
}

