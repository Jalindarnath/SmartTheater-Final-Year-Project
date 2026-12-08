import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Mail, CheckCircle2, AlertCircle, ArrowLeft } from 'lucide-react';
import { api } from '../services/api';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sentMessage, setSentMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMessage('');
    setSentMessage('');
    try {
      const res = await api.forgotPassword(email.trim());
      setSentMessage(
        res?.message || 'If an account exists for that email, password reset instructions have been sent.'
      );
    } catch (err) {
      setErrorMessage(err.message || 'Unable to process reset request.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="container" style={{ padding: '56px 24px', maxWidth: '480px' }}>
      <div className="card" style={{ overflow: 'hidden' }}>
        <div style={{ background: 'var(--bg-hero-gradient)', color: '#ffffff', padding: '24px 32px' }}>
          <h1 style={{ fontSize: '1.55rem', color: '#ffffff', marginBottom: '4px' }}>
            Reset your password
          </h1>
          <p style={{ fontSize: '0.88rem', color: '#cbd5e1' }}>
            Enter your registered email to receive a single-use reset token.
          </p>
        </div>

        <form onSubmit={handleSubmit} style={{ padding: '28px 32px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {sentMessage && (
            <div
              role="status"
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '10px',
                padding: '12px 14px',
                borderRadius: 'var(--radius-md)',
                background: 'var(--success-soft)',
                border: '1px solid var(--success-border)',
                color: 'var(--success-text)',
                fontSize: '0.88rem',
              }}
            >
              <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: '2px' }} />
              <div>
                <div>{sentMessage}</div>
                <Link to="/reset-password" style={{ display: 'inline-block', marginTop: '8px', fontWeight: 600, textDecoration: 'underline' }}>
                  Already have a reset token? Enter it here
                </Link>
              </div>
            </div>
          )}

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
            <label htmlFor="forgot-email" style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '6px' }}>
              Email address
            </label>
            <div style={{ position: 'relative' }}>
              <Mail size={16} color="var(--text-dim)" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }} />
              <input
                id="forgot-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                style={{ width: '100%', padding: '10px 12px 10px 38px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-medium)', background: 'var(--bg-base)' }}
              />
            </div>
          </div>

          <button type="submit" className="btn-navy" disabled={submitting} style={{ width: '100%' }}>
            {submitting ? 'Sending instructions…' : 'Send reset instructions'}
          </button>

          <Link to="/login" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px', fontSize: '0.86rem', color: 'var(--text-muted)', marginTop: '4px' }}>
            <ArrowLeft size={14} />
            <span>Back to Sign in</span>
          </Link>
        </form>
      </div>
    </div>
  );
}

