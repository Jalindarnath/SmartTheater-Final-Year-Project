import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Lock, Mail, AlertCircle, ShieldAlert } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useCity } from '../contexts/CityContext';
import { ROLES } from '../utils/formatters';

export default function LoginPage() {
  const { login, DEV_PERSONAS, switchPersona } = useAuth();
  const { promptCitySelection } = useCity();
  const navigate = useNavigate();
  const location = useLocation();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [portalMode, setPortalMode] = useState('customer');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorBanner, setErrorBanner] = useState(null);

  const fromPath = location.state?.from
    ? `${location.state.from.pathname}${location.state.from.search || ''}`
    : null;

  const redirectAfterAuth = (loggedInUser) => {
    if (loggedInUser?.role === ROLES.CUSTOMER) {
      promptCitySelection();
    }
    if (fromPath && fromPath !== '/login' && fromPath !== '/register') {
      navigate(fromPath, { replace: true });
      return;
    }
    if (loggedInUser?.role === ROLES.SUPPORT_STAFF) {
      navigate('/support/dashboard', { replace: true });
    } else if (loggedInUser?.role === ROLES.THEATER_ADMIN) {
      const adminBase = import.meta.env.VITE_ADMIN_PANEL_URL || 'http://localhost:5174';
      const tok = localStorage.getItem('smarttheater_token');
      window.location.href = import.meta.env.DEV && tok
        ? `${adminBase}/#handoff=${encodeURIComponent(tok)}`
        : `${adminBase}/theater-login`;
    } else if (loggedInUser?.role === ROLES.ADMINISTRATOR) {
      navigate('/admin/analytics', { replace: true });
    } else {
      navigate('/', { replace: true });
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorBanner(null);
    setSubmitting(true);
    try {
      const loggedIn = await login(email.trim(), password, { portal: portalMode });
      redirectAfterAuth(loggedIn);
    } catch (err) {
      setErrorBanner({
        status: err.status,
        message: err.message || 'Unable to sign in.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDevSwitch = async (key) => {
    if (!switchPersona) return;
    setErrorBanner(null);
    setSubmitting(true);
    try {
      const loggedIn = await switchPersona(key);
      redirectAfterAuth(loggedIn);
    } catch (err) {
      setErrorBanner({
        status: err.status,
        message: err.message || 'Dev login failed.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="container" style={{ padding: '56px 24px', maxWidth: '480px' }}>
      <div className="card" style={{ overflow: 'hidden' }}>
        <div
          style={{
            background: 'var(--bg-hero-gradient)',
            color: '#ffffff',
            padding: '28px 32px',
          }}
        >
          <span className="badge-pill badge-teal" style={{ marginBottom: '12px' }}>
            SmartTheater Account
          </span>
          <h1 style={{ fontSize: '1.7rem', color: '#ffffff', marginBottom: '6px' }}>
            Welcome back
          </h1>
          <p style={{ fontSize: '0.9rem', color: '#cbd5e1' }}>
            Sign in to book seats, manage tickets, or access your support portal.
          </p>
        </div>

        <form onSubmit={handleSubmit} style={{ padding: '28px 32px', display: 'flex', flexDirection: 'column', gap: '18px' }}>
          <div style={{ display: 'flex', gap: '6px', background: 'var(--bg-secondary)', padding: '4px', borderRadius: 'var(--radius-md)' }}>
            {[
              { key: 'customer', label: 'Customer Login' },
              { key: 'support', label: 'Support Staff' },
            ].map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => { setPortalMode(tab.key); setErrorBanner(null); }}
                style={{
                  flex: 1,
                  padding: '7px 10px',
                  fontSize: '0.82rem',
                  fontWeight: portalMode === tab.key ? 700 : 500,
                  borderRadius: 'var(--radius-sm)',
                  background: portalMode === tab.key ? 'var(--bg-card)' : 'transparent',
                  color: portalMode === tab.key ? 'var(--text-main)' : 'var(--text-muted)',
                  border: portalMode === tab.key ? '1px solid var(--border-subtle)' : '1px solid transparent',
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {errorBanner && (
            <div
              role="alert"
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '10px',
                padding: '12px 14px',
                borderRadius: 'var(--radius-md)',
                background: errorBanner.status === 423 ? 'var(--warning-soft)' : 'var(--danger-soft)',
                border: `1px solid ${errorBanner.status === 423 ? 'var(--warning-border)' : 'var(--danger-border)'}`,
                color: errorBanner.status === 423 ? 'var(--warning-text)' : 'var(--danger-text)',
                fontSize: '0.88rem',
              }}
            >
              {errorBanner.status === 423 ? <ShieldAlert size={18} style={{ flexShrink: 0, marginTop: '2px' }} /> : <AlertCircle size={18} style={{ flexShrink: 0, marginTop: '2px' }} />}
              <span>{errorBanner.message}</span>
            </div>
          )}

          <div>
            <label htmlFor="login-email" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '6px' }}>
              Email address
            </label>
            <div style={{ position: 'relative' }}>
              <Mail size={16} color="var(--text-dim)" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }} />
              <input
                id="login-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                style={{
                  width: '100%',
                  padding: '10px 12px 10px 38px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--border-medium)',
                  background: 'var(--bg-base)',
                  fontSize: '0.94rem',
                }}
              />
            </div>
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
              <label htmlFor="login-password" style={{ fontSize: '0.85rem', fontWeight: 600 }}>
                Password
              </label>
              <Link to="/forgot-password" style={{ fontSize: '0.82rem', color: 'var(--teal-primary)', fontWeight: 600 }}>
                Forgot password?
              </Link>
            </div>
            <div style={{ position: 'relative' }}>
              <Lock size={16} color="var(--text-dim)" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }} />
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                style={{
                  width: '100%',
                  padding: '10px 40px 10px 38px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--border-medium)',
                  background: 'var(--bg-base)',
                  fontSize: '0.94rem',
                }}
              />
              <button
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword((v) => !v)}
                style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <button type="submit" className="btn-navy" disabled={submitting} style={{ width: '100%', padding: '12px 20px' }}>
            {submitting ? 'Signing in…' : 'Sign in'}
          </button>

          <p style={{ textAlign: 'center', fontSize: '0.88rem', color: 'var(--text-muted)' }}>
            New to SmartTheater?{' '}
            <Link to="/register" state={location.state} style={{ color: 'var(--teal-primary)', fontWeight: 600 }}>
              Create an account
            </Link>
          </p>

          <div
            style={{
              borderTop: '1px solid var(--border-subtle)',
              paddingTop: '14px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '8px',
              fontSize: '0.8rem',
            }}
          >
            <a
              href={`${import.meta.env.VITE_ADMIN_PANEL_URL || 'http://localhost:5174'}/theater-login`}
              style={{ color: 'var(--teal-primary)', fontWeight: 600 }}
            >
              Theater Owner Login →
            </a>
            <a
              href={`${import.meta.env.VITE_ADMIN_PANEL_URL || 'http://localhost:5174'}/super-admin-login`}
              style={{ color: 'var(--text-muted)', fontWeight: 600 }}
            >
              Super Admin Login
            </a>
          </div>

          {import.meta.env.DEV && DEV_PERSONAS && (
            <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '16px', marginTop: '4px' }}>
              <div style={{ fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-dim)', marginBottom: '10px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Dev Quick Sign-In
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {Object.entries(DEV_PERSONAS).map(([key, persona]) => (
                  <button
                    key={key}
                    type="button"
                    disabled={submitting}
                    onClick={() => handleDevSwitch(key)}
                    className="btn-outline"
                    style={{ fontSize: '0.78rem', padding: '6px 10px' }}
                  >
                    {persona.name} ({persona.role})
                  </button>
                ))}
              </div>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}

