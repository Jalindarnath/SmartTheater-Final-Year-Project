import React, { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Building2, Mail, Lock, Eye, EyeOff, AlertCircle, ShieldCheck, ExternalLink } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

export default function TheaterLoginPage() {
  const { user, loading, loginTheater, sessionMessage } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const from = location.state?.from?.pathname || '/';
  const customerUrl = import.meta.env.VITE_CUSTOMER_APP_URL || 'http://localhost:5173';

  if (!loading && user) {
    if (user.role === 'Ticket Validator') return <Navigate to="/qr-validator" replace />;
    if (user.role === 'Booking Staff') return <Navigate to="/counter-booking" replace />;
    return <Navigate to="/" replace />;
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setSubmitting(true);
    try {
      const me = await loginTheater(email.trim(), password);
      if (me?.role === 'Ticket Validator') {
        navigate('/qr-validator', { replace: true });
      } else if (me?.role === 'Booking Staff') {
        navigate('/counter-booking', { replace: true });
      } else {
        navigate(from === '/login' || from === '/theater-login' || from === '/super-admin-login' ? '/' : from, { replace: true });
      }
    } catch (err) {
      setErrorMsg(err.message || 'Unable to sign in to Theater Portal.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: '24px', background: 'var(--bg-base)' }}>
      <div className="card" style={{ width: '100%', maxWidth: '470px', overflow: 'hidden', boxShadow: 'var(--shadow-lg)' }}>
        <div
          style={{
            background: 'linear-gradient(135deg, #0b1f3a 0%, #0f172a 100%)',
            color: '#ffffff',
            padding: '28px 30px',
            borderBottom: '3px solid #0d9488',
          }}
        >
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', background: 'rgba(13,148,136,0.22)', color: '#5eead4', padding: '4px 10px', borderRadius: '999px', fontSize: '0.73rem', fontWeight: 700, marginBottom: '12px' }}>
            <Building2 size={14} />
            <span>THEATER OWNER &amp; STAFF PORTAL</span>
          </div>
          <h1 style={{ fontSize: '1.6rem', fontWeight: 800, color: '#ffffff', marginBottom: '6px' }}>
            Theater Sign In
          </h1>
          <p style={{ fontSize: '0.86rem', color: '#cbd5e1', margin: 0 }}>
            Access your cinema&apos;s private dashboard, movies, screens, shows, bookings, revenue, and staff — strictly isolated by your Theater ID.
          </p>
        </div>

        <form onSubmit={handleSubmit} style={{ padding: '28px 30px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {(errorMsg || sessionMessage) && (
            <div
              role="alert"
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '8px',
                padding: '11px 13px',
                borderRadius: 'var(--radius-md)',
                background: 'var(--danger-soft)',
                border: '1px solid var(--danger-border)',
                color: 'var(--danger-text)',
                fontSize: '0.86rem',
              }}
            >
              <AlertCircle size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
              <span>{errorMsg || sessionMessage}</span>
            </div>
          )}

          <div>
            <label htmlFor="theater-email" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
              Registered Theater Email
            </label>
            <div style={{ position: 'relative' }}>
              <Mail size={15} color="var(--text-dim)" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }} />
              <input
                id="theater-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="owner@yourcinema.in"
                className="input-field"
                style={{ paddingLeft: '36px' }}
              />
            </div>
          </div>

          <div>
            <label htmlFor="theater-password" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
              Password
            </label>
            <div style={{ position: 'relative' }}>
              <Lock size={15} color="var(--text-dim)" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }} />
              <input
                id="theater-password"
                type={showPw ? 'text' : 'password'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className="input-field"
                style={{ paddingLeft: '36px', paddingRight: '38px' }}
              />
              <button
                type="button"
                aria-label={showPw ? 'Hide password' : 'Show password'}
                onClick={() => setShowPw((v) => !v)}
                style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-dim)' }}
              >
                {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <button type="submit" disabled={submitting} className="btn-navy" style={{ padding: '11px', marginTop: '4px' }}>
            {submitting ? 'Verifying Theater Access…' : 'Sign in to My Theater Dashboard'}
          </button>

          {import.meta.env.DEV && (
            <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                Demo Theater Accounts (test strict isolation):
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn-outline"
                  style={{ padding: '5px 10px', fontSize: '0.75rem', flex: 1 }}
                  onClick={() => {
                    setEmail('owner.pvr@smarttheater.in');
                    setPassword('Owner@1234');
                  }}
                >
                  Theater A Admin
                </button>
                <button
                  type="button"
                  className="btn-outline"
                  style={{ padding: '5px 10px', fontSize: '0.75rem', flex: 1 }}
                  onClick={() => {
                    setEmail('owner.inox@smarttheater.in');
                    setPassword('Owner@1234');
                  }}
                >
                  Theater B Admin
                </button>
              </div>
            </div>
          )}

          <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.8rem', flexWrap: 'wrap', gap: '8px' }}>
            <Link to="/super-admin-login" style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', color: 'var(--text-muted)', fontWeight: 600 }}>
              <ShieldCheck size={14} /> Super Admin Login
            </Link>
            <a href={`${customerUrl}/register-theater`} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: 'var(--teal-primary)', fontWeight: 600 }}>
              Register your theater <ExternalLink size={12} />
            </a>
          </div>
          <div style={{ textAlign: 'center', fontSize: '0.78rem', color: 'var(--text-dim)' }}>
            Looking to book movie tickets?{' '}
            <a href={`${customerUrl}/login`} style={{ color: 'var(--teal-primary)', fontWeight: 600 }}>
              Customer Login →
            </a>
          </div>
        </form>
      </div>
    </div>
  );
}
