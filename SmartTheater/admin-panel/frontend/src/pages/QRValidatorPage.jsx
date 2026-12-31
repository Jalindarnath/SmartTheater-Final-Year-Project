import React, { useState } from 'react';
import { QrCode, CheckCircle2, AlertTriangle, XCircle } from 'lucide-react';
import { adminApi } from '../services/api';
import { formatISTDateTime, formatINR } from '../utils/formatters';

export default function QRValidatorPage() {
  const [token, setToken] = useState('');
  const [checkIn, setCheckIn] = useState(true);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [duplicateInfo, setDuplicateInfo] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  const handleValidate = async (e) => {
    e.preventDefault();
    if (!token.trim()) return;
    setLoading(true);
    setResult(null);
    setDuplicateInfo(null);
    setErrorMsg('');
    try {
      const res = await adminApi.validateQrTicket({ token: token.trim(), check_in: checkIn });
      setResult(res);
    } catch (err) {
      if (err.status === 409 && err.details?.code === 'TICKET_ALREADY_USED') {
        setDuplicateInfo(err.details);
      } else {
        setErrorMsg(err.message || 'Validation failed.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ maxWidth: '720px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
      <div>
        <h1 style={{ fontSize: '1.5rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '8px', margin: 0 }}>
          <QrCode size={22} color="var(--teal-primary)" />
          Digital Ticket &amp; QR Validator
        </h1>
        <p style={{ color: 'var(--text-muted)', fontSize: '0.86rem', margin: '4px 0 0' }}>
          Scan or paste a customer&apos;s QR payload, unique QR token, or booking reference to verify entry and block duplicate ticket usage.
        </p>
      </div>

      <form onSubmit={handleValidate} className="card" style={{ padding: '22px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.84rem', fontWeight: 600 }}>
          QR Code Payload / Token / Booking Reference
          <input
            className="input-field"
            autoFocus
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="e.g., ST-24-CHAR-QR-TOKEN or ST-311226-1234"
          />
        </label>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '0.84rem' }}>
          <input type="checkbox" checked={checkIn} onChange={(e) => setCheckIn(e.target.checked)} />
          <span>Mark ticket as <strong>Checked In</strong> immediately if valid</span>
        </label>
        <div style={{ display: 'flex', gap: '10px' }}>
          <button type="submit" disabled={loading || !token.trim()} className="btn-primary">
            {loading ? 'Verifying…' : checkIn ? 'Validate & Check In' : 'Verify Only'}
          </button>
          <button type="button" className="btn-outline" onClick={() => { setToken(''); setResult(null); setDuplicateInfo(null); setErrorMsg(''); }}>
            Clear
          </button>
        </div>
      </form>

      {duplicateInfo && (
        <div role="alert" className="card" style={{ padding: '20px', border: '1px solid #f59e0b', background: 'rgba(245,158,11,0.08)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 800, color: '#f59e0b', marginBottom: '6px' }}>
            <AlertTriangle size={20} />
            Duplicate Ticket Blocked
          </div>
          <p style={{ margin: 0, fontSize: '0.88rem' }}>{duplicateInfo.message}</p>
          <div style={{ marginTop: '8px', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
            Ref: <strong>{duplicateInfo.reference}</strong> · Seats: <strong>{(duplicateInfo.seats || []).join(', ')}</strong>
          </div>
        </div>
      )}

      {errorMsg && (
        <div role="alert" className="card" style={{ padding: '16px 20px', border: '1px solid #ef4444', background: 'rgba(239,68,68,0.08)', color: '#ef4444', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <XCircle size={18} />
          <span>{errorMsg}</span>
        </div>
      )}

      {result && (
        <div
          className="card"
          style={{
            padding: '22px',
            border: `1px solid ${result.valid ? '#10b981' : '#ef4444'}`,
            background: result.valid ? 'rgba(16,185,129,0.07)' : 'rgba(239,68,68,0.07)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 800, fontSize: '1.05rem', color: result.valid ? '#10b981' : '#ef4444', marginBottom: '10px' }}>
            {result.valid ? <CheckCircle2 size={22} /> : <XCircle size={22} />}
            <span>{result.message}</span>
          </div>
          {result.reference && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px', fontSize: '0.86rem' }}>
              <div><strong>Reference:</strong> {result.reference}</div>
              <div><strong>Source:</strong> {result.booking_source}</div>
              <div><strong>Movie:</strong> {result.movie_title || '—'}</div>
              <div><strong>Theater:</strong> {result.theater_name || '—'}</div>
              <div><strong>Screen:</strong> {result.screen_number ? `Screen ${result.screen_number}` : '—'}</div>
              <div><strong>Seats:</strong> {(result.seats || []).join(', ') || '—'}</div>
              <div><strong>Showtime:</strong> {result.show_datetime ? formatISTDateTime(result.show_datetime) : '—'}</div>
              <div><strong>Amount:</strong> {result.total_amount != null ? formatINR(result.total_amount) : '—'}</div>
              <div><strong>Checked In:</strong> {result.checked_in_at ? formatISTDateTime(result.checked_in_at) : 'Not yet'}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
