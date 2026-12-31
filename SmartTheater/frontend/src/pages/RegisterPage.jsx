import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, Mail, Phone, User as UserIcon, Lock } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useCity } from '../contexts/CityContext';

export default function RegisterPage() {
  const { register } = useAuth();
  const { promptCitySelection } = useCity();
  const navigate = useNavigate();
  const location = useLocation();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [mobile, setMobile] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});

  const fromPath = location.state?.from
    ? `${location.state.from.pathname}${location.state.from.search || ''}`
    : '/';

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMessage('');
    setFieldErrors({});

    if (password !== confirmPassword) {
      setFieldErrors({ confirmPassword: 'Passwords do not match.' });
      return;
    }
    if (mobile && !/^\+?\d{7,15}$/.test(mobile.trim())) {
      setFieldErrors({ mobile: 'Enter 7-15 digits, optionally starting with + (e.g. +919876543210).' });
      return;
    }

    setSubmitting(true);
    try {
      await register({
        full_name: fullName.trim(),
        email: email.trim(),
        mobile: mobile.trim() || undefined,
        password,
      });
      promptCitySelection();
      navigate(fromPath === '/login' || fromPath === '/register' ? '/' : fromPath, { replace: true });
    } catch (err) {
      setErrorMessage(err.message || 'Registration failed.');
      if (err.fieldErrors) {
        setFieldErrors(err.fieldErrors);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="container" style={{ padding: '48px 24px', maxWidth: '500px' }}>
      <div className="card" style={{ overflow: 'hidden' }}>
        <div style={{ background: 'var(--bg-hero-gradient)', color: '#ffffff', padding: '26px 32px' }}>
          <span className="badge-pill badge-teal" style={{ marginBottom: '10px' }}>
            Customer Registration
          </span>
          <h1 style={{ fontSize: '1.65rem', color: '#ffffff', marginBottom: '4px' }}>
            Create your SmartTheater account
          </h1>
          <p style={{ fontSize: '0.88rem', color: '#cbd5e1' }}>
            Reserve seats in real time and manage e-tickets and refunds in one place.
          </p>
        </div>

        <form onSubmit={handleSubmit} style={{ padding: '28px 32px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {errorMessage && (
            <div
              role="alert"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                padding: '12px 14px',
                borderRadius: 'var(--radius-md)',
                background: 'var(--danger-soft)',
                border: '1px solid var(--danger-border)',
                color: 'var(--danger-text)',
                fontSize: '0.88rem',
              }}
            >
              <AlertCircle size={18} style={{ flexShrink: 0 }} />
              <span>{errorMessage}</span>
            </div>
          )}

          <div>
            <label htmlFor="reg-name" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '6px' }}>
              Full name
            </label>
            <div style={{ position: 'relative' }}>
              <UserIcon size={16} color="var(--text-dim)" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }} />
              <input
                id="reg-name"
                type="text"
                required
                minLength={2}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Siddharth Joshi"
                style={{ width: '100%', padding: '10px 12px 10px 38px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-medium)', background: 'var(--bg-base)' }}
              />
            </div>
            {fieldErrors.full_name && <div style={{ color: 'var(--danger-text)', fontSize: '0.78rem', marginTop: '4px' }}>{fieldErrors.full_name}</div>}
          </div>

          <div>
            <label htmlFor="reg-email" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '6px' }}>
              Email address
            </label>
            <div style={{ position: 'relative' }}>
              <Mail size={16} color="var(--text-dim)" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }} />
              <input
                id="reg-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="siddharth@example.com"
                style={{ width: '100%', padding: '10px 12px 10px 38px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-medium)', background: 'var(--bg-base)' }}
              />
            </div>
            {fieldErrors.email && <div style={{ color: 'var(--danger-text)', fontSize: '0.78rem', marginTop: '4px' }}>{fieldErrors.email}</div>}
          </div>

          <div>
            <label htmlFor="reg-mobile" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '6px' }}>
              Mobile number
            </label>
            <div style={{ position: 'relative' }}>
              <Phone size={16} color="var(--text-dim)" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }} />
              <input
                id="reg-mobile"
                type="tel"
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
                placeholder="+919876543210"
                style={{ width: '100%', padding: '10px 12px 10px 38px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-medium)', background: 'var(--bg-base)' }}
              />
            </div>
            {fieldErrors.mobile && <div style={{ color: 'var(--danger-text)', fontSize: '0.78rem', marginTop: '4px' }}>{fieldErrors.mobile}</div>}
          </div>

          <div>
            <label htmlFor="reg-password" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '6px' }}>
              Password (minimum 8 characters)
            </label>
            <div style={{ position: 'relative' }}>
              <Lock size={16} color="var(--text-dim)" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }} />
              <input
                id="reg-password"
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 8 characters"
                style={{ width: '100%', padding: '10px 12px 10px 38px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-medium)', background: 'var(--bg-base)' }}
              />
            </div>
            {fieldErrors.password && <div style={{ color: 'var(--danger-text)', fontSize: '0.78rem', marginTop: '4px' }}>{fieldErrors.password}</div>}
          </div>

          <div>
            <label htmlFor="reg-confirm-password" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '6px' }}>
              Confirm password
            </label>
            <input
              id="reg-confirm-password"
              type="password"
              required
              minLength={8}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter password"
              style={{ width: '100%', padding: '10px 12px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-medium)', background: 'var(--bg-base)' }}
            />
            {fieldErrors.confirmPassword && <div style={{ color: 'var(--danger-text)', fontSize: '0.78rem', marginTop: '4px' }}>{fieldErrors.confirmPassword}</div>}
          </div>

          <button type="submit" className="btn-navy" disabled={submitting} style={{ width: '100%', padding: '12px 20px', marginTop: '4px' }}>
            {submitting ? 'Creating account…' : 'Create account'}
          </button>

          <p style={{ textAlign: 'center', fontSize: '0.88rem', color: 'var(--text-muted)' }}>
            Already have an account?{' '}
            <Link to="/login" state={location.state} style={{ color: 'var(--teal-primary)', fontWeight: 600 }}>
              Sign in
            </Link>
          </p>
        </form>
      </div>
    </div>
  );
}

