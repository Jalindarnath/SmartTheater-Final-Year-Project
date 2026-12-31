import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ShieldCheck, Mail, Lock, Eye, EyeOff, AlertCircle, Building2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

export default function AdminLoginPage() {
  const { loginSuperAdmin, sessionMessage } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const from = location.state?.from?.pathname || '/';

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setSubmitting(true);
    try {
      await loginSuperAdmin(email.trim(), password);
      navigate(from === '/login' || from === '/super-admin-login' || from === '/theater-login' ? '/' : from, { replace: true });
    } catch (err) {
      setErrorMsg(err.message || 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: '24px', background: 'var(--bg-base)' }}>
      <div className="card" style={{ width: '100%', maxWidth: '460px', overflow: 'hidden', boxShadow: 'var(--shadow-lg)' }}>
        <div
          style={{
            background: 'linear-gradient(135deg, #14223d 0%, #0d1729 100%)',
            color: '#ffffff',
            padding: '28px 30px',
          }}
        >
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', background: 'rgba(59,130,246,0.2)', color: '#93c5fd', padding: '4px 10px', borderRadius: '999px', fontSize: '0.74rem', fontWeight: 700, marginBottom: '12px' }}>
            <ShieldCheck size={14} />
            <span>SMARTTHEATER SUPER ADMIN</span>
          </div>
          <h1 style={{ fontSize: '1.65rem', fontWeight: 800, color: '#ffffff', marginBottom: '6px' }}>
            Super Admin Sign In
          </h1>
          <p style={{ fontSize: '0.88rem', color: '#cbd5e1', margin: 0 }}>
            Platform-wide control to approve registered theaters, monitor operations, and audit SmartTheater.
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
            <label htmlFor="admin-email" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
              Administrator Email
            </label>
            <div style={{ position: 'relative' }}>
              <Mail size={15} color="var(--text-dim)" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }} />
              <input
                id="admin-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="prajakta.deshmukh@smarttheater.in"
                className="input-field"
                style={{ paddingLeft: '36px' }}
              />
            </div>
          </div>

          <div>
            <label htmlFor="admin-password" style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: '6px' }}>
              Password
            </label>
            <div style={{ position: 'relative' }}>
              <Lock size={15} color="var(--text-dim)" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }} />
              <input
                id="admin-password"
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
            {submitting ? 'Signing in…' : 'Sign in as Super Admin'}
          </button>

          {import.meta.env.DEV && (
            <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '12px', fontSize: '0.78rem', color: 'var(--text-muted)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
              <span>Dev helper:</span>
              <button
                type="button"
                className="btn-outline"
                style={{ padding: '4px 10px', fontSize: '0.76rem' }}
                onClick={() => {
                  setEmail('prajakta.deshmukh@smarttheater.in');
                  setPassword('Admin@1234');
                }}
              >
                Fill Super Admin
              </button>
            </div>
          )}

          <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '12px', textAlign: 'center', fontSize: '0.8rem' }}>
            <Link to="/theater-login" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: 'var(--teal-primary)', fontWeight: 600 }}>
              <Building2 size={14} /> Theater Owner? Go to Theater Login →
            </Link>
          </div>
        </form>
      </div>
    </div>
  );
}

